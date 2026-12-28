import sys,unittest,tempfile
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from pair import match,save_once
class PairTests(unittest.TestCase):
 def test_match_and_reserve(self):
  e={'op':0,'t':'C2C_MESSAGE_CREATE','d':{'id':'msg','content':'31-abc','author':{'user_openid':'test-owner'}}}
  self.assertEqual(match(e,'31-abc'),('test-owner','msg'))
  self.assertIsNone(match(e,'31-different'))
  self.assertIsNone(match({**e,'t':'GROUP_AT_MESSAGE_CREATE'},'31-abc'))
  e['d']['attachments']=[{}];self.assertIsNone(match(e,'31-abc'))
  with tempfile.TemporaryDirectory() as x:
   p=Path(x)/'bind.json';save_once(p,{'status':'reserved'})
   with self.assertRaises(FileExistsError):save_once(p,{'status':'other'})
if __name__=='__main__':unittest.main()
