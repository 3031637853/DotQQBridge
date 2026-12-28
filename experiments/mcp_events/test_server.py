import tempfile,unittest,subprocess,sys,json,base64,hmac,hashlib,time
from pathlib import Path
from server import Server,EVENT,secret_key,signed,url_parts
class Test(unittest.TestCase):
 def test_events(self):
  with tempfile.TemporaryDirectory() as x:
   p=Path(x);k='whsec_'+base64.b64encode(b'x'*32).decode();url='https://callback.example.com/events';received=[];fail=[False]
   def fake(u,body,headers):
    self.assertEqual(u,url);self.assertEqual(headers['webhook-signature'],'v1,'+base64.b64encode(hmac.digest(secret_key(k),f"{headers['webhook-id']}.{headers['webhook-timestamp']}.".encode()+body,'sha256')).decode())
    d=json.loads(body)
    if d.get('type')=='verification':return 200,json.dumps({'challenge':d['challenge']}).encode()
    received.append(d);return (503 if fail[0] else 200),b'{}'
   s=Server(p/'q.db',p/'s.db','owner',['callback.example.com'],fake)
   params={'name':EVENT,'arguments':{},'delivery':{'mode':'webhook','url':url,'secret':k}}
   a=s.subscribe(params);self.assertEqual(s.subscribe(params)['id'],a['id'])
   def event(i,owner='owner'):
    return {'t':'C2C_MESSAGE_CREATE','s':i,'d':{'id':str(i),'author':{'user_openid':owner},'content':'secret fixture'}}
   s.q.event(event(1,'other'),'s');s.pump();self.assertEqual(received,[])
   s.q.event(event(2),'s');s.q.event(event(2),'s');s.pump();s.pump();self.assertEqual(len(received),1);self.assertEqual(received[0]['data'],{'ordinal':1});self.assertNotIn('secret fixture',json.dumps(received))
   s.state.close();s.q.db.close();s=Server(p/'q.db',p/'s.db','owner',['callback.example.com'],fake);s.pump();self.assertEqual(len(received),1)
   s.q.event(event(3),'s');fail[0]=True;s.pump();self.assertEqual(len(received),2);s.state.execute("UPDATE deliveries SET next_at=0 WHERE status='retry'");s.state.commit();fail[0]=False;s.pump();self.assertEqual(len(received),3);self.assertEqual(received[-1]['eventId'],received[-2]['eventId'])
   s.unsubscribe(params);s.q.event(event(4),'s');s.pump();self.assertEqual(len(received),3)
   with self.assertRaises(ValueError):s.subscribe({**params,'delivery':{**params['delivery'],'url':'http://localhost'}})
   with self.assertRaises(ValueError):s.subscribe({**params,'delivery':{**params['delivery'],'url':'https://other.example.com/'}})
   with self.assertRaises(ValueError):s.dispatch('tools/call',{'name':'qq_reply','arguments':{}})
 def test_stdio(self):
  with tempfile.TemporaryDirectory() as x:
   messages=[{'jsonrpc':'2.0','id':i,'method':m,'params':p} for i,(m,p) in enumerate([('initialize',{}),('events/list',{}),('tools/list',{}),('tools/call',{'name':'qq_status','arguments':{}}),('tools/call',{'name':'qq_pending','arguments':{}}),('events/subscribe',{'name':EVENT,'delivery':{'mode':'webhook','url':'https://evil.example.com','secret':'whsec_bad'}})])]
   r=subprocess.run([sys.executable,str(Path(__file__).resolve().with_name('server.py')),'--probe-dir',x],text=True,input='\n'.join(json.dumps(x) for x in messages)+'\n',capture_output=True,check=True,timeout=15)
   out=[json.loads(x) for x in r.stdout.splitlines()];self.assertEqual(len(out),6);self.assertIn('events',out[0]['result']['capabilities']);self.assertEqual(out[1]['result']['events'][0]['name'],EVENT);self.assertEqual(len(out[2]['result']['tools']),3);self.assertEqual(json.loads(out[4]['result']['content'][0]['text']),[]);self.assertIn('error',out[5])
if __name__=='__main__':unittest.main()
