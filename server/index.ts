import {spokenText} from './teaching-audio.ts';
import {studyRuntimeState} from './study-execution.ts';
import {approveIllustrations,illustrationReview} from './illustration-review.ts';
import {animationWatch} from './animation-watch.ts';
import {companionUnlockSummary} from '../shared/companion-unlocks.ts';
import {sentenceLesson} from '../shared/sentence-study.ts';
import { BusinessObservations } from './business-observations.ts';
import { entryRecommendation } from '../shared/entry-recommendation.ts';
import { lessonSegment } from '../shared/lesson-plan.ts';
import { packGameCatalogue } from '../shared/pack-games.ts';
import { learnedReviewWords } from '../shared/learning-entry.ts';
import { gameRegistry } from '../shared/game-registry.ts';
import { readyGameMaterialKeys } from './game-material-readiness.ts';
import { prepareGameAudio } from './game-audio-preparation.ts';
import { createPackGameAudio } from './pack-game-audio.ts';
import { dailyLearningPlan,supplementalLearningPlan } from '../shared/learning.ts';
import { materialCues,validGameMaterial } from '../shared/game-materials.ts';
import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError, Store, parseImport, safeRelative } from './store.ts';
import * as providers from './integrations/index.ts';
import { validateTtsInput, validateWav as validateSpeechWav } from './integrations/speech.ts';
import { createDialogueProvider } from './integrations/dialogue.ts';
import { attachLiveVoice } from './live-voice.ts';
import { validateChatReply, validateChatRequest } from './chat-policy.ts';
import type { ChatStreamEvent, IllustrationJob, IntegrationStatus, VoiceTone, Word } from '../shared/contracts.ts';
import { CHAT_ENABLED } from '../shared/features.ts';
import { createPackAudioManager } from './pack-audio.ts';
import { createPackImageManager, localImageAvailable } from './pack-images.ts';
import { createImportPreparation } from './import-preparation.ts';
import { isEnrichedRow } from '../shared/vocabulary.ts';
import { visualTheme } from '../shared/visual-theme.ts';
import { ParentGate } from './parent-gate.ts';
import { AssessmentGrants } from './assessment-grants.ts';
import { createChallengeManager, type ChallengeServices } from './challenges.ts';
import { localAssessmentRuntime } from './integrations/assessment-local.ts';
import type { GamePlanOptions } from '../shared/game-registry.ts';
import { createPracticeRecordings } from './practice-recordings.ts';
import {createPracticeFeedback,type PracticeListener} from './practice-feedback.ts';
import { allowedTestRoute, createTestMode } from './test-mode.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envPath = path.join(projectRoot, '.env');
if (existsSync(envPath)) { try { process.loadEnvFile(envPath); } catch { console.error('无法读取 .env，请检查格式。'); } }
const unavailable: IntegrationStatus = {
  speech: { configured: false, available: false, status: 'checking', detail: '正在检查语音配置。' },
  codex: { configured: false, available: false, status: 'checking', detail: '正在检查 Codex 本机状态。' },
};
type Providers = typeof providers;
interface ImageSnapshot { term:string; meaning:string; partOfSpeech?:Word['partOfSpeech']; pictureHint?:string; assetStatus:Word['assetStatus']; interests:string[]; interestVersion:number }
type AppDialogue=Omit<ReturnType<typeof createDialogueProvider>,'prepare'|'prepareTurn'|'cancelPreparation'>&{prepare?:(conversationId?:string)=>Promise<unknown>;prepareTurn?:(conversationId?:string)=>Promise<void>;cancelPreparation?:()=>Promise<void>};
export interface AppOptions { studyExecution?:boolean; observationAudience?:import('../shared/contracts.ts').ObservationAudience; rootDir?: string; clientDir?: string; dataDir?: string; integrations?: Partial<Providers>; dialogue?: AppDialogue; clock?: () => Date; diagnostics?: boolean; chatEnabled?: boolean; learningGames?: GamePlanOptions; challengeServices?: ChallengeServices; practiceListener?:PracticeListener }


export function createApp(options: AppOptions = {}) {
  const studyEnabled=options.studyExecution??process.env.STUDY_EXECUTION_ENABLED!=='false';
  const rootDir = options.rootDir ?? projectRoot;
  const dist = path.resolve(options.clientDir ?? path.join(rootDir, 'dist'));
  const dataDir = path.resolve(options.dataDir ?? process.env.PLAYROOM_DATA_DIR ?? path.join(rootDir, 'data'));
  const store = new Store(dataDir, options.clock);
  if(studyEnabled)store.enableSingleLearningTask();
  const parentGate = new ParentGate(dataDir);
  const assessmentGrants = new AssessmentGrants(options.clock ? () => options.clock!().getTime() : Date.now);
  const practiceRuntime=options.dataDir===undefined?localAssessmentRuntime({evaluateFastEnglish:true}):undefined;
  const practiceCoach=()=>createPracticeFeedback(practiceRuntime,options.practiceListener);
  const practiceRecordings = createPracticeRecordings(store,practiceCoach());
  const integration = { ...providers, ...options.integrations };
  const dialogue:AppDialogue = options.dialogue ?? createDialogueProvider({ dataDir });
  const chatEnabled = options.chatEnabled ?? CHAT_ENABLED;
  const disabledChat = { configured: false, available: false, status: 'disabled', provider: 'codex' as const, detail: '当前只提供单词发音，聊天已关闭。' };
  let preparationStarted=false;
  let chatController: AbortController | undefined;
  let preparationLease:{id:string;timer:ReturnType<typeof setTimeout>;pending:Promise<void>}|undefined;
  const cancelledPreparations=new Set<string>();
  function rememberCancelledPreparation(id:string){cancelledPreparations.add(id);if(cancelledPreparations.size>128)cancelledPreparations.delete(cancelledPreparations.values().next().value!);}
  function claimPreparation(){if(preparationLease)clearTimeout(preparationLease.timer);preparationLease=undefined;}
  async function releasePreparation(id?:string){
    if(id)rememberCancelledPreparation(id);
    if(!preparationLease||id&&preparationLease.id!==id)return;
    claimPreparation();
    if(!chatController)await dialogue.cancelPreparation?.();
  }
  let status: IntegrationStatus = structuredClone(unavailable), statusTime = 0, statusPromise: Promise<IntegrationStatus> | null = null;
  const controllers = new Map<string, AbortController>();
  const imageSnapshots = new Map<string, ImageSnapshot>();
  const imageRuns = new Map<string, Promise<void>>();
  const batchImageControllers = new Map<string, AbortController>();
  const ttsControllers=new Set<AbortController>();
  let closed = false;
  async function serviceStatus(refresh = false): Promise<IntegrationStatus> {
    if (!refresh && Date.now() - statusTime < 30_000) return status;
    if (!statusPromise) statusPromise = Promise.all([integration.probeIntegrations(dataDir), chatEnabled ? dialogue.status().catch(() => ({ configured: false, available: false, status: 'error', provider: 'codex' as const, detail: 'Codex 对话状态检查失败，请重试。' })) : Promise.resolve(disabledChat)]).then(([result, chat]) => { status = { ...result, dialogue: chat }; statusTime = Date.now(); if(chatEnabled&&!preparationStarted&&!closed){preparationStarted=true;void dialogue.prepare?.().catch(()=>{});}return status; }).catch(() => { status = { speech: { configured: false, available: false, status: 'error', detail: '服务配置检查失败，请稍后再试。' }, codex: { configured: false, available: false, status: 'error', detail: 'Codex 状态检查失败，请检查安装或登录状态。' }, dialogue: chatEnabled ? { configured: false, available: false, status: 'error', provider: 'codex', detail: 'Codex 对话状态暂不可用。' } : disabledChat }; statusTime = Date.now(); return status; }).finally(() => { statusPromise = null; });
    return statusPromise!;
  }
  function toMediaUrl(filePath: string): string {
    const absolute = path.resolve(filePath), relative = path.relative(dataDir, absolute).split(path.sep).join('/');
    if (!safeRelative(relative) || !existsSync(absolute) || !realpathSync(absolute).startsWith(realpathSync(dataDir) + path.sep)) throw new AppError('生成素材不在允许的本地目录。', 'MEDIA_INVALID', 500);
    return '/media/' + relative.split('/').map(encodeURIComponent).join('/');
  }
  const packAudio = createPackAudioManager({ store, integration, dataDir, toMediaUrl });
  const packGames = createPackGameAudio({store,integration,dataDir,imageAvailable:availableImage});
  const localRuntime=options.dataDir===undefined?localAssessmentRuntime():undefined;
  const challenges = createChallengeManager({ store, dataDir, imageAvailable: availableImage, services: options.challengeServices,
    localRuntime });
  const imports = createImportPreparation({ dataDir, enrich: integration.enrichVocabulary });
  function availableImage(url: string) {
    return localImageAvailable(rootDir,dataDir,url);
  }
  function restoreImageStatus(word:Word, snapshot:ImageSnapshot, fallback:Word['assetStatus']) {
    if (word.term !== snapshot.term || word.meaning !== snapshot.meaning || word.partOfSpeech !== snapshot.partOfSpeech || word.pictureHint !== snapshot.pictureHint || word.assetStatus === 'draft') { word.assetStatus = 'draft'; return; }
    if (word.assetStatus === 'generating') word.assetStatus = availableImage(word.imageUrl) && word.imageUrl !== '/assets/placeholder.svg' ? snapshot.assetStatus : fallback;
  }
  async function runImage(job: IllustrationJob, snapshot: ImageSnapshot) {
    const controller = new AbortController(); controllers.set(job.id, controller);
    try {
      if (closed) return;
      const currentData = store.read();
      if (!currentData.words.some(w => w.id === job.wordId)) throw new AppError('单词已经不存在。');
      if (currentData.jobs.find(j => j.id === job.id)?.status === 'cancelled') return;
      store.mutate(data => { const current = data.jobs.find(j => j.id === job.id); if (current) current.status = 'running'; });
      const outputDir = path.join(dataDir, 'images', job.id); mkdirSync(outputDir, { recursive: true });
      const generated = await integration.generateIllustration({ jobId: job.id, term: snapshot.term, meaning: snapshot.meaning, partOfSpeech: snapshot.partOfSpeech, pictureHint: snapshot.pictureHint, interests: snapshot.interests, outputDir, signal: controller.signal });
      if (controller.signal.aborted || closed) return;
      const imageUrl = toMediaUrl(generated.filePath);
      store.mutate(data => {
        const current = data.jobs.find(j => j.id === job.id), currentWord = data.words.find(w => w.id === job.wordId);
        if (!current || current.status === 'cancelled' || !currentWord) return;
        current.status = 'review'; current.imageUrl = imageUrl;
        if (currentWord.term !== snapshot.term || currentWord.meaning !== snapshot.meaning || currentWord.partOfSpeech !== snapshot.partOfSpeech || currentWord.pictureHint !== snapshot.pictureHint || currentWord.assetStatus !== 'generating' || data.profile.interestVersion !== snapshot.interestVersion) { current.status = 'error'; current.error = '生成期间单词、素材状态或兴趣有变动，请按新内容重新生成。'; restoreImageStatus(currentWord,snapshot,'error'); return; }
        currentWord.imageUrl = imageUrl; currentWord.imageSource = 'codex'; currentWord.imageTheme = visualTheme.wordArtId; currentWord.assetStatus = 'review'; delete currentWord.error;
      });
    } catch (error) {
      if (closed) return;
      store.mutate(data => {
        const current = data.jobs.find(j => j.id === job.id), word = data.words.find(w => w.id === job.wordId);
        if (!current || current.status === 'cancelled') return;
        current.status = controller.signal.aborted ? 'cancelled' : 'error'; current.error = publicMessage(error);
        if (word) { restoreImageStatus(word,snapshot,'error'); word.error = current.error; }
      });
    } finally { controllers.delete(job.id); imageSnapshots.delete(job.id); }
  }
  function enqueueImage(id: string) {
    const result = store.mutate(data => {
      const word = data.words.find(w => w.id === id && !w.deletedAt); if (!word) throw new AppError('找不到单词。', 'NOT_FOUND', 404);
      const existing = data.jobs.find(j => j.wordId === id && ['queued','running'].includes(j.status)); if (existing) return { job: existing, run: false };
      if (data.jobs.filter(j => ['queued','running'].includes(j.status)).length >= 3) throw new AppError('已有 3 个图片任务，请稍后再试。', 'QUEUE_FULL', 429);
      const snapshot: ImageSnapshot = { term:word.term, meaning:word.meaning, partOfSpeech:word.partOfSpeech, pictureHint:word.pictureHint, assetStatus:word.assetStatus, interests:[...data.profile.interests], interestVersion:data.profile.interestVersion };
      const job: IllustrationJob = { id:randomUUID(), wordId:id, status:'queued', createdAt:store.clock().toISOString() };
      data.jobs.push(job); word.assetStatus='generating'; delete word.error; return { job, snapshot, run:true };
    });
    if (result.run && result.snapshot) {
      const snapshot=result.snapshot; imageSnapshots.set(result.job.id,snapshot);
      const pending = new Promise<void>(resolve => setImmediate(() => { void runImage(result.job,snapshot).then(resolve,resolve); }));
      imageRuns.set(result.job.id,pending);
      void pending.finally(() => imageRuns.delete(result.job.id));
    }
    return { job:result.job, done:imageRuns.get(result.job.id) ?? Promise.resolve() };
  }
  function cancelImageJob(id:string) {
    controllers.get(id)?.abort();
    store.mutate(data => {
      const job=data.jobs.find(j=>j.id===id);if(!job)throw new AppError('找不到图片任务。','NOT_FOUND',404);
      if(!['queued','running'].includes(job.status))return;
      job.status='cancelled';
      const word=data.words.find(w=>w.id===job.wordId),snapshot=imageSnapshots.get(id);
      if(word&&snapshot)restoreImageStatus(word,snapshot,'draft');else if(word?.assetStatus==='generating')word.assetStatus='draft';
    });
  }
  async function stopPackPreparation(packId: string) {
    if (!store.read().packs.some(pack => pack.id === packId && !pack.deletedAt)) throw new AppError('找不到词表。', 'NOT_FOUND', 404);
    await Promise.all([packAudio.cancel(packId), packImages.cancel(packId)]);
    if(store.read().packs.some(p=>p.id===packId&&!p.isSample&&!p.deletedAt))await packGames.cancel(packId);
    const ids = new Set(store.read().words.filter(word => word.packId === packId).map(word => word.id));
    const jobs = store.read().jobs.filter(job => ids.has(job.wordId) && ['queued', 'running'].includes(job.status));
    for (const job of jobs) cancelImageJob(job.id);
    await Promise.all(jobs.map(job => imageRuns.get(job.id)));
  }
  const packImages=createPackImageManager({store,
    runWord:async (id:string)=>{
      const pending=new AbortController();batchImageControllers.set(id,pending);
      try {
        // Cancel may arrive during the account check, before an illustration job exists.
        const services=await serviceStatus();
        if(pending.signal.aborted||closed)throw new AppError('图片准备已停止。','CANCELLED',409);
        if(!services.codex.configured)throw new AppError('请先连接现有 Codex 账号，再继续准备图片。','CODEX_LOGIN_REQUIRED',503);
        const queued=enqueueImage(id);await queued.done;
        return store.read().jobs.find(job=>job.id===queued.job.id)!;
      } finally { if(batchImageControllers.get(id)===pending)batchImageControllers.delete(id); }
    },
    cancelWord:(id:string)=>{batchImageControllers.get(id)?.abort();for(const job of store.read().jobs.filter(job=>job.wordId===id&&['queued','running'].includes(job.status)))cancelImageJob(job.id);},
  });
  const testMode = createTestMode(store, availableImage, options.challengeServices,localRuntime,practiceCoach);
  const observations=new WeakMap<Store,BusinessObservations>();
  const formal = { store, assessmentGrants, practiceRecordings, challenges };
  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '';
      if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) throw new AppError('仅允许本机访问。', 'HOST_FORBIDDEN', 403);
      const origin = req.headers.origin;
      const allowed = new Set([`http://${host}`, 'http://localhost:5173', 'http://127.0.0.1:5173', ...(process.env.DEV_WEB_ORIGIN ? [process.env.DEV_WEB_ORIGIN] : [])]);
      if (origin && allowed.has(origin)) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      if (!['GET', 'HEAD'].includes(req.method ?? 'GET')) {
        if ((origin && !allowed.has(origin)) || req.headers['sec-fetch-site'] === 'cross-site') throw new AppError('请求来源不被允许。', 'ORIGIN_FORBIDDEN', 403);
      }
      if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Playroom-Test'); res.writeHead(204); res.end(); return; }
      const url = new URL(req.url ?? '/', `http://${host}`);
      let route = url.pathname;
      if (route.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
      if (route === '/api/test-mode' && req.method === 'POST' && !req.headers['x-playroom-test']) {
        formal.assessmentGrants.require(req.headers.authorization);
        return json(res, testMode.enter());
      }
      const testing = route.startsWith('/api/test/');
      const token = typeof req.headers['x-playroom-test'] === 'string' ? req.headers['x-playroom-test'] : undefined;
      if (token && !testing) throw new AppError('测试请求必须使用独立测试入口。', 'TEST_MODE_ROUTE_REQUIRED', 403);
      const context = testing ? testMode.require(token) : undefined;
      if (testing) {
        route = '/api/' + route.slice('/api/test/'.length);
        if (route === '/api/exit' && req.method === 'POST') { testMode.exit(token!); return json(res, { ok: true }); }
        if (!allowedTestRoute(route, req.method ?? 'GET')) throw new AppError('请退出测试后，在家长空间管理共用词表、素材和设置。', 'TEST_MODE_READ_ONLY', 403);
      }
      const store = context?.store ?? formal.store;
      const assessmentGrants = context?.grants ?? formal.assessmentGrants;
      if(!testing&&route==='/api/illustration-review'){
        assessmentGrants.require(req.headers.authorization);
        if(req.method==='GET')return json(res,illustrationReview(store.read(),rootDir,dataDir));
        if(req.method==='POST'){
          const body=await readJson(req,65536);
          return json(res,store.mutate(data=>approveIllustrations(data,rootDir,dataDir,body,store.clock())));
        }
      }
      const practiceRecordings = context?.recordings ?? formal.practiceRecordings;
      const challenges = context?.challenges ?? formal.challenges;
      const readiness=async()=>{
        const data=store.read(),enabled=new Set(data.packs.filter(pack=>pack.enabled&&!pack.isSample&&!pack.deletedAt).map(pack=>pack.id));
        const rows=await Promise.all(data.words.filter(word=>enabled.has(word.packId)&&!word.deletedAt&&word.assetStatus==='approved'&&word.imageUrl!=='/assets/placeholder.svg'&&availableImage(word.imageUrl)).map(async word=>{
          try{const file=await integration.getCachedSpeech({text:word.term,locale:'en-US',tone:'clear',dataDir});return file&&toMediaUrl(file)?{id:word.id,snapshot:JSON.stringify(word)}:undefined;}catch{return undefined;}
        }));
        const current=store.read(),packs=new Set(current.packs.filter(pack=>pack.enabled&&!pack.isSample&&!pack.deletedAt).map(pack=>pack.id));
        return rows.flatMap(row=>row&&current.words.some(word=>word.id===row.id&&packs.has(word.packId)&&JSON.stringify(word)===row.snapshot)?[row.id]:[]);
      };
      const state = async (waitForServices=true) => {
        const checking=serviceStatus();
        const learningReadyWordIds=await readiness();
        const integrations=waitForServices?await checking:status;
        const mode=testing?'test' as const:'child' as const;
        return {...store.state(integrations),learningReadyWordIds,learningMode:mode,
          study:studyEnabled?studyRuntimeState(store.read(),learningReadyWordIds,store.clock(),mode):undefined};
      };
      const exerciseState = () => {
        if(url.searchParams.get('view')!=='play')return state();
        const view=store.state(status,'play');
        practiceRecordings.prepareUpcoming(view.activeSession);
        return {...view,learningMode:testing?'test' as const:'child' as const};
      };
      if(route.startsWith('/api/study')&&!studyEnabled)throw new AppError('学习入口已切回兼容执行，现有记录仍保留。','STUDY_DISABLED',409);
      if(route==='/api/study'&&req.method==='GET')return json(res,(await state()).study);
      if(route==='/api/study/save'&&req.method==='POST'){
        const target=store.saveStudyPosition(await readJson(req,4096),testing?'test':'child');return json(res,{target,state:await state()});
      }
      if(route==='/api/screen-time'&&req.method==='GET')return json(res,store.screenTime.view());
      if(route==='/api/animation/watch'&&req.method==='POST'){
        const body=await readJson(req,1024);
        if(!body||Object.keys(body).some(key=>!['clientId','companionId','action'].includes(key))||typeof body.clientId!=='string'
          ||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(body.clientId)
          ||(body.action!=='start'&&body.action!=='renew'&&body.action!=='stop')||typeof body.companionId!=='string')throw new AppError('动画请求无效。');
        if(body.action!=='stop'){
          if(store.screenTime.view().breakUntil)throw new AppError('现在是眼睛休息时间。','SCREEN_REST_REQUIRED',423);
          const rewards=companionUnlockSummary(store.read().companionRewards);
          if(!rewards.animationUnlockedIds.some(id=>id===body.companionId))throw new AppError('这位伙伴的动画还没有解锁。','ANIMATION_LOCKED',403);
        }
        return json(res,animationWatch(store.db,store.clock(),body.clientId,body.action));
      }
      if(route==='/api/screen-time'&&req.method==='POST'){
        const body=await readJson(req,1024);
        if(Object.keys(body).some(key=>!['clientId','active'].includes(key))||typeof body.clientId!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(body.clientId)||typeof body.active!=='boolean')throw new AppError('用屏状态无效。');
        return json(res,store.screenTime.heartbeat(body.clientId,body.active));
      }
      if(route==='/api/screen-time/unlock'&&req.method==='POST'){
        assessmentGrants.require(req.headers.authorization);return json(res,store.screenTime.unlock());
      }
      const childAction=req.method==='POST'&&['/api/study/start','/api/sentence-study','/api/session/start','/api/session/activity','/api/session/assessment-practice','/api/session/review-support','/api/attempts','/api/assessments','/api/speech/tts','/api/speech/tts/stream'].includes(route)
        ||req.method==='POST'&&/^\/api\/assessments\/[^/]+\/(responses|actions|retry-questions)$/.test(route)
        ||req.method==='PATCH'&&route==='/api/session';
      if(childAction&&store.screenTime.view().breakUntil){
        if(req.headers.authorization)assessmentGrants.require(req.headers.authorization);
        else throw new AppError('已经连续用屏15分钟，请休息5分钟，或请家长验证后继续。','SCREEN_REST_REQUIRED',423);
      }
      if(route==='/api/study/start'&&req.method==='POST'){
        const body=await readJson(req,4096),ready=await readiness();
        const target=store.startStudy(body,ready,testing?'test':'child');
        const updated=await state();
        if(target.kind==='learning')practiceRecordings.prepareUpcoming(updated.activeSession);
        return json(res,{target,state:updated});
      }
      const business=()=>{let instance=observations.get(store);if(!instance){instance=new BusinessObservations(store,testing?'test':options.observationAudience??'child');observations.set(store,instance);}return instance;};
      if(route.startsWith('/api/business')){
        if(req.method==='POST'&&route==='/api/business/events')return json(res,business().events(await readJson(req,24000)));
        assessmentGrants.require(req.headers.authorization);
        if(req.method==='GET'&&route==='/api/business')return json(res,business().view());
        if(req.method==='GET'&&route==='/api/business/export'){res.setHeader('Content-Disposition','attachment; filename="private-business-observations.json"');return json(res,business().export());}
        if(req.method==='POST'&&route==='/api/business/opportunities')return json(res,business().opportunity(await readJson(req,4096)));
        if(req.method==='POST'&&route==='/api/business/efforts')return json(res,business().effort(await readJson(req,4096),await readiness()));
        if(req.method==='POST'&&route==='/api/business/probes')return json(res,business().probe(await readJson(req,16000)));
        throw new AppError('没有这个观察操作。','NOT_FOUND',404);
      }
      if (req.method === 'GET' && route === '/api/health') return json(res, { ok: true, app: 'little-word-playroom', status: 'ok', local: true });
      if (req.method === 'GET' && route === '/api/parent-gate') return json(res, parentGate.status());
      if (req.method === 'POST' && route === '/api/parent-gate') return json(res, { ...parentGate.setup((await readJson(req, 1024)).pin), assessmentGrant: assessmentGrants.issue() });
      if (req.method === 'POST' && route === '/api/parent-gate/unlock') return json(res, { ...parentGate.unlock((await readJson(req, 1024)).pin), assessmentGrant: assessmentGrants.issue() });
      if (req.method === 'POST' && route === '/api/parent-gate/assessment/revoke') { assessmentGrants.revoke(req.headers.authorization); return json(res, { ok: true }); }
      if (req.method === 'PATCH' && route === '/api/parent-gate/pin') {
        const body = await readJson(req, 1024);
        const changed = parentGate.change(body.currentPin, body.pin); assessmentGrants.clear(); return json(res, changed);
      }
      const assessmentMatch = route.match(/^\/api\/assessments\/([^/]+)(?:\/(actions|responses|recordings|prepare-recognition|submit|review|retry|retry-questions|audio|listening|recognition|live-feedback|result-audio))?$/);
      if (route === '/api/assessments' || assessmentMatch) {
        if (req.method === 'POST' && route === '/api/assessments') {
          const body = await readJson(req, 4096);
          if (body.workflow === 'parent') assessmentGrants.require(req.headers.authorization);
          return json(res,store.createSystemAssessment(body));
        }
        const id = assessmentMatch ? decodeURIComponent(assessmentMatch[1]) : '';
        const session = store.read().assessments?.find(session => session.id === id);
        if (!session) throw new AppError('找不到这轮测试。', 'NOT_FOUND', 404);
        const operation = assessmentMatch?.[2];
        if (session.workflow !== 'recorded' || ['review','audio','listening'].includes(operation??'') || operation==='retry'&&!session.oralScoring) assessmentGrants.require(req.headers.authorization);
        if (req.method === 'GET' && assessmentMatch && !assessmentMatch[2]) {
          return json(res, session);
        }
        if (req.method === 'POST' && operation === 'actions') return json(res, store.assessmentAction(id, await readJson(req, 4096), availableImage));
        if (req.method === 'POST' && operation === 'responses') return json(res, challenges.respond(id, await readJson(req, 4096)));
        if(req.method==='POST'&&operation==='prepare-recognition'){challenges.prepareRecognition(session);return json(res,{ok:true});}
        if (req.method === 'POST' && operation === 'recordings') {
          if (req.headers['content-type'] !== 'audio/wav') throw new AppError('录音必须是 WAV。');
          const version = Number(url.searchParams.get('version'));
          if (!url.searchParams.has('version') || !Number.isSafeInteger(version) || version < 0) throw new AppError('录音版本无效。');
          const cueVersion=url.searchParams.has('cueVersion')?Number(url.searchParams.get('cueVersion')):undefined;
          if(cueVersion!==undefined&&cueVersion!==1&&cueVersion!==2)throw new AppError('测试题面版本无效。');
          return json(res, challenges.upload(id, url.searchParams.get('itemId') ?? '', version, await readBody(req, 640044),cueVersion));
        }
        if (req.method === 'POST' && operation === 'submit') return json(res, challenges.submit(id));
        if (req.method === 'POST' && operation === 'review') return json(res, challenges.review(id, await readJson(req, 12000)));
        if (req.method === 'POST' && operation === 'retry') return json(res, challenges.retry(id));
        if (req.method === 'POST' && operation === 'retry-questions') {
          const body=await readJson(req,1024);
          if(Object.keys(body).some(key=>key!=='scope')||body.scope!==undefined&&body.scope!=='meaning')throw new AppError('补答范围无效。');
          return json(res,challenges.retryQuestions(id,body.scope==='meaning'));
        }
        if(operation==='listening'&&req.method==='GET'){res.setHeader('Cache-Control','no-store');return json(res,challenges.listening(id));}
        if(operation==='listening'&&req.method==='POST'){res.setHeader('Cache-Control','no-store');return json(res,challenges.saveListening(id,await readJson(req,2048)));}
        if(operation==='live-feedback'&&req.method==='GET'){res.setHeader('Cache-Control','no-store');return json(res,challenges.liveFeedback(session));}
        if(operation==='recognition'&&req.method==='GET'){
          res.setHeader('Cache-Control','no-store');
          // Older open results pages only know the general "confirmed" reason.
          return json(res,challenges.recognition(id).map(row=>['near-pronunciation','same-pronunciation','are-in-context','single-clear-match'].includes(row.reason)
            ? {...row,reason:'confirmed',detailReason:row.reason} : row));
        }
        if (req.method === 'GET' && (operation === 'audio' || operation === 'result-audio')) {
          if(operation==='result-audio'&&((origin&&!allowed.has(origin))||req.headers['sec-fetch-site']==='cross-site')){
            throw new AppError('请求来源不被允许。','ORIGIN_FORBIDDEN',403);
          }
          const itemId=url.searchParams.get('itemId')??'';
          const audio=operation==='result-audio'?challenges.resultAudio(session,itemId):challenges.audio(id,itemId);
          res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':audio.length,'Cache-Control':'no-store'});
          res.end(audio);
          return;
        }
        throw new AppError('不支持该测试操作。', 'METHOD_NOT_ALLOWED', 405);
      }
      if(req.method==='POST'&&route==='/api/sentence-study'){const body=await readJson(req,4096);if(body.action==='demonstrate'&&body.source==='audio'){const word=store.read().words.find(w=>w.id===body.wordId);const lesson=word&&sentenceLesson(word);if(!lesson||!await integration.getCachedSpeech({text:lesson.full,locale:'en-US',tone:'clear',dataDir}))throw new AppError('短句发音尚未准备好，请大人带着读。','AUDIO_CACHE_MISSING',409);}return json(res,store.sentenceStudy(body));}
      if (req.method === 'GET' && route === '/api/state') return json(res, url.searchParams.get('view')==='learning' ? await state(false) : await exerciseState());
      if (req.method === 'GET' && route === '/api/integrations/status') return json(res,await serviceStatus());
      if (req.method === 'POST' && route === '/api/lesson-plan') {
        assessmentGrants.require(req.headers.authorization);
        store.saveLessonPlan(await readJson(req, 100000), availableImage); return json(res, await state());
      }
      if (req.method === 'POST' && route === '/api/session/upgrade-experience') { const input=await readJson(req,4096),data=store.read(),session=data.sessions.find(s=>s.id===input.sessionId);const readyMaterialKeys=await readyGameMaterialKeys(data.words,data.words.filter(w=>session?.wordIds.includes(w.id)),availableImage,async cue=>!!await integration.getCachedSpeech({...cue,tone:'clear',dataDir}));store.upgradeExperience(input,{...options.learningGames,readyMaterialKeys});return json(res,await state()); }
      if (req.method === 'POST' && route === '/api/session/end') {
        const input=await readJson(req,4096),data=store.read(),saved=data.sessions.find(s=>s.id===input.sessionId);
        const ids=saved?.packGame?.scopeWordIds??saved?.wordIds??[];
        const readyMaterialKeys=input.action==='restart'?await readyGameMaterialKeys(data.words,data.words.filter(w=>ids.includes(w.id)),availableImage,async cue=>!!await integration.getCachedSpeech({...cue,tone:'clear',dataDir})):[];
        const session = store.manageSession(input,{...options.learningGames,readyMaterialKeys}); return json(res, { session, state: await state() });
      }
      if(route==='/api/practice-recordings'||/^\/api\/practice-recordings\/[^/]+\/(audio|feedback)$/.test(route)){
        const target=url.searchParams.has('sessionId')?{sessionId:url.searchParams.get('sessionId')??'',activityId:url.searchParams.get('activityId')??'',...(url.searchParams.has('planVersion')?{planVersion:Number(url.searchParams.get('planVersion')) as 1|2|3}:{})}:undefined;
        if(!target||req.headers.authorization)assessmentGrants.require(req.headers.authorization);
        if(req.method==='GET'&&route==='/api/practice-recordings')return json(res,practiceRecordings.list(target,url.searchParams.get('prepare')==='1'));
        if(req.method==='GET'&&target&&route.endsWith('/feedback'))return json(res,await practiceRecordings.feedback(target,route.split('/')[3]));
        if(req.method==='POST'&&route==='/api/practice-recordings'&&target){
          if(req.headers['content-type']!=='audio/wav')throw new AppError('请上传本机录制的WAV声音。');
          return json(res,practiceRecordings.upload(target,url.searchParams.get('takeId')??'',await readBody(req,640044)));
        }
        if(req.method==='GET'&&route.endsWith('/audio')){const audio=practiceRecordings.audio(decodeURIComponent(route.split('/')[3]),target);res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':audio.length});res.end(audio);return;}
        throw new AppError('不支持该录音操作。','METHOD_NOT_ALLOWED',405);
      }
      if (!chatEnabled && route.startsWith('/api/chat/')) {
        if (req.method === 'GET' && route === '/api/chat/status') return json(res, disabledChat);
        throw new AppError('当前聊天已关闭，请直接学习单词。', 'CHAT_DISABLED', 409);
      }
      if (req.method === 'GET' && route === '/api/chat/status') return json(res, await dialogue.status());
      if(req.method==='POST'&&(route==='/api/chat/prepare'||route==='/api/chat/prepare/cancel')){
        const body=await readJson(req,1024);
        if(typeof body.preparationId!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(body.preparationId)||Object.keys(body).some(key=>!['preparationId','conversationId'].includes(key))||body.conversationId!==undefined&&(typeof body.conversationId!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(body.conversationId)))throw new AppError('对话准备编号无效。');
        const id=body.preparationId;
        if(route.endsWith('/cancel')){await releasePreparation(id);return json(res,{ok:true});}
        if(closed||chatController||cancelledPreparations.has(id)||!dialogue.prepareTurn)return json(res,{prepared:false});
        if(preparationLease?.id===id){await preparationLease.pending;return json(res,{prepared:preparationLease?.id===id});}
        await releasePreparation();
        if(closed||chatController||cancelledPreparations.has(id)||preparationLease)return json(res,{prepared:false});
        const lease={id,timer:setTimeout(()=>{void releasePreparation(id).catch(()=>{});},60000),pending:Promise.resolve()};lease.timer.unref();preparationLease=lease;
        lease.pending=dialogue.prepareTurn(body.conversationId as string|undefined);
        try{await lease.pending;return json(res,{prepared:preparationLease===lease});}
        catch(error){if(preparationLease===lease)claimPreparation();throw error;}
      }
      if (req.method === 'POST' && route === '/api/chat/cancel') { chatController?.abort(); await releasePreparation(); await dialogue.cancel(); statusTime = 0; return json(res, { ok: true }); }
      if (req.method === 'POST' && route === '/api/chat/reset') { chatController?.abort(); claimPreparation(); await dialogue.reset(); statusTime = 0; return json(res, { ok: true }); }
      if (req.method === 'POST' && route === '/api/chat/turn') {
        const input = validateChatRequest(await readJson(req, 8_192));
        if (chatController) throw new AppError('小栗还在想上一句话，可以先点停止。', 'CODEX_BUSY', 409);
        const data = store.read();
        if (input.context.wordId && !data.words.some(w => w.id === input.context.wordId && w.assetStatus === 'approved')) throw new AppError('当前单词没有准备好。');
        const controller = new AbortController(); chatController = controller;
        claimPreparation(); // The real turn takes ownership of an in-flight restoration, without cancelling it.
        let done = false;
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.flushHeaders();
        const event = (value: ChatStreamEvent) => { if (!res.destroyed && !res.writableEnded) res.write(`data: ${JSON.stringify(value)}\n\n`); };
        const heartbeat = setInterval(() => { if (!res.destroyed && !res.writableEnded) res.write(': keepalive\n\n'); }, 10_000);
        res.on('close', () => { if (!done) controller.abort(); });
        try {
          const result = await dialogue.turn({ ...input, profile: data.profile, words: data.words.filter(w => w.assetStatus === 'approved' && data.packs.some(p => p.id === w.packId && p.enabled)) }, { signal: controller.signal, onStatus: stage => event({ type: 'status', stage }),onTiming:options.diagnostics?timing=>event({type:'timing',phase:timing.phase,elapsedMs:Math.round(timing.elapsedMs)}):undefined });
          if (!controller.signal.aborted) event({ type: 'reply', conversationId: result.conversationId, reply: validateChatReply(result.reply, input.message) });
        } catch (error) {
          if (!controller.signal.aborted) event({ type: 'error', code: String((error as {code?:string})?.code ?? 'CODEX_UNAVAILABLE'), message: publicMessage(error) });
        } finally {
          done = true; clearInterval(heartbeat); statusTime = 0;
          if (chatController === controller) chatController = undefined;
          event({ type: 'done' }); res.end();
        }
        return;
      }
      if (req.method === 'GET' && route === '/api/jobs') return json(res, { jobs: store.read().jobs });
      if (req.method === 'GET' && route === '/api/backup') { res.setHeader('Content-Disposition', 'attachment; filename="word-playroom-backup.json"'); return json(res, store.exportBackup()); }
      if (req.method === 'POST' && route === '/api/speech/stt') {
        const audio = await readBody(req, 4_000_000), seconds = validateWav(audio), locale = url.searchParams.get('locale') ?? 'zh-CN';
        if (!['zh-CN','en-US'].includes(locale)) throw new AppError('仅支持中文或英文识别。');
        const services = await serviceStatus(), configured = (services.stt ?? services.speech).configured;
        const charge = store.reserve('stt', configured ? integration.estimateSttCost(seconds) : 0, configured ? seconds : 0);
        const result = await integration.transcribeSpeech({ audio, locale: locale as 'zh-CN' | 'en-US' }); store.settle(charge, result.costCny);
        return json(res, { transcript: result.transcript, status: result.status, message: result.message });
      }
      if (req.method === 'POST' && (route === '/api/speech/tts' || route === '/api/speech/tts/stream')) {
        const streamed=route.endsWith('/stream');
        const body = await readJson(req);
        if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > 1000 || !['zh-CN','en-US'].includes(String(body.locale))) throw new AppError('语音文字或语言无效，最多 500 个字符。');
        if (body.rate !== undefined && (typeof body.rate !== 'number' || body.rate < 0.5 || body.rate > 1.5)) throw new AppError('朗读速度需要在 0.5–1.5 之间。');
        validateTtsInput({ text:body.text, locale:body.locale as 'zh-CN'|'en-US', rate:body.rate as number|undefined });
        if (body.tone !== undefined && !['curious','cheerful','gentle','excited','clear'].includes(String(body.tone))) throw new AppError('语音风格无效。');
        const ttsController = new AbortController();
        ttsControllers.add(ttsController);
        const cancelTts = () => { if (!res.writableEnded) ttsController.abort(); };
        res.on('close', cancelTts);
        try{
          const teachingWord=body.locale==='en-US'&&(body.teachingWord===true||
            body.cacheOnly===true&&store.read().words.some(word=>!word.deletedAt&&word.term===body.text));
          const ttsInput = { text: body.text, locale: body.locale as 'zh-CN' | 'en-US', rate: body.rate as number | undefined, tone: body.tone as VoiceTone | undefined, dataDir,signal:ttsController.signal,freeOnly:body.locale==='zh-CN'||teachingWord,teachingWord };
          const units=spokenText(ttsInput.text,ttsInput).length;
          const nova = integration.ttsStatus(ttsInput).provider === 'nova';
          const cached = await integration.getCachedSpeech(ttsInput);
          if(ttsController.signal.aborted||closed)throw new AppError('朗读已停止。','CANCELLED',409);
          if(cached){
            const mediaUrl=toMediaUrl(cached);
            if(!streamed)return json(res, { audioUrl: mediaUrl, mode: 'api', cached: true, ...(nova ? { preset: 'nova' } : {}) });
            res.writeHead(200,{'Content-Type':'audio/mpeg','X-TTS-Cached':'true','X-TTS-Mode':'api','Content-Length':statSync(cached).size,'Cache-Control':'no-store'});
            await pipeline(createReadStream(cached),res,{signal:ttsController.signal});return;
          }
          if (nova) throw new AppError('这段 Nova 发音还没准备好，可以请家长备课后再听。', 'NOVA_AUDIO_PENDING', 409);
          if(teachingWord&&body.cacheOnly===true)throw new AppError('这个词的教学示范音还没准备好。','AUDIO_CACHE_MISSING',409);
          if (body.cacheOnly === true) throw new AppError('这个单词的缓存发音暂不可用，可以跳过后继续。', 'AUDIO_CACHE_MISSING', 409);
          const services = await serviceStatus(), output = services.tts ?? services.speech;
          const selectedTts = teachingWord || output.provider === 'nova' ? integration.ttsStatus(ttsInput) : output;
          const configured = selectedTts.configured;
          if(ttsController.signal.aborted||closed)throw new AppError('朗读已停止。','CANCELLED',409);
          if(streamed){
            if(!configured)throw new AppError('云端朗读尚未配置完整，可以使用本机朗读。','SPEECH_STREAM_UNAVAILABLE',503);
            let charge:string|undefined;
            const audio=await integration.streamSpeech({...ttsInput,beforeRequest:()=>{if(ttsController.signal.aborted||closed)throw new AppError('朗读已停止。','CANCELLED',409);charge=store.reserve('tts',integration.estimateTtsCost(ttsInput.text,ttsInput),units);}});
            try{
              if(ttsController.signal.aborted||closed)throw new AppError('朗读已停止。','CANCELLED',409);
              if(audio.contentType!=='audio/mpeg')throw new AppError('语音流格式无效。','SPEECH_INVALID_RESPONSE',502);
              res.writeHead(200,{'Content-Type':'audio/mpeg','X-TTS-Cached':String(audio.cached),'X-TTS-Mode':'api','Cache-Control':'no-store','X-Accel-Buffering':'no'});
              res.flushHeaders();
              await pipeline(Readable.from(audio.stream),res,{signal:ttsController.signal,end:false});
              const result=await audio.completed;
              if(charge&&!closed)store.settle(charge,result.costCny,units);
              res.end();return;
            }catch(error){audio.cancel();if(res.headersSent)res.destroy();throw error;}
          }
          // ElevenLabs arbitrates stream and file callers in one in-flight map. Reserve only for its actual request owner.
          let charge:string|undefined;
          const reserve=()=>{if(ttsController.signal.aborted||closed)throw new AppError('朗读已停止。','CANCELLED',409);charge=store.reserve('tts',configured?integration.estimateTtsCost(ttsInput.text,ttsInput):0,configured?units:0);};
          if(selectedTts.provider!=='elevenlabs')reserve();
          const result = await integration.synthesizeSpeech({...ttsInput,...(selectedTts.provider==='elevenlabs'?{beforeRequest:reserve}:{})});
          if(charge&&!closed)store.settle(charge, result.costCny, result.mode === 'local' ? 0 : units);
          return json(res, { audioUrl: result.filePath ? toMediaUrl(result.filePath) : undefined, mode: result.mode, cached: result.cached, message: result.message });
        }finally{res.off('close',cancelTts);ttsControllers.delete(ttsController);}
      }
      if (req.method === 'POST' && route === '/api/integrations/codex/connect') { const result = await integration.beginCodexLogin(); statusTime = 0; return json(res, result); }
      if (req.method === 'POST' && route === '/api/import/preview') return json(res, parseImport((await readJson(req)).text));
      if (req.method === 'POST' && route === '/api/import/enrich') { const body = await readJson(req); return json(res, imports.start(body.text, body.rows, body.onlyTerms), 202); }
      const importMatch = route.match(/^\/api\/import\/enrich\/([^/]+)(\/cancel)?$/);
      if (importMatch) {
        const id = decodeURIComponent(importMatch[1]);
        if (req.method === 'GET' && !importMatch[2]) return json(res, imports.get(id));
        if (req.method === 'POST' && importMatch[2]) return json(res, await imports.cancel(id));
      }
      if (req.method === 'POST' && route === '/api/profile') { store.updateProfile(await readJson(req)); return json(res, await state()); }
      if (req.method === 'PATCH' && route === '/api/settings') { store.updateSettings(await readJson(req)); return json(res, await state()); }
      if (req.method === 'POST' && route === '/api/packs') {
        const body = await readJson(req);
        if (body.requireEnriched === true && (!Array.isArray(body.rows) || !body.rows.length || body.rows.some(row => !row || typeof row.meaning !== 'string' || !isEnrichedRow(row)))) throw new AppError('请先补全并确认每个词的中文、词性和配图思路。', 'VOCABULARY_INCOMPLETE');
        if (body.imageTheme !== undefined && body.imageTheme !== visualTheme.id) throw new AppError('图片主题已经更新，请刷新后重新确认。', 'IMAGE_THEME_CHANGED', 409);
        const pack = store.createPack(body.title, body.rows, visualTheme.wordArtId);
        // Confirmation saves the pack even if preparation cannot start. GET audio exposes actual cache readiness.
        try { await packAudio.start(pack.id); } catch { /* Another pack or unavailable service never rolls back confirmed rows. */ }
        packImages.start(pack.id);
        return json(res, await state());
      }
      const packImageMatch=route.match(/^\/api\/packs\/([^/]+)\/images(?:\/(cancel|approve))?$/);
      if(packImageMatch){
        const id=decodeURIComponent(packImageMatch[1]),action=packImageMatch[2];
        if(req.method==='GET'&&!action)return json(res,packImages.getStatus(id));
        if(req.method==='POST'){
          if(action==='approve'){
            const body=await readJson(req),pack=store.read().packs.find(pack=>pack.id===id);
            if(pack?.enabled&&!pack.isSample&&Array.isArray(body.selections)){
              const audio=await packAudio.getStatus(id);
              if(body.selections.some(item=>!item||typeof item.wordId!=='string'||!audio.words.find(word=>word.wordId===item.wordId)?.cached))throw new AppError('请先补齐所选单词的发音，再交给孩子学习。','PACK_AUDIO_PENDING');
            }
            store.reviewPackImages(id,body.selections,availableImage);return json(res,await state());
          }
          return json(res,action==='cancel'?await packImages.cancel(id):packImages.start(id));
        }
      }
      const packGameAudioMatch=route.match(/^\/api\/packs\/([^/]+)\/game-audio(\/cancel)?$/);
      if(packGameAudioMatch){
        const id=decodeURIComponent(packGameAudioMatch[1]);
        if(req.method==='GET'&&!packGameAudioMatch[2])return json(res,await packGames.getStatus(id));
        if(req.method==='POST'){assessmentGrants.require(req.headers.authorization);return json(res,packGameAudioMatch[2]?await packGames.cancel(id):await packGames.start(id));}
      }
      const packAudioMatch = route.match(/^\/api\/packs\/([^/]+)\/audio(\/cancel)?$/);
      if (packAudioMatch) {
        const id = decodeURIComponent(packAudioMatch[1]);
        if (req.method === 'GET' && !packAudioMatch[2]) return json(res, await packAudio.getStatus(id));
        if (req.method === 'POST') return json(res, packAudioMatch[2] ? await packAudio.cancel(id) : await packAudio.start(id));
      }
      const packMatch = route.match(/^\/api\/packs\/([^/]+)$/);
      if (req.method === 'DELETE' && packMatch) {
        const id = decodeURIComponent(packMatch[1]);
        await stopPackPreparation(id); store.deletePack(id); return json(res, await state());
      }
      if (req.method === 'PATCH' && packMatch) {
        const id = decodeURIComponent(packMatch[1]), body = await readJson(req);
        if(body.prepareGames!==undefined){if(body.prepareGames!==true||body.enabled!==true)throw new AppError('游戏准备请求无效。');assessmentGrants.require(req.headers.authorization);}
        if (body.rows !== undefined || body.title !== undefined) {
          if (body.enabled !== undefined) throw new AppError('请先保存词表，再单独确认交给孩子学习。');
          await stopPackPreparation(id); store.updatePack(id, body); return json(res, await state());
        }
        if (body.enabled === true) {
          const pack = store.read().packs.find(item => item.id === id && !item.deletedAt);
          if (!pack) throw new AppError('找不到词表。', 'NOT_FOUND', 404);
          if (!pack.isSample) {
            const words = store.read().words.filter(word => word.packId === id && !word.deletedAt && word.assetStatus === 'approved');
            if (!words.length) throw new AppError('请先准备并确认至少一张单词图片。', 'PACK_IMAGES_PENDING');
            const audio = await packAudio.getStatus(id);
            if (words.some(word => !audio.words.some(item => item.wordId === word.id && item.cached))) throw new AppError('可学习单词的发音还没有缓存好，请先补齐发音。', 'PACK_AUDIO_PENDING');
          }
        }
        store.enablePack(id, body.enabled);
        if(body.prepareGames===true)await packGames.start(id);
        return json(res, await state());
      }
      const materialMatch=route.match(/^\/api\/words\/([^/]+)\/game-materials\/([^/]+)(?:\/(prepare))?$/);
      if(req.method==='POST'&&materialMatch){
        assessmentGrants.require(req.headers.authorization);
        const body=await readJson(req,60000),kind=decodeURIComponent(materialMatch[2]);
        if(body.approve!==true||!validGameMaterial(kind,body.material))throw new AppError('请先预览素材并确认审核。');
        const cues=materialCues(body.material);
        if(kind==='cloze'||kind==='sentence-repair'){const word=store.read().words.find(w=>w.id===decodeURIComponent(materialMatch[1])),material=body.material;if(!word)throw new AppError('找不到单词。');cues.push({text:material.sentence!.map((v,i)=>i===material.blank?word.term:v).join(' '),locale:'en-US'});}
        if(materialMatch[3]==='prepare'){
          const material=body.material,word=store.read().words.find(w=>w.id===decodeURIComponent(materialMatch[1]));
          if(!word||material.wordVersion!==(word.learningVersion??0)||!material.wordIds.includes(word.id)||material.tiles.some(t=>t.imageUrl&&!availableImage(t.imageUrl))||material.wordIds.some(id=>!store.read().words.some(w=>w.id===id&&(w.learningVersion??0)===material.wordVersions[id]&&w.assetStatus==='approved')))throw new AppError('素材或词义已经变化，请重新预览。','GAME_MATERIAL_STALE',409);
          const controller=new AbortController();ttsControllers.add(controller);const cancel=()=>{if(!res.writableEnded)controller.abort();};res.on('close',cancel);
          try{
            const check=()=>{const data=store.read(),current=data.words.find(w=>w.id===word.id);if(closed||!current||current.imageUrl!==word.imageUrl||current.meaning!==word.meaning||current.term!==word.term||material.wordIds.some(id=>!data.words.some(w=>w.id===id&&(w.learningVersion??0)===material.wordVersions[id]&&w.assetStatus==='approved')))throw new AppError('素材已经变化或准备已停止。','GAME_MATERIAL_STALE',409);};
            const verified=(await serviceStatus()).tts??{configured:false,available:false,status:'unavailable',detail:'朗读尚未配置'};
            await prepareGameAudio({word,kind,material,integration:{...integration,ttsStatus: input => input && verified.provider === 'nova' ? integration.ttsStatus(input) : verified},store,dataDir,signal:controller.signal,check});
            return json(res,{ready:true});
          }finally{res.off('close',cancel);ttsControllers.delete(controller);}
        }
        for(const cue of cues)if(!await integration.getCachedSpeech({...cue,tone:'clear',dataDir}))throw new AppError('讲解或题目音频尚未缓存；先完成备课再确认。','GAME_MATERIAL_AUDIO_PENDING',409);
        store.approveGameMaterial(decodeURIComponent(materialMatch[1]),kind,body.material,availableImage);return json(res,await state());
      }
      const wordMatch = route.match(/^\/api\/words\/([^/]+)$/);
      if (req.method === 'DELETE' && wordMatch) {
        const id = decodeURIComponent(wordMatch[1]), word = store.read().words.find(word => word.id === id && !word.deletedAt);
        if (!word) throw new AppError('找不到单词。', 'NOT_FOUND', 404);
        await stopPackPreparation(word.packId); store.deleteWord(id); return json(res, await state());
      }
      if (req.method === 'PATCH' && wordMatch) {
        const id = decodeURIComponent(wordMatch[1]), body = await readJson(req), data = store.read();
        const word = data.words.find(item => item.id === id), pack = data.packs.find(item => item.id === word?.packId);
        if (body.assetStatus === 'approved' && word && pack?.enabled && !pack.isSample) {
          if (['term','meaning','partOfSpeech','pictureHint'].some(key => body[key] !== undefined && body[key] !== word[key as keyof Word])) throw new AppError('请先保存新词义、词性或配图说明，再准备并确认新图片。', 'PACK_AUDIO_PENDING');
          const audio = await packAudio.getStatus(pack.id);
          if (!audio.words.find(item => item.wordId === id)?.cached) throw new AppError('请先为这个单词补齐发音，再交给孩子学习。', 'PACK_AUDIO_PENDING');
        }
        store.updateWord(id, body, availableImage); return json(res, await state());
      }
      const imageMatch = route.match(/^\/api\/words\/([^/]+)\/illustrate$/);
      if (req.method === 'POST' && imageMatch) {
        return json(res,enqueueImage(decodeURIComponent(imageMatch[1])).job,202);
      }
      const cancelMatch = route.match(/^\/api\/jobs\/([^/]+)\/cancel$/);
      if (req.method === 'POST' && cancelMatch) {
        cancelImageJob(decodeURIComponent(cancelMatch[1]));
        return json(res, { jobs: store.read().jobs });
      }
      if (req.method === 'GET' && route === '/api/pack-games') {
        const data=store.read(),packId=url.searchParams.get('packId');
        const pack=data.packs.find(pack=>pack.id===packId&&pack.enabled&&!pack.deletedAt&&!pack.isSample);
        if(!pack)throw new AppError('这本词表还没有交给孩子学习。','SESSION_WORDS',409);
        const entry=url.searchParams.get('entry');if(entry!==null&&entry!=='review')throw new AppError('玩法入口无效。');
        const words=(entry==='review'?learnedReviewWords(data,store.clock()):data.words).filter(word=>word.packId===pack.id&&word.assetStatus==='approved'&&!word.deletedAt);
        const readyMaterialKeys=await readyGameMaterialKeys(data.words,words,availableImage,async cue=>!!await integration.getCachedSpeech({...cue,tone:'clear',dataDir}));
        const allowedKinds=options.learningGames?.allowedKinds ?? gameRegistry.map(game=>game.kind);
        return json(res,packGameCatalogue(words,{familyEnabled:data.settings.familyGamesEnabled===true,contextEnabled:data.settings.contextGamesEnabled===true,...options.learningGames,readyMaterialKeys,
          allowedKinds:allowedKinds.filter(kind=>data.settings.spellingEnabled||gameRegistry.find(game=>game.kind===kind)?.step!=='spell')}));
      }
      if (req.method === 'POST' && route === '/api/session/start') {
        const input=await readJson(req,1_000_000,true),readyWordIds=await readiness(),data=store.read(),daily=input.entry==='learn'||input.entry==='review'?entryRecommendation({...data,learningReadyWordIds:readyWordIds,settings:{...data.settings,learningStrategy:input.strategy==='classic'?'classic':input.strategy==='memory-loop'?'memory-loop':data.settings.learningStrategy??'memory-loop'}},input.entry,store.clock()):dailyLearningPlan(data,store.clock()),ids=input.mode==='lesson'&&data.lessonPlan?lessonSegment(data.lessonPlan,data).tasks.map(t=>t.wordId):Array.isArray(input.wordIds)?input.wordIds:(daily.tasks.length||input.entry?daily.tasks:supplementalLearningPlan(data,store.clock()).tasks).map(t=>t.wordId);
        const readyMaterialKeys=await readyGameMaterialKeys(data.words,data.words.filter(w=>ids.includes(w.id)),availableImage,async cue=>!!await integration.getCachedSpeech({...cue,tone:'clear',dataDir}));
        if(input.entry&&JSON.stringify([data.words,data.packs,data.lessonPlan])!==JSON.stringify([store.read().words,store.read().packs,store.read().lessonPlan]))throw new AppError('词语或安排刚刚变化，请刷新后再开始。','RECOMMENDATION_CHANGED',409);
        const session=store.startSession('random',{...options.learningGames,readyMaterialKeys},input, (input.entry==='learn'||input.entry==='review')&&(input.mode===undefined||input.mode==='recommended')?readyWordIds:undefined);
        practiceRecordings.prepareUpcoming(session);
        return json(res,session);
      }
      if (req.method === 'POST' && route === '/api/session/review-support') { store.reviewSupportEvent(await readJson(req,4096)); return json(res, await exerciseState()); }
      if(req.method==='POST'&&route==='/api/session/daily-choice'){store.saveDailyLearningChoice(await readJson(req,50000),await readiness());return json(res,await state());}
      if (req.method === 'POST' && route === '/api/session/save-position') { store.saveLearningPosition(await readJson(req,4096)); return json(res, await state()); }
      if (req.method === 'POST' && route === '/api/session/activity') { store.activityEvent(await readJson(req)); return json(res, await exerciseState()); }
      if (req.method === 'POST' && route === '/api/session/assessment-practice') { store.assessmentPractice(await readJson(req, 4096)); return json(res, await exerciseState()); }
      if (req.method === 'POST' && route === '/api/attempts') { const attempt = store.attempt(await readJson(req)); return json(res, attempt); }
      if (req.method === 'PATCH' && route === '/api/session') { store.updateSession(await readJson(req)); return json(res, await exerciseState()); }
      if (req.method === 'POST' && route === '/api/restore') { if (controllers.size || chatController || liveVoice.busy() || packAudio.busy() || packGames.busy() || packImages.busy() || challenges.busy()) throw new AppError('请先取消正在进行的任务，再恢复备份。'); store.restoreBackup(await readJson(req, 60_000_000)); assessmentGrants.clear(); challenges.kick(); await dialogue.reset(); return json(res, await state()); }
      if (route.startsWith('/api/')) throw new AppError('没有这个接口。', 'NOT_FOUND', 404);
      if (!['GET','HEAD'].includes(req.method ?? '')) throw new AppError('不支持该操作。', 'METHOD_NOT_ALLOWED', 405);
      const decoded = decodeURIComponent(route);
      if((decoded.startsWith('/media/images/')&&!decoded.startsWith('/media/images/transformers-lead-v1/'))||decoded.startsWith('/assets/sentence-scenes/')){
        res.setHeader('Cache-Control','no-store');
        const version=store.illustrationFor(decoded);
        if(version&&existsSync(path.join(dataDir,version.slice(7)))){
          res.writeHead(302,{Location:version});res.end();return;
        }
      }
      if (decoded.startsWith('/media/')) {
        const relative = decoded.slice(7); if (!safeRelative(relative)) throw new AppError('素材路径无效。', 'NOT_FOUND', 404);
        return serveFile(req, res, path.join(dataDir, relative), dataDir);
      }
      if (decoded.startsWith('/assets/')) {
        for (const base of [path.join(rootDir, 'public'), dist]) {
          const candidate = path.resolve(base, '.' + decoded);
          if (!candidate.startsWith(base + path.sep)) throw new AppError('素材路径无效。', 'NOT_FOUND', 404);
          if (existsSync(candidate) && statSync(candidate).isFile()) return serveFile(req, res, candidate, base);
        }
        throw new AppError('素材不存在。', 'NOT_FOUND', 404);
      }
      const requested = path.resolve(dist, '.' + decoded);
      if (!requested.startsWith(dist + path.sep) && requested !== dist) throw new AppError('路径无效。', 'NOT_FOUND', 404);
      if (existsSync(requested) && statSync(requested).isFile()) return serveFile(req, res, requested, dist);
      if (existsSync(path.join(dist, 'index.html'))) return serveFile(req, res, path.join(dist, 'index.html'), dist);
      throw new AppError('前端尚未构建。开发请使用 npm run dev，或先 npm run build。', 'FRONTEND_NOT_BUILT', 404);
    } catch (error) { const appError = (error ?? {}) as AppError & { statusCode?:number }; const candidate = appError.status ?? appError.statusCode; const statusCode = typeof candidate === 'number' && candidate >= 400 && candidate <= 599 ? candidate : integrationHttpStatus(appError.code); if (!res.headersSent) json(res, { error: publicMessage(error), code: appError.code ?? 'INTERNAL_ERROR' }, statusCode); else res.end(); }
  });
  const liveVoice = attachLiveVoice(server, {
    status: async () => { const s = await serviceStatus(); return s.stt ?? s.speech; },
    open: input => integration.createLiveSttSession(input),
    vocabulary: () => { const data = store.read(); return data.words.filter(w => w.assetStatus === 'approved' && data.packs.some(p => p.id === w.packId && p.enabled)).map(w => w.term); },
    reserve: seconds => store.reserve('stt', integration.estimateSttCost(seconds), seconds),
    settle: (id, seconds) => store.settle(id, seconds === 0 ? 0 : integration.estimateSttCost(seconds), seconds),
  });
  return { server, store, dataDir, close: async () => { closed = true; practiceRecordings.close();claimPreparation();chatController?.abort(); for(const controller of ttsControllers)controller.abort();await Promise.all([packAudio.close(),packGames.close(),packImages.close(),imports.close(),challenges.close()]);await dialogue.close(); liveVoice.close(); for (const c of controllers.values()) c.abort();await Promise.allSettled(imageRuns.values()); await new Promise<void>((resolve, reject) => { if (!server.listening) return resolve(); server.close(error => error ? reject(error) : resolve()); server.closeIdleConnections(); }); await testMode.close(); store.close(); } };
}

function publicMessage(error: unknown) {
  if (error instanceof AppError) return error.message;
  const e = error as { code?: string; message?: string };
  if (e?.code && /^(AZURE|CODEX|SPEECH|IMAGE|AUDIO|TTS|STT|BUDGET|ABORT|TIMEOUT|CANCEL|INVALID_)/.test(e.code)) return (e.message ?? '服务调用失败。').replace(/(?:Bearer\s+|[?&](?:key|token)=)[^\s&]+/gi, '[已隐藏]');
  return '操作没有完成，请稍后再试。';
}
function integrationHttpStatus(code?: string) {
  if (!code) return 500;
  if (code.startsWith('INVALID_')) return 400;
  if (code.includes('TIMEOUT')) return 504;
  if (code.includes('RATE_LIMIT')) return 429;
  if (/(NETWORK|NOT_FOUND|LOGIN_REQUIRED|UNAVAILABLE|CONFIG)/.test(code)) return 503;
  if (code === 'CANCELLED') return 409;
  if (/^(SPEECH|AZURE|CODEX|IMAGE)/.test(code)) return 502;
  return 500;
}
function json(res: http.ServerResponse, body: unknown, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(body)); }
async function readBody(req: http.IncomingMessage, max: number) {
  if (Number(req.headers['content-length']) > max) throw new AppError('请求文件太大。', 'BODY_TOO_LARGE', 413);
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of req) { length += chunk.length; if (length > max) throw new AppError('请求文件太大。', 'BODY_TOO_LARGE', 413); chunks.push(Buffer.from(chunk)); }
  return Buffer.concat(chunks);
}
async function readJson(req: http.IncomingMessage, max = 1_000_000, allowEmpty = false): Promise<Record<string, unknown>> {
  const body = await readBody(req, max);
  if (allowEmpty && body.length === 0) return {};
  try { const parsed = JSON.parse(body.toString('utf8')); if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error(); return parsed; } catch { throw new AppError('JSON 格式不正确。'); }
}
export function validateWav(audio: Buffer): number {
  return validateSpeechWav(audio).seconds;
}
const mime: Record<string,string> = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.webp':'image/webp','.gif':'image/gif','.wav':'audio/wav','.mp3':'audio/mpeg','.ogg':'audio/ogg','.ico':'image/x-icon','.json':'application/json','.woff2':'font/woff2' };
function serveFile(req: http.IncomingMessage, res: http.ServerResponse, absolute: string, base: string) {
  if (!existsSync(absolute) || !statSync(absolute).isFile() || !realpathSync(absolute).startsWith(realpathSync(base) + path.sep)) throw new AppError('素材不存在。', 'NOT_FOUND', 404);
  res.writeHead(200, { 'Content-Type': mime[path.extname(absolute).toLowerCase()] ?? 'application/octet-stream', 'Content-Length': statSync(absolute).size, 'Cache-Control': res.getHeader('Cache-Control')??(path.extname(absolute) === '.html' ? 'no-cache' : 'public, max-age=3600') });
  if (req.method === 'HEAD') res.end(); else createReadStream(absolute).pipe(res);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = createApp();
  const port = Number(process.env.PORT ?? 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须是有效端口。');
  app.server.listen(port, '127.0.0.1', () => console.log(`单词游乐园：http://127.0.0.1:${port}`));
  app.server.on('error', error => { console.error(error.message); process.exitCode = 1; });
  for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal, () => { void app.close().then(() => { process.exit(0); }); });
}
