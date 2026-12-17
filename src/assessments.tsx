import {PagedList} from './ui-details';
import {isChoiceQuestion} from '../shared/assessment-meaning.ts';
import { PageHeading, PictureFrame, SectionTabs, BackButton } from './ui-layout';
import {TaskActionBar,TaskIcon} from './learning-task-frame';
import { OralPractice } from './oral-practice';
import type { PracticeRecordingTarget } from '../shared/contracts';
import { useEffect, useRef, useState } from 'react';
import type { AppState, AssessmentDimension, AssessmentGrant, AssessmentResult, Word } from '../shared/contracts';
import { assessmentDimensions, assessmentLabels, assessmentResultLabels } from '../shared/assessment';
import { useVoice } from './voice';
import { ChildChallenge } from './child-challenge';
import { AssessmentReviewCenter } from './assessment-review';
import './assessments.css';

const dateLabel = (date: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric' }).format(new Date(date));
const judgementLabel = (source: 'server'|'parent'|'system', result: AssessmentResult) => result === 'unconfirmed' ? '未确认' : result === 'skipped' ? '未作答' : result === 'unavailable' ? '素材不足' : source==='parent' ? '家长确认' : '系统判题';

export function AssessmentReport({ state }: { state: AppState }) {
  const finished = new Set(state.assessments?.filter(session => session.completedAt).map(session => session.id));
  const published = state.assessmentAttempts?.filter(attempt => finished.has(attempt.sessionId)) ?? [];
  const pending = (state.assessments ?? []).filter(session => session.workflow === 'recorded' && session.submittedAt).flatMap(session => session.items.filter(item => !isChoiceQuestion(item) && !item.reviews?.length));
  const rows = state.words.filter(word => published.some(attempt => attempt.wordId === word.id) || pending.some(item => item.word.id === word.id));
  if (!rows.length) return <p className="muted">还没有独立测试记录。</p>;
  return <section className="assessment-report" aria-label="看读翻译逐词测试记录"><h3>逐词测试记录</h3>
    <PagedList label="逐词成绩分页" items={rows}>{page=><div className="assessment-word-list">
    {page.map(word=>{
      const waiting=pending.some(item=>item.word.id===word.id&&item.word.learningVersion===(word.learningVersion??0));
      return <details key={word.id} name="assessment-word" className="ui-fold">
        <summary><strong lang="en">{word.term}</strong> <span>{word.meaning}</span>
          {waiting&&<span>待判定</span>}</summary>
        <dl className="ui-key-values">{assessmentDimensions.map(dimension => {
    const all = published.filter(attempt => attempt.wordId === word.id && attempt.dimension === dimension).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const current = all.filter(attempt => attempt.learningVersion === (word.learningVersion ?? 0)), latest = current.at(-1);
    const progress = state.assessmentProgress?.find(row => row.wordId === word.id && row.dimension === dimension && row.learningVersion === (word.learningVersion ?? 0));
    return <div key={dimension}><dt>{assessmentLabels[dimension]}</dt><dd><strong>{latest ? assessmentResultLabels[latest.result] : '尚未确认'}</strong>{latest && <small>{judgementLabel(latest.source, latest.result)} · {dateLabel(latest.createdAt)}</small>}{pending.some(item => item.word.id === word.id && item.word.learningVersion === (word.learningVersion ?? 0) && item.dimension === dimension) && <small>有新回答等待电脑判定</small>}<small>独立答对 {current.filter(attempt => attempt.result === 'correct').length} 次</small>{progress && <small>{Date.parse(progress.dueAt) <= Date.now() ? '到期待复测' : `${dateLabel(progress.dueAt)} 复测`}</small>}{all.length > current.length && <small>旧义项历史 {all.length - current.length} 次</small>}</dd></div>;
        })}</dl>
      </details>;
    })}</div>}</PagedList></section>;
}

type CenterProps = { state: AppState; grant?: AssessmentGrant; onGrant: (grant?: AssessmentGrant) => void; onExit: () => void; reload: () => Promise<AppState>; initialWordIds?: string[]; onParentReview?:()=>void; onLearnUsage?:(wordIds:string[])=>void; parentMode?: boolean };
export function AssessmentCenter(props: CenterProps) {
  const [tab, setTab] = useState<'auto' | 'review' | 'onsite'>('auto');
  const [historyWords,setHistoryWords]=useState<string[]>();
  if (!props.parentMode) return <ChildChallenge {...props} />;
  const Layout=tab==='auto'?'div':'main';
  return <Layout className="assessment-page">
    <nav className="assessment-nav" aria-label="家长测试导航">
      <BackButton onClick={props.onExit}>返回家长空间</BackButton>
      <SectionTabs variant="filter" label="测试工具">
        <button aria-pressed={tab === 'auto'} onClick={()=>setTab('auto')}>电脑测试</button>
        <button aria-pressed={tab === 'review'} onClick={() => setTab('review')}>历史核验记录</button>
        <button aria-pressed={tab === 'onsite'} onClick={() => setTab('onsite')}>旧现场记录</button>
      </SectionTabs>
    </nav>
    {tab === 'auto' ? <ChildChallenge {...props} initialWordIds={historyWords??props.initialWordIds}/> : tab === 'review' ? <AssessmentReviewCenter {...props} /> : <AssessmentHistory state={props.state} startAuto={ids=>{setHistoryWords(ids);setTab('auto');}} />}
  </Layout>;
}
function AssessmentHistory({state,startAuto}:{state:AppState;startAuto:(ids:string[])=>void}) {
  const sessions=[...(state.assessments??[])].reverse().filter(s=>s.workflow!=='recorded');
  const [selected,setSelected]=useState<string>();
  const session=sessions.find(s=>s.id===selected)??sessions[0];
  const voice=useVoice(state.settings.voiceEnabled);
  useEffect(()=>()=>voice.stop(),[]);
  if(!session)return <section className="assessment-card"><PageHeading title="旧现场记录"/><p>还没有现场测试记录。</p></section>;
  return <section className="assessment-card"><PageHeading title="旧现场记录"/>
    <label>选择记录 <select value={session.id} onChange={event=>setSelected(event.target.value)}>{sessions.map(s=><option key={s.id} value={s.id}>{dateLabel(s.startedAt)} · {s.wordIds.length} 个词 · {s.completedAt?'已完成':'未完成'}</option>)}</select></label>
    <div className="assessment-results">{session.items.map(item=><article key={item.id}><div><strong>{item.word.term}</strong><span>{item.word.meaning}</span><small>{assessmentLabels[item.dimension]}</small></div><strong>{item.result?assessmentResultLabels[item.result]:'尚未作答'}</strong><button onClick={()=>void voice.speakCached(item.word.term)}>听示范</button></article>)}</div>
    <button className="assessment-primary" onClick={()=>startAuto(session.wordIds)}>用这组词开始电脑测试</button>
    <AssessmentReport state={state}/>
  </section>;
}

export function AssessmentPracticeView({ word, dimension, choices, busy:appBusy, play, complete, target, stopAudio, onHelp, revealedExternal,unified=false }: {
  unified?:boolean;word: Word; dimension: AssessmentDimension; choices: Word[]; busy: boolean; target:PracticeRecordingTarget;stopAudio:()=>void;onHelp?:(selectedId?:string)=>Promise<boolean>;revealedExternal?:boolean; play: (term: string) => Promise<boolean>; complete: (oralStatus?:'recorded'|'skipped') => void;
}) {
  const [oralBusy,setOralBusy]=useState(false),[oralReady,setOralReady]=useState(false),[oralSkipped,setOralSkipped]=useState(false);
  const busy=appBusy||oralBusy;
  const [revealed, setRevealed] = useState(!!revealedExternal), [message, setMessage] = useState(''), [playing, setPlaying] = useState(false);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const hear = async () => { setPlaying(true); try { const ok = await play(word.term); if (active.current) setMessage(ok ? '' : '示范暂时播不了，可以继续练习或稍后再听。'); } finally { if (active.current) setPlaying(false); } };
  useEffect(()=>{if(revealedExternal)setRevealed(true);},[revealedExternal]);
  const reveal = async () => {if(onHelp){if(await onHelp())setRevealed(true);}else{setRevealed(true);void hear();}};
  const pictureChoice = dimension === 'look' || dimension === 'en-zh';
  const [picked,setPicked]=useState<string>();
  if(unified){
    const meaning=dimension==='en-zh';
    // Keep one control per distinct answer. A synonym of the target must never
    // become a distractor merely because it came from another entry.
    const labels=new Set<string>();
    const options=choices.filter(choice=>{
      if(!meaning)return true;
      const label=choice.meaning.trim();
      if(!label||labels.has(label)||choice.id!==word.id&&label===word.meaning.trim())return false;
      labels.add(label);return true;
    });
    const enough=options.length>=2&&options.some(choice=>choice.id===word.id);
    const select=async(id:string)=>{
      if(busy||revealed)return;
      if(onHelp&&!await onHelp(id))return;
      if(active.current){setPicked(id);setRevealed(true);}
    };
    return <div className="study-focused-practice">
      {!pictureChoice?<OralPractice unified variant="task" target={target} active={!appBusy&&!playing} busy={appBusy}
        stopAudio={stopAudio} onReady={setOralReady} onBusy={setOralBusy} onSkip={()=>complete('skipped')}
        complete={()=>complete(oralReady?'recorded':'skipped')}
        secondaryControls={(oralReady||onHelp||revealed)&&<button disabled={busy||playing} onClick={()=>void (revealed?hear():reveal())}>
          <TaskIcon kind="sound"/>{revealed?'再听示范':'听示范'}</button>}/>:<>
        {enough?<div className={meaning?'practice-meanings':'task-picture-choices'}>{options.map((choice,index)=>{
          const correct=revealed&&choice.id===word.id;
          return <button key={choice.id} disabled={busy||revealed} aria-label={meaning?choice.meaning:`练习选择图片${index+1}`}
            className={correct?'is-correct':picked===choice.id?'is-retry':''} onClick={()=>void select(choice.id)}>
            {meaning?<span>{choice.meaning}</span>:<img src={choice.imageUrl} alt={revealed?choice.meaning:`图片选项${index+1}`}/>}
            {correct&&<span className="task-choice-mark" aria-hidden="true">✓</span>}
          </button>;
        })}</div>:revealed?<div className="task-guided-picture"><PictureFrame src={word.imageUrl} alt={word.meaning}/></div>:
          <button className="practice-show" disabled={busy||playing} onClick={()=>void reveal()}>看看意思</button>}
        {revealed&&<p className="task-explanation">{word.term} · {word.meaning}</p>}
        <TaskActionBar skip={!revealed?{action:()=>complete(),disabled:busy||playing}:undefined}
          status={message||(picked?(picked===word.id?'选对了':'看看正确答案'):undefined)}
          tone={message?'error':picked===word.id?'success':'normal'}
          primary={revealed?<button disabled={busy} onClick={()=>complete()}>继续<TaskIcon kind="arrow"/></button>:undefined}
          secondary={enough&&!revealed?<button disabled={busy||playing} onClick={()=>void reveal()}><TaskIcon kind="sound"/>帮帮我</button>:undefined}/>
      </>}
      {revealed&&!pictureChoice&&<p className="task-explanation">{word.term} · {word.meaning}</p>}
      {message&&!pictureChoice&&<p role="status">{message}</p>}
    </div>;
  }
  return <div className="assessment-practice">
    <p>{dimension === 'zh-en' ? '看图想一想，英语怎么说？' : dimension === 'read' ? '看看英文，先自己读一遍' : '看看英文，找到它的图片'}</p>
    {dimension !== 'zh-en' && <div className="assessment-cue">{word.term}</div>}
    {pictureChoice && !revealed && choices.length >= 2 ? <div className="assessment-picture-choices">{choices.map((choice, index) => <button disabled={busy} aria-label={`练习选择图片${index + 1}`} key={choice.id} onClick={() => { setMessage(choice.id === word.id ? '找到了，一起核对一下。' : '一起看看这个词的意思。'); if(onHelp)void onHelp(choice.id).then(ok=>{if(ok)setRevealed(true);});else setRevealed(true); }}><img src={choice.imageUrl} alt={`图片选项${index + 1}`} /></button>)}</div> : (dimension === 'zh-en' || revealed || pictureChoice) && <img className="assessment-practice-picture" src={word.imageUrl} alt={revealed ? word.meaning : '回想英文的图片'} />}
    {!pictureChoice&&<OralPractice target={target} active={!appBusy} busy={appBusy} stopAudio={stopAudio} onReady={setOralReady} onBusy={setOralBusy} onSkip={()=>setOralSkipped(true)} compact={revealed} readOnly={revealed&&!onHelp}/>}
    {!revealed&&onHelp&&<button disabled={busy||playing} onClick={()=>void reveal()}>还不会，帮帮我</button>}
    {!revealed && <button className="assessment-primary" disabled={busy || playing || !pictureChoice&&!oralReady&&!oralSkipped} onClick={reveal}>{dimension === 'read' ? '我试过了，听示范' : '想好了，核对一下'}</button>}
    {revealed && <><p className="assessment-meaning">{word.term} · {word.meaning}</p><button disabled={busy || playing} onClick={() => void hear()}>{playing ? '播放中…' : '♫ 听示范'}</button><button className="assessment-primary" disabled={busy || playing} onClick={()=>complete(pictureChoice?undefined:oralReady?'recorded':'skipped')}>练习完成，继续</button></>}
    <p role="status">{message}</p><button disabled={busy || playing} onClick={()=>complete(pictureChoice?undefined:'skipped')}>这次先跳过</button>
  </div>;
}
