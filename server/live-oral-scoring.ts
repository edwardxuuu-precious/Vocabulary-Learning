import type {AssessmentItem,AssessmentSession} from '../shared/contracts.ts';
import {verifiedAssessmentAudio} from './assessment-recording-file.ts';
import {openSystemOralRecognition} from './system-oral-recognition.ts';
import {openLocalAssessmentStt} from './integrations/assessment-local.ts';
import type {SpeechObservation} from '../shared/system-assessment.ts';

type Recognizer=ReturnType<typeof openSystemOralRecognition>;
type Outcome=Awaited<ReturnType<Recognizer['recognize']>>;
type Entry={signature:string;task:Promise<Outcome>;initial?:SpeechObservation[];outcome?:Outcome;failed?:boolean};
type Scope={recognizer:Recognizer;pending:number;idle?:ReturnType<typeof setTimeout>};

/** Start after upload. A draft can only grade the exact recording and frozen prompt that produced it. */
export function liveOralScoring(dataDir:string,options:Parameters<typeof openSystemOralRecognition>[1]&{
  firstPass?:(audio:Buffer,language:'en'|'zh',signal:AbortSignal)=>Promise<SpeechObservation[]|undefined>
}){
  const entries=new Map<string,Entry>();
  const controller=new AbortController();
  const scopes=new Map<string,Scope>();
  const active=new Set<Promise<Outcome>>();
  let firstWorker:ReturnType<typeof openLocalAssessmentStt>|undefined;
  let firstReady=Promise.resolve(),firstIdle:ReturnType<typeof setTimeout>|undefined;
  function releaseFirst(){clearTimeout(firstIdle);firstWorker?.close();firstWorker=undefined;}
  function release(scopeId:string,scope:Scope){clearTimeout(scope.idle);scope.recognizer.close();scopes.delete(scopeId);}
  const key=(round:AssessmentSession,item:AssessmentItem)=>round.id+':'+item.id;
  const signature=(root:AssessmentSession,item:AssessmentItem)=>JSON.stringify([root.items.map(i=>i.word),item.word,item.cue,item.response]);
  function scopeFor(root:AssessmentSession){
    const words=root.items.map(i=>i.word),id=JSON.stringify([root.id,words]);
    let scope=scopes.get(id);
    if(!scope){
      for(const [otherId,other] of scopes)if(!other.pending)release(otherId,other);
      scope={recognizer:openSystemOralRecognition(words,options),pending:0};
      scopes.set(id,scope);
    }
    return {id,scope};
  }
  function warm(root:AssessmentSession){
    if(controller.signal.aborted||!options.runtime||options.recognize)return;
    const {id,scope}=scopeFor(root);
    if(!firstWorker){
      firstWorker=openLocalAssessmentStt(options.runtime,true);
      firstIdle=setTimeout(releaseFirst,90000).unref();
    }
    scope.recognizer.warm();
    clearTimeout(scope.idle);
    if(!scope.pending)scope.idle=setTimeout(()=>release(id,scope),90000).unref();
  }
  function peek(round:AssessmentSession,root:AssessmentSession,item:AssessmentItem){
    const entry=entries.get(key(round,item));
    return entry?.signature===signature(root,item)?entry:undefined;
  }
  function evaluate(round:AssessmentSession,root:AssessmentSession,item:AssessmentItem,retryFailed=false){
    const saved=peek(round,root,item);
    if(saved&&!(retryFailed&&saved.failed))return saved.task;
    const id=key(round,item);
    warm(root);
    let entry:Entry;
    const checkVersion=()=>{
      controller.signal.throwIfAborted();
      if(entries.get(id)!==entry)throw new Error('录音版本已更新。');
    };
    const first=firstReady.then(async()=>{
      checkVersion();
      if(!options.firstPass&&(!options.runtime||options.recognize))return;
      clearTimeout(firstIdle);
      const bytes=verifiedAssessmentAudio(dataDir,item),lang=item.dimension==='en-zh'?'zh':'en';
      try{
        if(options.firstPass)return await options.firstPass(bytes,lang,controller.signal);
        firstWorker??=openLocalAssessmentStt(options.runtime!,true);
        return (await firstWorker.transcribe(bytes,lang,controller.signal,undefined,true)).observations;
      }catch{releaseFirst();return undefined;}
      finally{if(!controller.signal.aborted)firstIdle=setTimeout(releaseFirst,60000).unref();}
    });
    firstReady=first.then(()=>{},()=>{});
    const task=first.then(async readings=>{
      checkVersion();
      entry.initial=readings;
      const {id:nextScope,scope}=scopeFor(root);
      clearTimeout(scope.idle);
      scope.pending++;
      try{
        const result=await scope.recognizer.recognize(item,verifiedAssessmentAudio(dataDir,item),controller.signal,readings,checkVersion);
        checkVersion();
        entry.outcome=result;
        return result;
      }finally{
        scope.pending--;
        if(!scope.pending&&!controller.signal.aborted){
          const idleScope=scope;
          scope.idle=setTimeout(()=>release(nextScope,idleScope),90000).unref();
        }
      }
    });
    entry={task,signature:signature(root,item)};
    entries.set(id,entry);
    active.add(task);
    void task.then(()=>active.delete(task),()=>{entry.failed=true;active.delete(task);});
    return task;
  }
  return {peek,evaluate,warm,
    forget(round:AssessmentSession){for(const item of round.items)entries.delete(key(round,item));},
    async close(){controller.abort();releaseFirst();for(const [id,scope] of scopes)release(id,scope);await Promise.allSettled(active);entries.clear();}
  };
}
