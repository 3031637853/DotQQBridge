"""Private sticker catalog. Classification is a Dot decision, not a heuristic.
No external uploads unless the owner requests sends or permits contextual reuse.
"""
import argparse, hashlib, json, os, re, shutil, sqlite3, time
from pathlib import Path
from attachments import magic, LIMIT

def setup(db):
    db.execute("""CREATE TABLE IF NOT EXISTS image_catalog(
    sha256 TEXT PRIMARY KEY,filename TEXT NOT NULL,label TEXT NOT NULL,
    tags TEXT NOT NULL,description TEXT NOT NULL,origin TEXT NOT NULL,
    added REAL NOT NULL)""")
    db.commit()

def classify(db, file, root, catalog, label, tags, description, origin):
    if label not in {'sticker','ordinary','unknown'}:raise ValueError('invalid classification')
    if origin not in {'owner_attachment','owner_seed'}:raise ValueError('invalid source')
    root=Path(root).resolve(strict=True);file=Path(file).resolve(strict=True)
    if not file.is_relative_to(root) or not file.is_file():raise ValueError('outside approved root')
    if not isinstance(tags,list) or not all(isinstance(t,str) and 0<len(t)<=40 for t in tags) or len(tags)>12:raise ValueError('invalid tags')
    if len(description)>240:raise ValueError('description too long')
    if label=='sticker' and (not tags or not description.strip()):raise ValueError('sticker requires searchable tags and a visual/context note')
    data=file.read_bytes()
    if not 0<len(data)<=LIMIT:raise ValueError('unsupported media size')
    suffix=magic(data);digest=hashlib.sha256(data).hexdigest()
    setup(db)
    filename=''
    if label=='sticker':
        catalog=Path(catalog);catalog.mkdir(mode=0o700,parents=True,exist_ok=True)
        filename=digest+suffix;target=catalog/filename
        if not target.exists():
            fd=os.open(target,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            with os.fdopen(fd,'wb') as f:f.write(data)
        elif hashlib.sha256(target.read_bytes()).hexdigest()!=digest:raise ValueError('catalog integrity error')
    with db:db.execute('INSERT INTO image_catalog VALUES(?,?,?,?,?,?,?) ON CONFLICT(sha256) DO UPDATE SET filename=excluded.filename,label=excluded.label,tags=excluded.tags,description=excluded.description,origin=excluded.origin',(digest,filename,label,json.dumps(tags,ensure_ascii=False),description,origin,time.time()))
    return {'sha256':digest,'label':label,'filename':filename,'tags':tags,'description':description}

def list_stickers(db, query=''):
    setup(db)
    rows=db.execute("SELECT sha256,filename,tags,description FROM image_catalog WHERE label='sticker' ORDER BY added DESC").fetchall()
    return [{'sha256':r[0],'filename':r[1],'tags':json.loads(r[2]),'description':r[3]} for r in rows if not query or query.casefold() in (r[2]+' '+r[3]).casefold()]

def main():
    from bridge import PRIVATE, Inbox,binding
    p=argparse.ArgumentParser();s=p.add_subparsers(dest='action',required=True)
    c=s.add_parser('classify');c.add_argument('--file',required=True);c.add_argument('--origin',choices=['owner_attachment','owner_seed'],required=True);c.add_argument('--label',choices=['sticker','ordinary','unknown'],required=True);c.add_argument('--tags-json',default='[]');c.add_argument('--description',default='')
    l=s.add_parser('list');l.add_argument('--query',default='');a=p.parse_args()
    q=Inbox(PRIVATE/'inbox.sqlite3',binding())
    if a.action=='classify':
        root=PRIVATE/('attachments' if a.origin=='owner_attachment' else 'sticker-seeds')
        result=classify(q.db,a.file,root,PRIVATE/'stickers',a.label,json.loads(a.tags_json),a.description,a.origin)
    else:result=list_stickers(q.db,a.query)
    print(json.dumps(result,ensure_ascii=False))
if __name__=='__main__':main()
