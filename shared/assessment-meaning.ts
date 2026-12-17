import type {AssessmentItem, GameWord} from './contracts.ts';

export function isMeaningChoice(item:AssessmentItem){
  return item.dimension==='en-zh' && item.answerFormat==='meaning-choice';
}

export function isSentenceChoice(item:AssessmentItem){
  return item.dimension==='zh-en' && item.answerFormat==='sentence-choice';
}

export function isChoiceQuestion(item:AssessmentItem){
  return item.dimension==='look'||isMeaningChoice(item)||isSentenceChoice(item);
}

const variants:Record<string,string>={'來':'来','處':'处','麼':'么','總':'总','體':'体','個':'个','裡':'里','顏':'颜','喫':'吃','過':'过','卻':'却','為':'为'};
export function chinese(text:string){
  return text.normalize('NFKC').replace(/[來處麼總體個裡顏喫過卻為]/g,char=>variants[char])
    .replace(/[\s\p{P}\p{S}]/gu,'')
    .replace(/^(这个词的意思是|意思是|它的意思是|表示)/,'');
}

const chineseVariants=[
  ['黑色的','黑色','黑的','黑'],
  ['棕色的','棕色','棕的','棕','褐色的','褐色','褐的'],
  ['所有的','所有','全部','全体','全都','都','全'],
  ['来了','来','过来了','来到'],
  ['吃了','吃','已经吃了','吃过了','吃过'],
  ['但是','但','可是','不过','然而','却'],
  ['在处','在','在某处','在某个地方','在某地点','于'],
  ['是','是的','为'],
].map(group=>new Set(group));

export function meaningOptions(word:Pick<GameWord,'meaning'>){
  return word.meaning.split(/[、，,；;／/]/).flatMap(piece=>{
    const key=chinese(piece.replace(/[（(][^）)]*[）)]/g,''));
    return key?[...(chineseVariants.find(group=>group.has(key))??[key])]:[];
  });
}

export function meaningChoices<W extends Pick<GameWord,'id'|'meaning'|'term'>>(target:W,pool:W[]):W[]{
  const spelling=(value:string)=>value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
  const keys=new Set(meaningOptions(target));
  if(!keys.size||!/[\p{Script=Han}]/u.test(target.meaning))return [];
  // A second approved sense of the displayed English word must not become a distractor.
  for(const word of pool)if(spelling(word.term)===spelling(target.term)){
    for(const key of meaningOptions(word))keys.add(key);
  }
  const selected=[target];
  for(const candidate of pool){
    if(selected.some(word=>word.id===candidate.id||spelling(word.term)===spelling(candidate.term)))continue;
    const options=meaningOptions(candidate);
    if(!/[\p{Script=Han}]/u.test(candidate.meaning)||!options.length||options.some(key=>keys.has(key)))continue;
    selected.push(candidate);
    for(const key of options)keys.add(key);
    if(selected.length===3)break;
  }
  return selected.length>=2?selected:[];
}
