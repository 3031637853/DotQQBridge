import json,sqlite3,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from bridge import Inbox
from history_backup import snapshot,verify
class HistoryBackupTest(unittest.TestCase):
 def test_tombstone_timestamp_and_secret_redaction(self):
  with tempfile.TemporaryDirectory() as p:
   root=Path(p);(root/'credentials.json').write_text(json.dumps({'appId':'fake-app','clientSecret':'fake-secret'}));(root/'binding.json').write_text(json.dumps({'status':'reply_accepted','ownerOpenId':'fake-owner'}))
   q=Inbox(root/'inbox.sqlite3','fake-owner')
   q.event({'t':'C2C_MESSAGE_CREATE','d':{'id':'fake-id','author':{'user_openid':'fake-owner'},'content':'fake-secret','timestamp':'2027-01-01T10:00:00+08:00'}},None)
   q.db.execute("INSERT INTO site_tombstones VALUES(?, 'accepted',NULL)",('a'*64,));q.db.commit();q.db.close()
   target=root/'backup.sqlite3';snapshot(root,target);verify(root,target)
   with sqlite3.connect(target) as db:
    self.assertEqual(db.execute('SELECT qq_sent_at FROM messages').fetchone()[0],1798768800000)
    self.assertEqual(db.execute('SELECT state FROM site_tombstones').fetchone()[0],'accepted')
    self.assertNotIn('fake-secret',db.execute('SELECT content FROM messages').fetchone()[0])
if __name__=='__main__':unittest.main()
