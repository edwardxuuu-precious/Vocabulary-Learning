import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {gunzip} from 'node:zlib';
import type {SpeechObservation} from '../shared/system-assessment.ts';
import {readingSpelling} from './assessment-annotation.ts';
import type {SpeechPart} from './assessment-answer-turn.ts';

// Read only the optional, installed CMU dictionary. No child audio, candidate
// words or lookup history are kept in the dictionary.
export function practiceDictionary(model:string){
  let source:Promise<string>|undefined;
  return async (term:string)=>{
    if(!/^[a-z]{2,32}$/.test(term))return;
    source??=readFile(join(model,'..','child-phones','cmudict.dict.gz'))
      .then(bytes=>promisify(gunzip)(bytes)).then(bytes=>'\n'+bytes.toString('utf8')).catch(()=>'');
    const data=await source;
    const start=data.indexOf('\n'+term+' ');
    if(start<0)return;
    const end=data.indexOf('\n',start+1);
    return data.slice(start+term.length+2,end<0?undefined:end).split('#',1)[0].trim().split(/\s+/);
  };
}

// Compare complete pronunciations. Limit feedback to a single stressed
// vowel between identical consonants, or a weak vowel inside an initial
// stop/liquid cluster, possibly accompanied by a devoiced final consonant.
export function practiceVariation(target:string[],heard:string[]){
  if(target.length<3||!target.every(p=>/^[A-Z]+[012]?$/.test(p)))return;
  if(target.length===heard.length){
    const changed=target.findIndex((p,i)=>p!==heard[i]);
    if(changed>0&&changed<target.length-1&&[target[changed],heard[changed]].sort().join(' ')==='AE1 EH1'
      &&target.every((p,i)=>i===changed||p===heard[i]&&!/\d/.test(p)))return 'vowel';
  }
  if(heard.length!==target.length+1||heard[1]!=='AH0'||!/^[PBKGDT]$/.test(target[0])
    ||!/^[LR]$/.test(target[1])||!target[2].endsWith('1'))return;
  const unvoiced=new Set(['Z S','B P','D T','G K','V F']);
  const same=target.every((p,i)=>p===heard[i===0?0:i+1]||
    i===target.length-1&&unvoiced.has(p+' '+heard[i+1]));
  if(same)return 'cluster';
}

type Dictionary=ReturnType<typeof practiceDictionary>;
type Repeat=()=>Promise<SpeechObservation[]>;

/** A positive cue to listen to the example, never a second vote or a score. */
export async function closePracticeReading(term:string,rows:SpeechObservation[],parts:SpeechPart[],
  lookup:Dictionary,repeat:Repeat){
  const target=readingSpelling(term);
  if(!/^[a-z]{2,32}$/.test(target)||!parts.length||parts.length>3)return false;
  const last=parts.at(-1)!;
  if(last.voicedMs<160||last.endMs-last.startMs>1600)return false;
  if(parts.length>1&&(last.startMs-parts.at(-2)!.endMs<400||
    parts.slice(0,-1).some(part=>part.endMs-part.startMs>350)))return false;
  const sense=rows.find(row=>row.engine==='sense'&&row.usable);
  const vosk=rows.find(row=>row.engine==='vosk');
  if(!sense||!vosk||rows.some(row=>row.otherUsable||row.engine==='whisper'&&row.usable))return false;
  const word=readingSpelling(sense.text);
  const secondary=readingSpelling(vosk.text);
  // Only a separated false start may precede a single candidate. Do not
  // search inside a sentence, negation or an earlier attempt for a match.
  const alternate=parts.length>1?secondary.replace(/^(?:a|the) /,''):secondary;
  const exact=word===target;
  if(/\b(no|not|never)\b/.test(secondary))return false;
  if((exact&&!vosk.usable)||(!exact&&vosk.usable&&secondary!==target))return false;
  const candidate=exact?alternate:word;
  if(candidate===target||!/^[a-z]+$/.test(candidate))return false;
  const [expected,heard]=await Promise.all([lookup(target),lookup(candidate)]);
  if(!expected||!heard)return false;
  const variation=practiceVariation(expected,heard);
  if(!variation||!exact&&variation!=='vowel')return false;
  const repeated=await repeat();
  const again=repeated.find(r=>r.engine==='sense'&&r.usable);
  const other=repeated.find(r=>r.engine==='vosk');
  if(!again||!other||readingSpelling(again.text)!==target||repeated.some(r=>r.otherUsable))return false;
  if(exact)return other.usable&&readingSpelling(other.text)===alternate;
  return !other.usable||readingSpelling(other.text)===target;
}
