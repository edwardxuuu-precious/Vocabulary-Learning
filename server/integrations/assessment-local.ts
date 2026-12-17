import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {IntegrationError} from './errors.ts';
import {launchChildPhones} from '../../scripts/auto-oral-preview/phones.ts';
import type {AssessmentSpeechEngine} from '../../shared/contracts.ts';
import {validObservationDetails,type SpeechObservation} from '../../shared/system-assessment.ts';

export interface LocalAssessmentRuntime {python:string;model:string;compactModel?:string;englishModel?:string}
export interface LocalSpeechCandidate {engine:AssessmentSpeechEngine;text:string}
export interface BoundaryReadings {original:SpeechObservation[];prepared:SpeechObservation[]}
export interface TurnCheck {mode:'scout'|'scored'|'boundary'|'short-turn'|'complete-turn'|'practice-word'|'practice-slow';readings?:BoundaryReadings;preparedWhisper?:SpeechObservation}
export interface LocalRecognition {text:string;certainty:'clear'|'uncertain';evidence?:LocalSpeechCandidate[];observations?:SpeechObservation[];windowConflict?:boolean;boundaryReadings?:BoundaryReadings;quietLeadIn?:boolean;unanimousTurn?:boolean}

export function localAssessmentRuntime(options:{evaluateFastEnglish?:boolean}={}):LocalAssessmentRuntime|undefined{
  const appData=process.env.LOCALAPPDATA;
  if(!appData)return;
  const directory=join(appData,'WordPlayroom','speech-models','assessment');
  const python=join(directory,'runtime','Scripts','python.exe');
  const [model,compactModel]=['model-medium','model-small'].map(name=>join(directory,name)).filter(folder=>
    ['config.json','tokenizer.json','model.bin'].every(file=>existsSync(join(folder,file))));
  const english=join(directory,'model-tiny.en');
  const englishModel=options.evaluateFastEnglish&&['config.json','tokenizer.json','vocabulary.txt','model.bin'].every(f=>existsSync(join(english,f)))?english:undefined;
  if(model&&existsSync(python))return {python,model,compactModel,englishModel};
}

export function openAssessmentChildPhones(runtime:LocalAssessmentRuntime,terms:string[]){
  const folder=join(runtime.model,'..','child-phones');
  const python=join(folder,'runtime','Scripts','python.exe');
  if(!terms.length||![python,join(folder,'model','model.safetensors'),join(folder,'cmudict.dict.gz')].every(existsSync))return;
  const script=fileURLToPath(new URL('../../scripts/auto-oral-preview/pasketti.py',import.meta.url));
  return launchChildPhones(python,script,folder,terms);
}

export function openLocalAssessmentStt({python,model}:LocalAssessmentRuntime,firstPass=false){
  const worker=fileURLToPath(new URL('./assessment-local.py',import.meta.url));
  const processEnv:NodeJS.ProcessEnv={
    SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,TEMP:process.env.TEMP,TMP:process.env.TMP,
    PYTHONUTF8:'1',PYTHONNOUSERSITE:'1',PYTHONDONTWRITEBYTECODE:'1',
    HF_HUB_OFFLINE:'1',HF_HUB_DISABLE_TELEMETRY:'1',TRANSFORMERS_OFFLINE:'1',
  };
  const child=spawn(python,[worker,model,...(firstPass?['--first-pass']:[])],{stdio:['pipe','pipe','ignore'],windowsHide:true,env:processEnv});
  const reader=createInterface({input:child.stdout,crlfDelay:Infinity});
  let unusable=false,pending:((error?:Error,result?:LocalRecognition)=>void)|undefined;
  const unavailable=()=>new IntegrationError('ASSESSMENT_LOCAL_UNAVAILABLE','本机语音识别暂不可用，已保留原音。');
  const close=()=>{
    if(unusable)return;
    unusable=true;
    child.kill();
    reader.close();
    pending?.(unavailable());
  };
  child.on('error',close);
  child.on('exit',close);
  child.stdin.on('error',close);
  reader.on('line',line=>{
    if(!pending)return;
    try{
      const result=JSON.parse(line);
      if(typeof result.text!=='string'||result.text.length>2000||!['clear','uncertain'].includes(result.certainty))throw Error();
      const valid=(candidate:LocalSpeechCandidate)=>['whisper','sense','vosk'].includes(candidate?.engine)&&typeof candidate.text==='string'&&candidate.text.length<=2000;
      if(result.evidence!==undefined&&(!Array.isArray(result.evidence)||result.evidence.length>3||!result.evidence.every(valid)))throw Error();
      if(result.observations!==undefined&&(!Array.isArray(result.observations)||result.observations.length>3
        ||!result.observations.every((row:SpeechObservation)=>valid(row)&&typeof row.usable==='boolean'&&validObservationDetails(row)&&row.pronunciationMatch===undefined
          &&(row.window===undefined||row.window==='prepared'||row.window==='original')
          &&(row.otherText===undefined||typeof row.otherText==='string'&&row.otherText.length<=2000)
          &&(row.otherUsable===undefined||typeof row.otherUsable==='boolean'))))throw Error();
      if(result.boundaryReadings!==undefined&&![result.boundaryReadings?.original,result.boundaryReadings?.prepared]
        .every(rows=>Array.isArray(rows)&&rows.length<=2&&new Set(rows.map(r=>r.engine)).size===rows.length&&rows.every(row=>row.engine!=='whisper'&&valid(row)&&typeof row.usable==='boolean'&&validObservationDetails(row))))throw Error();
      for(const field of ['windowConflict','quietLeadIn','unanimousTurn']){
        if(result[field]!==undefined&&typeof result[field]!=='boolean')throw Error();
      }
      pending(undefined,result);
    }catch{
      pending(new IntegrationError('ASSESSMENT_LOCAL_ITEM','这题的本机识别未完成，可以重试或回听。'));
    }
  });
  return {
    close,
    transcribe(audio:Buffer,language:'en'|'zh',signal:AbortSignal,existingText?:string,evidenceMode=false,originalReadings?:SpeechObservation[],stablePair=false,turnCheck?:TurnCheck){
      if(unusable||signal.aborted||pending)return Promise.reject(unavailable());
      const timing=process.env.PLAYROOM_ASR_TIMINGS==='1'?performance.now():undefined;
      return new Promise<LocalRecognition>((resolve,reject)=>{
        const timer=setTimeout(close,90000);
        pending=(error,result)=>{
          if(timing!==undefined)process.stderr.write(JSON.stringify({engine:firstPass?'pair':model.endsWith('tiny.en')?'english':'verifier',mode:turnCheck?.mode??'whole',audioMs:Math.round((audio.length-44)/32),ms:Math.round(performance.now()-timing)})+'\n');
          clearTimeout(timer);
          signal.removeEventListener('abort',close);
          pending=undefined;
          if(error)reject(error);else resolve(result!);
        };
        signal.addEventListener('abort',close,{once:true});
        child.stdin.write(JSON.stringify({language,audio:audio.toString('base64'),existingText,evidenceMode,originalReadings,stablePair,turnCheck})+'\n');
      });
    },
  };
}
