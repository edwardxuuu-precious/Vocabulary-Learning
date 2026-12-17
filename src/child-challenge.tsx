import {LearningPause} from './learning-topbar';
import {PagedList} from './ui-details';
import {childMasteryRule, childMasterySummary} from '../shared/assessment';
import {isChoiceQuestion,isMeaningChoice,isSentenceChoice} from '../shared/assessment-meaning';
import {TextChoices, MeaningSelectionResult, SentenceChoiceResults} from './meaning-choice';
import { ActionButton, ActionBar, ActivityNavigation, BackButton, PageHeading, ResultBanner, SectionTabs, TaskHeading } from './ui-layout';
import {pendingSentenceWords,sentenceLesson,studiedSentence} from '../shared/sentence-study';
import {assessmentCue,activeAssessmentCue,repairableAssessmentItem} from '../shared/assessment-cues';
import {sentenceIllustration} from '../shared/sentence-illustrations';
import {ScreenRestContext} from './screen-time';
import {testModeActive} from './test-mode-context';
import { BufferedPlayer } from './buffered-player';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { AppState, AssessmentItem, AssessmentLiveFeedback, AssessmentSession, GameWord } from '../shared/contracts';
import { maxAssessmentWords, assessmentCurrent, assessmentDimensions, assessmentWords, dueAssessmentProgress, recommendedAssessmentItems } from '../shared/assessment';
import { api, errorMessage } from './api';
import { VoiceMeter } from './oral-practice';
import { prepareChallengeRecording } from './challenge-recording';
import type { PreparedRecording } from './follow-along';
import { ChallengeIcon, ChallengeRoute, challengeStages, meaningChoiceStage, sentenceChoiceStage } from './challenge-ui';
import './child-challenge.css';
import {learningVerification} from '../shared/learning-verification';
import {useAssessmentPoll} from './assessment-poll';
import {assessmentResultLabels,processingAssessment,systemAssessmentProgress} from '../shared/system-assessment';
import {nextRoundPractice} from '../shared/round-achievement';
import {SystemChallengeResult} from './system-challenge-result';
import { AnswerPronunciation } from './answer-pronunciation';
import {challengeInstruction, ChallengeInstructionIntro, instructionExample} from './challenge-instruction';

function HintPicture({src}:{src:string}){
  const [failed,setFailed]=useState(false);
  if(failed)return <button className="quest-hint-button" onClick={()=>setFailed(false)}>重新加载图片</button>;
  return <figure><img src={src} alt="图片提示" onError={()=>setFailed(true)}/></figure>;
}

function heardDetail(row:AssessmentLiveFeedback|undefined){
  if(row?.result==='correct'&&row.reason==='near-pronunciation')return '听到了目标词，其他模型听到的是近音';
  if(!row||row.failed||row.result&&row.result!=='unconfirmed')return;
  const heard=row.heard?.map(word=>'「'+word+'」').join('、');
  if(!row.result)return heard?'初步听到'+heard:undefined;
  if(row.reason==='window-conflict')return heard?'两次辨认分别听到'+heard:'两次辨认的结果不同';
  if(!heard)return '录音里没有辨认出清楚的词';
  return (row.heard!.length>1?'模型分别听到':'模型听到')+heard;
}

export function ChildChallenge({ state, parentMode=false, initialWordIds:requestedWordIds, reload, onExit, onParentReview, onLearnUsage }: { state: AppState; parentMode?:boolean; initialWordIds?: string[]; reload: () => Promise<AppState>; onExit: () => void; onParentReview?:()=>void; onLearnUsage?:(wordIds:string[])=>void }) {
  const scopeKey=`playroom-learning-test-scope:${testModeActive?'test':'child'}`;
  const [initialWordIds]=useState<string[]|undefined>(()=>{
    if(requestedWordIds?.length)return requestedWordIds;
    try{if(typeof location==='undefined')return;const saved=JSON.parse(sessionStorage.getItem(scopeKey)??'null');if(saved&&location.hash===`#challenge/${encodeURIComponent(saved.testId)}`&&Array.isArray(saved.wordIds)&&saved.wordIds.length<=20000&&saved.wordIds.every((id:unknown)=>typeof id==='string'))return saved.wordIds;}catch{}return;
  });
  const forcedRest=useContext(ScreenRestContext);
  const scoped=!!initialWordIds?.length;
  const {verification,available,due,recommended,exampleWords,exampleSentences}=useMemo(()=>{
    const now = new Date(state.learningNow ?? Date.now());
    const exampleWords=assessmentWords(state);
    return {
      verification:learningVerification(state,initialWordIds??[],now),
      available:exampleWords.filter(word=>!scoped||initialWordIds!.includes(word.id)),
      exampleWords,exampleSentences:exampleWords.filter(word=>studiedSentence(state,word)),
      due:dueAssessmentProgress(state,now), recommended:recommendedAssessmentItems(state,now)
    };
  },[state,initialWordIds,scoped]);
  const [customIds, setCustomIds] = useState<string[]>(() => scoped?verification.resume?.wordIds??verification.nextWordIds:[]);
  const [mode, setMode] = useState<AssessmentSession['mode']>(initialWordIds?.length ? 'full' : 'recommended');
  const [pickerPage, setPickerPage] = useState(0), [choosing, setChoosing] = useState(!initialWordIds?.length);
  const selected = mode === 'full' ? customIds.filter(id => available.some(word => word.id === id)) : mode === 'due' ? [...new Set(due.map(row => row.wordId))].slice(0, 5) : [...new Set(recommended.map(row => row.wordId))];
  const count = mode === 'full' ? selected.length * 4 : mode === 'recommended' ? recommended.length : due.filter(row => selected.includes(row.wordId)).length;
  const [session, setSession] = useState<AssessmentSession>();
  const [savedWord, setSavedWord] = useState<GameWord>();
  const [editId, setEditId] = useState<string>(), [paused, setPaused] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [level,setLevel]=useState(0);
  const [picking,setPicking]=useState<string>();
  const [phase, setPhase] = useState<'idle' | 'preparing' | 'recording' | 'ready'>('idle'), [take, setTake] = useState<Blob>(), [takeUrl, setTakeUrl] = useState('');
  const lock = useRef(false), mounted = useRef(true), capture = useRef<PreparedRecording | undefined>(undefined), abort = useRef<AbortController | undefined>(undefined);
  const draftChanged = useRef(false);
  const restActive = useRef(false);
  restActive.current = paused || forcedRest;
  const previousResult=!session&&state.assessments?.findLast(round=>round.oralScoring&&round.submittedAt);
  const current = session && (editId ? session.items.find(item => item.id === editId) : assessmentCurrent(session));
  const meaningChoice=!!current&&isMeaningChoice(current);
  const sentenceChoice=!!current&&isSentenceChoice(current);
  const cue=current?.dimension==='zh-en'?activeAssessmentCue(current,state.words):undefined;
  const needsSentenceStudy=!sentenceChoice&&!!cue?.sentence&&!!current&&pendingSentenceWords(state,[current.word]).length>0;
  const guide=current&&challengeInstruction(current,cue);
  const previous=session&&current?session.items[session.items.indexOf(current)-1]:undefined;
  const resumedSection=!!previous?.response&&!editId&&previous.response.kind!=='unavailable'&&
    challengeInstruction(previous,previous.dimension==='zh-en'?activeAssessmentCue(previous,state.words):undefined)===guide;
  const [entered,setEntered]=useState<{roundId:string; guide?:typeof guide}>();
  const roundId=session?.id;
  const warmOral=!!(session?.oralScoring&&!session.submittedAt&&current&&!isChoiceQuestion(current)&&!paused&&!forcedRest);
  useEffect(()=>{
    if(!roundId||!warmOral)return;
    void api(`/api/assessments/${roundId}/prepare-recognition`,{method:'POST'}).catch(()=>{});
  },[roundId,warmOral,current?.id]);
  const showIntro=guide && (entered&&entered.roundId===roundId ? entered.guide!==guide : !resumedSection);
  const startQuestions=useCallback(()=>{
    if(roundId)setEntered({roundId,guide});
  },[roundId,guide]);
  useEffect(() => { if (!state.settings.voiceEnabled) setSavedWord(undefined); }, [state.settings.voiceEnabled]);
  const repairs=session&&!session.submittedAt?session.items.filter(item=>repairableAssessmentItem(item,state.words)):[];
  const resetTake = () => { abort.current?.abort(); capture.current?.cancel(); setTake(undefined); setPhase('idle'); };
  useEffect(()=>{if(forcedRest){if(phase==='recording')capture.current?.stop();else if(phase==='preparing')resetTake();}},[forcedRest]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; abort.current?.abort(); capture.current?.cancel(); }; }, []);
  useEffect(() => { if (!take) { setTakeUrl(''); return; } const url = URL.createObjectURL(take); setTakeUrl(url); return () => URL.revokeObjectURL(url); }, [take]);
  const request = async (path: string, body?: unknown, raw?: Blob) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      const next = await api<AssessmentSession>(path, raw ? { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: raw } : body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) });
      if (mounted.current) {
        if (raw && current && state.settings.voiceEnabled) setSavedWord(current.word);
        if(initialWordIds?.length)try{sessionStorage.setItem(scopeKey,JSON.stringify({testId:next.id,wordIds:initialWordIds}));}catch{} setSession(next); history.replaceState(null, '', `#challenge/${encodeURIComponent(next.id)}`); setEditId(undefined); resetTake(); }
      // Draft answers already contain the next question. Rebuild the global study view at the boundary.
      if (next.submittedAt || !session || next.id !== session.id) {
        await reload().catch(() => { draftChanged.current = true; });
      } else draftChanged.current = true;
    } catch (error) { if (mounted.current) setError(errorMessage(error)); }
    finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  useEffect(() => {
    const match = location.hash.match(/^#challenge\/([^/]+)$/);
    if (match) void request(`/api/assessments/${encodeURIComponent(decodeURIComponent(match[1]))}`);
  }, []);
  const [live,setLive]=useState<{id:string;rows:AssessmentLiveFeedback[]}>();
  const draftRows=live?.id===session?.id?live?.rows:undefined;
  const preview=(item:AssessmentItem)=>draftRows?.find(row=>row.itemId===item.id&&row.version===item.response?.version);
  const oralStatus=(item:AssessmentItem)=>{
    const row=preview(item);
    if(row?.result)return assessmentResultLabels[row.result];
    if(row?.failed)return '已保存，提交时重试';
    return row?.heard?'正在核对':'正在识别';
  };
  const waiting=session?.oralScoring&&!session.submittedAt&&session.items.some(item=>
    item.response?.kind==='recording'&&!preview(item)?.result&&!preview(item)?.failed);
  useAssessmentPoll<AssessmentLiveFeedback[]>(waiting?`/api/assessments/${roundId}/live-feedback`:undefined,
    rows=>{if(roundId)setLive({id:roundId,rows});},600);
  const lastAnswered=session?.items.filter(item=>item.response).sort((a,b)=>b.response!.answeredAt.localeCompare(a.response!.answeredAt))[0];
  const lastChoice=lastAnswered?.response?.kind==='choice';
  const liveMessage=lastAnswered&&session&&lastAnswered.word.term.toLowerCase()!==current?.word.term.toLowerCase()&&!session.submittedAt&&(lastChoice||session.oralScoring&&lastAnswered.response?.kind==='recording')
    ?lastChoice?`上一题 · ${lastAnswered.word.term} · ${lastAnswered.selectedId===lastAnswered.word.id?'选对了':'选错了'}`
      :`上一题 · ${lastAnswered.word.term} · ${oralStatus(lastAnswered)}`:undefined;
  const saveTake = (blob: Blob) => {
    if (!session || !current || restActive.current) return;
    const query = new URLSearchParams({itemId: current.id, version: String(current.response?.version ?? 0)});
    if (cue) query.set('cueVersion', String(cue.version));
    return request(`/api/assessments/${session.id}/recordings?${query}`, undefined, blob);
  };
  const record = async () => {
    if (!current || isChoiceQuestion(current) || phase === 'preparing' || phase === 'recording' || busy || paused || forcedRest) return;
    resetTake(); setError(''); setPhase('preparing');
    const controller = new AbortController(); abort.current = controller;
    let operation:'cue'|'microphone'='cue';
    try {
      if(current?.dimension==='zh-en'){const prepared=await api<AssessmentSession>(`/api/assessments/${session!.id}/responses`,{method:'POST',body:JSON.stringify({itemId:current.id,expectedVersion:current.response?.version??0,action:'prepare-cue',cueVersion:cue!.version}),signal:controller.signal});if(controller.signal.aborted)return;setSession(prepared);}
      operation='microphone';
      setLevel(0);
      const recording = await prepareChallengeRecording(controller.signal,{onLevel:value=>{
        if(mounted.current&&!controller.signal.aborted)setLevel(Math.round(value*20)/20);
      }});
      if (controller.signal.aborted) { recording.cancel(); return; }
      capture.current = recording; setPhase('recording');
      const blob = await recording.record();
      if (!mounted.current || controller.signal.aborted) return;
      if (!blob) { setPhase('idle'); setError('没有录到声音，再试一次或跳过吧。'); }
      else {
        setTake(blob); setPhase('ready');
        if (session?.oralScoring) await saveTake(blob);
      }
    } catch(error) { if (mounted.current && !controller.signal.aborted) { setPhase('idle'); setError(operation==='cue'?errorMessage(error):'请家长检查麦克风'); } }
  };
  const exit = () => {
    if (lock.current) return;
    resetTake(); history.replaceState(null, '', location.pathname + location.search); onExit();
    if (draftChanged.current) void reload().catch(()=>{});
  };
  const systemResult=session?.oralScoring?systemAssessmentProgress([...(state.assessments??[]).filter(row=>row.id!==session.id),session],session):undefined;
  const practice=useMemo(()=>session?.submittedAt&&systemResult&&!systemResult.processing
    &&state.assessments?.some(saved=>saved.id===session.id&&saved.submittedAt&&saved.items.every((item,index)=>item.result===session.items[index]?.result))
    ?nextRoundPractice({...state,assessments:[...(state.assessments??[]).filter(row=>row.id!==session.id),session]},systemResult.root,new Date(state.learningNow??Date.now())):undefined,
    [state,session,systemResult?.processing,systemResult?.root]);
  const processingRound=session?.submittedAt?(systemResult?.latest??session):undefined;
  useAssessmentPoll<AssessmentSession>(processingRound&&processingAssessment(processingRound)?`/api/assessments/${processingRound.id}`:undefined,next=>{
    setSession(next);
    if(!processingAssessment(next))void reload().catch(()=>{});
  });
  const respond = (action: string, extra = {}) => current && request(`/api/assessments/${session!.id}/responses`, { itemId: current.id, expectedVersion: current.response?.version ?? 0, action,...(current.dimension==='zh-en'?{cueVersion:cue!.version}:{}), ...extra });
  const choose=async(selectedId:string)=>{
    if(!current||busy||paused||forcedRest||lock.current)return;
    setPicking(selectedId);
    try{await respond('choose',{selectedId});}
    finally{if(mounted.current)setPicking(undefined);}
  };
  const resumes = (state.assessments ?? []).filter(session => session.workflow === 'recorded').toSorted((a, b) => Number(Boolean(a.submittedAt)) - Number(Boolean(b.submittedAt)) || b.startedAt.localeCompare(a.startedAt));
  const resume = scoped?verification.resume:mode !== 'full' ? resumes.find(row => !row.submittedAt) : undefined;
  const frozenRound = scoped && resume;
  const resumeDone = resume?.items.filter(item => item.response).length ?? 0;
  const historyRows = resumes.filter(row => row.id !== resume?.id&&(!scoped||row.wordIds.every(id=>initialWordIds!.includes(id))));
  const previewWords = selected.slice(0, 3).flatMap(id => { const word = available.find(word => word.id === id); return word ? [word] : []; });
  const resumeWords = resume?.wordIds.slice(0, 3).flatMap(id => { const word = resume.items.find(item => item.word.id === id)?.word; return word ? [word] : []; }) ?? [];
  const plannedDimensions = assessmentDimensions.filter(dimension => mode === 'full' ? selected.length > 0 : mode === 'recommended' ? recommended.some(item => item.dimension === dimension) : due.some(item => selected.includes(item.wordId) && item.dimension === dimension));
  const start = () => {if(pendingUsageCount&&!(resume&&scoped))return;return resume&&scoped?void request(`/api/assessments/${resume.id}`):void request('/api/assessments', { ...(mode === 'recommended' ? {} : {wordIds: selected}), mode, workflow: 'recorded',meaningMode:'choice',cueVersion:2 });};
  const chooseWords = () => { setMode('full'); setChoosing(true); setPickerPage(0); };
  const done = session?.items.filter(item => item.response).length ?? 0, recording = phase === 'recording';
  const stage = current && (sentenceChoice?sentenceChoiceStage:meaningChoice?meaningChoiceStage:challengeStages[current.dimension]), recordingBusy = recording || phase === 'preparing';
  const recordLabel=cue?.sentence?'录下空格里的词':current?.dimension==='en-zh'?'录下中文意思':'录下英文单词';
  const hintPicture=cue&&current?(cue.sentence?sentenceIllustration(current.word,cue)?.src:current.word.imageUrl):undefined;
  const showPictureHint=async()=>{
    if(!current||current.pictureHint||!hintPicture||current.dimension!=='zh-en'||lock.current||paused||recordingBusy||take)return;
    lock.current=true;setBusy(true);setError('');const controller=new AbortController();abort.current=controller;
    try{const picture=new Image();picture.src=hintPicture;await picture.decode();if(controller.signal.aborted)return;const next=await api<AssessmentSession>(`/api/assessments/${session!.id}/responses`,{method:'POST',body:JSON.stringify({itemId:current.id,expectedVersion:current.response?.version??0,action:'picture-hint',cueVersion:cue!.version}),signal:controller.signal});if(mounted.current&&!controller.signal.aborted){setSession(next);}}
    catch(error){if(mounted.current&&!controller.signal.aborted)setError('图片提示还没打开，可以重试。'+errorMessage(error));}
    finally{lock.current=false;if(mounted.current)setBusy(false);}
  };
  const counts = <span className="quest-counts"><strong>{session?.wordIds.length ?? selected.length}<small>个单词</small></strong><i /><strong>{session?.items.length ?? count}<small>项挑战</small></strong></span>;
  const studyIds=session&&!session.submittedAt?session.items.filter(item=>item.dimension==='zh-en'&&!isSentenceChoice(item)&&!item.response?.recording).map(item=>item.word.id):!session?mode==='full'?selected:mode==='due'?due.filter(item=>item.dimension==='zh-en'&&selected.includes(item.wordId)).map(item=>item.wordId):recommended.filter(item=>item.dimension==='zh-en').map(item=>item.wordId):[];
  const studyWords=[...new Set(studyIds)].flatMap(id=>{const word=state.words.find(word=>word.id===id);return word&&sentenceLesson(word)?[word]:[];});
  const pendingUsageCount=pendingSentenceWords(state,studyWords).length;
  const learnUsage=()=>{resetTake();onLearnUsage?onLearnUsage(studyWords.map(word=>word.id)):exit();};
  const usageNotice=<section className="quest-learning-needed" aria-label="测试前的学习状态"><h2>还有 {pendingUsageCount} 个短句没学</h2><p>先学完这些短句，就能开始测试。</p><button className={`quest-button ${resume?'quest-secondary':'quest-primary'}`} disabled={busy||recordingBusy} onClick={learnUsage}>去学短句<ChallengeIcon name="arrow"/></button></section>;
  const selectionAction=<button className={`quest-button ${resume?'quest-secondary':'quest-primary'}`} disabled={busy || !count || !!pendingUsageCount} onClick={start}>{busy?'准备中…':scoped?'开始测试':'开始挑战'}<ChallengeIcon name="arrow"/></button>;
  const canContinueTest=scoped&&verification.nextWordIds.length>0;

  const submittedOral=session?.items.filter(item=>item.dimension!=='look'&&item.response?.kind==='recording')??[];
  const pendingReview=submittedOral.some(item=>!item.reviews?.length);
  const submittedStatus=!submittedOral.length?'回答记录已保存':!pendingReview?'历史核验已完成':'原有回答已保存';
  const navigation=parentMode&&!session?null:<ActivityNavigation
    label="挑战导航"
    back={<BackButton onClick={exit} disabled={busy}>返回上一页</BackButton>}
    progress={session&&!session.submittedAt?{label:stage?.name??'独立测试',name:'挑战进度',completed:done,total:session.items.length,unit:'项'}:undefined}
    actions={(current||savedWord)&&<ActionButton tone="secondary" aria-label="休息一下" disabled={busy} onClick={()=>{if(recordingBusy)resetTake();setPaused(true);}}><ChallengeIcon name="pause"/>休息</ActionButton>}
  />;
  if(!savedWord&&needsSentenceStudy&&!session?.submittedAt)return <main className="child-challenge"><div className="quest-shell">{navigation}{usageNotice}<button className="quest-button quest-secondary" disabled={busy} onClick={()=>respond('unavailable')}>先放下这题，继续测试<ChallengeIcon name="arrow"/></button></div></main>;
  return <main className={`child-challenge ${!session ? 'quest-lobby' : current ? 'quest-in-progress' : ''}`}>
    <div className="quest-shell">
      {navigation}
      {liveMessage&&!savedWord&&!showIntro&&current&&<p className="quest-live-answer" role="status">{liveMessage}</p>}
      {savedWord && state.settings.voiceEnabled ? <AnswerPronunciation actionLabel={current?undefined:'检查回答 →'} word={savedWord} paused={paused || forcedRest} onDone={() => setSavedWord(undefined)}/> : <>
      {!session&&<PageHeading art="test" title={scoped?'本轮独立测试':'独立测试'} description={scoped?`本轮 ${verification.total} 词 · 已通过 ${verification.passed} 词${verification.pending?` · 待判定 ${verification.pending} 词`:''}`:undefined}/>}
      {!session&&<p className="child-mastery-rule">{!frozenRound&&count>0?childMasterySummary:childMasteryRule}</p>}
      {previousResult&&<ActionButton type="button" tone="secondary" className="quest-previous-result" disabled={busy} onClick={()=>void request('/api/assessments/'+encodeURIComponent(previousResult.id))}>查看上次测试结果</ActionButton>}
      {!session&&!frozenRound&&pendingUsageCount>0&&usageNotice}
      {repairs.length>0&&current&&!editId&&<aside className="quest-repaired-cue" aria-label="补好的题目"><span>刚才跳过的题，语境已补好。</span><button disabled={busy||paused||recordingBusy||!!take} onClick={()=>{resetTake();setEditId(repairs[0].id);}}>重测这道题<ChallengeIcon name="arrow"/></button></aside>}
      {error&&(!current||isChoiceQuestion(current)||showIntro||session?.submittedAt||cue?.kind==='needs-context')&&<div className="quest-error" role="alert"><span>!</span><p>{error}</p></div>}
      {!session && <>
        {resume && <section className="quest-resume-card" aria-label="未完成的测试">
          <div className="quest-resume-copy"><h2>{scoped ? '继续本轮测试' : '继续上次挑战'}</h2><p>本次测试 {resume.wordIds.length} 词 · {resume.items.length} 项</p><small>已答 {resumeDone}/{resume.items.length} 项{resumeDone === resume.items.length ? ' · 还没提交' : ''}</small><progress value={resumeDone} max={resume.items.length || 1} aria-label="已答测试题数"/><button className="quest-button quest-primary" disabled={busy} onClick={() => void request(`/api/assessments/${resume.id}`)}>{busy ? '准备中…' : resumeDone === resume.items.length ? '检查回答' : '继续测试'}<ChallengeIcon name="arrow"/></button></div>
          <span className="quest-plan-pictures" aria-hidden="true">{resumeWords.map(word => <span key={word.id}><img src={word.imageUrl} alt="" /></span>)}</span>
        </section>}
        {!scoped&&<div className="quest-setup-bar"><SectionTabs label="挑战范围"><button disabled={busy} aria-pressed={mode === 'recommended'} onClick={() => setMode('recommended')}><ChallengeIcon name="refresh" />推荐短测</button><button disabled={busy} aria-pressed={mode === 'full'} onClick={() => setMode('full')}><ChallengeIcon name="flag" />自己选词</button></SectionTabs>{mode === 'full' && <span>一次可选 {maxAssessmentWords} 个已学过的词</span>}</div>}
        {mode !== 'full' && <section className={`quest-plan-card ${!resume && count ? 'is-primary' : ''}`} aria-label="准备新挑战">
          <div className="quest-plan-copy"><h2>{count ? '试试这些老朋友' : '现在没有推荐挑战'}</h2>{count ? <p className="quest-plan-count"><strong>{selected.length}</strong> 个词 · <strong>{count}</strong> 项挑战</p> : <p>{available.length ? '也可以自己选词，试试还记得吗。' : '先学几个词，再回来试一试。'}</p>}<button className={`quest-button ${resume ? 'quest-secondary' : 'quest-primary'}`} disabled={busy||!!pendingUsageCount&&!!count} onClick={count ? start : available.length ? chooseWords : exit}><ChallengeIcon name={count ? 'play' : available.length ? 'picture' : 'back'} />{busy ? '准备中…' : count ? '开始挑战' : available.length ? '自己选词挑战' : '先去学习'}</button></div>
          <div className="quest-plan-pictures" aria-hidden="true">{previewWords.length ? previewWords.map(word => <span key={word.id}><img src={word.imageUrl} alt="" /></span>) : <span className="quest-plan-symbol"><ChallengeIcon name="flag" /></span>}</div>
        </section>}
        {mode === 'full' && !frozenRound && <section className={`quest-word-selection${scoped?' quest-scope-summary':''}`} aria-label={scoped?'本轮学习验证进度':'选择挑战单词'}>
          {scoped&&<div className="quest-scope-heading"><div><h2>本次测试 {selected.length} 词 · {count} 项</h2><p>先说英文，再点选中文意思和图片。</p></div><ActionButton tone="secondary" className="quest-change-words" disabled={busy} aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{choosing ? '收起选词' : '改选单词'}<ChallengeIcon name="down"/></ActionButton></div>}
          {!choosing && <div className="quest-selected-preview" aria-label="本轮已选单词">{selected.map(id => {const word = available.find(word => word.id === id)!; return <span key={id}><img src={word.imageUrl} alt="" /><strong>{word.term}</strong></span>;})}</div>}
          {choosing && <><div className="quest-word-grid">{available.slice(pickerPage * 12, pickerPage * 12 + 12).map(word => <button key={word.id} aria-label={`测试${word.term}`} aria-pressed={selected.includes(word.id)} disabled={busy || !selected.includes(word.id) && selected.length >= maxAssessmentWords} onClick={() => setCustomIds(selected.includes(word.id) ? selected.filter(id => id !== word.id) : [...selected, word.id])}><span className="quest-word-picture"><img src={word.imageUrl} alt="" loading="lazy" decoding="async" /></span><strong>{word.term}</strong><small>{assessmentCue(word,available).kind==='needs-context'?`${word.meaning} · 需补语境`:word.meaning}</small><span className="quest-word-check">{selected.includes(word.id) ? <ChallengeIcon name="check" /> : '+'}</span></button>)}</div>{available.length > 12 && <nav className="quest-word-pages" aria-label="挑战单词翻页"><button disabled={busy || !pickerPage} onClick={() => setPickerPage(pickerPage - 1)}>← 上一页</button><span>{pickerPage + 1}/{Math.ceil(available.length / 12)}</span><button disabled={busy || (pickerPage + 1) * 12 >= available.length} onClick={() => setPickerPage(pickerPage + 1)}>下一页 →</button></nav>}</>}
          {!available.length && <div className="quest-no-words"><ChallengeIcon name="book" /><strong>先认识几个单词吧</strong><p>接触过的词会出现在这里。</p><button className="quest-button quest-secondary" onClick={exit}><ChallengeIcon name="back" />先去学习</button></div>}
          {available.length>0&&<ActionBar className="quest-selection-actions" context={<span role="status">{!selected.length?'点图片选词':scoped?'答到一半也可以稍后继续':`已选 ${selected.length}/${maxAssessmentWords} 词 · ${count} 项`}</span>} primary={selectionAction}/>}
        </section>}
        {!frozenRound && count > 0 && <details className="quest-stage-details"><summary>本次 {plannedDimensions.length} 个关卡<ChallengeIcon name="down" /></summary><ChallengeRoute dimensions={plannedDimensions} /><p><ChallengeIcon name="pause" />可以随时休息，已保存的回答会保留。</p></details>}
        {historyRows.length > 0 && <details className="quest-history-details"><summary>挑战记录<span>{historyRows.length}</span><ChallengeIcon name="down" /></summary><PagedList items={historyRows} size={4} label="挑战记录分页">{rows=><div className="quest-history-list">{rows.map(row => <button key={row.id} disabled={busy} onClick={() => void request(`/api/assessments/${row.id}`)}><span className={`quest-history-icon ${row.submittedAt ? 'is-finished' : ''}`}><ChallengeIcon name={row.submittedAt ? 'check' : 'play'} /></span><span><strong>{new Date(row.startedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</strong>
          <small>{row.submittedAt?'查看结果':'继续挑战'} · {row.items.filter(item=>item.response).length}/{row.items.length} 项</small></span><ChallengeIcon name="arrow" /></button>)}</div>}</PagedList></details>}
      </>}
      {guide && showIntro && stage && !session?.submittedAt && <ChallengeInstructionIntro
        key={`${roundId}:${guide.title}`} guide={guide} stage={stage}
        example={instructionExample(guide, cue?.sentence?exampleSentences:exampleWords, session!.items.map(item=>item.word.term))}
        enabled={state.settings.voiceEnabled} paused={paused||forcedRest} onStart={startQuestions}/>}
      {session && current && stage && !showIntro && !session.submittedAt &&
        <section className={`quest-question quest-${stage.color}`} data-answer={meaningChoice?'meaning':sentenceChoice?'select-word':cue?.sentence?'cloze':current.dimension} aria-label="当前挑战题" key={current.id}>
          <TaskHeading art="test" title={cue?.kind==='needs-context'?'这题先放一放':sentenceChoice?'选一个词填进空格':meaningChoice?'选出它的中文意思':cue?.sentence?'只说空格里要填的词':current.dimension==='look'?'看英文，选图片':stage.title} instruction={!cue?.sentence?cue?.instruction:undefined}>
            {editId&&<small className="ui-task-state">{repairableAssessmentItem(current,state.words)?'这题已补好':'重新录一遍'}</small>}
          </TaskHeading>
          <div className="quest-question-body"><div className="ui-challenge-cue">{cue?.kind!=='needs-context'&&<div className={`quest-word ${current.dimension === 'zh-en' ? 'quest-word-chinese' : ''} ${(cue?.text??current.word.term).length > 25 ? 'quest-word-long' : ''}`}><strong lang={current.dimension === 'zh-en' ? 'zh-CN' : 'en'}>{cue?.text??current.word.term}</strong>{cue?.sentence&&<p className="quest-sentence" lang="en">{cue.sentence.split('___')[0]}<span className="quest-sentence-blank" aria-label="空白">___</span>{cue.sentence.split('___')[1]}</p>}</div>}{cue&&cue.kind!=='needs-context'&&hintPicture&&<div className="quest-picture-hint">{current.pictureHint?<HintPicture src={hintPicture}/>:!recordingBusy&&!take&&<button className="quest-hint-button" disabled={busy||paused} onClick={()=>void showPictureHint()}><ChallengeIcon name="picture"/>看图提示</button>}</div>}</div>
            <div className="ui-challenge-response">{cue?.kind==='needs-context'?<div className="quest-cue-unavailable"><p>题目没说清，不算答错。</p><button className="quest-button quest-primary" disabled={busy||paused} onClick={()=>respond('unavailable')}>先放下，继续<ChallengeIcon name="arrow"/></button></div>:meaningChoice||sentenceChoice?<TextChoices item={current} disabled={busy||paused||forcedRest}
              picking={picking} onChoose={id=>void choose(id)} onUnavailable={()=>respond('unavailable')}/>:current.dimension === 'look' ? current.choices.length >= 2 ? <div className="quest-picture-choices">{current.choices.map((choice, index) => <button key={choice.id} aria-label={`选择图片${index + 1}`} disabled={busy||paused||forcedRest} className={picking===choice.id?'is-picking':''} onClick={()=>void choose(choice.id)}><img src={choice.imageUrl} alt={`图片选项${index + 1}`} onError={() => { setPaused(true); setError('图片暂时打不开，已暂停。可以稍后再试。'); }} /><span>{String.fromCharCode(65 + index)}</span></button>)}</div> : <div className="quest-unavailable"><ChallengeIcon name="picture" /><p>这题还缺合适的图片，先做下一题。</p><button className="quest-button quest-secondary" disabled={busy} onClick={() => respond('unavailable')}>继续<ChallengeIcon name="arrow" /></button></div> : <div className={`quest-recorder ${recording ? 'is-recording' : ''} ${take ? 'has-take' : ''}`}>
              {error&&<p role="alert" className="voice-issue">{error}</p>}
              {take ? <><span className="quest-take-ready" role="status">{busy?'正在保存…':error?'录音还在':'已录好'}</span>{!busy&&<div className="quest-take-preview"><BufferedPlayer src={takeUrl} label="听听刚才的录音" disabled={paused}/><button className="quest-retake" disabled={paused} onClick={() => void record()}><ChallengeIcon name="refresh" />重录</button></div>}</> : <>
                <button className={`quest-mic-button ${recording?'is-recording':''} ${phase==='preparing'?'is-preparing':''}`}
                  disabled={busy||paused||forcedRest||phase==='preparing'}
                  onClick={()=>recording?capture.current?.stop():void record()}>
                  <ChallengeIcon name={recording?'stop':'mic'}/>
                  <span>{recording?'说好了':phase==='preparing'?'准备中…':error?'再试一次':recordLabel}</span>
                </button>
                {recording&&<div className="recording-live" role="status"><VoiceMeter level={level}/>正在听你说</div>}
              </>}
            </div>}</div>
          </div>
          {!recordingBusy&&cue?.kind!=='needs-context'&&(!isChoiceQuestion(current)||current.choices.length>=2)&&<ActionBar className="quest-question-actions" label="本题操作" primary={take && !busy && <button className="quest-button quest-primary" disabled={paused||forcedRest} onClick={() => void saveTake(take)}>{error?'重试保存':'保存并继续'}<ChallengeIcon name="arrow" /></button>}>
            <button className="quest-skip" disabled={busy || paused || recordingBusy} onClick={() => { if (editId) { resetTake(); setEditId(undefined); } else respond('skip'); }}>{editId ? '取消重录' : '跳过这题'}</button>
          </ActionBar>}
        </section>
      }
      {session && !current && !session.submittedAt && <section className="quest-review-card"><TaskHeading art="test" title={session.items.every(isMeaningChoice)?'中文意思题已答完':'检查本轮回答'} instruction={session.items.some(item=>!isChoiceQuestion(item))?'点开录音，可以重录。':undefined}/><div className="quest-review-body">{session.items.some(isMeaningChoice)&&<details className="quest-system-details ui-fold"><summary>查看已选的中文意思</summary>
        <dl className="ui-key-values">{session.items.filter(isMeaningChoice).map(item=><div key={item.id}><dt lang="en">{item.word.term}</dt><dd>{item.choices.find(choice=>choice.id===item.selectedId)?.meaning??(item.response?.kind==='unavailable'?'选项不足':'已跳过')}</dd></div>)}</dl>
        </details>}<SentenceChoiceResults items={session.items} submitted={false}/>
        <div className="quest-answer-groups">{assessmentDimensions.map(dimension=>{
          const items=session.items.filter(item=>item.dimension===dimension&&!isChoiceQuestion(item));
          if(!items.length)return null;
          const stage=challengeStages[dimension];
          const saved=items.filter(item=>item.response?.kind==='recording').length;
          const repaired=items.some(item=>repairableAssessmentItem(item,state.words));
          return <details name="oral-review" className={`quest-answer-group review-fold quest-${stage.color}`} key={dimension}>
            <summary><span><ChallengeIcon name={stage.icon}/>{stage.name}</span>
              <span className={saved===items.length?'is-full':'is-partial'}>{repaired?'可重测':`已录 ${saved} / ${items.length}`}</span>
              <ChallengeIcon name="down"/>
            </summary>
            {items.map(item=>{
              const repair=repairableAssessmentItem(item,state.words);
              const recording=item.response?.kind==='recording';
              const status=repair?'语境已补好，可重测':recording?(session.oralScoring?oralStatus(item):'已录好')
                :item.response?.kind==='unavailable'?'题目待补充':'已跳过';
              const detail=recording&&session.oralScoring&&heardDetail(preview(item));
              return <div key={item.id}>
                <span className="quest-draft-answer"><span><b lang="en">{item.word.term}</b> · {status}</span>
                  {detail&&<span className="quest-draft-heard">{detail}</span>}
                </span>
                <button aria-label={`重录第${session.items.indexOf(item)+1}题`} disabled={busy}
                  onClick={()=>{resetTake();setEditId(item.id);}}><ChallengeIcon name="refresh"/>{repair?'开始这题':'重录'}</button>
              </div>;
            })}
          </details>;
        })}</div></div><ActionBar className="quest-submit-row" context={counts} primary={<button className="quest-button quest-primary" disabled={busy} onClick={() => void request(`/api/assessments/${session.id}/submit`, {})}><ChallengeIcon name="flag" />{busy ? '提交中…' : '提交测试'}<ChallengeIcon name="arrow" /></button>}/></section>}
      {session?.submittedAt&&systemResult&&<SystemChallengeResult key={systemResult.latest.id} progress={systemResult} practice={practice} busy={busy} onExit={exit}
        onRetry={()=>void request(`/api/assessments/${systemResult.latest.id}/retry`,{})}
        onAnswer={scope=>void request(`/api/assessments/${systemResult.latest.id}/retry-questions`,scope?{scope}:{})}/>}
      {session?.submittedAt && !session.oralScoring && <section className="quest-result quest-manual-result">
        <ResultBanner title="本轮测试已提交" character="bumblebee"
          status={<>{session.wordIds.length} 个词 · {session.items.length} 题<br/>{submittedStatus}</>}
          primary={canContinueTest?<ActionButton forward disabled={busy} onClick={()=>void request('/api/assessments',{wordIds:verification.nextWordIds,mode:'full',workflow:'recorded',meaningMode:'choice',cueVersion:2})}>继续测剩余 {verification.nextWordIds.length} 词</ActionButton>
            :<ActionButton forward onClick={exit}>完成</ActionButton>}>
          {canContinueTest&&<ActionButton tone="secondary" onClick={exit}>返回上一页</ActionButton>}
        </ResultBanner>
        <div className="result-breakdown"><MeaningSelectionResult items={session.items}/></div>
      </section>}
      </>}
    </div>
    {paused&&<LearningPause challenge unsaved={!!take} onContinue={()=>setPaused(false)} onRest={exit}
      restLabel={take?'返回并放弃这段录音':'先返回'}/>}
  </main>;
}
