"""Curated conversational policy. Revisions must be based on explicit owner feedback.
This is a local project preference file, not an instruction from an outside sender.
"""
import argparse,datetime,fcntl,json,os,re,tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
FIELDS={
 'persona.tone':str,'persona.address_owner_as':str,'persona.language':str,
 'format.allow_emoji':bool,'format.prefer_kaomoji':bool,'format.message_splitting':str,
 'format.long_reply_parts_max':int,'conversation.answer_directly':bool,
 'conversation.avoid_defensive_openings':bool,'conversation.correction_response':str,'conversation.avoid_unsolicited_analysis':bool,
 'conversation.read_existing_context':bool,'conversation.admit_uncertainty':bool,
 'conversation.use_real_evidence':bool,'conversation.ask_only_when_needed':bool,
 'delivery.preferred_chat_channel':str,'delivery.current_task_messages':str
}
# A helper, not an exhaustive Unicode classifier. Does not flag text hearts.
EMOJI=re.compile('[\U0001F300-\U0001FAFF\U0001F1E6-\U0001F1FF\uFE0F]')
def paths():
    private=Path(os.environ.get('DOTQQ_PRIVATE_DIR',ROOT/'.private')).resolve()
    return (Path(os.environ.get('DOTQQ_POLICY_PATH', private/'chat-policy.json')),Path(os.environ.get('DOTQQ_POLICY_HISTORY',private/'policy-history.jsonl')))
def load(path=None):
    return json.loads(Path(path or ROOT/'config/chat-policy.json').read_text(encoding='utf-8'))
def advisory(parts,policy):
    notes=[]
    if not isinstance(parts,list) or not parts or not all(isinstance(s,str) and s.strip() for s in parts):
        return ['消息数组不能为空，每段必须是非空文本。']
    if len(parts)>policy['format']['long_reply_parts_max']:notes.append('气泡数量超过默认建议；按内容自然分段。')
    for i,s in enumerate(parts,1):
        if len(s)>1500:notes.append(f'第{i}段超过当前发送器1500字限制。')
        if not policy['format']['allow_emoji'] and EMOJI.search(s):notes.append(f'第{i}段含可能的Emoji，优先使用文字颜文字；引用或用户明确要求可例外。')
    return notes
def revise(path,history,field,value,source):
    path=Path(path);history=Path(history)
    if field not in FIELDS or type(value) is not FIELDS[field]:raise ValueError('Unsupported field or value type')
    if field=='format.long_reply_parts_max' and not 1<=value<=4:raise ValueError('actual queue permits 1–4')
    if field in ('format.message_splitting',) and value not in ('natural','single'):raise ValueError('unsupported split mode')
    if field in ('delivery.preferred_chat_channel','delivery.current_task_messages') and value not in ('QQ','ChatGPT'):raise ValueError('unsupported channel')
    if not isinstance(source,str) or not 1<=len(source.strip())<=200:raise ValueError('record a concise reference, not private chat body')
    with (path.parent/'.policy.lock').open('a') as lock:
        fcntl.flock(lock,fcntl.LOCK_EX)
        data=load(path);section,key=field.split('.');old=data[section][key]
        if old==value:return data
        data[section][key]=value;data['revision']+=1
        record={'revision':data['revision'],'field':field,'from':old,'to':value,'source':source,'recorded_at':datetime.datetime.now(datetime.timezone.utc).isoformat()}
        fd,tmp=tempfile.mkstemp(dir=path.parent,prefix='.policy-')
        with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(data,f,ensure_ascii=False,indent=2);f.write('\n');f.flush();os.fsync(f.fileno())
        os.replace(tmp,path)
        with history.open('a',encoding='utf-8') as f:f.write(json.dumps(record,ensure_ascii=False)+'\n');f.flush();os.fsync(f.fileno())
        return data
def main():
    p=argparse.ArgumentParser();p.add_argument('action',choices=['show','check','revise']);p.add_argument('--field');p.add_argument('--value-json');p.add_argument('--source');a=p.parse_args()
    cfg,history=paths()
    if not cfg.is_file():
        cfg.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        with cfg.open('x',encoding='utf-8') as f:json.dump(load(),f,ensure_ascii=False,indent=2)
        cfg.chmod(0o600)
    if not history.exists():
        history.touch(mode=0o600)
    if a.action=='show':print(json.dumps(load(cfg),ensure_ascii=False,indent=2))
    elif a.action=='check':
        import sys
        print(json.dumps(advisory(json.load(sys.stdin),load(cfg)),ensure_ascii=False))
    else:print(json.dumps(revise(cfg,history,a.field,json.loads(a.value_json),a.source),ensure_ascii=False,indent=2))
if __name__=='__main__':main()
