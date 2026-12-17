import type {PracticeFeedback} from '../shared/contracts.ts';
import type {SpeechObservation} from '../shared/system-assessment.ts';
import {equivalentSpelling,readingSpelling} from './assessment-annotation.ts';
import {audioRange,speechParts} from './assessment-answer-turn.ts';
import {openLocalAssessmentStt,type LocalAssessmentRuntime} from './integrations/assessment-local.ts';
import {closePracticeReading,practiceDictionary} from './practice-pronunciation.ts';

export type PracticeListener = (audio:Buffer,signal:AbortSignal)=>Promise<SpeechObservation[]>;

const hesitation=/^(?:ah|uh|um|hmm|hm|er|eh|ha|mm|aw|aww)$/;

// A single guess, a conflicting word or two windows of the same recognizer
// cannot establish either a match or a reason to suggest a different reading.
function compareReadings(expected:string,rows:SpeechObservation[]):PracticeFeedback|'verify' {
  const target=readingSpelling(expected);
  const readings=new Set<string>(),engines=new Set<string>();
  for(const row of rows){
    if(row.engine==='child-phones')continue;
    const observe=(text:string,usable:boolean,confidence?:number)=>{
      if(!usable)return;
      const word=readingSpelling(text);
      const matches=word===target||equivalentSpelling(target,word)
        ||(target==='our'&&word==='hour')||(target==='hour'&&word==='our');
      // A standalone hesitation is neither a rival word nor a vote for the target.
      // Leave whole phrases and real alternatives (including "all") intact.
      if(!matches&&hesitation.test(word))return;
      // An isolated letter name (e.g. "h") is not an independent English word.
      if(!matches&&/^[b-hj-z]$/.test(word))return;
      readings.add(matches?target:word);
      if(row.engine!=='vosk'||(confidence??0)>=.85)engines.add(row.engine);
    };
    observe(row.text,row.usable,row.confidence);
    if(row.otherUsable)observe(row.otherText??row.text,true,row.otherConfidence??row.confidence);
  }
  // Another engine can corroborate one word, but it cannot undo conflicting
  // evidence or turn zero reliable readings into two. Don't wait in those cases.
  if(readings.size!==1||!engines.size)return 'unclear';
  if(engines.size===1)return 'verify';
  if(readings.has(target))return 'matched';
  const [word]=readings;
  // Avoid treating hesitation, a whole sentence or noise as an identified rival.
  return /^[a-z]+(?:'[a-z]+)?$/.test(word)&&word!=='oh'
    ?'different':'unclear';
}

/** Only discard a brief burst at the physical start, followed by sustained
 * quiet and one complete utterance. Never cherry-pick a word after a restart. */
export function practiceVerificationAudio(wav:Buffer,parts:ReturnType<typeof speechParts>,sample:Buffer){
  if(parts.length!==2)return sample;
  const [edge,word]=parts;
  if(edge.startMs!==0||edge.endMs>100||word.startMs-edge.endMs<400||word.voicedMs<160)return sample;
  return audioRange(wav,{startMs:word.startMs-200,endMs:Math.min((wav.length-44)/32,word.endMs+200)});
}

export function practiceVerdict(expected:string,rows:SpeechObservation[]):PracticeFeedback {
  const result=compareReadings(expected,rows);
  if(result!=='verify')return result;
  // The pair can agree below the threshold for a clear match. A third
  // independent, identical transcription merits a cue, never a pass.
  const target=readingSpelling(expected);
  if(!/^[a-z]{3,}$/.test(target)||hesitation.test(target)||rows.length!==3||
    rows.some(row=>row.otherUsable||readingSpelling(row.text)!==target))return 'unclear';
  const sense=rows.find(row=>row.engine==='sense');
  const vosk=rows.find(row=>row.engine==='vosk');
  return sense?.usable&&vosk?.usable&&(vosk.confidence??0)>=.75&&rows.some(row=>row.engine==='whisper')
    ?'close':'unclear';
}

type Worker=ReturnType<typeof openLocalAssessmentStt>;
/** One bounded, in-memory answer per profile. No historical recognition or learning writes. */
export function createPracticeFeedback(runtime?:LocalAssessmentRuntime,listen?:PracticeListener,deadlineMs=4000){
  const lookup=runtime&&!listen?practiceDictionary(runtime.model):undefined;
  let pair:Worker|undefined,english:Worker|undefined,idle:NodeJS.Timeout|undefined;
  let latest:{id:string;result:Promise<PracticeFeedback>;expire:()=>void}|undefined;
  let queue=Promise.resolve();
  let running:AbortController|undefined;
  let closed=false;
  function release(){
    clearTimeout(idle);
    pair?.close();pair=undefined;
    english?.close();english=undefined;
  }
  function warm(){
    if(closed||!runtime||listen)return;
    clearTimeout(idle);
    try{
      pair??=openLocalAssessmentStt(runtime,true);
      if(runtime.englishModel)english??=openLocalAssessmentStt({...runtime,model:runtime.englishModel});
    }catch{release();}
    idle=setTimeout(release,90000).unref();
  }
  async function recognize(term:string,wav:Buffer,signal:AbortSignal,expired:()=>boolean):Promise<PracticeFeedback>{
    if(!listen&&!pair)return 'unavailable';
    const parts=speechParts(wav);
    if(!parts.length)return 'unclear';
    const startMs=Math.max(0,parts[0].startMs-200);
    const endMs=Math.min((wav.length-44)/32,parts.at(-1)!.endMs+200);
    const sample=audioRange(wav,{startMs,endMs});
    const observations=listen?await listen(sample,signal):
      (await pair!.transcribe(sample,'en',signal,undefined,true)).observations??[];
    signal.throwIfAborted();
    if(expired())return 'timeout';
    const first=compareReadings(term,observations);
    if(first==='matched'||first==='different')return first==='different'&&parts.length>1?'unclear':first;
    if(endMs-startMs>4000)return 'unclear';
    // The two checks use different workers and share the same deadline.
    // The optional pronunciation cue cannot override a reliable word.
    const verify=first==='verify'&&english
      ?english.transcribe(practiceVerificationAudio(wav,parts,sample),'en',signal,undefined,true,undefined,false,{mode:'practice-word'})
      :undefined;
    const near=lookup&&closePracticeReading(term,observations,parts,lookup,async()=>{
      if(expired()||!pair)return [];
      const tail=audioRange(wav,{startMs:Math.max(0,parts.at(-1)!.startMs-200),endMs});
      return (await pair.transcribe(tail,'en',signal,undefined,true,undefined,false,{mode:'practice-slow'})).observations??[];
    });
    const [check,close]=await Promise.all([verify,near]);
    if(check?.windowConflict)return 'unclear';
    const extra=check?.observations?.filter(r=>r.engine==='whisper')??[];
    if(extra.length){
      const verdict=practiceVerdict(term,[...observations,...extra]);
      if(verdict!=='unclear'||extra.some(row=>row.usable||row.otherUsable))
        return verdict==='different'&&parts.length>1?'unclear':verdict;
    }
    return close?'close':'unclear';
  }
  function start(id:string,term:string,wav:Buffer){
    if(closed||latest?.id===id)return;
    latest?.expire();
    warm();
    // The display deadline also includes queueing time. Never kill a cold
    // worker on that short deadline or every following word must load it again.
    let resolve!:(value:PracticeFeedback)=>void;
    const result=new Promise<PracticeFeedback>(done=>{resolve=done;});
    let expired=false;
    const expire=()=>{expired=true;clearTimeout(timer);resolve('timeout');};
    const timer=setTimeout(expire,deadlineMs);
    latest={id,expire,result};
    queue=queue.then(async()=>{
      if(expired||closed)return;
      const controller=running=new AbortController();
      const watchdog=setTimeout(()=>controller.abort(),15000);
      try{
        resolve(await recognize(term,wav,controller.signal,()=>expired));
      }catch{
        release();
        resolve('unavailable');
      }finally{
        clearTimeout(watchdog);clearTimeout(timer);running=undefined;
      }
    });
  }
  return {
    warm,start,
    result:(id:string)=>latest?.id===id?latest.result:undefined,
    close(){closed=true;latest?.expire();latest=undefined;running?.abort();release();},
  };
}
