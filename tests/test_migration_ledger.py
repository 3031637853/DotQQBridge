import sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from bridge import Inbox
from migration_ledger import digest,export_ledger,apply_site
class LedgerTest(unittest.TestCase):
 def test_replay_and_same_text_different_id(self):
  with tempfile.TemporaryDirectory() as p:
   path=Path(p)/'db';q=Inbox(path,'owner')
   e=lambda mid:{'t':'C2C_MESSAGE_CREATE','d':{'id':mid,'author':{'user_openid':'owner'},'content':'same text'}}
   q.event(e('legacy-id'),None);o=q.visible(True)[0]['ordinal'];bid=q.reserve([o],'reply');q.finish(bid,'accepted','receipt')
   exported=export_ledger(path)
   self.assertEqual(exported['rows'][0]['message_hash'],digest('legacy-id'));self.assertEqual(exported['rows'][0]['state'],'accepted')
   self.assertNotIn('legacy-id',str(exported));self.assertNotIn('same text',str(exported))
   data={'hash_algorithm':'sha256-utf8-qq-message-id','rows':[{'message_hash':digest('site-id'),'reply_state':'accepted','receipt_sha256':digest('site-receipt')}]}
   apply_site(path,data);q.event(e('site-id'),None);q.event(e('new-id'),None)
   self.assertEqual(len(q.visible(True)),1);self.assertEqual(q.visible(True)[0]['content'],'same text')
   apply_site(path,{'hash_algorithm':data['hash_algorithm'],'rows':[{'message_hash':digest('site-id'),'reply_state':'uncertain'}]})
   self.assertEqual(q.db.execute('SELECT state FROM site_tombstones').fetchone()[0],'accepted')
   q.db.close()
if __name__=='__main__':unittest.main()
