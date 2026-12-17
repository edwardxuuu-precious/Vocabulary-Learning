import {DetailDialog,PagedList} from './ui-details';
import {studyPracticedWordIds} from '../shared/study-execution';
import {WordLearningArchive} from './word-learning-archive';
import {IllustrationReviewPanel} from './illustration-review';
import {startStudy,studyStartPlanId,saveStudy,studyScreen,savedUsageWords,saveUsageWords,savedUsageDestination,saveUsageDestination,usageScopeCurrent,type StudyIntent} from './study-controller';
import {learningJourney} from '../shared/learning-journey';
import {SentenceCourse} from './sentence-course';
import {ScreenRest,ScreenRestContext,useScreenTime} from './screen-time';
import {completedTestWordIds} from '../shared/learning-verification';
import {LearningChoice} from './learning-choice';
import {ReviewHelpDialog,ReviewRetry} from './review-support';
import {currentReviewRetry} from '../shared/review-support';
import {LearningSaveDialog,learningSaves} from './learning-save';
import { LearningHelp } from './learning-help';
import { needsAutomaticRuleGuide } from '../shared/learning-guidance';
import { BusinessObservationPanel } from './business-observations';
import { useLearningObservation, reportLearningIssue } from './learning-observation';
import { configureFeedback, playFeedbackCue, unlockBrowserAudio } from './buffered-audio';
import { AudioCheck } from './audio-check';
import { testModeActive } from './test-mode-context';
import { TestModeBanner, TestModeEntry, TestParentSpace } from './test-mode-ui';
import { modeFetch } from './test-mode-context';
import { packReplayRequest } from '../shared/pack-practice';
import { learningReturn } from '../shared/learning-entry';
import { MemoryRecall } from './memory-loop';
import { continueLearningTask } from './learning-continuation';
import { pendingLearningCheckpoint, recallFirstActivity } from '../shared/learning-policy';
import { GameMaterialLibrary } from './game-material-library';
import { LearningTopbar, LearningPause, LearningSymbol, learningBackLabel } from './learning-topbar';
import { submitLearningAction } from './learning-action';
import { Mascot } from './mascot';
import { CompanionLibrary } from './companion-library';
import { CompanionAccessProvider } from './companion-access';
import { ParentDisclosure, ParentNavigation, ParentRecordSections, ParentSymbol, ParentWorkspace } from './parent-space-ui';
import { companionFor } from '../shared/companions';
import { PracticePronunciationContext } from './answer-pronunciation';
import { RecallPractice } from './recall-practice';
import { PracticeRecordingHistory } from './practice-recording-history';
import { WordIntroduction } from './word-introduction-view';
import { LearningGame } from './learning-games';
import { GoalGame } from './goal-games';
import { isGoalCheckpoint } from '../shared/learning-goals';
import { currentActivity } from '../shared/game-plan';
import { gameAudioWords } from '../shared/game-rules';
import { EntryHome } from './entry-home';
import {NewLearningSetup} from './today-new-words';
import {systemAssessmentProgress} from '../shared/system-assessment';
import { LearningHub, WordPicker } from './learning-hub';
import { SoundChoice } from './sound-choice';
import {LearningTaskFrame,TaskPicture,TaskWord,TaskActionBar,TaskIcon} from './learning-task-frame';
import { WordBookPractice } from './word-book-practice';
import { WordBookGames } from './word-book-games';
import { LessonPlanner } from './lesson-planner';
import { lessonSegment } from '../shared/lesson-plan';
import { ChildGrowth, LearningReward } from './child-growth';
import { learningBackground } from '../shared/learning-backgrounds';
import { assessmentDay } from '../shared/assessment';
import { ParentGate, ParentPinSettings } from './parent-gate';
import { partOfSpeechLabels, partsOfSpeech, wordGamePlan } from '../shared/vocabulary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { ActivityAction, AppState, ChatAction, ChatReply, IllustrationJob, ImportRow, LearningAttempt, LearningSession, LearningStartRequest, LearningStep, RecognitionResponse, ServiceStatus, Skill, Word } from '../shared/contracts';
import { api, errorMessage, patch, post } from './api';
import { prefetchCachedSpeech, useRecorder, useVoice } from './voice';
import { useLiveRecorder } from './live-recorder';
import { useConversation } from './conversation';
import { useListeningFeedback } from './listening-feedback';
import { confirmedInterestIntent, microphoneAction } from './speech-controller';
import { MicrophoneHelp } from './microphone-help';
import { LearningOverview } from './learning-overview';
import { AssessmentCenter, AssessmentPracticeView, AssessmentReport } from './assessments';
import { assessmentLabels, practiceDimension } from '../shared/assessment';
import type { AssessmentGrant } from '../shared/contracts';
import { PackWorkbench, usePackAudio } from './pack-workbench';
import { usePackImages } from './pack-image-status';
import { PackImageReview } from './pack-image-review-panel';
import { learningAnswerOptions, packPreparation, parentPreparationNeeded } from './pack-workflow';
import { availableLearningWords } from '../shared/learning-history';
import { newWordSteps } from '../shared/learning';
import { learningHintKey, restoreLearningPosition, sessionStepIsLast, sessionTaskProgress } from './learning-session';
import { CHAT_ENABLED, SPEECH_INPUT_ENABLED } from '../shared/features';
import './style.css';
import './parent.css';
import './responsive.css';
import './learning.css';
import './child-learning.css';
import './parent-preparation.css';
import './game-layout.css';
import './parent-space.css';
import './learning-flow.css';
import './page-system.css';
import './ui-system.css';
import './parent-workspace.css';
import './playroom-home.css';
import './playroom-layout.css';
import './ui-components.css';
import './ui-result.css';
import './challenge-result.css';
import './ui-records.css';
import './ui-practice.css';
import './ui-games.css';
import './ui-interiors.css';
import './ui-child-actions.css';
import './ui-surfaces.css';
import { ActionButton, ActionBar, BackButton, PageHeading, TaskHeading } from './ui-layout';

type IconName = 'play' | 'sound' | 'mic' | 'arrow' | 'pause' | 'close' | 'check' | 'settings' | 'refresh' | 'download' | 'upload' | 'spark' | 'home';
function Icon({ name, size = 22 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    play: <path d="m9 5 11 7-11 7Z" fill="currentColor" stroke="none" />,
    sound: <><path d="m11 4-6 5H2v6h3l6 5Z" /><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14" /></>,
    mic: <><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3M8 22h8" /></>,
    arrow: <path d="M4 12h15m-6-6 6 6-6 6" />,
    pause: <><path d="M8 5v14M16 5v14" strokeWidth="4" /></>,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    check: <path d="m5 12 4 4L20 5" />,
    settings: <><path d="m9 3-1 3-3 1-2 4 2 2v3l4 3 3-1 3 1 4-3v-3l2-2-2-4-3-1-1-3Z" /><circle cx="12" cy="11" r="3" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5 8a8 8 0 0 1 14-2l1 6M4 12l1 6a8 8 0 0 0 14-2" /></>,
    download: <><path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" /></>,
    upload: <><path d="M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5" /></>,
    spark: <><path d="m12 2 2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z" /></>,
    home: <><path d="m3 11 9-8 9 8M6 9v12h12V9M10 21v-7h4v7" /></>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const statusLabels: Record<Word['assetStatus'], string> = { draft: '待准备', generating: '正在画', review: '待家长确认', approved: '可学习', error: '生成未完成' };
const hasWordImage = (url: string) => Boolean(url && !/(?:^|\/)assets\/placeholder\.svg(?:[?#]|$)/i.test(url));
const inputProviderName = (status?: ServiceStatus) => status?.provider === 'azure' ? 'Azure' : status?.provider === 'soniox' ? 'Soniox' : 'ElevenLabs Scribe';
const inputProviderSetup = (status?: ServiceStatus) => status?.provider === 'azure'
  ? '已显式选择 Azure，请在本机 .env 配置 AZURE_SPEECH_KEY 和 AZURE_SPEECH_REGION 后重启。'
  : status?.provider === 'soniox'
    ? '本机当前选择 Soniox，请在 .env 配置对应的输入服务密钥；切换到 ElevenLabs 后，输入和朗读共用 ELEVENLABS_API_KEY。'
    : 'Scribe 负责把声音转成文字，与 TTS 朗读共用本机 .env 中的 ELEVENLABS_API_KEY。输入不需要 Voice ID。密钥只留在本机服务端，不在浏览器填写。';
const shuffle = <T,>(items: T[]) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) { const j = Math.floor(Math.random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
};
const normalize = (text: string) => text.toLowerCase().replace(/[^a-z]/g, '');
type Screen = 'new-group' | 'study-usage' | 'learning-choice' | 'review' | 'book-games' | 'books' | 'lesson-plan' | 'hub' | 'select' | 'home' | 'waiting' | 'interest' | 'play' | 'reward' | 'parent' | 'companions' | 'assessment' | 'growth';
type Step = LearningStep;

function VoiceWave({ active, level = 0, listening = false }: { active: boolean; level?: number; listening?: boolean }) {
  return <span className={`voice-wave ${active ? 'active' : ''} ${listening ? 'listening' : ''}`} aria-hidden="true">{[0.45, 0.75, 1, 0.6, 0.9, 0.55, 0.8].map((height, index) => <i key={index} style={{ '--bar-height': height, '--bar-index': index, '--input-level': listening ? Math.max(.16, level * 9) : 1 } as React.CSSProperties} />)}</span>;
}

function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [screen, setScreen] = useState<Screen>(() => studyScreen(location.hash));
  const [picker,setPicker]=useState<{entry:'learn'|'review';returnTo:'hub'|'review'|'books'|'reward';packId?:string}>({entry:'learn',returnTo:'hub'});
  const [learningChoiceMode,setLearningChoiceMode]=useState<'goal'|'words'>('goal');
  const [fatal, setFatal] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [gate, setGate] = useState(false);
  const [parentGrant, setParentGrant] = useState<AssessmentGrant>();
  const [gateDestination, setGateDestination] = useState<'parent' | 'assessment' | 'assessment-review' | 'lesson-plan'>('parent');
  const [parentStartTab,setParentStartTab]=useState<'packs'|'tests'>('packs');
  const [assessmentReturn, setAssessmentReturn] = useState<'parent-result' | 'home' | 'parent' | 'reward' | 'growth' | 'hub' | 'review'>('hub');
  const screenTime=useScreenTime(state?.screenTime,screen!=='parent'&&screen!=='lesson-plan'&&!(screen==='assessment'&&(assessmentReturn==='parent'||assessmentReturn==='parent-result'))&&!gate);
  const growthReturn = useRef<Screen>('home');
  const [rewardSession, setRewardSession] = useState<LearningSession | null>(null);
  const [usageWordIds,setUsageWordIds]=useState<string[]>(savedUsageWords);
  const [usageDestination,setUsageDestination]=useState(savedUsageDestination);
  const startLock = useRef(false);
  const startRetry = useRef<{key: string; id: string;planId?:string} | undefined>(undefined);
  const [assessmentWordIds, setAssessmentWordIds] = useState<string[]>();
  const [pause, setPause] = useState(false);
  const [exitIntent,setExitIntent]=useState<'pause'|'rest'|'leave'>();
  const runningAction=useRef<Promise<void>|undefined>(undefined);
  const checkpointRequest=useRef<string|undefined>(undefined);
  const [checkpointFailure,setCheckpointFailure]=useState<{key:string;message:string}>();
  const [helpOpen,setHelpOpen]=useState(false);
  const [reviewHelpOpen,setReviewHelpOpen]=useState(false);
  const [legacyStep, setStep] = useState<Step>('learn');
  const [hinted, setHinted] = useState(false);
  const [feedback, setFeedback] = useState<'correct' | 'try' | null>(null);
  const [practiceOnly, setPracticeOnly] = useState(false);
  const [basicHeardIds,setBasicHeardIds]=useState<string[]>([]),[basicAudioUnavailable,setBasicAudioUnavailable]=useState(false);
  const [selected, setSelected] = useState('');
  const [spoken, setSpoken] = useState('');
  const [spelling, setSpelling] = useState<number[]>([]);
  const [proposedInterests, setProposedInterests] = useState<string[] | null>(null);
  const [interestTranscript, setInterestTranscript] = useState('');
  const [interestReturn, setInterestReturn] = useState<'home' | 'play' | 'parent'>('play');
  const [chatPhase, setChatPhase] = useState<'ask' | 'confirm' | 'ready'>('ask');
  const [adultHelp, setAdultHelp] = useState(false);
  const [adultText, setAdultText] = useState('');
  const [interestSource, setInterestSource] = useState<'speech' | 'adult'>('speech');
  const [chatMessage, setChatMessage] = useState('');
  const [dialogueReply, setDialogueReply] = useState<ChatReply | null>(null);
  const [dialogueMode, setDialogueMode] = useState<'live' | 'demo'>('demo');
  const [micPurpose, setMicPurpose] = useState<'command' | 'interest' | 'answer' | 'confirm'>('command');
  const cancelRecording = useRef<() => void>(() => {});
  const voice = useVoice(state?.settings.voiceEnabled ?? true, cancelRecording);
  useEffect(()=>configureFeedback(Boolean(state?.settings.voiceEnabled && state.settings.feedbackSoundsEnabled!==false)),[state?.settings.voiceEnabled,state?.settings.feedbackSoundsEnabled]);
  const legacyRecorder = useRecorder(voice.stop);
  const liveRecorder = useLiveRecorder(voice.stop);
  const recorder = state?.integrations.stt?.provider === 'azure' ? legacyRecorder : liveRecorder;
  const liveTranscript = 'transcript' in recorder ? recorder.transcript : '';
  const sttConfigured = SPEECH_INPUT_ENABLED && ((state?.integrations.stt ?? state?.integrations.speech)?.configured ?? false);
  const dialogueConfigured = CHAT_ENABLED && (state?.integrations.dialogue?.configured ?? false);
  const listeningFeedback = useListeningFeedback(Boolean(CHAT_ENABLED && SPEECH_INPUT_ENABLED && screen === 'interest' && chatPhase === 'ask' && state?.settings.voiceEnabled && sttConfigured && (state.integrations.tts ?? state.integrations.speech)?.configured));
  const conversation = useConversation();
  const dialogueGeneration = useRef(0);
  const dialogueActive = useRef(false);
  const narrationGeneration = useRef(0);
  cancelRecording.current = () => { recorder.cancel(); conversation.cancelPreparation(); };
  const initialLoad = useRef(true);
  const currentScreen=useRef(screen);
  currentScreen.current=screen;
  const load = useCallback(async (exercise = false) => {
    const showSettings=currentScreen.current==='parent'||currentScreen.current==='lesson-plan';
    const next=await api<AppState>(exercise && currentScreen.current==='play' ? '/api/state?view=play' : showSettings?'/api/state':'/api/state?view=learning');
    setState(next);setFatal('');
    if(next.integrations.codex.status==='checking'){
      void api<AppState['integrations']>('/api/integrations/status').then(integrations=>{
        setState(current=>current?.integrations.codex.status==='checking'?{...current,integrations}:current);
      }).catch(()=>{});
    }
    if (initialLoad.current) { initialLoad.current = false; setScreen(studyScreen(location.hash)==='play'&&!next.activeSession?'hub':studyScreen(location.hash));if(studyScreen(location.hash)==='play')restorePosition(next); }
    return next;
  }, []);
  useEffect(() => { void load(true).catch(error => setFatal(errorMessage(error))); }, [load]);
  useEffect(() => {
    if(state?.view==='play' && screen!=='play')void load().catch(error=>setFatal(errorMessage(error)));
  },[state?.view,screen,load]);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) void load(true).catch(() => {}); };
    window.addEventListener('learning-plan-changed', refresh);window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', refresh);
    return () => { window.removeEventListener('learning-plan-changed', refresh);window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
  }, [load]);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 7000); return () => clearTimeout(timer); }, [notice]);
  useEffect(() => { if (voice.message && !(screen === 'play' && state?.activeSession && currentActivity(state.activeSession)?.step === 'learn')) setNotice(voice.message); }, [voice.message]);
  useEffect(() => { if (screen === 'interest' && /麦克风/.test(recorder.message)) setAdultHelp(true); }, [screen, recorder.message]);
  useEffect(() => { if (recorder.message && !recorder.recording && !recorder.processing) conversation.cancelPreparation(); }, [recorder.message, recorder.recording, recorder.processing, conversation.cancelPreparation]);
  const readyWords = useMemo(() => state ? availableLearningWords(state) : [], [state?.words,state?.packs]);
  const session = state?.activeSession?.suspendedAt ? null : state?.activeSession;
  const needsPreparation = state ? parentPreparationNeeded(state.packs, state.words) : true;
  const serverPosition = state ? restoreLearningPosition(state) : null;
  const currentId = serverPosition?.wordId ?? session?.wordIds.find(id => !session.completedWordIds.includes(id));
  const word = state?.words.find(item => item.id === currentId);
  const activity = session ? currentActivity(session) : undefined;
  const retryActivity=currentReviewRetry(session);
  const learningCheckpoint = session ? pendingLearningCheckpoint(session) : undefined;
  useEffect(()=>{
    if(screen!=='play'||!state?.settings.voiceEnabled||pause||gate||!session?.activities)return;
    const abort=new AbortController(),index=session.activities.findIndex(a=>a.id===activity?.id);
    const words=[...new Map(session.activities.slice(Math.max(0,index)).map(a=>[a.wordId,a.word])).values()].slice(0,3);
    for(const w of words){
      void prefetchCachedSpeech(w.term,'en-US',abort.signal);
      // Standalone games play the English cue, not the introduction narration.
      if(!session.packGame)void prefetchCachedSpeech(`意思是，${w.meaning.replace(/[。！？!?]+$/u,'')}。`,'zh-CN',abort.signal);
    }
    return()=>abort.abort();
  },[screen,session?.id,activity?.id,pause,gate,state?.settings.voiceEnabled]);
  const ruleBlocked=screenTime.blocked||helpOpen||reviewHelpOpen||!!(screen==='play'&&session&&activity&&needsAutomaticRuleGuide(session,activity));
  const memoryRecall = !!(session && activity && recallFirstActivity(session,activity));
  const gameActionLock = useRef(false);
  const [oralBusy,setOralBusy]=useState(false);
  useLearningObservation({sessionId:screen==='play'?session?.id:undefined,activityId:learningCheckpoint?undefined:activity?.id??retryActivity?.id,paused:pause||gate||ruleBlocked,waiting:busy&&!voice.speaking&&!oralBusy});
  const step: Step = session?.tasks ? serverPosition?.step ?? 'learn' : legacyStep;
  const currentTask = session?.tasks?.find(task => task.wordId === currentId);
  const taskProgress = session ? sessionTaskProgress(session) : null;
  const currentSteps = currentTask?.steps ?? (word && state ? newWordSteps(word, state.settings.spellingEnabled) : []);
  const lastStepForWord = session && word ? sessionStepIsLast(session, word.id, step, currentSteps) : false;
  const markHinted = () => {
    setHinted(true);
    if (session && word) try { localStorage.setItem(learningHintKey(session.id, word.id, step, word.learningVersion ?? 0), '1'); } catch { /* Server attempts still retain hint evidence after submission. */ }
  };
  const wordIndex = session ? session.activities ? Math.max(0, session.wordIds.indexOf(currentId ?? '')) : session.completedWordIds.length : 0;
  const companion = companionFor(session?.id ?? 'welcome', session?.activities ? Math.max(0, session.activities.findIndex(item => item.id === activity?.id)) : taskProgress?.completed ?? wordIndex * 5 + ['learn', 'listen', 'sound', 'recall', 'spell'].indexOf(step));
  const options = useMemo(() => {
    if(!word||!state)return [];
    if(session?.learningPolicy&&activity?.kind==='standard'&&['listen','sound'].includes(activity.step)&&activity.choices.length<2)return [word];
    if(activity?.kind==='standard'&&activity.choices.length>=2)return activity.choices.map(snapshot=>readyWords.find(item=>item.id===snapshot.id)!).filter(Boolean);
    return shuffle(learningAnswerOptions(word, shuffle(readyWords), state.packs));
  }, [session?.id,session?.learningPolicy?.kind,word?.id, word?.learningVersion, step, activity?.id, activity?.choices.map(item=>item.id).join('|'), readyWords.map(item => `${item.id}:${item.term}:${item.imageUrl}`).join('|')]);
  const letters = useMemo(() => word ? shuffle([...word.term.toLowerCase()].map((letter, index) => ({ letter, id: index }))) : [], [word?.id, word?.learningVersion]);
  useEffect(() => { recorder.cancel(); setDialogueReply(null); dialogueGeneration.current += 1; dialogueActive.current = false; void conversation.cancel(); }, [screen, step, word?.id, pause]);

  const interruptDialogue = () => { narrationGeneration.current += 1; dialogueGeneration.current += 1; dialogueActive.current = false; listeningFeedback.end(); voice.stop(); void conversation.cancel(); };
  const go = (next: Screen) => { if(next!=='assessment')history.replaceState(null,'',next==='hub'?'#learn':next==='review'?'#review':next==='study-usage'?'#study-usage':next==='play'?'#play':'#'+next); recorder.cancel(); interruptDialogue(); setDialogueReply(null); if (next === 'home' && parentGrant) { void api('/api/parent-gate/assessment/revoke', { method: 'POST', headers: { Authorization: `Bearer ${parentGrant.token}` } }).catch(() => {}); setParentGrant(undefined); } setScreen(next === 'interest' && !CHAT_ENABLED ? 'home' : next); setPause(false);setReviewHelpOpen(false); };
  useEffect(()=>{if(screenTime.blocked){recorder.cancel();interruptDialogue();}},[screenTime.blocked]);
  const returnFromPlay = () => setExitIntent('leave');
  const packReplay=screen==='reward'&&state&&rewardSession?.practicePackId?packReplayRequest(state,rewardSession):undefined;
  const openParent = () => { recorder.cancel(); interruptDialogue(); setGateDestination('parent'); setParentStartTab('packs'); setGate(true); };
  const openAssessment = (from: 'parent-result' | 'home' | 'parent' | 'reward' | 'growth' | 'hub' | 'review', completedSession?: LearningSession | null) => { recorder.cancel(); interruptDialogue(); setAssessmentReturn(from); setAssessmentWordIds(state&&(completedSession||from==='reward')?completedTestWordIds(state,completedSession??rewardSession):undefined); go('assessment'); };
  const openSystemAssessment=(id:string,from:'parent-result'|'home'|'hub'|'review'|'reward'='hub')=>{
    history.replaceState(null,'',`#challenge/${encodeURIComponent(id)}`);
    openAssessment(from);
  };
  const openUsage=(ids:string[],returnTo:'hub'|'review'|'reward',completedSession?:LearningSession|null,current=state)=>{
    if(!current)return;
    saveUsageWords(ids,current.study?.mode??'child');setUsageWordIds(ids);
    setUsageDestination(saveUsageDestination(current,ids,returnTo,completedSession?.id));
    if(completedSession)setRewardSession(completedSession);
    go('study-usage');
  };
  const openCompletedLearning=()=>{
    if(!state?.lastCompletedSession)return;
    const completed=state.lastCompletedSession,journey=learningJourney(state,completed);
    if(journey.stage==='usage')openUsage(journey.wordIds,'reward',completed);
    else openAssessment(screen==='home'?'home':'hub',completed);
  };
  const finishUsage=()=>{
    const completed=[rewardSession,state?.lastCompletedSession].find(session=>session?.id===usageDestination.sessionId);
    if(usageDestination.returnTo==='reward'&&completed){setRewardSession(completed);go('reward');}
    else go(usageDestination.returnTo==='review'?'review':'hub');
  };
  useEffect(() => { if (screen === 'play' && state?.activeSession?.suspendedAt) go('home'); }, [screen, state?.activeSession?.suspendedAt]);
  const openParentReview=()=>{recorder.cancel();interruptDialogue();setGateDestination('assessment-review');setGate(true);};
  const openInterest = (destination: 'home' | 'play' | 'parent') => {
    if (!CHAT_ENABLED) return;
    setInterestReturn(destination);
    setChatPhase('ask'); setProposedInterests(null); setInterestTranscript(''); setChatMessage(''); setAdultHelp(false); setAdultText('');
    setDialogueReply(null); setDialogueMode('demo');
    go('interest');
  };
  const restartConversation = () => void run(async () => {
    recorder.cancel(); interruptDialogue(); await conversation.reset();
    setDialogueReply(null); setProposedInterests(null); setInterestTranscript(''); setChatMessage(''); setChatPhase('ask');
  });
  const run = (action: () => Promise<void>) => {const job=(async()=>{setBusy(true);try{await action();}catch(error){setNotice(errorMessage(error));}finally{setBusy(false);}})();runningAction.current=job;void job.finally(()=>{if(runningAction.current===job)runningAction.current=undefined;});return job;};
  const setGameStep = (next: Step) => { recorder.cancel(); interruptDialogue(); setDialogueReply(null); setStep(next); setHinted(false); setFeedback(null); setPracticeOnly(false); setSelected(''); setSpoken(''); setSpelling([]); };
  const restorePosition = (snapshot: AppState) => {
    const active = snapshot.activeSession;
    if (!active) return;
    let saved: unknown;
    try { saved = JSON.parse(localStorage.getItem(`word-play-${active.id}`) || 'null'); } catch { /* A browser hint can never replace the server plan. */ }
    let position = restoreLearningPosition(snapshot, saved);
    if (active.tasks && position) {
      let localHint = false;
      const learningVersion = snapshot.words.find(item => item.id === position!.wordId)?.learningVersion ?? 0;
      try { localHint = localStorage.getItem(learningHintKey(active.id, position.wordId, position.step, learningVersion)) === '1'; } catch {}
      position = restoreLearningPosition(snapshot, { wordId: position.wordId, step: position.step, hinted: localHint, learningVersion });
    }
    if (!position) return;
    setGameStep(position.step); setHinted(position.hinted); setFeedback(position.feedback); setPracticeOnly(position.practiceOnly);
    if (position.feedback === 'correct' && (position.step === 'listen' || position.step === 'sound')) setSelected(position.practiceOnly ? '' : position.wordId);
    else if(position.selectedId)setSelected(position.selectedId);
    if(position.spelling)setSpelling(position.spelling);
    if (position.step === 'recall' && position.practiceOnly) setSpoken('一起练习过啦');
    if (position.step === 'spell' && position.feedback === 'correct' && !position.practiceOnly) setSpelling([...snapshot.words.find(item => item.id === position!.wordId)!.term].map((_, index) => index));
  };
  useEffect(() => { if (screen === 'play' && state?.activeSession?.tasks) restorePosition(state); }, [screen, session?.id, currentId, word?.learningVersion, serverPosition?.step]);
  useEffect(()=>{setBasicHeardIds([]);setBasicAudioUnavailable(false);},[session?.id,word?.id,step,activity?.id]);
  useEffect(()=>{if(screen==='play')window.scrollTo({top:0,left:0,behavior:'instant'});},[screen,session?.id,activity?.id,word?.id,step]);
  const continueCheckpoint=async(active:LearningSession,checkpointId:string)=>!!active.learningPolicy&&active.learningPolicy.version<3&&!active.practicePackId
    ? post('/api/session/upgrade-experience',{sessionId:active.id,checkpointId,expectedVersion:active.learningPolicy!.version,targetVersion:3})
    : patch('/api/session',{sessionId:active.id,checkpointId,planVersion:active.learningPolicy?.version??1});
  const checkpointKey=session&&learningCheckpoint?`${session.id}:${learningCheckpoint}`:undefined;
  const continueCurrentTask=async()=>{
    if(!state||!checkpointKey||checkpointRequest.current||busy||pause||gate||screenTime.blocked||exitIntent)return;
    checkpointRequest.current=checkpointKey;setCheckpointFailure(undefined);
    const generation=narrationGeneration.current;
    try{await run(async()=>{
      try{
        const next=await continueLearningTask(state,body=>patch<AppState>('/api/session?view=play',body),()=>generation===narrationGeneration.current);
        if(generation!==narrationGeneration.current)return;
        setState(next);restorePosition(next);
      }catch(error){if(generation===narrationGeneration.current)setCheckpointFailure({key:checkpointKey,message:errorMessage(error)});}
    });}finally{checkpointRequest.current=undefined;}
  };
  useEffect(()=>{
    if(screen==='play'&&checkpointKey&&checkpointFailure?.key!==checkpointKey&&!busy&&!pause&&!gate&&!helpOpen&&!reviewHelpOpen&&!screenTime.blocked&&!exitIntent)void continueCurrentTask();
  },[screen,checkpointKey,checkpointFailure?.key,busy,pause,gate,helpOpen,reviewHelpOpen,screenTime.blocked,exitIntent]);
  const startUnifiedStudy=async(intent:StudyIntent)=>{
    if(!state||startLock.current)return;
    startLock.current=true;
    try{
      recorder.cancel();interruptDialogue();
      const key=JSON.stringify(['study',intent,state.study?.mode]);
      if(!startRetry.current||startRetry.current.key!==key)startRetry.current={key,id:crypto.randomUUID(),planId:studyStartPlanId(state,intent)};
      const response=await startStudy(state,intent,startRetry.current.id,startRetry.current.planId),next=response.state;setState(next);startRetry.current=undefined;
      const target=response.target;
      if(target.kind==='learning'){
        if(next.activeSession?.id!==target.sessionId){if(next.lastCompletedSession?.id===target.sessionId){setRewardSession(next.lastCompletedSession);go('reward');}else{setNotice('这份安排已有更新，已保留当前进度。');go(intent.purpose==='learn'?'hub':'review');}return;}
        const saved=next.activeSession;
        if(saved&&pendingLearningCheckpoint(saved)){await continueCheckpoint(saved,pendingLearningCheckpoint(saved)!);const updated=await load();restorePosition(updated);}
        else restorePosition(next);
        go('play');
      }else if(target.kind==='usage'){openUsage(target.wordIds,intent.purpose==='learn'?'hub':'review',undefined,next);}
      else if(target.kind==='assessment'){setAssessmentReturn(intent.purpose==='learn'?'hub':'review');setAssessmentWordIds(undefined);history.replaceState(null,'',`#challenge/${encodeURIComponent(target.assessmentId)}`);go('assessment');}
      else{setNotice(target.reason);go(intent.purpose==='learn'?'hub':'review');}
    }catch(error){if(error instanceof Error&&'code' in error&&error.code==='STUDY_PLAN_CHANGED'){startRetry.current=undefined;await load();}throw error;}finally{startLock.current=false;}
  };
  const launchStudy=(intent:StudyIntent)=>void run(()=>startUnifiedStudy(intent));
  const startSession = async (request: LearningStartRequest = {mode: 'recommended'}) => {
    if(state?.study&&request.mode==='resume'){const saved=[state.activeSession,...(state.resumableSessions??[])].find(session=>session?.id===request.sessionId);return startUnifiedStudy({purpose:saved?.studyPlan?.purpose??request.entry??'learn',action:'resume',sessionId:request.sessionId,activityId:saved?currentActivity(saved)?.id:undefined});}
    if (request.mode !== 'resume') request={...request,entry:request.entry??'learn',strategy:request.strategy??state?.settings.learningStrategy??'memory-loop'};
    if (startLock.current) return;
    startLock.current = true;
    try {
      recorder.cancel(); interruptDialogue();
      const key = JSON.stringify(request);
      if (!startRetry.current || startRetry.current.key !== key) startRetry.current = {key, id: crypto.randomUUID()};
      const started = await post<LearningSession>('/api/session/start', {...request, ...(request.mode === 'resume' ? {} : {requestId: startRetry.current.id})});
      let next = await load();
      const checkpoint = request.mode === 'resume' && next.activeSession?.id === started.id ? pendingLearningCheckpoint(next.activeSession) : undefined;
      if (checkpoint) {
        await continueCheckpoint(next.activeSession!, checkpoint);
        next = await load();
      }
      if (started.completedAt) { setRewardSession(started); startRetry.current = undefined; go('reward'); return; }
      if (!started.wordIds.length || !next.activeSession?.wordIds.length) { startRetry.current = undefined; setNotice('当前没有可推荐的词，请看看入口中的安排。'); go(request.entry==='review'?'review':'hub'); return; }
      startRetry.current = undefined; restorePosition(next); go('play');
    } finally { startLock.current = false; }
  };
  const lessonReturn = useRef<'hub'|'parent'>('parent');
  const openLessonPlanner = () => { lessonReturn.current=screen==='hub'?'hub':'parent'; if(parentGrant) go('lesson-plan'); else {setGateDestination('lesson-plan');setGate(true);} };
  const manageLearningSession = (sessionId:string,action:'reselect'|'restart') => void run(async()=>{
    recorder.cancel(); interruptDialogue();
    const response=await post<{session?:LearningSession;state:AppState}>('/api/session/end',{sessionId,action,planVersion:[state?.activeSession,...(state?.resumableSessions??[])].find(s=>s?.id===sessionId)?.learningPolicy?.version??1});
    const next=await load();
    if(action==='restart'&&response.session&&!response.session.completedAt&&!response.session.suspendedAt&&next.activeSession?.id===response.session.id){restorePosition(next);go('play');}
    else if(action==='restart')go('hub');
    else {const owner=[state?.activeSession,...(state?.resumableSessions??[])].find(saved=>saved?.id===sessionId);openPicker(owner?.entrySource?.entry??'learn');}
  });
  const openPicker = (entry:'learn'|'review', returnTo:typeof picker.returnTo = entry==='review'?'review':'hub', packId?:string) => { setPicker({entry,returnTo,packId});go('select'); };
  const begin = () => go('hub');
  const launch = (request: LearningStartRequest) => void run(() => startSession(request));
  const completeRound = async (sessionId: string) => {
    const generation=narrationGeneration.current,current=await load(true);
    if(generation!==narrationGeneration.current)return;
    if(current.activeSession?.id===sessionId&&currentReviewRetry(current.activeSession)){go('play');return;}
    const next = await patch<AppState>('/api/session', {sessionId, complete: true,planVersion:session?.learningPolicy?.version??1});
    setState(next); if(generation!==narrationGeneration.current)return;
    const completed=next.lastCompletedSession??null;setRewardSession(completed);
    const journey=learningJourney(next,completed);
    if(journey.stage==='usage')openUsage(journey.wordIds,'reward',completed,next);
    else go('reward');
  };
  useEffect(() => {
    if (!CHAT_ENABLED || screen !== 'interest' || (chatPhase === 'ask' && (interestTranscript || dialogueReply || conversation.busy)) || (chatPhase === 'confirm' && dialogueReply)) return;
    const greeting = '嗨，我是小栗！你最近最喜欢什么呀？';
    const question = sttConfigured ? '点一下麦克风，告诉我吧！' : '我的小耳朵还没准备好，可以叫大人帮一下。';
    const message = chatPhase === 'ask' ? greeting + question : chatPhase === 'confirm' ? `你说，${interestTranscript}。我记对了吗？` : interestTranscript ? interestReturn === 'parent' ? '记住你的原话啦。让大人来准备新的图片吧。' : interestReturn === 'home' ? '记住你的原话啦。以后想聊什么，再来告诉我。' : '我记住啦，我们先认识一个英语新朋友。' : '没关系。我们先一起玩，喜欢的东西以后再聊。';
    const narration = narrationGeneration.current;
    let ownedPlayback: number | undefined;
    const timer = setTimeout(() => {
      if (narration !== narrationGeneration.current || dialogueActive.current) return;
      void voice.speak(message); ownedPlayback = voice.getPlaybackId();
    }, 350);
    return () => { clearTimeout(timer); if (ownedPlayback !== undefined) voice.stopIfPlayback(ownedPlayback); };
  }, [screen, chatPhase, interestTranscript, interestReturn, dialogueReply, conversation.busy]);
  useEffect(() => {
    if (screen === 'play' && session && word && !session.tasks) localStorage.setItem(`word-play-${session.id}`, JSON.stringify({ wordId: word.id, step, hinted, learningVersion: word.learningVersion ?? 0 }));
  }, [screen, session?.id, word?.id, step, hinted]);
  useEffect(() => {
    if (ruleBlocked || learningCheckpoint || screen !== 'play' || step !== 'listen' || pause || !word || (session?.tasks && !serverPosition) || activity && activity.kind !== 'standard') return;
    let cancelled=false;
    const timer = setTimeout(() => {
      if(session?.learningPolicy)void voice.speakCached(word.term,'en-US').then(played=>{if(cancelled)return;if(played)setBasicHeardIds(ids=>[...new Set([...ids,word.id])]);else setBasicAudioUnavailable(true);});
      else void voice.speakCached(word.term);
    }, 300);
    return () => { cancelled=true;clearTimeout(timer); voice.stop(); };
  }, [screen, step, word?.id, learningCheckpoint, pause, ruleBlocked, Boolean(serverPosition), activity?.id, activity?.kind]);

  const saveRuleGuide=async(action:'rules-help'|'rules-seen')=>{if(!session||!activity)return false;try{setState(await post<AppState>('/api/session/activity?view=play',{sessionId:session.id,activityId:activity.id,planVersion:session.learningPolicy?.version??1,action}));return true;}catch(error){setNotice(errorMessage(error));return false;}};
  const saveForExit=async(discard:boolean)=>{
    interruptDialogue();
    if(discard){learningSaves.discard();return {ok:true} as const;}
    await runningAction.current;
    const result=await learningSaves.flush();if(!result.ok)return result;
    const fresh=await load(),active=fresh.activeSession;
    if(!active||active.completedAt||active.suspendedAt)return {ok:true} as const;
    const current=currentActivity(active)??currentReviewRetry(active),same=current?.id===activity?.id;
    const draft=current?.kind==='standard'&&same?{...(['listen','sound'].includes(current.step)&&current.choices.some(row=>row.id===selected)?{selectedId:selected}:{}),...(current.step==='spell'?{spelling}:{} )}:undefined;
    setState(await saveStudy(fresh,{sessionId:active.id,planVersion:active.learningPolicy?.version??1,reason:exitIntent??'leave',...(current?{activityId:current.id}:{}),...(draft&&Object.keys(draft).length?{draft}:{})},crypto.randomUUID()));
    return {ok:true} as const;
  };
  const pauseLearning = () => setExitIntent('pause');
  const requestReviewHelp=async(selectedId?:string)=>{if(!session||!activity)return false;let saved=false;await run(async()=>{interruptDialogue();const generation=narrationGeneration.current;setState(await post<AppState>('/api/session/review-support?view=play',{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:activity.id,action:'help',...(selectedId?{selectedId}:{})}));if(generation!==narrationGeneration.current)return;markHinted();setReviewHelpOpen(true);saved=true;});return saved;};
  const gameAction = (action: ActivityAction, selectedId?: string, advance = false) => {
    if (!session || !activity || gameActionLock.current || pause || gate) return;
    if(action==='reveal'&&session.reviewSupport)return requestReviewHelp().then(()=>undefined);
    gameActionLock.current = true;
    interruptDialogue();
    const generation = narrationGeneration.current;
    const isActive = () => generation === narrationGeneration.current && !document.hidden;
    let audioResult:boolean|undefined;
    return run(async () => {
      try {
        const result = await submitLearningAction({ sessionId: session.id, planVersion:session.learningPolicy?.version??1, activityId: activity.id, action, ...(selectedId ? { selectedId } : {}) }, {
          submit: request => post<AppState>('/api/session/activity?view=play', request), update: setState, advance, isActive,
        });
        const updated = result.state;
        const oldCount=state?.attempts.filter(a=>a.sessionId===session.id&&a.activityId===activity.id).length??0;
        const attempts=updated.attempts.filter(a=>a.sessionId===session.id&&a.activityId===activity.id);
        const last=attempts.at(-1);
        if(isActive()&&attempts.length>oldCount&&last&&!last.oralStatus&&action!=='skip'&&action!=='next'){await playFeedbackCue(last.correct?'correct':updated.activeSession?.activityStates?.[activity.id]?.outcome==='try'?'retry':'saved',`attempt:${last.id}`);}
        const audioWords = gameAudioWords(activity, action, selectedId, updated.activeSession?.activityStates?.[activity.id]);
        for (const audioWord of audioWords) {
          if (!isActive()) break;
          const locale='locale' in audioWord?audioWord.locale as 'en-US'|'zh-CN':'en-US';
          const played = recallFirstActivity(session,activity)
            ? await voice.speakSequence([{text:audioWord.term,locale,tone:'clear',cacheOnly:true,allowLocalFallback:false}])
            : await voice.speakCached(audioWord.term,locale);
          if (!isActive()) break;
          audioResult=played;
          if (!played) {
            if(state?.settings.voiceEnabled)reportLearningIssue('audio',{sessionId:session.id,activityId:activity.id});
            const failed = await post<AppState>('/api/session/activity?view=play', { sessionId: session.id, planVersion:session.learningPolicy?.version??1, activityId: activity.id, action: 'audio-failed' });
            setState(failed);
            break;
          }
        }
        if(action==='listen'&&activity.kind==='listen-first'&&!updated.activeSession?.activityStates?.[activity.id]?.optionsVisible&&audioResult===true&&isActive()){
          setState(await post<AppState>('/api/session/activity?view=play',{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:activity.id,action:'show-options'}));
        }
        if (result.advanced && isActive()) {
          if (updated.activeSession && !currentActivity(updated.activeSession)) {
            await completeRound(session!.id);
          } else restorePosition(updated);
        }
      } finally { gameActionLock.current = false; }
    }).then(()=>audioResult);
  };

  const recordAttempt = async (skill: Skill, correct: boolean, source: LearningAttempt['source'] = 'click', practiceOnly = false,responseStatus?:LearningAttempt['responseStatus']) => {
    if (!word || !session) return;
    return post<LearningAttempt>('/api/attempts', { id: crypto.randomUUID(),...(responseStatus?{responseStatus}:{}), wordId: word.id, learningVersion: word.learningVersion ?? 0, step, skill, correct, hinted, practiceOnly, source, sessionId: session.id,planVersion:session.learningPolicy?.version??1 });
  };
  const answer = (id: string) => void run(async () => {
    if (feedback === 'correct' || !word) return;
    const generation=narrationGeneration.current;
    setSelected(id);
    const correct = id === word.id;
    const guided=options.length<2||!basicHeardIds.includes(step==='sound'?id:word.id);
    const saved=await recordAttempt('listen', basicAudioUnavailable?false:correct, 'click', guided||basicAudioUnavailable,basicAudioUnavailable?'unavailable':undefined);
    if(generation!==narrationGeneration.current||document.hidden)return;
    if(saved&&!basicAudioUnavailable)await playFeedbackCue(correct?'correct':'retry',`attempt:${saved.id}`);
    setFeedback(correct||basicAudioUnavailable ? 'correct' : 'try');
    setPracticeOnly(guided||basicAudioUnavailable);
    if (!correct&&!basicAudioUnavailable) {markHinted();await load(true);}
  });
  const playBasicAudio=async(term:string,id:string)=>{const played=await voice.speakCached(term,'en-US');if(played)setBasicHeardIds(ids=>[...new Set([...ids,id])]);else {setBasicAudioUnavailable(true);if(state?.settings.voiceEnabled&&session&&activity)reportLearningIssue('audio',{sessionId:session.id,activityId:activity.id});}return played;};
  const finishWord = async () => {
    recorder.cancel(); interruptDialogue();
    if (!word) return;
    const generation=narrationGeneration.current;
    const next = await patch<AppState>('/api/session?view=play', { sessionId: session?.id,planVersion:session?.learningPolicy?.version??1, completedWordId: word.id });
    setState(next);
    if(generation!==narrationGeneration.current)return;
    const finished = next.activeSession && next.activeSession.wordIds.every(id => next.activeSession!.completedWordIds.includes(id));
    if (finished) { await completeRound(session!.id); }
    else setGameStep('learn');
  };
  const completePlannedStep = async () => {
    if (!session?.tasks || !word) return;
    const generation=narrationGeneration.current;
    const updated = await patch<AppState>('/api/session?view=play', { sessionId: session.id,planVersion:session.learningPolicy?.version??1, completedStep: { wordId: word.id, step } });
    setState(updated);
    if(generation!==narrationGeneration.current)return;
    const active = updated.activeSession;
    if (active && (active.activities?!currentActivity(active):active.wordIds.every(id => active.completedWordIds.includes(id)))) {
      await completeRound(session!.id);
    } else restorePosition(updated);
  };
  const completeAssessmentPractice = (oralStatus?:'recorded'|'skipped') => void run(async () => {
    if (!session || !word) return;
    const dimension = practiceDimension(step); if (!dimension) return;
    const generation=narrationGeneration.current;
    const updated = await post<AppState>('/api/session/assessment-practice?view=play', { sessionId: session.id,planVersion:session.learningPolicy?.version??1, wordId: word.id, learningVersion: word.learningVersion ?? 0, dimension, ...(oralStatus?{oralStatus}:{}) });
    setState(updated);
    if(generation!==narrationGeneration.current)return;
    const active = updated.activeSession;
    if (active && (active.activities?!currentActivity(active):active.wordIds.every(id => active.completedWordIds.includes(id)))) { await completeRound(session!.id); }
    else restorePosition(updated);
  });
  const completeIntroduction = async () => {
    if (!word || step !== 'learn' || busy) return false;
    recorder.cancel(); interruptDialogue();
    let completed = false;
    await run(async () => {
      if (session?.tasks) await completePlannedStep(); else setGameStep('listen');
      completed = true;
    });
    return completed;
  };
  const next = () => { recorder.cancel(); interruptDialogue(); void run(async () => {
    if (session?.tasks) { if (step === 'learn' || feedback === 'correct') await completePlannedStep(); return; }
    if (step === 'learn') setGameStep('listen');
    else if (step === 'listen') setGameStep('sound');
    else if (step === 'sound') setGameStep('recall');
    else if (step === 'recall' && state?.settings.spellingEnabled && word && /^[a-z]+$/i.test(word.term)) setGameStep('spell');
    else await finishWord();
  }); };
  const practiceRecall = (source: 'click' | 'speech') => { recorder.cancel(); interruptDialogue(); void run(async () => { await recordAttempt('recall', false, source, true); setFeedback('correct'); setPracticeOnly(true); setSpoken('一起练习过啦'); }); };
  const skipListening = () => void run(async()=>{
    await recordAttempt('listen',false,'click',true,basicAudioUnavailable?'unavailable':'skipped');
    if(session?.tasks)await completePlannedStep();else setGameStep(step==='listen'?'sound':'recall');
  });
  const skipSpelling = () => void run(async () => {
    await recordAttempt('spell', false, 'click', true,'skipped'); setFeedback('correct'); setPracticeOnly(true);
    if (session?.tasks) await completePlannedStep(); else await finishWord();
  });
  const submitSpelling = () => void run(async () => {
    if (!word) return;
    const correct = spelling.map(id => letters.find(item => item.id === id)?.letter).join('') === word.term.toLowerCase();
    await recordAttempt('spell', correct);
    await playFeedbackCue(correct?'correct':'retry',`basic:${session?.id}:${activity?.id}:${crypto.randomUUID()}`);
    setFeedback(correct ? 'correct' : 'try'); setPracticeOnly(false);
    if (!correct) {markHinted();await load(true);}
  });
  const onRecallResult = (result: RecognitionResponse) => {
    if (!SPEECH_INPUT_ENABLED || result.status !== 'recognized' || !word) return;
    setSpoken(result.transcript);
    if (normalize(result.transcript) === normalize(word.term)) void run(async () => { await recordAttempt('recall', true, 'speech'); setFeedback('correct'); });
    else setFeedback('try');
  };
  const applyDialogueAction = (action: ChatAction) => {
    if (!CHAT_ENABLED) return;
    if (action.type === 'propose_interest') {
      if (screen !== 'interest' || !action.interest.trim() || action.interest.length > 40) return;
      setProposedInterests([action.interest]); setChatPhase('confirm'); return;
    }
    if (action.type === 'start_learning') {
      void run(startSession); return;
    }
    if (action.type === 'repeat_audio') { if (screen === 'play' && word) void voice.speakCached(word.term); return; }
    if (action.type === 'next_step') { if (screen === 'play' && (step === 'learn' || feedback === 'correct')) next(); else setNotice('先完成这一个小任务，再一起往前走。'); return; }
    if (action.type === 'pause') { recorder.cancel(); voice.stop(); setPause(true); return; }
    if (action.type === 'exit') { go('home'); return; }
    if (action.type === 'prepare_images') setNotice('图片需要家长在“图片与备课”中生成并确认。');
  };
  const sendChildMessage = async (raw: string, source: 'speech' | 'adult') => {
    if (!CHAT_ENABLED) return;
    const original = raw.trim(); if (!original || conversation.busy || dialogueActive.current) return;
    recorder.cancel(); narrationGeneration.current += 1; voice.stop(); const request = ++dialogueGeneration.current;
    setInterestTranscript(original); setInterestSource(source); setDialogueReply(null); setChatMessage('');
    if (screen === 'interest') { setChatPhase('ask'); setProposedInterests(null); }
    if (!dialogueConfigured) {
      setDialogueMode('demo'); setAdultHelp(true);
      setChatMessage('Codex 对话还没接通。这是引导演示，原话还没有交给小栗理解。');
      return;
    }
    dialogueActive.current = true;
    const result = await conversation.turn(original, { screen: screen==='new-group'||screen==='study-usage'||screen==='learning-choice'||screen === 'review' || screen === 'lesson-plan' || screen === 'book-games' || screen === 'books' || screen === 'hub' || screen === 'select' || screen === 'waiting' || screen === 'companions' || screen === 'assessment' || screen === 'growth' ? 'home' : screen, wordId: screen === 'play' ? word?.id : undefined, step: screen === 'play' && ['learn','listen','sound','recall','spell'].includes(step) ? step as 'learn' | 'listen' | 'sound' | 'recall' | 'spell' : undefined });
    if (request !== dialogueGeneration.current || !result) { if (request === dialogueGeneration.current) dialogueActive.current = false; return; }
    setDialogueMode('live'); setDialogueReply(result);
    if (result.action.type === 'propose_interest') {
      if (result.action.interest !== original) { dialogueActive.current = false; setChatMessage('这个兴趣提案和你的原话不同，我们再说一次。'); return; }
      applyDialogueAction(result.action);
    }
    const completed = await voice.speakText(result.text, result.tone);
    if (request === dialogueGeneration.current) { dialogueActive.current = false; if ((completed || !state?.settings.voiceEnabled) && result.action.type !== 'propose_interest') applyDialogueAction(result.action); }
  };
  const startMic = (locale: 'zh-CN' | 'en-US', onResult: (result: RecognitionResponse) => void) => {
    if (!SPEECH_INPUT_ENABLED) return;
    setMicPurpose(locale === 'en-US' ? 'answer' : screen === 'interest' ? chatPhase === 'confirm' ? 'confirm' : 'interest' : 'command');
    const action = microphoneAction({ recording: recorder.recording, processing: recorder.processing, configured: sttConfigured });
    if (action === 'finish') { recorder.stop(); return; }
    if (action === 'cancel') { recorder.cancel(); conversation.cancelPreparation(); return; }
    interruptDialogue();
    if (action === 'unavailable') {
      recorder.cancel();
      if (screen === 'interest') { setAdultHelp(true); setChatMessage('我的小耳朵还没准备好，叫大人帮一下吧。'); void voice.speak('我的小耳朵还没准备好，叫大人帮一下吧。也可以先一起玩。'); }
      else { setNotice('语音识别还没配置好，可以先点图片或跟着练。'); }
      return;
    }
    const prepareDialogue = locale === 'zh-CN' && dialogueConfigured && (screen !== 'interest' || chatPhase === 'ask');
    if (prepareDialogue) conversation.prepare();
    const deliver = (result: RecognitionResponse) => {
      // A recognized callback claims preparation synchronously when it invokes turn(); local/failed/guarded results release it instead.
      try { onResult(result); } finally { if (prepareDialogue) conversation.cancelPreparation(); }
    };
    if (state?.integrations.stt?.provider === 'azure') void legacyRecorder.start(locale, deliver);
    else void liveRecorder.start(locale, deliver, word ? [word.term, ...state!.profile.interests] : state?.profile.interests ?? [], screen === 'interest' && chatPhase === 'ask' && locale === 'zh-CN' ? listeningFeedback.callbacks : undefined);
  };
  const proposeInterestDemo = () => {
    recorder.cancel(); interruptDialogue();
    const original = interestTranscript.trim();
    if (!original) return;
    if (original.length > 40) { setChatMessage('这句有点长，用一句短一点的话告诉我吧。'); return; }
    setDialogueMode('demo'); setDialogueReply(null); setProposedInterests([original]); setChatPhase('confirm');
    setChatMessage('引导演示：这里只确认原话，没有调用 Codex 理解。');
  };
  const onInterestResult = (result: RecognitionResponse) => { if (result.status === 'recognized') void sendChildMessage(result.transcript, 'speech'); };
  const confirmInterests = () => {
    if (!proposedInterests || busy) return;
    recorder.cancel(); narrationGeneration.current += 1; voice.stop();
    const confirmed = proposedInterests;
    void run(async () => {
      await post('/api/profile', { interests: confirmed, onboardingCompleted: true }); await load();
      setChatPhase('ready'); setChatMessage('');
    });
  };
  const repeatInterest = () => { recorder.cancel(); interruptDialogue(); setProposedInterests(null); setInterestTranscript(''); setDialogueReply(null); setChatMessage(''); setChatPhase('ask'); };
  const onConfirmationResult = (result: RecognitionResponse) => {
    if (result.status !== 'recognized') return;
    const intent = confirmedInterestIntent('confirm', result.transcript);
    if (intent === 'retry') repeatInterest();
    else if (intent === 'yes') confirmInterests();
    else void voice.speak('可以说，对，或者说，不是。也可以直接点下面的按钮。');
  };
  const onReadyResult = (result: RecognitionResponse) => {
    if (result.status !== 'recognized') return;
    if (confirmedInterestIntent('ready', result.transcript) === 'start') leaveChat();
    else { setChatMessage('说“开始”就出发，也可以点蓝色按钮。'); void voice.speak('说开始就出发，也可以点蓝色按钮。', 'zh-CN', 'cheerful'); }
  };
  const onCommandResult = (result: RecognitionResponse) => { if (result.status === 'recognized') void sendChildMessage(result.transcript, 'speech'); };
  const skipChat = () => void run(async () => {
    recorder.cancel(); interruptDialogue();
    if (interestReturn === 'parent') go('parent');
    else await startSession();
  });
  const leaveChat = () => void run(async () => { recorder.cancel(); voice.stop(); if (interestReturn === 'play') await startSession(); else go(interestReturn); });

  if (!state || (state.view==='play' && screen!=='play')) return <>{testModeActive && <TestModeBanner />}<main className="loading-screen"><section className="ui-status-card"><Mascot small /><h1>单词游乐园</h1>{fatal ? <><p role="alert">{fatal}</p><button className="button primary" onClick={() => void load().catch(error => setFatal(errorMessage(error)))}>重新连接本地服务</button><p className="muted">请确认本机启动窗口仍在运行。</p></> : <p role="status">正在打开游乐园…</p>}</section></main></>;

  const homeResume=session&&!session.completedAt&&!state.study?.continuity.some(row=>row.sessionId===session.id&&row.action==='prepare-content')?session:undefined;
  const rounds=state.assessments??[];
  const homeRound=(screen==='home'||screen==='parent')?rounds.findLast(round=>round.oralScoring&&!round.oralScoring.originalId):undefined;
  const homeTest=homeRound?systemAssessmentProgress(rounds,homeRound)?.latest:undefined;
  const lastSubmittedTest=screen==='parent'?rounds.findLast(round=>round.oralScoring&&round.submittedAt):undefined;
  const lastGroup=state.lastCompletedSession;
  const completedGroup=screen==='home'&&lastGroup&&!lastGroup.packGame&&
    (lastGroup.studyPlan?.purpose==='learn'||lastGroup.entrySource?.entry==='learn')?lastGroup:undefined;
  const currentTestIds=completedGroup?completedTestWordIds(state,completedGroup):[];
  const newTestDue=!!completedGroup?.completedAt&&currentTestIds.length>0&&(!homeRound||completedGroup.completedAt>homeRound.startedAt);
  const background = learningBackground((screen === 'reward' ? rewardSession?.id : session?.id) ?? assessmentDay());
  const unifiedStandard=screen==='play'&&!learningCheckpoint&&!!word&&!!session&&(!activity||activity.kind==='standard'&&!isGoalCheckpoint(activity.step))&&(!session.tasks||!!serverPosition)&&['learn','listen','sound','spell'].includes(step);
  const practicePronunciation = screen === 'play' && state.settings.voiceEnabled && (step === 'read' || step === 'recall' || practiceDimension(step))
    ? activity?.word ?? word : undefined;
  return <PracticePronunciationContext.Provider value={practicePronunciation}><CompanionAccessProvider unlockedIds={state.companionUnlocks?.unlockedIds}><ScreenRestContext.Provider value={screenTime.blocked}>{testModeActive && <TestModeBanner />}<div onPointerDownCapture={()=>void unlockBrowserAudio()} onKeyDownCapture={()=>void unlockBrowserAudio()} inert={screenTime.blocked} className={`app screen-${screen}`} data-learning-background={background.id} style={{ '--learning-scene': `url("${background.image}")` } as React.CSSProperties}>
    {screen === 'interest' && <header className="topbar">
      <button className="brand" onClick={() => go('home')} aria-label="回到单词游乐园首页"><span className="brand-mark">✦</span><span>单词游乐园<small>小栗陪你学单词</small></span></button>
      <div className="header-right">
        {voice.localMode && <span className="local-mode"><span />本机朗读演示</span>}
        <button className="quiet-button parent-entry" onClick={openParent}><Icon name="settings" size={17} />家长空间</button>
      </div>
    </header>}
    {SPEECH_INPUT_ENABLED && micPurpose === 'command' && (screen === 'home' || screen === 'play') && (recorder.recording || recorder.processing || recorder.message) && <div className="command-status" role="status"><Icon name="mic" size={16} /><span>{recorder.message || (recorder.recording ? '我在听。可以说：开始、再听一次、不会、下一题、退出。' : '正在听听你说的…')}</span>{!recorder.recording && !recorder.processing && <button onClick={recorder.dismissMessage} aria-label="关闭语音提示"><Icon name="close" size={15} /></button>}</div>}
    {notice && <div className="toast" role="status"><span>{notice}</span><button onClick={() => setNotice('')} aria-label="关闭通知"><Icon name="close" size={16} /></button></div>}

    {CHAT_ENABLED && screen !== 'interest' && screen !== 'parent' && (conversation.busy || dialogueReply || conversation.error) && <section className="conversation-panel" aria-live="polite">{conversation.busy ? <p><span className="spinner" />小栗在想想…</p> : conversation.error ? <p>{conversation.error}</p> : <p>{voice.speaking && voice.currentText ? voice.currentText : dialogueReply?.text}</p>}{conversation.needsReset && <button className="text-button" onClick={restartConversation}>重新聊</button>}<button className="text-button" onClick={() => { interruptDialogue(); setDialogueReply(null); }}>关闭 / 停止</button></section>}

    {screen === 'home' && <EntryHome busy={busy} openParent={openParent}
      unlockedCount={state.companionUnlocks?.unlockedIds.length} earnedCount={state.growth?.badges.filter(item=>item.unlocked).length}
      openGrowth={()=>{growthReturn.current='home';go('growth');}} openCompanions={()=>go('companions')}
      begin={()=>go(needsPreparation?'waiting':state.study?.newLearning?'new-group':'hub')}
      resume={homeResume?()=>launch({mode:'resume',sessionId:homeResume.id,entry:homeResume.entrySource?.entry??'learn'}):undefined}
      testLabel={newTestDue?'查看本组学习与测试':homeTest?(homeTest.submittedAt?'查看每题结果':'继续作答'):'查看测试安排'}
      openTest={()=>{if(newTestDue)openCompletedLearning();else if(homeTest)openSystemAssessment(homeTest.id,'home');else openAssessment('home');}}/>}
    {screen==='new-group'&&(state.study?.newLearning?<NewLearningSetup key={state.study.newLearning.planId} plan={state.study.newLearning} study={state.study}
      words={state.words} busy={busy} replacesCurrent={!!session&&!session.completedAt&&!session.suspendedAt} onBack={()=>go('home')} backLabel="回首页"
      onStart={(packId,wordIds)=>launchStudy({purpose:'learn',action:'new',packId,wordIds})}/>:
      <main className="learning-hub"><BackButton onClick={()=>go('home')}>回首页</BackButton><PageHeading title="词表尚未准备好"/></main>)}
    {screen==='learning-choice'&&<LearningChoice key={state.dailyLearningChoice?.revision??0} state={state} mode={learningChoiceMode} onBack={()=>go('hub')} onSaved={next=>{setState(next);go('hub');}}/>}
    {screen==='study-usage'&&(usageScopeCurrent(state,usageWordIds,usageDestination)?<SentenceCourse state={state} words={usageWordIds.flatMap(id=>{const word=state.words.find(word=>word.id===id);return word?[word]:[];})} reload={load} onStarted={()=>{}} onExit={()=>go(usageDestination.returnTo==='review'?'review':'hub')} onReady={finishUsage}/>:<main className="sentence-course"><section className="sentence-intro"><h1>这组词语有更新</h1><p>请回学习页，检查这次要学的内容。</p><button className="sentence-primary" onClick={()=>go('hub')}>回学习</button></section></main>)}
    {screen === 'hub' && <LearningHub onParentReview={openParentReview} onSystemAssessment={openSystemAssessment} onStudyStart={launchStudy} onCompleted={openCompletedLearning} onChoose={mode=>{setLearningChoiceMode(mode);go('learning-choice');}} state={state} busy={busy} onStart={launch} onHome={() => go('home')} onSelect={() => openPicker('learn')} onManage={manageLearningSession} onTest={() => openAssessment('hub')} onSpeak={word => {void voice.speakCached(word.term, 'en-US');}} />}
    {screen === 'lesson-plan' && parentGrant && <LessonPlanner key={state.lessonPlan?.id??'new'} state={state} grant={parentGrant} reload={async()=>{const next=await load();setNotice('课堂安排已保存。');return next;}} backLabel={lessonReturn.current==='hub'?'回学习':'回家长空间'} onBack={()=>go(lessonReturn.current)} />}
    {screen === 'review' && <LearningHub onParentReview={openParentReview} onSystemAssessment={id=>openSystemAssessment(id,'review')} onStudyStart={launchStudy} entry="review" state={state} busy={busy} onStart={launch} onHome={()=>go('home')} onSwitch={()=>go('hub')} onBooks={()=>go('books')} onGames={()=>go('book-games')} onSelect={()=>openPicker('review')} onManage={manageLearningSession} onTest={()=>openAssessment('review')} onSpeak={word=>{void voice.speakCached(word.term,'en-US');}}/>}
    {screen === 'book-games' && <WordBookGames state={state} busy={busy} onStart={launch} onBack={()=>go('review')} />}
    {screen === 'books' && <WordBookPractice state={state} busy={busy} onStart={launch} onBack={()=>go('review')} onSelect={()=>openPicker('review','books')} onLearn={packId=>openPicker('learn','books',packId)} />}
    {screen === 'select' && <WordPicker key={`${picker.entry}:${picker.packId??'all'}`} entry={picker.entry} initialPackId={picker.packId} backLabel={picker.returnTo==='books'?'回词书':picker.returnTo==='reward'?'回完成页':undefined} state={state} busy={busy} onStart={request=>launch({...request,entry:picker.entry})} onHome={() => go(picker.returnTo)} onTest={() => openAssessment('hub')} onSpeak={word => {void voice.speakCached(word.term, 'en-US');}} />}
    {screen === 'companions' && <CompanionLibrary progress={state.companionUnlocks} onBack={() => go('home')} />}
    {screen === 'growth' && <ChildGrowth growth={state.growth} words={state.words} backLabel={growthReturn.current==='reward'?'回完成页':'回首页'} onBack={() => go(growthReturn.current)} onTest={() => openAssessment('growth')} onLearn={needsPreparation ? () => go('waiting') : begin} />}

    {screen === 'waiting' && <main className="entry-waiting page-enter">
      <section className="waiting-card">
        <div className="entry-waiting-character"><Mascot character={companionFor('waiting', state.words.length)} /></div>
        <h1>词表还在准备中</h1>
        <p>家长备好词表后，就可以开始学习。</p>
        <ActionBar primary={<button className="button primary" onClick={openParent}>打开家长空间<Icon name="arrow"/></button>}>
          <BackButton onClick={() => go('home')}>回首页</BackButton>
        </ActionBar>
      </section>
    </main>}

    {CHAT_ENABLED && screen === 'interest' && <main className={`chat-page page-enter chat-phase-${chatPhase}`}>
      <section className="chat-room" aria-label="和小栗聊一聊">
        <aside className={`chat-companion ${recorder.recording ? 'is-listening' : ''} ${voice.speaking || listeningFeedback.speaking ? 'is-speaking' : ''}`}>
          <div className="character-name"><span>嗨，我是</span><strong>小栗<span>✦</span></strong></div>
          <div className="chat-portrait"><div className="portrait-orbit" /><Mascot /><span className="portrait-spark spark-a">✦</span><span className="portrait-spark spark-b">✧</span></div>
          <div className="companion-status"><VoiceWave active={voice.speaking || listeningFeedback.speaking || recorder.recording} level={recorder.level} listening={recorder.recording} /><span>{listeningFeedback.speaking ? '嗯，我在听 · 你可以继续说' : voice.speaking ? '小栗在说话' : recorder.recording ? '我在认真听' : recorder.processing ? '听听你说的' : conversation.busy ? '小栗在想想' : '你的英语玩伴'}</span></div>
        </aside>
        <div className="chat-main">
          <div className="chat-step"><span className="chat-step-icon"><Icon name={chatPhase === 'ready' ? 'spark' : 'sound'} size={20} /></span>{chatPhase === 'ask' ? '可选聊天，让学词更有趣' : chatPhase === 'confirm' ? '这是你说的，对吗？' : '准备好就回去学词'}</div>
          <div className="chat-thread" role="log" aria-live="polite" aria-label="聊天内容">
            {chatPhase === 'ask' && !interestTranscript && !dialogueReply && !conversation.busy && <div className="chat-bubble greeting-bubble"><span className="bubble-eyebrow">第一次见面，真开心！</span><h1>你最近最喜欢<br /><span>什么呀？</span></h1><p>什么都可以，<br />我想听你说。</p><button className="bubble-speaker" onClick={() => void voice.speak('嗨，我是小栗！你最近最喜欢什么呀？')} aria-label="再听小栗问一次"><Icon name="sound" size={24} /></button></div>}
            {interestTranscript && <div className="child-said"><span className="child-avatar">☺</span><div><small>{interestSource === 'adult' ? '大人帮我记下的原话' : '我说'}</small><p>“{interestTranscript}”</p></div></div>}
            {chatPhase === 'confirm' && <div className="chat-bubble confirmation-bubble"><h1>{dialogueMode === 'demo' ? '确认这句原话' : '我记对了吗？'}</h1><p>你可以点下面的大勾勾，<br />也可以直接说“对”。</p><button className="bubble-speaker" onClick={() => void voice.speak(`你说，${interestTranscript}。我记对了吗？`)} aria-label="再听一次确认"><Icon name="sound" size={24} /></button></div>}
            {chatPhase === 'ready' && <div className="chat-bubble ready-bubble"><span className="ready-star">✦</span><h1>{interestTranscript ? '记住啦！' : '先一起玩吧！'}</h1><p>{interestReturn === 'parent' ? '让大人来准备新的单词图片。' : interestReturn === 'home' ? '以后想聊什么，再来告诉我。' : <>现在，一起认识<br /><strong>一个英语新朋友。</strong></>}</p></div>}
            {conversation.busy && <div className="dialogue-thinking" role="status"><span className="spinner" />{conversation.stage === 'thinking' ? '小栗在想想…' : '小栗在组织回答…'}<button className="text-button" onClick={interruptDialogue}>停止</button></div>}
            {dialogueReply && chatPhase !== 'ready' && <div className="chat-bubble dialogue-bubble"><span className="bubble-eyebrow">小栗 · 真实对话</span><p>{voice.speaking && voice.currentText ? voice.currentText : dialogueReply.text}</p><button className="bubble-speaker" onClick={() => void voice.speakText(dialogueReply.text, dialogueReply.tone)} aria-label="再听小栗这句话"><Icon name="sound" size={24} /></button></div>}
            {conversation.error && <div className="chat-notice" role="alert">{conversation.error}<button className="text-button" onClick={conversation.needsReset ? restartConversation : () => void sendChildMessage(interestTranscript, interestSource)}>{conversation.needsReset ? '重新聊' : '再试一次'}</button></div>}
            {chatMessage && <div className="chat-notice" role="status">{chatMessage}</div>}
            {!dialogueConfigured && interestTranscript && chatPhase === 'ask' && <button className="button secondary demo-interest" onClick={proposeInterestDemo}>引导演示：只确认这句原话</button>}
          </div>
          <div className="chat-controls">
            <button className="text-button" onClick={() => go(interestReturn === 'parent' ? 'parent' : 'home')}><Icon name="home" size={20} />{interestReturn === 'parent' ? '返回家长空间' : '返回学词首页'}</button>
            {chatPhase === 'ask' && <>
              <div className="mic-action"><button className={`chat-mic ${recorder.recording ? 'recording' : ''}`} disabled={busy} onClick={() => startMic('zh-CN', onInterestResult)} aria-label={recorder.recording ? '说完了，停止录音' : '告诉小栗你喜欢什么'}><Icon name="mic" size={39} /></button><div><strong>{recorder.recording ? '说完啦，再点一下' : recorder.processing ? '点一下，取消等待' : conversation.busy ? '打断一下，重新说' : '点一下，说给我听'}</strong><span>{recorder.recording ? '慢慢说，我在听' : '用你自己的话就好'}</span></div></div>
              {recorder.recording && <VoiceWave active level={recorder.level} listening />}{liveTranscript && (recorder.recording || recorder.processing) && <p className="stream-transcript" aria-live="polite"><small>正在听，尚未提交</small>{liveTranscript}</p>}
              {recorder.message && <p className="chat-record-status" role="status">{recorder.message}</p>}
              <div className="chat-secondary"><details className="adult-support" open={adultHelp} onToggle={event => setAdultHelp(event.currentTarget.open)}><summary><Icon name="settings" size={18} />请大人帮一下{!sttConfigured && <span className="needs-setup" aria-label="语音待设置" />}</summary><div className="adult-support-content">{sttConfigured && <MicrophoneHelp notify={setNotice} />}{!sttConfigured && <p>{inputProviderName(state.integrations.stt)} 输入尚未配置。可以由大人代录原话，发送给已连接的 Codex；这里不会伪造识别。</p>}{!dialogueConfigured && <p>Codex 对话尚未连接。当前只有明确标注的引导演示，可到家长空间连接官方账号。</p>}<form className="adult-interest-form" onSubmit={event => { event.preventDefault(); void sendChildMessage(adultText, 'adult'); }}><label htmlFor="adult-interest">按孩子自己的说法记下来</label><textarea id="adult-interest" value={adultText} onChange={event => setAdultText(event.target.value)} placeholder="孩子刚才说了什么？" maxLength={400} rows={2} /><div><small>{adultText.length} / 400 字，按孩子的原话发送</small><button className="button secondary" disabled={busy || conversation.busy || !adultText.trim()} type="submit">发给小栗<Icon name="arrow" size={18} /></button></div></form></div></details><button className="text-button skip-chat" disabled={busy} onClick={skipChat}>先和小栗玩<Icon name="arrow" size={18} /></button></div>
            </>}
            {chatPhase === 'confirm' && <><div className="chat-confirm-actions"><button className="chat-confirm yes" onClick={confirmInterests} disabled={busy}><Icon name="check" size={30} />对，就是这个</button><button className="chat-confirm retry" onClick={repeatInterest} disabled={busy}><Icon name="refresh" size={24} />再说一次</button></div><button className={`chat-confirm-mic ${recorder.recording ? 'recording' : ''}`} disabled={busy} onClick={() => startMic('zh-CN', onConfirmationResult)}><Icon name="mic" size={22} />{recorder.recording ? '说完啦，点这里' : recorder.processing ? '取消等待，重新说' : '用声音告诉小栗'}</button>{recorder.message && <p className="chat-record-status" role="status">{recorder.message}</p>}</>}
            {chatPhase === 'ready' && <><button className="button primary chat-launch-button" onClick={leaveChat} disabled={busy}><Icon name={interestReturn === 'play' ? 'play' : 'arrow'} size={25} />{interestReturn === 'parent' ? '回到家长备课' : interestReturn === 'home' ? '回到游乐园' : '开始我的小冒险'}<Icon name="arrow" size={24} /></button><button className={`chat-confirm-mic ${recorder.recording ? 'recording' : ''}`} disabled={busy} onClick={() => startMic('zh-CN', onReadyResult)}><Icon name="mic" size={22} />{recorder.recording ? '说完啦，再点一下' : recorder.processing ? '取消等待' : '说“开始”，一起出发'}</button>{recorder.message && <p className="chat-record-status" role="status">{recorder.message}</p>}</>}
          </div>
        </div>
      </section>
      <p className="chat-footer"><span>✦</span> 小小的你，大大的好奇心。</p>
    </main>}

    {screen === 'play' && learningCheckpoint && session && <main className="lesson-page"><LearningTopbar session={session} onHome={returnFromPlay} onPause={pauseLearning}/><section className="flow-continuation" aria-live="polite">{checkpointFailure&&checkpointFailure.key===checkpointKey?<><p role="alert">{checkpointFailure.message}</p><button className="lesson-next" disabled={busy||screenTime.blocked} onClick={()=>void continueCurrentTask()}>重试继续<LearningSymbol kind="arrow"/></button></>:<p role="status">正在接着学习…</p>}</section></main>}
    {screen === 'play' && !learningCheckpoint && memoryRecall && session && activity && <MemoryRecall key={session.id+activity.id} session={session} activity={activity} busy={busy||pause||gate||ruleBlocked} playing={voice.speaking} audioProgress={voice.progress} onAction={gameAction} onHome={returnFromPlay} onPause={pauseLearning} stopAudio={voice.stop}/>}
    {screen === 'play' && !learningCheckpoint && session && activity && isGoalCheckpoint(activity.step) && <GoalGame key={activity.id} activity={activity} session={session} attempts={state.attempts} busy={busy || pause || gate || ruleBlocked} playing={voice.speaking} onAction={gameAction} onHome={returnFromPlay} onPause={pauseLearning} stopAudio={voice.stop} />}
    {screen === 'play' && !learningCheckpoint && !memoryRecall && session && activity && !isGoalCheckpoint(activity.step) && activity.kind !== 'standard' && <LearningGame key={activity.id} activity={activity} session={session} busy={busy || pause || gate || ruleBlocked} playing={voice.speaking} onAction={gameAction} onHome={returnFromPlay} onPause={pauseLearning} stopAudio={voice.stop} />}
    {unifiedStandard&&step==='learn'&&word&&session&&<WordIntroduction unified taskFrame={{session,onHome:returnFromPlay,onPause:pauseLearning}} compact={(session.learningPolicy?.version??1)>=2} key={`${word.id}:${word.learningVersion}:${word.term}:${word.meaning}`} word={word} active={!pause&&!gate&&!ruleBlocked} busy={busy} audioEnabled={state.settings.voiceEnabled} speak={voice.speakSequence} getPlaybackId={voice.getPlaybackId} stopIfPlayback={voice.stopIfPlayback} onComplete={completeIntroduction}/>}
    {unifiedStandard&&step!=='learn'&&word&&session&&<LearningTaskFrame session={session} kind={step} title={step==='listen'?'听声音，选图片':step==='sound'?'看图，选声音':'看图，拼单词'} instruction={step==='spell'?'按顺序点字母':undefined} onHome={returnFromPlay} onPause={pauseLearning} cue={step==='listen'?<button className={`task-audio-cue${voice.speaking?' is-playing':''}`} disabled={busy||pause||gate||ruleBlocked||voice.speaking||feedback==='correct'} onClick={()=>void playBasicAudio(word.term,word.id)} aria-label="再听一次英文单词"><TaskIcon kind="sound"/><span>{voice.speaking?'听一听…':basicHeardIds.includes(word.id)?'再听一遍':basicAudioUnavailable?'重试声音':'听一听'}</span></button>:<TaskPicture word={word} meaning={step==='sound'}/> }>
      {step==='listen'&&<><div className="task-picture-choices">{options.map(option=><button key={option.id} disabled={busy||voice.speaking||feedback==='correct'||!basicHeardIds.includes(word.id)&&!basicAudioUnavailable} className={selected===option.id?feedback==='correct'?practiceOnly?'is-chosen':'is-correct':'is-retry':''} onClick={()=>answer(option.id)} aria-label={`选择${option.meaning}`}><img src={option.imageUrl} alt={option.meaning}/>{selected===option.id&&feedback==='correct'&&!practiceOnly&&<span className="task-choice-mark">✓</span>}</button>)}</div><TaskActionBar status={feedback==='correct'?(practiceOnly?'练习记好了':'找对了！'):basicAudioUnavailable&&!basicHeardIds.includes(word.id)?'没听清，点喇叭重试':voice.speaking?undefined:feedback==='try'?'换一张试试':undefined} tone={feedback==='correct'&&!practiceOnly?'success':feedback==='try'||basicAudioUnavailable?'error':'normal'} skip={feedback!=='correct'?{action:skipListening,disabled:busy||voice.speaking}:undefined} primary={feedback==='correct'?<button disabled={busy||oralBusy} onClick={next}>继续<TaskIcon kind="arrow"/></button>:undefined}/></>}
      {step==='sound'&&<SoundChoice unified key={`${session.id}:${activity?.id??word.id}`} word={word} options={options} busy={busy||pause||gate||ruleBlocked} playingId={voice.speaking?options.find(option=>option.term===voice.currentText)?.id:undefined} heardIds={basicHeardIds} audioUnavailable={basicAudioUnavailable} outcome={feedback} practiceOnly={practiceOnly} selectedId={selected} onListen={option=>playBasicAudio(option.term,option.id)} onAnswer={answer} onNext={next} onSkip={()=>{voice.stop();skipListening();}} onHelp={session.reviewSupport?()=>void requestReviewHelp():undefined} onStop={voice.stop}/>}
      {step==='spell'&&<>
        <div className="task-letter-slots" aria-label="拼写位置">{[...word.term].map((_,index)=>{
          const filled=spelling[index]!==undefined;
          return <button key={index} className={index===spelling.length?'next-slot':filled?'filled':''}
            disabled={busy||!filled||feedback==='correct'} aria-label={filled?`移除第${index+1}个字母`:`第${index+1}个空位`}
            onClick={()=>{setFeedback(null);setSpelling(previous=>previous.filter((_,at)=>at!==index));}}>
            {filled?letters.find(item=>item.id===spelling[index])?.letter:''}
          </button>;
        })}</div>
        <div className="task-letter-bank" aria-label="选择字母">{letters.map(item=>
          <button key={item.id} disabled={busy||spelling.includes(item.id)||feedback==='correct'}
            onClick={()=>{setFeedback(null);setSpelling(previous=>previous.length<word.term.length?[...previous,item.id]:previous);}}>{item.letter}</button>)}
        </div>
        <TaskActionBar status={feedback==='correct'?practiceOnly?'练习已记录':'拼对啦！':feedback==='try'?'点拼错的字母，换一个':undefined}
          tone={feedback==='correct'&&!practiceOnly?'success':feedback==='try'?'error':'normal'}
          skip={feedback!=='correct'?{action:skipSpelling,disabled:busy}:undefined}
          secondary={feedback!=='correct'?<>
            {spelling.length>0&&<button disabled={busy} onClick={()=>{setFeedback(null);setSpelling(previous=>previous.slice(0,-1));}}><TaskIcon kind="retry"/>撤回</button>}
            <button disabled={busy||voice.speaking} onClick={()=>{markHinted();void voice.speakCached(word.term);}}><TaskIcon kind="sound"/>听单词</button>
            {spelling.length!==word.term.length&&<button disabled={busy} onClick={()=>{markHinted();setFeedback(null);setSpelling([...word.term.toLowerCase()].map((_,index)=>index));}}>看看拼法</button>}
          </>:undefined}
          primary={feedback==='correct'||spelling.length===word.term.length&&feedback!=='try'?<button disabled={busy} onClick={feedback==='correct'?next:submitSpelling}>{feedback==='correct'?'继续':'拼好啦'}<TaskIcon kind={feedback==='correct'?'arrow':'check'}/></button>:undefined}/>
      </>}
    </LearningTaskFrame>}
    {screen==='play'&&!learningCheckpoint&&word&&session&&activity&&practiceDimension(step)&&<LearningTaskFrame session={session} kind={step} title={practiceDimension(step)==='zh-en'?'看图，说英文':practiceDimension(step)==='read'?'读出这个词':practiceDimension(step)==='en-zh'?'选出中文意思':'看英文，选图片'} cue={practiceDimension(step)==='zh-en'?<TaskPicture word={word} meaning/>:<TaskWord>{word.term}</TaskWord>} onHome={returnFromPlay} onPause={pauseLearning}><AssessmentPracticeView unified target={{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:activity.id}} stopAudio={voice.stop} key={`${session.id}:${word.id}:${step}`} word={word} dimension={practiceDimension(step)!} choices={options} busy={busy||pause||gate||ruleBlocked} play={voice.speakCached} complete={completeAssessmentPractice} onHelp={session.reviewSupport?requestReviewHelp:undefined} revealedExternal={!!session.reviewSupport?.entries[activity.id]}/></LearningTaskFrame>}
    {!unifiedStandard&&!practiceDimension(step)&&screen === 'play' && !learningCheckpoint && word && session && (!activity || activity.kind === 'standard'&&!isGoalCheckpoint(activity.step)) && (!session.tasks || serverPosition) && <main className={`lesson-page lesson-${step} page-enter`}>
<LearningTopbar session={session} onHome={returnFromPlay} onPause={pauseLearning} />
      <TaskHeading title={practiceDimension(step) ? `${assessmentLabels[practiceDimension(step)!]} · 练一练` : step === 'learn' ? '认识新朋友' : step==='sound'?'哪个是它的英文？':step==='listen'?'听声音，找图片':wordGamePlan(word, true).find(game => game.step === step)?.title ?? '自己试一试'}><Mascot small character={companion} />{currentTask?.mode === 'review' && <span className="lesson-review">复习</span>}</TaskHeading>
      <section className="lesson-content" aria-label="当前单词任务">
        {practiceDimension(step) && <AssessmentPracticeView target={{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:activity?.id??`${word.id}:${step}`}} stopAudio={voice.stop} key={`${session.id}:${word.id}:${step}`} word={word} dimension={practiceDimension(step)!} choices={options} busy={busy || pause || gate || ruleBlocked} play={voice.speakCached} complete={completeAssessmentPractice} onHelp={session.reviewSupport?requestReviewHelp:undefined} revealedExternal={!!session.reviewSupport?.entries[activity?.id??'']} />}
        {step === 'learn' && <WordIntroduction compact={(session.learningPolicy?.version??1)>=2} key={`${word.id}:${word.learningVersion}:${word.term}:${word.meaning}`} word={word} active={!pause && !gate && !ruleBlocked} busy={busy} audioEnabled={state.settings.voiceEnabled} speak={voice.speakSequence} getPlaybackId={voice.getPlaybackId} stopIfPlayback={voice.stopIfPlayback} onComplete={completeIntroduction} />}
        {step === 'listen' && <div className="lesson-listen">
          <button className={`lesson-audio ${voice.speaking ? 'is-playing' : ''}`} onClick={() => void playBasicAudio(word.term,word.id)} aria-label="再听一次英文单词"><Icon name="sound" size={30} /><span>听一听</span></button>
          <p className="task-listen-status" role="status">{basicAudioUnavailable?'声音暂时播不了，可以重听或先跳过':voice.speaking?'听听它在说什么…':basicHeardIds.includes(word.id)?'听完了，点一张图片':'点喇叭，听清后再点图片'}</p>
          <div className="lesson-pictures">{options.map(option => <button key={option.id} disabled={busy || voice.speaking || feedback === 'correct'||!basicHeardIds.includes(word.id)&&!basicAudioUnavailable} className={`lesson-picture-choice ${selected === option.id ? feedback === 'correct' ? 'is-correct' : 'is-retry' : ''}`} onClick={() => answer(option.id)} aria-label={`选择${option.meaning}`}><img src={option.imageUrl} alt={option.meaning} /><span className="lesson-choice-mark" aria-hidden="true">{selected === option.id && feedback === 'correct' ? <Icon name="check" size={26} /> : selected === option.id ? <Icon name="refresh" size={22} /> : null}</span></button>)}</div>
        </div>}
        {step === 'sound' && <SoundChoice key={`${session.id}:${activity?.id??word.id}`} word={word} options={options} busy={busy||pause||gate||ruleBlocked} playingId={voice.speaking?options.find(option=>option.term===voice.currentText)?.id:undefined} heardIds={basicHeardIds} audioUnavailable={basicAudioUnavailable} outcome={feedback} practiceOnly={practiceOnly} selectedId={selected} onListen={option=>playBasicAudio(option.term,option.id)} onAnswer={answer} onNext={next} onSkip={()=>{voice.stop();skipListening();}} onHelp={session.reviewSupport?()=>void requestReviewHelp():undefined} onStop={voice.stop}/>}
        {step === 'recall' && <div className="lesson-practice">
          <div className="lesson-picture"><img src={word.imageUrl} alt={word.meaning} /></div>
          <RecallPractice target={{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:activity?.id??`${word.id}:${step}`}} term={word.term} playing={voice.speaking} onBusy={setOralBusy} key={`${session.id}:${word.id}:${word.learningVersion ?? 0}`} active={!pause && !gate && !ruleBlocked} busy={busy} completed={feedback === 'correct'}
            demonstrate={() => { markHinted(); return voice.speakCached(word.term); }} stopAudio={voice.stop} onComplete={practiceRecall} />
        </div>}
        {step === 'spell' && <div className="lesson-spelling">
          <div className="lesson-spell-picture"><img src={word.imageUrl} alt={word.meaning} /><button className="lesson-nav-button" onClick={() => { markHinted(); void voice.speakCached(word.term); }} aria-label="听单词"><Icon name="sound" size={25} /></button></div>
          <div className="lesson-letter-slots" aria-label="拼写位置">{[...word.term].map((_, index) => <button key={index} onClick={() => setSpelling(previous => previous.filter((_, at) => at !== index))} aria-label={`移除第${index + 1}个字母`} disabled={feedback === 'correct'}>{spelling[index] === undefined ? '' : letters.find(item => item.id === spelling[index])?.letter}</button>)}</div>
          <div className="lesson-letter-bank" aria-label="选择字母">{letters.map(item => <button key={item.id} disabled={spelling.includes(item.id) || feedback === 'correct'} onClick={() => { setFeedback(null); setSpelling(previous => previous.length < word.term.length ? [...previous, item.id] : previous); }}>{item.letter}</button>)}</div>
          <div className="lesson-spell-help"><button onClick={() => { markHinted(); setSpelling([...word.term.toLowerCase()].map((_, index) => index)); }} disabled={busy || feedback === 'correct'}><Icon name="spark" size={19} />帮帮我</button><button disabled={busy || feedback === 'correct'} onClick={skipSpelling}>先跳过<Icon name="arrow" size={18} /></button></div>
        </div>}
      </section>
      {step !== 'learn' && step!=='sound' && !practiceDimension(step) && <footer className={`lesson-footer ${feedback ? `lesson-feedback-${feedback}` : ''}`}>
        <div className="lesson-feedback" role="status">{feedback === 'correct' ? <><Icon name="check" size={24} />{practiceOnly ? '练习记好啦' : step === 'spell' ? '拼对啦！' : '选对啦！'}</> : feedback === 'try' ? <><Icon name="refresh" size={22} />再试一下，慢慢来</> : null}</div>
        {['listen','sound'].includes(step)&&session.reviewSupport&&feedback!=='correct'&&<button className="lesson-nav-button" disabled={busy} onClick={()=>void requestReviewHelp()}>还没听懂，帮帮我</button>}
        {['listen','sound'].includes(step)&&feedback!=='correct'&&<button className="lesson-nav-button" disabled={busy} onClick={skipListening}>这次先跳过<Icon name="arrow" size={20}/></button>}
        {step === 'spell' && feedback !== 'correct' ? <button className="lesson-next" disabled={busy || spelling.length !== word.term.length} onClick={submitSpelling}>拼好啦<Icon name="check" size={24} /></button> : feedback === 'correct' && <button className="lesson-next" disabled={busy||oralBusy} onClick={next}>{lastStepForWord && wordIndex + 1 === session.wordIds.length ? '完成本轮' : '继续'}<Icon name="arrow" size={26} /></button>}
      </footer>}
    </main>}
    {screen === 'play' && !learningCheckpoint && !retryActivity && (!word || (session?.tasks && !serverPosition)) && <main className="lesson-empty"><section className="ui-status-card"><Mascot small />{busy?<p role="status">正在保存这一步…</p>:<><h1>{word ? '小任务还没接上' : '这一轮完成啦'}</h1>{word ? <button className="lesson-next" onClick={begin}>再试一下<Icon name="refresh" /></button> : <button className="lesson-next" onClick={() => void run(async () => { await completeRound(session!.id); })}>看看我的成长<Icon name="arrow" /></button>}<button className="lesson-back" onClick={() => go('home')}>回首页</button></>}</section></main>}

    {screen === 'reward' && <LearningReward state={state} onLearnUsage={()=>openUsage(studyPracticedWordIds(state,rewardSession),rewardSession?.entrySource?.entry==='learn'?'reward':'review',rewardSession)} onSystemResult={id=>openSystemAssessment(id,'reward')} onReview={()=>go('review')} practices={state.assessmentPractices} attempts={state.attempts} busy={busy} growth={state.growth} session={rewardSession} onGrowth={() => {growthReturn.current='reward';go('growth');}} onTest={() => rewardSession?.entrySource?.entry==='learn'?openAssessment('reward'):state.study&&studyPracticedWordIds(state,rewardSession).length?launchStudy({purpose:'review',action:'follow-up',wordIds:studyPracticedWordIds(state,rewardSession).slice(0,40)}):openAssessment('reward')} onAgain={rewardSession?.entrySource?.entry==='review'&&rewardSession.entrySource.kind==='recommended'?undefined:rewardSession?.practicePackId?(packReplay?()=>launch(packReplay):undefined):rewardSession?.lessonPlanId===state.lessonPlan?.id&&state.lessonPlan?(lessonSegment(state.lessonPlan,state).words.length?()=>launch({mode:'lesson',lessonPlanId:state.lessonPlan!.id,lessonRevision:state.lessonPlan!.revision}):undefined):()=>launch({mode:'recommended',entry:rewardSession?.entrySource?.entry??'learn'})} onSelect={() => openPicker(rewardSession?.entrySource?.entry??'learn','reward')} onHome={() => go(learningReturn(rewardSession))} />}

    {screen === 'parent' && testModeActive && <TestParentSpace state={state} grant={parentGrant} onGrant={setParentGrant} onTest={() => openAssessment('parent')} onExit={() => go('home')} />}
    {screen === 'parent' && !testModeActive && <ParentSpace initialTab={parentStartTab} recentResult={lastSubmittedTest?()=>{setParentStartTab('packs');openSystemAssessment(lastSubmittedTest.id,'parent-result');}:undefined} openResult={id=>{setParentStartTab('tests');openSystemAssessment(id,'parent-result');}} state={state} grant={parentGrant} onGrant={setParentGrant} load={load} report={setNotice} editInterests={() => openInterest('parent')} onExit={() => go('home')} onTest={() => openAssessment('parent')} onLesson={openLessonPlanner} />}
    {screen === 'assessment' && <AssessmentCenter parentMode={assessmentReturn === 'parent'} state={state} grant={parentGrant} onGrant={setParentGrant} reload={load} onLearnUsage={ids=>openUsage(ids,assessmentReturn==='review'?'review':assessmentReturn==='reward'?'reward':'hub',assessmentReturn==='reward'?rewardSession:undefined)} onParentReview={openParentReview} initialWordIds={assessmentWordIds} onExit={() => go(assessmentReturn==='parent-result'?'parent':assessmentReturn)} />}
    {gate && <ParentGate onClose={() => setGate(false)} onUnlock={grant => { setParentGrant(grant); setGate(false); if(gateDestination==='assessment-review'){setAssessmentReturn('parent');go('assessment');}else go(gateDestination); }} />}
    {screen==='play'&&!learningCheckpoint&&session&&activity&&<LearningHelp key={`${session.id}:${activity.id}`} session={session} activity={activity} busy={busy||oralBusy} playing={voice.speaking} enabled={!pause&&!gate&&!reviewHelpOpen&&!exitIntent} audioEnabled={state.settings.voiceEnabled} deviceUnavailable={activity.kind==='standard'&&['listen','sound'].includes(activity.step)&&basicAudioUnavailable} onOpen={open=>{if(open){recorder.cancel();interruptDialogue();}setHelpOpen(open);}} onAction={saveRuleGuide} onSkip={()=>{if(activity.kind==='standard'&&!isGoalCheckpoint(activity.step)){if(activity.step==='spell')skipSpelling();else void skipListening();}else void gameAction('skip');}} onRest={()=>setExitIntent('rest')}/> }
    {screen==='play'&&session&&retryActivity&&<ReviewRetry key={session.id+retryActivity.id} session={session} activity={retryActivity} busy={busy||pause} play={voice.speakCached} stopAudio={voice.stop} onHelp={async()=>{setState(await post<AppState>('/api/session/review-support?view=play',{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:retryActivity.id,action:'retry-help'}));}} onFinish={(status,hinted)=>void run(async()=>{const generation=narrationGeneration.current;setState(await post<AppState>('/api/session/review-support?view=play',{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:retryActivity.id,action:'retry',status,hinted}));if(generation===narrationGeneration.current)await completeRound(session.id);})} onHome={returnFromPlay} onPause={pauseLearning}/>}
    {reviewHelpOpen&&session&&activity&&<ReviewHelpDialog activity={activity} audioEnabled={state.settings.voiceEnabled} play={voice.speakCached} stopAudio={voice.stop} onFailed={()=>{if(activity.kind!=='standard'||isGoalCheckpoint(activity.step))void post<AppState>('/api/session/activity?view=play',{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:activity.id,action:'audio-failed'}).then(setState).catch(()=>{});}} onClose={()=>{voice.stop();setReviewHelpOpen(false);}} onSkip={()=>{voice.stop();setReviewHelpOpen(false);if(practiceDimension(activity.step))completeAssessmentPractice('skipped');else if(activity.kind==='standard'&&!isGoalCheckpoint(activity.step)){if(activity.step==='spell')skipSpelling();else void skipListening();}else void gameAction('skip');}} onRest={()=>{voice.stop();setReviewHelpOpen(false);setExitIntent('rest');}}/>}
    {exitIntent&&<LearningSaveDialog save={saveForExit} onCancel={()=>setExitIntent(undefined)} onComplete={()=>{const intent=exitIntent;setExitIntent(undefined);if(intent==='pause')setPause(true);else go(learningReturn(session));}}/>}
    {pause && <LearningPause restLabel={learningBackLabel(session)} onContinue={() => setPause(false)} onRest={()=>setExitIntent('rest')} />}

  </div>{screenTime.blocked&&<ScreenRest remaining={screenTime.restRemaining} error={screenTime.error} onRetry={()=>void screenTime.refresh()} onUnlock={screenTime.unlock}/>}</ScreenRestContext.Provider></CompanionAccessProvider></PracticePronunciationContext.Provider>;
}

function serviceLabel(service:ServiceStatus){
  return ({disabled:'已停用',available:'可用',ready:'已就绪',unavailable:'暂不可用',missing:'待配置',error:'连接失败'} as Record<string,string>)[service.status]??service.status;
}

function ProviderStatusCard({ title, subtitle, status, setup, symbol }: { title: string; subtitle: string; status: ServiceStatus; setup?: string; symbol: string }) {
  return <div className="service-card"><div className="service-top"><span className="service-icon" aria-hidden="true">{symbol}</span><div><h3>{title}</h3><span>{subtitle}</span></div><span className={`service-dot ${status.available ? 'available' : ''}`} /></div><strong className="service-label">{serviceLabel(status)}</strong><p>{status.detail}</p>{!status.configured&&setup&&<details className="ui-fold service-setup"><summary>如何连接</summary>{setup.split(/(?<=。)/).filter(Boolean).map((step,index)=><p key={index}>{step}</p>)}</details>}</div>;
}

function ParentSpace({ state, initialTab, recentResult, openResult, grant, onGrant, load, report, editInterests, onExit, onTest, onLesson }: { initialTab:'packs'|'tests';recentResult?:()=>void;openResult:(id:string)=>void;state: AppState; grant?:AssessmentGrant; onGrant:(grant?:AssessmentGrant)=>void; load: () => Promise<AppState>; report: (message: string) => void; editInterests: () => void; onExit: () => void; onTest: () => void; onLesson: () => void }) {
  const [tab, setTab] = useState<'learning' | 'tests' | 'packs' | 'assets' | 'settings'>(initialTab);
  const [busy, setBusy] = useState(false);
  const [loginUrl, setLoginUrl] = useState('');
  const [loginMessage, setLoginMessage] = useState('');
  const [assetPackId, setAssetPackId] = useState(() => state.packs.find(pack => !pack.isSample)?.id ?? state.packs[0]?.id ?? '');
  const [restoreText, setRestoreText] = useState('');
  const [settings, setSettings] = useState(state.settings);
  const [editingWord, setEditingWord] = useState<Word | null>(null);
  const [editedTerm, setEditedTerm] = useState('');
  const [editedMeaning, setEditedMeaning] = useState('');
  const [editedPos, setEditedPos] = useState<Word['partOfSpeech']>();
  const englishSpeech = state.integrations.tts ?? state.integrations.speech;
  const englishSpeechCard = englishSpeech.provider === 'nova'
    ? { title: 'Nova 英文发音' }
    : englishSpeech.provider === 'azure'
      ? { title: 'Azure 单词发音（已显式选择）', setup: '已显式选择 Azure，请在本机 .env 配置 AZURE_SPEECH_KEY 和 AZURE_SPEECH_REGION 后重启。' }
      : { title: 'ElevenLabs TTS 单词发音', setup: '在本机 .env 中设置 ELEVENLABS_API_KEY 和 ELEVENLABS_VOICE_ID。密钥需要 user_read 只读权限以确认免费额度。无法确认时暂停合成，已缓存的发音仍可用。' };
  const restoreInput = useRef<HTMLInputElement>(null);
  const packAudio = usePackAudio(state.packs, tab === 'packs' || tab === 'assets');
  const packImages = usePackImages(state.packs, tab === 'packs' || tab === 'assets');
  useEffect(() => { if (!state.packs.some(pack => pack.id === assetPackId)) setAssetPackId(state.packs.find(pack => !pack.isSample)?.id ?? state.packs[0]?.id ?? ''); }, [state.packs, assetPackId]);
  const showPackImages = (packId: string) => { setAssetPackId(packId); setTab('assets'); void load().catch(() => {}); window.scrollTo({ top: 0 }); };
  const act = async (action: () => Promise<void>, success?: string) => { setBusy(true); try { await action(); await load(); if (success) report(success); } catch (error) { report(errorMessage(error)); } finally { setBusy(false); } };
  useEffect(() => { if (tab !== 'packs' && tab !== 'assets') return; const timer = setInterval(() => void load().catch(() => {}), 4000); return () => clearInterval(timer); }, [load, tab]);
  const reviewing = state.words.filter(word => word.assetStatus === 'review' && state.packs.some(pack => pack.id === word.packId && !pack.isSample)).length;
  const settingsDirty = Object.entries(settings).some(([key, value]) => typeof value === 'boolean' ? value !== Boolean(state.settings[key as keyof typeof settings]) : value !== state.settings[key as keyof typeof settings]);
  const handoff = async (packId: string) => {
    const pack = state.packs.find(item => item.id === packId);
    if (!pack) throw new Error('这份词表已经变化，请重新选择。');
    const ready = packPreparation(pack, state.words, packAudio.statuses[packId]);
    if (!ready.canEnable) throw new Error(ready.blockedReason);
    if (!pack.enabled) await api(`/api/packs/${encodeURIComponent(packId)}`, { method:'PATCH', headers:grant?{Authorization:`Bearer ${grant.token}`}:{}, body:JSON.stringify({enabled:true,...(!pack.isSample?{prepareGames:true}:{})}) });
    else if(!pack.isSample)await api(`/api/packs/${encodeURIComponent(packId)}/game-audio`,{method:'POST',headers:grant?{Authorization:`Bearer ${grant.token}`}:{},body:'{}'});
    await load(); report(pack.isSample ? '已开启示例体验，不代替正式词表。' : '词表已交给孩子，配套游戏发音已安排自动补齐。'); onExit();
  };

  const backup = () => void act(async () => {
    const response = await modeFetch('/api/backup');
    if (!response.ok) throw new Error('备份未能完成，请重试。');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `单词游乐园备份-${new Date().toLocaleDateString('sv-SE')}.json`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 2000);
  }, '备份已准备好，请保存在你方便找到的位置。');

  return <ParentWorkspace onExit={onExit} utility={<TestModeEntry grant={grant} />} navigation={
    <ParentNavigation tab={tab} reviewing={reviewing} settingsDirty={settingsDirty} onNavigate={next => { setTab(next); window.scrollTo({ top: 0 }); }} />
  }>
    {tab !== 'packs' && <PageHeading className="parent-workspace-heading" symbol={<ParentSymbol kind={tab==='learning'?'history':tab==='assets'?'image':tab==='tests'?'result':'settings'}/>} title={tab === 'learning' ? '学习记录' : tab === 'assets' ? '图片审核' : tab==='tests'?'测试记录':'设置'}/>}
    {(tab==='assets'||tab==='packs')&&grant&&<IllustrationReviewPanel grant={grant} reload={load}/>}
    {tab==='tests'&&<section className="parent-panel parent-challenge-records">
      <div className="parent-history-heading"><h3>按轮次查看</h3><ActionButton tone="secondary" onClick={onTest}>电脑测试与历史记录</ActionButton></div>
      <PagedList label="挑战历史分页" size={5} items={(state.assessments??[]).filter(round=>round.oralScoring&&!round.oralScoring.originalId&&round.submittedAt).toReversed()}>{rows=>rows.map(round=>{
        const summary=systemAssessmentProgress(state.assessments??[],round);
        if(!summary)return null;
        const full=round.mode==='full';
        const amount=full?summary.passed:summary.items.filter(item=>item.result==='correct').length;
        const total=full?round.wordIds.length:summary.items.length;
        const pending=summary.processing||summary.failed;
        return <article className="parent-test-row" key={round.id}>
          <div><time dateTime={round.startedAt}>{new Date(round.startedAt).toLocaleString('zh-CN',{year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}</time>
            <strong>{summary.failed?'识别未完成':summary.processing?summary.recognitionStatus:
              <><b>{amount} / {total}</b> {full?'个词通过':'题答对'}</>}</strong></div>
          {!pending&&<span>{!summary.latest.submittedAt?'补答进行中':summary.retry.length?summary.retry.length+' 题可补答':amount===total?'全部通过':'已完成'}</span>}
          <ActionButton tone="secondary" onClick={()=>openResult(round.id)}>查看逐题结果</ActionButton>
        </article>;
      })}</PagedList>
      <AssessmentReport state={state}/></section>}
    {tab === 'learning' && <ParentRecordSections observations={<BusinessObservationPanel state={state} grant={grant} onGrant={onGrant}/>} recordings={<PracticeRecordingHistory grant={grant} onGrant={onGrant} />} materials={<GameMaterialLibrary state={state} grant={grant} onGrant={onGrant} reload={load} />} overview={state.study?<WordLearningArchive state={state}/>:<LearningOverview state={state}/>} />}
    <div className="parent-workspace-packs" hidden={tab !== 'packs'}><PackWorkbench recentResult={recentResult} state={state} statuses={packAudio.statuses} statusErrors={packAudio.errors} refreshAudio={packAudio.refresh} imageStatuses={packImages.statuses} imageErrors={packImages.errors} refreshImages={packImages.refresh} reload={load} report={report} showImages={showPackImages} onLesson={onLesson} packId={assetPackId} selectPack={setAssetPackId} handoff={handoff} showSettings={() => { setTab('settings'); window.scrollTo({ top: 0 }); }} /></div>
    {tab === 'assets' && <PackImageReview state={state} packId={assetPackId} setPackId={setAssetPackId} status={packImages.statuses[assetPackId]} statusError={packImages.errors[assetPackId]} refreshImages={packImages.refresh} reload={load} report={report} editWord={word => { setEditingWord(word); setEditedTerm(word.term); setEditedMeaning(word.meaning); setEditedPos(word.partOfSpeech); }} backToPacks={() => setTab('packs')} audioStatus={packAudio.statuses[assetPackId]} handoff={handoff} />}
    {tab === 'settings' && <div className="parent-settings-layout"><section className="parent-panel parent-preferences"><div className="panel-heading"><h2>学习设置</h2></div><div className="setting-fields"><label className="learning-strategy-setting"><span>学习方式</span><select disabled={busy} value={settings.learningStrategy??'memory-loop'} onChange={event=>setSettings({...settings,learningStrategy:event.target.value as 'classic'|'memory-loop'})}><option value="memory-loop">连贯学习 · 分段回忆</option><option value="classic">原有顺序</option></select><small>从下一组新任务开始生效</small></label>{([{ key: 'dailyNewWords', label: '每天新词', unit: '个', min: 1, max: 10 }, { key: 'dailyReviewWords', label: '每天复习上限', unit: '个', min: 0, max: 30 }, { key: 'sessionMinutes', label: '每轮参考时长', unit: '分钟', min: 3, max: 30 }] as const).map(item => <label className="number-setting" key={item.key}><span>{item.label}</span><span><input type="number" min={item.min} max={item.max} value={settings[item.key]} onChange={event => setSettings(previous => ({ ...previous, [item.key]: Number(event.target.value) }))} />{item.unit}</span></label>)}
      <div className="setting-sound"><div className="panel-heading"><h3>声音</h3><AudioCheck words={state.words}/></div>
      <label className="switch-setting"><div><strong>声音总开关</strong><small>英文示范和中文释义</small></div><input type="checkbox" checked={settings.voiceEnabled} onChange={event => setSettings(previous => ({ ...previous, voiceEnabled: event.target.checked }))} /></label><label className="switch-setting"><div><strong>答题提示音</strong><small>选对、再试一次与录音保存时播放轻提示音。</small></div><input type="checkbox" checked={settings.feedbackSoundsEnabled!==false} onChange={event=>setSettings(previous=>({...previous,feedbackSoundsEnabled:event.target.checked}))}/></label></div>
      <details className="parent-options"><summary>更多游戏与预算选项<ParentSymbol kind="down" /></summary><div className="parent-option-fields"><label className="switch-setting"><div><strong>字母拼搭</strong><small>开启后记录拼写练习</small></div><input type="checkbox" checked={settings.spellingEnabled} onChange={event => setSettings(previous => ({ ...previous, spellingEnabled: event.target.checked }))} /></label><label className="switch-setting"><div><strong>亲子出题游戏</strong><small>家长陪玩，只记练习</small></div><input type="checkbox" checked={Boolean(settings.familyGamesEnabled)} onChange={event => setSettings(previous => ({ ...previous, familyGamesEnabled: event.target.checked }))} /></label><label className="switch-setting"><div><strong>进阶情境游戏</strong><small>适合已熟悉短句和否定句的孩子</small></div><input type="checkbox" checked={Boolean(settings.contextGamesEnabled)} onChange={event=>setSettings(previous=>({...previous,contextGamesEnabled:event.target.checked}))}/></label><label className="number-setting"><span>每月语音 API 预算<small>按人民币估算，达到上限即停</small></span><span>¥<input type="number" min="0" max="1000" value={settings.monthlyBudgetCny} onChange={event => setSettings(previous => ({ ...previous, monthlyBudgetCny: Number(event.target.value) }))} /></span></label></div></details></div><ActionBar className="parent-save-row" context={<span role="status">{settingsDirty?'有未保存的更改':'设置已保存'}</span>} primary={<button className="button primary compact-button" disabled={busy || !settingsDirty} onClick={() => void act(async () => { await patch('/api/settings', settings); }, '学习设置已保存。')}>保存设置<Icon name="check" size={17}/></button>}/></section><ParentDisclosure title="服务与用量" description={'发音 · ' + serviceLabel(englishSpeech) + '　生图 · ' + serviceLabel(state.integrations.codex)} icon="services"><section className="parent-panel service-panel"><div className="panel-heading"><h2>服务状态</h2></div>
      <div className="service-hint">只用已有额度，用完即停。已缓存的内容仍可练习。</div>
      {SPEECH_INPUT_ENABLED && <ProviderStatusCard title={`${inputProviderName(state.integrations.stt)} 语音输入`} subtitle="边说边显示 · 停顿后提交整句话" status={state.integrations.stt ?? state.integrations.speech} setup={inputProviderSetup(state.integrations.stt)} symbol="◖" />}<ProviderStatusCard {...englishSpeechCard} subtitle="清晰英文示范 · 本地缓存" status={englishSpeech} symbol="♫" />{CHAT_ENABLED && <ProviderStatusCard title="Codex OAuth 对话" subtitle="理解孩子原话 · 提出下一步" status={state.integrations.dialogue ?? { configured: false, available: false, status: '尚未验证', detail: '请先连接官方 Codex 账号，再发送一句话验证真实对话。' }} setup="使用下方官方 Codex 登录。对话未接通时只显示明确标注的引导演示；不会把固定脚本当成 AI 回复。" symbol="✦" />}<div className="service-card"><div className="service-top"><span className="service-icon codex-icon" aria-hidden="true">✳</span><div><h3>Codex 账号生图</h3><span>补全释义、词性和单词图 · 使用订阅额度</span></div><span className={`service-dot ${state.integrations.codex.available ? 'available' : ''}`} /></div><strong className="service-label">{serviceLabel(state.integrations.codex)}</strong><p>{state.integrations.codex.detail}</p><button className="button secondary compact-button" disabled={busy} onClick={() => void act(async () => { const response = await post<{ status: string; authUrl?: string; message: string }>('/api/integrations/codex/connect'); setLoginUrl(response.authUrl || ''); setLoginMessage(response.message); })}>连接 / 检查 Codex<Icon name="arrow" size={17} /></button>{loginMessage && <p className="login-message" role="status">{loginMessage}</p>}{loginUrl && <a className="auth-link" href={loginUrl} target="_blank" rel="noreferrer">打开官方授权页面 ↗</a>}</div><div className="privacy-note"><Icon name="check" size={17} /><p>密钥与练习录音保存在本机。回听历史录音需要家长授权。</p></div></section><section className="parent-panel usage-panel"><div className="panel-heading"><h2>本月用量</h2><span>{state.usage.month}</span></div><div className="budget-line"><strong>¥{state.usage.estimatedCny.toFixed(2)}</strong><span>/ ¥{state.usage.budgetCny} 预算 · 含免费用量折算</span></div><div className="budget-track"><span style={{ width: `${Math.min(100, state.usage.budgetCny ? state.usage.estimatedCny / state.usage.budgetCny * 100 : 0)}%` }} /></div><div className="usage-details"><span>合成 {state.usage.ttsCharacters.toLocaleString()} 字符</span><span>历史识别 {Math.round(state.usage.sttSeconds)} 秒</span><span>生图任务 {state.usage.imageJobs} 次</span></div><p className="muted">实际扣费以服务商账单为准。Codex 单独计量，这里看不到剩余额度。</p></section></ParentDisclosure><ParentDisclosure title="备份与家长 PIN" description="本机备份、恢复与入口保护" icon="shield"><section className="parent-panel"><div className="panel-heading"><h2>本地备份</h2></div><p className="muted">备份包含词表、进度、图片和发音，不含私有录音与密钥。恢复前会保留旧副本。</p><div className="backup-actions"><button className="button secondary compact-button" disabled={busy} onClick={backup}><Icon name="download" size={18} />下载备份</button><button className="button secondary compact-button" disabled={busy} onClick={() => restoreInput.current?.click()}><Icon name="upload" size={18} />选择备份恢复</button><input type="file" ref={restoreInput} accept=".json" hidden onChange={event => { const file = event.target.files?.[0]; if (file) void file.text().then(setRestoreText).catch(error => report(errorMessage(error))); event.target.value = ''; }} /></div></section><ParentPinSettings /></ParentDisclosure></div>}
    {editingWord && <DetailDialog title="编辑词义" className="edit-word-modal" closeLabel="取消编辑" busy={busy} onClose={()=>setEditingWord(null)}>
      <p className="dialog-warning">修改英文或中文后，将重置这个词的掌握进度，并重新准备图片和发音。</p>
      <form onSubmit={event => { event.preventDefault(); void act(async () => { await patch(`/api/words/${editingWord.id}`, { term: editedTerm.trim(), meaning: editedMeaning.trim(), ...(editedPos ? { partOfSpeech: editedPos } : {}) }); setEditingWord(null); }, '词条已更新，请重新准备并确认图片。'); }}><label className="field-label" htmlFor="edit-term">英文</label><input id="edit-term" value={editedTerm} onChange={event => setEditedTerm(event.target.value)} maxLength={60} required autoFocus /><label className="field-label" htmlFor="edit-meaning">这次要学的中文意思</label><input id="edit-meaning" value={editedMeaning} onChange={event => setEditedMeaning(event.target.value)} maxLength={120} required /><label className="field-label" htmlFor="edit-pos">词性</label><select id="edit-pos" value={editedPos ?? ''} onChange={event => setEditedPos(event.target.value as Word['partOfSpeech'])}><option value="">未标注</option>{partsOfSpeech.map(pos => <option key={pos} value={pos}>{partOfSpeechLabels[pos]}</option>)}</select><ActionButton disabled={busy || !editedTerm.trim() || !editedMeaning.trim()} type="submit">保存这个词<Icon name="check" /></ActionButton></form>
    </DetailDialog>}
    {restoreText && <DetailDialog title="恢复这份学习备份？" className="restore-dialog" busy={busy} onClose={()=>setRestoreText('')}>
      <p className="dialog-warning">备份会替换当前词表和学习进度。恢复前会自动保留当前副本。</p>
      <div className="dialog-actions"><ActionButton tone="secondary" disabled={busy} onClick={()=>setRestoreText('')}>先不恢复</ActionButton>
      <ActionButton disabled={busy} onClick={() => void act(async () => { let data: unknown; try { data = JSON.parse(restoreText); } catch { throw new Error('这个文件不是有效的 JSON 备份。'); } await post('/api/restore', data); setRestoreText(''); }, '备份已恢复。')}>确认恢复<Icon name="check" /></ActionButton></div>
    </DetailDialog>}
  </ParentWorkspace>;
}

createRoot(document.getElementById('root')!).render(<App />);
