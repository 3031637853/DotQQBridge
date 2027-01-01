const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const isId=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const isHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const keys=(x,allowed,required=allowed)=>obj(x)&&Object.keys(x).every(k=>allowed.includes(k))&&required.every(k=>Object.hasOwn(x,k));
const epoch=x=>Number.isSafeInteger(x)&&x>0;
const json=(x,status=200)=>new Response(JSON.stringify(x),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const one=(db,sql,...a)=>db.prepare(sql).bind(...a).first();
const run=(db,sql,...a)=>db.prepare(sql).bind(...a).run();
const all=async(db,sql,...a)=>(await db.prepare(sql).bind(...a).all()).results;
const bytes=x=>Uint8Array.from(atob(x),v=>v.charCodeAt(0));
const hex=x=>Array.from(new Uint8Array(x),v=>v.toString(16).padStart(2,'0')).join('');
function b64(value){const a=new Uint8Array(value);let s='';for(let off=0;off<a.length;off+=8192)s+=String.fromCharCode(...a.subarray(off,off+8192));return btoa(s)}
const hash=async s=>hex(await crypto.subtle.digest('SHA-256',enc.encode(s)));
const NOW="CAST((julianday('now')-2440587.5)*86400000 AS INTEGER)";
const LEASE_MS=35000;
const FENCE=`EXISTS(SELECT 1 FROM hold_lease l JOIN hold_control c ON c.singleton=1 AND c.epoch=l.mode_epoch AND c.mode='direct' WHERE l.singleton=1 AND l.run_id=? AND l.generation=? AND l.lease_until>${NOW} AND l.gateway_state!='stopping')`;
const MODE_FENCE="EXISTS(SELECT 1 FROM hold_control c WHERE c.singleton=1 AND c.mode='direct' AND c.epoch=? AND c.binding_sha256=?)";
const BLOCKED_LEGACY="EXISTS(SELECT 1 FROM hold_legacy_ledger g WHERE g.message_hash=q.message_hash AND g.legacy_state!='pending')";
const MEDIA_HOSTS=new Set(['multimedia.nt.qq.com','multimedia.nt.qq.com.cn','grouptalk.c2c.qq.com','gchat.qpic.cn','c2cpicdw.qpic.cn']);
const STATES=new Set(['pending','accepted','reserved','uncertain','rejected']);
const enabled=env=>env.HOLD_ALLOWED==='yes'&&env.HOLD_DIRECT_REPLY==='yes';
function shortSecret(s,max){return typeof s==='string'&&s.length>0&&s.length<=max&&!/[\x00-\x20\x7f]/.test(s)}
async function bindingHash(env){if(!shortSecret(env.QQ_APP_ID,128)||!shortSecret(env.QQ_BOT_SECRET,4096)||!shortSecret(env.QQ_OWNER_OPENID,512))return null;return hash('DotQQBridge/binding/v1\0'+env.QQ_APP_ID+'\0'+env.QQ_OWNER_OPENID)}
async function control(env){return one(env.DB,'SELECT mode,epoch,binding_sha256,updated_at FROM hold_control WHERE singleton=1')}
async function activeMode(env){const c=await control(env),h=await bindingHash(env);return enabled(env)&&c?.mode==='direct'&&h&&h===c.binding_sha256?c:null}
async function boundedBytes(body,limit){
 const r=body?.getReader();if(!r)throw Error('body');let n=0,parts=[];
 try{while(true){const {done,value}=await r.read();if(done)break;n+=value.byteLength;if(n>limit)throw Error('large');parts.push(value)}}finally{void r.cancel().catch(()=>{});r.releaseLock()}
 const b=new Uint8Array(n);let k=0;for(const p of parts){b.set(p,k);k+=p.length}return b;
}
// v2 signs a unique request ID and the exact method, origin, path and timestamp.
// v1 is intentionally rejected. Existing PSK/config stay valid; upgrade client.
async function signed(req,env){
 const u=new URL(req.url),ts=req.headers.get('X-Relay-Timestamp'),sig=req.headers.get('X-Relay-Signature');
 if(req.headers.get('X-Relay-Version')!=='2'||!/^application\/json(?:\s*;|$)/i.test(req.headers.get('Content-Type')||'')||u.protocol!=='https:'||u.pathname!=='/hold'||u.search||u.hash||!ts||!/^\d{10}$/.test(ts)||Math.abs(Number(ts)-Math.floor(Date.now()/1000))>120||!sig||!(/^[a-f0-9]{64}$/i).test(sig))return null;
 try{
  const raw=await boundedBytes(req.body,512),secret=bytes(env.RELAY_HMAC_KEY);if(secret.length!==32)return null;
  const k=await crypto.subtle.importKey('raw',secret,{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const prefix=enc.encode('DotQQBridge/hold/v2\nPOST\n'+u.origin+'\n/hold\n'+ts+'\n'),b=new Uint8Array(prefix.length+raw.length);b.set(prefix);b.set(raw,prefix.length);
  if(!await crypto.subtle.verify('HMAC',k,Uint8Array.from(sig.match(/../g),x=>parseInt(x,16)),b))return null;
  const p=JSON.parse(dec.decode(raw));if(!keys(p,['duration_seconds','run_id'])||!isId(p.run_id)||p.run_id!==p.run_id.toLowerCase()||!Number.isInteger(p.duration_seconds)||p.duration_seconds<30||p.duration_seconds>720)return null;
  return p;
 }catch{return null}
}
async function rawKey(env){const a=bytes(env.PROBE_STATE_KEY);if(a.length!==32)throw Error('key');return a}
async function boxKey(env,purpose,legacy=false){
 if(legacy)return crypto.subtle.importKey('raw',await rawKey(env),'AES-GCM',false,['decrypt']);
 // Purpose separation without a new secret or breaking the existing sealed rows.
 const root=await crypto.subtle.importKey('raw',await rawKey(env),'HKDF',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:enc.encode('DotQQBridge/hold/v2'),info:enc.encode(purpose)},root,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
const aad=(purpose,id)=>enc.encode('DotQQBridge/hold/v2/'+purpose+'/'+id);
async function box(env,purpose,id,value){
 const iv=crypto.getRandomValues(new Uint8Array(12)),k=await boxKey(env,purpose),plain=enc.encode(JSON.stringify(value));
 if(plain.byteLength>160*1024)throw Error('box_limit');
 return 'v2.'+b64(iv)+'.'+b64(await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(purpose,id)},k,plain));
}
async function unbox(env,purpose,id,value,legacyId=id){
 if(typeof value!=='string'||value.length>2*1024*1024)throw Error('box');
 const bits=value.split('.'),v2=bits[0]==='v2';
 if(bits.length!==(v2?3:2))throw Error('box');
 const [iv,p]=v2?bits.slice(1):bits,k=await boxKey(env,purpose,!v2);
 const nonce=bytes(iv);if(nonce.length!==12)throw Error('box');
 return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce,additionalData:v2?aad(purpose,id):enc.encode(legacyId)},k,bytes(p))));
}
export async function rate(env,category,limit){
 const minute=Math.floor(Date.now()/60000);
 const a=await run(env.DB,'INSERT INTO hold_rate_limits(category,minute,count) VALUES(?,?,1) ON CONFLICT(category,minute) DO UPDATE SET count=count+1 WHERE count<?',category,minute,limit);
 // Bounded storage. Only once on the start of a minute's accepted use.
 if(a.meta.changes)await run(env.DB,'DELETE FROM hold_rate_limits WHERE minute<?',minute-10);
 return !!a.meta.changes;
}
function media(item){
 if(!obj(item)||typeof item.url!=='string'||item.url.length>4096||/[\x00-\x20\x7f\\]/.test(item.url))return null;
 let u;try{u=new URL(item.url)}catch{return null}
 if(u.protocol!=='https:'||!MEDIA_HOSTS.has(u.hostname)||u.username||u.password||u.hash||(u.port&&u.port!=='443'))return null;
 return {url:u.href,content_type:typeof item.content_type==='string'&&item.content_type.length<=120&&!/[\x00-\x1f\x7f]/.test(item.content_type)?item.content_type:'',size:Number.isSafeInteger(item.size)&&item.size>=0&&item.size<=100*1024*1024?item.size:null};
}
const metadata=a=>Array.isArray(a)?a.slice(0,16).map((x,i)=>({part:i+1,content_type:typeof x?.content_type==='string'?x.content_type.slice(0,120):'',size:Number.isSafeInteger(x?.size)?x.size:null})):[];
async function fenceLive(env,f){return !!await one(env.DB,`SELECT 1 live WHERE ${FENCE}`,...f)}
async function wake(env,owner,origin,probe,eid,f){
 // Each wake reservation is atomically fenced. A prior in-flight callback may
 // finish after stop (cannot recall it); its opaque receipt is still recorded.
 const a=await run(env.DB,`UPDATE hold_queue SET wake_state='reserved',wake_generation=? WHERE event_id=? AND wake_state='pending' AND ${FENCE}`,f[1],eid,...f);
 if(!a.meta.changes)return;
 let state='blocked';
 try{
  if(await rate(env,'wake',30)&&await fenceLive(env,f)){
   state='uncertain';
   const r=await probe.fetch(new Request(origin+'/probe/ping',{method:'POST',headers:{'oai-authenticated-user-id':owner,origin,'content-type':'application/json'},body:JSON.stringify({event_id:eid})}),env);
   const v=await r.json();if(r.ok&&v.state==='callback_accepted')state='callback_accepted';else if(r.status===409)state='blocked';
  }
 }catch{state='uncertain'}
 await run(env.DB,"UPDATE hold_queue SET wake_state=? WHERE event_id=? AND wake_generation=? AND wake_state='reserved'",state,eid,f[1]);
}
async function enqueue(env,owner,origin,probe,row,f,onMetadata){
 if(!row||typeof row.id!=='string'||!row.id||row.id.length>512)throw Error('message');
 const raw=typeof row.content==='string'?row.content:'',input=Array.isArray(row.attachments)?row.attachments:[];
 const content=raw.slice(0,16000),attachments=input.slice(0,16).map(media).filter(Boolean);
 const truncated=content!==raw||attachments.length!==input.length;
 const sentAt=Number.isSafeInteger(row.sent_at)?row.sent_at:null;
 const msg={id:row.id,content,attachments,truncated};
 if(!msg.content&&!msg.attachments.length)throw Error('empty_message');
 const key=await hash(msg.id),eid=crypto.randomUUID(),sealed=await box(env,'message',eid,msg);
 // Fence is in the INSERT itself, not a preceding SELECT. Ignore a true
 // duplicate only if this same lease still owns the durable row.
 await run(env.DB,`INSERT INTO hold_queue(message_hash,event_id,message_box,received_at,sent_at,wake_state,import_state)
 SELECT ?,?,?,${NOW},?,'pending','pending' WHERE ${FENCE}
 ON CONFLICT(message_hash) DO NOTHING`,key,eid,sealed,sentAt,...f);
 const saved=await one(env.DB,`SELECT event_id,wake_state,received_at,sent_at FROM hold_queue WHERE message_hash=? AND ${FENCE}`,key,...f);
 if(!saved)throw Error('lease_lost');
 // Only metadata from a durable, fenced row, no raw QQ ID or content.
 onMetadata?.({event_id:saved.event_id,received_at:saved.received_at,qq_sent_at:saved.sent_at??null});
 if(truncated)await run(env.DB,`UPDATE hold_lease SET last_gap_category='message_truncated' WHERE singleton=1 AND run_id=? AND generation=? AND ${FENCE}`,...f,...f);
 if(saved.wake_state==='pending')await wake(env,owner,origin,probe,saved.event_id,f);
}
export async function holdModeStatus(env){
 const c=await control(env),h=await bindingHash(env);
 return {mode:c?.mode??'paused',epoch:c?.epoch??null,binding_bound:!!c?.binding_sha256,binding_matches:!!h&&h===c?.binding_sha256,enabled:enabled(env),updated_at:c?.updated_at??null};
}
export async function holdModeSet(env,args){
 if(!keys(args,['expected_epoch','mode','reconciled'],['expected_epoch','mode'])||!epoch(args.expected_epoch)||!['paused','direct'].includes(args.mode)||(Object.hasOwn(args,'reconciled')&&typeof args.reconciled!=='boolean'))return {state:'invalid'};
 const c=await control(env);
 if(!c||c.epoch!==args.expected_epoch)return {state:'epoch_conflict',...(await holdModeStatus(env))};
 if(args.mode===c.mode)return {state:'unchanged',...(await holdModeStatus(env))};
 if(args.mode==='paused'){
  const a=await run(env.DB,`UPDATE hold_control SET mode='paused',epoch=epoch+1,updated_at=${NOW} WHERE singleton=1 AND epoch=?`,args.expected_epoch);
  if(a.meta.changes)await run(env.DB,"UPDATE hold_lease SET gateway_state='stopping' WHERE singleton=1 AND mode_epoch<?",args.expected_epoch+1);
  return {state:a.meta.changes?'paused':'epoch_conflict',...(await holdModeStatus(env))};
 }
 const h=await bindingHash(env);
 if(!enabled(env)||!h||args.reconciled!==true)return {state:'explicit_reconciliation_required',...(await holdModeStatus(env))};
 if(c.binding_sha256&&h!==c.binding_sha256)return {state:'bot_binding_mismatch',...(await holdModeStatus(env))};
 const a=await run(env.DB,`UPDATE hold_control SET mode='direct',epoch=epoch+1,binding_sha256=?,updated_at=${NOW}
 WHERE singleton=1 AND epoch=? AND mode='paused' AND (binding_sha256 IS NULL OR binding_sha256=?) AND NOT EXISTS(SELECT 1 FROM hold_lease WHERE lease_until>${NOW})`,h,args.expected_epoch,h);
 return {state:a.meta.changes?'direct':'lease_busy_or_epoch_conflict',...(await holdModeStatus(env))};
}
export async function holdStatus(env){
 const lease=await one(env.DB,'SELECT started_at,lease_until,last_tick,ticks,gateway_state,last_ack_at,last_handshake,last_gap_category FROM hold_lease WHERE singleton=1');
 const queue=await all(env.DB,'SELECT import_state,wake_state,COUNT(*) n FROM hold_queue GROUP BY import_state,wake_state');
 const replies=await all(env.DB,'SELECT state,COUNT(*) n FROM hold_direct_reply GROUP BY state');
 const legacy=await all(env.DB,'SELECT legacy_state,COUNT(*) n FROM hold_legacy_ledger GROUP BY legacy_state');
 return {...await holdModeStatus(env),lease,queue,replies,legacy};
}
// The old import-and-reply route is deliberately disabled: no two live writers.
export async function holdPending(){return {pending:[],state:'legacy_disabled'}}
export async function holdImported(){return {state:'legacy_disabled'}}
export async function holdInbox(env){
 if(!await activeMode(env))return {state:'disabled',pending:[]};
 const rows=await all(env.DB,`SELECT q.event_id,q.message_box,q.received_at,q.sent_at FROM hold_queue q LEFT JOIN hold_direct_reply r ON q.event_id=r.event_id WHERE q.import_state='pending' AND r.event_id IS NULL AND NOT ${BLOCKED_LEGACY} ORDER BY q.received_at LIMIT 10`);
 const pending=[];for(const r of rows){const m=await unbox(env,'message',r.event_id,r.message_box);pending.push({event_id:r.event_id,received_at:r.received_at,qq_sent_at:r.sent_at??null,content:m.content,attachments:metadata(m.attachments),truncated:m.truncated===true});}return {pending};
}
export async function holdAttachment(env,args){
 if(!keys(args,['event_id','part'])||!isId(args.event_id)||!Number.isInteger(args.part)||args.part<1||args.part>16)return {state:'invalid'};
 if(!await activeMode(env))return {state:'disabled'};
 const r=await one(env.DB,'SELECT message_box FROM hold_queue WHERE event_id=?',args.event_id);
 if(!r)return {state:'missing'};
 const m=await unbox(env,'message',args.event_id,r.message_box),a=media(m.attachments?.[args.part-1]);
 return a?{state:'available',...a}:{state:'missing'};
}
async function qqJson(response){const raw=await boundedBytes(response.body,32768);const value=JSON.parse(dec.decode(raw));if(!obj(value))throw Error('response');return value}
export async function holdReply(env,args,transport=fetch){
 const c=await activeMode(env);if(!c)return {state:'disabled'};
 if(!keys(args,['event_id','text'])||!isId(args.event_id)||typeof args.text!=='string'||!args.text.trim()||args.text.length>1800||enc.encode(args.text).byteLength>7200)return {state:'invalid'};
 const eid=args.event_id,replyBox=await box(env,'reply',eid,{text:args.text});
 // One SQL statement checks writer epoch and tombstones and reserves exactly
 // one direct reply. This also blocks a reconciled prior legacy/trial send.
 const a=await run(env.DB,`INSERT INTO hold_direct_reply(event_id,reply_box,state,reserved_at,mode_epoch)
 SELECT q.event_id,?,'reserved',${NOW},? FROM hold_queue q
 WHERE q.event_id=? AND q.import_state='pending' AND NOT ${BLOCKED_LEGACY} AND ${MODE_FENCE}
 ON CONFLICT(event_id) DO NOTHING`,replyBox,c.epoch,eid,c.epoch,c.binding_sha256);
 if(!a.meta.changes){
  const r=await one(env.DB,'SELECT state,http_status,completed_at,receipt_sha256 FROM hold_direct_reply WHERE event_id=?',eid);
  if(r)return {event_id:eid,state:r.state,http:r.http_status??null,completed_at:r.completed_at??null,receipt_sha256:r.receipt_sha256??null};
  const g=await one(env.DB,'SELECT legacy_state FROM hold_legacy_ledger WHERE message_hash=(SELECT message_hash FROM hold_queue WHERE event_id=?)',eid);
  return {event_id:eid,state:g&&g.legacy_state!=='pending'?'legacy_'+g.legacy_state:'missing_or_mode_changed'};
 }
 let state='uncertain',http=null,receiptBox=null,receiptHash=null,didPost=false;
 try{
  const row=await one(env.DB,'SELECT message_box FROM hold_queue WHERE event_id=?',eid);
  const msg=await unbox(env,'message',eid,row.message_box);
  const tr=await transport('https://api.bot.qq.com/app/getAppAccessToken',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({appId:env.QQ_APP_ID,clientSecret:env.QQ_BOT_SECRET}),signal:AbortSignal.timeout(10000)});
  if(!tr.ok){state='rejected';void tr.body?.cancel().catch(()=>{});throw Error('token_rejected')}
  const token=(await qqJson(tr)).access_token;if(!shortSecret(token,4096)){state='rejected';throw Error('token_missing')}
  // A stop after reservation prevents any not-yet-started QQ send, without
  // retrying it implicitly. In-flight sends cannot be recalled.
  if(!await one(env.DB,`SELECT 1 live WHERE ${MODE_FENCE}`,c.epoch,c.binding_sha256)){state='rejected';throw Error('mode_changed')}
  didPost=true;
  const resp=await transport('https://api.bot.qq.com/v2/users/'+encodeURIComponent(env.QQ_OWNER_OPENID)+'/messages',{method:'POST',redirect:'error',headers:{Authorization:'QQBot '+token,'Content-Type':'application/json'},body:JSON.stringify({msg_type:0,msg_id:msg.id,msg_seq:1,content:args.text}),signal:AbortSignal.timeout(10000)});
  http=resp.status;
  if(resp.ok){const v=await qqJson(resp);if(shortSecret(v.id,1024)){receiptHash=await hash(v.id);receiptBox=await box(env,'receipt',eid,{id:v.id});state='accepted';}}
  else {if(http>=400&&http<500)state='rejected';void resp.body?.cancel().catch(()=>{})}
 }catch{if(!didPost)state='rejected'}
 // Finishing precisely this irreversible reservation is safe after pause:
 // no second sender is authorized and the original outcome must be retained.
 const completed=Date.now();await run(env.DB,"UPDATE hold_direct_reply SET state=?,http_status=?,completed_at=?,receipt_box=?,receipt_sha256=? WHERE event_id=? AND state='reserved' AND mode_epoch=?",state,http,completed,receiptBox,receiptHash,eid,c.epoch);
 return {event_id:eid,state,http,completed_at:completed,receipt_sha256:receiptHash};
}
export async function holdHistory(env){
 if(!await activeMode(env))return {state:'disabled',messages:[]};
 const rows=await all(env.DB,"SELECT q.event_id,q.message_box,q.received_at,q.sent_at,q.import_state,r.reply_box,r.state,r.completed_at,g.legacy_state FROM hold_queue q LEFT JOIN hold_direct_reply r ON q.event_id=r.event_id LEFT JOIN hold_legacy_ledger g ON q.message_hash=g.message_hash ORDER BY q.received_at DESC LIMIT 30");
 const messages=[];for(const r of rows){const m=await unbox(env,'message',r.event_id,r.message_box);const reply=r.reply_box?await unbox(env,'reply',r.event_id,r.reply_box,r.event_id+':reply'):null;messages.push({event_id:r.event_id,received_at:r.received_at,qq_sent_at:r.sent_at??null,content:m.content,attachment_count:Array.isArray(m.attachments)?m.attachments.length:0,reply:reply?.text??null,state:r.state||(r.legacy_state&&r.legacy_state!=='pending'?'legacy_'+r.legacy_state:r.import_state),completed_at:r.completed_at??null,truncated:m.truncated===true});}return {messages};
}
// Owner-only archive of private content. No raw transport message/receipt
// identifier, credential, or attachment download URL fields are exported.
// Exact known secret material is removed if accidentally present in text.
function archiveText(value,env,msg,receipt){
 if(typeof value!=='string')return null;
 const secretNames=['QQ_APP_ID','QQ_BOT_SECRET','QQ_OWNER_OPENID','RELAY_HMAC_KEY','PROBE_STATE_KEY','QQ_EXPECTED_OWNER_PRINCIPAL','QQ_ROUTE_TOKEN','QQ_SERVICE_TOKEN','SITE_SERVICE_TOKEN'];
 const materials=[...secretNames.map(k=>env[k]),msg?.id,receipt?.id,...(Array.isArray(msg?.attachments)?msg.attachments.map(a=>a?.url):[])].filter(x=>typeof x==='string'&&x.length>=4).sort((a,b)=>b.length-a.length);
 let result=value;for(const material of new Set(materials))result=result.split(material).join('[已隐藏]');
 // Common authorization/token formats, regardless of whether configured here.
 return result.replace(/\bBearer[ \t]+[^\s"'<>]{8,}/gi,'Bearer [已隐藏]').replace(/\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{16,}|whsec_[A-Za-z0-9+/=]{24,})\b/g,'[已隐藏]');
}
export async function holdArchiveExport(env,args={}){
 if(!keys(args,['cursor','limit'],[])||(args.cursor!=null&&!isHash(args.cursor))||(args.limit!=null&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>20)))return {state:'invalid',rows:[],next_cursor:null};
 const c=await control(env),h=await bindingHash(env);if(c?.binding_sha256&&h!==c.binding_sha256)return {state:'bot_binding_mismatch',rows:[],next_cursor:null};
 const cursor=args.cursor??'',limit=args.limit??10;
 const rows=await all(env.DB,"SELECT q.message_hash,q.event_id,q.message_box,q.sent_at,q.received_at,q.import_state,r.reply_box,r.receipt_box,r.state,r.completed_at,g.legacy_state FROM hold_queue q LEFT JOIN hold_direct_reply r ON q.event_id=r.event_id LEFT JOIN hold_legacy_ledger g ON q.message_hash=g.message_hash WHERE q.message_hash>? ORDER BY q.message_hash LIMIT ?",cursor,limit+1);
 const page=rows.slice(0,limit),output=[];
 for(const r of page){
  const m=await unbox(env,'message',r.event_id,r.message_box),reply=r.reply_box?await unbox(env,'reply',r.event_id,r.reply_box,r.event_id+':reply'):null,receipt=r.receipt_box?await unbox(env,'receipt',r.event_id,r.receipt_box):null;
  output.push({message_hash:r.message_hash,event_id:r.event_id,qq_sent_at:r.sent_at??null,received_at:r.received_at,content:archiveText(m.content,env,m,receipt),attachment_count:Array.isArray(m.attachments)?m.attachments.length:0,reply:archiveText(reply?.text,env,m,receipt),state:r.state||(r.legacy_state&&r.legacy_state!=='pending'?'legacy_'+r.legacy_state:r.import_state),completed_at:r.completed_at??null});
 }
 return {rows:output,next_cursor:rows.length>limit?page.at(-1).message_hash:null};
}
export async function holdReconcileExport(env,args={}){
 if(!keys(args,['cursor','limit'],[])||(args.cursor!=null&&!isHash(args.cursor))||(args.limit!=null&&(!Number.isInteger(args.limit)||args.limit<1||args.limit>100)))return {state:'invalid'};
 const cursor=args.cursor??'',limit=args.limit??50;
 const rows=await all(env.DB,`WITH hashes AS (SELECT message_hash FROM hold_queue WHERE message_hash>? UNION SELECT message_hash FROM hold_legacy_ledger WHERE message_hash>? ORDER BY message_hash LIMIT ?)
 SELECT h.message_hash,q.event_id,q.received_at,q.sent_at AS qq_sent_at,q.import_state,q.wake_state,r.state AS reply_state,r.http_status AS reply_http,r.completed_at,r.receipt_sha256,g.legacy_state,g.receipt_sha256 AS legacy_receipt_sha256 FROM hashes h LEFT JOIN hold_queue q ON h.message_hash=q.message_hash LEFT JOIN hold_direct_reply r ON q.event_id=r.event_id LEFT JOIN hold_legacy_ledger g ON h.message_hash=g.message_hash ORDER BY h.message_hash`,cursor,cursor,limit+1);
 const page=rows.slice(0,limit),c=await control(env);
 return {hash_algorithm:'sha256-utf8-qq-message-id',mode:c?.mode??'paused',epoch:c?.epoch??null,rows:page,next_cursor:rows.length>limit?page.at(-1).message_hash:null};
}
export async function holdReconcileApply(env,args){
 if(!keys(args,['epoch','rows'])||!epoch(args.epoch)||!Array.isArray(args.rows)||args.rows.length<1||args.rows.length>50)return {state:'invalid'};
 const seen=new Set();
 for(const r of args.rows){
  if(!keys(r,['message_hash','event_id','state','receipt_sha256'],['message_hash','state'])||!isHash(r.message_hash)||seen.has(r.message_hash)||!STATES.has(r.state)||(r.event_id!=null&&!isId(r.event_id))||(r.receipt_sha256!=null&&!isHash(r.receipt_sha256)))return {state:'invalid'};
  seen.add(r.message_hash);
 }
 const c=await control(env);if(c?.mode!=='paused'||c.epoch!==args.epoch)return {state:'pause_or_epoch_required'};
 const rows=[];
 for(const r of args.rows){
  const existing=await one(env.DB,'SELECT event_id FROM hold_queue WHERE message_hash=?',r.message_hash);
  if(r.event_id!=null&&r.event_id!==existing?.event_id){rows.push({message_hash:r.message_hash,state:'mismatch'});continue}
  const a=await run(env.DB,`INSERT INTO hold_legacy_ledger(message_hash,legacy_state,receipt_sha256,updated_at)
 SELECT ?,?,?,${NOW} WHERE EXISTS(SELECT 1 FROM hold_control WHERE singleton=1 AND mode='paused' AND epoch=?)
 ON CONFLICT(message_hash) DO UPDATE SET legacy_state=excluded.legacy_state,receipt_sha256=COALESCE(hold_legacy_ledger.receipt_sha256,excluded.receipt_sha256),updated_at=excluded.updated_at
 WHERE (hold_legacy_ledger.legacy_state='pending' OR hold_legacy_ledger.legacy_state=excluded.legacy_state) AND (hold_legacy_ledger.receipt_sha256 IS NULL OR excluded.receipt_sha256 IS NULL OR hold_legacy_ledger.receipt_sha256=excluded.receipt_sha256)`,r.message_hash,r.state,r.receipt_sha256??null,args.epoch);
  if(!a.meta.changes){rows.push({message_hash:r.message_hash,state:'conflict_or_mode_changed'});continue}
  // Exact hash confirmation of a genuinely unsent local record releases
  // the old import flag only while paused. Never release a direct reservation.
  if(r.state==='pending')await run(env.DB,`UPDATE hold_queue SET import_state='pending',imported_at=NULL WHERE message_hash=? AND import_state='imported' AND NOT EXISTS(SELECT 1 FROM hold_direct_reply WHERE event_id=hold_queue.event_id) AND EXISTS(SELECT 1 FROM hold_control WHERE singleton=1 AND mode='paused' AND epoch=?)`,r.message_hash,args.epoch);
  rows.push({message_hash:r.message_hash,state:'applied'});
 }
 return {state:'processed',rows};
}
export async function holdStop(env){
 const c=await control(env);if(!c)return {state:'disabled'};
 if(c.mode==='paused')return {state:'paused',...(await holdModeStatus(env))};
 return holdModeSet(env,{expected_epoch:c.epoch,mode:'paused'});
}
export async function holdIngress(req,env,{owner,probe,runGateway}){
 if(req.method!=='POST'||!enabled(env)||!owner)return json({state:'disabled'},404);
 const p=await signed(req,env);if(!p)return json({state:'unauthorized'},401);
 const c=await activeMode(env);if(!c)return json({state:'paused_or_binding_mismatch'},403);
 // A nonce is consumed once even if a competing holder is busy. Signed
 // retries use a fresh run ID. No replay after release within time window.
 if(!await rate(env,'hold_start',12))return json({state:'rate_limited'},429);
 const nonce=await run(env.DB,`INSERT OR IGNORE INTO hold_request_nonces(nonce,used_at,expires_at) VALUES(?,${NOW},${NOW}+600000)`,p.run_id);
 if(!nonce.meta.changes)return json({state:'replayed'},409);
 await run(env.DB,`DELETE FROM hold_request_nonces WHERE expires_at<${NOW}`);
 const start=Date.now(),deadline=start+p.duration_seconds*1000,rid=p.run_id,origin=new URL(req.url).origin;
 const got=await run(env.DB,`INSERT INTO hold_lease(singleton,run_id,started_at,lease_until,last_tick,ticks,gateway_state,generation,mode_epoch)
 SELECT 1,?,${NOW},${NOW}+${LEASE_MS},${NOW},0,'connecting',1,? WHERE ${MODE_FENCE}
 ON CONFLICT(singleton) DO UPDATE SET run_id=excluded.run_id,started_at=excluded.started_at,lease_until=excluded.lease_until,last_tick=excluded.last_tick,ticks=0,gateway_state='connecting',generation=hold_lease.generation+1,mode_epoch=excluded.mode_epoch,last_ack_at=NULL,last_handshake=NULL,last_gap_category=NULL
 WHERE hold_lease.lease_until<=${NOW} AND ${MODE_FENCE}`,rid,c.epoch,c.epoch,c.binding_sha256,c.epoch,c.binding_sha256);
 if(!got.meta.changes)return json({state:'busy'},409);
 const acquired=await one(env.DB,'SELECT generation FROM hold_lease WHERE singleton=1 AND run_id=? AND mode_epoch=?',rid,c.epoch);
 if(!acquired)return json({state:'lease_lost'},409);
 const f=[rid,acquired.generation];
 const abort=new AbortController(),state={gateway_state:'connecting',connected:false,last_ack_at:null,last_handshake:null};
 let finished=false,ticks=0,timer=null,closing=null;
 const leaseLive=async()=>!abort.signal.aborted&&Date.now()<deadline&&await fenceLive(env,f);
 const release=async()=>{if(closing)return closing;closing=run(env.DB,`UPDATE hold_lease SET lease_until=0,gateway_state='stopped',last_tick=${NOW} WHERE singleton=1 AND run_id=? AND generation=?`,...f).catch(()=>{});return closing};
 const stop=()=>{if(finished)return;finished=true;clearTimeout(timer);abort.abort();req.signal?.removeEventListener('abort',stop)};
 if(req.signal?.aborted){stop();await release();return json({state:'cancelled'},409)}
 req.signal?.addEventListener('abort',stop,{once:true});
 let emitMetadata=()=>{},flushMetadata=()=>{};
 const stream=new ReadableStream({
  start(controller){
   const metadataPending=[];let metadataDropped=0;
   flushMetadata=()=>{
    while(!finished&&metadataPending.length&&controller.desiredSize>0){
     const m=metadataPending.shift();controller.enqueue(enc.encode(JSON.stringify({type:'message_metadata',run_id:rid,...m})+'\n'));
    }
   };
   emitMetadata=m=>{
    if(finished)return;
    if(metadataPending.length>=32){metadataDropped++;return}
    metadataPending.push(m);
    try{flushMetadata()}catch{stop();try{controller.close()}catch{}}
   };
   async function tick(){
    try{
     if(finished)return;
     // Don't continually enqueue or renew while the response is backpressured.
     if(Date.now()>=deadline||controller.desiredSize<=0||!await leaseLive()){stop();try{controller.close()}catch{};return}
     const t=Date.now();ticks++;
     const a=await run(env.DB,`UPDATE hold_lease SET lease_until=${NOW}+${LEASE_MS},last_tick=${NOW},ticks=?,gateway_state=?,last_ack_at=?,last_handshake=? WHERE singleton=1 AND run_id=? AND generation=? AND ${FENCE}`,ticks,state.gateway_state||'unknown',state.last_ack_at||null,state.last_handshake||null,...f,...f);
     if(!a.meta.changes){stop();try{controller.close()}catch{};return}
     controller.enqueue(enc.encode(JSON.stringify({type:'tick',run_id:rid,tick:ticks,at:t,gateway_state:state.gateway_state,last_ack_age_ms:state.last_ack_at?Math.max(0,t-state.last_ack_at):null,connected:!!state.connected,metadata_dropped:metadataDropped})+'\n'));
     timer=setTimeout(tick,10000);
    }catch{stop();try{controller.close()}catch{}}
   }
   // Only the authorized, finite and actually consumed HTTP response can
   // host the gateway. No detached worker or fabricated lifecycle mechanism.
   void tick();
   void runGateway({
    env,signal:abort.signal,state,isLeaseLive:leaseLive,
    loadSession:async()=>{if(!await leaseLive())throw Error('lease_lost');const r=await one(env.DB,`SELECT session_box FROM hold_session WHERE singleton=1 AND ${FENCE}`,...f);return r?.session_box?unbox(env,'session','qq-session',r.session_box):null},
    saveSession:async(value)=>{const sealed=value?await box(env,'session','qq-session',value):null;const a=await run(env.DB,`INSERT INTO hold_session(singleton,session_box,updated_at) SELECT 1,?,${NOW} WHERE ${FENCE} ON CONFLICT(singleton) DO UPDATE SET session_box=excluded.session_box,updated_at=excluded.updated_at`,sealed,...f);if(!a.meta.changes)throw Error('lease_lost')},
    onOwnerMessage:async(row)=>enqueue(env,owner,origin,probe,row,f,emitMetadata),
    onGap:async(category)=>{if(typeof category==='string'&&/^[a-z0-9_]{1,64}$/.test(category))await run(env.DB,`UPDATE hold_lease SET last_gap_category=? WHERE singleton=1 AND run_id=? AND generation=? AND ${FENCE}`,category,...f,...f)}
   }).catch(()=>{state.gateway_state='gateway_failed';state.connected=false}).finally(async()=>{if(!finished){stop();try{controller.close()}catch{}}await release()});
  },
  pull(){flushMetadata()},
  cancel(){stop()}
 });
 return new Response(stream,{headers:{'Content-Type':'application/x-ndjson; charset=utf-8','Cache-Control':'no-store, no-transform','X-Content-Type-Options':'nosniff'}});
}
