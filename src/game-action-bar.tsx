import type {ActivityState,LearningActivity} from '../shared/contracts';

export function GameSoundIcon() {
  return <svg viewBox="0 0 32 32" width="32" height="32" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M14 7 7 12H3v8h4l7 5V7Z"/><path d="M20 11a8 8 0 0 1 0 10m5-15a15 15 0 0 1 0 20"/></svg>;
}

type Kind=LearningActivity['kind'];
const retryTips:Partial<Record<Kind,string>>={
  gate:'再听听，看看配不配',queue:'撤回一张，换个顺序',collect:'换一张图再试',peek:'再听一个声音',switch:'换一个试试',
  story:'换个顺序再试',program:'换个顺序再试',paint:'换种颜色再涂',position:'换个位置再放',parts:'换个位置再放',
  assign:'再选一个角色',combine:'换个位置再试',assemble:'换个位置再拼',sort:'换个篮子试试',quantity:'再数一数',
  detective:'再找找不同的地方',intersection:'再看看两条线索','sentence-repair':'换个词试试',
  'letter-path':'撤回，再连一次','letter-push':'换条路试试','letter-gap':'换个字母试试','letter-sort':'重新排一排',
  'letter-extra':'再找找多出的字母','letter-swap':'换两个字母试试','word-morph':'再换个字母试试',
  'cover-spell':'再听听，改一改',dictation:'再听听，改一改',chunks:'换个顺序再拼'
};
interface Props {
  busy:boolean;accepted:boolean;onSkip:()=>void;primary?:{label:string;action:()=>void};
  kind:Kind;outcome:ActivityState['outcome'];success?:string;pending?:boolean;revealed?:boolean;
}
export function GameActionBar({busy,accepted,onSkip,primary,kind,outcome,success,pending,revealed}:Props) {
  const tone=pending&&!accepted?'pending':outcome;
  const message=tone==='try'?retryTips[kind]??'再听听，换一个试试':tone==='practice'?'练过啦':
    tone==='correct'?success??'答对啦！':tone==='pending'?'正在确认…':'';
  return <footer className="game-action-bar" aria-label="本题操作"><div className="game-action-inner">
    <div className="game-response" data-tone={tone} role="status" aria-live="polite" aria-atomic="true">
      {message&&<><span aria-hidden="true">{tone==='try'?'↻':tone==='correct'?'✓':tone==='practice'?'★':'···'}</span>{message}</>}
    </div>
    {!accepted&&!revealed&&<button className="game-skip" disabled={busy} onClick={onSkip}>这次先跳过</button>}
    {primary&&<button className="lesson-next game-next" disabled={busy} onClick={primary.action}>{accepted?'继续':primary.label}<span aria-hidden="true">→</span></button>}
  </div></footer>;
}
