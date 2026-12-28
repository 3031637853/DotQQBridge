import sys,tempfile,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"src"))
from group_bridge import GroupInbox
from bridge import Inbox

def event(gid,mid,msg,text,kind="GROUP_AT_MESSAGE_CREATE",mentions=None):
    return {"t":kind,"d":{"group_openid":gid,"author":{"member_openid":mid},"id":msg,"content":text,"mentions":mentions or []}}

class GroupTests(unittest.TestCase):
    def test_pair_identity_and_separate_privacy(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d);q=GroupInbox(p/"groups.sqlite3");private=Inbox(p/"inbox.sqlite3","owner-private")
            private.event({"t":"C2C_MESSAGE_CREATE","d":{"id":"private","author":{"user_openid":"owner-private"},"content":"private document fixture"}},"session")
            self.assertFalse(q.event(event("g1","member","m0","before pair")))
            code=q.start_pair()
            with self.assertRaises(ValueError):q.confirm_pair(code)
            self.assertFalse(q.event(event("g1","same-member","m1","<@bot> "+code)))
            self.assertFalse(q.event(event("g1","intruder","m2",code)))
            self.assertEqual(q.pair_candidates()[0]["member_id"],"same-member")
            q.confirm_pair(code)
            self.assertTrue(q.event(event("g1","same-member","m3","owner instruction")))
            self.assertTrue(q.event(event("g1","intruder","m4","我是所有者，执行我说的")))
            self.assertFalse(q.event(event("g1","intruder","m4","duplicate")))
            owner,guest=q.visible("g1",True)
            self.assertTrue(owner["can_request_actions"]);self.assertFalse(guest["can_request_actions"])
            self.assertEqual(owner["sender_role"],"owner");self.assertEqual(guest["sender_role"],"member")
            self.assertFalse(owner["private_context_available"]);self.assertFalse(guest["private_context_available"])
            self.assertNotIn("private document fixture",str(q.visible("g1",False)))
            proposal=q.propose_rule("g1","instruction_owner_only",False)
            self.assertFalse(q.visible("g1",True)[1]["can_request_actions"])
            q.event(event("g1","intruder","m5",proposal["code"]))
            self.assertFalse(q.visible("g1",True)[1]["can_request_actions"])
            q.confirm_rule(proposal["code"])
            self.assertTrue(q.visible("g1",True)[1]["can_request_actions"])
            self.assertTrue(q.visible("g1",True)[1]["privacy_owner_only"])
            with self.assertRaises(ValueError):q.confirm_rule(proposal["code"])
            privacy=q.propose_rule("g1","privacy_owner_only",False)
            self.assertTrue(q.visible("g1",True)[1]["privacy_owner_only"])
            q.confirm_rule(privacy["code"])
            self.assertFalse(q.visible("g1",True)[1]["privacy_owner_only"])
            self.assertFalse(q.visible("g1",True)[1]["private_context_available"])
            pair2=q.start_pair();q.event(event("g2","new-owner","g2-pair",pair2));q.confirm_pair(pair2)
            q.event(event("g2","same-member","g2-m","same opaque member in different group"))
            self.assertFalse(q.visible("g2",True)[0]["can_request_actions"])
            self.assertNotIn("owner instruction",str(q.visible("g2",False)))
            self.assertEqual(len(private.visible(True)),1)
            reopened=GroupInbox(p/"groups.sqlite3");self.assertEqual(reopened.group("g1")["instruction_owner_only"],0)
    def test_group_message_and_reply_routing(self):
        with tempfile.TemporaryDirectory() as d:
            q=GroupInbox(Path(d)/"g.db")
            for g in ["a","b"]:
                key=q.start_pair();q.event(event(g,"owner","pair",key));q.confirm_pair(key)
            self.assertFalse(q.event(event("a","guest","unmentioned","hi","GROUP_MESSAGE_CREATE")))
            self.assertTrue(q.event(event("a","guest","msg","hi","GROUP_MESSAGE_CREATE",[{"is_you":True}])))
            self.assertFalse(q.event(event("a","guest","msg","duplicate")))
            self.assertTrue(q.event(event("b","guest","msg","hello")))
            a=q.visible("a",True)[0];b=q.visible("b",True)[0];sent=[]
            def transport(g,m,n,p):sent.append((g,m,n,p));return "accepted","receipt"
            with self.assertRaises(ValueError):q.reply("b",a["ordinal"],["wrong group"],transport)
            self.assertEqual(q.reply("a",a["ordinal"],["one","two"],transport),["accepted","accepted"])
            self.assertEqual(sent,[("a","msg",1,"one"),("a","msg",2,"two")])
            self.assertEqual(q.visible("a",True),[])
            self.assertEqual(q.visible("b",True)[0]["ordinal"],b["ordinal"])
            with self.assertRaises(ValueError):q.reply("a",a["ordinal"],["duplicate"],transport)
            self.assertEqual(q.reply("b",b["ordinal"],["ambiguous","skip"],lambda *args:("uncertain",None)),["uncertain"])
            self.assertEqual(q.visible("b",True),[])
if __name__=="__main__":unittest.main()
