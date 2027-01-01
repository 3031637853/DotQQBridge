"""Hold one authenticated private Sites HTTP stream. No QQ content is consumed.
Normal finite requests; does not alter the cloud platform's process lifecycle.
"""
import argparse,base64,contextlib,datetime,email.utils,fcntl,hmac,json,math,os,re,signal,socket,sqlite3,stat,sys,time,urllib.error,urllib.parse,urllib.request,uuid
from pathlib import Path

DURATION=720
READ_TIMEOUT=25.0
GATEWAY_STATES=frozenset(('connecting','connected','ready','READY','resumed','RESUMED','reconnecting','disconnected','stopped','idle','initializing','identify','identifying','resuming','lease_lost','config_error','gateway_failed','hello','HELLO','heartbeat','waiting','offline','invalid_session','error','closed','unknown'))

class StopRequested(BaseException):pass
class SafeFailure(Exception):pass
def fail(code):return SafeFailure(code)

def check_dir(path):
    st=path.stat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode&0o077:raise fail('private_directory_requires_owner_only_permissions')

def read_config(path):
    fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    with os.fdopen(fd,'r',encoding='utf-8') as f:
        st=os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode&0o077:raise fail('configuration_requires_owner_only_permissions')
        d=json.loads(f.read(8192))
    if not isinstance(d,dict) or set(d)!={'site_base','site_service_token','relay_key_b64'}:raise fail('invalid_configuration')
    u=urllib.parse.urlsplit(d['site_base'])
    if (u.scheme!='https' or not u.hostname or u.username or u.password or u.query or u.fragment
        or u.port not in (None,443) or u.path not in ('','/') or not u.hostname.endswith('.chatgpt.site')
        or not re.fullmatch(r'[a-zA-Z][a-zA-Z0-9.-]*\.[A-Za-z]+',u.hostname)):
        raise fail('site_base_requires_verified_default_site_host')
    token=d['site_service_token']
    if not isinstance(token,str) or not 1<=len(token)<=4096 or not re.fullmatch(r'[!-~]+',token):raise fail('invalid_service_token')
    key=base64.b64decode(d['relay_key_b64'],validate=True)
    if len(key)!=32 or base64.b64encode(key).decode()!=d['relay_key_b64']:raise fail('invalid_relay_key')
    return 'https://'+u.hostname.lower()+'/hold',token,key

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**k):return None

def proc_start(pid):
    try:
        # Linux /proc stat field 22. The comm may itself contain spaces.
        s=Path('/proc',str(pid),'stat').read_text()
        return s[s.rfind(')')+2:].split()[19]
    except Exception:return None

@contextlib.contextmanager
def lock_process(path):
    fd=os.open(path,os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600)
    try:
        st=os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode&0o077:raise fail('invalid_lock_permissions')
        try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:raise fail('already_running')
        os.ftruncate(fd,0);os.write(fd,json.dumps({'pid':os.getpid(),'start':proc_start(os.getpid())}).encode());os.fsync(fd)
        yield
    finally:os.close(fd)

def lock_info(path):
    try:fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
    except FileNotFoundError:return {'running':False}
    try:
        st=os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode&0o077:return {'running':False,'lock_invalid':True}
        try:fcntl.flock(fd,fcntl.LOCK_EX|fcntl.LOCK_NB);return {'running':False}
        except BlockingIOError:
            try:
                data=json.loads(os.read(fd,512));pid=data['pid'];start=data['start']
                if isinstance(pid,int) and pid>1 and isinstance(start,str) and start==proc_start(pid):return {'running':True,'pid':pid,'start':start}
            except Exception:pass
            # Cannot verify PID yet; still never start another holder.
            return {'running':True,'pid':None,'pid_unverified':True}
    finally:os.close(fd)

def atomic_write(path,data):
    tmp=path.with_name(path.name+'.'+uuid.uuid4().hex+'.tmp')
    try:
        fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
        with os.fdopen(fd,'w',encoding='utf-8') as f:f.write(json.dumps(data,separators=(',',':')));f.flush()
        os.replace(tmp,path)
    finally:
        try:tmp.unlink()
        except FileNotFoundError:pass

def clean_read(path):
    try:
        fd=os.open(path,os.O_RDONLY|os.O_NOFOLLOW)
        with os.fdopen(fd,'r',encoding='utf-8') as f:
            st=os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode&0o077:return {}
            d=json.loads(f.read(4096))
            if not isinstance(d,dict):return {}
            # Avoid forwarding arbitrary text even from corrupted private state.
            allow={'pid','state','updated_at','last_chunk_at','tick','gateway_state','last_ack_age_ms','connected','operator_required','next_attempt_at','accepted_chunks'}
            return {k:v for k,v in d.items() if k in allow and (v is None or type(v) in (int,float,bool) or k=='state' and v in STATES or k=='gateway_state' and v in GATEWAY_STATES)}
    except Exception:return {}

STATES=frozenset(('starting','connecting','streaming','eof','stalled','protocol_error','transport_error','http_retry','lease_busy','rate_limited','configuration_rejected','stopped','configuration_error'))
def status(private,clock=time.time):
    p=private/'qq-hold.lock';active=lock_info(p);state=clean_read(private/'qq-hold-status.json')
    out={'running':active['running'],'pid':active.get('pid'),'state':state.get('state','unknown'),'gateway_state':state.get('gateway_state','unknown'),
         'connected':bool(state.get('connected')) if active['running'] else False,'last_chunk_at':state.get('last_chunk_at'),
         'last_ack_age_ms':state.get('last_ack_age_ms'),'tick':state.get('tick'),'operator_required':bool(state.get('operator_required')),
         'next_attempt_at':state.get('next_attempt_at')}
    t=out['last_chunk_at'];out['chunk_age_seconds']=round(max(0,clock()-t),3) if type(t) in (int,float) and math.isfinite(t) and t<=clock() else None
    out['fresh_chunk']=bool(active['running'] and active.get('pid')==state.get('pid') and out['chunk_age_seconds'] is not None and out['chunk_age_seconds']<=30 and out['state']=='streaming')
    return out

def retry_after(headers,clock=time.time):
    v=(headers.get('Retry-After') or '').strip()
    try:
        if v.isdecimal():return max(0,int(v))
        t=email.utils.parsedate_to_datetime(v)
        if t.tzinfo is None:t=t.replace(tzinfo=datetime.timezone.utc)
        return max(0,math.ceil(t.timestamp()-clock()))
    except Exception:return 0

def set_read_deadline(resp,seconds):
    # urllib/http.client uses the same socket for headers/body. On standard
    # CPython HTTPS/HTTP response objects, refine read timeout to the absolute
    # no-NDJSON-progress deadline so partial-byte trickles cannot extend it.
    try:
        sock=resp.fp.raw._sock
        sock.settimeout(max(.001,seconds))
    except (AttributeError,OSError):pass

def sanitize_chunk(raw,rid,last_tick):
    obj=json.loads(raw)
    if not isinstance(obj,dict) or obj.get('run_id')!=rid:raise fail('protocol_error')
    tick=obj.get('tick')
    if type(tick)is not int or not 0<=tick<2**31:raise fail('protocol_error')
    if tick<=last_tick:return None
    g=obj.get('gateway_state');g=g if isinstance(g,str) and g in GATEWAY_STATES else 'unknown'
    ack=obj.get('last_ack_age_ms')
    if type(ack) not in (int,float) or not math.isfinite(ack) or ack<0:ack=None
    if type(obj.get('connected')) is not bool:raise fail('protocol_error')
    # Remote time, run ID and all unrecognized fields are never logged.
    return {'tick':tick,'gateway_state':g,'last_ack_age_ms':ack,'connected':obj['connected']}

def parse_metadata(obj,rid,wall):
    """Private, opaque record. Not an independent QQ connection or QQ receipt."""
    if not isinstance(obj,dict) or obj.get('run_id')!=rid or set(obj)!={'type','run_id','event_id','received_at','qq_sent_at'}:raise fail('protocol_error')
    eid=obj.get('event_id')
    if not isinstance(eid,str) or str(uuid.UUID(eid))!=eid:raise fail('protocol_error')
    received=obj.get('received_at');sent=obj.get('qq_sent_at')
    if type(received)is not int or not 0<=received<2**53 or (sent is not None and (type(sent)is not int or not -2**53<sent<2**53)):raise fail('protocol_error')
    return {'event_id':eid,'received_at':received,'qq_sent_at':sent,'observed_at':int(wall()*1000)}
def signature_v2(endpoint,ts,body,key):
    u=urllib.parse.urlsplit(endpoint)
    origin=u.scheme+'://'+u.netloc
    return hmac.digest(key,(f'DotQQBridge/hold/v2\nPOST\n{origin}\n/hold\n{ts}\n').encode()+body,'sha256').hex()
def hold_once(endpoint,token,key,on_chunk,*,on_metadata=None,timeout=READ_TIMEOUT,opener=None,wall=time.time,monotonic=time.monotonic):
    rid=str(uuid.uuid4())
    body=json.dumps({'run_id':rid,'duration_seconds':DURATION},separators=(',',':')).encode('utf-8')
    ts=str(int(wall()));sig=signature_v2(endpoint,ts,body,key)
    req=urllib.request.Request(endpoint,data=body,method='POST',headers={
       'Content-Type':'application/json','Accept':'application/x-ndjson',
       'OAI-Sites-Authorization':'Bearer '+token,'X-Relay-Version':'2','X-Relay-Timestamp':ts,'X-Relay-Signature':sig})
    transport=opener or urllib.request.build_opener(NoRedirect())
    count=0;last_tick=-1;start=monotonic()
    def outcome(state,retry=0):return {'state':state,'chunks':count,'elapsed':monotonic()-start,'retry_after':retry}
    try:
        with transport.open(req,timeout=timeout) as resp:
            if resp.status!=200:return outcome('http_retry')
            last_progress=monotonic();buf=bytearray()
            while True:
                remaining=timeout-(monotonic()-last_progress)
                if remaining<=0:return outcome('stalled')
                set_read_deadline(resp,remaining)
                data=resp.read1(4096)
                if not data:return outcome('protocol_error' if buf else 'eof')
                buf.extend(data)
                while b'\n' in buf:
                    line,_,rest=buf.partition(b'\n');buf=bytearray(rest)
                    if len(line)>4096:return outcome('protocol_error')
                    if not line.strip():continue
                    try:
                        obj=json.loads(line)
                        if isinstance(obj,dict) and obj.get('type')=='message_metadata':
                            m=parse_metadata(obj,rid,wall)
                            if on_metadata is not None:on_metadata(m)
                            # Metadata is not a heartbeat. Tick progress remains
                            # mandatory even with many valid observation records.
                            continue
                        if isinstance(obj,dict) and obj.get('type') not in (None,'tick'):return outcome('protocol_error')
                        chunk=sanitize_chunk(line,rid,last_tick)
                    except Exception:return outcome('protocol_error')
                    if chunk is None:continue
                    last_tick=chunk['tick'];last_progress=monotonic();count+=1
                    on_chunk(chunk)
                if len(buf)>4096:return outcome('protocol_error')
                if monotonic()-start>DURATION+2*timeout:return outcome('eof')
    except urllib.error.HTTPError as ex:
        code=ex.code;delay=retry_after(ex.headers,wall)
        try:ex.close()
        except Exception:pass
        if 300<=code<400 or code in (400,401,403,404,405,413,415,422):return outcome('configuration_rejected')
        if code==409:return outcome('lease_busy',max(15,delay))
        if code==429:return outcome('rate_limited',max(60,delay))
        return outcome('http_retry',delay)
    except (TimeoutError,socket.timeout):return outcome('stalled')
    except urllib.error.URLError as ex:
        return outcome('stalled' if isinstance(ex.reason,(TimeoutError,socket.timeout)) else 'transport_error')
    except StopRequested:raise
    except Exception:return outcome('transport_error')

def observation_db(private):
    p=private/'qq-hold-observations.sqlite3'
    fd=os.open(p,os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW,0o600)
    try:
        st=os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_uid!=os.getuid() or st.st_mode&0o077:raise fail('invalid_observation_permissions')
    finally:os.close(fd)
    db=sqlite3.connect(p,timeout=5)
    db.execute('PRAGMA synchronous=FULL')
    db.execute('CREATE TABLE IF NOT EXISTS observations(event_id TEXT PRIMARY KEY,received_at INTEGER NOT NULL,qq_sent_at INTEGER,observed_at INTEGER NOT NULL)')
    db.commit()
    return db

def record_metadata(private,m):
    with contextlib.closing(observation_db(private)) as db:
        with db:
            # Duplicate/resumed notifications retain the first actual local
            # observation of this one Site event, never send a second QQ login.
            db.execute('INSERT OR IGNORE INTO observations VALUES(?,?,?,?)',(m['event_id'],m['received_at'],m['qq_sent_at'],m['observed_at']))

def observations(private,limit):
    if not 1<=limit<=100:raise fail('invalid_observation_limit')
    with contextlib.closing(observation_db(private)) as db:
        db.row_factory=sqlite3.Row
        return {'rows':[dict(row) for row in db.execute('SELECT event_id,received_at,qq_sent_at,observed_at,observed_at-received_at AS site_to_cloud_observed_ms FROM observations ORDER BY observed_at DESC LIMIT ?',(limit,))],
                'clock_warning':'Site and cloud wall clocks can differ; this is same-event observation, not independent QQ delivery.'}

def client_loop(private,mode):
    path=private/'qq-hold-status.json'
    # A prior worker rejected by the private service must not be blindly
    # restarted by the periodic health check. Only explicit operator start
    # after validated config should clear it (see --after-config-fix).
    state={'pid':os.getpid(),'state':'starting','updated_at':time.time(),'last_chunk_at':None,'connected':False,'operator_required':False}
    def save(**fields):
        state.update(fields,updated_at=time.time());atomic_write(path,state)
    def observed(fields):
        save(**fields,state='streaming',last_chunk_at=time.time(),accepted_chunks=state.get('accepted_chunks',0)+1)
    try:
        try:endpoint,token,key=read_config(private/'relay-config.json')
        except Exception:save(state='configuration_error',operator_required=True);return
        backoff=2
        while True:
            save(state='connecting',connected=False,last_chunk_at=None,accepted_chunks=0,next_attempt_at=None,tick=None,gateway_state='unknown')
            result=hold_once(endpoint,token,key,observed,on_metadata=lambda m:record_metadata(private,m))
            reason=result['state']
            if reason=='configuration_rejected':
                save(state=reason,operator_required=True,connected=False);return
            if result['chunks'] and result['elapsed']>=30:backoff=2
            wait=max(backoff,result['retry_after'])
            save(state=reason,connected=False,next_attempt_at=time.time()+wait)
            if mode=='once':return
            time.sleep(wait)
            backoff=min(120,backoff*2)
    except StopRequested:save(state='stopped',connected=False,next_attempt_at=None)

def main(argv=None):
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('mode',choices=['watch','once','status','stop','observations'])
    p.add_argument('--private-dir',type=Path,required=True)
    p.add_argument('--limit',type=int,default=20);p.add_argument('--after-config-fix',action='store_true',help='Explicit operator restart after fixing rejected configuration; not for scheduled health checks')
    a=p.parse_args(argv);os.umask(0o077)
    private=a.private_dir.resolve(strict=True);check_dir(private)
    if a.mode=='status':print(json.dumps(status(private),ensure_ascii=False));return
    if a.mode=='observations':print(json.dumps(observations(private,a.limit),ensure_ascii=False));return
    if a.mode=='stop':
        lock=lock_info(private/'qq-hold.lock')
        if not lock['running']:print(json.dumps({'state':'not_running'}));return
        if not lock.get('pid'):raise fail('unverified_process_identity')
        if proc_start(lock['pid'])!=lock['start']:raise fail('unverified_process_identity')
        try:os.kill(lock['pid'],signal.SIGTERM)
        except ProcessLookupError:print(json.dumps({'state':'not_running'}));return
        print(json.dumps({'state':'stop_requested'}));return
    with lock_process(private/'qq-hold.lock'):
        current=clean_read(private/'qq-hold-status.json')
        if current.get('operator_required') and not a.after_config_fix:raise fail('operator_configuration_review_required')
        def stop(_s,_f):raise StopRequested()
        signal.signal(signal.SIGTERM,stop);signal.signal(signal.SIGINT,stop)
        client_loop(private,a.mode)

if __name__=='__main__':
    try:main()
    except StopRequested:pass
    except Exception as e:
        allowed={'private_directory_requires_owner_only_permissions','configuration_requires_owner_only_permissions','invalid_configuration','site_base_requires_verified_default_site_host','invalid_service_token','invalid_relay_key','invalid_lock_permissions','already_running','unverified_process_identity','operator_configuration_review_required','invalid_observation_permissions','invalid_observation_limit'}
        print(json.dumps({'error':str(e) if type(e) is SafeFailure and str(e) in allowed else 'configuration_or_runtime_error'}),file=sys.stderr);sys.exit(1)
