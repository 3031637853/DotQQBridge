import tempfile,unittest,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from pathlib import Path
from bridge import Inbox
class QueueTest(unittest.TestCase):
 def test_replay_and_reply(self):
  with tempfile.TemporaryDirectory() as p:
   f=Path(p)/'db';q=Inbox(f,'owner')
   q.event({'t':'READY','s':1,'d':{'session_id':'session'}},None)
   def event(i,owner='owner'):
    return {'t':'C2C_MESSAGE_CREATE','s':i,'d':{'id':str(i),'author':{'user_openid':owner},'content':'消息'+str(i)}}
   self.assertTrue(q.event(event(2),'session')[1])
   self.assertFalse(q.event(event(2),'session')[1])
   self.assertFalse(q.event(event(3,'other'),'session')[1])
   self.assertEqual(q.get('seq'),3)
   q.event(event(4),'session');q.db.close()
   q=Inbox(f,'owner');self.assertEqual([r['content'] for r in q.visible(True)],['消息2','消息4'])
   self.assertEqual(q.get('session'),'session')
   self.assertEqual(q.get('seq'),4)
   ids=[r['ordinal'] for r in q.visible(True)];b=q.reserve(ids,'回复')
   with self.assertRaises(ValueError):q.reserve(ids,'重复')
   q.finish(b,'accepted','receipt')
   self.assertEqual(q.visible(True),[]);self.assertEqual([r['source'] for r in q.visible()],['owner','owner','31'])
   q.event(event(5),'session');i=q.visible(True)[0]['ordinal'];b=q.reserve([i],'test');q.finish(b,'rejected')
   self.assertEqual(q.visible(True),[])
   q.event(event(6),'session');i=q.visible(True)[0]['ordinal']
   b=q.reserve([i],'test2');q.finish(b,'uncertain')
   self.assertEqual(q.visible(True),[])
   q.clear_session('test');self.assertIsNone(q.get('seq'));self.assertTrue(q.get('gap')['possible_missing_messages'])
 def test_multipart_recovery(self):
  with tempfile.TemporaryDirectory() as p:
   f=Path(p)/'db';q=Inbox(f,'owner');q.event({'t':'C2C_MESSAGE_CREATE','s':1,'d':{'id':'1','author':{'user_openid':'owner'},'content':'hello'}},'s')
   o=q.visible(True)[0]['ordinal'];b=q.reserve([o],'a\nb',['a','b']);q.finish_part(b,0,'accepted','r1')
   self.assertEqual(q.visible(True),[]);q.db.close();q=Inbox(f,'owner')
   self.assertEqual([r['content'] for r in q.visible()],['hello','a'])
   q.finish_part(b,1,'accepted','r2')
   self.assertEqual([r['content'] for r in q.visible()],['hello','a','b'])
   self.assertEqual(q.visible()[0]['status'],'answered')
   q.event({'t':'C2C_MESSAGE_CREATE','s':2,'d':{'id':'2','author':{'user_openid':'owner'},'content':'again'}},'s')
   o=q.visible(True)[0]['ordinal'];b=q.reserve([o],'c\nd\ne',['c','d','e']);q.finish_part(b,0,'accepted','r3');q.finish_part(b,1,'uncertain')
   self.assertEqual(q.visible(True),[]);self.assertEqual([r[0] for r in q.db.execute('SELECT status FROM outbox_parts WHERE batch_id=? ORDER BY n',(b,))],['accepted','uncertain','cancelled'])
   self.assertEqual(q.visible()[-2]['status'],'uncertain')
if __name__=='__main__':unittest.main()
