import {chinese,meaningOptions} from '../shared/assessment-meaning.ts';
import type {AssessmentItem, AssessmentSpeechEngine, AssessmentTranscript, AssessmentVerdict, GameWord} from '../shared/contracts.ts';
import type {PronunciationComparison,RecognitionReason,SpeechObservation} from '../shared/system-assessment.ts';
import {validAssessmentCue} from '../shared/assessment-cues.ts';

type Suggestion={verdict:AssessmentVerdict;reason:string};

function english(text:string){
  return text.normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'").replace(/[^a-z'\s]/g,' ').trim().replace(/\s+/g,' ');
}

function sentenceWords(text:string){
  return text.normalize('NFKC').toLowerCase().replace(/[’‘]/g,"'")
    .replace(/\bi'm\b/g,'i am').replace(/\b(you|we|they)'re\b/g,'$1 are')
    .match(/[\p{L}\p{N}']+/gu)??[];
}

/** Explicit repair markers can separate attempts even without an audible pause. */
function afterCorrection(text:string,dimension:AssessmentItem['dimension']){
  const marker=dimension==='en-zh'
    ? /(?:不对[，,。！!\s]+|我说错了[，,。\s]*|我是说[，,。\s]*)/gu
    : /(?:\bi mean\b|\bsorry\b|(?:^|[,.;!?—])\s*no\b|^\s*[a-z'-]+\s+no\b)[\s,.:;—-]*/giu;
  const last=[...text.matchAll(marker)].at(-1);
  const rest=last&&text.slice(last.index!+last[0].length).trim();
  return rest&&/[\p{L}\p{N}]/u.test(rest)?rest:text;
}

// Only the frozen fill-in sentence can corroborate a lower-confidence transcript.
// Allow one restart of its opening and one echo of its last word.
export function matchesSpokenSentence(item:AssessmentItem,text:string){
  const cue=item.cue;
  if(item.dimension!=='zh-en'||!cue?.sentence||item.response?.cueVersion!==cue.version)return false;
  const expected=sentenceWords(cue.sentence.replace('___',item.word.term));
  if(expected.length<3)return false;
  const heard=sentenceWords(text);
  if(heard.length>expected.length&&heard.at(-1)===expected.at(-1)&&heard.at(-2)===expected.at(-1))heard.pop();
  const restart=heard.length-expected.length;
  if(restart<0||restart>=expected.length)return false;
  return heard.slice(0,restart).every((word,i)=>word===expected[i])
    &&expected.every((word,i)=>heard[restart+i]===word);
}

// Sound-equivalent spellings can occur in a transcript of an oral answer.
const englishEquivalents:Record<string,string[]>={ate:['eight','8'],be:['bee','b'],are:['r'],all:['awl'],at:['@'],but:['butt']};
export function equivalentSpelling(term:string,heard:string){
  return Object.hasOwn(englishEquivalents,term)&&englishEquivalents[term].includes(heard);
}
const shortWordRivals:Record<string,string[]>={
  but:['bat','bet','bit','bud','put','cut','hut','butter'],
  at:['it','ate','eight','add','hat','bat','pat','mat','cat','out'],
};

// In a frozen "are" cloze, an isolated non-rhotic /ɑː/ can be transcribed as "ah".
// Treat this as contextual evidence only when all three independent word recognizers agree.
const wordRecognizers = ['whisper', 'sense', 'vosk'] as const;
function agreesOnContextualAre(item:AssessmentItem, candidates:Map<AssessmentSpeechEngine,string>) {
  const cue = item.cue;
  if (item.dimension !== 'zh-en' || item.word.term.trim().toLowerCase() !== 'are'
    || item.response?.kind !== 'recording' || cue?.kind !== 'context' || cue.version !== item.response.cueVersion
    || !cue.sentence || !validAssessmentCue(cue,item.word)) return false;
  const word = (text = '') => text.trim().toLowerCase().replace(/[.!?,。！？，]+$/u, '');
  const readings = wordRecognizers.map(engine => word(candidates.get(engine)));
  const phones = candidates.get('child-phones');
  return readings.includes('ah') && readings.every(text => ['are', 'r', 'ah'].includes(text))
    && (phones === undefined || word(phones) === 'are');
}

function matchesSubjectAndVerb(item:AssessmentItem,text:string){
  const cue=item.cue;
  if(item.dimension!=='zh-en'||!cue?.sentence||cue.version!==item.response?.cueVersion)return false;
  const term=english(item.word.term);
  if(!['am','are','is'].includes(term))return false;
  const subject=cue.sentence.match(/^(I|you|we|they|he|she|it) ___(?=\s|[.!?])/i)?.[1].toLowerCase();
  return !!subject&&sentenceWords(text).join(' ')===subject+' '+term;
}
const confusableEnglish=new Set(['a','an','ah','am','are','r','or','our','at','it','the','be','b','bee','he','she','all','oh','o','to','too','two','no','know','i','eye']);

/** An uncertain transcription can be shown as a candidate, never as a clear wrong answer. */
export function annotateLocalAnswer(item:AssessmentItem,transcript:AssessmentTranscript,roundWords:GameWord[]):Suggestion{
  if(!transcript.text.trim())return {verdict:'unclear',reason:'自动识别未得到可辨认的回答，请回听原音。'};
  if(transcript.certainty==='uncertain')return {verdict:'unclear',reason:'识别到的内容把握不足，请按原音判断。'};
  if(item.dimension==='en-zh'){
    const heard=chinese(transcript.text);
    if(heard&&meaningOptions(item.word).includes(heard))return {verdict:'matched',reason:'识别到的中文回答与本题词义相符。'};
    const different=heard.length>=2&&roundWords.some(word=>word.id!==item.word.id&&meaningOptions(word).includes(heard));
    return different&&transcript.certainty==='clear'
      ?{verdict:'practice',reason:'识别到的中文回答更符合本轮另一词的词义，请对照原音。'}
      :{verdict:'unclear',reason:'暂时无法确定这个中文说法和本题词义是否相符，请回听判断。'};
  }
  const term=english(item.word.term),heard=english(transcript.text);
  const writtenAnswer=transcript.text.trim().toLowerCase().replace(/[.!?,。！？，]/g,'');
  if(term&&(sentenceWords(transcript.text).join(' ')===sentenceWords(item.word.term).join(' ')||matchesSpokenSentence(item,transcript.text)||matchesSubjectAndVerb(item,transcript.text)||englishEquivalents[term]?.includes(writtenAnswer))){
    return {verdict:'matched',reason:item.dimension==='read'?'识别到的英文词与题目相符。':'识别到的英文回答符合本题要求。'};
  }
  if(transcript.certainty==='clear'&&heard&&heard.split(' ').length===1&&heard.length>=3&&!confusableEnglish.has(term)&&!confusableEnglish.has(heard)&&roundWords.some(word=>english(word.term)===heard)){
    return {verdict:'practice',reason:'识别到的是本轮的另一个英文词，请回听确认。'};
  }
  return {verdict:'unclear',reason:'识别结果与目标词有差异，单凭转写无法确定是否读错。'};
}

export const readingSpelling=(text:string)=>text.trim().toLowerCase().replace(/[.!?,]+$/,'').trim();

export function reliableWordReadings(observations:SpeechObservation[]){
  const readings=new Map<AssessmentSpeechEngine,Set<string>>();
  for(const row of observations){
    if(row.engine==='child-phones')continue;
    const words=readings.get(row.engine)??new Set<string>();
    if(row.usable)words.add(readingSpelling(row.text));
    if(row.otherUsable)words.add(readingSpelling(row.otherText??row.text));
    if(words.size)readings.set(row.engine,words);
  }
  return readings;
}

/** A relaxed reading needs an independently heard target, including on either audio window.
 * Every other reliable reading must be accounted for, including the open acoustic check. */
export function nearReadingJudgment(item:AssessmentItem,observations:SpeechObservation[],comparisons:ReadonlyMap<string,PronunciationComparison>){
  if(item.dimension!=='read'||!comparisons.size)return;
  const term=readingSpelling(item.word.term);
  if(observations.some(row=>row.engine==='child-phones'&&row.usable&&readingSpelling(row.text)!==term))return;
  const readings=reliableWordReadings(observations);
  if(readings.size<2)return;
  const words=[...readings.values()].flatMap(set=>[...set]);
  if(!words.includes(term)||!words.some(s=>comparisons.get(s)?.kind==='near'))return;
  if(words.some(s=>s!==term&&(!comparisons.has(s)||shortWordRivals[term]?.includes(s))))return;
  return {result:'correct' as const,engines:[...readings.keys()],reason:'near-pronunciation' as const};
}

/** Votes are independent recognizers. A second window from the same model cannot add a vote. */
export function judgeSystemOralAnswer(item:AssessmentItem,candidates:{engine:AssessmentSpeechEngine;text:string}[],roundWords:GameWord[],observations:SpeechObservation[]=[]):{
  result:'correct'|'incorrect'|'unconfirmed';engines:AssessmentSpeechEngine[];reason:RecognitionReason;
}{
  const byEngine=new Map<AssessmentSpeechEngine,string>();
  const readingKey=(value:string)=>value.normalize('NFKC').trim().toLowerCase().replace(/[.!?,。！？，]+$/u,'');
  for(const candidate of candidates){
    const text=afterCorrection(candidate.text,item.dimension),previous=byEngine.get(candidate.engine);
    if(previous!==undefined&&readingKey(previous)!==readingKey(text))return {result:'unconfirmed',engines:[],reason:'disagreement'};
    byEngine.set(candidate.engine,text);
  }
  const matched:AssessmentSpeechEngine[]=[], alternatives=new Map<string,AssessmentSpeechEngine[]>();
  for(const [engine,text] of byEngine){
    const {verdict}=annotateLocalAnswer(item,{text,certainty:'clear',responseVersion:item.response!.version,at:item.response!.answeredAt},roundWords);
    if(verdict==='matched')matched.push(engine);
    if(verdict==='practice'){
      const key=item.dimension==='en-zh'?roundWords.find(word=>meaningOptions(word).includes(chinese(text)))?.id:english(text);
      if(key)alternatives.set(key,[...(alternatives.get(key)??[]),engine]);
    }
  }
  const rivals=item.dimension==='en-zh'?undefined:shortWordRivals[english(item.word.term)];
  const reliableRival=rivals&&[...byEngine.values()].some(text=>rivals.includes(english(text)));
  if(matched.length&&reliableRival)return {result:'unconfirmed',engines:[],reason:'short-word-ambiguous'};
  if(matched.length>=2&&!alternatives.size)return {result:'correct',engines:matched,reason:'confirmed'};
  if(agreesOnContextualAre(item,byEngine))return {result:'correct',engines:[...wordRecognizers],reason:'are-in-context'};
  if((item.dimension==='read'||item.dimension==='zh-en'&&item.cue?.sentence&&item.response?.cueVersion===item.cue.version)&&!reliableRival&&(!byEngine.has('child-phones')||matched.includes('child-phones'))){
    const equivalents=observations.filter(row=>row.usable&&row.engine!=='child-phones'
      &&row.pronunciationMatch?.term===english(item.word.term)&&!row.pronunciationMatch.kind&&row.text===byEngine.get(row.engine)
      &&(!row.otherUsable||!row.otherText||english(row.otherText)===english(row.text)));
    for(const accent of new Set(equivalents.map(row=>row.pronunciationMatch!.accent))){
      const compatible=equivalents.filter(row=>row.pronunciationMatch!.accent===accent);
      if([...alternatives.keys()].some(other=>!compatible.some(row=>other===english(row.text))))continue;
      const direct=matched.filter(engine=>engine!=='child-phones'&&!observations.some(row=>row.engine===engine&&row.otherUsable&&row.otherText&&english(row.otherText)!==english(item.word.term)));
      const agreeing=[...new Set([...direct,...compatible.map(row=>row.engine)])];
      if(agreeing.length>=2)return {result:'correct',engines:agreeing,reason:'same-pronunciation'};
    }
  }
  if(matched.length===1&&byEngine.size===1&&matchesSpokenSentence(item,byEngine.get(matched[0])!)){
    const primary=observations.find(row=>row.engine===matched[0])?.window;
    const corroborator=observations.find(row=>!row.usable&&row.window===primary&&!byEngine.has(row.engine)&&row.engine!=='child-phones'&&matchesSpokenSentence(item,row.text));
    if(corroborator)return {result:'correct',engines:[matched[0],corroborator.engine],reason:'sentence-agreement'};
  }
  if(matched.length===1&&byEngine.size===1&&matched[0]!=='child-phones'){
    const alternateConflict=observations.some(row=>row.otherUsable&&
      annotateLocalAnswer(item,{text:afterCorrection(row.otherText??row.text,item.dimension),certainty:'clear',responseVersion:item.response!.version,at:item.response!.answeredAt},roundWords).verdict!=='matched');
    if(!alternateConflict)return {result:'correct',engines:matched,reason:'single-clear-match'};
    return {result:'unconfirmed',engines:[],reason:'disagreement'};
  }
  const different=[...alternatives.values()].find(engines=>engines.length>=2);
  if(!matched.length&&different&&alternatives.size===1)return {result:'incorrect',engines:different,reason:'confirmed'};
  if(matched.length&&rivals&&observations.some(row=>rivals.includes(english(row.text))||row.otherText&&rivals.includes(english(row.otherText)))){
    return {result:'unconfirmed',engines:[],reason:'short-word-ambiguous'};
  }
  if(item.dimension==='en-zh'&&!matched.length&&[...byEngine.values(),...observations.map(row=>row.autoLanguageText??'')].some(text=>/^[a-z\s.!?']+$/i.test(text)&&english(text)===english(item.word.term))){
    return {result:'unconfirmed',engines:[],reason:'english-only-candidate'};
  }
  const normalized=new Set([...byEngine.values()].map(text=>item.dimension==='en-zh'?chinese(text).toLowerCase():english(text)||text.trim()));
  const reason=!byEngine.size?'no-usable-text':byEngine.size===1?'single-engine':normalized.size>1?'disagreement':'unresolved-answer';
  return {result:'unconfirmed',engines:[],reason};
}
