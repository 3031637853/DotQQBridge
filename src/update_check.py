"""Read-only version check: no fetch, checkout, pull, credentials or execution of remote code."""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path

OFFICIAL = 'https://github.com/3031637853/DotQQBridge.git'
SHA = re.compile(r'^[a-f0-9]{40}$')

def git(root, *argv, timeout=12):
    env = dict(os.environ, GIT_TERMINAL_PROMPT='0', GCM_INTERACTIVE='Never')
    p = subprocess.run(['git', '-C', str(root), *argv], capture_output=True, text=True,
                       timeout=timeout, env=env, check=False)
    return p.returncode, p.stdout.strip()

def check(root, command=git):
    root = Path(root).resolve()
    try:
        status, head = command(root, 'rev-parse', '--verify', 'HEAD')
        if status or not SHA.fullmatch(head):
            return {'state':'not_git_checkout'}
        status, local = command(root, 'status', '--porcelain', '--untracked-files=normal')
        if status:
            return {'state':'local_status_unavailable','local_head':head}
        dirty = bool(local)
        status, remote = command(root, '-c', 'credential.helper=', 'ls-remote',
                                 '--exit-code', OFFICIAL, 'refs/heads/main')
        if status:
            return {'state':'remote_unavailable','local_head':head,'dirty':dirty}
        fields = remote.split()
        if len(fields)!=2 or fields[1]!='refs/heads/main' or not SHA.fullmatch(fields[0]):
            return {'state':'invalid_remote_result','local_head':head,'dirty':dirty}
        remote_head = fields[0]
        if remote_head == head:
            state = 'up_to_date'
        else:
            status, _ = command(root,'cat-file','-e',remote_head+'^{commit}')
            if status:
                state = 'different_remote_head'
            else:
                ahead, _ = command(root,'merge-base','--is-ancestor',remote_head,head)
                behind, _ = command(root,'merge-base','--is-ancestor',head,remote_head)
                if ahead == 0:
                    state = 'local_ahead'
                elif behind == 0:
                    state = 'update_available'
                else:
                    state = 'diverged'
        return {'state':state,'local_head':head,'remote_head':remote_head,'dirty':dirty,
                'automatic_update':False}
    except subprocess.TimeoutExpired:
        return {'state':'timeout'}
    except OSError:
        return {'state':'git_unavailable'}

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--repo',type=Path,default=Path(__file__).resolve().parents[1])
    a=p.parse_args()
    print(json.dumps(check(a.repo),ensure_ascii=False))
if __name__=='__main__':main()
