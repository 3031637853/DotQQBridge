// Formal private receiver. This application relies on the verified Sites edge
// to authenticate the owner principal and strip caller-injected auth headers.
// The separate /hold requests use the platform service access + v2 HMAC.
import probe from './probe.mjs';
import {holdIngress,holdStatus,holdStop,holdInbox,holdReply,holdHistory,holdAttachment,holdModeStatus,holdModeSet,holdReconcileExport,holdReconcileApply,holdArchiveExport,rate} from './hold.mjs';
import {runGateway} from './gateway.mjs';
const dec=new TextDecoder('utf-8',{fatal:true});
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const result=(id,v)=>json({jsonrpc:'2.0',id,result:{content:[{type:'text',text:JSON.stringify(v)}]}});
const error=(id,code,message)=>json({jsonrpc:'2.0',id,error:{code,message}});
const one=async(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const run=async(db,sql,...args)=>db.prepare(sql).bind(...args).run();
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const isId=x=>typeof x==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x);
const noArgs=a=>a==null||obj(a)&&Object.keys(a).length===0;
const schema=(properties={},required=[])=>({type:'object',properties,required,additionalProperties:false});
const TOOL=(name,description,inputSchema=schema())=>({name,description,inputSchema});
const cursor={type:['string','null'],pattern:'^[0-9a-f]{64}$'};
const limit=(max)=>({type:'integer',minimum:1,maximum:max});
const ID={type:'string',format:'uuid'};
const EPOCH={type:'integer',minimum:1};
const HASH={type:'string',pattern:'^[0-9a-f]{64}$'};
const TOOLS=[
 TOOL('qq_hold_status','Owner-only gateway/lease health and aggregate queue counters. No chats or credentials.'),
 TOOL('qq_inbox','Read pending paired-owner QQ messages. Contains private content; never expose to shared/group conversations. Reply only to the actual event ID.'),
 TOOL('qq_reply','Send exactly one reply to an actual pending owner event. A reservation or uncertain outcome is never automatically retried.',schema({event_id:ID,text:{type:'string',minLength:1,maxLength:1800}},['event_id','text'])),
 TOOL('qq_history','Latest owner-only private message/reply history. Only read when needed.'),
 TOOL('qq_attachment','Retrieve one explicitly needed owner attachment URL, verified QQ HTTPS metadata, private context only.',schema({event_id:ID,part:{type:'integer',minimum:1,maximum:16}},['event_id','part'])),
 TOOL('qq_hold_stop','Durably pause both new QQ gateway holds and direct sends; explicit owner stop only.'),
 TOOL('qq_mode_status','Check formal single-writer mode and epoch; no account identifier.'),
 TOOL('qq_mode_set','Owner explicit mode change. Before direct, verify old writer and automation stopped, reconcile actual message hashes/receipts; use reconciled=true only after this. Paused is durable.',schema({expected_epoch:EPOCH,mode:{type:'string',enum:['paused','direct']},reconciled:{type:'boolean'}},['expected_epoch','mode'])),
 TOOL('qq_reconcile_export','Owner-only paginated hash/status/hashed receipt ledger; no chat contents or original message identifiers.',schema({cursor,limit:limit(100)})),
 TOOL('qq_reconcile_apply','While paused and at the same epoch, apply independently verified exact legacy message hash/status tombstones. Never infer duplicate messages by matching text or time.',schema({epoch:EPOCH,rows:{type:'array',minItems:1,maxItems:50,items:schema({message_hash:HASH,event_id:{type:['string','null']},state:{type:'string',enum:['pending','accepted','reserved','uncertain','rejected']},receipt_sha256:{type:['string','null']}},['message_hash','state'])}},['epoch','rows'])),
 TOOL('qq_archive_export','Owner-only private archive page; includes message/reply text, timestamp, hashed ID; no original transport IDs, account identifiers, credentials or attachment URLs. Store only in owner-authorized durable private storage.',schema({cursor,limit:limit(20)})),
];
const handlers={
 qq_hold_status:[holdStatus,'read',120,true],
 qq_inbox:[holdInbox,'read',120,true],
 qq_reply:[holdReply,'send',20,false],
 qq_history:[holdHistory,'read',120,true],
 qq_attachment:[holdAttachment,'attachment',20,false],
 qq_hold_stop:[holdStop,'control',12,true],
 qq_mode_status:[holdModeStatus,'read',120,true],
 qq_mode_set:[holdModeSet,'control',12,false],
 qq_reconcile_export:[holdReconcileExport,'reconcile',60,false],
 qq_reconcile_apply:[holdReconcileApply,'reconcile',60,false],
 qq_archive_export:[holdArchiveExport,'archive',60,false],
};
async function bounded(req,limit=16384){
 const rd=req.body?.getReader();if(!rd)throw Error('body');let n=0,chunks=[];
 try{while(true){const {done,value}=await rd.read();if(done)break;n+=value.byteLength;if(n>limit)throw Error('large');chunks.push(value)}}finally{void rd.cancel().catch(()=>{});rd.releaseLock()}
 const b=new Uint8Array(n);let off=0;for(const c of chunks){b.set(c,off);off+=c.length}return JSON.parse(dec.decode(b));
}
function validRPC(r){
 if(!obj(r)||r.jsonrpc!=='2.0'||typeof r.method!=='string'||r.method.length>80||!Object.keys(r).every(k=>['jsonrpc','id','method','params'].includes(k)))return false;
 if(Object.hasOwn(r,'id')&&!(r.id===null||typeof r.id==='string'&&r.id.length<=256||typeof r.id==='number'&&Number.isSafeInteger(r.id)))return false;
 return r.params==null||obj(r.params);
}
const htmlEscape=x=>String(x??'unknown').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
async function home(env){
 const s=await holdStatus(env),lease=s.lease??{},connected=lease.lease_until>Date.now()&&lease.gateway_state==='ready';
 const html='<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>DotQQBridge 私有连接</title><style>body{font:16px system-ui,sans-serif;max-width:38rem;margin:3rem auto;padding:0 1.2rem;color:#182737;background:#f7f8fa}main{background:white;border:1px solid #ddd;border-radius:14px;padding:1.5rem}dt{font-weight:600;margin-top:.8rem}dd{margin:.4rem 0}</style><main><h1>DotQQBridge</h1><p>仅已验证所有者可读。页面不显示帐号标识、聊天或凭据。</p><dl><dt>模式</dt><dd>'+htmlEscape(s.mode)+'</dd><dt>网关连接</dt><dd>'+(connected?'已就绪（须结合真实心跳验证）':'未就绪')+'</dd><dt>最近心跳</dt><dd>'+htmlEscape(Number.isFinite(lease.last_ack_at)?new Date(lease.last_ack_at).toISOString():'尚未观察')+'</dd></dl><p>此页面仅用于健康检查；浏览器打开它不会建立或保活 QQ 连接。需要所有者授权的云电脑客户端通过平台私有服务访问和 v2 签名建立真实、有限 HTTP 响应流。请由 Dot 按文档验证和管理连接。</p></main></html>';
 return new Response(html,{headers:{'Content-Type':'text/html;charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'Referrer-Policy':'no-referrer'}});
}
export default {async fetch(req,env){
 const u=new URL(req.url),pr=req.headers.get('oai-authenticated-user-id');
 // No legacy trial/callback, relay, transport probes or public management.
 // Authentication and owner principal must be independently verified by the
 // private Sites deployment; do not set this flag to work around that boundary.
 if(!['/hold','/mcp','/'].includes(u.pathname))return json({error:'not_found'},404);
 if(!env.DB||env.QQ_AUTH_TRUSTED!=='yes')return json({error:'not_ready'},503);
 let requestId=null;
 try{
  let owner=await one(env.DB,'SELECT principal FROM qq_owner WHERE singleton=1');
  // Existing enrolled owner is immutable. A fresh deployment requires a
  // separately established exact expected principal, never first caller wins.
  if(!owner&&env.QQ_ENROLL==='owner-private'&&typeof env.QQ_EXPECTED_OWNER_PRINCIPAL==='string'&&env.QQ_EXPECTED_OWNER_PRINCIPAL.length>0&&pr===env.QQ_EXPECTED_OWNER_PRINCIPAL&&u.pathname==='/mcp'&&req.method==='POST'){
   await run(env.DB,'INSERT OR IGNORE INTO qq_owner(singleton,principal,enrolled) VALUES(1,?,?)',pr,Date.now());
   owner=await one(env.DB,'SELECT principal FROM qq_owner WHERE singleton=1');
  }
  if(u.pathname==='/hold')return await holdIngress(req,env,{owner:owner?.principal,probe,runGateway});
  if(!owner||!pr||pr!==owner.principal)return json({error:'unauthorized'},401);
  if(u.pathname==='/')return req.method==='GET'?await home(env):json({error:'not_found'},404);
  if(req.method!=='POST'||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')||''))return json({error:'not_found'},404);
  let rpc;try{rpc=await bounded(req)}catch{return error(null,-32602,'Invalid params')}
  if(!validRPC(rpc))return error(null,-32600,'Invalid Request');
  requestId=rpc.id??null;
  if(rpc.method==='tools/call'){
   if(!Object.hasOwn(rpc,'id')||!obj(rpc.params)||!Object.keys(rpc.params).every(k=>['name','arguments','_meta'].includes(k))||typeof rpc.params.name!=='string')return error(requestId,-32600,'Invalid Request');
   const a=rpc.params.arguments??{};
   const h=Object.hasOwn(handlers,rpc.params.name)?handlers[rpc.params.name]:null;
   if(h){
    const [fn,category,max,empty]=h;
    if(!obj(a)||(empty&&!noArgs(a)))return error(requestId,-32602,'Invalid params');
    if(!await rate(env,category,max))return error(requestId,-32029,'Rate limited');
    const value=await fn(env,a);return result(requestId,value);
   }
   if(!['probe_status','probe_observed'].includes(rpc.params.name))return error(requestId,-32601,'Method not found');
  }
  if(!['server/discover','initialize','notifications/initialized','ping','tools/list','tools/call','events/list','events/subscribe','events/unsubscribe'].includes(rpc.method))return error(requestId,-32601,'Method not found');
  if(!await rate(env,rpc.method.startsWith('events/')?'subscription':'protocol',rpc.method.startsWith('events/')?12:120))return error(requestId,-32029,'Rate limited');
  // Exactly one bounded parse; reconstruct the private protocol request.
  // No untrusted original header, body stream, or external URL is reused.
  const r=await probe.fetch(new Request(u.origin+'/mcp',{method:'POST',headers:{'oai-authenticated-user-id':owner.principal,'content-type':'application/json'},body:JSON.stringify(rpc)}),env);
  if(rpc.method==='tools/list'&&r.ok){const v=await r.json();v.result.tools.push(...TOOLS);return json(v);}
  return r;
 }catch{return error(requestId,-32603,'Internal error')}
}};
