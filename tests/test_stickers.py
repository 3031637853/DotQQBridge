import sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from stickers import classify,list_stickers
from bridge import Inbox
class StickerTests(unittest.TestCase):
 def test_classify_catalog(self):
  with tempfile.TemporaryDirectory() as d:
   root=Path(d);inbox=root/'attachments';inbox.mkdir();lib=root/'stickers'
   p=inbox/'sample.png';p.write_bytes(b'\x89PNG\r\n\x1a\nfixture')
   q=Inbox(root/'q.db','owner')
   a=classify(q.db,p,inbox,lib,'ordinary',[],'image','owner_attachment')
   self.assertEqual(list_stickers(q.db),[])
   b=classify(q.db,p,inbox,lib,'sticker',['开心'],'笑脸','owner_attachment')
   self.assertEqual(a['sha256'],b['sha256']);self.assertEqual(len(list_stickers(q.db,'开心')),1)
   self.assertEqual((lib/b['filename']).read_bytes(),p.read_bytes())
   classify(q.db,p,inbox,lib,'sticker',['开心'],'笑脸','owner_attachment')
   self.assertEqual(len(list_stickers(q.db)),1)
   with self.assertRaises(ValueError):classify(q.db,p,lib,lib,'sticker',[],'','owner_attachment')
if __name__=='__main__':unittest.main()
