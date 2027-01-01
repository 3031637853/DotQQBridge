import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHmac,randomUUID} from 'node:crypto';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import probe,{createProbe,EVENT,officialPublicTransport} from '../worker/index.js';
const root=new URL('../',import.meta.url);
const secret='whsec_'+Buffer.alloc(32,27).toString('base64');
const rotated='whsec_'+Buffer.alloc(32,37).toString('base64');
const callback='https://callback.example.test/opaque/synthetic-only';
const params=(extra={})=>({name:EVENT,arguments:{},delivery:{mode:'webhook',url:callback,secret},...extra});
let seq=0;
class D1Fixture {
 constructor(path,init){
  this.db=new DatabaseSync(path);
  if(init)for(const f of readdirSync(new URL('drizzle/',root)).sort())this.db.exec(readFileSync(new URL('drizzle/'+f,root),'utf8'));
 }
 prepare(sql){const s=this.db.prepare(sql);return {bind(...args){return {
  async run(){return {meta:{changes:Number(s.run(...args).changes)}}},
  async first(){return s.get(...args)||null},
  async all(){return {results:s.all(...args)}}};}}}
 close(){this.db.close()}
}
const fixture=(t)=>{
 const dir=mkdtempSync(join(tmpdir(),'probe-test-'));const path=join(dir,'fixture.sqlite');
 let db=new D1Fixture(path,true);
 const env={DB:db,PROBE_CALLBACK_HOSTS:'callback.example.test',PROBE_STATE_KEY:Buffer.alloc(32,11).toString('base64')};
 t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
 return {env,reopen(){db.close();db=new D1Fixture(path,false);env.DB=db}};
};
async function req(worker,env,path,{owner='owner-fixture',body,origin='https://private.test'}={}){
 const headers={};if(owner)headers['oai-authenticated-user-id']=owner;
 if(body!==undefined){headers['Content-Type']='application/json';headers.origin=origin}
 const r=await worker.fetch(new Request('https://private.test'+path,{method:body===undefined?'GET':'POST',headers,...(body===undefined?{}:{body:JSON.stringify(body)})}),env);
 return {status:r.status,data:await r.json()};
}
async function rpc(worker,env,method,p={},owner='owner-fixture'){
 const x=await req(worker,env,'/mcp',{owner,body:{jsonrpc:'2.0',id:++seq,method,params:p}});return x.data;
}
function fake({verification=200,wrong=false,eventStatus=200,key=secret,onVerify=null}={}){
 const received=[];
 const worker=createProbe({sendVerifiedCallback:async(url,options)=>{
  assert.equal(url,callback);assert.equal(options.redirect,'manual');assert.equal(options.method,'POST');
  const h=options.headers,b=JSON.parse(options.body),valid=createHmac('sha256',Buffer.from(key.slice(6),'base64')).update(h['webhook-id']+'.'+h['webhook-timestamp']+'.'+options.body).digest('base64');
  assert.equal(h['webhook-signature'],'v1,'+valid);assert.match(h['X-MCP-Subscription-Id'],/^sub_[a-f0-9]{64}$/);
  assert.equal(/^[0-9]+$/.test(h['webhook-timestamp']),true);
  received.push({id:h['webhook-id'],body:b});
  if(b.type==='verification'){
    if(onVerify)await onVerify();
    return new Response(JSON.stringify({challenge:wrong?'incorrect':b.challenge}),{status:verification});
  }
  assert.equal(b.name,EVENT);assert.equal(b.eventId,h['webhook-id']);assert.deepEqual(b.data,{probe_id:b.eventId});
  return new Response('{}',{status:eventStatus});
 }});
 return {worker,received};
}
test('default deployed worker is fail-closed; discover/events/status trace, no network',async t=>{
 const {env}=fixture(t);
 const discover=await rpc(probe,env,'server/discover');
 assert.ok(discover.result.capabilities.events);
 assert.equal((await rpc(probe,env,'events/list')).result.events[0].name,EVENT);
 assert.equal((await rpc(probe,env,'tools/list')).result.tools.length,2);
 const failure=await rpc(probe,env,'events/subscribe',params());
 assert.equal(failure.error.code,-32015);assert.equal(failure.error.data.reason,'callback_host_not_approved');
 const s=(await req(probe,env,'/probe/status')).data;
 assert.equal(s.method_calls.length,4);assert.ok(s.method_calls.some(x=>x.method==='events/subscribe'&&x.errors===1));
 assert.equal(s.subscriptions[0].state,'blocked');assert.equal(s.deliveries.length,0);
 assert.equal((await req(probe,env,'/probe/ping',{body:{event_id:randomUUID()}})).status,409);
 assert.ok(!JSON.stringify(s).includes(secret));assert.ok(!JSON.stringify(s).includes(callback));
});
test('signed verify, persistent subscription reload, private manual ping, dedup, separate observed',async t=>{
 const f=fixture(t),{env}=f,{worker,received}=fake();
 const first=(await rpc(worker,env,'events/subscribe',params())).result;
 assert.ok(first.id);assert.ok(first.refreshBefore);
 assert.equal(received.length,1);
 const again=await rpc(worker,env,'events/subscribe',params());
 assert.equal(again.result.id,first.id);assert.equal(received.length,1);
 f.reopen();
 const id=randomUUID(),sent=await req(worker,env,'/probe/ping',{body:{event_id:id}});
 assert.equal(sent.data.state,'callback_accepted');assert.equal(received.length,2);
 const status1=(await req(worker,env,'/probe/status')).data;
 assert.equal(status1.deliveries[0].observed,null);
 const replay=await req(worker,env,'/probe/ping',{body:{event_id:id}});
 assert.equal(replay.data.deduplicated,true);assert.equal(received.length,2);
 const observed=await rpc(worker,env,'tools/call',{name:'probe_observed',arguments:{event_id:id}});
 assert.equal(JSON.parse(observed.result.content[0].text).observed,true);
 const status2=(await req(worker,env,'/probe/status')).data;
 assert.ok(status2.deliveries[0].observed>=status2.deliveries[0].created);
 const stored=env.DB.db.prepare('SELECT secret_box FROM probe_subscriptions').get().secret_box;
 assert.ok(stored&&!stored.includes(secret)&&!stored.includes(callback));
 assert.equal((await rpc(worker,env,'events/unsubscribe',params())).error,undefined);
 assert.equal((await req(worker,env,'/probe/ping',{body:{event_id:randomUUID()}})).status,409);
 assert.equal(env.DB.db.prepare('SELECT secret_box FROM probe_subscriptions').get().secret_box,null);
});
test('bad challenge, 403, redirect, invalid callback and unconfigured key fail without active sub',async t=>{
 const {env}=fixture(t);
 for(const [mode,reason] of [
  [{wrong:true},'challenge_failed'],[{verification:403},'callback_http_rejected'],[{verification:302},'redirect_rejected']
 ]){
  const {worker}=fake(mode);
  assert.equal((await rpc(worker,env,'events/subscribe',params())).error.data.reason,reason);
  assert.equal((await req(worker,env,'/probe/ping',{body:{event_id:randomUUID()}})).status,409);
 }
 const {worker,received}=fake();
 for(const url of ['http://callback.example.test/x','https://127.0.0.1/x','https://callback.example.test@evil.test/','https://bad.test/x']) {
  assert.ok((await rpc(worker,env,'events/subscribe',params({delivery:{mode:'webhook',url,secret}}))).error);
 }
 assert.equal(received.length,0);
 env.PROBE_STATE_KEY=null;
 assert.equal((await rpc(worker,env,'events/subscribe',params())).error.data.reason,'storage_key_not_configured');
 assert.equal(received.length,0);
});
test('principal and Origin isolation, cannot inject payload',async t=>{
 const {env}=fixture(t);const {worker,received}=fake();
 assert.equal((await req(worker,env,'/probe/status',{owner:null})).status,401);
 await rpc(worker,env,'events/subscribe',params());
 const id=randomUUID();
 assert.equal((await req(worker,env,'/probe/ping',{owner:'other',body:{event_id:id}})).status,409);
 assert.equal((await req(worker,env,'/probe/ping',{body:{event_id:id},origin:'https://evil.test'})).status,403);
 assert.equal((await req(worker,env,'/probe/ping',{body:{event_id:id,text:'synthetic-no-accept'}})).status,400);
 assert.equal((await req(worker,env,'/probe/status',{owner:'other'})).data.subscriptions.length,0);
 assert.equal(received.length,1);
});
test('expiry, explicit owner stop, 410 no retry, stale verify invalidated',async t=>{
 const {env}=fixture(t);const {worker,received}=fake({eventStatus:410});
 await rpc(worker,env,'events/subscribe',params());
 const eid=randomUUID();
 assert.equal((await req(worker,env,'/probe/ping',{body:{event_id:eid}})).data.state,'callback_rejected');
 assert.equal((await req(worker,env,'/probe/ping',{body:{event_id:eid}})).data.deduplicated,true);
 assert.equal(received.length,2);
 env.DB.db.exec('UPDATE probe_subscriptions SET expires=0');
 assert.equal((await req(worker,env,'/probe/ping',{body:{event_id:randomUUID()}})).status,409);
 await rpc(worker,env,'events/subscribe',params());
 let gate,entered;const wait=new Promise(r=>gate=r),started=new Promise(r=>entered=r);
 const other=fake({key:rotated,onVerify:()=>{entered();return wait}}).worker;
 const pending=rpc(other,env,'events/subscribe',params({delivery:{mode:'webhook',url:callback,secret:rotated}}));
 await started;await req(other,env,'/probe/stop',{body:{}});gate();
 assert.equal((await pending).error.data.reason,'verification_cancelled');
 assert.equal((await req(other,env,'/probe/ping',{body:{event_id:randomUUID()}})).status,409);
});
test('malformed subscribe/unsubscribe log only fixed categories no raw fields',async t=>{
 const {env}=fixture(t), {worker,received}=fake();
 const privateSentinel='NEVER-LOG-MARKER-9c42';
 const malformed=[
   ['params_not_object',[privateSentinel]],
   ['params_unknown_keys',{...params(),[privateSentinel]:privateSentinel}],
   ['params_meta_invalid',params({_meta:privateSentinel})],
   ['event_name_mismatch',params({name:privateSentinel})],
   ['event_arguments_not_empty_object',params({arguments:{[privateSentinel]:privateSentinel}})],
   ['delivery_missing',params({delivery:null})],
   ['delivery_not_webhook',params({delivery:{mode:privateSentinel}})],
   ['cursor_not_null',params({cursor:privateSentinel})],
   ['callback_url_type_or_length',params({delivery:{mode:'webhook',url:{contains:privateSentinel},secret}})],
   ['callback_url_parse_invalid',params({delivery:{mode:'webhook',url:privateSentinel,secret}})],
   ['callback_url_policy_rejected',params({delivery:{mode:'webhook',url:'http://callback.example.test/'+privateSentinel,secret}})],
 ];
 const onlySubscribe=[
   ['secret_prefix_invalid',params({delivery:{mode:'webhook',url:callback,secret:privateSentinel}})],
   ['secret_encoding_invalid',params({delivery:{mode:'webhook',url:callback,secret:'whsec_'+privateSentinel}})],
   ['secret_length_invalid',params({delivery:{mode:'webhook',url:callback,secret:'whsec_'+Buffer.alloc(12).toString('base64')}})],
   ['ttl_invalid',params({ttlMs:privateSentinel})],
 ];
 for(const method of ['events/subscribe','events/unsubscribe']){
   for(const [reason,p] of [...malformed,...(method==='events/subscribe'?onlySubscribe:[])]){
     const r=await rpc(worker,env,method,p);
     assert.equal(r.error.code,-32602);assert.deepEqual(r.error.data,{reason});
     const st=(await req(worker,env,'/probe/status')).data;
     assert.equal(st.method_calls.find(x=>x.method===method).last_outcome,reason);
     assert.ok(!JSON.stringify([r,st]).includes(privateSentinel));
     assert.ok(!JSON.stringify([r,st]).includes(secret));
     assert.ok(!JSON.stringify([r,st]).includes(callback));
   }
 }
 assert.equal(received.length,0);
 assert.equal(env.DB.db.prepare('SELECT count(*) AS n FROM probe_subscriptions').get().n,0);
});

test('MCP 2.0 request metadata is accepted without logging or affecting authorization',async t=>{
 const {env}=fixture(t),{worker,received}=fake();
 const marker='NEVER-LOG-MCP-METADATA-9342';
 const p=params({_meta:{'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{},unknown:marker}});
 const r=await rpc(worker,env,'events/subscribe',p);
 assert.ok(r.result,JSON.stringify(r));
 const st=(await req(worker,env,'/probe/status')).data;
 assert.ok(!JSON.stringify([r,st]).includes(marker));
 const u=await rpc(worker,env,'events/unsubscribe',p);
 assert.ok(u.result);
 assert.equal(received.length,1);
});

test('fixed public-domain categories do not expose hostname or allow outbound',async t=>{
 const {env}=fixture(t),{worker,received}=fake();
 for(const [host,reason] of [['api.openai.com','callback_host_api_openai_unapproved'],['chatgpt.com','callback_host_chatgpt_unapproved'],['secret-synthetic.openai.com','callback_host_openai_namespace_unapproved'],['secret-synthetic.chatgpt.com','callback_host_chatgpt_namespace_unapproved'],['openai.com.attacker.example','callback_host_not_approved']]){
   const r=await rpc(worker,env,'events/subscribe',params({delivery:{mode:'webhook',url:'https://'+host+'/synthetic',secret}}));
   assert.equal(r.error.code,-32015);assert.equal(r.error.data.reason,reason);
   assert.ok(!JSON.stringify([r,(await req(worker,env,'/probe/status')).data]).includes('secret-synthetic'));
 }
 assert.equal(received.length,0);
});

test('native public transport confines signed post to official namespace, blocks nonpublic DNS and redirects',async()=>{
 const events=[];
 const run=(a,aaaa)=>officialPublicTransport(async(url,o)=>{
   const u=new URL(url);events.push([u.hostname,o.method,o.redirect]);
   if(u.hostname==='cloudflare-dns.com'){
     assert.deepEqual(o.headers,{accept:'application/dns-json'});
     assert.equal(u.searchParams.get('name'),'callback.invalid.openai.com');
     return Response.json({Status:0,Answer:u.searchParams.get('type')==='A'?a:aaaa});
   }
   assert.equal(u.hostname,'callback.invalid.openai.com');
   assert.equal(o.redirect,'manual');assert.equal(o.method,'POST');
   return new Response(null,{status:302});
 });
 const opts={method:'POST',body:'{}',headers:{'webhook-signature':'synthetic'},signal:new AbortController().signal};
 const url='https://callback.invalid.openai.com/synthetic';
 await assert.rejects(()=>run([{type:1,data:'127.0.0.1'}],[])(url,opts),e=>e.reason==='callback_dns_not_public');
 assert.equal(events.filter(x=>x[1]==='POST').length,0);
 await assert.rejects(()=>run([{type:1,data:'8.8.8.8'}],[{type:28,data:'::1'}])(url,opts),e=>e.reason==='callback_dns_not_public');
 assert.equal(events.filter(x=>x[1]==='POST').length,0);
 await assert.rejects(()=>run([],[])('https://openai.com.evil.test/synthetic',opts),e=>e.reason==='callback_host_not_approved');
 assert.equal((await run([{type:1,data:'8.8.8.8'}],[])(url,opts)).status,302);
 assert.equal(events.filter(x=>x[1]==='POST').length,1);
});
