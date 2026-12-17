import {useEffect,useRef,useState} from 'react';
import type {Word} from '../shared/contracts';
import {MAX_NEW_LEARNING_WORDS,type NewLearningPackView,type TodayNewLearningView} from '../shared/study-execution';
import {ActionBar,ActionButton,BackButton,BookCard,PageHeading,PanelHeading} from './ui-layout';

import {DialogSurface} from './ui-details';
import {lessonRecord} from '../shared/lesson-history';
import type {StudyRuntimeState} from '../shared/study-execution';
import {PackProgress} from './lesson-record';

export function NewLearningSetup({plan,words,study,busy,replacesCurrent,onBack,backLabel,onStart}:{
  study?:StudyRuntimeState;
  plan:TodayNewLearningView;words:Word[];busy:boolean;replacesCurrent:boolean;onBack:()=>void;
  backLabel:string;onStart:(packId:string,wordIds:string[])=>void;
}){
  const [selected,setSelected]=useState<string>();
  const pack=plan.packs.find(row=>row.packId===selected);
  const entries=study?.profiles.filter(profile=>words.some(word=>word.id===profile.wordId))
    .map(profile=>lessonRecord(profile,study.lessonRounds??[]));
  if(pack?.wordIds.length)return <TodayNewWords key={pack.packId} plan={pack} words={words} busy={busy}
    unfinished={new Set(entries?.filter(row=>row.status==='partial').map(row=>row.profile.wordId))}
    replacesCurrent={replacesCurrent} onBack={()=>setSelected(undefined)} onStart={ids=>onStart(pack.packId,ids)}/>;
  return <NewLearningPacks plan={plan} entries={entries} words={words} busy={busy} onBack={onBack} backLabel={backLabel} onChoose={setSelected}/>;
}

export function NewLearningPacks({plan,words,entries,busy,onBack,onChoose,backLabel='回学习页'}:{
  entries?:ReturnType<typeof lessonRecord>[];
  plan:TodayNewLearningView;words?:Word[];busy:boolean;onBack:()=>void;onChoose:(packId:string)=>void;backLabel?:string;
}){
  return <main className="learning-hub hub-home stage-library page-enter">
    <nav className="hub-nav"><BackButton onClick={onBack}>{backLabel}</BackButton></nav>
    <PageHeading title="今天学哪份词表？" description={plan.packs.some(pack=>pack.wordIds.length)?undefined:plan.emptyReason||undefined}/>
    <ul className="stage-books">{plan.packs.map((pack,index)=>{
      const character=index%2===0?'bumblebee':'optimus';
      const records=entries?.filter(row=>row.profile.packId===pack.packId);
      const ready=pack.wordIds.length>0;
      return <BookCard key={pack.packId} character={character} title={pack.title} wordCount={words?.filter(word=>word.packId===pack.packId).length}
        disabled={busy||!ready} unavailable={ready?null:pack.emptyReason||'这份词表暂无新词'} onChoose={()=>onChoose(pack.packId)}>
        {!!records?.length&&<PackProgress title={pack.title} character={character} entries={records}/>}
      </BookCard>;
    })}</ul>
  </main>;
}

export function TodayNewWords({plan,words,unfinished,busy,replacesCurrent,onBack,onStart}:{
  unfinished?:Set<string>;
  plan:NewLearningPackView;words:Word[];busy:boolean;replacesCurrent?:boolean;onBack:()=>void;onStart:(wordIds:string[])=>void;
}){
  const [count,setCount]=useState(plan.wordIds.length);
  const [order,setOrder]=useState(plan.candidateIds);
  const [replacing,setReplacing]=useState<number>();
  const [query,setQuery]=useState('');
  const [limit,setLimit]=useState(6);
  const replaceHeading=useRef<HTMLHeadingElement>(null);
  const replaceButtons=useRef(new Map<number,HTMLButtonElement>());
  const wordById=new Map(words.map(word=>[word.id,word]));
  const ids=order.slice(0,count);
  const chosen=ids.flatMap(id=>{const word=wordById.get(id);return word?[word]:[];});
  const current=replacing===undefined?undefined:chosen[replacing];
  const selected=new Set(ids), search=query.trim().toLowerCase();
  const candidates=plan.candidateIds.flatMap(id=>{
    const word=wordById.get(id);
    return word&&!selected.has(id)&&(!search||word.term.toLowerCase().includes(search)||word.meaning.includes(search))?[word]:[];
  });
  const canReplace=plan.candidateIds.some(id=>!selected.has(id));
  useEffect(()=>{if(replacing!==undefined)replaceHeading.current?.focus();},[replacing]);
  const closeReplace=()=>{
    const button=replacing===undefined?undefined:replaceButtons.current.get(replacing);
    setReplacing(undefined);
    button?.focus();
  };
  const replace=(wordId:string)=>{
    if(replacing===undefined)return;
    setOrder(previous=>{
      const next=previous.filter(id=>id!==wordId);
      next[replacing]=wordId;
      return [...next,previous[replacing]];
    });
    closeReplace();
  };
  return <main className="learning-hub hub-home today-word-picker page-enter">
    <nav className="hub-nav"><BackButton disabled={busy} onClick={onBack}>换一份词表</BackButton><strong>{plan.title}</strong></nav>
    <PageHeading title="今天学这几个词" actions={<div className="today-group-quantity"><label htmlFor="group-quantity">调整词量</label>
      <button type="button" aria-label="减少一个词" disabled={busy||count<=1} onClick={()=>{setCount(count-1);setReplacing(undefined);}}>−</button>
      <select id="group-quantity" value={count} disabled={busy} onChange={event=>{setCount(Number(event.target.value));setReplacing(undefined);}}>
        {Array.from({length:Math.min(MAX_NEW_LEARNING_WORDS,plan.candidateIds.length)},(_,index)=>index+1)
          .map(quantity=><option key={quantity} value={quantity}>{quantity} {order.slice(0,quantity).some(id=>unfinished?.has(id))?'个词':'个新词'}</option>)}
      </select>
    <button type="button" aria-label="增加一个词" disabled={busy||count>=Math.min(MAX_NEW_LEARNING_WORDS,plan.candidateIds.length)} onClick={()=>{setCount(count+1);setReplacing(undefined);}}>＋</button>
    </div>}/>
      <div className={current?'today-word-grid is-replacing':'today-word-grid'}>
        <section className="today-word-list" aria-label="已选新词">
          <ol>{chosen.map((word,index)=><li key={index} className={replacing===index?'is-replacing':''}>
            <img src={word.imageUrl} alt="" loading="lazy"/>
            <div className="today-word-name"><strong lang="en">{word.term}</strong><span>{word.meaning}</span>{unfinished?.has(word.id)&&<span className="lesson-partial">未学完</span>}</div>
            {canReplace&&<ActionButton tone="quiet" disabled={busy} ref={button=>{if(button)replaceButtons.current.set(index,button);else replaceButtons.current.delete(index);}}
              aria-label={`换掉 ${word.term}`} aria-haspopup="dialog" aria-expanded={replacing===index} onClick={()=>{setQuery('');setLimit(6);setReplacing(index);}}>
              <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" fill="none" strokeWidth="2"><path d="m17 3 4 4-4 4m4-4H4m3 6-4 4 4 4m-4-4h17"/></svg>
              {replacing===index?'正在替换':'换一个'}</ActionButton>}
          </li>)}</ol>
        </section>
        {current&&<DialogSurface className="word-replace-dialog" labelledBy="word-replace-heading" onClose={closeReplace}><section className="today-word-list today-word-candidates">
          <PanelHeading id="word-replace-heading" headingRef={replaceHeading}
            action={<ActionButton tone="quiet" onClick={closeReplace}>取消</ActionButton>}>
            用哪个词替换 <span lang="en">{current.term}</span>？
          </PanelHeading>
          {plan.candidateIds.length-selected.size>6&&<label className="today-word-search">搜索候选词<input value={query} onChange={event=>{setQuery(event.target.value);setLimit(6);}} placeholder="输入英文或中文"/></label>}
          {candidates.length===0?<p>没有找到符合条件的词。</p>:<ul>{candidates.slice(0,limit).map(word=><li key={word.id}>
            <img src={word.imageUrl} alt="" loading="lazy"/>
            <div className="today-word-name"><strong lang="en">{word.term}</strong><span>{word.meaning}</span>{unfinished?.has(word.id)&&<span className="lesson-partial">未学完</span>}</div>
            <ActionButton tone="quiet" disabled={busy} aria-label={`换成 ${word.term}`} onClick={()=>replace(word.id)}>选这个</ActionButton>
          </li>)}</ul>}
          {limit<candidates.length&&<ActionButton tone="quiet" className="today-word-more" onClick={()=>setLimit(limit+6)}>显示更多</ActionButton>}
        </section></DialogSurface>}
      </div>
      <ActionBar className="today-word-actions" context={replacesCurrent?'开始后，当前一组会结束。':undefined} primary={<ActionButton forward disabled={busy||chosen.length!==ids.length} onClick={()=>onStart(ids)}>{busy?'准备中…':`开始学习这 ${chosen.length} 个词`}</ActionButton>}/>
  </main>;
}
