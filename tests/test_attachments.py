import sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from bridge import Inbox
from attachments import safe_url,magic
class AttachmentTests(unittest.TestCase):
 def test_metadata_owner_and_url(self):
  self.assertEqual(safe_url('//multimedia.nt.qq.com.cn/x'),'https://multimedia.nt.qq.com.cn/x')
  for x in ['http://multimedia.nt.qq.com.cn/a','https://multimedia.nt.qq.com.cn.evil.com/a','https://127.0.0.1/a','https://user@multimedia.nt.qq.com.cn/a','https://multimedia.nt.qq.com.cn:444/a']:
   self.assertIsNone(safe_url(x))
  self.assertEqual(magic(b'GIF89a'),' .gif'.strip())
  with tempfile.TemporaryDirectory() as d:
   q=Inbox(Path(d)/'db','owner');a=[{'url':'https://multimedia.nt.qq.com.cn/x?private=1','content_type':'image/gif','size':123},{'url':'http://127.0.0.1/'}]
   def e(i,owner):return {'t':'C2C_MESSAGE_CREATE','s':i,'d':{'id':str(i),'author':{'user_openid':owner},'content':'','attachments':a}}
   q.event(e(1,'other'),'s');self.assertEqual(q.visible(True),[])
   q.event(e(2,'owner'),'s');q.event(e(2,'owner'),'s')
   v=q.visible(True)[0];self.assertEqual(v['attachment_count'],2);self.assertEqual(v['attachments'],[{'part':1,'content_type':'image/gif','size':123}]);self.assertNotIn('private=1',str(v));self.assertEqual(q.db.execute('select count(*) from attachments').fetchone()[0],1)
if __name__=='__main__':unittest.main()
