"""QQ group mailbox. Group context and owner-private data are separate.
The bridge provides identities and routes messages; it does not execute instructions.
"""
import argparse, json, secrets, sqlite3, sys, time, urllib.error, urllib.parse, urllib.request
from pathlib import Path

RULES = ("instruction_owner_only", "privacy_owner_only")

class GroupInbox:
    def __init__(self, path):
        self.db = sqlite3.connect(path, timeout=15)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.executescript("""
        CREATE TABLE IF NOT EXISTS groups(
          group_id TEXT PRIMARY KEY, owner_member_id TEXT NOT NULL,
          instruction_owner_only INTEGER NOT NULL DEFAULT 1,
          privacy_owner_only INTEGER NOT NULL DEFAULT 1);
        CREATE TABLE IF NOT EXISTS pairing(
          code TEXT PRIMARY KEY, expires REAL NOT NULL,
          group_id TEXT, member_id TEXT);
        CREATE TABLE IF NOT EXISTS rule_changes(
          code TEXT PRIMARY KEY, group_id TEXT NOT NULL,
          rule TEXT NOT NULL, value INTEGER NOT NULL, expires REAL NOT NULL);
        CREATE TABLE IF NOT EXISTS messages(
          ordinal INTEGER PRIMARY KEY AUTOINCREMENT, group_id TEXT NOT NULL,
          member_id TEXT NOT NULL, msg_id TEXT NOT NULL, source TEXT NOT NULL,
          content TEXT NOT NULL, received REAL NOT NULL, status TEXT NOT NULL,
          UNIQUE(group_id,msg_id));
        CREATE TABLE IF NOT EXISTS replies(
          batch TEXT NOT NULL, part INTEGER NOT NULL, group_id TEXT NOT NULL,
          ordinal INTEGER NOT NULL, content TEXT NOT NULL,
          status TEXT NOT NULL, receipt TEXT, PRIMARY KEY(batch,part));
        """)
    def start_pair(self):
        code = "group-" + secrets.token_hex(8)
        with self.db:
            self.db.execute("DELETE FROM pairing WHERE expires < ?", (time.time(),))
            self.db.execute("INSERT INTO pairing VALUES(?,?,NULL,NULL)", (code,time.time()+300))
        return code
    def pair_candidates(self):
        return [dict(r) for r in self.db.execute(
            "SELECT code,group_id,member_id,expires FROM pairing WHERE group_id IS NOT NULL AND expires>=?",(time.time(),))]
    def confirm_pair(self, code):
        # Run only following owner confirmation in the already-paired private conversation.
        with self.db:
            r=self.db.execute("SELECT * FROM pairing WHERE code=? AND expires>=?",(code,time.time())).fetchone()
            if not r or not r["group_id"] or not r["member_id"]:raise ValueError("no pending group pairing")
            self.db.execute("INSERT INTO groups(group_id,owner_member_id) VALUES(?,?)",(r["group_id"],r["member_id"]))
            self.db.execute("DELETE FROM pairing WHERE code=?",(code,))
        return {"group_id":r["group_id"],"owner_member_id":r["member_id"]}
    def group(self, gid):
        r=self.db.execute("SELECT * FROM groups WHERE group_id=?",(gid,)).fetchone()
        if not r:raise ValueError("group not paired")
        return dict(r)
    def propose_rule(self,gid,rule,value):
        if rule not in RULES or type(value) is not bool:raise ValueError("invalid group permission field")
        self.group(gid)
        code="confirm-"+secrets.token_hex(8)
        with self.db:
            self.db.execute("INSERT INTO rule_changes VALUES(?,?,?,?,?)",(code,gid,rule,int(value),time.time()+300))
        return {"code":code,"group_id":gid,"rule":rule,"value":value}
    def confirm_rule(self,code):
        # No group message can call this CLI; the owner must confirm separately from their initial request.
        self.db.execute("BEGIN IMMEDIATE")
        try:
            r=self.db.execute("SELECT * FROM rule_changes WHERE code=? AND expires>=?",(code,time.time())).fetchone()
            if not r or r["rule"] not in RULES:raise ValueError("no pending rule change")
            self.db.execute(f"UPDATE groups SET {r['rule']}=? WHERE group_id=?",(r["value"],r["group_id"]))
            self.db.execute("DELETE FROM rule_changes WHERE code=?",(code,))
            self.db.commit()
        except:self.db.rollback();raise
        return self.group(r["group_id"])
    def event(self,event):
        if event.get("t") not in ("GROUP_AT_MESSAGE_CREATE","GROUP_MESSAGE_CREATE"):return False
        d=event.get("d")
        if not isinstance(d,dict):return False
        author=d.get("author") or {}
        gid=d.get("group_openid");mid=author.get("member_openid") if isinstance(author,dict) else None
        msg=d.get("id");content=d.get("content")
        if not all(isinstance(x,str) and x for x in (gid,mid,msg)) or not isinstance(content,str):return False
        # GROUP_MESSAGE_CREATE may cover all messages. Respond only if QQ says the bot was mentioned.
        if event["t"]=="GROUP_MESSAGE_CREATE":
            mentions=d.get("mentions") or []
            if not any(isinstance(m,dict) and m.get("is_you") is True for m in mentions):return False
        with self.db:
            # QQ @-mentions can precede the challenge. Match exact remaining token.
            import re
            body=re.sub(r"^\s*(?:<@!?[^>]+>\s*)+","",content).strip()
            p=self.db.execute("SELECT code FROM pairing WHERE code=? AND expires>=? AND group_id IS NULL",(body,time.time())).fetchone()
            if p:
                self.db.execute("UPDATE pairing SET group_id=?,member_id=? WHERE code=? AND group_id IS NULL",(gid,mid,body))
                return False
            g=self.db.execute("SELECT owner_member_id FROM groups WHERE group_id=?",(gid,)).fetchone()
            if not g or not content.strip():return False
            return self.db.execute("INSERT OR IGNORE INTO messages(group_id,member_id,msg_id,source,content,received,status) VALUES(?,?,?,'member',?,?,'pending')",(gid,mid,msg,content,time.time())).rowcount==1
    def visible(self,gid,pending,limit=50):
        self.group(gid)
        mode="AND status='pending'" if pending else ""
        order="ASC" if pending else "DESC"
        rows=self.db.execute(f"SELECT ordinal,group_id,member_id,source,content,received,status FROM messages WHERE group_id=? {mode} ORDER BY ordinal {order} LIMIT ?",(gid,limit))
        g=self.group(gid);out=[]
        for r in rows:
            p=dict(r)
            if p["source"]=="member":
                owner=p["member_id"]==g["owner_member_id"]
                p.update(sender_role="owner" if owner else "member",
                         can_request_actions=owner or not bool(g["instruction_owner_only"]),
                         privacy_owner_only=bool(g["privacy_owner_only"]),
                         private_context_available=False)
            out.append(p)
        return out if pending else out[::-1]
    def list_groups(self):
        return [dict(x) for x in self.db.execute("SELECT * FROM groups ORDER BY group_id")]
    def reply(self,gid,ordinal,parts,send):
        self.group(gid)
        if not isinstance(parts,list) or not 1<=len(parts)<=4 or not all(isinstance(x,str) and x.strip() for x in parts):raise ValueError("invalid reply parts")
        self.db.execute("BEGIN IMMEDIATE")
        try:
            r=self.db.execute("SELECT msg_id FROM messages WHERE group_id=? AND ordinal=? AND source='member' AND status='pending'",(gid,ordinal)).fetchone()
            if not r:raise ValueError("not a pending message in this group")
            batch=secrets.token_hex(16)
            self.db.execute("UPDATE messages SET status='reserved' WHERE ordinal=?",(ordinal,))
            self.db.executemany("INSERT INTO replies VALUES(?,?,?,?,?,'reserved',NULL)",[(batch,i,gid,ordinal,p) for i,p in enumerate(parts,1)])
            self.db.commit()
        except:self.db.rollback();raise
        res=[]
        for i,part in enumerate(parts,1):
            status,receipt=send(gid,r["msg_id"],i,part)
            with self.db:
                self.db.execute("UPDATE replies SET status=?,receipt=? WHERE batch=? AND part=?",(status,receipt,batch,i))
                if status=="accepted":
                    self.db.execute("INSERT INTO messages(group_id,member_id,msg_id,source,content,received,status) VALUES(?,?,?,'bot',?,?,'sent')",(gid,"bot","out:"+batch+":"+str(i),part,time.time()))
                else:
                    self.db.execute("UPDATE replies SET status='cancelled' WHERE batch=? AND status='reserved'",(batch,))
                    self.db.execute("UPDATE messages SET status=? WHERE ordinal=?",("failed" if status=="rejected" else "uncertain",ordinal))
            res.append(status)
            if status!="accepted":break
        if all(x=="accepted" for x in res) and len(res)==len(parts):
            with self.db:self.db.execute("UPDATE messages SET status='answered' WHERE ordinal=?",(ordinal,))
        return res

def send_group(token,gid,msg_id,seq,content):
    url="https://api.bot.qq.com/v2/groups/"+urllib.parse.quote(gid,safe="")+"/messages"
    req=urllib.request.Request(url,data=json.dumps({"msg_type":0,"msg_id":msg_id,"msg_seq":seq,"content":content},ensure_ascii=False).encode(),headers={"Authorization":"QQBot "+token,"Content-Type":"application/json"},method="POST")
    try:
        with urllib.request.urlopen(req,timeout=15) as r:receipt=json.load(r).get("id")
        return ("accepted",receipt) if receipt else ("uncertain",None)
    except urllib.error.HTTPError as e:return ("rejected" if 400<=e.code<500 else "uncertain",None)
    except Exception:return ("uncertain",None)

def main():
    from bridge import PRIVATE,auth,binding
    binding() # Use the existing owner configuration; no separate login.
    q=GroupInbox(PRIVATE/"groups.sqlite3")
    p=argparse.ArgumentParser();p.add_argument("command",choices=["pair-start","pair-candidates","pair-confirm","groups","pending","history","reply-parts","rule-propose","rule-confirm"])
    p.add_argument("--group");p.add_argument("--ordinal",type=int);p.add_argument("--code");p.add_argument("--rule",choices=RULES);p.add_argument("--value",choices=["true","false"]);p.add_argument("--limit",type=int,default=50);a=p.parse_args()
    if a.command=="pair-start":out={"code":q.start_pair()}
    elif a.command=="pair-candidates":out=q.pair_candidates()
    elif a.command=="pair-confirm":out=q.confirm_pair(a.code)
    elif a.command=="groups":out=q.list_groups()
    elif a.command in ("pending","history"):out=q.visible(a.group,a.command=="pending",min(100,max(1,a.limit)))
    elif a.command=="rule-propose":
        if a.value is None:raise ValueError("rule value required")
        out=q.propose_rule(a.group,a.rule,a.value=="true")
    elif a.command=="rule-confirm":out=q.confirm_rule(a.code)
    else:
        token=auth();out=q.reply(a.group,a.ordinal,json.load(sys.stdin),lambda gid,mid,n,text:send_group(token,gid,mid,n,text))
    print(json.dumps(out,ensure_ascii=False))
if __name__=="__main__":main()
