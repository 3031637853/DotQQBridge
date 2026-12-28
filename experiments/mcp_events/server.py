"""Private, owner-only stdio MCP + event protocol probe.
Default: local synthetic fixture/no network. Live callback is fail-closed unless
an operator explicitly configures a verified exact callback host and network.
"""
import argparse,base64,datetime,hashlib,hmac,http.client,ipaddress,json,os,secrets,socket,sqlite3,ssl,sys,threading,time
from pathlib import Path
from urllib.parse import urlsplit
ROOT=Path(__file__).resolve().parents[2]
sys.path.insert(0,str(ROOT/'src'))
from bridge import Inbox,binding,PRIVATE,reply_parts
os.umask(0o077)
EVENT='qq.private.message.received'
SCHEMA={'name':EVENT,'description':'A message from the paired QQ owner has been durably queued. Use qq_pending to read it.','delivery':['webhook'],'inputSchema':{'type':'object','properties':{},'additionalProperties':False},'payloadSchema':{'type':'object','properties':{'ordinal':{'type':'integer'}},'required':['ordinal'],'additionalProperties':False}}
def iso(t):return datetime.datetime.fromtimestamp(t,datetime.timezone.utc).isoformat()
def body_bytes(value):return json.dumps(value,ensure_ascii=False,separators=(',',':'),allow_nan=False).encode()
def secret_key(s):
 if not isinstance(s,str) or not s.startswith('whsec_'):raise ValueError('invalid signing key')
 k=base64.b64decode(s[6:],validate=True)
 if not 24<=len(k)<=64:raise ValueError('invalid key length')
 return k
def signed(sid,key,eid,payload,at=None):
 timestamp=str(int(time.time() if at is None else at));body=body_bytes(payload)
 sig=base64.b64encode(hmac.digest(secret_key(key),f'{eid}.{timestamp}.'.encode()+body,'sha256')).decode()
 return body,{'Content-Type':'application/json','webhook-id':eid,'webhook-timestamp':timestamp,'webhook-signature':'v1,'+sig,'X-MCP-Subscription-Id':sid}
def url_parts(url,host_allow):
 u=urlsplit(url)
 if u.scheme!='https' or not u.hostname or u.username or u.password or u.fragment or u.port not in (None,443) or u.hostname.lower() not in host_allow:raise ValueError('callback not approved')
 return u
class PinnedHTTPS(http.client.HTTPSConnection):
 def __init__(self,host,ip):
  super().__init__(host,443,timeout=10,context=ssl.create_default_context());self.ip=ip
 def connect(self):
  self.sock=self._context.wrap_socket(socket.create_connection((self.ip,443),timeout=self.timeout),server_hostname=self.host)
def post_verified(url,body,headers,hosts):
 u=url_parts(url,hosts)
 addrs=socket.getaddrinfo(u.hostname,443,type=socket.SOCK_STREAM)
 ips=list(dict.fromkeys(a[4][0] for a in addrs))
 if not ips or not all(ipaddress.ip_address(x).is_global for x in ips):raise ValueError('non-public callback address')
 # TLS original hostname, no proxy bypass; this requires permitted direct DNS/TLS.
 # If that path is unavailable, fail closed; operator may select a compliant host.
 c=PinnedHTTPS(u.hostname,ips[0])
 try:
  c.request('POST',(u.path or '/')+('?' + u.query if u.query else ''),body,headers)
  r=c.getresponse();data=r.read(65537)
  if len(data)>65536:raise ValueError('response too large')
  if 300<=r.status<400:raise ValueError('redirect forbidden')
  return r.status,data
 finally:c.close()

class Server:
 def __init__(self,queue_path,state_path,owner,hosts=(),transport=None,live=False):
  self.q=Inbox(queue_path,owner);self.state=sqlite3.connect(state_path,timeout=10);self.state.row_factory=sqlite3.Row
  self.state.execute('PRAGMA journal_mode=WAL');self.state.execute('PRAGMA synchronous=FULL')
  self.state.executescript("""
  CREATE TABLE IF NOT EXISTS subs(id TEXT PRIMARY KEY, url TEXT NOT NULL, secret TEXT NOT NULL, expires REAL NOT NULL, after_ordinal INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS deliveries(sid TEXT NOT NULL, ordinal INTEGER NOT NULL, event_id TEXT NOT NULL, status TEXT NOT NULL, attempts INTEGER NOT NULL, next_at REAL NOT NULL, PRIMARY KEY(sid,ordinal));
  """)
  self.hosts=set(hosts);self.transport=transport;self.live=live
 def post(self,url,body,headers):
  if self.transport:return self.transport(url,body,headers)
  if not self.live:raise ValueError('probe has no live callback')
  return post_verified(url,body,headers,self.hosts)
 def subscribe(self,p):
  if p.get('name')!=EVENT or p.get('arguments',{})!={} or p.get('cursor') is not None:raise ValueError('unsupported event/arguments')
  d=p.get('delivery',{})
  if d.get('mode')!='webhook':raise ValueError('unsupported delivery')
  url=d.get('url');key=d.get('secret')
  # Record only sanitized candidate hostname; never URL path or supplied secret.
  # Operator still has to verify/allowlist exactly this end point prior to sending.
  u=urlsplit(str(url));host=u.hostname or ''
  if host and all(c.isalnum() or c in '.-' for c in host) and len(host)<=253:
   with (Path(self.state.execute('pragma database_list').fetchone()[2]).parent/'callback-host.json').open('w') as f:json.dump({'hostname':host,'https':u.scheme=='https','at':time.time()},f)
  url_parts(url,self.hosts);secret_key(key)
  sid='sub_'+hashlib.sha256(('paired-owner|'+EVENT+'|'+url).encode()).hexdigest()[:36]
  if self.state.execute('SELECT 1 FROM subs WHERE id!=? AND expires>?',(sid,time.time())).fetchone():raise ValueError('another subscription is active')
  ttl=p.get('ttlMs',86400000)
  if ttl is None:ttl=86400000
  if not isinstance(ttl,int) or isinstance(ttl,bool) or ttl<=0:raise ValueError('invalid ttl')
  ttl=min(ttl,86400000)
  eid='verify_'+secrets.token_hex(16);ch=secrets.token_urlsafe(24);b,h=signed(sid,key,eid,{'type':'verification','challenge':ch})
  status,raw=self.post(url,b,h)
  if not 200<=status<300 or not hmac.compare_digest(str(json.loads(raw).get('challenge','')),ch):raise ValueError('challenge_failed')
  last=self.q.db.execute("SELECT coalesce(max(ordinal),0) FROM messages WHERE source='owner'").fetchone()[0]
  expiry=time.time()+ttl/1000
  with self.state:
   self.state.execute("INSERT INTO subs VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET secret=excluded.secret,expires=excluded.expires",(sid,url,key,expiry,last))
  return {'id':sid,'refreshBefore':iso(expiry),'cursor':None,'truncated':False}
 def unsubscribe(self,p):
  if p.get('name')!=EVENT or p.get('arguments',{})!={}:raise ValueError('unsupported event')
  url=p.get('delivery',{}).get('url') or p.get('url')
  sid='sub_'+hashlib.sha256(('paired-owner|'+EVENT+'|'+str(url)).encode()).hexdigest()[:36]
  with self.state:
   self.state.execute('DELETE FROM subs WHERE id=?',(sid,))
   self.state.execute('DELETE FROM deliveries WHERE sid=?',(sid,))
  return {}
 def pump(self):
  now=time.time()
  for sub in self.state.execute('SELECT * FROM subs WHERE expires>?',(now,)).fetchall():
   sid=sub['id']
   for row in self.q.db.execute("SELECT ordinal,received FROM messages WHERE source='owner' AND status='pending' AND ordinal>? ORDER BY ordinal LIMIT 100",(sub['after_ordinal'],)):
    oid=row['ordinal'];eid='evt_'+hashlib.sha256(f'{sid}:{oid}'.encode()).hexdigest()[:36]
    with self.state:self.state.execute("INSERT OR IGNORE INTO deliveries VALUES(?,?,?,'pending',0,?)",(sid,oid,eid,now))
   for d in self.state.execute("SELECT * FROM deliveries WHERE sid=? AND status IN ('pending','retry') AND next_at<=? ORDER BY ordinal LIMIT 20",(sid,now)).fetchall():
    row=self.q.db.execute("SELECT received,status FROM messages WHERE ordinal=? AND source='owner'",(d['ordinal'],)).fetchone()
    if not row or row['status']!='pending':
     with self.state:self.state.execute("UPDATE deliveries SET status='cancelled' WHERE sid=? AND ordinal=?",(sid,d['ordinal']))
     continue
    payload={'eventId':d['event_id'],'name':EVENT,'timestamp':iso(row['received']),'data':{'ordinal':d['ordinal']},'cursor':None}
    b,h=signed(sid,sub['secret'],d['event_id'],payload)
    try:status,_=self.post(sub['url'],b,h)
    except Exception:status=503
    state='accepted' if 200<=status<300 else 'retry' if (status==429 or status>=500) and d['attempts']<6 else 'failed'
    with self.state:self.state.execute("UPDATE deliveries SET status=?,attempts=attempts+1,next_at=? WHERE sid=? AND ordinal=?",(state,time.time()+min(300,2**(d['attempts']+1)),sid,d['ordinal']))
 def dispatch(self,m,p):
  if m=='initialize':return {'protocolVersion':p.get('protocolVersion') if p.get('protocolVersion') in ('2025-03-26','2025-06-18','2025-11-25') else '2025-03-26','capabilities':{'tools':{},'events':{}},'serverInfo':{'name':'31-private-qq','version':'0.1.1'}}
  if m=='server/discover':return {'resultType':'complete','supportedVersions':['2026-07-28'],'capabilities':{'tools':{},'events':{}},'_meta':{'io.modelcontextprotocol/serverInfo':{'name':'31-private-qq','version':'0.1.1'}},'ttlMs':0,'cacheScope':'private'}
  if m=='ping':return {}
  if m=='events/list':return {'events':[SCHEMA]}
  if m=='events/subscribe':return self.subscribe(p)
  if m=='events/unsubscribe':return self.unsubscribe(p)
  if m=='tools/list':return {'tools':[
   {'name':'qq_status','description':'See only the bound QQ mailbox status and unread counts.','inputSchema':{'type':'object','properties':{},'additionalProperties':False},'annotations':{'readOnlyHint':True}},
   {'name':'qq_pending','description':'Read newly queued texts from the paired owner only, no other QQ conversation.','inputSchema':{'type':'object','properties':{},'additionalProperties':False},'annotations':{'readOnlyHint':True}},
   {'name':'qq_reply','description':'Send text replies only to this paired owner for specified pending message ordinals. Do not automatically retry uncertain deliveries.','inputSchema':{'type':'object','properties':{'ordinals':{'type':'array','items':{'type':'integer'},'minItems':1,'maxItems':50},'parts':{'type':'array','items':{'type':'string'},'minItems':1,'maxItems':4}},'required':['ordinals','parts'],'additionalProperties':False},'annotations':{'readOnlyHint':False,'openWorldHint':True}}]}
  if m=='tools/call':
   name=p.get('name');a=p.get('arguments',{})
   if name=='qq_status':out=self.q.status()
   elif name=='qq_pending':out=self.q.visible(True)
   elif name=='qq_reply':
    # For actual writes only the existing authorized queue mechanism may be used.
    # Probe/fake mode has no real network credentials and cannot send.
    if not self.live:raise ValueError('probe does not send QQ replies')
    import contextlib,io
    buf=io.StringIO()
    with contextlib.redirect_stdout(buf):reply_parts(self.q,a['ordinals'],a['parts'])
    out=json.loads(buf.getvalue())
   else:raise ValueError('unknown tool')
   return {'content':[{'type':'text','text':json.dumps(out,ensure_ascii=False)}]}
  raise LookupError('method not found')
def main():
 a=argparse.ArgumentParser();a.add_argument('--probe-dir',required=True);a.add_argument('--live',action='store_true');a.add_argument('--queue-readonly',action='store_true');a.add_argument('--callback-host',action='append',default=[]);opt=a.parse_args()
 p=Path(opt.probe_dir);p.mkdir(mode=0o700,parents=True,exist_ok=True)
 if opt.live or opt.queue_readonly:raise SystemExit('Archived experiment: network and production queue disabled.')
 q=p/'fixture.sqlite3';owner='fake-owner'
 s=Server(q,p/'events.sqlite3',owner,opt.callback_host,live=opt.live)
 # Separate thread uses independent DB connections; never competes with QQ receiver.
 stop=threading.Event()
 def worker():
  b=Server(q,p/'events.sqlite3',owner,opt.callback_host,live=opt.live)
  while not stop.wait(.5):
   try:b.pump()
   except Exception:pass
 th=threading.Thread(target=worker,daemon=True);th.start()
 try:
  for line in sys.stdin:
   try:req=json.loads(line)
   except Exception:continue
   if not isinstance(req,dict) or 'id' not in req:continue
   out={'jsonrpc':'2.0','id':req['id']}
   # Only method and tool name are logged, never arguments/credentials/content.
   method=req.get('method');tool=(req.get('params') or {}).get('name') if method=='tools/call' else None
   with (p/'audit.jsonl').open('a') as f:f.write(json.dumps({'at':time.time(),'method':method if method in ('initialize','server/discover','events/list','events/subscribe','events/unsubscribe','tools/list','tools/call','ping') else 'other','tool':tool if tool in ('qq_status','qq_pending','qq_reply') else None})+'\n')
   try:
    args=req.get('params') or {}
    out['result']=s.dispatch(req.get('method'),args)
    if method!='initialize' and (method=='server/discover' or (args.get('_meta') or {}).get('io.modelcontextprotocol/protocolVersion')=='2026-07-28'):
     out['result'].setdefault('resultType','complete')
     out['result'].setdefault('_meta',{'io.modelcontextprotocol/serverInfo':{'name':'31-private-qq','version':'0.1.1'}})
     if method in ('server/discover','tools/list','events/list'):out['result'].update(ttlMs=0,cacheScope='private')
   except LookupError:out['error']={'code':-32601,'message':'Method not found'}
   except Exception:out['error']={'code':-32015 if req.get('method')=='events/subscribe' else -32602,'message':'Request rejected'}
   print(json.dumps(out,ensure_ascii=False),flush=True)
 finally:stop.set();th.join(2)
if __name__=='__main__':main()
