import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'src'))
from update_check import check, OFFICIAL

class UpdateCheckTest(unittest.TestCase):
    def test_states_and_no_mutation(self):
        h='a'*40; r='b'*40
        for remote,dirty,reachable,ahead,behind,expected in [
            (h,'',False,False,False,'up_to_date'),
            (r,' M README.md',False,False,False,'different_remote_head'),
            (r,'',True,False,True,'update_available'),
            (r,'',True,True,False,'local_ahead'),
            (r,'',True,False,False,'diverged'),
        ]:
            calls=[]
            def run(root,*args):
                calls.append(args)
                if args[0]=='rev-parse':return 0,h
                if args[0]=='status':return 0,dirty
                if args[0]=='-c':
                    self.assertEqual(args[-2:],(OFFICIAL,'refs/heads/main'))
                    return 0,remote+'\trefs/heads/main'
                if args[0]=='cat-file':return (0 if reachable else 1),''
                if args[0]=='merge-base':
                    return (0 if (ahead if args[2]==remote else behind) else 1),''
                self.fail('Unexpected/mutating command: '+repr(args))
            result=check('.',run)
            self.assertEqual(result['state'],expected)
            self.assertEqual(result['dirty'],bool(dirty))
            self.assertFalse(result['automatic_update'])
    def test_remote_failure_is_not_up_to_date(self):
        def run(root,*args):
            return (0,'a'*40) if args[0]=='rev-parse' else (0,'') if args[0]=='status' else (1,'')
        self.assertEqual(check('.',run)['state'],'remote_unavailable')

if __name__=='__main__':unittest.main()
