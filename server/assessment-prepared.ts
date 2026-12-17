import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,realpathSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {AssessmentItem,AssessmentSession,AssessmentTranscript,Word} from '../shared/contracts.ts';
import {challengeReviewResult} from '../shared/assessment-cues.ts';
import {annotationTally,listeningItems} from '../shared/assessment-listening.ts';
import {maxAssessmentOralItems} from '../shared/assessment.ts';
import {annotateLocalAnswer} from './assessment-annotation.ts';
import {verifiedAssessmentAudio} from './assessment-recording-file.ts';
import {openLocalAssessmentStt,type LocalAssessmentRuntime} from './integrations/assessment-local.ts';

interface PreparedTranscript {
  itemId:string;
  responseVersion:number;
  audioHash:string;
  sourceHash:string;
  transcript:AssessmentTranscript;
}

function sourceHash(transcript:AssessmentTranscript|undefined){
  return createHash('sha256').update(JSON.stringify(transcript??null)).digest('hex');
}

function preparedPath(dataDir:string,id:string,create=false){
  if(!/^[a-f0-9-]{36}$/.test(id))return;
  const folder=join(realpathSync(dataDir),'assessment-grader');
  if(create)mkdirSync(folder,{recursive:true});
  if(!existsSync(folder)||realpathSync(folder)!==folder)return;
  const file=join(folder,`prepared-${id}.json`);
  if(!existsSync(file)||realpathSync(file)===file)return file;
}

export function setLocalAnnotation(session:AssessmentSession,item:AssessmentItem,words:Word[],at:string){
  if(item.reviews?.length||!item.transcript||item.proposal||item.transcript.responseVersion!==item.response?.version)return;
  const allowed=challengeReviewResult(item,'correct',words);
  const transcript=item.transcript.localCheck?.certainty==='clear'?{...item.transcript,...item.transcript.localCheck}:item.transcript;
  const verdict=allowed==='unconfirmed'||allowed==='unavailable'
    ?{verdict:'unclear' as const,reason:'这题的原题语境或素材不足，请结合原音核对。'}
    :annotateLocalAnswer(item,transcript,session.items.map(row=>row.word));
  item.proposal={version:1,responseVersion:item.response.version,at,...verdict};
  delete item.annotationIssue;
}

/** Adopt local drafts only against their original recording and transcript versions. */
export function applyPreparedAnnotations(dataDir:string,session:AssessmentSession,words:Word[]){
  if(!session.submittedAt||!listeningItems(session).some(item=>!item.proposal&&!item.reviews?.length))return;
  try{
    const file=preparedPath(dataDir,session.id);
    if(!file||!existsSync(file)||statSync(file).size>131072)return;
    const packet=JSON.parse(readFileSync(file,'utf8'));
    if(packet.version!==1||packet.id!==session.id||!Array.isArray(packet.rows)||packet.rows.length>maxAssessmentOralItems)return;
    for(const row of packet.rows as PreparedTranscript[]){
      if(!row||typeof row.itemId!=='string')continue;
      const item=session.items.find(item=>item.id===row.itemId);
      const recording=item?.response?.recording,transcript=row.transcript;
      if(!item||!item.response||item.reviews?.length||item.proposal||recording?.status!=='ready'
        ||row.responseVersion!==item.response.version||row.audioHash!==recording.sha256||row.sourceHash!==sourceHash(item.transcript)
        ||!transcript||transcript.responseVersion!==item.response.version||typeof transcript.text!=='string'||transcript.text.length>2000
        ||!Number.isFinite(Date.parse(transcript.at))
        ||transcript.certainty!==undefined&&!['clear','uncertain'].includes(transcript.certainty)
        ||transcript.localCheck&&(!['clear','uncertain'].includes(transcript.localCheck.certainty)||typeof transcript.localCheck.text!=='string'||transcript.localCheck.text.length>2000))continue;
      try{verifiedAssessmentAudio(dataDir,item);}catch{continue;}
      item.transcript??={text:transcript.text,responseVersion:transcript.responseVersion,at:transcript.at,
        ...(transcript.certainty?{certainty:transcript.certainty}:{})};
      if(transcript.localCheck)item.transcript.localCheck={text:transcript.localCheck.text,certainty:transcript.localCheck.certainty};
      setLocalAnnotation(session,item,words,transcript.at);
    }
  }catch{/* A missing or invalid preparation never prevents regular assessment work. */}
}

/** Local operator preparation. Writes only a private proposal; the assessment store is read-only. */
export async function prepareAssessmentAnnotations(dataDir:string,session:AssessmentSession,words:Word[],runtime:LocalAssessmentRuntime){
  if(!session.submittedAt||session.workflow!=='recorded')throw Error('Choose a submitted recorded round.');
  const file=preparedPath(dataDir,session.id,true);
  if(!file)throw Error('Private draft directory is not available.');
  const worker=openLocalAssessmentStt(runtime),controller=new AbortController(),rows:PreparedTranscript[]=[];
  const roundWords=session.items.map(row=>row.word),createdAt=new Date().toISOString();
  let reused=0,transcribed=0,unavailable=0;
  try{
    for(const item of listeningItems(session)){
      if(!item.response?.recording||item.reviews?.length||item.proposal)continue;
      try{
        const bytes=verifiedAssessmentAudio(dataDir,item);
        const {version,recording}=item.response;
        const transcript=item.transcript;
        const reuse=transcript?.responseVersion===version;
        const language=item.dimension==='en-zh'?'zh':'en';
        let next:AssessmentTranscript;
        if(reuse&&transcript){
          next=transcript;
          if(annotateLocalAnswer(item,transcript,roundWords).verdict==='unclear'){
            const check=await worker.transcribe(bytes,language,controller.signal,transcript.text).catch(()=>undefined);
            if(check?.text)next={...transcript,localCheck:check};
          }
        }else{
          next={...await worker.transcribe(bytes,language,controller.signal),responseVersion:version,at:createdAt};
        }
        rows.push({itemId:item.id,responseVersion:version,audioHash:recording.sha256,sourceHash:sourceHash(item.transcript),transcript:next});
        if(reuse)reused++;else transcribed++;
      }catch{unavailable++;}
    }
  }finally{worker.close();}
  const temporary=`${file}.${randomUUID()}.tmp`;
  writeFileSync(temporary,JSON.stringify({version:1,id:session.id,rows}),{flag:'wx'});
  renameSync(temporary,file);
  const preview=structuredClone(session);
  applyPreparedAnnotations(dataDir,preview,words);
  return {reused,transcribed,unavailable,...annotationTally(listeningItems(preview))};
}
