import {deferStudyPictures} from '../shared/assessment-picture.ts';
import {isChoiceQuestion,isMeaningChoice,isSentenceChoice} from '../shared/assessment-meaning.ts';
import {saveRoundAchievement, validRoundAchievement} from '../shared/round-achievement.ts';
import {maxAssessmentOralItems} from '../shared/assessment.ts';
import {annotationTally,listeningItems,listeningVerdicts,type AssessmentListeningView,type OralDimension} from '../shared/assessment-listening.ts';
import {requireSentenceStudy} from './sentence-study.ts';
import {assessmentCue,validAssessmentCue,challengeReviewResult} from '../shared/assessment-cues.ts';
import type { AssessmentItem, AssessmentRecording, AssessmentResult, AssessmentSession, AssessmentSpeechEngine } from '../shared/contracts.ts';
import { assessmentCurrent, sameAssessmentWord } from '../shared/assessment.ts';
import { assessmentEvidenceSource } from '../shared/learning-evidence.ts';
import { assessmentSpeechEngines,processingAssessment,systemAssessmentProgress,type RecognitionReason } from '../shared/system-assessment.ts';
import { createAssessment,rebuildAssessmentProgress } from './assessments.ts';
import { AppError, type StoredData } from './store.ts';

export function challenge(data: StoredData, id: string) {
  const session = data.assessments?.find(row => row.id === id);
  if (!session || session.workflow !== 'recorded') throw new AppError('找不到录音挑战。', 'NOT_FOUND', 404);
  return session;
}
export function currentChallengeItem(data: StoredData, session: AssessmentSession, itemId: unknown, imageAvailable: (url: string) => boolean) {
  const item = session.items.find(row => row.id === itemId);
  if (!item) throw new AppError('找不到这道题。');
  if (session.submittedAt) throw new AppError('本轮已提交，作答已冻结。', 'ASSESSMENT_FROZEN', 409);
  if (!item.response && assessmentCurrent(session)?.id !== item.id) throw new AppError('请先完成当前题。', 'ASSESSMENT_ORDER', 409);
  assertChallengeAssets(data, item, imageAvailable);
  return item;
}
export function assertChallengeAssets(data: StoredData, item: AssessmentItem, imageAvailable: (url: string) => boolean) {
  for (const snapshot of [item.word, ...item.choices]) {
    const word = data.words.find(row => row.id === snapshot.id);
    if (!sameAssessmentWord(word, snapshot) || word?.assetStatus !== 'approved' || !data.packs.some(pack => pack.id === word.packId && pack.enabled) || !imageAvailable(snapshot.imageUrl))
      throw new AppError('词义或素材已变化，请按当前词表重新挑战。', 'ASSESSMENT_STALE', 409);
  }
}
export function saveChallengeResponse(data: StoredData, id: string, body: Record<string, unknown>, now: Date, imageAvailable: (url: string) => boolean, recording?: AssessmentRecording) {
  if (Object.keys(body).some(key => !['itemId', 'action', 'selectedId', 'expectedVersion','cueVersion'].includes(key)) || !['record', 'choose', 'skip', 'unavailable','prepare-cue','picture-hint'].includes(String(body.action))||body.cueVersion!==undefined&&body.cueVersion!==1&&body.cueVersion!==2) throw new AppError('挑战作答无效。');
  const session = challenge(data, id), item = currentChallengeItem(data, session, body.itemId, imageAvailable);
  if(body.action==='record'&&isChoiceQuestion(item))throw new AppError('这道题请点选答案。');
  const old = item.response, version = old?.version ?? 0;
  if (body.expectedVersion !== version) {
    // Identical first choice or upload retry returns saved evidence without a second score.
    if (old && (body.action === 'choose' && item.selectedId === body.selectedId || body.action === 'record' && recording && old.recording?.sha256 === recording.sha256 || body.action === 'skip' && old.kind === 'skipped')) return session;
    throw new AppError('作答已更新，请刷新后重试。', 'ASSESSMENT_VERSION', 409);
  }
  const cueVersion=body.cueVersion as 1|2|undefined;
  if(isSentenceChoice(item)&&cueVersion!==undefined&&cueVersion!==item.cue?.version)throw new AppError('补答请使用原题的句子。');
  if(cueVersion!==undefined&&item.dimension!=='zh-en')throw new AppError('当前题目不使用中文场景。');
  const cue=cueVersion===undefined?item.cue:cueVersion===item.cue?.version?item.cue:assessmentCue(item.word,data.words,cueVersion);
  if(cueVersion===2&&['record','prepare-cue'].includes(String(body.action)))requireSentenceStudy(data,item.word);
  if(body.action==='prepare-cue'||body.action==='picture-hint'){
    if(item.dimension!=='zh-en'||cueVersion===undefined)throw new AppError('当前题目不能打开此提示。');
    if(cue?.kind==='needs-context')throw new AppError('这道题还缺少明确语境，先放下，不算答错。','ASSESSMENT_CUE_UNAVAILABLE',409);
    // A saved answer keeps its actual old prompt until a new answer is saved atomically.
    if(!old)item.cue=cue;
    if(body.action==='picture-hint')item.pictureHint??={shownAt:now.toISOString(),afterResponseVersion:version};
    return session;
  }
  if (old && (isChoiceQuestion(item) || body.action !== 'record')) return session;
  if(cueVersion!==undefined)item.cue=cue;
  let kind: 'recording' | 'choice' | 'skipped' | 'unavailable';
  if (body.action === 'record') {
    if (!recording) throw new AppError('录音题目无效。');
    if(item.cue?.kind==='needs-context')throw new AppError('这道题还缺少明确语境，先放下，不算答错。','ASSESSMENT_CUE_UNAVAILABLE',409);
    kind = 'recording';
  } else if (body.action === 'choose') {
    if (!isChoiceQuestion(item) || item.choices.length < 2 || !item.choices.some(choice => choice.id === body.selectedId)) throw new AppError('请选择本题中的一个选项。');
    kind = 'choice'; item.selectedId = body.selectedId as string;
  } else if (body.action === 'unavailable') {
    if (!(isChoiceQuestion(item)&&!item.choices.length)&&!(item.dimension==='zh-en'&&item.cue?.kind==='needs-context')) throw new AppError('当前题目可以作答。');
    kind = 'unavailable';
  } else kind = 'skipped';
  item.response = { version: version + 1, kind, answeredAt: now.toISOString(), ...(kind === 'recording' ? { recording } : {}),...(cueVersion!==undefined?{cueVersion}:{}),...(item.pictureHint&&version+1>item.pictureHint.afterResponseVersion?{pictureHinted:true as const}:{}) };
  delete item.transcript; delete item.proposal;
  deferStudyPictures(session,data.words,now);
  return session;
}
function choiceResult(item:AssessmentItem):AssessmentResult{
  if(item.response?.kind==='choice')return item.selectedId===item.word.id?'correct':'incorrect';
  return item.response?.kind==='unavailable'?'unavailable':'skipped';
}
function writeAttempt(data: StoredData, session: AssessmentSession, item: AssessmentItem, result: AssessmentResult, confirmedAt: string, reviewVersion?: number) {
  item.result = result;
  const id = `${session.id}:${item.id}`, attempts = data.assessmentAttempts ??= [];
  const attempt = { id, sessionId: session.id, itemId: item.id, wordId: item.word.id, learningVersion: item.word.learningVersion, dimension: item.dimension, result, source:assessmentEvidenceSource(session,item), createdAt: item.response!.answeredAt, confirmedAt, ...(reviewVersion ? { reviewVersion } : {}) };
  const index = attempts.findIndex(row => row.id === id);
  if (index >= 0) attempts[index] = attempt; else attempts.push(attempt);
}
export function submitChallenge(data: StoredData, id: string, now: Date, imageAvailable: (url: string) => boolean) {
  const session = challenge(data, id);
  if (session.submittedAt) return session;
  if (assessmentCurrent(session)) throw new AppError('先完成或跳过本轮题目。');
  for (const item of session.items) assertChallengeAssets(data, item, imageAvailable);
  session.submittedAt = session.completedAt = now.toISOString();
  for (const item of session.items) if (isChoiceQuestion(item)) {
    if(isSentenceChoice(item))item.result=choiceResult(item);
    else writeAttempt(data,session,item,choiceResult(item),session.submittedAt);
  }
  session.job = { status: session.items.some(item => item.response?.kind === 'recording'||session.oralScoring&&!isChoiceQuestion(item)) ? 'queued' : 'review', stage: 'transcribe', runs: 0 };
  rebuildAssessmentProgress(data);
  if (session.items.some(i=>i.result==='correct'&&!isSentenceChoice(i))) saveRoundAchievement(data,session,now);
  return session;
}
export function reviewChallenge(data: StoredData, id: string, body: Record<string, unknown>, now: Date) {
  const session = challenge(data, id);
  if(session.oralScoring)throw new AppError('这一轮由系统判定。','ASSESSMENT_SYSTEM_SCORING',409);
  const listening=listeningItems(session);
  if(listening.some(item=>item.listeningCheck)&&listening.some(item=>!item.listeningCheck))throw new AppError('请先完成本轮独立回听，再确认正式成绩。','ASSESSMENT_LISTENING_PENDING',409);
  if (!session.submittedAt || Object.keys(body).some(key => key !== 'items') || !Array.isArray(body.items) || !body.items.length || body.items.length > maxAssessmentOralItems) throw new AppError('请选择要核验的题目。');
  const ids = new Set<string>();
  for (const row of body.items) {
    if (!row || typeof row !== 'object' || Object.keys(row).some(key => !['itemId', 'responseVersion', 'proposalVersion', 'reviewVersion', 'result'].includes(key))) throw new AppError('核验数据无效。');
    const item = session.items.find(item => item.id === row.itemId);
    if (!item || isChoiceQuestion(item) || !item.response || ids.has(item.id) || !['correct', 'incorrect', 'hinted', 'unconfirmed', 'skipped','unavailable'].includes(row.result)) throw new AppError('核验题目无效。');
    ids.add(item.id);
    if (row.responseVersion !== item.response.version || row.proposalVersion !== (item.proposal?.version ?? 0) || row.reviewVersion !== (item.reviews?.length ?? 0)) throw new AppError('题目或建议已更新，请刷新后重新核验。', 'ASSESSMENT_VERSION', 409);
    const result=challengeReviewResult(item,row.result,data.words);
    if(row.result==='unavailable'&&item.response.kind!=='unavailable'&&(item.cue??assessmentCue(item.word,data.words)).kind!=='needs-context')throw new AppError('当前题目可以核验。');
    if (item.response.kind !== 'recording' && !['skipped', 'unconfirmed','unavailable'].includes(result) || item.response.recording?.status === 'missing' && !['unconfirmed','unavailable'].includes(result)) throw new AppError('缺少原始回答，请标记未确认并重新测试。');
  }
  for (const row of body.items) {
    const item = session.items.find(item => item.id === row.itemId)!;
    const reviews = item.reviews ??= [];
    const result=challengeReviewResult(item,row.result,data.words);
    reviews.push({ version: reviews.length + 1, responseVersion: item.response!.version, proposalVersion: item.proposal?.version ?? 0, result, at: now.toISOString() });
    writeAttempt(data, session, item, result, now.toISOString(), reviews.length);
    if (item.response?.recording && item.response.recording.status !== 'deleted') item.response.recording.status = 'purge-pending';
  }
  rebuildAssessmentProgress(data);
  return session;
}

export function enableSystemAssessment(data:StoredData,id:string){
  const session=challenge(data,id);
  if(session.oralScoring)return session;
  if(!session.submittedAt||!session.job||processingAssessment(session)||session.mode!=='full'
    ||!session.items.some(item=>item.response?.recording?.status==='ready')
    ||session.items.some(item=>item.reviews?.length||item.listeningCheck))throw new AppError('请选择已提交且尚未人工核验的一轮完整测试。','ASSESSMENT_SYSTEM_SCOPE',409);
  session.oralScoring={version:1};
  session.job={status:'queued',stage:'transcribe',runs:session.job.runs};
  return session;
}

export function saveSystemJudgment(data:StoredData,session:AssessmentSession,item:AssessmentItem,judgment:{result:AssessmentResult;engines:AssessmentSpeechEngine[];reason?:RecognitionReason},now:Date,mode:'initial'|'confirm-unresolved'='initial'){
  if(!session.oralScoring||!session.submittedAt||!item.response||isChoiceQuestion(item))return;
  const previous=item.reviews?.at(-1);
  if(mode==='initial'&&previous)return;
  const result=challengeReviewResult(item,judgment.result,data.words),at=now.toISOString();
  const singleClear=judgment.reason==='single-clear-match'&&judgment.result==='correct'&&judgment.engines.length===1&&judgment.engines[0]!=='child-phones';
  if(['correct','hinted','incorrect'].includes(result)&&!singleClear&&new Set(judgment.engines).size<2)return;
  if(mode==='confirm-unresolved'&&(session.job?.status!=='review'||previous?.source!=='system'||previous.result!=='unconfirmed'
    ||item.result!=='unconfirmed'||previous.responseVersion!==item.response.version||item.response.recording?.status!=='ready'
    ||!['correct','hinted'].includes(result)))return;
  const reviews=item.reviews??=[],version=reviews.length+1;
  reviews.push({source:'system',engines:judgment.engines,...(singleClear&&['correct','hinted'].includes(result)?{singleClear:true as const}:{}),version,responseVersion:item.response.version,proposalVersion:0,result,at});
  writeAttempt(data,session,item,result,at,version);
  delete item.annotationIssue;
  rebuildAssessmentProgress(data);
  if (result==='correct') saveRoundAchievement(data,session,now);
}

export function startSystemAssessmentRetry(data:StoredData,id:string,now:Date,meaningOnly=false){
  const session=challenge(data,id),progress=systemAssessmentProgress(data.assessments??[],session);
  if(!progress)throw new AppError('这轮没有开启系统判定。','ASSESSMENT_SYSTEM_SCOPE',409);
  if(!progress.latest.submittedAt)return progress.latest;
  if(progress.processing||progress.failed||!progress.retry.length)throw new AppError('当前没有可以补答的题。','ASSESSMENT_SYSTEM_RETRY',409);
  const targets=meaningOnly?progress.retry.filter(item=>item.dimension==='en-zh'):progress.retry;
  if(!targets.length)throw new AppError('目前没有需要补做的中文意思题。','ASSESSMENT_SYSTEM_RETRY',409);
  if(targets.some(item=>!sameAssessmentWord(data.words.find(word=>word.id===item.word.id),item.word))){
    throw new AppError('有词义或图片已更新，请从学习页重新选择。','ASSESSMENT_STALE',409);
  }
  return createAssessment(data,{mode:'recommended',workflow:'recorded',cueVersion:2,meaningMode:'choice'},now,Math.random,
    targets.map(item=>({wordId:item.word.id,dimension:item.dimension})),progress.root.id);
}

export function assessmentListeningView(session:AssessmentSession):AssessmentListeningView{
  if(!session.submittedAt)throw new AppError('这轮测试还没有提交。','ASSESSMENT_LISTENING_PENDING',409);
  const items=listeningItems(session);
  const byDimension=Object.fromEntries((['zh-en','read','en-zh'] as const).map(dimension=>[dimension,annotationTally(items.filter(item=>item.dimension===dimension))])) as Record<OralDimension,ReturnType<typeof annotationTally>>;
  const summary=annotationTally(items);
  const job=summary.total>0&&summary.pending===0&&session.job&&['failed','interrupted'].includes(session.job.status)
    ?{...session.job,status:'review' as const,error:undefined}:session.job;
  return {
    id:session.id,summary,byDimension,job,
    items:items.map(item=>item.listeningCheck?item:{...item,transcript:undefined,proposal:undefined,annotationIssue:undefined}),
  };
}

export function saveAssessmentListening(session:AssessmentSession,body:Record<string,unknown>,now:Date){
  if(session.oralScoring)throw new AppError('这一轮由系统判定。','ASSESSMENT_SYSTEM_SCORING',409);
  if(!session.submittedAt||Object.keys(body).some(key=>!['itemId','responseVersion','verdict'].includes(key))
      ||typeof body.itemId!=='string'||!listeningVerdicts.includes(body.verdict as typeof listeningVerdicts[number])){
    throw new AppError('请选择这题听到的结果。','ASSESSMENT_LISTENING_INVALID');
  }
  const item=listeningItems(session).find(item=>item.id===body.itemId),response=item?.response;
  if(!item||!response||response.version!==body.responseVersion)throw new AppError('这道录音已变化，请刷新后再核对。','ASSESSMENT_VERSION',409);
  if(item.listeningCheck){
    if(item.listeningCheck.verdict===body.verdict)return;
    throw new AppError('首次判断已保存，可以查看当时的选择。','ASSESSMENT_LISTENING_ALREADY_SAVED',409);
  }
  if(item.reviews?.length||response.recording?.status!=='ready'&&body.verdict!=='unconfirmed'){
    throw new AppError('没有可回听的原音，请标记为听不清。','ASSESSMENT_LISTENING_NO_AUDIO',409);
  }
  item.listeningCheck={responseVersion:response.version,verdict:body.verdict as typeof listeningVerdicts[number],at:now.toISOString()};
}

/** Strict nested allowlists prevent recordings, paths, credentials or forged evidence entering backups. */
export function validateRecordedSession(session: AssessmentSession, attempts: NonNullable<StoredData['assessmentAttempts']>) {
  const fail = () => { throw new AppError('备份录音挑战证据无效。'); };
  const allowed = (value: any, keys: string[]) => value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
  const date = (value: unknown): value is string => typeof value === 'string' && value.length < 40 && Number.isFinite(Date.parse(value));
  const positive = (v: unknown) => Number.isSafeInteger(v) && Number(v) > 0;
  if (!allowed(session, ['id', 'workflow', 'wordIds', 'mode', 'items', 'startedAt', 'completedAt', 'submittedAt', 'job','oralScoring','achievement']) || !validRoundAchievement(session) || session.submittedAt !== session.completedAt) fail();
  const retained=session.oralScoring?.legacyReviewedItemIds;
  if(retained!==undefined&&(!Array.isArray(retained)||!session.submittedAt||session.oralScoring?.originalId
    ||!retained.length||new Set(retained).size!==retained.length
    ||retained.some((id:unknown)=>typeof id!=='string'||!session.items.some(item=>item.id===id&&item.reviews?.length&&item.reviews.every(r=>r.source===undefined)))))fail();
  if(session.oralScoring!==undefined&&(!allowed(session.oralScoring,['version','originalId','legacyReviewedItemIds'])||session.oralScoring.version!==1
    ||session.oralScoring.originalId!==undefined&&(typeof session.oralScoring.originalId!=='string'||session.oralScoring.originalId===session.id)))fail();
  let unanswered = false;
  for (const item of session.items) {
    if (!allowed(item, ['id', 'dimension', 'word', 'choices', 'answerFormat', 'response', 'result', 'selectedId', 'transcript', 'proposal', 'reviews','cue','pictureHint','listeningCheck','annotationIssue'])) fail();
    if(item.answerFormat!==undefined&&!isMeaningChoice(item)&&!(isSentenceChoice(item)&&session.oralScoring?.originalId&&item.cue?.sentence))fail();
    if(isChoiceQuestion(item)&&(item.transcript||item.proposal||item.reviews||item.annotationIssue||item.listeningCheck))fail();
    if(item.cue!==undefined&&(item.dimension!=='zh-en'||!validAssessmentCue(item.cue,item.word)))fail();
    if(item.pictureHint!==undefined&&(!allowed(item.pictureHint,['shownAt','afterResponseVersion'])||item.dimension!=='zh-en'||!date(item.pictureHint.shownAt)||Date.parse(item.pictureHint.shownAt)<Date.parse(session.startedAt)||session.submittedAt&&Date.parse(item.pictureHint.shownAt)>Date.parse(session.submittedAt)||!Number.isSafeInteger(item.pictureHint.afterResponseVersion)||item.pictureHint.afterResponseVersion<0))fail();
    const response = item.response, attempt = attempts.find(row => row.sessionId === session.id && row.itemId === item.id);
    if (!response) { if(item.pictureHint?.afterResponseVersion||item.selectedId!==undefined)fail();unanswered = true; if (item.result || item.transcript || item.proposal || item.reviews || item.listeningCheck || item.annotationIssue || attempt) fail(); continue; }
    if (unanswered || !allowed(response, ['version', 'kind', 'answeredAt', 'recording','cueVersion','pictureHinted']) || !positive(response.version) || !date(response.answeredAt) || Date.parse(response.answeredAt) < Date.parse(session.startedAt) || session.submittedAt && Date.parse(response.answeredAt) > Date.parse(session.submittedAt)) fail();
    if(item.pictureHint&&(item.pictureHint.afterResponseVersion>response.version||response.version>item.pictureHint.afterResponseVersion&&Date.parse(item.pictureHint.shownAt)>Date.parse(response.answeredAt)||response.version===item.pictureHint.afterResponseVersion&&Date.parse(item.pictureHint.shownAt)<Date.parse(response.answeredAt)))fail();
    if(response.cueVersion!==undefined&&(![1,2].includes(response.cueVersion)||item.dimension!=='zh-en'||response.cueVersion!==item.cue?.version)||response.pictureHinted!==undefined&&response.pictureHinted!==true||Boolean(response.pictureHinted)!==Boolean(item.pictureHint&&response.version>item.pictureHint.afterResponseVersion))fail();
    if (!['recording', 'choice', 'skipped', 'unavailable'].includes(response.kind) || (response.kind === 'recording') !== Boolean(response.recording) || response.kind === 'choice' && (!isChoiceQuestion(item) || !item.choices.some(choice => choice.id === item.selectedId)) || response.kind !== 'choice' && item.selectedId !== undefined || response.kind === 'unavailable' && !(isChoiceQuestion(item)&&!item.choices.length)&&!(item.dimension==='zh-en'&&item.cue?.kind==='needs-context') || response.kind === 'recording' && isChoiceQuestion(item)) fail();
    if (response.recording) {
      const r = response.recording;
      if (!allowed(r, ['id', 'bytes', 'seconds', 'sha256', 'status']) || !/^[a-f0-9-]{36}$/.test(r.id) || !positive(r.bytes) || r.bytes > 640044 || !Number.isFinite(r.seconds) || r.seconds < .1 || r.seconds > 20 || !/^[a-f0-9]{64}$/.test(r.sha256) || !['ready', 'missing', 'purge-pending', 'deleted'].includes(r.status)) fail();
    }
    if (item.transcript && (!session.submittedAt || !allowed(item.transcript, ['text', 'responseVersion', 'at','certainty','localCheck']) || item.transcript.responseVersion !== response.version || typeof item.transcript.text !== 'string' || item.transcript.text.length > 2000 || !date(item.transcript.at)||item.transcript.certainty!==undefined&&!['clear','uncertain'].includes(item.transcript.certainty))) fail();
    const local=item.transcript?.localCheck;
    if(local&&(!allowed(local,['text','certainty'])||typeof local.text!=='string'||local.text.length>2000||!['clear','uncertain'].includes(local.certainty)))fail();
    if (item.proposal && (!item.transcript || !allowed(item.proposal, ['version', 'responseVersion', 'verdict', 'reason', 'at']) || !positive(item.proposal.version) || item.proposal.responseVersion !== response.version || !['matched', 'practice', 'unclear'].includes(item.proposal.verdict) || typeof item.proposal.reason !== 'string' || !item.proposal.reason || item.proposal.reason.length > 240 || !date(item.proposal.at))) fail();
    const check=item.listeningCheck,issue=item.annotationIssue;
    if(check&&(!session.submittedAt||response.kind!=='recording'||!allowed(check,['responseVersion','verdict','at'])||check.responseVersion!==response.version||!listeningVerdicts.includes(check.verdict)||!date(check.at)||Date.parse(check.at)<Date.parse(session.submittedAt)))fail();
    if(issue&&(!session.submittedAt||response.kind!=='recording'||!allowed(issue,['responseVersion','reason'])||issue.responseVersion!==response.version||typeof issue.reason!=='string'||!issue.reason||issue.reason.length>240))fail();
    if (item.reviews !== undefined && (!Array.isArray(item.reviews) || isChoiceQuestion(item))) fail();
    for (const [index, review] of (item.reviews ?? []).entries()){
      if(!allowed(review,['version','responseVersion','proposalVersion','result','at','source','engines','singleClear'])||review.version!==index+1||review.responseVersion!==response.version
        ||!Number.isSafeInteger(review.proposalVersion)||review.proposalVersion<0||review.proposalVersion>(item.proposal?.version??0)
        ||!['correct','incorrect','hinted','unconfirmed','skipped','unavailable'].includes(review.result)||!date(review.at)
        ||!session.submittedAt||Date.parse(review.at)<Date.parse(session.submittedAt))fail();
      if(!session.oralScoring||retained?.includes(item.id)){if(review.source!==undefined||review.engines!==undefined||review.singleClear!==undefined)fail();continue;}
      const previous=item.reviews?.[index-1];
      if(review.source!=='system'||index>0&&(!previous||previous.result!=='unconfirmed'||!['correct','hinted'].includes(review.result)||Date.parse(review.at)<Date.parse(previous.at))
        ||review.proposalVersion!==0||!Array.isArray(review.engines)
        ||new Set(review.engines).size!==review.engines.length||review.engines.some(engine=>!assessmentSpeechEngines.includes(engine))
        ||review.singleClear!==undefined&&(review.singleClear!==true||review.engines.length!==1||review.engines[0]==='child-phones'||!['correct','hinted'].includes(review.result))
        ||['correct','incorrect','hinted'].includes(review.result)&&(!review.singleClear&&review.engines.length<2||response.kind!=='recording'))fail();
    }
    const last = item.reviews?.at(-1);
    if(isSentenceChoice(item)){
      if(attempt||item.result!==(session.submittedAt?choiceResult(item):undefined))fail();
      continue;
    }
    if(last&&(response.cueVersion!==undefined||response.pictureHinted)&&challengeReviewResult(item,last.result,session.items.map(row=>row.word))!==last.result)fail();
    if (Boolean(attempt) !== Boolean(session.submittedAt && (isChoiceQuestion(item) || last)) || attempt && (attempt.createdAt !== response.answeredAt || attempt.confirmedAt !== (last?.at ?? session.submittedAt) || attempt.reviewVersion !== last?.version || attempt.result !== item.result || item.result !== (last?.result ?? (response.kind === 'choice' ? item.selectedId === item.word.id ? 'correct' : 'incorrect' : response.kind === 'unavailable' ? 'unavailable' : 'skipped')))) fail();
    if (!attempt && item.result !== undefined) fail();
  }
  if (session.submittedAt && (unanswered || !date(session.submittedAt)) || Boolean(session.job) !== Boolean(session.submittedAt)) fail();
  if (session.job && (!allowed(session.job, ['status', 'stage', 'runs', 'runId', 'error']) || !['queued', 'transcribing', 'grading', 'review', 'failed', 'interrupted'].includes(session.job.status) || !['transcribe', 'grade'].includes(session.job.stage) || !Number.isSafeInteger(session.job.runs) || session.job.runs < 0 || session.job.runId !== undefined && !/^[a-f0-9-]{36}$/.test(session.job.runId) || session.job.error !== undefined && (typeof session.job.error !== 'string' || session.job.error.length > 240))) fail();
}
