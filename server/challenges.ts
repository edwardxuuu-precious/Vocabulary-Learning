import {isChoiceQuestion} from '../shared/assessment-meaning.ts';
import {challengeReviewResult} from '../shared/assessment-cues.ts';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AssessmentItem, AssessmentLiveFeedback, AssessmentSession, AssessmentTranscript } from '../shared/contracts.ts';
import { AppError, type Store } from './store.ts';
import { assessmentListeningView, assertChallengeAssets, challenge, currentChallengeItem, reviewChallenge, saveAssessmentListening, saveChallengeResponse, saveSystemJudgment, startSystemAssessmentRetry, submitChallenge } from './challenge-state.ts';
import { assessmentRecordingDirectory, assessmentRecordingPath, verifiedAssessmentAudio } from './assessment-recording-file.ts';
import { applyPreparedAnnotations, setLocalAnnotation } from './assessment-prepared.ts';
import { createAssessmentStt, type AssessmentSttInput } from './integrations/assessment-stt.ts';
import { createAssessmentGrader, validateGradingSuggestions, type GradingAnswer, type GradingSuggestion } from './integrations/assessment-grader.ts';
import { IntegrationError } from './integrations/errors.ts';
import { openLocalAssessmentStt, type LocalAssessmentRuntime } from './integrations/assessment-local.ts';
import {liveOralScoring} from './live-oral-scoring.ts';
import {type RecognizeSystemAudio} from './system-oral-recognition.ts';
import {saveSystemDiagnostics,systemDiagnosticsView} from './system-assessment-diagnostics.ts';
import type {SystemRecognitionDiagnostic} from '../shared/system-assessment.ts';

export function validateChallengeWav(audio: Buffer) {
  if (audio.length < 3244 || audio.length > 640044 || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.readUInt32LE(4) !== audio.length - 8 || audio.toString('ascii', 8, 16) !== 'WAVEfmt ' || audio.readUInt32LE(16) !== 16 || audio.readUInt16LE(20) !== 1 || audio.readUInt16LE(22) !== 1 || audio.readUInt32LE(24) !== 16000 || audio.readUInt32LE(28) !== 32000 || audio.readUInt16LE(32) !== 2 || audio.readUInt16LE(34) !== 16 || audio.toString('ascii', 36, 40) !== 'data' || audio.readUInt32LE(40) !== audio.length - 44 || (audio.length - 44) % 2) throw new AppError('请重新录一段不超过20秒的有效声音。', 'INVALID_AUDIO');
  let energy = 0;
  for (let offset = 44; offset < audio.length; offset += 2) energy += (audio.readInt16LE(offset) / 32768) ** 2;
  if (Math.sqrt(energy / ((audio.length - 44) / 2)) < .002) throw new AppError('没有听到声音，可以重录或跳过。', 'EMPTY_AUDIO');
  return (audio.length - 44) / 32000;
}
export interface ChallengeServices { transcribe?: (input: AssessmentSttInput) => Promise<string>; grade?: (answers: GradingAnswer[], signal: AbortSignal) => Promise<GradingSuggestion[]>; recognize?: RecognizeSystemAudio; firstPass?:Parameters<typeof liveOralScoring>[1]['firstPass'] }
export function createChallengeManager(options: { store: Store; dataDir: string; imageAvailable: (url: string) => boolean; services?: ChallengeServices; localRuntime?:LocalAssessmentRuntime; removeRecording?: (file: string) => void }) {
  const { store, dataDir, imageAvailable } = options, directory = path.join(dataDir, 'assessment-recordings');
  mkdirSync(directory, { recursive: true });
  const file = (id:string)=>assessmentRecordingPath(dataDir,id);
  assessmentRecordingDirectory(dataDir);
  const transcribe = options.services?.transcribe ?? createAssessmentStt(), grade = options.services?.grade ?? createAssessmentGrader({ dataDir: options.dataDir });
  let closed = false, running: Promise<void> | undefined, controller: AbortController | undefined;
  const live=liveOralScoring(dataDir,{dataDir,runtime:options.localRuntime,recognize:options.services?.recognize,firstPass:options.services?.firstPass});
  const original=(session:AssessmentSession,data=store.read())=>session.oralScoring?.originalId?challenge(data,session.oralScoring.originalId):session;
  function cleanup() {
    if (closed) return;
    const data = store.read(), referenced = new Set<string>();
    for (const session of data.assessments ?? []) for (const item of session.items) {
      const audio = item.response?.recording; if (!audio) continue; referenced.add(audio.id);
      if (audio.status === 'purge-pending') {
        try { const target = file(audio.id); if (existsSync(target)) (options.removeRecording ?? unlinkSync)(target); store.mutate(data => { const audio = challenge(data, session.id).items.find(row => row.id === item.id)?.response?.recording; if (audio?.status === 'purge-pending') audio.status = 'deleted'; }); } catch { /* Persisted purge-pending is retried at startup and on the maintenance timer. */ }
      } else if (audio.status === 'ready' && !existsSync(file(audio.id))) store.mutate(data => { challenge(data, session.id).items.find(row => row.id === item.id)!.response!.recording!.status = 'missing'; });
    }
    for (const name of readdirSync(directory)) if (/^[a-f0-9-]{36}\.wav$/.test(name) && !referenced.has(name.slice(0, -4))) { try { unlinkSync(file(name.slice(0, -4))); } catch { /* Retry orphan cleanup. */ } }
  }
  if (store.read().assessments?.some(session => session.job && ['queued', 'transcribing', 'grading'].includes(session.job.status))) store.mutate(data => {
    for(const session of data.assessments??[])if(session.job&&['queued','transcribing','grading'].includes(session.job.status)){
      session.job.status=session.oralScoring?'queued':'interrupted';
      if(!session.oralScoring)session.job.error='服务重启，批改已中断。成功转写已保存，请家长重试剩余阶段。';
      delete session.job.runId;
    }
  });
  cleanup(); setImmediate(kick);
  const maintenance = setInterval(() => { try { cleanup(); kick(); } catch { /* Next timer retries. */ } }, 30000); maintenance.unref();
  function update(id: string, runId: string, fn: (session: AssessmentSession) => void) {
    if (closed) return;
    store.mutate(data => { const session = challenge(data, id); if (session.job?.runId === runId) fn(session); });
  }
  function pendingAnnotations(session:AssessmentSession){
    return session.items.filter(item=>item.response?.kind==='recording'&&!item.reviews?.length&&!item.proposal);
  }
  function settlePreparedJob(session:AssessmentSession){
    if(session.job&&['failed','interrupted'].includes(session.job.status)&&!pendingAnnotations(session).length){
      session.job.status='review';
      session.job.stage='grade';
      delete session.job.error;
    }
  }
  const failureMessage=(error:unknown,fallback:string)=>error instanceof AppError||error instanceof IntegrationError?error.message.slice(0,240):fallback;

  async function runSystemScoring(id:string,runId:string,signal:AbortSignal){
    const starting=store.read(),session=challenge(starting,id);
    const root=original(session,starting);
    const pending=session.items.filter(item=>!isChoiceQuestion(item)&&!item.reviews?.length);
    const scoreItem=async(item:AssessmentItem)=>{
      if(closed||signal.aborted)return;
      const record=(judgment:Parameters<typeof saveSystemJudgment>[3])=>store.mutate(data=>{
        if(closed||signal.aborted)return;
        const current=challenge(data,id),target=current.items.find(target=>target.id===item.id);
        if(current.job?.runId!==runId||!target?.response||target.response.version!==item.response?.version
          ||target.response.recording?.sha256!==item.response?.recording?.sha256)return;
        try{assertChallengeAssets(data,target,imageAvailable);}
        catch{judgment={result:'unavailable',engines:[]};}
        saveSystemJudgment(data,current,target,judgment,store.clock());
        return target.result;
      });
      if(item.response?.kind!=='recording'){
        record({result:item.response?.kind==='unavailable'?'unavailable':'skipped',engines:[]});
        return;
      }
      try{
        assertChallengeAssets(store.read(),item,imageAvailable);
        verifiedAssessmentAudio(dataDir,item);
      }catch(error){
        record({result:error instanceof AppError&&error.code==='ASSESSMENT_STALE'?'unavailable':'unconfirmed',engines:[]});
        return;
      }
      const {judgment,observations,finalAnswer}=await live.evaluate(session,root,item,true);
      const result=record(judgment);
      if(result)persistDiagnostics(challenge(store.read(),id),[{itemId:item.id,result,source:'scoring',reason:judgment.reason,observations,finalAnswer}]);
    };
    const completed=await Promise.allSettled(pending.map(scoreItem));
    if(closed||signal.aborted)return;
    const failure=completed.find(row=>row.status==='rejected');
    if(failure)throw failure.reason;
    if(!signal.aborted)update(id,runId,session=>{
      session.job!.status='review';
      session.job!.stage='grade';
      delete session.job!.runId;
    });
    if(!signal.aborted)live.forget(session);
  }

  function persistDiagnostics(session:AssessmentSession,rows:SystemRecognitionDiagnostic[]){
    try{saveSystemDiagnostics(dataDir,session,rows);}catch{/* Optional details never change a grade. */}
  }

  async function run(id: string) {
    const runId=randomUUID();
    controller=new AbortController();
    const signal=controller.signal;
    const runtime=options.services?undefined:options.localRuntime;
    let worker:ReturnType<typeof openLocalAssessmentStt>|undefined;
    let quotaIssue:string|undefined;
    store.mutate(data=>{
      const job=challenge(data,id).job!;
      job.runId=runId;
      job.runs++;
      job.status='transcribing';
      job.stage='transcribe';
      delete job.error;
    });
    const stopped=()=>closed||signal.aborted;
    const setIssue=(item:AssessmentItem,reason:string)=>update(id,runId,session=>{
      const current=session.items.find(row=>row.id===item.id);
      if(current?.response&&current.response.version===item.response?.version&&!current.reviews?.length&&!current.proposal){
        current.annotationIssue={responseVersion:current.response.version,reason};
      }
    });

    try{
      const initial=store.read();
      if(challenge(initial,id).oralScoring){await runSystemScoring(id,runId,signal);return;}
      const hasUsableCue=(item:AssessmentItem)=>!['unavailable','unconfirmed'].includes(challengeReviewResult(item,'correct',initial.words));
      const pending=pendingAnnotations(challenge(initial,id)).filter(item=>runtime||hasUsableCue(item));
      if(runtime)update(id,runId,session=>{
        for(const item of pendingAnnotations(session))setLocalAnnotation(session,item,initial.words,store.clock().toISOString());
      });
      for(const item of pending.filter(item=>!item.transcript)){
        if(stopped())return;
        if(quotaIssue){setIssue(item,quotaIssue);continue;}
        try{
          const latest=store.read(),current=challenge(latest,id).items.find(row=>row.id===item.id);
          if(!current?.response||current.response.version!==item.response!.version||current.reviews?.length||current.transcript)continue;
          assertChallengeAssets(latest,current,imageAvailable);
          const bytes=verifiedAssessmentAudio(dataDir,current),language=item.dimension==='en-zh'?'zh':'en';
          let recognition:Pick<AssessmentTranscript,'text'|'certainty'>;
          if(runtime){
            worker??=openLocalAssessmentStt(runtime);
            recognition=await worker.transcribe(bytes,language,signal);
          }else{
            let charge:string|undefined;
            const seconds=current.response.recording!.seconds;
            const text=await transcribe({audio:bytes,seconds,language,signal,beforeRequest:estimate=>{
              if(stopped())throw new AppError('批改已停止。');
              charge=store.reserve('stt',estimate,seconds);
            }});
            if(stopped())return;
            if(typeof text!=='string'||text.length>2000)throw new AppError('转写响应无效。');
            if(charge)store.settle(charge,0);
            recognition={text};
          }
          if(stopped())return;
          const words=store.read().words;
          update(id,runId,session=>{
            const current=session.items.find(row=>row.id===item.id);
            if(!current?.response||current.response.version!==item.response!.version||current.reviews?.length||current.transcript)return;
            current.transcript={...recognition,responseVersion:current.response.version,at:store.clock().toISOString()};
            if(runtime)setLocalAnnotation(session,current,words,current.transcript.at);
          });
        }catch(error){
          if(stopped())return;
          const reason=failureMessage(error,'本题转写未完成，可重试或回听原音。');
          if(error instanceof IntegrationError&&['ASSESSMENT_FREE_QUOTA','ASSESSMENT_LOCAL_UNAVAILABLE'].includes(error.code)
            ||error instanceof AppError&&error.code==='BUDGET_EXCEEDED')quotaIssue=reason;
          setIssue(item,reason);
        }
      }
      if(stopped())return;
      update(id,runId,session=>{session.job!.status='grading';session.job!.stage='grade';});
      if(!runtime){
        const data=store.read(),waiting=pendingAnnotations(challenge(data,id)).filter(item=>item.transcript&&hasUsableCue(item));
        const questions:AssessmentItem[]=[];
        for(const item of waiting){
          try{
            assertChallengeAssets(data,item,imageAvailable);
            questions.push(item);
          }catch(error){setIssue(item,failureMessage(error,'本题素材已变化。'));}
        }
        const answers=questions.map(item=>({id:item.id,dimension:item.dimension,term:item.word.term,meaning:item.word.meaning,
          ...(item.response?.cueVersion!==undefined&&item.cue?{cue:item.cue.text,sentence:item.cue.sentence}:{}),transcript:item.transcript!.text}));
        if(answers.length)try{
          const suggestions=validateGradingSuggestions({items:await grade(answers,signal)},answers);
          if(stopped())return;
          const latest=store.read();
          for(const suggestion of suggestions){
            const source=questions.find(item=>item.id===suggestion.id)!;
            const updated=challenge(latest,id).items.find(item=>item.id===source.id)!;
            if(updated.reviews?.length||updated.proposal||updated.response?.version!==source.response?.version)continue;
            try{
              assertChallengeAssets(latest,updated,imageAvailable);
              update(id,runId,session=>{
                const item=session.items.find(row=>row.id===source.id)!;
                item.proposal={version:1,responseVersion:item.response!.version,verdict:suggestion.verdict,reason:suggestion.reason,at:store.clock().toISOString()};
                delete item.annotationIssue;
              });
            }catch(error){setIssue(source,failureMessage(error,'本题素材已变化。'));}
          }
        }catch(error){
          if(stopped())return;
          for(const item of questions)setIssue(item,failureMessage(error,'本题批注未完成，转写已保存。'));
        }
      }
      update(id,runId,session=>{
        const remaining=pendingAnnotations(session).filter(item=>runtime||hasUsableCue(item)),job=session.job!;
        job.status=remaining.length?'failed':'review';
        if(remaining.length){
          job.stage=remaining.some(item=>!item.transcript)?'transcribe':'grade';
          job.error=remaining.find(item=>item.annotationIssue)?.annotationIssue?.reason??'还有题目待处理，可重试剩余批注。';
        }
        delete job.runId;
      });
    }catch(error){
      update(id,runId,session=>{
        session.job!.status='failed';
        session.job!.error=failureMessage(error,'批改服务未完成，原音和已完成转写已保留。');
        delete session.job!.runId;
      });
    }finally{
      worker?.close();
      controller=undefined;
    }
  }
  function kick() {
    if (closed || running) return;
    running = (async () => {
      let next: AssessmentSession | undefined;
      while (!closed && (next = store.read().assessments?.find(session => session.workflow === 'recorded' && session.job?.status === 'queued'))) await run(next.id);
    })().catch(() => {}).finally(() => { running = undefined; });
  }
  return {
    kick,cleanup,
    prepareRecognition(session:AssessmentSession){
      if(!closed&&session.oralScoring&&!session.submittedAt&&session.items.some(item=>!isChoiceQuestion(item)))live.warm(original(session));
    },
    busy: () => Boolean(running),
    upload(id: string, itemId: string, expectedVersion: number, audio: Buffer,cueVersion?:unknown) {
      if(cueVersion!==undefined&&cueVersion!==1&&cueVersion!==2)throw new AppError('测试题面版本无效。');
      const seconds = validateChallengeWav(audio), sha256 = createHash('sha256').update(audio).digest('hex');
      const previous = currentChallengeItem(store.read(), challenge(store.read(), id), itemId, imageAvailable).response?.recording;
      if (previous?.sha256 === sha256) return challenge(store.read(), id);
      const recording = { id: randomUUID(), bytes: audio.length, seconds, sha256, status: 'ready' as const };
      writeFileSync(file(recording.id), audio, { flag: 'wx' });
      let result: AssessmentSession;
      try { result = store.mutate(data => saveChallengeResponse(data, id, { itemId, expectedVersion, action: 'record',...(cueVersion!==undefined?{cueVersion}:{}) }, store.clock(), imageAvailable, recording)); }
      catch (error) { unlinkSync(file(recording.id)); throw error; }
      cleanup();
      const item=result.items.find(row=>row.id===itemId)!;
      if(!closed&&result.oralScoring)void live.evaluate(result,original(result),item).catch(()=>{});
      return result;
    },
    respond: (id: string, body: Record<string, unknown>) => store.mutate(data => saveChallengeResponse(data, id, body, store.clock(), imageAvailable)),
    submit(id:string){
      const rows:SystemRecognitionDiagnostic[]=[];
      const session=store.mutate(data=>{
        const current=challenge(data,id);
        if(current.submittedAt)return current;
        submitChallenge(data,id,store.clock(),imageAvailable);
        if(!current.oralScoring)return current;
        const root=original(current,data);
        for(const item of current.items){
          if(isChoiceQuestion(item))continue;
          if(item.response?.kind!=='recording'){
            saveSystemJudgment(data,current,item,{result:item.response?.kind==='unavailable'?'unavailable':'skipped',engines:[]},store.clock());
            continue;
          }
          const prepared=live.peek(current,root,item)?.outcome;
          if(!prepared)continue;
          try{verifiedAssessmentAudio(dataDir,item);}catch{continue;}
          saveSystemJudgment(data,current,item,prepared.judgment,store.clock());
          if(item.result)rows.push({itemId:item.id,result:item.result,source:'scoring',reason:prepared.judgment.reason,
            observations:prepared.observations,finalAnswer:prepared.finalAnswer});
        }
        if(current.items.every(item=>item.result!==undefined))current.job!.status='review';
        return current;
      });
      persistDiagnostics(session,rows);
      if(session.job?.status==='review')live.forget(session);
      setImmediate(kick);
      return session;
    },
    liveFeedback(session:AssessmentSession){
      if(!session.oralScoring||session.submittedAt)return [];
      const data=store.read(),root=original(session,data);
      return session.items.flatMap<AssessmentLiveFeedback>(item=>{
        if(item.response?.kind!=='recording')return [];
        const identity={itemId:item.id,version:item.response.version};
        try{assertChallengeAssets(data,item,imageAvailable);}catch{return [{...identity,result:'unavailable' as const}];}
        const cached=live.peek(session,root,item);
        if(!cached&&!closed)void live.evaluate(session,root,item).catch(()=>{});
        const result=cached?.outcome&&challengeReviewResult(item,cached.outcome.judgment.result,data.words);
        const observations=cached?.outcome?.observations??cached?.initial;
        const heard=new Map<string,string>();
        for(const row of observations??[]){
          if(row.engine==='child-phones')continue;
          const candidates=[row.usable?row.text:'',row.otherUsable?(row.otherText??row.text):''];
          for(const candidate of candidates){
            const text=candidate.trim().replace(/[.!?,。！？]+$/u,'').trim();
            if(text&&!heard.has(text.toLowerCase()))heard.set(text.toLowerCase(),text);
          }
        }
        return [{...identity,result,failed:cached?.failed,heard:observations?[...heard.values()]:undefined,reason:cached?.outcome?.judgment.reason}];
      });
    },
    review(id: string, body: Record<string, unknown>) { store.mutate(data => reviewChallenge(data, id, body, store.clock())); cleanup(); return challenge(store.read(), id); },
    listening(id:string){
      const data=store.read(),session=challenge(data,id);
      applyPreparedAnnotations(dataDir,session,data.words);
      return assessmentListeningView(session);
    },
    saveListening(id:string,body:Record<string,unknown>){
      return store.mutate(data=>{
        const session=challenge(data,id);
        saveAssessmentListening(session,body,store.clock());
        applyPreparedAnnotations(dataDir,session,data.words);
        settlePreparedJob(session);
        return assessmentListeningView(session);
      });
    },
    retry(id: string) {
      const result=store.mutate(data=>{
        const session=challenge(data,id);
        if(!session.oralScoring){
          applyPreparedAnnotations(dataDir,session,data.words);
          settlePreparedJob(session);
        }
        if(!session.job||!['failed','interrupted'].includes(session.job.status))return session;
        session.job.status='queued';
        delete session.job.error;
        return session;
      });
      setImmediate(kick);
      return result;
    },
    retryQuestions:(id:string,meaningOnly=false)=>store.mutate(data=>startSystemAssessmentRetry(data,id,store.clock(),meaningOnly)),
    recognition(id:string){
      const data=store.read(),session=challenge(data,id);
      if(!session.oralScoring||!session.submittedAt)throw new AppError('没有可查看的系统识别详情。','NOT_FOUND',404);
      return systemDiagnosticsView(dataDir,data.assessments??[],session);
    },
    resultAudio(session:AssessmentSession,itemId:string){
      const item=session.items.find(row=>row.id===itemId);
      if(session.workflow!=='recorded'||!session.oralScoring||!session.submittedAt||session.job?.status!=='review'
        ||item?.response?.kind!=='recording'||item.dimension==='look'||!item.reviews?.length
        ||item.reviews.some(review=>review.source!=='system')){
        throw new AppError('这道题没有可播放的系统判定原音。','NOT_FOUND',404);
      }
      return verifiedAssessmentAudio(dataDir,item);
    },
    audio(id: string, itemId: string) {
      const item=challenge(store.read(),id).items.find(row=>row.id===itemId);
      if(!item||item.reviews?.some(review=>review.source!=='system'))throw new AppError('原音已清理或缺失，请查看文字记录。','NOT_FOUND',404);
      return verifiedAssessmentAudio(dataDir,item);
    },
    async close() { closed = true; clearInterval(maintenance); controller?.abort(); await live.close(); await running; },
  };
}
