import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync} from 'node:fs';
import app from '../worker/index.js';
function database(t){const db=new DatabaseSync(':memory:');t.after(()=>db.close());for(const f of readdirSync(new URL('../drizzle/',import.meta.url)).sort())db.exec(readFileSync(new URL('../drizzle/'+f,import.meta.url),'utf8'));return {db,prepare(sql){const q=db.prepare(sql);return {bind(...a){return {run:async()=>({meta:{changes:Number(q.run(...a).changes)}}),first:async()=>q.get(...a)||null,all:async()=>({results:q.all(...a)})}}}}};}
function setup(t){return {DB:database(t),QQ_AUTH_TRUSTED:'yes',QQ_ENROLL:'owner-private',QQ_EXPECTED_OWNER_PRINCIPAL:'synthetic-owner',QQ_APP_ID:'12345',QQ_BOT_SECRET:'synthetic-secret',QQ_OWNER_OPENID:'paired-owner',PROBE_STATE_KEY:Buffer.alloc(32,8).toString('base64')};}
const origin='https://test.example';
function rpc(body,pr){return new Request(origin+'/mcp',{method:'POST',headers:{'Content-Type':'application/json',...(pr?{'oai-authenticated-user-id':pr}:{})},body:JSON.stringify(body)})}
const mcp=(name,pr,arguments_={})=>rpc({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:arguments_}},pr);
test('formal gate requires independently expected owner and verified edge; existing owner immutable',async t=>{
 const env=setup(t);
 assert.equal((await app.fetch(mcp('qq_hold_status','different-user'),env)).status,401);
 assert.equal(env.DB.db.prepare('SELECT COUNT(*) n FROM qq_owner').get().n,0);
 assert.equal((await app.fetch(mcp('qq_hold_status',null),env)).status,401);
 assert.equal((await app.fetch(mcp('qq_hold_status','synthetic-owner'),env)).status,200);
 env.QQ_ENROLL='locked';delete env.QQ_EXPECTED_OWNER_PRINCIPAL;
 assert.equal((await app.fetch(mcp('qq_hold_status','different-user'),env)).status,401);
 assert.equal((await app.fetch(mcp('qq_hold_status',null),env)).status,401);
 assert.equal((await app.fetch(mcp('qq_hold_status','synthetic-owner'),env)).status,200);
 env.QQ_AUTH_TRUSTED='no';assert.equal((await app.fetch(mcp('qq_hold_status','synthetic-owner'),env)).status,503);
});
test('formal public/legacy paths denied, homepage owner-only sanitized, no test tools listed',async t=>{
 const env=setup(t);await app.fetch(mcp('qq_hold_status','synthetic-owner'),env);
 for(const path of ['/qq/callback/a','/relay','/probe/status','/probe/ping','/admin']){
  assert.equal((await app.fetch(new Request(origin+path,{headers:{'oai-authenticated-user-id':'synthetic-owner'}}),env)).status,404);
 }
 assert.equal((await app.fetch(new Request(origin+'/'),env)).status,401);
 const page=await app.fetch(new Request(origin+'/',{headers:{'oai-authenticated-user-id':'synthetic-owner'}}),env);
 assert.equal(page.status,200);const html=await page.text();assert.ok(html.includes('页面'));
 assert.ok(!html.includes('synthetic-owner')&&!html.includes('synthetic-secret')&&!html.includes('paired-owner'));
 const listed=await app.fetch(rpc({jsonrpc:'2.0',id:1,method:'tools/list'},'synthetic-owner'),env);
 const names=(await listed.json()).result.tools.map(t=>t.name);
 assert.ok(names.includes('qq_reply')&&names.includes('qq_reconcile_export')&&names.includes('qq_archive_export'));
 for(const removed of ['qq_trial_reply','qq_hold_pending','qq_hold_imported','relay_status','qq_ws_transport_probe'])assert.ok(!names.includes(removed));
 const removed=await app.fetch(mcp('qq_trial_reply','synthetic-owner'),env);assert.equal((await removed.json()).error.code,-32601);
});
test('strict RPC rejects missing version, no-id mutation, invalid body, unknown arguments',async t=>{
 const env=setup(t);await app.fetch(mcp('qq_hold_status','synthetic-owner'),env);
 for(const body of [{id:4,method:'tools/call',params:{name:'qq_hold_status',arguments:{}}},null,[],{jsonrpc:'2.0',method:'tools/call',params:{name:'qq_hold_stop'}},{jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'qq_hold_status',arguments:{unexpected:1}}}]){
  const resp=await app.fetch(rpc(body,'synthetic-owner'),env);const v=await resp.json();assert.ok(v.error);assert.ok(!v.result);
 }
});
