"""Bound-owner-only small image/file send, explicit approved artifact root.
No remote URL upload, no automatic uncertain retry, no posting to groups.
The caller selects and checks the file; ZIP contents are not inspected.
"""
import argparse,base64,hashlib,json,os,secrets,sqlite3,time,urllib.request,urllib.error,urllib.parse
from pathlib import Path
from bridge import PRIVATE,auth,binding,Inbox
LIMIT=5*1024*1024
def verify_artifact(path,root,kind):
    root=Path(root).resolve(strict=True);p=Path(path).resolve(strict=True)
    if not p.is_relative_to(root) or not p.is_file():raise ValueError('file outside explicit approved output root')
    suffix=p.suffix.lower()
    allowed={'image':('.png','.jpg','.jpeg','.gif','.webp'),'file':('.zip','.pdf','.txt','.md','.html')}
    if suffix not in allowed[kind] or p.stat().st_size>LIMIT or p.stat().st_size<=0:raise ValueError('unsupported file type or size')
    return p
def post(token,path,payload):
    req=urllib.request.Request('https://api.bot.qq.com'+path,data=json.dumps(payload,ensure_ascii=False).encode(),headers={'Authorization':'QQBot '+token,'Content-Type':'application/json'},method='POST')
    try:
        with urllib.request.urlopen(req,timeout=20) as r:return 'accepted',json.loads(r.read()),r.status
    except urllib.error.HTTPError as e:
        try:d=json.loads(e.read())
        except:d={}
        return ('rejected' if 400<=e.code<500 else 'uncertain'),{'code':d.get('code',d.get('err_code'))},e.code
    except Exception:return 'uncertain',{},None
def send_media(db,token,owner,path,kind,caption='',transport=post,context_key=''):
    db.executescript("""CREATE TABLE IF NOT EXISTS media_outbox(id TEXT PRIMARY KEY,sha256 TEXT NOT NULL,name TEXT NOT NULL,kind TEXT NOT NULL,state TEXT NOT NULL,created REAL NOT NULL,receipt TEXT);""")
    data=path.read_bytes();digest=hashlib.sha256(data).hexdigest();bid=secrets.token_hex(16)
    if context_key:
        if len(context_key)>120 or any(c in context_key for c in '\r\n\x00'):raise ValueError('invalid message context')
        # Specific reply context permits intentional reuse across messages, not repeat in same context.
        digest=hashlib.sha256((digest+'|'+context_key).encode()).hexdigest()
    db.execute('BEGIN IMMEDIATE')
    try:
        if db.execute("SELECT 1 FROM media_outbox WHERE sha256=? AND kind=? AND state IN ('reserved','sending','accepted','uncertain')",(digest,kind)).fetchone():raise ValueError('same artifact already reserved/sent; no automatic duplicate')
        db.execute("INSERT INTO media_outbox VALUES(?,?,?,?,?,?,NULL)",(bid,digest,path.name,kind,'reserved',time.time()));db.commit()
    except:db.rollback();raise
    target='/v2/users/'+urllib.parse.quote(owner,safe='')
    payload={'file_type':1 if kind=='image' else 4,'srv_send_msg':False,'file_data':base64.b64encode(data).decode()}
    if kind=='file':payload['file_name']=path.name
    state,value,code=transport(token,target+'/files',payload)
    info=value.get('file_info')
    if state!='accepted' or not isinstance(info,str) or not info:
        final='upload_rejected' if state=='rejected' else 'uncertain'
        with db:db.execute('UPDATE media_outbox SET state=? WHERE id=?',(final,bid))
        return {'stage':'upload','state':final,'http':code,'code':value.get('code')}
    with db:db.execute("UPDATE media_outbox SET state='sending' WHERE id=?",(bid,))
    state,value,code=transport(token,target+'/messages',{'msg_type':7,'media':{'file_info':info},'content':caption,'msg_seq':1})
    receipt=value.get('id');state='accepted' if state=='accepted' and receipt else 'rejected' if state=='rejected' else 'uncertain'
    with db:
        db.execute('UPDATE media_outbox SET state=?,receipt=? WHERE id=?',(state,receipt,bid))
        if state=='accepted':
            db.execute("INSERT INTO messages(id,source,content,attachment_count,received,status,receipt) VALUES(?,?,?,?,?,?,?)",('media:'+bid,'31','['+kind+'] '+path.name,1,time.time(),'sent',receipt))
    return {'stage':'send','state':state,'http':code,'code':value.get('code')}
def main():
    a=argparse.ArgumentParser();a.add_argument('--file',required=True);a.add_argument('--approved-root',required=True);a.add_argument('--kind',choices=['image','file'],required=True);a.add_argument('--caption',default='');a.add_argument('--context-key',default='');args=a.parse_args()
    p=verify_artifact(args.file,args.approved_root,args.kind);owner=binding();q=Inbox(PRIVATE/'inbox.sqlite3',owner)
    result=send_media(q.db,auth(),owner,p,args.kind,args.caption,context_key=args.context_key)
    print(json.dumps(result,ensure_ascii=False))
if __name__=='__main__':main()
