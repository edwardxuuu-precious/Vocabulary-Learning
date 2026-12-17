import {Mascot} from './mascot';
import { ActionButton, BackButton, DirectionIcon, PageHeading, ProgressTrack } from './ui-layout';
import './study-hub.css';
import {useState} from 'react';
import type {AppState,AssessmentSession,LearningSession,Word} from '../shared/contracts';
import {currentActivity} from '../shared/game-plan';
import {sessionTaskProgress} from './learning-session';
import {learningChoiceSummary} from '../shared/daily-learning-choice';
import {completedTestWordIds,learningVerification} from '../shared/learning-verification';
import {learningJourney} from '../shared/learning-journey';
import type {StudyIntent} from './study-controller';
import {NewLearningSetup} from './today-new-words';
import {useAssessmentPoll} from './assessment-poll';
import {processingAssessment,systemAssessmentProgress} from '../shared/system-assessment';

export function StudyHub({state,busy,entry='learn',onStudyStart,onHome,onSelect,onBooks,onGames,onSwitch,onChoose,onTest,onCompleted,onSystemAssessment}:{state:AppState;busy:boolean;entry?:'learn'|'review';onStudyStart:(intent:StudyIntent)=>void;onHome:()=>void;onSelect:()=>void;onBooks?:()=>void;onGames?:()=>void;onSwitch?:()=>void;onChoose?:(mode:'goal'|'words')=>void;onTest:()=>void;onParentReview?:()=>void;onCompleted?:()=>void;onSystemAssessment?:(id:string)=>void}){
  const [fresh,setFresh]=useState(false),view=state.study!,review=entry==='review',agenda=view.plans[entry].agenda;
  const [newSetup,setNewSetup]=useState(false);
  const newLearning=review?undefined:view.newLearning;
  const readyPackCount=newLearning?.packs.filter(pack=>pack.wordIds.length).length??0;
  const tests=state.assessments??[];
  const systemRoot=tests.findLast(test=>test.oralScoring&&!test.oralScoring.originalId&&test.submittedAt);
  const baseRound=systemRoot&&systemAssessmentProgress(tests,systemRoot);
  const [updated,setUpdated]=useState<AssessmentSession>();
  const polled=baseRound?.processing&&updated?.id===baseRound.latest.id&&(updated.job?.runs??0)>=(baseRound.latest.job?.runs??0)?updated:undefined;
  const systemRound=polled?systemAssessmentProgress([...tests.filter(test=>test.id!==polled.id),polled],polled):baseRound;
  useAssessmentPoll<AssessmentSession>(!review&&systemRound&&processingAssessment(systemRound.latest)?`/api/assessments/${systemRound.latest.id}`:undefined,setUpdated);
  const systemCovers=(ids:string[])=>ids.length>0&&ids.every(id=>{
    const tested=new Set(systemRoot?.items.filter(item=>item.word.id===id).map(item=>item.dimension));
    return tested.size===4;
  });
  const savedPurpose=(session:LearningSession)=>session.studyPlan?.purpose==='learn'||session.studyPlan?.purpose==='review'?session.studyPlan.purpose:session.entrySource?.entry??'learn';
  const currentGroup=!review&&agenda.learningGroup&&agenda.learningGroup.mastered<agenda.learningGroup.wordIds.length?agenda.learningGroup:undefined;
  const group=currentGroup&&!systemCovers(currentGroup.wordIds)?currentGroup:undefined;
  const active=state.activeSession&&!state.activeSession.completedAt&&!state.activeSession.suspendedAt?state.activeSession:undefined;
  const resume=active&&savedPurpose(active)===entry?active:undefined;
  const continuing=!!resume&&(!fresh||!!group);
  const challenge=review&&!resume?tests.findLast(test=>test.workflow==='recorded'&&!test.submittedAt):undefined;
  const goals=agenda.goals.filter(goal=>!fresh||!!group||goal.kind==='introduce'),first=goals[0];
  const mode=first?.kind==='check'?'check':first?.kind==='teach-usage'?'usage':review?'review':'learn';
  const ids=continuing?resume.wordIds:[...new Set(goals.filter(goal=>goal.kind===first?.kind).map(goal=>goal.wordId))];
  const words=ids.slice(0,5).flatMap(id=>{const word=state.words.find(word=>word.id===id);return word?[word]:[];});
  const blocked=continuing&&view.continuity.find(row=>row.sessionId===resume.id)?.action==='prepare-content';
  const progress=continuing?sessionTaskProgress(resume):null;
  const title=continuing?(resume.entrySource?.entry==='review'?'继续上次复习':'继续上次学习'):mode==='usage'?'学会怎么用':mode==='check'?'看看还记得吗':review?'练一练，再记牢':`认识 ${ids.length} 个新词`;
  const choice=learningChoiceSummary(state,new Date(state.learningNow??Date.now()));
  const scopeChanged=agenda.deferred.some(row=>row.reason==='scope-changed'),quotaDone=agenda.deferred.some(row=>row.reason==='new-limit');
  const scope=state.learningTaskPolicy===1?undefined:state.dailyLearningChoice?.wordIds??state.lessonPlan?.focusWordIds;
  const scopeProfiles=view.profiles.filter(profile=>(!scope||scope.includes(profile.wordId))&&state.packs.some(pack=>pack.id===profile.packId&&!pack.isSample&&!pack.deletedAt));
  const needsPreparation=!review&&scopeProfiles.some(profile=>!profile.encountered&&!profile.available);
  const waiting=review&&agenda.waitingReviewWordIds.length>0;
  const emptyTitle=waiting?'回答等待电脑判定':scopeChanged?'学习词语已更新':!review&&quotaDone?'今日新词目标已完成':needsPreparation?'新词素材待准备':review?'今天没有待办复习':scopeProfiles.length&&scopeProfiles.every(profile=>profile.encountered)?'所选新词已经认识':'暂无可学习的新词';
  const openResultFor=(ids:string[])=>{
    const round=tests.findLast(test=>test.oralScoring&&test.submittedAt&&test.wordIds.some(id=>ids.includes(id)));
    return round&&onSystemAssessment?()=>onSystemAssessment(round.id):undefined;
  };
  const waitingAction=waiting?openResultFor(agenda.waitingReviewWordIds):undefined;
  const emptyAction=waitingAction??(scopeChanged&&onChoose?()=>onChoose('words'):!review&&quotaDone&&onChoose?()=>onChoose('goal'):onHome);
  const emptyActionLabel=waitingAction?'查看测试结果':scopeChanged&&onChoose?'重新选择词语':!review&&quotaDone&&onChoose?'调整今日词量':needsPreparation?'回首页找家长':'回首页';
  const lastCompleted=state.lastCompletedSession;
  const completed=!review&&lastCompleted?.entrySource?.entry==='learn'&&!lastCompleted.packGame&&agenda.learningGroup?.sessionId!==lastCompleted.id?lastCompleted:undefined;
  const testIds=completedTestWordIds(state,completed),verification=learningVerification(state,testIds);
  const journey=learningJourney(state,completed),needsUsage=journey.stage==='usage';
  const showingCompletedUsage=needsUsage&&!!onCompleted&&!continuing;
  const canTest=!!verification.resume||verification.nextWordIds.length>0;
  const showRound=!!completed&&testIds.length>0&&(needsUsage||!systemCovers(testIds));
  const roundResult=verification.pending?openResultFor(testIds):undefined;
  const groupResult=group?.pending?openResultFor(group.wordIds):undefined;
  const hasRoundAction=showRound&&!!onCompleted&&(needsUsage||canTest||!!roundResult);
  const groupButton=hasRoundAction||readyPackCount?'hub-outline-button':'hub-start';

  const startResume=(session:LearningSession)=>onStudyStart({purpose:session.studyPlan?.purpose??session.entrySource?.entry??entry,action:'resume',sessionId:session.id,activityId:currentActivity(session)?.id});
  const start=()=>continuing?startResume(resume):onStudyStart({purpose:entry,action:!review&&fresh?'new':'recommended'});
  const familiar=(word:Word)=>view.profiles.find(profile=>profile.wordId===word.id)?.encountered;
  const allFamiliar=words.every(familiar);
  const showGroup=!!group&&(!continuing||!!blocked);
  const groupAction=first?.kind==='teach-usage'?'继续学短句':group?.resumeAssessmentId?'继续测试':first?.kind==='consolidate'?'练一练薄弱词':first?.kind==='check'?'开始测试':undefined;
  const groupHelp=group?.blockedReason==='materials'?'请家长检查这组词的图片和发音。':group?.blockedReason==='pictures'?'选图测试需要另一张不同的词图，请家长准备。':group?.blockedReason==='context'?'这道题还缺例句，可以先做其他题。':undefined;
  const groupStart=()=>onStudyStart(group?.resumeAssessmentId&&first?.kind!=='teach-usage'
    ?{purpose:'learn',action:'resume-assessment',assessmentId:group.resumeAssessmentId}
    :{purpose:'learn',action:'recommended'});
  const roundCard=completed&&showRound&&onCompleted&&<section className={`hub-round-test ${hasRoundAction&&!newLearning?'hub-feature':'hub-quiet-row'}`} aria-label={needsUsage?'继续本轮学习':'本轮测试'} data-completed-session-id={completed.id}>
    <div><span className="hub-round-test-label">{needsUsage?'本轮短句':'本轮测试'}</span><h2>{needsUsage?'接着学短句':verification.resume?'继续本轮测试':`本轮 ${testIds.length} 个词已学完`}</h2>
      {needsUsage?<p>还有 {journey.pendingSentenceWordIds.length} 句待学</p>:verification.resume?<p>已答 {verification.resume.items.filter(item=>item.response).length} / {verification.resume.items.length} 项</p>:verification.pending?<p>等待电脑判定 {verification.pending} 个词</p>:verification.passed===verification.total?<p>测试已通过</p>:null}
    </div>
    {needsUsage||canTest?<button className={newLearning?'hub-outline-button':'hub-start'} disabled={busy} onClick={onCompleted}>{needsUsage?'继续学短句':verification.resume?'继续测试':'开始测试'}<span aria-hidden="true">→</span></button>:roundResult?<button className={newLearning?'hub-outline-button':'hub-start'} disabled={busy} onClick={roundResult}>查看测试结果<span aria-hidden="true">→</span></button>:null}
  </section>;
  const showCurrent=(!showGroup&&!showingCompletedUsage&&(!newLearning||continuing||goals.length>0&&first?.kind!=='introduce'))
    ||!!newLearning&&continuing;
  const options=[
    !currentGroup&&{label:'自己选词',action:onSelect,path:'M3 5h7v6H3zm11 0h7v6h-7zM3 15h7v6H3zm11 2 2 2 5-5'},
    onBooks&&{label:'按词书复习',action:onBooks,path:'M12 6v14m0-14Q7 3 3 5v14q5-2 9 1 4-3 9-1V5q-4-2-9 1Z'},
    onGames&&{label:'玩单词游戏',action:onGames,path:'M7 6h10q4 0 5 11-1 5-6-1H8q-5 6-6 1Q3 6 7 6Zm-1 5h4m-2-2v4m7-1h.2m2.6-2h.2'},
    !currentGroup&&{label:hasRoundAction||systemRound?'测试其他词':'独立测试',action:onTest,path:'M5 21V4m0 2c5-6 10 4 15-1v10c-5 5-10-5-15 0'},
    review&&onSwitch&&{label:'去学习新词',action:onSwitch,path:'M12 3c0 5-4 9-9 9 5 0 9 4 9 9 0-5 4-9 9-9-5 0-9-4-9-9Z'}
  ];
  if(newSetup&&newLearning)return <NewLearningSetup key={newLearning.planId} plan={newLearning} study={view} words={state.words} busy={busy}
    replacesCurrent={!!active} onBack={()=>setNewSetup(false)} backLabel="回学习页" onStart={(packId,wordIds)=>onStudyStart({purpose:'learn',action:'new',packId,wordIds})}/>;
  return <main className={`learning-hub hub-home hub-single-task page-enter${review?'':' hub-new-learning'}`}>
    <nav className="hub-nav" aria-label="页面导航"><BackButton onClick={onHome}>回首页</BackButton></nav>
    <PageHeading title={review?'复习老朋友':'学习新词'} description={!review&&!newLearning&&<>今日新词目标 <strong>{choice.goal} 个</strong>{choice.choice?' · 仅今天':''}</>} actions={!review&&!newLearning&&onChoose&&<ActionButton tone="secondary" disabled={busy} onClick={()=>onChoose('goal')}>调整词量</ActionButton>}/>
    {newLearning&&<section className="hub-round-test hub-feature hub-today-new" aria-label="今天学新词">
      <Mascot character="optimus"/>
      <div><h2>今天学新词</h2><p>{readyPackCount?`有 ${readyPackCount} 份词表可以学`:newLearning.emptyReason}</p></div>
      {readyPackCount>0&&<button type="button" className="hub-start" disabled={busy} onClick={()=>setNewSetup(true)}>开始新一组<DirectionIcon/></button>}
    </section>}
    {!newLearning&&hasRoundAction&&roundCard}
    {showGroup&&group&&<section className={`hub-round-test ${hasRoundAction?'hub-quiet-row':'hub-feature'}`} aria-label="本组学习进度" data-completed-session-id={group.sessionId}>
      <div><span className="hub-round-test-label">本组学习</span><h2>已学会 {group.mastered} / {group.wordIds.length} 词</h2>
        {group.pending>0&&<p>等待电脑判定 {group.pending} 词</p>}
        {!groupAction&&groupHelp&&<p>{groupHelp}</p>}
      </div>
      {groupAction?<button className={groupButton} disabled={busy} onClick={groupStart}>{groupAction}<span aria-hidden="true">→</span></button>
        :groupResult?<button className={groupButton} disabled={busy} onClick={groupResult}>查看测试结果<span aria-hidden="true">→</span></button>
        :<button className="hub-outline-button" disabled={busy} onClick={onHome}>回首页<span aria-hidden="true">→</span></button>}
    </section>}
    {showCurrent&&<section className={`hub-current ${hasRoundAction||newLearning?'hub-quiet-row':'hub-feature'}`} aria-label={continuing?'继续上次':'今天的学习安排'} data-session-id={continuing?resume.id:undefined}>
      <div className="hub-current-top">{continuing&&<span className="hub-status is-saved">✓ 进度已保存</span>}{!newLearning&&agenda.waitingReviewWordIds.length>0&&<span className="hub-review-state">待判定 {agenda.waitingReviewWordIds.length} 词</span>}</div>
      <div className="hub-current-main"><div className="hub-current-copy"><h2>{goals.length||continuing?title:emptyTitle}</h2>
        {blocked&&<><p role="status">词义或素材已更新。</p><button className="hub-text-button" onClick={onHome}>回首页找家长</button></>}
        {!review&&!continuing&&first?.kind==='introduce'&&agenda.reviewWordCount>0&&<p>一起复习 {agenda.reviewWordCount} 个旧词</p>}
        {progress&&<div className="hub-current-progress"><div className="hub-progress-label"><span>本次 {new Set(resume!.wordIds).size} 词 · 总进度</span><strong>{progress.completed}<span> / {progress.total} 步</span></strong></div><ProgressTrack name="整份任务进度" completed={progress.completed} total={progress.total}/></div>}
      </div>{!newLearning&&!hasRoundAction&&words.length>0&&<div className="hub-word-preview" aria-label={allFamiliar?`已学过的 ${words.length} 个词`:"这次学习的词图"}>{words.map(word=><span key={word.id}><img src={word.imageUrl} alt={word.meaning}/>{!allFamiliar&&<small className={familiar(word)?'is-familiar':'is-new'}>{familiar(word)?'已学过':'未学习'}</small>}</span>)}</div>}</div>
      {!blocked&&<div className="hub-current-action">{continuing||goals.length?<button className={groupButton} disabled={busy} onClick={start}>{busy?'准备中…':continuing?(resume.entrySource?.entry==='review'?'继续复习':'继续学习'):mode==='usage'?'学短句':mode==='check'?'开始测试':review?'开始复习':'开始学习'}<span aria-hidden="true">→</span></button>:<button className={groupButton} disabled={busy} onClick={emptyAction}>{emptyActionLabel}<span aria-hidden="true">→</span></button>}</div>}
    </section>}
    {(!!newLearning||!hasRoundAction)&&roundCard}
    {!review&&systemRound&&onSystemAssessment&&<section className="hub-round-test hub-quiet-row" aria-label="本轮测试结果">
      <div><h2>本轮 {systemRound.root.wordIds.length} 个词的测试</h2>
        <p>{systemRound.processing?systemRound.recognitionStatus
          :systemRound.failed?'语音识别暂未完成'
          :`${systemRound.passed} / ${systemRound.root.wordIds.length} 个词通过${systemRound.retry.length?` · ${systemRound.retry.length} 题可补答`:''}`}</p>
        {systemRound.retryResults&&<p>本次补答 · {systemRound.retryResults}</p>}
      </div>
      <button className="hub-outline-button" disabled={busy} onClick={()=>onSystemAssessment(systemRound.latest.id)}>
        {systemRound.latest.submittedAt?'查看测试结果':'继续补答'}<span aria-hidden="true">→</span>
      </button>
    </section>}

    {!newLearning&&!review&&!group&&resume&&<section className="hub-new-choice"><div><h3>{fresh?'当前任务':'开始新的学习'}</h3></div><button disabled={busy} onClick={()=>setFresh(value=>!value)}>{fresh?'回到当前任务':'查看新词'} →</button></section>}
    {challenge&&<section className="hub-new-choice"><div><h3>未完成的检查</h3><p>已回答 {challenge.items.filter(item=>item.response).length} / {challenge.items.length} 项</p></div><button disabled={busy} onClick={()=>onStudyStart({purpose:'review',action:'resume-assessment',assessmentId:challenge.id})}>继续检查 →</button></section>}

    {options.some(Boolean)&&<section className="hub-options" aria-label="其他入口"><h2>其他方式</h2><div className="hub-option-grid">{options.map(option=>option&&<button key={option.label} className="hub-option" disabled={busy} onClick={option.action}>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={option.path}/></svg>
      {option.label}<DirectionIcon compact/></button>)}</div></section>}
  </main>;
}
