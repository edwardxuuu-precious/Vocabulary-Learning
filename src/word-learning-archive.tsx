import {assessmentDimensions} from '../shared/assessment';
import {useMemo,useState} from 'react';
import type {AppState} from '../shared/contracts';
import {lessonLabels,lessonRecord,type LessonStatus} from '../shared/lesson-history';
import {LessonRounds,LessonSteps} from './lesson-record';
import {LessonBreakdown} from './ui-layout';
import {wordAbilityLabels,wordLearningLabels,type AbilityState,type WordNextAction} from '../shared/word-learning';
import {DetailDialog,PageControls} from './ui-details';
import './word-learning-archive.css';
const actionLabels:Record<WordNextAction,string>={learn:'认识这个词',continue:'继续未完成目标','learn-usage':'先学句子用法',check:'检查缺少结论的方向',practice:'巩固薄弱方向',review:'到期复习','wait-review':'等待电脑判定',none:'暂无到期目标','prepare-content':'准备图片和发音'};
const abilityLabels:Record<AbilityState,string>={unassessed:'未检查',practised:'练过','independent-practice':'练习独立答对','awaiting-review':'待核验',assisted:'需要帮助',incorrect:'需巩固',passed:'已通过',stable:'较稳定'};
type Entry=ReturnType<typeof lessonRecord>;

function ArchiveDetail({entry,spelling,onClose}:{entry:Entry;spelling:boolean;onClose:()=>void}){
  const {profile,lesson,status}=entry;
  const abilities=Object.values(profile.abilities);
  const judgments=abilities.filter(row=>row.judgment);
  const visibleAbilities=abilities.filter(row=>row.ability!=='spell'||spelling||row.practiceCount);
  const unassessed=visibleAbilities.filter(row=>row.state==='unassessed'&&!row.pendingReview);
  const next=status==='partial'&&profile.available?'完成新词练习':actionLabels[profile.next.action];
  return <DetailDialog title="单词档案" onClose={onClose}>
    <div className="archive-word">
      {profile.imageUrl&&<img src={profile.imageUrl} alt=""/>}
      <div><strong lang="en">{profile.term}</strong><span>{profile.meaning}</span></div>
      <span className={`word-archive-state state-${status}`}>{lessonLabels[status]}</span>
    </div>
    {!profile.available&&<p>内容待准备或词书已停用</p>}
    <div className="archive-next"><b>下一步</b> {next}
      {!(status==='partial'&&profile.available)&&profile.next.abilities.length>0&&<div>{profile.next.abilities.map(ability=>wordAbilityLabels[ability]).join('、')}</div>}
    </div>
    {lesson&&<details className="ui-fold archive-steps" open={status==='partial'}>
      <summary>新词步骤 <span>{new Date(lesson.round.startedAt).toLocaleDateString('zh-CN')}</span></summary>
      <LessonSteps word={lesson.word}/>
    </details>}
    <dl className="archive-abilities">
      {profile.coverage.usage!=='not-required'&&<div><dt>句子用法</dt><dd>{profile.coverage.usage==='taught'?'已学完':'待学'}</dd></div>}
      <div><dt>四项测评</dt><dd>{profile.formal.passed?'已通过':`已通过 ${assessmentDimensions.length-profile.formal.missing.length} / ${assessmentDimensions.length} 项`}</dd></div>
    </dl>
    <h3 className="archive-skill-title">各项能力</h3>
    <dl className="archive-abilities">
      {visibleAbilities.filter(row=>!unassessed.includes(row)).map(row=>
        <div key={row.ability} data-result={row.state}><dt>{wordAbilityLabels[row.ability]}</dt>
          <dd>{abilityLabels[row.state]}{row.pendingReview&&row.state!=='awaiting-review'&&<span>新回答待核验</span>}</dd>
        </div>)}
      {!!unassessed.length&&<div className="archive-not-checked">
        <dt>未检查</dt><dd>{unassessed.map(row=>wordAbilityLabels[row.ability]).join('、')}</dd>
      </div>}
    </dl>
    {!!judgments.length&&<details className="ui-fold archive-evidence">
      <summary>查看有效依据 <span>{judgments.length} 项</span></summary>
      {judgments.map(row=>{
        const evidence=row.judgment!;
        return <section key={row.ability} data-evidence-id={evidence.id}>
          <b>{wordAbilityLabels[row.ability]}</b> · {evidence.kind==='assessment'?'正式检查':'练习作答'}
          <strong>{evidence.result==='correct'?'独立答对':evidence.result==='hinted'?'用过帮助':'需要巩固'}</strong>
          <time dateTime={evidence.at}>{new Date(evidence.at).toLocaleString('zh-CN')}</time>
          {row.independentDays>0&&<span>独立通过 {row.independentDays} 天</span>}
          {row.nextDueAt&&<span>{new Date(row.nextDueAt).toLocaleDateString('zh-CN')} 复习</span>}
        </section>;
      })}
    </details>}
  </DetailDialog>;
}

export function WordLearningArchive({state}:{state:AppState}){
  const [query,setQuery]=useState(''),[filter,setFilter]=useState('all'),[page,setPage]=useState(0);
  const [packId,setPackId]=useState(''),[stage,setStage]=useState<LessonStatus>();
  const [activeId,setActiveId]=useState<string>();
  const packs=state.packs.filter(pack=>!pack.isSample&&!pack.deletedAt);
  const profiles=state.study?.profiles??[],rounds=state.study?.lessonRounds??[];
  const entries=useMemo(()=>{
    const packIds=new Set(state.packs.filter(pack=>!pack.deletedAt&&!pack.isSample&&(packId?pack.id===packId:pack.enabled)).map(pack=>pack.id));
    const ids=new Set(state.words.filter(word=>!word.deletedAt&&packIds.has(word.packId)).map(word=>word.id));
    return profiles.filter(profile=>ids.has(profile.wordId)).map(profile=>lessonRecord(profile,rounds));
  },[packId,profiles,rounds,state.packs,state.words]);
  const search=query.trim().toLowerCase();
  const selected=entries.filter(({profile,status})=>(!stage||stage===status)&&
    (!search||`${profile.term} ${profile.meaning}`.toLowerCase().includes(search))&&
    (filter==='all'||(filter==='pending'?Object.values(profile.abilities).some(row=>row.pendingReview):profile.status===filter)));
  const active=selected.find(row=>row.profile.wordId===activeId);
  const allUnavailable=selected.length>0&&selected.every(row=>!row.profile.available);
  if(!state.study)return null;
  const pages=Math.max(1,Math.ceil(selected.length/12)),current=Math.min(page,pages-1);
  return <section className="parent-panel word-learning-archive" aria-labelledby="word-archive-title"><h2 id="word-archive-title">单词长期档案</h2>
    <LessonRounds profiles={profiles} rounds={rounds}/>
    <div className="word-archive-filters">
      <label>词表<select value={packId} onChange={event=>{setPackId(event.target.value);setPage(0);}}>
        <option value="">全部已启用词表</option>{packs.map(pack=><option key={pack.id} value={pack.id}>{pack.title}{!pack.enabled?'（已停用）':''}</option>)}
      </select></label>
      <label>查找词语<input value={query} onChange={event=>{setQuery(event.target.value);setPage(0);}} placeholder="英文或中文"/></label>
      <label>查看状态<select value={filter} onChange={event=>{setFilter(event.target.value);setPage(0);}}><option value="all">全部词档案</option><option value="pending">有回答待核验</option>{Object.entries(wordLearningLabels).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></label>
    </div>
    <h3>新词练习 · 共 {entries.length} 个词</h3>
    <LessonBreakdown entries={entries} filter={stage} onFilter={value=>{setStage(value);setPage(0);}}/>
    <div className="archive-totals"><span>筛选结果 <strong>{selected.length}</strong> 个词</span>
      <span>其中四项测评通过 <strong>{selected.filter(row=>row.profile.formal.passed).length}</strong> 个</span></div>
    {allUnavailable&&<p>这些词的内容待准备或所属词表已停用。</p>}
    <PageControls current={current} pages={pages} label="词档案分页" onPage={setPage}/>
    <div className="word-archive-grid">{selected.slice(current*12,current*12+12).map(({profile,status})=>
      <button type="button" key={profile.wordId} className="word-archive-card archive-word" aria-haspopup="dialog" onClick={()=>setActiveId(profile.wordId)}>
        {profile.imageUrl&&<img loading="lazy" src={profile.imageUrl} alt=""/>}
        <span><strong lang="en">{profile.term}</strong><span>{profile.meaning}</span>
          {!allUnavailable&&!profile.available&&<span>待准备或已停用</span>}
          {Object.values(profile.abilities).some(row=>row.pendingReview)&&<span>待核验</span>}
        </span>
        <span className={`word-archive-state state-${status}`}>{lessonLabels[status]}</span>
      </button>)}</div>
    {!selected.length&&<p>没有符合条件的词语。</p>}
    {active&&<ArchiveDetail entry={active} spelling={state.settings.spellingEnabled} onClose={()=>setActiveId(undefined)}/>}
  </section>;
}
