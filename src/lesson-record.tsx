import {useId,useLayoutEffect,useRef,useState} from 'react';
import type {LearningStep} from '../shared/contracts';
import {lessonLabels, lessonRecord, type LessonRound, type LessonStatus, type LessonStepStatus, type LessonWord} from '../shared/lesson-history';
import type {WordLearningProfile} from '../shared/word-learning';
import {DialogSurface,PagedList} from './ui-details';
import {BackButton, BookPortrait, type BookCharacter, DirectionIcon, LessonBreakdown} from './ui-layout';
import './lesson-record.css';
import './progress-album.css';

const stepText:Record<LearningStep,string> = {
  learn:'认识', listen:'听音选图', recognize:'认词', sound:'看图选音', read:'朗读', recall:'回想', spell:'拼写',
  'practice-look':'选图', 'practice-read':'读单词', 'practice-en-zh':'选中文', 'practice-zh-en':'说英文',
};
const stepResult:Record<LessonStepStatus,string> = {
  done:'完成', current:'当前', pending:'待做', covered:'已有记录', skipped:'跳过', unavailable:'设备不可用',
};
const shortDate = new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
type Entry = ReturnType<typeof lessonRecord>;

const statusOrder:LessonStepStatus[]=['current','pending','skipped','unavailable','done','covered'];

export function LessonSteps({word}:{word:LessonWord}) {
  if (!word.steps.length) return <span>{word.complete?'已完成':'尚无逐步记录'}</span>;
  return <dl className="lesson-steps">{statusOrder.map(status=>{
    const group=word.steps.filter(step=>step.status===status);
    return group.length>0&&<div key={status} data-result={status}>
      <dt>{stepResult[status]}</dt>
      <dd>{group.map(({step})=><span key={step}>{stepText[step]}</span>)}</dd>
    </div>;
  })}</dl>;
}

const pageSize=4;

function AlbumArrows({index,total,onMove,detail=false}:{
  index:number;total:number;onMove:(direction:number)=>void;detail?:boolean;
}){
  if(total<2)return null;
  const arrow=(previous:boolean)=><button type="button"
    aria-label={previous?(detail?'上一个词':'上一页'):(detail?'下一个词':'下一页')}
    disabled={previous?index===0:index===total-1} onClick={()=>onMove(previous?-1:1)}>
    <DirectionIcon back={previous}/>
  </button>;
  return <nav className="album-arrows" aria-label={detail?'切换单词':'词图翻页'}>
    {arrow(true)}
    <span tabIndex={-1} aria-live="polite" aria-atomic="true">{index+1} / {total}</span>
    {arrow(false)}
  </nav>;
}

function WordSpotlight({entry}:{entry:Entry}){
  const {profile,lesson,status}=entry;
  const remaining=lesson?.word.steps.filter(item=>item.status==='pending'||item.status==='current')??[];
  const exceptions=lesson?.word.steps.filter(item=>item.status==='skipped'||item.status==='unavailable')??[];
  return <section className="lesson-spotlight" aria-live="polite" aria-atomic="true">
    {profile.imageUrl&&<img src={profile.imageUrl} alt=""/>}
    <div className="album-definition">
      <strong lang="en">{profile.term}</strong>
      <span>{profile.meaning}</span>
      {remaining.length>0&&status==='partial'&&<div className="album-todo">
        <h3>上次还差 {remaining.length} 步</h3>
        <ol>{remaining.map(({step})=><li key={step}>{stepText[step]}</li>)}</ol>
      </div>}
      {exceptions.map(({step,status})=><p className="album-exception" key={step}>{stepText[step]} · {stepResult[status]}</p>)}
      {status==='partial'&&!remaining.length&&!exceptions.length&&<p>还没学完，暂无步骤记录</p>}
    </div>
  </section>;
}

function ProgressAlbum({entries,title,character,initial,onClose}:{
  entries:Entry[];title:string;character:BookCharacter;initial:LessonStatus;onClose:()=>void;
}){
  const id=useId();
  const [status,setStatus]=useState(initial);
  const [page,setPage]=useState(0);
  const [selected,setSelected]=useState<string>();
  const body=useRef<HTMLDivElement>(null);
  const lastWord=useRef<string|undefined>(undefined);
  const start=useRef<{x:number;y:number}|undefined>(undefined);
  const words=entries.filter(entry=>entry.status===status);
  const index=words.findIndex(entry=>entry.profile.wordId===selected);
  const active=words[index];
  const pages=Math.ceil(words.length/pageSize);
  const current=Math.max(0,Math.min(page,pages-1));
  const visible=words.slice(current*pageSize,(current+1)*pageSize);
  const back=()=>active?setSelected(undefined):onClose();
  const move=(delta:number)=>{
    if(active){
      const next=words[index+delta];
      if(next){
        setSelected(next.profile.wordId);
        setPage(Math.floor((index+delta)/pageSize));
      }
    }else if(current+delta>=0&&current+delta<pages)setPage(current+delta);
  };
  useLayoutEffect(()=>{
    const el=body.current;
    if(!el)return;
    el.scrollTop=0;
    if(selected&&!lastWord.current)el.querySelector<HTMLButtonElement>('.ui-back')?.focus();
    if(lastWord.current&&!selected){
      const tile=el.querySelectorAll<HTMLButtonElement>('.lesson-tile')[words.findIndex(row=>row.profile.wordId===lastWord.current)%pageSize];
      tile?.focus({preventScroll:true});
    }
    // 翻页会移除原词卡，到首尾还会禁用刚点的箭头。让下一次方向键仍落在图册内。
    if(!el.contains(document.activeElement)||document.activeElement?.matches(':disabled')){
      el.querySelector<HTMLElement>('.lesson-tile, .album-arrows span')?.focus({preventScroll:true});
    }
    lastWord.current=selected;
  },[selected,current,status]);
  return <DialogSurface labelledBy={id} className="progress-album" onClose={back}>
    <div ref={body} className="album-scroll" data-cover={character}
      onKeyDown={event=>{
        if(event.altKey||event.metaKey||event.ctrlKey)return;
        if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
          event.preventDefault();
          move(event.key==='ArrowLeft'?-1:1);
        }
      }}
      onTouchStart={event=>{
        const point=event.touches[0];
        start.current=event.touches.length===1?{x:point.clientX,y:point.clientY}:undefined;
      }}
      onTouchCancel={()=>{start.current=undefined;}}
      onTouchEnd={event=>{
        const from=start.current;
        start.current=undefined;
        if(!from)return;
        const dx=event.changedTouches[0].clientX-from.x,dy=event.changedTouches[0].clientY-from.y;
        if(Math.abs(dx)>54&&Math.abs(dx)>Math.abs(dy)*1.8)move(dx<0?1:-1);
      }}>
      {active?<div className="album-reader">
        <header><BackButton onClick={back}>回词卡</BackButton><h2 id={id}>{title} · {lessonLabels[status]}</h2></header>
        <WordSpotlight entry={active}/>
        <AlbumArrows detail index={index} total={words.length} onMove={move}/>
      </div>:<>
        <header className="album-cover">
          <BackButton onClick={back}>回词表</BackButton>
          <h2 id={id}>{title}</h2>
          <BookPortrait character={character}/>
        </header>
        <div className="album-sheet">
          <LessonBreakdown entries={entries} mode="switch" filter={status} onFilter={value=>{if(value&&value!==status){setStatus(value);setPage(0);}}}/>
          <div className="album-grid" key={status+current}>
            {visible.map(({profile})=><button type="button" className="lesson-tile" key={profile.wordId}
              aria-label={`查看 ${profile.term}`} onClick={()=>setSelected(profile.wordId)}>
              {profile.imageUrl&&<img src={profile.imageUrl} alt=""/>}
              <strong lang="en">{profile.term}</strong>
            </button>)}
          </div>
          {!visible.length&&<p>这里还没有词。</p>}
          <AlbumArrows index={current} total={pages} onMove={move}/>
        </div>
      </>}
    </div>
  </DialogSurface>;
}

export function PackProgress({entries,title,character}:{entries:Entry[];title:string;character:BookCharacter}) {
  const [filter,setFilter]=useState<LessonStatus>();
  return <div className="pack-progress">
    <LessonBreakdown entries={entries} mode="open" onFilter={setFilter}/>
    {filter&&<ProgressAlbum title={title} entries={entries} character={character} initial={filter} onClose={()=>setFilter(undefined)}/>}
  </div>;
}

export function LessonRounds({rounds,profiles}:{rounds:LessonRound[];profiles:WordLearningProfile[]}) {
  const [selected,setSelected]=useState('');
  const group=useId();
  const round=rounds.find(item=>item.id===selected)??rounds[0];
  if(!round)return null;
  const steps=round.words.flatMap(word=>word.steps);
  const newCount=round.words.filter(word=>word.mode==='new').length;
  const byId=new Map(profiles.map(profile=>[profile.wordId,profile]));
  return <details className="lesson-rounds ui-fold">
    <summary>逐轮记录 <span>{rounds.length} 轮</span></summary>
    <label>选择轮次<select value={round.id} onChange={event=>setSelected(event.target.value)}>
      {rounds.map(row=><option value={row.id} key={row.id}>
        {shortDate.format(new Date(row.startedAt))} · {row.completedAt?'已完成':row.ended?'已中断':'未完成'}
      </option>)}
    </select></label>
    {round.completedAt&&<p>{shortDate.format(new Date(round.completedAt))} 完成</p>}
    <div className="ui-facts">
      {!!newCount&&<span>新词 <strong>{newCount}</strong></span>}
      {round.words.length>newCount&&<span>复习 <strong>{round.words.length-newCount}</strong></span>}
      {statusOrder.map(status=>{
        const count=steps.filter(step=>step.status===status).length;
        return count>0&&<span key={status}>{stepResult[status]} <strong>{count} 步</strong></span>;
      })}
    </div>
    <PagedList key={round.id} items={round.words} label="本轮单词分页">{rows=>rows.map(word=>{
      const profile=byId.get(word.wordId);
      const pending=word.steps.filter(step=>step.status==='pending'||step.status==='current').length;
      const missed=word.steps.filter(step=>step.status==='skipped'||step.status==='unavailable').length;
      return <details className="lesson-round-word ui-fold" name={group} key={word.wordId}>
        <summary><strong lang="en">{profile?.term??'未命名单词'}</strong>
          {newCount>0&&newCount<round.words.length&&<span>{word.mode==='review'?'复习':'新词'}</span>}
          <span>{!word.started?'未开始':pending?`待做 ${pending} 步`:missed?`跳过或不可用 ${missed} 步`:word.complete?'已完成':'未完成'}</span>
        </summary>
        <LessonSteps word={word}/>
      </details>;
    })}</PagedList>
  </details>;
}
