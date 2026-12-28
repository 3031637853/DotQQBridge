"""Private metadata and on-demand image retrieval, limited to QQ provider URLs."""
import argparse,json,os,sqlite3,ssl,urllib.request,urllib.parse,urllib.error
from pathlib import Path
QQ_MEDIA_HOSTS={'multimedia.nt.qq.com','multimedia.nt.qq.com.cn','grouptalk.c2c.qq.com','gchat.qpic.cn','c2cpicdw.qpic.cn'}
LIMIT=5*1024*1024
def safe_url(raw):
    if not isinstance(raw,str) or len(raw)>4096 or any(c in raw for c in '\r\n\x00'):return None
    if raw.startswith('//'):raw='https:'+raw
    elif '://' not in raw:raw='https://'+raw
    try:u=urllib.parse.urlsplit(raw);ok=u.scheme=='https' and u.hostname in QQ_MEDIA_HOSTS and not u.username and not u.password and not u.fragment and u.port in (None,443)
    except ValueError:return None
    return raw if ok else None
def normalize(item):
    if not isinstance(item,dict):return None
    u=safe_url(item.get('url'))
    if not u:return None
    t=item.get('content_type','')
    if not isinstance(t,str) or len(t)>120:t=''
    size=item.get('size')
    return (u,t,size if type(size)==int and 0<=size<=100*1024*1024 else None)
def magic(data):
    if data.startswith(b'\x89PNG\r\n\x1a\n'):return '.png'
    if data.startswith(b'\xff\xd8\xff'):return '.jpg'
    if data.startswith((b'GIF87a',b'GIF89a')):return '.gif'
    if data[:4]==b'RIFF' and data[8:12]==b'WEBP':return '.webp'
    raise ValueError('unsupported image bytes')
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None
def download_image(db,ordinal,index,directory):
    r=db.execute("SELECT a.url,a.content_type,a.size FROM attachments a JOIN messages m ON m.ordinal=a.ordinal WHERE a.ordinal=? AND a.part=? AND m.source='owner'",(ordinal,index)).fetchone()
    if not r:raise ValueError('attachment was not stored or does not belong to owner')
    url=safe_url(r[0])
    if not url or (r[2] is not None and r[2]>LIMIT):raise ValueError('unsupported attachment')
    opener=urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl.create_default_context()),NoRedirect())
    with opener.open(urllib.request.Request(url,headers={'Accept':'image/*'}),timeout=15) as response:
        data=response.read(LIMIT+1)
    if not data or len(data)>LIMIT:raise ValueError('image too large or empty')
    suffix=magic(data);directory=Path(directory);directory.mkdir(mode=0o700,exist_ok=True)
    p=directory/f'{ordinal}-{index}{suffix}';fd=os.open(p,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
    with os.fdopen(fd,'wb') as f:f.write(data)
    return p
def main():
    from bridge import PRIVATE,binding,Inbox
    a=argparse.ArgumentParser();a.add_argument('ordinal',type=int);a.add_argument('index',type=int);args=a.parse_args()
    q=Inbox(PRIVATE/'inbox.sqlite3',binding())
    try:p=download_image(q.db,args.ordinal,args.index,PRIVATE/'attachments')
    except Exception as e:print(json.dumps({'state':'failed','reason':type(e).__name__}));return
    print(json.dumps({'state':'saved','name':p.name,'size':p.stat().st_size}))
if __name__=='__main__':main()
