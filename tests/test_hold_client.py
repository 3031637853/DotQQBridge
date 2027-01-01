"""Actual local HTTP stream server and fully synthetic service secrets. No external network."""
import contextlib,hashlib,hmac,http.server,io,json,os,socket,subprocess,sys,tempfile,threading,time,unittest,uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
import hold_client as h

TOKEN='test-not-real-service-token'
KEY=b'a'*32

class Handler(http.server.BaseHTTPRequestHandler):
 protocol_version='HTTP/1.1'
 def log_message(self,*a):pass
 def do_POST(self):
    try:
        body=self.rfile.read(int(self.headers['Content-Length']))
        obj=json.loads(body);rid=obj['run_id'];ts=self.headers['X-Relay-Timestamp']
        assert self.path=='/hold'
        assert obj=={'run_id':str(uuid.UUID(rid)),'duration_seconds':720}
        assert self.headers['OAI-Sites-Authorization']=='Bearer '+TOKEN
        assert self.headers['X-Relay-Version']=='2'
        prefix=('DotQQBridge/hold/v2\nPOST\nhttp://'+self.headers['Host']+'\n/hold\n'+ts+'\n').encode()
        assert self.headers['X-Relay-Signature']==hmac.new(KEY,prefix+body,hashlib.sha256).hexdigest()
        self.server.received+=1
        mode=self.server.mode
        if mode=='403':self.send_response(403);self.send_header('Content-Length','0');self.end_headers();return
        if mode=='409':self.send_response(409);self.send_header('Retry-After','40');self.send_header('Content-Length','0');self.end_headers();return
        if mode=='429':self.send_response(429);self.send_header('Retry-After','90');self.send_header('Content-Length','0');self.end_headers();return
        if mode=='redirect':self.send_response(302);self.send_header('Location','/forbidden');self.send_header('Content-Length','0');self.end_headers();return
        self.send_response(200);self.send_header('Content-Type','application/x-ndjson');self.send_header('Transfer-Encoding','chunked');self.end_headers()
        def chunk(data):
            self.wfile.write(('%x\r\n'%len(data)).encode()+data+b'\r\n');self.wfile.flush()
        def line(n,run=rid):
            return json.dumps({'run_id':run,'tick':n,'at':time.time(),'gateway_state':'ready','last_ack_age_ms':30,'connected':True,'untrusted':'PRIVATE-TEST-IGNORED'}).encode()+b'\n'
        if mode=='stalled':
            chunk(line(0));time.sleep(.5)
        elif mode=='duplicate':
            chunk(line(3))
            for _ in range(10):
                time.sleep(.035);chunk(line(3))
        elif mode=='partial':
            # No valid full line. Byte trickle must not postpone the line deadline.
            for _ in range(15):
                time.sleep(.03);chunk(b'x')
        elif mode=='wrong':chunk(line(0,'wrong-run-id'))
        elif mode=='malformed':chunk(b'not json\n')
        elif mode=='metadata':
            chunk(line(0))
            m={'type':'message_metadata','run_id':rid,'event_id':'00000000-0000-4000-8000-000000000001','received_at':1700000000123,'qq_sent_at':1700000000000}
            chunk(json.dumps(m).encode()+b'\n')
            chunk(json.dumps(m).encode()+b'\n')
            chunk(line(1))
        elif mode=='metadata_invalid':
            chunk(line(0))
            chunk(json.dumps({'type':'message_metadata','run_id':rid,'event_id':'00000000-0000-4000-8000-000000000001','received_at':1700000000123,'qq_sent_at':None,'content':'PRIVATE-TEST-IGNORED'}).encode()+b'\n')
        else:
            x=line(0);chunk(x[:13]);chunk(x[13:]+line(1))
        self.wfile.write(b'0\r\n\r\n');self.wfile.flush()
    except (BrokenPipeError,ConnectionResetError,OSError):pass
    except Exception as e:self.server.errors.append(type(e).__name__);raise

class ServerTests(unittest.TestCase):
 def test_local_stream_eof_stall_duplicates_and_signing(self):
    for mode,expected,ticks in [('normal','eof',[0,1]),('stalled','stalled',[0]),('duplicate','stalled',[3]),('partial','stalled',[]),('wrong','protocol_error',[]),('malformed','protocol_error',[]),('403','configuration_rejected',[]),('409','lease_busy',[]),('429','rate_limited',[]),('redirect','configuration_rejected',[])]:
        with self.subTest(mode=mode):
            server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);server.mode=mode;server.received=0;server.errors=[]
            t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
            got=[]
            try:
                start=time.monotonic()
                result=h.hold_once('http://127.0.0.1:'+str(server.server_port)+'/hold',TOKEN,KEY,got.append,timeout=.18)
                elapsed=time.monotonic()-start
                self.assertEqual(result['state'],expected)
                self.assertEqual([g['tick'] for g in got],ticks)
                self.assertEqual(server.received,1)
                self.assertFalse(server.errors)
                if mode in ('stalled','duplicate','partial'):self.assertLess(elapsed,.4)
                if mode=='409':self.assertEqual(result['retry_after'],40)
                if mode=='429':self.assertEqual(result['retry_after'],90)
                self.assertNotIn('PRIVATE-TEST-IGNORED',json.dumps(got))
                self.assertNotIn(TOKEN,json.dumps(got))
                self.assertNotIn('run_id',json.dumps(got))
            finally:server.shutdown();server.server_close();t.join()
 def test_metadata_is_private_same_event_observation_and_first_seen_dedup(self):
    for mode in ('metadata','metadata_invalid'):
        with self.subTest(mode=mode), tempfile.TemporaryDirectory() as d:
            server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);server.mode=mode;server.received=0;server.errors=[]
            t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
            p=Path(d);got=[]
            try:
                result=h.hold_once('http://127.0.0.1:'+str(server.server_port)+'/hold',TOKEN,KEY,got.append,on_metadata=lambda m:h.record_metadata(p,m),timeout=.18,wall=lambda:1700000000.250)
                self.assertEqual(result['state'],'eof' if mode=='metadata' else 'protocol_error')
                rows=h.observations(p,20)['rows']
                if mode=='metadata':
                    self.assertEqual([x['tick'] for x in got],[0,1]);self.assertEqual(len(rows),1)
                    self.assertEqual(rows[0]['site_to_cloud_observed_ms'],127)
                    self.assertEqual(rows[0]['qq_sent_at'],1700000000000)
                    self.assertNotIn('run_id',str(rows));self.assertEqual((p/'qq-hold-observations.sqlite3').stat().st_mode&0o777,0o600)
                else:self.assertEqual(rows,[])
            finally:server.shutdown();server.server_close();t.join()
 def test_no_follow_redirect(self):
    self.assertIsNone(h.NoRedirect().redirect_request(None,None,302,None,None,'https://evil.example'))
 def test_duplicate_process_lock_and_verified_pid(self):
    with tempfile.TemporaryDirectory() as t:
        p=Path(t)/'qq-hold.lock'
        with h.lock_process(p):
            state=h.lock_info(p);self.assertTrue(state['running']);self.assertEqual(state['pid'],os.getpid())
            with self.assertRaisesRegex(h.SafeFailure,'already_running'):
                with h.lock_process(p):pass
            code='import sys;sys.path.insert(0,sys.argv[1]);import hold_client as h;from pathlib import Path;\ntry:\n with h.lock_process(Path(sys.argv[2])):print("unexpected")\nexcept h.SafeFailure as e:print(str(e))'
            r=subprocess.run([sys.executable,'-B','-c',code,str(Path(h.__file__).parent),str(p)],capture_output=True,text=True,check=True)
            self.assertEqual(r.stdout.strip(),'already_running')
        self.assertFalse(h.lock_info(p)['running'])
 def test_stop_signals_only_verified_child_holder(self):
    with tempfile.TemporaryDirectory() as t:
        p=Path(t)
        code='import sys,signal,time;from pathlib import Path;sys.path.insert(0,sys.argv[1]);import hold_client as h;signal.signal(signal.SIGTERM, lambda *a: sys.exit(0));\nwith h.lock_process(Path(sys.argv[2])):\n print("ready",flush=True);time.sleep(30)'
        child=subprocess.Popen([sys.executable,'-B','-c',code,str(Path(h.__file__).parent),str(p/'qq-hold.lock')],stdout=subprocess.PIPE,text=True)
        try:
            self.assertEqual(child.stdout.readline().strip(),'ready')
            r=subprocess.run([sys.executable,'-B',str(Path(h.__file__)),'stop','--private-dir',str(p)],capture_output=True,text=True,check=True)
            self.assertEqual(json.loads(r.stdout),{'state':'stop_requested'})
            self.assertEqual(child.wait(timeout=3),0)
            self.assertFalse(h.lock_info(p/'qq-hold.lock')['running'])
        finally:
            if child.poll() is None:child.terminate();child.wait(timeout=3)
            child.stdout.close()
 def test_status_requires_live_lock_and_fresh_chunk(self):
    with tempfile.TemporaryDirectory() as t:
        p=Path(t);state={'pid':os.getpid(),'state':'streaming','last_chunk_at':time.time(),'tick':1,'gateway_state':'ready','connected':True,'last_ack_age_ms':100,'unexpected':TOKEN}
        h.atomic_write(p/'qq-hold-status.json',state)
        self.assertFalse(h.status(p)['running']);self.assertFalse(h.status(p)['fresh_chunk'])
        with h.lock_process(p/'qq-hold.lock'):
            s=h.status(p);self.assertTrue(s['fresh_chunk']);self.assertTrue(s['running'])
            self.assertNotIn(TOKEN,json.dumps(s));self.assertEqual(s['gateway_state'],'ready')
            self.assertFalse(h.status(p,clock=lambda:time.time()+40)['fresh_chunk'])
 def test_private_config_validated(self):
    import base64
    with tempfile.TemporaryDirectory() as t:
        p=Path(t)/'relay-config.json'
        p.write_text(json.dumps({'site_base':'https://fixture.chatgpt.site','site_service_token':TOKEN,'relay_key_b64':base64.b64encode(KEY).decode()}))
        os.chmod(p,0o600)
        self.assertEqual(h.read_config(p),('https://fixture.chatgpt.site/hold',TOKEN,KEY))
        os.chmod(p,0o644)
        with self.assertRaises(h.SafeFailure):h.read_config(p)

if __name__=='__main__':unittest.main()
