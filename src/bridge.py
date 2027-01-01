"""Private QQ inbox for the paired owner only. No model/API clone."""
import argparse,asyncio,fcntl,hashlib,json,os,random,sqlite3,sys,time,urllib.request,urllib.error,urllib.parse
from datetime import datetime
from pathlib import Path
import websockets
from attachments import normalize
ROOT=Path(__file__).resolve().parent.parent
PRIVATE=Path(os.environ.get('DOTQQ_PRIVATE_DIR',str(ROOT/'.private'))).expanduser().resolve()
os.umask(0o077)

def qq_sent_at(value):
    # Official QQ C2C timestamp, not local reception time. Never infer if absent.
    if not isinstance(value,str) or len(value)>64:
        return None
    try:
        stamp=datetime.fromisoformat(value.replace('Z','+00:00'))
        if stamp.tzinfo is None:return None
        n=stamp.timestamp()
        return round(n*1000) if 0<=n<=4102444800 else None
    except (ValueError,OverflowError,OSError):return None

class Inbox:
    def __init__(self,path,owner):
        self.owner=owner
        self.db=sqlite3.connect(path,timeout=15)
        self.db.row_factory=sqlite3.Row
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('PRAGMA synchronous=FULL')
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS messages(
         ordinal INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL,
         source TEXT NOT NULL, content TEXT NOT NULL, attachment_count INTEGER NOT NULL DEFAULT 0,
         received REAL NOT NULL, status TEXT NOT NULL, reply_to TEXT, receipt TEXT, qq_sent_at REAL);
        CREATE TABLE IF NOT EXISTS attachments(ordinal INTEGER NOT NULL,part INTEGER NOT NULL,url TEXT NOT NULL,content_type TEXT NOT NULL,size INTEGER,PRIMARY KEY(ordinal,part));
        CREATE TABLE IF NOT EXISTS gateway(key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS site_tombstones(message_hash TEXT PRIMARY KEY,state TEXT NOT NULL,receipt_sha256 TEXT);
        CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, ordinals TEXT NOT NULL,
         content TEXT NOT NULL, status TEXT NOT NULL, created REAL NOT NULL, receipt TEXT);
        CREATE TABLE IF NOT EXISTS outbox_parts(batch_id TEXT NOT NULL, n INTEGER NOT NULL,
         content TEXT NOT NULL, status TEXT NOT NULL, receipt TEXT, PRIMARY KEY(batch_id,n));
        """)
        # Upgrade existing databases atomically; old rows have unknown QQ time.
        self.db.execute('BEGIN IMMEDIATE')
        try:
            if 'qq_sent_at' not in [r[1] for r in self.db.execute('PRAGMA table_info(messages)')]:
                self.db.execute('ALTER TABLE messages ADD COLUMN qq_sent_at REAL')
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
    def get(self,key,default=None):
        r=self.db.execute('SELECT value FROM gateway WHERE key=?',(key,)).fetchone()
        return json.loads(r[0]) if r else default
    def set(self,key,v):
        self.db.execute('INSERT INTO gateway VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',(key,json.dumps(v)))
    def state(self,state,**extra):
        with self.db:
            self.set('state',{'status':state,'at':time.time(),**extra})
    def event(self,e,session):
        # Commit sequence and message together. No content from any other sender is saved.
        typ=e.get('t');d=e.get('d');seq=e.get('s')
        with self.db:
            if typ=='READY':
                assert isinstance(d,dict) and isinstance(d.get('session_id'),str)
                previous=self.get('session')
                session=d['session_id'];self.set('session',session)
                if previous and previous!=session:self.set('gap',{'at':time.time(),'reason':'fresh session after previous session','possible_missing_messages':True})
                self.set('seq',seq if isinstance(seq,int) else None)
            elif session and isinstance(seq,int):
                old=self.get('seq')
                self.set('seq',max(seq,old) if isinstance(old,int) else seq)
            if typ in ('READY','RESUMED'):self.set('handshake',{'event':typ,'at':time.time()})
            inserted=False
            if typ=='C2C_MESSAGE_CREATE' and isinstance(d,dict):
                a=d.get('author') or {}
                mid=d.get('id');content=d.get('content');attachments=d.get('attachments') or []
                if isinstance(a,dict) and a.get('user_openid')==self.owner and isinstance(mid,str) and mid and len(mid)<=512:
                    if not isinstance(content,str):content=''
                    count=len(attachments) if isinstance(attachments,list) else 0
                    if content or count:
                        mh=hashlib.sha256(mid.encode('utf-8')).hexdigest()
                        tomb=self.db.execute('SELECT state FROM site_tombstones WHERE message_hash=?',(mh,)).fetchone()
                        initial={'accepted':'answered','reserved':'uncertain','uncertain':'uncertain','rejected':'failed'}.get(tomb[0],'pending') if tomb else 'pending'
                        inserted=self.db.execute(
                         "INSERT OR IGNORE INTO messages(id,source,content,attachment_count,received,status,qq_sent_at) VALUES(?,?,?,?,?,?,?)",
                         (mid,'owner',content,count,time.time(),initial,qq_sent_at(d.get('timestamp')))).rowcount==1
                        if count:
                            ordinal=self.db.execute("SELECT ordinal FROM messages WHERE id=? AND source='owner'",(mid,)).fetchone()[0]
                            for index,item in enumerate(attachments,1):
                                row=normalize(item)
                                if row:self.db.execute('INSERT OR IGNORE INTO attachments VALUES(?,?,?,?,?)',(ordinal,index,*row))
            return session,inserted
    def clear_session(self,reason):
        with self.db:
            self.set('session',None);self.set('seq',None)
            self.set('gap',{'at':time.time(),'reason':reason,'possible_missing_messages':True})
    def visible(self,pending=False,limit=50):
        sql='SELECT ordinal,source,content,attachment_count,received,status,qq_sent_at FROM messages'
        if pending:sql+=" WHERE source='owner' AND status='pending' ORDER BY ordinal LIMIT ?"
        else:sql+=" ORDER BY ordinal DESC LIMIT ?"
        rows=[dict(r) for r in self.db.execute(sql,(limit,))]
        for row in rows:
            if row['source']=='owner' and row['attachment_count']:
                row['attachments']=[dict(a) for a in self.db.execute('SELECT part,content_type,size FROM attachments WHERE ordinal=? ORDER BY part',(row['ordinal'],))]
        return rows if pending else rows[::-1]
    def reserve(self,ordinals,content,parts=None,notify=False):
        # Global transaction prevents concurrent checks replying twice.
        import secrets
        if (not ordinals and not notify) or len(set(ordinals))!=len(ordinals) or not content.strip():raise ValueError('missing ordinals or reply')
        self.db.execute('BEGIN IMMEDIATE')
        try:
            for o in ordinals:
                r=self.db.execute("SELECT status FROM messages WHERE ordinal=? AND source='owner'",(o,)).fetchone()
                if not r or r[0]!='pending':raise ValueError('not pending')
            bid=secrets.token_hex(16)
            self.db.execute('INSERT INTO outbox VALUES(?,?,?,?,?,NULL)',(bid,json.dumps(ordinals),content,'reserved',time.time()))
            for o in ordinals:self.db.execute("UPDATE messages SET status='reserved',reply_to=? WHERE ordinal=?",(bid,o))
            if parts:
                self.db.executemany("INSERT INTO outbox_parts VALUES(?,?,?,'reserved',NULL)",[(bid,n,v) for n,v in enumerate(parts)])
            self.db.commit();return bid
        except:self.db.rollback();raise
    def finish(self,bid,status,receipt=None):
        with self.db:
            cursor=self.db.execute("UPDATE outbox SET status=?,receipt=? WHERE id=? AND status='reserved'",(status,receipt,bid))
            if cursor.rowcount!=1:raise ValueError('not reserved')
            state={'accepted':'answered','rejected':'failed','uncertain':'uncertain'}[status]
            self.db.execute("UPDATE messages SET status=? WHERE reply_to=? AND status='reserved'",(state,bid))
            if status=='accepted':
                r=self.db.execute('SELECT content FROM outbox WHERE id=?',(bid,)).fetchone()
                self.db.execute("INSERT INTO messages(id,source,content,received,status,reply_to,receipt) VALUES(?,?,?,?,?,?,?)",('out:'+bid,'31',r[0],time.time(),'sent',bid,receipt))
    def finish_part(self,bid,n,status,receipt=None):
        with self.db:
            r=self.db.execute("SELECT content FROM outbox_parts WHERE batch_id=? AND n=? AND status='reserved'",(bid,n)).fetchone()
            if not r:raise ValueError('not reserved')
            self.db.execute("UPDATE outbox_parts SET status=?,receipt=? WHERE batch_id=? AND n=?",(status,receipt,bid,n))
            if status=='accepted':
                self.db.execute("INSERT INTO messages(id,source,content,received,status,reply_to,receipt) VALUES(?,?,?,?,?,?,?)",('out:'+bid+':'+str(n),'31',r[0],time.time(),'sent',bid,receipt))
                left=self.db.execute("SELECT COUNT(*) FROM outbox_parts WHERE batch_id=? AND status!='accepted'",(bid,)).fetchone()[0]
                if not left:
                    self.db.execute("UPDATE outbox SET status='accepted' WHERE id=?",(bid,))
                    self.db.execute("UPDATE messages SET status='answered' WHERE reply_to=? AND source='owner' AND status='reserved'",(bid,))
            else:
                self.db.execute("UPDATE outbox_parts SET status='cancelled' WHERE batch_id=? AND status='reserved'",(bid,))
                self.db.execute("UPDATE outbox SET status=? WHERE id=?",(status,bid))
                self.db.execute("UPDATE messages SET status=? WHERE reply_to=? AND source='owner' AND status='reserved'",('failed' if status=='rejected' else 'uncertain',bid))
    def status(self):
        counts=dict(self.db.execute('SELECT status,count(*) FROM messages GROUP BY status').fetchall())
        return {'counts':counts,'gateway':self.get('state'),'possible_gap':self.get('gap'),'handshake':self.get('handshake')}

def binding():
    d=json.loads((PRIVATE/'binding.json').read_text())
    assert d['status']=='reply_accepted' and isinstance(d['ownerOpenId'],str) and d['ownerOpenId']
    return d['ownerOpenId']

def auth(gateway=False):
    cfg=json.loads((PRIVATE/'credentials.json').read_text())
    req=urllib.request.Request('https://api.bot.qq.com/app/getAppAccessToken',data=json.dumps(cfg).encode(),headers={'Content-Type':'application/json'},method='POST')
    with urllib.request.urlopen(req,timeout=15) as r:d=json.loads(r.read())
    token=d.get('access_token');assert token
    if not gateway:return token
    req=urllib.request.Request('https://api.bot.qq.com/gateway',headers={'Authorization':'QQBot '+token})
    with urllib.request.urlopen(req,timeout=15) as r:d=json.loads(r.read())
    url=d['url'];u=urllib.parse.urlparse(url)
    assert u.scheme=='wss' and u.hostname and (u.hostname=='qq.com' or u.hostname.endswith('.qq.com'))
    return token,url

async def listen(inbox):
    groups=None
    if os.environ.get("DOTQQ_GROUPS_ENABLED")=="1":
        from group_bridge import GroupInbox
        groups=GroupInbox(PRIVATE/"groups.sqlite3")
    backoff=2
    while True:
        try:
            inbox.state('connecting')
            token,url=await asyncio.to_thread(auth,True)
            async with websockets.connect(url,open_timeout=20,close_timeout=2,ping_interval=None,max_size=1024*1024) as ws:
                hello=json.loads(await asyncio.wait_for(ws.recv(),15));assert hello.get('op')==10
                interval=hello['d']['heartbeat_interval']/1000;assert 1<=interval<=300
                session=inbox.get('session');seq=inbox.get('seq')
                resumed=bool(session and isinstance(seq,int))
                if resumed:
                    await ws.send(json.dumps({'op':6,'d':{'token':'QQBot '+token,'session_id':session,'seq':seq}}))
                else:
                    await ws.send(json.dumps({'op':2,'d':{'token':'QQBot '+token,'intents':1<<25,'shard':[0,1]}}))
                ack=True
                async def beat():
                    nonlocal ack
                    await asyncio.sleep(min(1,interval))
                    while True:
                        if not ack:
                            await ws.close(code=4009);return
                        ack=False
                        await ws.send(json.dumps({'op':1,'d':inbox.get('seq')}))
                        await asyncio.sleep(interval)
                hb=asyncio.create_task(beat())
                try:
                    while True:
                        e=json.loads(await asyncio.wait_for(ws.recv(),max(45,2*interval+10)))
                        op=e.get('op')
                        if op==11:
                            ack=True
                            if inbox.get('state',{}).get('status')=='ready':inbox.state('ready')
                        elif op==1:await ws.send(json.dumps({'op':1,'d':inbox.get('seq')}))
                        elif op==7:break
                        elif op==9:
                            inbox.clear_session('invalid session');break
                        elif op==0:
                            if groups is not None:
                                groups.event(e)
                            session,inserted=inbox.event(e,session)
                            if e.get('t') in ('READY','RESUMED'):
                                inbox.state('ready');backoff=2
                            if inserted:inbox.state('ready')
                finally:
                    hb.cancel()
                    await asyncio.gather(hb,return_exceptions=True)
        except websockets.ConnectionClosed as e:
            if e.code in (4006,4007):inbox.clear_session('invalid session or sequence')
            if e.code==4008:backoff=max(backoff,60)
            inbox.state('reconnecting',close_code=e.code)
        except Exception as e:
            inbox.state('reconnecting',error=type(e).__name__)
        await asyncio.sleep(backoff+random.random())
        backoff=min(120,backoff*2)

def send_text(inbox,token,content):
    result='uncertain';receipt=None;code=None
    payload={'content':content,'msg_type':0}
    req=urllib.request.Request('https://api.bot.qq.com/v2/users/'+urllib.parse.quote(inbox.owner,safe='')+'/messages',data=json.dumps(payload,ensure_ascii=False).encode(),headers={'Authorization':'QQBot '+token,'Content-Type':'application/json'},method='POST')
    try:
        with urllib.request.urlopen(req,timeout=15) as r:
            d=json.loads(r.read());receipt=d.get('id');result='accepted' if receipt else 'uncertain'
    except urllib.error.HTTPError as e:
        # 5xx may have accepted the message before the error; leave reserved/uncertain.
        result='rejected' if 400<=e.code<500 else 'uncertain'
        try:code=json.loads(e.read()).get('code')
        except:pass
    except Exception:pass
    return result,receipt,code

def reply(inbox,ordinals,content):
    token=auth()
    bid=inbox.reserve(ordinals,content)
    result,receipt,code=send_text(inbox,token,content)
    inbox.finish(bid,result,receipt)
    print(json.dumps({'state':result,'code':code}))

def reply_parts(inbox,ordinals,parts,notify=False):
    if not isinstance(parts,list) or not 1<=len(parts)<=4 or not all(isinstance(x,str) and x.strip() and len(x)<=1500 for x in parts):
        raise ValueError('invalid parts')
    token=auth()
    bid=inbox.reserve(ordinals,'\n'.join(parts),parts,notify=notify)
    results=[]
    for n,content in enumerate(parts):
        result,receipt,code=send_text(inbox,token,content)
        inbox.finish_part(bid,n,result,receipt)
        results.append({'part':n+1,'state':result,'code':code})
        if result!='accepted':break
        if n+1<len(parts):time.sleep(.7)
    print(json.dumps({'parts':results}))

def listener_running():
    with open(PRIVATE/'listener.lock','a') as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            return False
        except BlockingIOError:
            return True

def receive(inbox,limit=50,seconds=0):
    """Agent-facing read: pending first, health only when there is no message."""
    end=time.monotonic()+min(120,max(0,seconds))
    while True:
        rows=inbox.visible(True,min(100,max(1,limit)))
        if rows:
            return {'messages':rows}
        if not listener_running():
            return {'messages':[],'listener_running':False,'handshake':inbox.get('handshake')}
        if time.monotonic()>=end:
            return {'messages':[],'listener_running':True,'gateway':inbox.get('state')}
        time.sleep(.25)

def main():
    a=argparse.ArgumentParser();a.add_argument('command',choices=['listen','status','pending','history','reply','reply-parts','notify-parts','wait','receive']);a.add_argument('ordinals',nargs='*',type=int);a.add_argument('--limit',type=int,default=50);a.add_argument('--seconds',type=float,default=20);args=a.parse_args()
    db=Inbox(PRIVATE/'inbox.sqlite3',binding())
    if args.command=='listen':
        with open(PRIVATE/'listener.lock','a') as lock:
            try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            except BlockingIOError:print('already_running');return
            db.state('starting')
            asyncio.run(listen(db))
    elif args.command=='status':
        status=db.status()
        status['listener_running']=listener_running()
        print(json.dumps(status,ensure_ascii=False))
    elif args.command=='receive':
        print(json.dumps(receive(db,args.limit,args.seconds),ensure_ascii=False))
    elif args.command=='wait':
        end=time.monotonic()+min(120,max(0,args.seconds))
        while True:
            rows=db.visible(True,min(100,max(1,args.limit)))
            if rows or time.monotonic()>=end:break
            time.sleep(.25)
        print(json.dumps(rows,ensure_ascii=False))
    elif args.command in ('pending','history'):print(json.dumps(db.visible(args.command=='pending',min(100,max(1,args.limit))),ensure_ascii=False))
    elif args.command=='reply-parts':reply_parts(db,args.ordinals,json.load(sys.stdin))
    elif args.command=='notify-parts':
        if args.ordinals:raise ValueError('notify does not take ordinals')
        reply_parts(db,[],json.load(sys.stdin),notify=True)
    else:reply(db,args.ordinals,sys.stdin.read())
if __name__=='__main__':main()
