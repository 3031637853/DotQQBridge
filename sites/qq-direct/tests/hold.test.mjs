import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import {createHmac,createHash,randomUUID} from 'node:crypto';
import {holdIngress,holdStatus,holdModeStatus,holdModeSet,holdStop,holdInbox,holdReply,holdHistory,holdPending,holdImported,holdReconcileExport,holdReconcileApply,holdArchiveExport,holdAttachment} from '../worker/hold.mjs';
const key=Buffer.alloc(32,9),key64=key.toString('base64'),origin='https://private.example';
const sha=x=>createHash('sha256').update(x).digest('hex');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function database(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const f of readdirSync(new URL('../drizzle/',import.meta.url)).sort())db.exec(readFileSync(new URL('../drizzle/'+f,import.meta.url),'utf8'));return {db,prepare(sql){const q=db.prepare(sql);return {bind(...a){return {run:async()=>({meta:{changes:Number(q.run(...a).changes)}}),first:async()=>q.get(...a)||null,all:async()=>({results:q.all(...a)})}}}}};}
function setup(t){return {DB:database(t),RELAY_HMAC_KEY:key64,PROBE_STATE_KEY:key64,HOLD_ALLOWED:'yes',HOLD_DIRECT_REPLY:'yes',QQ_APP_ID:'fixture-app',QQ_BOT_SECRET:'fixture-secret',QQ_OWNER_OPENID:'paired-fixture'};}
function req(id=randomUUID(),seconds=30,{bad=false,signedOrigin=origin,version='2',ts=String(Math.floor(Date.now()/1000))}={}){const body=JSON.stringify({run_id:id,duration_seconds:seconds});const sig=bad?'0'.repeat(64):createHmac('sha256',key).update('DotQQBridge/hold/v2\nPOST\n'+signedOrigin+'\n/hold\n'+ts+'\n'+body).digest('hex');return new Request(origin+'/hold',{method:'POST',headers:{'Content-Type':'application/json','X-Relay-Version':version,'X-Relay-Timestamp':ts,'X-Relay-Signature':sig},body})}
async function activate(env){const c=await holdModeStatus(env);assert.equal(c.mode,'paused');const r=await holdModeSet(env,{expected_epoch:c.epoch,mode:'direct',reconciled:true});assert.equal(r.state,'direct');return r}
const probe={fetch:async()=>Response.json({state:'callback_accepted'})};
function waitAbort(signal){return new Promise(resolve=>{if(signal.aborted)resolve();else signal.addEventListener('abort',resolve,{once:true})})}
async function until(p){for(let i=0;i<100;i++){if(await p())return;await delay(5)}throw Error('test timeout')}
function hold(env,gateway){return r=>holdIngress(r,env,{owner:'owner',probe,runGateway:gateway})}
async function cancel(reader,env){await reader.cancel();await until(async()=>((await holdStatus(env)).lease?.lease_until??0)===0)}

test('v2 hold signatures bind route+origin, nonce once even after release, explicit durable stop, private encrypted queue and timestamp',async t=>{
 const env=setup(t);
 const gateway=async({signal,state,onOwnerMessage,saveSession})=>{state.connected=true;state.gateway_state='ready';state.last_ack_at=Date.now();await onOwnerMessage({id:'private-fixture-id',content:'private test body',attachments:[],sent_at:1700000000123});await saveSession({session_id:'session-fixture',seq:4});await waitAbort(signal)};
 const f=hold(env,gateway);
 assert.equal((await f(req())).status,403); // migration pauses by default
 await activate(env);
 assert.equal((await f(req(randomUUID(),30,{bad:true}))).status,401);
 assert.equal((await f(req(randomUUID(),721))).status,401);
 assert.equal((await f(req(randomUUID(),30,{signedOrigin:'https://wrong.example'}))).status,401);
 assert.equal((await f(req(randomUUID(),30,{version:'1'}))).status,401);
 const rid=randomUUID(),ts=String(Math.floor(Date.now()/1000)),r=await f(req(rid,30,{ts}));assert.equal(r.status,200);
 const reader=r.body.getReader(),first=JSON.parse(new TextDecoder().decode((await reader.read()).value));assert.equal(first.run_id,rid);
 const next=JSON.parse(new TextDecoder().decode((await reader.read()).value));assert.equal(next.type,'message_metadata');assert.equal(next.qq_sent_at,1700000000123);assert.ok(!JSON.stringify(next).includes('private-fixture-id'));assert.ok(!JSON.stringify(next).includes('private test body'));
 assert.equal((await f(req(randomUUID()))).status,409);
 await until(async()=>((await holdInbox(env)).pending.length)>0);
 const q=await holdInbox(env);assert.equal(q.pending[0].content,'private test body');assert.equal(q.pending[0].qq_sent_at,1700000000123);
 assert.ok(!JSON.stringify(env.DB.db.prepare('SELECT * FROM hold_queue').all()).includes('private test body'));
 assert.ok(!JSON.stringify(env.DB.db.prepare('SELECT * FROM hold_session').all()).includes('session-fixture'));
 assert.equal((await holdPending(env)).state,'legacy_disabled');assert.equal((await holdImported(env,q.pending[0].event_id)).state,'legacy_disabled');
 await cancel(reader,env);
 assert.equal((await f(req(rid,30,{ts}))).status,409);
 assert.equal((await holdStop(env)).state,'paused');
 assert.equal((await f(req())).status,403);
});

test('direct reservation exactly once, receipt encrypted, archive owner record redaction, no raw attachment URL by default',async t=>{
 const env=setup(t);await activate(env);
 const mediaUrl='https://multimedia.nt.qq.com/private-image?private=synthetic';
 const gateway=async({signal,state,onOwnerMessage})=>{state.gateway_state='ready';await onOwnerMessage({id:'real-fixture-id',content:'hello fixture fixture-secret real-fixture-id',attachments:[{url:mediaUrl,content_type:'image/png',size:10}],sent_at:1700000000456});await waitAbort(signal)};
 const reader=(await hold(env,gateway)(req())).body.getReader();await reader.read();
 await until(async()=>((await holdInbox(env)).pending.length)>0);
 const q=await holdInbox(env),id=q.pending[0].event_id;
 assert.equal(q.pending[0].qq_sent_at,1700000000456);
 assert.deepEqual(q.pending[0].attachments,[{part:1,content_type:'image/png',size:10}]);
 assert.ok(!JSON.stringify(q).includes(mediaUrl));assert.equal((await holdAttachment(env,{event_id:id,part:1})).url,mediaUrl);
 let calls=0;const mock=async(url,init)=>{calls++;if(url.endsWith('getAppAccessToken'))return Response.json({access_token:'fixture-token'});assert.equal(url,'https://api.bot.qq.com/v2/users/paired-fixture/messages');assert.equal(JSON.parse(init.body).msg_id,'real-fixture-id');return Response.json({id:'reply-fixture'});};
 const results=await Promise.all([holdReply(env,{event_id:id,text:'direct reply fixture'},mock),holdReply(env,{event_id:id,text:'direct reply fixture'},mock)]);
 assert.equal(calls,2);assert.ok(results.some(x=>x.state==='accepted'));assert.equal((await holdReply(env,{event_id:id,text:'repeat'},mock)).state,'accepted');assert.equal(calls,2);
 assert.equal((await holdInbox(env)).pending.length,0);
 const history=await holdHistory(env);assert.equal(history.messages[0].reply,'direct reply fixture');assert.equal(history.messages[0].state,'accepted');assert.equal(history.messages[0].qq_sent_at,1700000000456);
 const dbRow=env.DB.db.prepare('SELECT * FROM hold_direct_reply').get();assert.ok(!JSON.stringify(dbRow).includes('direct reply fixture'));assert.ok(!JSON.stringify(dbRow).includes('reply-fixture'));assert.equal(dbRow.receipt_sha256,sha('reply-fixture'));
 const archive=await holdArchiveExport(env,{limit:10});assert.equal(archive.rows[0].message_hash,sha('real-fixture-id'));assert.equal(archive.rows[0].reply,'direct reply fixture');assert.equal(archive.rows[0].content,'hello fixture [已隐藏] [已隐藏]');assert.ok(!JSON.stringify(archive).includes(mediaUrl));
 const ledger=await holdReconcileExport(env,{});assert.equal(ledger.rows[0].receipt_sha256,sha('reply-fixture'));assert.equal(ledger.rows[0].qq_sent_at,1700000000456);assert.ok(!JSON.stringify(ledger).includes('hello fixture'));
 await cancel(reader,env);
});

test('legacy exact hash tombstone blocks direct reserve, text match alone does not; terminal cannot be downgraded',async t=>{
 const env=setup(t);
 const c=await holdModeStatus(env),one=sha('legacy-replied-id');
 assert.equal((await holdReconcileApply(env,{epoch:c.epoch,rows:[{message_hash:one,state:'accepted',receipt_sha256:sha('legacy-receipt')}]})).rows[0].state,'applied');
 assert.equal((await holdReconcileApply(env,{epoch:c.epoch,rows:[{message_hash:one,state:'pending'}]})).rows[0].state,'conflict_or_mode_changed');
 await activate(env);
 const gateway=async({signal,onOwnerMessage})=>{await onOwnerMessage({id:'legacy-replied-id',content:'333',attachments:[]});await onOwnerMessage({id:'different-id',content:'333',attachments:[]});await waitAbort(signal)};
 const reader=(await hold(env,gateway)(req())).body.getReader();await reader.read();
 await until(async()=>env.DB.db.prepare('SELECT COUNT(*) n FROM hold_queue').get().n===2);
 const all=await holdReconcileExport(env,{limit:100});const historical=all.rows.find(r=>r.message_hash===one);
 assert.equal(historical.legacy_state,'accepted');
 const inbox=await holdInbox(env);assert.equal(inbox.pending.length,1);assert.equal(inbox.pending[0].content,'333');
 let calls=0;assert.equal((await holdReply(env,{event_id:historical.event_id,text:'bad duplicate'},async()=>{calls++;throw Error('must not send')})).state,'legacy_accepted');assert.equal(calls,0);
 await cancel(reader,env);
 assert.equal((await holdReconcileApply(env,{epoch:c.epoch,rows:[{message_hash:one,state:'accepted'}]})).state,'pause_or_epoch_required');
 await holdStop(env);const d=await holdModeStatus(env);
 assert.equal((await holdReconcileApply(env,{epoch:d.epoch,rows:[{message_hash:one,event_id:randomUUID(),state:'accepted'}]})).rows[0].state,'mismatch');
});
test('expired stale lease cannot overwrite session or insert queue after next generation',async t=>{
 const env=setup(t);await activate(env);
 let callbacks=[],firstRun=true;
 const gateway=async cb=>{callbacks.push(cb);if(firstRun){firstRun=false;await cb.saveSession({session_id:'old',seq:1})}await waitAbort(cb.signal)};
 const f=hold(env,gateway),first=(await f(req())).body.getReader();await first.read();await until(()=>callbacks.length===1);
 // Simulate a long scheduler gap. No actual account or network involved.
 env.DB.db.prepare("UPDATE hold_lease SET lease_until=0").run();
 const second=(await f(req())).body.getReader();await second.read();await until(()=>callbacks.length===2);
 await callbacks[1].saveSession({session_id:'new',seq:2});
 await assert.rejects(callbacks[0].saveSession({session_id:'stale',seq:999}));
 await assert.rejects(callbacks[0].onOwnerMessage({id:'stale-id',content:'stale',attachments:[]}));
 assert.equal((await callbacks[1].loadSession()).session_id,'new');
 assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM hold_queue').get().n,0);
 await first.cancel();await cancel(second,env);
});
test('pause during token request prevents unsent reply; rejected/uncertain and reserved are never retried',async t=>{
 const env=setup(t);await activate(env);
 const gateway=async({signal,onOwnerMessage})=>{await onOwnerMessage({id:'owner-msg',content:'test',attachments:[]});await waitAbort(signal)};
 const reader=(await hold(env,gateway)(req())).body.getReader();await reader.read();await until(async()=>((await holdInbox(env)).pending.length)>0);
 const eid=(await holdInbox(env)).pending[0].event_id;let calls=0;
 const result=await holdReply(env,{event_id:eid,text:'answer'},async()=>{calls++;await holdStop(env);return Response.json({access_token:'test-token'})});
 assert.equal(result.state,'rejected');assert.equal(calls,1);assert.equal((await holdReply(env,{event_id:eid,text:'retry'},async()=>{calls++})).state,'disabled');
 await cancel(reader,env);await activate(env);assert.equal((await holdReply(env,{event_id:eid,text:'retry'},async()=>{calls++})).state,'rejected');assert.equal(calls,1);
});
