"""Owner-only QQ queue snapshot, omit transport secrets and temporary download URLs."""
import argparse, hashlib, hmac, json, os, sqlite3, time
from pathlib import Path
TABLES=('messages','outbox','outbox_parts','attachments')
OPTIONAL_TABLES=('site_tombstones',)
def digest(s): return hashlib.sha256(s.encode()).hexdigest()
def identities(private):
 cfg=json.loads((private/'credentials.json').read_text());b=json.loads((private/'binding.json').read_text())
 assert b['status']=='reply_accepted' and b['ownerOpenId'] and cfg['appId'] and cfg['clientSecret']
 return digest(cfg['appId']),digest(b['ownerOpenId']),tuple(filter(None,(cfg['clientSecret'],cfg['appId'],b['ownerOpenId'])))
def snapshot(private,target):
 private=Path(private);target=Path(target);assert not target.exists()
 app,owner,secrets=identities(private)
 source=sqlite3.connect((private/'inbox.sqlite3').resolve().as_uri()+'?mode=ro',uri=True,timeout=15)
 # One read transaction for all tables: a coherent SQLite snapshot.
 source.execute('BEGIN')
 dest=sqlite3.connect(target)
 try:
  present={r[0] for r in source.execute("SELECT name FROM sqlite_master WHERE type='table'")}
  for table in TABLES+tuple(t for t in OPTIONAL_TABLES if t in present):
   schema=source.execute('SELECT sql FROM sqlite_master WHERE name=? AND type=?',(table,'table')).fetchone()[0]
   dest.execute(schema)
   cols=[r[1] for r in source.execute(f'PRAGMA table_info({table})')]
   data=[]
   for row in source.execute(f'SELECT * FROM {table}'):
    row=list(row)
    # Keep exact verified message IDs/receipts, but remove URL and known secrets in body.
    for i,col in enumerate(cols):
     if table=='attachments' and col=='url':row[i]=''
     elif col=='content' and isinstance(row[i],str):
      for secret in secrets:row[i]=row[i].replace(secret,'[已省略私密凭据]')
    data.append(row)
   if data:dest.executemany(f'INSERT INTO {table} VALUES('+','.join('?' for _ in cols)+')',data)
  dest.execute('CREATE TABLE recovery_meta(format TEXT, app_hash TEXT, owner_hash TEXT, created REAL)')
  dest.execute('INSERT INTO recovery_meta VALUES(?,?,?,?)',('DotQQBridge-private-history-v1',app,owner,time.time()))
  dest.commit()
  assert dest.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
  counts=dict(dest.execute('SELECT status,count(*) FROM messages GROUP BY status'))
  assert dest.execute("SELECT count(*) FROM attachments WHERE url!=''").fetchone()[0]==0
  return counts
 finally:
  dest.close();source.close()
def verify(private,target):
 app,owner,_=identities(Path(private));d=sqlite3.connect(Path(target).resolve().as_uri()+'?mode=ro',uri=True)
 try:
  v=d.execute('SELECT format,app_hash,owner_hash FROM recovery_meta').fetchone()
  assert v[0]=='DotQQBridge-private-history-v1' and hmac.compare_digest(v[1],app) and hmac.compare_digest(v[2],owner)
  assert d.execute('PRAGMA integrity_check').fetchone()[0]=='ok'
  assert d.execute("SELECT count(*) FROM attachments WHERE url!=''").fetchone()[0]==0
  assert d.execute("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='gateway'").fetchone()[0]==0
  return dict(d.execute('SELECT status,count(*) FROM messages GROUP BY status'))
 finally:d.close()
if __name__=='__main__':
 os.umask(0o077);p=argparse.ArgumentParser();p.add_argument('action',choices=['snapshot','verify']);p.add_argument('private');p.add_argument('target');a=p.parse_args()
 print(json.dumps((snapshot if a.action=='snapshot' else verify)(a.private,a.target),ensure_ascii=False))
