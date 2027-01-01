"""Cross-mode deduplication ledger, only message ID SHA256 and terminal state.
Run during the explicitly approved offline switch, never in the chat hot path.
No raw message text, IDs, credentials, or owner identifiers are exported.
"""
import argparse, fcntl, hashlib, json, os, re, sqlite3, tempfile
from pathlib import Path

STATE={'pending':'pending','answered':'accepted','reserved':'reserved','uncertain':'uncertain','failed':'rejected','restored_pending':'uncertain'}
TERMINAL={'accepted','reserved','uncertain','rejected'}
HEX=re.compile(r'^[0-9a-f]{64}$')
def digest(s):return hashlib.sha256(s.encode('utf-8')).hexdigest()
def export_ledger(path):
    db=sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro',uri=True)
    try:
        rows=[]
        for mid,status,receipt in db.execute("SELECT m.id,m.status,o.receipt FROM messages m LEFT JOIN outbox o ON m.reply_to=o.id WHERE m.source='owner' ORDER BY m.ordinal"):
            # Unknown status fails closed: no auto duplicate.
            rows.append({'message_hash':digest(mid),'state':STATE.get(status,'uncertain'),'receipt_sha256':digest(receipt) if isinstance(receipt,str) and receipt else None})
        return {'hash_algorithm':'sha256-utf8-qq-message-id','rows':rows}
    finally:db.close()
def apply_site(path,data):
    if not isinstance(data,dict) or data.get('hash_algorithm')!='sha256-utf8-qq-message-id' or not isinstance(data.get('rows'),list):
        raise ValueError('invalid ledger')
    items={}
    for v in data['rows']:
        if not isinstance(v,dict):raise ValueError('invalid ledger row')
        h=v.get('message_hash');state=v.get('reply_state') or v.get('legacy_state');receipt=v.get('receipt_sha256') or v.get('legacy_receipt_sha256')
        if not isinstance(h,str) or not HEX.fullmatch(h) or (receipt is not None and (not isinstance(receipt,str) or not HEX.fullmatch(receipt))):
            raise ValueError('invalid ledger identity')
        if state is None or state=='pending':continue
        if state not in TERMINAL:raise ValueError('invalid ledger state')
        if h in items and items[h]!=(state,receipt):raise ValueError('conflicting ledger')
        items[h]=(state,receipt)
    db=sqlite3.connect(path,timeout=15)
    try:
        db.execute('BEGIN IMMEDIATE')
        db.execute('CREATE TABLE IF NOT EXISTS site_tombstones(message_hash TEXT PRIMARY KEY,state TEXT NOT NULL,receipt_sha256 TEXT)')
        n=0
        for h,(state,receipt) in items.items():
            old=db.execute('SELECT state FROM site_tombstones WHERE message_hash=?',(h,)).fetchone()
            # A terminal tombstone is never downgraded; accepted can strengthen another terminal status.
            if old and old[0]=='accepted':continue
            db.execute('INSERT INTO site_tombstones VALUES(?,?,?) ON CONFLICT(message_hash) DO UPDATE SET state=excluded.state,receipt_sha256=excluded.receipt_sha256 WHERE excluded.state=\'accepted\'',(h,state,receipt));n+=1
        existing=db.execute("SELECT ordinal,id FROM messages WHERE source='owner' AND status='pending'").fetchall()
        for ordinal,mid in existing:
            row=db.execute('SELECT state FROM site_tombstones WHERE message_hash=?',(digest(mid),)).fetchone()
            if row:
                status={'accepted':'answered','reserved':'uncertain','uncertain':'uncertain','rejected':'failed'}[row[0]]
                db.execute("UPDATE messages SET status=? WHERE ordinal=? AND status='pending'",(status,ordinal))
        db.commit()
        return {'state':'applied','terminal_rows':len(items),'processed':n}
    except Exception:db.rollback();raise
    finally:db.close()
def main():
    p=argparse.ArgumentParser();p.add_argument('action',choices=['export','apply']);p.add_argument('--private-dir',type=Path,required=True);p.add_argument('--file',type=Path,required=True);a=p.parse_args()
    os.umask(0o077)
    # Require the normal legacy listener to be stopped. Lock also prevents it
    # from starting halfway through the local transaction.
    with open(a.private_dir/'listener.lock','a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        if a.action=='export':
            d=export_ledger(a.private_dir/'inbox.sqlite3')
            if a.file.exists():raise FileExistsError('destination already exists')
            with open(a.file,'x',encoding='utf8') as f:json.dump(d,f)
            print(json.dumps({'state':'exported','rows':len(d['rows'])}))
        else:
            d=json.loads(a.file.read_text())
            print(json.dumps(apply_site(a.private_dir/'inbox.sqlite3',d)))
if __name__=='__main__':main()
