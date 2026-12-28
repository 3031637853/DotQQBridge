"""First-time binding, explicitly started by operator. Never rebind an existing owner."""
import asyncio,json,os,secrets,time,urllib.request,urllib.parse,urllib.error
import websockets
from bridge import PRIVATE,auth

def match(event,challenge):
    if event.get('op')!=0 or event.get('t')!='C2C_MESSAGE_CREATE':return None
    d=event.get('d') or {};content=d.get('content')
    if not isinstance(content,str) or content.strip()!=challenge or d.get('attachments'):return None
    owner=(d.get('author') or {}).get('user_openid');mid=d.get('id')
    if not isinstance(owner,str) or not owner or len(owner)>256 or not isinstance(mid,str) or not mid or len(mid)>512:return None
    return owner,mid

def save_once(p,state):
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(state,f);f.flush();os.fsync(f.fileno())

def replace_state(p,state):
    # Only update the reservation created by this pairing run.
    t=p.with_suffix('.tmp');save_once(t,state);os.replace(t,p)

def respond(token,owner,mid):
    url='https://api.bot.qq.com/v2/users/'+urllib.parse.quote(owner,safe='')+'/messages'
    data=json.dumps({'content':'31 收到配对消息啦！QQ 私聊连接成功。','msg_type':0,'msg_id':mid,'msg_seq':1},ensure_ascii=False).encode()
    req=urllib.request.Request(url,data=data,headers={'Authorization':'QQBot '+token,'Content-Type':'application/json'},method='POST')
    try:
        with urllib.request.urlopen(req,timeout=15) as r:out=json.load(r);return bool(out.get('id')),out.get('id')
    except Exception:return False,None

async def pair():
    p=PRIVATE/'binding.json'
    if p.exists():raise SystemExit('A binding or pending reservation already exists. Do not auto-rebind.')
    token,url=await asyncio.to_thread(auth,True);challenge='31-'+secrets.token_hex(8)
    async with websockets.connect(url,open_timeout=15,ping_interval=None,max_size=512*1024) as ws:
        hello=json.loads(await asyncio.wait_for(ws.recv(),10));assert hello.get('op')==10
        interval=hello['d']['heartbeat_interval']/1000;assert 1<=interval<=300
        await ws.send(json.dumps({'op':2,'d':{'token':'QQBot '+token,'intents':1<<25,'shard':[0,1]}}))
        seq=None;ready=False;last_ack=True;deadline=time.monotonic()+300
        async def heart():
            nonlocal last_ack
            while True:
                await asyncio.sleep(interval)
                if not last_ack:await ws.close();return
                last_ack=False;await ws.send(json.dumps({'op':1,'d':seq}))
        h=asyncio.create_task(heart())
        try:
            while time.monotonic()<deadline:
                e=json.loads(await asyncio.wait_for(ws.recv(),max(.5,deadline-time.monotonic())))
                if isinstance(e.get('s'),int):seq=e['s']
                if e.get('op')==11:last_ack=True
                if e.get('op')==1:await ws.send(json.dumps({'op':1,'d':seq}))
                if e.get('op') in (7,9):raise RuntimeError('gateway session interrupted')
                if e.get('t')=='READY':ready=True;print('READY',challenge,flush=True)
                result=match(e,challenge) if ready else None
                if result:
                    owner,mid=result;state={'status':'reserved','ownerOpenId':owner,'inboundId':mid,'at':int(time.time()*1000)};save_once(p,state)
                    ok,rid=await asyncio.to_thread(respond,token,owner,mid)
                    state.update(status='reply_accepted' if ok else 'reply_uncertain_or_failed',receiptId=rid);replace_state(p,state)
                    print(state['status']);return
        except asyncio.TimeoutError:print('Pairing window expired; no new binding.')
        finally:h.cancel();await asyncio.gather(h,return_exceptions=True)
if __name__=='__main__':asyncio.run(pair())
