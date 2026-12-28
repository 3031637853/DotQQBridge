import sys,tempfile,unittest,json,shutil
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'src'))
from chat_policy import load,advisory,revise
class PolicyTests(unittest.TestCase):
 def test_advisory_and_update(self):
  p=load();self.assertEqual(advisory(['主人 (ฅ́˘ฅ̀)♡','这是第二条。'],p),[])
  self.assertTrue(advisory(['hello 😺'],p))
  self.assertTrue(advisory([],p));self.assertTrue(advisory(['x'*1501],p))
  with tempfile.TemporaryDirectory() as d:
   cfg=Path(d)/'policy.json';log=Path(d)/'history.jsonl';shutil.copyfile(ROOT/'config/chat-policy.json',cfg)
   q=revise(cfg,log,'format.prefer_kaomoji',False,'synthetic owner feedback')
   self.assertEqual(q['revision'],2);self.assertFalse(load(cfg)['format']['prefer_kaomoji'])
   self.assertEqual(len(log.read_text().splitlines()),1);self.assertEqual(revise(cfg,log,'format.prefer_kaomoji',False,'duplicate')['revision'],2)
   with self.assertRaises(ValueError):revise(cfg,log,'operations.mcp_events_enabled',True,'not a style update')
   q=revise(cfg,log,'persona.tone','解释 clientSecret 字段时使用清晰术语','synthetic owner feedback')
   self.assertEqual(q['persona']['tone'],'解释 clientSecret 字段时使用清晰术语')
if __name__=='__main__':unittest.main()
