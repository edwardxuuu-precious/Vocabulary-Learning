import type {AssessmentItem,GameWord} from '../shared/contracts.ts';
import type {SpeechObservation} from '../shared/system-assessment.ts';
import {annotateLocalAnswer,judgeSystemOralAnswer,matchesSpokenSentence,nearReadingJudgment,readingSpelling,reliableWordReadings} from './assessment-annotation.ts';
import {audioRange,lastAnswerRange,speechParts,type AnswerRange} from './assessment-answer-turn.ts';
import {openAssessmentChildPhones,openLocalAssessmentStt,type LocalAssessmentRuntime,type LocalSpeechCandidate,type LocalRecognition,type TurnCheck} from './integrations/assessment-local.ts';
import {IntegrationError} from './integrations/errors.ts';
import {compareEnglishPronunciations} from './integrations/nova.ts';

export type RecognizeSystemAudio=(audio:Buffer,language:'en'|'zh',signal:AbortSignal)=>Promise<LocalSpeechCandidate[]>;

/** Short answers finish early only on corroborated positives. All other decisions use the full decoder. */
export function canFinishShortReading(item:AssessmentItem,judgment:ReturnType<typeof judgeSystemOralAnswer>,rows:SpeechObservation[],words:GameWord[]){
  if(item.dimension!=='read'||judgment.result!=='correct')return false;
  if(judgment.reason==='near-pronunciation')return true;
  const matches=(text:string)=>annotateLocalAnswer(item,{text,certainty:'clear',at:item.response!.answeredAt,responseVersion:item.response!.version},words).verdict==='matched';
  const corroborators=new Set<string>();
  for(const row of rows){
    if(row.usable&&!matches(row.text)||row.otherUsable&&!matches(row.otherText??row.text))return false;
    if(matches(row.text)||row.otherText&&matches(row.otherText))corroborators.add(row.engine);
  }
  return corroborators.size>=2;
}

export function openSystemOralRecognition(roundWords:GameWord[],options:{runtime?:LocalAssessmentRuntime;recognize?:RecognizeSystemAudio;dataDir?:string}){
  const terms=[...new Set(roundWords.map(word=>word.term.toLowerCase()))].filter(term=>/^[a-z]+$/.test(term));
  let englishWorker:ReturnType<typeof openLocalAssessmentStt>|undefined;
  let englishReady=Promise.resolve();
  let worker:ReturnType<typeof openLocalAssessmentStt>|undefined;
  let phones:ReturnType<typeof openAssessmentChildPhones>;
  let decoderReady=Promise.resolve();
  let phoneReady=Promise.resolve();
  const compactRuntime=options.runtime?.compactModel&&!options.recognize?{...options.runtime,model:options.runtime.compactModel}:undefined;
  let compactWorker:ReturnType<typeof openLocalAssessmentStt>|undefined;
  let compactReady=Promise.resolve();
  // Boundary probes use two unprompted offline engines. Long corrections never occupy
  // the full Whisper queue merely to locate the final answer.
  let scoutWorker:ReturnType<typeof openLocalAssessmentStt>|undefined;
  let scoutReady=Promise.resolve();
  function scout(audio:Buffer,signal:AbortSignal,initial?:SpeechObservation[]){
    const task=scoutReady.then(async()=>{
      signal.throwIfAborted();
      scoutWorker??=openLocalAssessmentStt(options.runtime!,true);
      try{return await scoutWorker.transcribe(audio,'en',signal,undefined,true,initial,false,{mode:'scout'});}
      catch(error){scoutWorker.close();scoutWorker=undefined;throw error;}
    });
    scoutReady=task.then(()=>{},()=>{});
    return task;
  }
  async function assess(item:AssessmentItem,answer:Buffer,outcome:LocalRecognition,signal:AbortSignal,quick=false){
    const language=item.dimension==='en-zh'?'zh':'en';
    const evidence=outcome.evidence;
    if(!evidence)throw new IntegrationError('ASSESSMENT_LOCAL_UNAVAILABLE','本机语音识别暂时不可用，可以重新识别。');
    const observations:SpeechObservation[]=outcome.observations??evidence.map(candidate=>({...candidate,usable:true}));
    const conflict={result:'unconfirmed' as const,engines:[],reason:'window-conflict' as const};
    let judgment=outcome.windowConflict?conflict:judgeSystemOralAnswer(item,evidence,roundWords,observations);
    const term=item.word.term.toLowerCase();
    const wordOnlyCloze=item.dimension==='zh-en'&&!!item.cue?.sentence&&item.response?.cueVersion===item.cue.version
      &&observations.filter(r=>r.usable).every(r=>/^[a-z]+$/.test(readingSpelling(r.text)));
    const wordReadings=reliableWordReadings(item.dimension==='read'||wordOnlyCloze?observations:[]);
    const spellings=new Set([...wordReadings.values()].flatMap(words=>[...words])
      .filter(word=>word!==term&&/^[a-z]{1,48}$/.test(word)));
    if(outcome.windowConflict&&!spellings.size)return {judgment,observations};
    let lexical:Awaited<ReturnType<typeof compareEnglishPronunciations>>|undefined;
    if(quick&&options.dataDir&&!outcome.windowConflict&&judgment.result==='unconfirmed'&&wordReadings.size>=2&&spellings.size){
      const comparisons=await compareEnglishPronunciations(options.dataDir,term,[...spellings],signal);
      lexical=comparisons;
      const close=nearReadingJudgment(item,observations,comparisons);
      if(close){
        for(const row of observations){
          const match=row.usable?comparisons.get(readingSpelling(row.text)):undefined;
          if(match)row.pronunciationMatch={term,accent:match.accent,...(match.kind==='near'?{kind:'near'}:{})};
        }
        return {judgment:close,observations};
      }
    }
    const isolatedWord=item.dimension==='read'||evidence.every(candidate=>readingSpelling(candidate.text).split(/\s+/).length===1);
    const checkPhones=!quick||isolatedWord&&(item.dimension==='read'||answer.length<=44+4*32000);
    if(options.runtime&&checkPhones&&(judgment.result==='unconfirmed'||judgment.reason==='single-clear-match')&&language==='en'&&evidence.length&&terms.includes(term)){
      phones??=openAssessmentChildPhones(options.runtime,terms);
      if(phones&&await phones.ready){
        const alternatives=[...new Set([...spellings,...terms])].filter(word=>word!==term)
          .map(word=>({word,requireExactPhones:true,transcribedRival:spellings.has(word)}));
        const model=phones;
        const check=phoneReady.then(()=>model.review(term,answer,signal,alternatives));
        phoneReady=check.then(()=>{},()=>{});
        const phone=await check.catch(()=>undefined);
        const heard=phone?.supported?term:phone?.differentWord;
        if(heard||phone?.heard)observations.push({engine:'child-phones',text:heard??phone!.heard!,usable:!!heard});
        if(heard&&!outcome.windowConflict)judgment=judgeSystemOralAnswer(item,[...evidence,{engine:'child-phones',text:heard}],roundWords,observations);
      }
    }
    if(judgment.result!=='correct'&&options.dataDir&&wordReadings.size>=2){
      const comparisons=lexical??await compareEnglishPronunciations(options.dataDir,term,[...spellings],signal);
      for(const row of observations){
        if(!row.usable||row.engine==='child-phones')continue;
        const comparison=comparisons.get(readingSpelling(row.text));
        if(comparison)row.pronunciationMatch={term,accent:comparison.accent,...(comparison.kind==='near'?{kind:'near'}:{})};
      }
      judgment=nearReadingJudgment(item,observations,comparisons)
        ??(outcome.windowConflict?conflict:judgeSystemOralAnswer(item,observations.filter(row=>row.usable),roundWords,observations));
    }
    return {judgment,observations};
  }
  return {
    warm(){
      if(!options.runtime||options.recognize)return;
      if(options.runtime.englishModel)scoutWorker??=openLocalAssessmentStt(options.runtime,true);
      if(options.runtime.englishModel)englishWorker??=openLocalAssessmentStt({...options.runtime,model:options.runtime.englishModel});
      else worker??=openLocalAssessmentStt(options.runtime);
      if(compactRuntime&&!options.runtime.englishModel)compactWorker??=openLocalAssessmentStt(compactRuntime);
      phones??=openAssessmentChildPhones(options.runtime,terms);
    },
    async recognize(item:AssessmentItem,audio:Buffer,signal:AbortSignal,originalReadings?:SpeechObservation[],checkCurrent:()=>void=()=>{}){
      type Decision={judgment:ReturnType<typeof judgeSystemOralAnswer>;observations:SpeechObservation[];finalAnswer?:AnswerRange};
      async function evaluate(fast:boolean):Promise<Decision>{
        checkCurrent();
        const language=item.dimension==='en-zh'?'zh':'en';
        const decode=async(bytes:Buffer,check?:TurnCheck,english=false):Promise<LocalRecognition>=>{
          checkCurrent();signal.throwIfAborted();
          if(options.recognize){
            const evidence=await options.recognize(bytes,language,signal);
            return {text:'',certainty:'uncertain',evidence,observations:evidence.map(candidate=>({...candidate,usable:true}))};
          }
          if(!options.runtime)throw new IntegrationError('ASSESSMENT_LOCAL_UNAVAILABLE','本机语音识别暂时不可用，可以重新识别。');
          if(english&&options.runtime.englishModel){
            englishWorker??=openLocalAssessmentStt({...options.runtime,model:options.runtime.englishModel});
            try{return await englishWorker.transcribe(bytes,language,signal,undefined,true,bytes===audio?originalReadings:undefined,false,check);}
            catch(error){englishWorker.close();englishWorker=undefined;throw error;}
          }
          worker??=openLocalAssessmentStt(options.runtime);
          try{return await worker.transcribe(bytes,language,signal,undefined,true,bytes===audio?originalReadings:undefined,false,check);}
          catch(error){worker.close();worker=undefined;throw error;}
        };
        // The Python decoder accepts one call at a time. Phone and dictionary checks use other processes.
        const fastEnglish=fast&&language==='en'&&!!options.runtime?.englishModel&&!options.recognize;
        const listen=(bytes:Buffer,check?:TurnCheck)=>{
          if(fastEnglish){
            const task=englishReady.then(()=>decode(bytes,check,true));
            englishReady=task.then(()=>{},()=>{});
            return task;
          }
          const task=decoderReady.then(()=>decode(bytes,check));
          decoderReady=task.then(()=>{},()=>{});
          return task;
        };
        const localEnglish=fastEnglish;
        const samples=new Map<string,Buffer>();
        const probeViews=new Map<string,LocalRecognition>();
        const sample=(range:AnswerRange)=>{
          const key=range.startMs+':'+range.endMs;
          if(!samples.has(key))samples.set(key,audioRange(audio,range));
          return samples.get(key)!;
        };
        const speech=language==='en'?speechParts(audio):[];
        const duration=(audio.length-44)/32;
        const wholeWord=speech.length===1&&speech[0].voicedMs>=160&&duration-speech[0].endMs>=40;
        if(fastEnglish&&wholeWord&&originalReadings?.length===2
          &&originalReadings.every(row=>row.usable&&!row.otherText&&(row.engine!=='vosk'||(row.confidence??0)>=.85))
          &&new Set(originalReadings.map(r=>r.engine)).size===2){
          const unanimous=judgeSystemOralAnswer(item,originalReadings,roundWords,originalReadings);
          if(unanimous.result==='correct'&&unanimous.reason==='confirmed')
            return {judgment:unanimous,observations:originalReadings};
        }
        const shortReading=item.dimension==='read'&&audio.length<=44+4*32000;
        const parts=shortReading?speech:[];
        const paused=shortReading&&parts.length>1;
        const heard=new Map<string,LocalRecognition>();
        const listenRange=async(range:AnswerRange,forBoundary=true)=>{
          const key=range.startMs+':'+range.endMs;
          const cached=heard.get(key);
          if(cached&&(forBoundary||!cached.boundaryReadings))return cached;
          if(localEnglish&&forBoundary){
            checkCurrent();
            const probe=probeViews.get(key)??await scout(sample(range),signal);
            probeViews.set(key,probe);
            // If a probe cannot resolve any speech the complete decoder still distinguishes
            // silence, a negated answer and a weak but complete final word.
            if(probe.evidence?.length&&!probe.windowConflict){
              const consensus=new Set(probe.evidence.map(r=>readingSpelling(r.text)));
              if(!fastEnglish||probe.evidence.length>=2&&consensus.size===1)return probe;
              if(probe.boundaryReadings){
                const third=await listen(sample(range),{mode:'scored',readings:probe.boundaryReadings});
                heard.set(key,third);
                return third;
              }
            }
          }
          const mode=forBoundary?'boundary':'short-turn';
          const recording=await listen(sample(range),paused?{mode,readings:cached?.boundaryReadings}:undefined);
          heard.set(key,recording);
          return recording;
        };
        let wholeProbe:LocalRecognition|undefined;
        const wholeReadings=paused?async()=>{
          if(originalReadings)return originalReadings;
          wholeProbe??=await listen(audio,{mode:'boundary'});
          return wholeProbe.observations??[];
        }:undefined;
        if(fastEnglish&&originalReadings?.some(r=>r.usable&&matchesSpokenSentence(item,r.text))){
          const heardWhole=await listen(audio);
          const support=heardWhole.observations?.filter(r=>matchesSpokenSentence(item,r.text))??[];
          const tail=speech.at(-1);
          const expected=item.cue!.sentence!.replace('___',item.word.term).toLowerCase().match(/[a-z']+/g)?.at(-1);
          if(tail&&expected&&!heardWhole.windowConflict&&new Set(support.map(r=>r.engine)).size>=2){
            const end=await scout(sample({startMs:Math.max(0,tail.startMs-120),endMs:Math.min((audio.length-44)/32,tail.endMs+140)}),signal);
            const ending=end.evidence??[];
            if(ending.length&&!end.windowConflict&&ending.every(r=>readingSpelling(r.text).split(/\s+/).at(-1)===expected)){
              const graded=await assess(item,audio,heardWhole,signal,true);
              if(graded.judgment.result==='correct')return {...graded,finalAnswer:undefined};
            }
          }
        }
        const finalAnswer=await lastAnswerRange(item,audio,listenRange,wholeReadings);
        if(localEnglish){
          const bytes=finalAnswer?sample(finalAnswer):audio;
          const key=finalAnswer?finalAnswer.startMs+':'+finalAnswer.endMs:'whole';
          const quick=probeViews.get(key)??await scout(bytes,signal,finalAnswer?undefined:originalReadings);
          probeViews.set(key,quick);
          if(!quick.windowConflict&&quick.evidence?.length){
            const initial=judgeSystemOralAnswer(item,quick.evidence,roundWords,quick.observations);
            const positive=initial.result==='correct'&&['confirmed','sentence-agreement','same-pronunciation'].includes(initial.reason);
            const conflictingView=quick.observations?.some(row=>row.otherUsable&&row.otherText&&
              annotateLocalAnswer(item,{text:row.otherText,certainty:'clear',at:item.response!.answeredAt,responseVersion:item.response!.version},roundWords).verdict!=='matched');
            if(positive&&!conflictingView)return {judgment:initial,observations:quick.observations!,finalAnswer};
            if(item.dimension==='read'&&initial.result!=='incorrect'){
              const checked=await assess(item,bytes,quick,signal,true);
              if(canFinishShortReading(item,checked.judgment,checked.observations,roundWords))
                return {...checked,finalAnswer};
            }
          }
        }
        if(!fastEnglish&&compactRuntime&&parts.length===1){
          const pair=originalReadings?.filter(r=>r.usable);
          const checkPair=pair?.length===2&&pair.some(r=>readingSpelling(r.text)===readingSpelling(item.word.term));
          for(const stableOnly of checkPair?[true,false]:[false]){
            const quick=compactReady.then(async()=>{
              signal.throwIfAborted();
              compactWorker??=openLocalAssessmentStt(compactRuntime);
              try{return await compactWorker.transcribe(audio,'en',signal,undefined,true,originalReadings,stableOnly);}
              catch(error){compactWorker.close();compactWorker=undefined;throw error;}
            });
            compactReady=quick.then(()=>{},()=>{});
            const decoded=await quick.catch(()=>undefined);
            signal.throwIfAborted();
            if(!decoded)break;
            if(!decoded.evidence?.length||decoded.windowConflict)continue;
            const result=await assess(item,audio,decoded,signal);
            if(canFinishShortReading(item,result.judgment,result.observations,roundWords))return {...result,finalAnswer};
          }
        }
        const answer=finalAnswer?audioRange(audio,finalAnswer):audio;
        const probe=finalAnswer?await listenRange(finalAnswer):undefined;
        if(probe){
          const views=probe.boundaryReadings;
          if(views&&[views.original,views.prepared].every(rows=>rows.every(row=>row.usable
            &&readingSpelling(row.text)===readingSpelling(item.word.term)&&(row.engine!=='vosk'||(row.confidence??0)>=.85)))){
            const result=await assess(item,answer,probe,signal,fastEnglish);
            if(canFinishShortReading(item,result.judgment,result.observations,roundWords))return {...result,finalAnswer};
          }
        }
        const answerKey=finalAnswer?finalAnswer.startMs+':'+finalAnswer.endMs:'whole';
        const cachedViews=probeViews.get(answerKey)?.boundaryReadings;
        const rangeOpinion=finalAnswer?heard.get(answerKey):undefined;
        const outcome=fastEnglish&&rangeOpinion&&!rangeOpinion.boundaryReadings?rangeOpinion:
          fastEnglish&&cachedViews?await listen(answer,{mode:'scored',readings:cachedViews}):
          finalAnswer?await listenRange(finalAnswer,false):wholeProbe&&!wholeProbe.boundaryReadings?wholeProbe:await listen(answer);
        let result=await assess(item,answer,outcome,signal,fastEnglish);
        if(outcome.unanimousTurn){
          // A formal wrong answer, conflicting phone evidence, or a plausible target on the other
          // waveform warrants the second Whisper pass, even with three independent matching readings.
          const candidate=readingSpelling(outcome.text);
          const target=readingSpelling(item.word.term);
          const alternative=result.observations.some(row=>row.engine==='child-phones'&&row.usable&&readingSpelling(row.text)!==candidate);
          const near=candidate!==target&&(result.judgment.result==='correct'||result.observations.some(row=>row.pronunciationMatch));
          if(result.judgment.result==='incorrect'||alternative||near){
            const full=await listen(answer,{mode:'complete-turn',readings:probe?.boundaryReadings,
              preparedWhisper:outcome.observations?.find(row=>row.engine==='whisper')});
            result=await assess(item,answer,full,signal,fastEnglish);
          }
        }
        // Only an evidenced positive can finish on the fast path. The full verifier also
        // considers words that none of the smaller engines transcribed plausibly.
        if(fastEnglish&&result.judgment.result!=='correct')return evaluate(false);
        return {...result,finalAnswer};
      }
      return evaluate(true);
    },
    close(){worker?.close();englishWorker?.close();compactWorker?.close();scoutWorker?.close();phones?.close();},
  };
}
