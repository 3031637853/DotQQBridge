import sqlite3,sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from site_archive import merge
class ArchiveTest(unittest.TestCase):
 def test_merge_and_preserve_receipt(self):
  with tempfile.TemporaryDirectory() as p:
   path=Path(p)/'archive.sqlite3'
   row={'message_hash':'a'*64,'event_id':'12345678-1234-4234-8234-123456789abc','qq_sent_at':None,'received_at':1798771000000,'content':'fixture','attachment_count':0,'reply':None,'state':'pending','completed_at':None}
   merge(path,{'rows':[row]})
   advanced=dict(row,qq_sent_at=1798770999999,state='accepted',reply='answer',completed_at=1798771001200)
   self.assertEqual(merge(path,{'rows':[advanced]})['count'],1)
   merge(path,{'rows':[row]})
   self.assertEqual(sqlite3.connect(path).execute('SELECT state,reply,qq_sent_at FROM messages').fetchone(),('accepted','answer',1798770999999))
   with self.assertRaises(ValueError):merge(path,{'rows':[dict(advanced,event_id='forged')]})
if __name__=='__main__':unittest.main()
