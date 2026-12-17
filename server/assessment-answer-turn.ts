import type {AssessmentItem} from '../shared/contracts.ts';
import type {LocalRecognition} from './integrations/assessment-local.ts';
import type {SpeechObservation} from '../shared/system-assessment.ts';

export interface SpeechPart {startMs:number;endMs:number;voicedMs:number}
export interface AnswerRange {startMs:number;endMs:number}
const frameMs=20, bytesPerMs=32;

/** Find sustained quiet between utterances in the validated 16 kHz mono PCM recording. */
export function speechParts(wav:Buffer):SpeechPart[] {
  const levels:number[]=[];
  for(let start=44;start<wav.length;start+=frameMs*bytesPerMs){
    const end=Math.min(wav.length,start+frameMs*bytesPerMs);
    let sum=0;
    for(let i=start;i+1<end;i+=2)sum+=(wav.readInt16LE(i)/32768)**2;
    levels.push(Math.sqrt(sum/((end-start)/2)));
  }
  const sorted=[...levels].sort((a,b)=>a-b);
  const threshold=Math.max(.008,Math.min(.05,3*sorted[Math.floor(sorted.length*.2)]),.065*sorted[Math.floor(sorted.length*.95)]);
  const parts:SpeechPart[]=[];
  for(let i=0;i<levels.length;i++){
    if(levels[i]<threshold)continue;
    const startMs=i*frameMs,endMs=Math.min(startMs+frameMs,(wav.length-44)/bytesPerMs);
    const last=parts.at(-1);
    if(last&&startMs-last.endMs<280){
      last.endMs=endMs;last.voicedMs+=endMs-startMs;
    }else parts.push({startMs,endMs,voicedMs:endMs-startMs});
  }
  return parts.filter(part=>part.voicedMs>=60);
}

export function audioRange(wav:Buffer,range:AnswerRange){
  const samples=wav.subarray(44+Math.round(range.startMs*16)*2,44+Math.round(range.endMs*16)*2);
  const audio=Buffer.concat([wav.subarray(0,44),samples]);
  audio.writeUInt32LE(audio.length-8,4);audio.writeUInt32LE(samples.length,40);
  return audio;
}

function tokens(text:string){
  return text.toLowerCase().match(/[a-z0-9]+(?:['’][a-z]+)?|[\u3400-\u9fff]/gu)??[];
}
const fillers=/^(?:m+|hm+|um+|uh+|erm|嗯+|呃+)$/iu;
function clearTexts(probe:LocalRecognition){
  return (probe.evidence??[]).map(row=>row.text.trim()).filter(text=>tokens(text).length&&!fillers.test(tokens(text).join('')));
}

function stillVoicedAtCut(wav:Buffer,part:SpeechPart){
  if((wav.length-44)/bytesPerMs-part.endMs>5)return false;
  let peak=0,tailEnergy=0,tailCount=0;
  for(let i=44+part.startMs*bytesPerMs;i+1<wav.length;i+=2){
    const amp=Math.abs(wav.readInt16LE(i));
    peak=Math.max(peak,amp);
    if(i>=wav.length-20*bytesPerMs){tailEnergy+=amp*amp;tailCount++;}
  }
  return Math.sqrt(tailEnergy/Math.max(tailCount,1))>peak*.12;
}

function agreedWord(rows:SpeechObservation[]){
  const words=new Set(rows.map(row=>tokens(row.text).join(' ')));
  if(words.size!==1||!rows.some(r=>r.engine==='sense'&&r.usable)||!rows.some(r=>r.engine==='vosk'&&r.usable&&(r.confidence??0)>=.85))return;
  const [word]=words;
  if(/^[a-z]+$/.test(word)&&!fillers.test(word)&&rows.every(r=>!r.otherText||tokens(r.otherText).join(' ')===word))return word;
}

/** Decide boundaries before grading. An earlier match never wins over a later complete attempt. */
export async function lastAnswerRange(item:AssessmentItem,wav:Buffer,listen:(range:AnswerRange)=>Promise<LocalRecognition>,
  wholeReadings?:()=>Promise<SpeechObservation[]>):Promise<AnswerRange|undefined>{
  const parts=speechParts(wav);
  if(parts.length<2)return;
  const duration=(wav.length-44)/bytesPerMs;
  const startOf=(index:number)=>Math.max(0,parts[index].startMs-120);
  let last=parts.length-1,endMs=Math.min(duration,parts[last].endMs+140);

  // Short noise or a cut-off onset at the physical end is not a complete new answer.
  while(last>0){
    const tail=await listen({startMs:startOf(last),endMs});
    const words=clearTexts(tail).map(text=>tokens(text).join(' '));
    const corroborated=words.some((word,i)=>words.indexOf(word)<i);
    const candidates=(tail.observations??[]).flatMap(row=>[row.text,...(row.otherText?[row.otherText]:[])]);
    const fillerOnly=candidates.length>0&&candidates.every(text=>fillers.test(tokens(text).join('')));
    const cutOff=parts[last].voicedMs<160&&stillVoicedAtCut(wav,parts[last])&&!corroborated;
    if(!cutOff&&!fillerOnly&&(words.length||parts[last].voicedMs>=100))break;
    last--;endMs=Math.min(startOf(last+1),parts[last].endMs+140);
  }
  const sentence=item.dimension==='zh-en'&&item.cue?.sentence&&item.response?.cueVersion===item.cue.version
    ?tokens(item.cue.sentence.replace('___',item.word.term)).join(' '):'';
  for(let i=last;i>0;i--){
    const prior=parts[i-1];
    const afterLongPause=item.dimension==='read'&&i===last&&parts[i].startMs-prior.endMs>=1000;
    if(prior.voicedMs<100&&!afterLongPause&&!wholeReadings)continue;
    const startMs=startOf(i);
    const earlier=await listen({startMs:startOf(i-1),endMs:Math.min(startMs,prior.endMs+140)});
    const texts=clearTexts(earlier).map(text=>tokens(text).join(' '));
    // A pause within a sentence or after a negation is not a new answer.
    const negation=(text:string)=>/\b(?:not|never)$/.test(text)||text==='no'||/(?:不|没|不 是)$/.test(text);
    if(texts.some(text=>negation(text)||sentence.startsWith(text+' '))||
      earlier.quietLeadIn===false&&earlier.observations?.some(row=>negation(tokens(row.text).join(' '))))continue;
    if(sentence&&texts.some(text=>(' '+sentence+' ').includes(' '+text+' '))){
      const following=await listen({startMs,endMs});
      const tails=(following.observations??[]).map(row=>tokens(row.text).join(' ')).filter(Boolean);
      if(texts.some(before=>tails.some(after=>(' '+sentence).endsWith(' '+before+' '+after))))continue;
    }
    if(texts.some(text=>text.includes(' ')&&/\b(?:the|an|my|your|to|and|but|because)$/.test(text)))continue;
    if(wholeReadings&&parts.length===2&&i===1&&item.dimension==='read'){
      const tail=await listen({startMs,endMs});
      const ending=agreedWord(tail.observations??[]);
      if(ending&&!stillVoicedAtCut(wav,parts[i])){
        const wholeRows=await wholeReadings();
        if(wholeRows.some(r=>r.usable&&/^(?:no|not|never) /.test(tokens(r.text).join(' '))))return;
        if(texts.some(first=>/^(?:a|an|the|my|your)$/.test(first)&&
          wholeRows.some(row=>row.usable&&tokens(row.text).join(' ')===first+' '+ending)))return;
        const whole=agreedWord(wholeRows);
        // Keep both halves of a word spoken with a pause.
        if(whole&&whole!==ending&&texts.some(first=>first+ending===whole))return;
        if(earlier.quietLeadIn&&whole===ending)return {startMs,endMs};
      }
    }
    if(afterLongPause){
      const tail=await listen({startMs,endMs});
      const votes=new Map<string,Set<string>>();
      for(const row of tail.evidence??[]){
        const word=tokens(row.text).join(' ');
        if(!/^[a-z]+$/.test(word)||fillers.test(word)||row.engine==='child-phones')continue;
        const voters=votes.get(word)??new Set();
        voters.add(row.engine);
        votes.set(word,voters);
      }
      if(!tail.windowConflict&&[...votes.values()].some(voters=>voters.size>=2))return {startMs,endMs};
    }
    if(prior.voicedMs<100)continue;
    if(texts.some(text=>text===sentence || (item.dimension==='en-zh'
      ? /^[\u3400-\u9fff ]+$/u.test(text)
      : !text.includes(' ')||text.split(' ').length>=3||/\b(?:i mean|sorry|no)$/.test(text))))return {startMs,endMs};
  }
  if(last<parts.length-1)return {startMs:0,endMs};
}
