import {test} from 'node:test';
import assert from 'node:assert/strict';
import type {AssessmentItem} from '../shared/contracts.ts';
import {assessmentCue} from '../shared/assessment-cues.ts';
import {judgeSystemOralAnswer,nearReadingJudgment} from '../server/assessment-annotation.ts';
import {canFinishShortReading,openSystemOralRecognition} from '../server/system-oral-recognition.ts';
import {lastAnswerRange} from '../server/assessment-answer-turn.ts';
import type {SpeechObservation} from '../shared/system-assessment.ts';

const word={id:'at',term:'at',meaning:'在……处',imageUrl:'/fixture.png',learningVersion:0};
const item:AssessmentItem={id:'at:read',dimension:'read',word,choices:[],cue:assessmentCue(word),response:{kind:'recording',version:1,cueVersion:2,answeredAt:'2026-12-03T00:00:00Z'}};

test('expedited reading decisions require a corroborated positive and reject a conflicting recording window',()=>{
  const hit:SpeechObservation={engine:'sense',text:'at',usable:true};
  const second:SpeechObservation={engine:'vosk',text:'at',usable:true};
  const decide=(rows:SpeechObservation[])=>canFinishShortReading(item,judgeSystemOralAnswer(item,rows.filter(row=>row.usable),[word],rows),rows,[word]);
  assert.ok(decide([hit,second]));
  assert.equal(decide([hit]),false);
  assert.equal(decide([hit,{...hit}]),false);
  assert.equal(decide([hit,{...second,text:'it'}]),false);
  assert.equal(decide([hit,{...second,otherText:'it',otherUsable:true}]),false);
  assert.equal(decide([{...hit,text:'book'},{...second,text:'book'}]),false);
});

// Distinct amplitudes identify each attempt to the fake recognizer. The WAV goes through real segmentation.
function recording(first:number,last:number,clipped=false){
  const a=new Int16Array(16000*2);
  function speak(start:number,length:number,level:number){
    for(let i=start;i<start+length;i++)a[i]=Math.round(level*Math.sin(i*.08));
  }
  speak(2400,4800,first);speak(16400,4800,last);
  if(clipped)speak(30400,1600,3000);
  const wav=Buffer.alloc(44+a.length*2);
  wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
  wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(16000,24);wav.writeUInt32LE(32000,28);
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(a.byteLength,40);
  Buffer.from(a.buffer).copy(wav,44);return wav;
}

test('only the last complete spoken attempt is scored, including a correction away from the target',async()=>{
  const recognizer=openSystemOralRecognition([word],{recognize:async bytes=>{
    assert.equal(bytes.readUInt32LE(40),bytes.length-44);
    let peak=0;for(let i=44;i<bytes.length;i+=2)peak=Math.max(peak,bytes.readInt16LE(i));
    return [{engine:'sense',text:peak>11000?'it':peak>6000?'at':'mmm'}];
  }});
  try{
    for(const clipped of [false,true]){
      for(const [first,last,correct] of [[16000,9000,true],[9000,16000,false]] as const){
        const out=await recognizer.recognize(item,recording(first,last,clipped),new AbortController().signal);
        assert.equal(out.judgment.result,correct?'correct':'unconfirmed');
        assert.ok(out.finalAnswer&&out.finalAnswer.startMs>850&&out.finalAnswer.endMs<1600);
        assert.equal(out.observations[0].text,correct?'at':'it');
      }
    }
  }finally{recognizer.close();}
});

test('explicit spoken repairs use the last answer even without a pause',()=>{
  const judge=(text:string,question=item)=>judgeSystemOralAnswer(question,[{engine:'sense',text}],[question.word]);
  assert.equal(judge('it, no, at').result,'correct');
  assert.equal(judge('at, no, it').result,'unconfirmed');
  assert.equal(judge('I mean it, sorry, at').result,'correct');
  assert.equal(judge('not at').result,'unconfirmed');
  const chinese={...item,dimension:'en-zh' as const,word:{...word,term:'black',meaning:'黑色'}};
  assert.equal(judge('白色，不对，黑色',chinese).result,'correct');
  assert.equal(judge('黑色，不对，白色',chinese).result,'unconfirmed');
});

test('two listeners identify the last independent word after an unrecognizable earlier attempt',async()=>{
  const source=recording(16000,9000);
  const offset=44+16000*2;
  const paused=Buffer.concat([source.subarray(0,offset),Buffer.alloc(32000),source.subarray(offset)]);
  paused.writeUInt32LE(paused.length-8,4);paused.writeUInt32LE(paused.length-44,40);
  const tail=(earlier:string,ending:string,duplicate=false)=>lastAnswerRange(item,paused,async range=>{
    const text=range.startMs>1500?ending:earlier;
    const evidence=[{engine:'sense' as const,text},{engine:duplicate?'sense' as const:'vosk' as const,text}];
    return {text,certainty:'uncertain',evidence,observations:evidence.map(row=>({...row,usable:true}))};
  });
  assert.ok((await tail('mmm','night'))!.startMs>1500);
  assert.equal(await tail('mmm','night',true),undefined);
  assert.equal(await tail('not','night'),undefined);
});

test('a short pause after a weak start needs independent whole-word agreement before taking the ending',async()=>{
  const audio=recording(16000,9000);
  function votes(text:string):SpeechObservation[]{
    return [{engine:'sense',text,usable:true},{engine:'vosk',text,usable:true,confidence:.96}];
  }
  async function locate(prefix:string,ending:string,whole:SpeechObservation[],quietLeadIn?:boolean){
    return lastAnswerRange(item,audio,async range=>{
      const earlier=range.startMs<500;
      const readings=votes(earlier?prefix:ending);
      if(earlier&&quietLeadIn!==undefined)return {text:'',certainty:'uncertain',quietLeadIn,evidence:[],observations:readings.map(r=>({...r,usable:false}))};
      return {text:'',certainty:'uncertain',evidence:readings,observations:readings};
    },async()=>whole);
  }
  assert.ok((await locate('um','book',votes('book'),true))!.startMs>850);
  assert.equal(await locate('um','book',votes('look'),true),undefined);
  assert.equal(await locate('um','book',[votes('book')[0],votes('book')[0]],true),undefined);
  assert.equal(await locate('um','book',[votes('book')[0],{...votes('book')[1],confidence:.5}],true),undefined);
  assert.equal(await locate('not','book',votes('book'),false),undefined);
  assert.equal(await locate('not','book',votes('not book')),undefined);
  assert.equal(await locate('sun','light',votes('sunlight')),undefined);
  assert.equal(await locate('the','book',votes('the book')),undefined);
  assert.ok((await locate('book','at',votes('book at')))!.startMs>850);
  assert.ok((await locate('at','book',votes('at book')))!.startMs>850);
});

test('matching pronunciations require the same independent reading, dimension and target; nearby sounds stay distinct',()=>{
  const word={...item.word,id:'night',term:'night'};
  const question={...item,word};
  const other={...word,id:'knight',term:'knight'};
  const rows:SpeechObservation[]=(['sense','vosk'] as const).map(engine=>({engine,text:'knight',usable:true,
    pronunciationMatch:{term:'night',accent:'en-GB'}}));
  const check=(observations:SpeechObservation[],dimension=question.dimension)=>
    judgeSystemOralAnswer({...question,dimension},observations.filter(row=>row.usable),[word,other],observations);
  assert.equal(check(rows).reason,'same-pronunciation');
  assert.equal(check([{engine:'whisper',text:'night',usable:true},rows[0]]).reason,'same-pronunciation');
  assert.notEqual(check([rows[0],rows[0]]).result,'correct');
  assert.notEqual(check(rows,'en-zh').result,'correct');
  assert.notEqual(check(rows.map(row=>({...row,pronunciationMatch:undefined}))).result,'correct');
  assert.notEqual(check(rows.map(row=>({...row,pronunciationMatch:{term:'light',accent:'en-GB'}}))).result,'correct');
  assert.notEqual(check([rows[0],{...rows[1],otherText:'light',otherUsable:true}]).result,'correct');
});

test('reading tolerance needs an independently transcribed target and accounts for every credible acoustic and word reading',()=>{
  const target={...item,word:{...item.word,term:'game'}};
  const scores=new Map([['gain',{kind:'near',accent:'en-GB'}] as const]);
  const hit:SpeechObservation={engine:'sense',text:'Game!',usable:true};
  const close:SpeechObservation={engine:'whisper',text:'gain',usable:true};
  const decide=(...rows:SpeechObservation[])=>nearReadingJudgment(target,rows,scores);
  assert.deepEqual(decide(hit,close),{result:'correct',engines:['sense','whisper'],reason:'near-pronunciation'});
  assert.ok(decide({...hit,text:'gain',otherText:'game',otherUsable:true},close));
  assert.ok(decide(hit,close,{engine:'vosk',text:'book',usable:false}));
  assert.equal(decide(hit,{...close,engine:'sense'}),undefined);
  assert.equal(decide({...hit,usable:false},close),undefined);
  assert.equal(decide({...hit,text:'gain'},close),undefined);
  assert.equal(decide(hit,close,{engine:'vosk',text:'book',usable:true}),undefined);
  assert.equal(decide(hit,{...close,otherText:'no game',otherUsable:true}),undefined);
  assert.equal(decide(hit,close,{engine:'child-phones',text:'gain',usable:true}),undefined);
  assert.equal(nearReadingJudgment({...target,dimension:'zh-en'},[hit,close],scores),undefined);
  // A phonetic neighbour cannot act as a second exact match for the existing homophone rule.
  const partial={...close,pronunciationMatch:{term:'game',accent:'en-GB' as const,kind:'near' as const}};
  assert.equal(judgeSystemOralAnswer(target,[hit,partial],[target.word],[hit,partial]).result,'unconfirmed');
});

test('a trailing filler leaves the last full answer intact; a pause inside the prompt sentence keeps the sentence',async()=>{
  const audio=recording(16000,9000);
  const judgeParts=async(question:AssessmentItem,first:string,last:string,whole:string)=>{
    const recognizer=openSystemOralRecognition([question.word],{recognize:async bytes=>{
      let peak=0;for(let i=44;i<bytes.length;i+=2)peak=Math.max(peak,bytes.readInt16LE(i));
      const text=bytes.length===audio.length?whole:peak>11000?first:last;
      return [{engine:'sense',text}];
    }});
    try{return await recognizer.recognize(question,audio,new AbortController().signal);}
    finally{recognizer.close();}
  };
  const filler=await judgeParts(item,'at','mmm','at, mmm');
  assert.equal(filler.judgment.reason,'single-clear-match');
  assert.ok(filler.finalAnswer&&filler.finalAnswer.endMs<800);
  const cloze={...item,dimension:'zh-en' as const};
  const sentence=await judgeParts(cloze,'I am','at school','I am at school');
  assert.equal(sentence.finalAnswer,undefined);
  assert.equal(sentence.judgment.result,'correct');
  const negated=await judgeParts(item,'not','at','not at');
  assert.equal(negated.judgment.result,'unconfirmed');
});
