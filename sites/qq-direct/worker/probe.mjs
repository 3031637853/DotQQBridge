/**
 * Owner-authorized QQ trial. Event payload is opaque; real QQ message reference remains encrypted.
 * Never import QQ credentials or user messages. No global fetch() call.
 */
export const EVENT = 'qq.sites.inbox';
const TTL=10*60*1000, CACHE=2*60*1000, DEADLINE=10_000;
const SCHEMA={type:'object',properties:{},additionalProperties:false};
const ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc=new TextEncoder(),decoder=new TextDecoder();
const json=(obj,status=200)=>new Response(JSON.stringify(obj),{status,headers:{
  'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const now=()=>Date.now();
const base64=b=>btoa(String.fromCharCode(...new Uint8Array(b)));
const err=(code,message,reason)=>Object.assign(new Error(message),{rpcCode:code,reason});
const PARAM_REASONS=new Set([
 'invalid_params','params_not_object','params_unknown_keys','params_meta_invalid','event_name_mismatch',
 'event_arguments_not_empty_object','delivery_missing','delivery_not_webhook',
 'cursor_not_null','callback_url_type_or_length','callback_url_parse_invalid',
 'callback_url_policy_rejected','secret_prefix_invalid','secret_encoding_invalid',
 'secret_length_invalid','ttl_invalid'
]);
const CALLBACK_REASONS=new Set([
 'callback_dns_not_public','callback_dns_unavailable','callback_host_not_approved','callback_host_api_openai_unapproved','callback_host_chatgpt_unapproved','callback_host_openai_namespace_unapproved','callback_host_chatgpt_namespace_unapproved','public_address_validation_transport_unavailable',
 'storage_key_not_configured','response_too_large','timeout','redirect_rejected',
 'challenge_failed','transport_failed','callback_http_rejected','verification_cancelled',
 'verification_failed'
]);
const safeReason=reason=>PARAM_REASONS.has(reason)||CALLBACK_REASONS.has(reason)?reason:undefined;
const bad=(reason='invalid_params')=>err(-32602,'Invalid params',PARAM_REASONS.has(reason)?reason:'invalid_params');
const callbackError=(reason)=>err(-32015,'CallbackEndpointError',reason);
const optEq=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>keys.includes(k));
function b64(s,min,max,reportSecret=false){
  const encoding=()=>bad(reportSecret?'secret_encoding_invalid':'invalid_params');
  const length=()=>bad(reportSecret?'secret_length_invalid':'invalid_params');
  if(typeof s!=='string'||!/^[A-Za-z0-9+/]+={0,2}$/.test(s)||s.length>200)throw encoding();
  let raw;try{raw=Uint8Array.from(atob(s),x=>x.charCodeAt(0))}catch{throw encoding()}
  if(raw.length<min||raw.length>max)throw length();
  if(base64(raw)!==s)throw encoding();
  return raw;
}
function secret(s){if(typeof s!=='string'||!s.startsWith('whsec_'))throw bad('secret_prefix_invalid');return b64(s.slice(6),24,64,true)}
async function hash(s){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))),b=>b.toString(16).padStart(2,'0')).join('')}
function callbackUrl(raw){
  if(typeof raw!=='string'||raw.length>2048)throw bad('callback_url_type_or_length');
  let u;try{u=new URL(raw)}catch{throw bad('callback_url_parse_invalid')}
  if(u.protocol!=='https:'||u.username||u.password||u.hash||u.port||!(/^[a-z][a-z0-9.-]*\.[a-z]+$/.test(u.hostname))||u.hostname.endsWith('.localhost'))throw bad('callback_url_policy_rejected');
  return u;
}
function officialCallbackHost(h){return h.endsWith('.openai.com')&&h.length<=253&&h.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x));}
function verifyHost(u,env){
  const allowed=String(env.PROBE_CALLBACK_HOSTS||'').split(',').map(x=>x.trim().toLowerCase()).filter(Boolean);
  if(!allowed.includes(u.hostname)&&!(env.PROBE_OFFICIAL_PUBLIC_FETCH==='synthetic-only'&&officialCallbackHost(u.hostname))){
    // Fixed categories only; never log the hostname or the callback URL.
    const h=u.hostname.toLowerCase();
    const kind=h==='api.openai.com'?'callback_host_api_openai_unapproved':
      h==='chatgpt.com'?'callback_host_chatgpt_unapproved':
      h==='openai.com'||h.endsWith('.openai.com')?'callback_host_openai_namespace_unapproved':
      h.endsWith('.chatgpt.com')?'callback_host_chatgpt_namespace_unapproved':
      'callback_host_not_approved';
    throw callbackError(kind);
  }
}
function timingSafeEqual(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length||a.length>1024)return false;
  let d=0;for(let i=0;i<a.length;i++)d|=a.charCodeAt(i)^b.charCodeAt(i);return d===0;
}
async function prepare(key,id,eventId,data){
  const body=JSON.stringify(data),timestamp=String(Math.floor(now()/1000));
  const h=await crypto.subtle.importKey('raw',secret(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const sig=base64(await crypto.subtle.sign('HMAC',h,enc.encode(eventId+'.'+timestamp+'.'+body)));
  return {body,headers:{'Content-Type':'application/json','webhook-id':eventId,'webhook-timestamp':timestamp,'webhook-signature':'v1,'+sig,'X-MCP-Subscription-Id':id}};
}
async function aesKey(env){
  try{return await crypto.subtle.importKey('raw',b64(env.PROBE_STATE_KEY,32,32),'AES-GCM',false,['encrypt','decrypt'])}
  catch{throw callbackError('storage_key_not_configured')}
}
async function seal(env,id,obj){
  const iv=crypto.getRandomValues(new Uint8Array(12)),key=await aesKey(env);
  return base64(iv)+'.'+base64(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(id)},key,enc.encode(JSON.stringify(obj))));
}
async function open(env,id,value){
  const [iv,box]=value.split('.');
  return JSON.parse(decoder.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:Uint8Array.from(atob(iv),c=>c.charCodeAt(0)),additionalData:enc.encode(id)},await aesKey(env),Uint8Array.from(atob(box),c=>c.charCodeAt(0)))));
}
const rows=async(db,sql,...a)=>(await db.prepare(sql).bind(...a).all()).results;
const one=async(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=async(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const principal=req=>req.headers.get('oai-authenticated-user-id');
const AUDIT=new Set(['server/discover','initialize','tools/list','tools/call','events/list','events/subscribe','events/unsubscribe']);
async function audit(db,owner,method,outcome){
  if(!AUDIT.has(method))return;
  try{await run(db,"INSERT INTO probe_calls(principal,method,attempts,errors,last_at,last_outcome) VALUES(?,?,1,?,?,?) ON CONFLICT(principal,method) DO UPDATE SET attempts=attempts+1,errors=errors+excluded.errors,last_at=excluded.last_at,last_outcome=excluded.last_outcome",owner,method,outcome==='ok'?0:1,now(),outcome)}catch{/* auxiliary evidence must not change protocol results */}
}
const content=x=>({content:[{type:'text',text:JSON.stringify(x)}]});
function checkSubscriptionParams(p){
  // MCP 2.0 request metadata belongs in params._meta. Never log, store,
  // interpret as instructions or use metadata for authorization.
  if(!p||typeof p!=='object'||Array.isArray(p))throw bad('params_not_object');
  if(!optEq(p,['name','arguments','delivery','cursor','ttlMs','_meta']))throw bad('params_unknown_keys');
  if(p._meta!=null&&(typeof p._meta!=='object'||Array.isArray(p._meta)))throw bad('params_meta_invalid');
  if(p.name!==EVENT)throw bad('event_name_mismatch');
  if(!optEq(p.arguments||{},[]))throw bad('event_arguments_not_empty_object');
  if(!p.delivery)throw bad('delivery_missing');
  if(p.delivery.mode!=='webhook')throw bad('delivery_not_webhook');
  if(p.cursor!=null)throw bad('cursor_not_null');
  return callbackUrl(p.delivery.url);
}
async function status(db,owner){
  return {synthetic_only:true,
    method_calls:await rows(db,'SELECT method,attempts,errors,last_at,last_outcome FROM probe_calls WHERE principal=? ORDER BY method',owner),
    subscriptions:await rows(db,"SELECT state,reason,code,touched,expires,verified_at FROM probe_subscriptions WHERE principal=? ORDER BY touched DESC LIMIT 10",owner),
    deliveries:await rows(db,"SELECT id,state,http,created,finished,observed FROM probe_deliveries WHERE principal=? ORDER BY created DESC LIMIT 10",owner),
    warning:'HTTP receipt is not model wake; observed requires a separate matching tool call.'};
}
async function boundedJson(req){
  const reader=req.body?.getReader();if(!reader)throw bad();
  let n=0,buf=[];
  while(true){const {done,value}=await reader.read();if(done)break;n+=value.byteLength;if(n>8192){await reader.cancel();throw bad()}buf.push(value)}
  const a=new Uint8Array(n);let i=0;for(const b of buf){a.set(b,i);i+=b.length}
  try{return JSON.parse(decoder.decode(a))}catch{throw bad()}
}
async function boundedReply(resp,limit=2048){
  const r=resp.body?.getReader();if(!r)return '';
  let n=0,buf=[];
  while(true){const {done,value}=await r.read();if(done)break;n+=value.byteLength;if(n>limit){await r.cancel();throw callbackError('response_too_large')}buf.push(value)}
  const a=new Uint8Array(n);let i=0;for(const b of buf){a.set(b,i);i+=b.length}return decoder.decode(a);
}
async function callTransport(sender,env,u,key,id,eid,data,challenge=null){
  verifyHost(u,env);
  if(!sender)throw callbackError('public_address_validation_transport_unavailable');
  const signed=await prepare(key,id,eid,data);
  // Adapter contract: verify every DNS target at connection time, reject non-global
  // addresses and direct IPs, connect to verified destination preserving TLS hostname.
  // Only approved HTTPS destination; never forward caller credentials/headers; no redirects.
  const abort=new AbortController();let timeout;
  try{
    const elapsed=new Promise((_,reject)=>{timeout=setTimeout(()=>{abort.abort();reject(callbackError('timeout'))},DEADLINE)});
    const task=(async()=>{
      const reply=await sender(u.href,{method:'POST',...signed,redirect:'manual',signal:abort.signal});
      if((reply.status>=300&&reply.status<400)||reply.type==='opaqueredirect')throw callbackError('redirect_rejected');
      if(!reply.ok || challenge===null){
        if(reply.body)await reply.body.cancel();
        return {status:reply.status,verified:false};
      }
      let answer;try{answer=JSON.parse(await boundedReply(reply))}catch{throw callbackError('challenge_failed')}
      return {status:reply.status,verified:timingSafeEqual(answer?.challenge,challenge)};
    })();
    return await Promise.race([elapsed,task]);
  }catch(e){if(e?.rpcCode===-32015)throw e;throw callbackError('transport_failed')}
  finally{clearTimeout(timeout)}
}
export function createProbe({sendVerifiedCallback=null}={}){
 return {async fetch(req,env){
  const path=new URL(req.url).pathname,owner=principal(req);let requestId=null,method=null;
  if(!owner||owner.length>512)return json({error:'authenticated_private_site_required'},401);
  if(!env.DB)return json({error:'d1_not_bound'},503);
  const db=env.DB;
  try{
    if(path==='/'&&req.method==='GET')return new Response(PAGE,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    if(path==='/probe/status'&&req.method==='GET')return json(await status(db,owner));
    if(path==='/probe/ping'||path==='/probe/stop'){
      if(req.method!=='POST'||req.headers.get('origin')!==new URL(req.url).origin||!String(req.headers.get('content-type')).includes('application/json'))return json({error:'same_origin_post_required'},403);
      const body=await boundedJson(req);
      if(path==='/probe/stop'){
        if(!optEq(body,[]))throw bad();
        await run(db,"UPDATE probe_subscriptions SET state='stopped',secret_box=NULL,touched=? WHERE principal=?",now(),owner);return json({state:'stopped'});
      }
      if(!optEq(body,['event_id'])||!ID.test(body.event_id||''))throw bad();
      const eid=body.event_id;
      const existing=await one(db,'SELECT id,state,http,created,finished,observed FROM probe_deliveries WHERE id=? AND principal=?',eid,owner);
      if(existing)return json({deduplicated:true,delivery:existing});
      const candidates=await rows(db,"SELECT id,generation,secret_box,expires FROM probe_subscriptions WHERE principal=? AND state='active' AND expires>?",owner,now());
      if(candidates.length!==1)return json({error:'exactly_one_verified_subscription_required',active_count:candidates.length},409);
      const s=candidates[0];
      const started=now();
      const reservation=await run(db,"INSERT OR IGNORE INTO probe_deliveries(id,principal,subscription_id,state,created) VALUES(?,?,?,'reserved',?)",eid,owner,s.id,started);
      if(!reservation.meta.changes)return json({error:'event_already_reserved'},409);
      let code=null,state='uncertain';
      try{
        const material=await open(env,s.id,s.secret_box);
        // Recheck after async decrypt before dispatch; a request already in flight
        // cannot be recalled if the owner unsubscribes at precisely that instant.
        const live=await one(db,"SELECT 1 AS ok FROM probe_subscriptions WHERE id=? AND generation=? AND state='active' AND expires>?",s.id,s.generation,now());
        if(!live){state='cancelled'}
        else {
          const reply=await callTransport(sendVerifiedCallback,env,callbackUrl(material.url),material.secret,s.id,eid,{eventId:eid,name:EVENT,timestamp:new Date(started).toISOString(),data:{probe_id:eid},cursor:null});
          code=reply.status;state=code>=200&&code<300?'callback_accepted':code>=400&&code<500?'callback_rejected':'uncertain';
        }
      }catch(e){state=e?.reason==='public_address_validation_transport_unavailable'?'transport_blocked':'uncertain'}
      await run(db,'UPDATE probe_deliveries SET state=?,http=?,finished=? WHERE id=? AND principal=?',state,code,now(),eid,owner);
      return json({id:eid,state,http:code,note:'Synthetic callback receipt only; no model wake asserted.'},state==='callback_accepted'?200:502);
    }
    if(path!=='/mcp'||req.method!=='POST')return json({error:'not_found'},404);
    const r=await boundedJson(req);requestId=r.id??null;
    if(r.jsonrpc!=='2.0'||typeof r.method!=='string')throw err(-32600,'Invalid Request');
    method=r.method;const p=r.params||{};let result;
    switch(r.method){
      case 'server/discover':result={resultType:'complete',supportedVersions:['2026-07-28'],capabilities:{tools:{},events:{}}};break;
      case 'initialize':result={protocolVersion:'2025-03-26',capabilities:{tools:{},events:{}},serverInfo:{name:'synthetic-wake-probe',version:'0.1'}};break;
      case 'notifications/initialized':return new Response(null,{status:204});
      case 'ping':result={};break;
      case 'tools/list':result={tools:[{name:'probe_status',description:'Read synthetic subscription and event receipts only.',inputSchema:SCHEMA},{name:'probe_observed',description:'Record having actually observed a specific synthetic event in this task. Never call merely from a status receipt.',inputSchema:{type:'object',properties:{event_id:{type:'string'}},required:['event_id'],additionalProperties:false}}]};break;
      case 'events/list':result={events:[{name:EVENT,description:'The authorized Sites WebSocket listener creates an opaque event ID when a new paired-owner QQ message is durably pending. No conversation text in the event.',delivery:['webhook'],inputSchema:SCHEMA,payloadSchema:{type:'object',properties:{probe_id:{type:'string'}},required:['probe_id'],additionalProperties:false}}]};break;
      case 'tools/call':{
        const a=p.arguments||{};
        if(p.name==='probe_status'&&optEq(a,[]))result=content(await status(db,owner));
        else if(p.name==='probe_observed'&&optEq(a,['event_id'])&&ID.test(a.event_id||'')){
          const eid=a.event_id,updated=await run(db,"UPDATE probe_deliveries SET observed=COALESCE(observed,?) WHERE id=? AND principal=? AND state IN ('reserved','callback_accepted')",now(),eid,owner);
          result=updated.meta.changes?content({id:eid,observed:true,note:'Tool observation, not independently proved cold wake.'}):{isError:true,...content({error:'matching synthetic delivery not found'})};
        }else throw bad();
        break;
      }
      case 'events/unsubscribe':{
        const u=checkSubscriptionParams(p),id='sub_'+await hash(JSON.stringify([owner,EVENT,u.href]));
        await run(db,"UPDATE probe_subscriptions SET state='stopped',secret_box=NULL,touched=? WHERE id=? AND principal=?",now(),id,owner);result={};break;
      }
      case 'events/subscribe':{
        const u=checkSubscriptionParams(p);secret(p.delivery.secret);
        const id='sub_'+await hash(JSON.stringify([owner,EVENT,u.href])),gen=crypto.randomUUID(),t=now();
        const lifetime=p.ttlMs==null?TTL:p.ttlMs;if(!Number.isInteger(lifetime)||lifetime<=0)throw bad('ttl_invalid');
        const expires=t+Math.min(lifetime,TTL),cached=await one(db,'SELECT * FROM probe_subscriptions WHERE id=? AND principal=?',id,owner);
        let code=null;
        // Save only sanitized attempt state before any external contact; never log
        // callback URL, signing key, challenge or raw response body.
        try{
          verifyHost(u,env);
          if(!sendVerifiedCallback)throw callbackError('public_address_validation_transport_unavailable');
          if(cached?.state==='active'&&cached.expires>t&&cached.verified_at>t-CACHE){
            const prev=await open(env,id,cached.secret_box);
            if(timingSafeEqual(prev.secret,p.delivery.secret)){
              const refreshed=await run(db,"UPDATE probe_subscriptions SET expires=?,touched=? WHERE id=? AND state='active' AND generation=?",expires,t,id,cached.generation);
              if(!refreshed.meta.changes)throw callbackError('verification_cancelled');
              result={id,refreshBefore:new Date(expires).toISOString(),cursor:null,truncated:false};break;
            }
          }
          const box=await seal(env,id,{url:u.href,secret:p.delivery.secret});
          await run(db,"INSERT INTO probe_subscriptions(id,principal,generation,state,touched,expires) VALUES(?,?,?,'verifying',?,?) ON CONFLICT(id) DO UPDATE SET generation=excluded.generation,state='verifying',reason=NULL,code=NULL,touched=excluded.touched,expires=excluded.expires,secret_box=NULL",id,owner,gen,t,expires);
          const challenge=crypto.randomUUID()+crypto.randomUUID();
          const v=await callTransport(sendVerifiedCallback,env,u,p.delivery.secret,id,'verify_'+crypto.randomUUID(),{type:'verification',challenge},challenge);
          code=v.status;
          if(!v.verified||now()>expires||now()-t>DEADLINE)throw callbackError(v.status>=200&&v.status<300?'challenge_failed':'callback_http_rejected');
          const a=await run(db,"UPDATE probe_subscriptions SET state='active',code=?,touched=?,verified_at=?,secret_box=? WHERE id=? AND generation=? AND state='verifying'",code,now(),now(),box,id,gen);
          if(!a.meta.changes)throw callbackError('verification_cancelled');
          result={id,refreshBefore:new Date(expires).toISOString(),cursor:null,truncated:false};
        }catch(e){
          // Update matching in-flight generation only; do not resurrect an unsubscribed subscription.
          const reason=e?.rpcCode===-32015&&CALLBACK_REASONS.has(e.reason)?e.reason:'verification_failed';
          await run(db,"INSERT INTO probe_subscriptions(id,principal,generation,state,reason,code,touched,expires) VALUES(?,?,?,'blocked',?,?,?,?) ON CONFLICT(id) DO UPDATE SET state='blocked',reason=excluded.reason,code=excluded.code,touched=excluded.touched,secret_box=NULL WHERE probe_subscriptions.generation=excluded.generation AND probe_subscriptions.state='verifying'",id,owner,gen,reason,code,now(),expires);
          throw callbackError(reason);
        }break;
      }
      default:throw err(-32601,'Method not found');
    }
    await audit(db,owner,method,'ok');
    if(!('id' in r))return new Response(null,{status:204});
    return json({jsonrpc:'2.0',id:requestId,result});
  }catch(e){
    if(path==='/mcp')await audit(db,owner,method,safeReason(e?.reason)||(e?.rpcCode===-32602?'invalid_params':'rpc_error'));
    if(path==='/mcp')return json({jsonrpc:'2.0',id:requestId,error:{code:e?.rpcCode||-32603,message:e?.rpcCode===-32602?'Invalid params':e?.rpcCode===-32015?'CallbackEndpointError':e?.rpcCode===-32601?'Method not found':e?.rpcCode===-32600?'Invalid Request':'Internal error',...(safeReason(e?.reason)?{data:{reason:safeReason(e.reason)}}:{})}});
    return json({error:e?.rpcCode?'invalid_probe_request':'internal_error'},400);
  }
 }};
}
// The hosted Cloudflare global fetch automatically blocks private/reserved/internal
// connection targets (published Workers runtime contract). This narrow synthetic
// transport also restricts the callback to the authenticated platform's OpenAI
// namespace, independently preflights DNS, retains HTTPS hostname for native TLS
// verification, and never follows a redirect. It does not send QQ or user data.
// Source: https://developers.cloudflare.com/workers/runtime-apis/fetch/#outbound-fetch-ip-protections
function publicV4(v){
  if(!/^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/.test(v))return false;
  const [a,b,c,d]=v.split('.').map(Number);
  if([a,b,c,d].some(x=>x>255))return false;
  if(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||
    a===192&&(b===168||b===0&&(c===0||c===2)||b===88&&c===99)||
    a===100&&b>=64&&b<=127||a===198&&(b===18||b===19||b===51&&c===100)||a===203&&b===0&&c===113)return false;
  return true;
}
function publicV6(v){
  // Conservative subset of globally routable unicast; reject special-purpose,
  // mapped, link-local, multicast, transition and documentation networks.
  if(typeof v!=='string'||! /^[a-f0-9:]+$/i.test(v))return false;
  const h=v.split(':').map(x=>x.toLowerCase());
  if(h.some(x=>x.length>4)||v.split('::').length>2||(!v.includes('::')&&h.length!==8)||h.filter(Boolean).length>8)return false;
  const a=parseInt(h[0]||'0',16),b=parseInt(h[1]||'0',16);
  return a>=0x2000&&a<=0x3fff&&!(a===0x2001&&(b<=0x01ff||b===0xdb8))&&a!==0x2002&&a!==0x3fff;
}
export function officialPublicTransport(fetchImpl=fetch){
 return async (url,opts)=>{
   const u=callbackUrl(url);
   if(!officialCallbackHost(u.hostname))throw callbackError('callback_host_not_approved');
   let addresses=0;
   for(const [type,num,valid] of [['A',1,publicV4],['AAAA',28,publicV6]]){
     // Known public resolver; only the official hostname, never callback path,
     // payload, secret or user message, is supplied in these DNS queries.
     let ans;
     try{
       const q=new URL('https://cloudflare-dns.com/dns-query');
       q.searchParams.set('name',u.hostname);q.searchParams.set('type',type);
       const r=await fetchImpl(q.href,{method:'GET',headers:{accept:'application/dns-json'},redirect:'manual',signal:opts.signal});
       if(!r.ok)throw Error('dns');
       ans=JSON.parse(await boundedReply(r,16384));
     }catch{throw callbackError('callback_dns_unavailable')}
     if(ans.Status!==0||!Array.isArray(ans.Answer??[]))throw callbackError('callback_dns_unavailable');
     for(const record of ans.Answer??[]){
       if(record.type===num){
         if(typeof record.data!=='string'||!valid(record.data))throw callbackError('callback_dns_not_public');
         addresses++;
       }
     }
   }
   if(!addresses)throw callbackError('callback_dns_not_public');
   // Native Cloudflare public fetch enforces its public-IP restrictions against
   // the actual destination when opening the connection; application DNS
   // preflight is only defense-in-depth, not a client-side IP pin.
   return fetchImpl(u.href,{...opts,redirect:'manual'});
 };
}
export default createProbe({sendVerifiedCallback:officialPublicTransport()});
const PAGE=`<!doctype html><html lang=zh><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Dot 事件唤醒探针</title><style>body{font:16px system-ui;max-width:680px;margin:3rem auto;padding:0 1.3rem;background:#f5f7fa;color:#213449}button{font:inherit;padding:12px;border:1px solid #536e89;border-radius:8px;background:white;margin:6px}pre{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.6;background:white;padding:18px;border-radius:12px}</style><h1>事件唤醒探针</h1><p>仅合成测试编号，无 QQ 数据。回调受理 ≠ 模型已启动。仅在通过平台官方域名及安全网络校验后，发送合成 webhook。</p><button id="ping">发一个合成事件</button><button id="status">读取记录</button><button id="stop">停止本探针订阅</button><pre id="out">尚未测试</pre><script>const out=document.querySelector('#out');async function call(path,data){try{const r=await fetch(path,data?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}:{});out.textContent=JSON.stringify(await r.json(),null,2)}catch{out.textContent='请求失败；没有证据表明事件已送达'}}document.querySelector('#status').onclick=()=>call('/probe/status');document.querySelector('#ping').onclick=()=>call('/probe/ping',{event_id:crypto.randomUUID()});document.querySelector('#stop').onclick=()=>call('/probe/stop',{});</script></html>`;
