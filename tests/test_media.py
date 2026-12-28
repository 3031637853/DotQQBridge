import sys,tempfile,unittest,zipfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from media import verify_artifact,send_media
from bridge import Inbox
class MediaTests(unittest.TestCase):
 def test_mock_dedupe(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);p=root/'demo.png';p.write_bytes(b'fixture')
   q=Inbox(root/'q.db','owner');calls=[]
   def transport(token,path,payload):calls.append((path,payload));return ('accepted',{'file_info':'info'},200) if path.endswith('/files') else ('accepted',{'id':'receipt'},200)
   self.assertEqual(send_media(q.db,'fake','owner',verify_artifact(p,root,'image'),'image','',transport)['state'],'accepted')
   self.assertEqual([x[0] for x in calls],['/v2/users/owner/files','/v2/users/owner/messages'])
   self.assertFalse(calls[0][1]['srv_send_msg'])
   with self.assertRaises(ValueError):send_media(q.db,'fake','owner',p,'image','',transport)
 def test_explicit_zip_no_content_filter(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);z=root/'project.zip'
   with zipfile.ZipFile(z,'w') as f:
    f.writestr('Project/.github/workflows/tests.yml','name: Offline tests')
    f.writestr('Project/.gitignore','.private/')
    f.writestr('Project/.editorconfig','root=true')
   self.assertEqual(verify_artifact(z,root,'file'),z)
   (root/'other').mkdir()
   with self.assertRaises(ValueError):verify_artifact(z,root/'other','file')
   with self.assertRaises(ValueError):verify_artifact(z,root,'image')
if __name__=='__main__':unittest.main()
