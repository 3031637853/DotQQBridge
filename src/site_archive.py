"""Merge an authenticated, owner-only Site archive export into local private SQLite.
Used by background backup/maintenance only; never in the reply path.
"""
import argparse, json, os, re, sqlite3, sys
from pathlib import Path
HEX=re.compile(r'^[0-9a-f]{64}$')
UUID=re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
STATES={'pending','imported','accepted','reserved','rejected','uncertain','quarantined','legacy_accepted','legacy_reserved','legacy_rejected','legacy_uncertain'}
FINAL={'accepted','rejected','uncertain','legacy_accepted','legacy_reserved','legacy_rejected','legacy_uncertain'}
def valid_time(x):
    return x is None or type(x) is int and 0<=x<=4102444800000
def normalize(row):
    if not isinstance(row,dict):raise ValueError('invalid archive row')
    h=row.get('message_hash');eid=row.get('event_id');sent=row.get('qq_sent_at');received=row.get('received_at');complete=row.get('completed_at')
    body=row.get('content');reply=row.get('reply');count=row.get('attachment_count');state=row.get('state')
    if not isinstance(h,str) or not HEX.fullmatch(h) or not isinstance(eid,str) or not UUID.fullmatch(eid):raise ValueError('invalid archive identity')
    if not (valid_time(sent) and valid_time(received) and received is not None and valid_time(complete)):raise ValueError('invalid archive time')
    if not isinstance(body,str) or len(body)>16000 or reply is not None and (not isinstance(reply,str) or len(reply)>1800):raise ValueError('invalid archive text')
    if type(count) is not int or not 0<=count<=16 or state not in STATES:raise ValueError('invalid archive state')
    return (h,eid,sent,received,body,count,reply,state,complete)
def merge(path, payload):
    if not isinstance(payload,dict) or not isinstance(payload.get('rows'),list) or len(payload['rows'])>100:
        raise ValueError('invalid archive page')
    data=[normalize(x) for x in payload['rows']]
    if len({r[0] for r in data})!=len(data):raise ValueError('duplicate hash in page')
    os.umask(0o077)
    db=sqlite3.connect(path,timeout=15)
    try:
        db.execute('BEGIN IMMEDIATE')
        db.execute("""CREATE TABLE IF NOT EXISTS messages (
          message_hash TEXT PRIMARY KEY,event_id TEXT UNIQUE NOT NULL,qq_sent_at INTEGER,received_at INTEGER NOT NULL,
          content TEXT NOT NULL,attachment_count INTEGER NOT NULL,reply TEXT,state TEXT NOT NULL,completed_at INTEGER
        )""")
        for r in data:
            old=db.execute('SELECT * FROM messages WHERE message_hash=?',(r[0],)).fetchone()
            if old:
                if old[1]!=r[1] or (old[2] is not None and r[2] is not None and old[2]!=r[2]) or old[3]!=r[3]:
                    raise ValueError('archive identity conflict')
                if old[7] in FINAL and r[7] not in FINAL:continue
                if old[7] in FINAL and r[7] in FINAL and old[7]!=r[7]:
                    # Never overwrite an accepted or ambiguous receipt from a stale page.
                    continue
                db.execute("UPDATE messages SET qq_sent_at=COALESCE(qq_sent_at,?),content=?,attachment_count=?,reply=COALESCE(?,reply),state=?,completed_at=COALESCE(?,completed_at) WHERE message_hash=?",(r[2],r[4],r[5],r[6],r[7],r[8],r[0]))
            else:db.execute('INSERT INTO messages VALUES(?,?,?,?,?,?,?,?,?)',r)
        db.commit()
        if db.execute('PRAGMA integrity_check').fetchone()[0]!='ok':raise ValueError('archive integrity check failed')
        return {'state':'merged','count':db.execute('SELECT count(*) FROM messages').fetchone()[0],'page_rows':len(data)}
    except Exception:db.rollback();raise
    finally:db.close()
def main():
    p=argparse.ArgumentParser();p.add_argument('--private-dir',type=Path,required=True);a=p.parse_args()
    print(json.dumps(merge(a.private_dir/'site_history.sqlite3',json.load(sys.stdin))))
if __name__=='__main__':main()
