import {randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readFileSync,realpathSync,renameSync,statSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {AssessmentItem,AssessmentSession} from '../shared/contracts.ts';
import {assessmentResultLabels,assessmentSpeechEngines,recognitionReasons,systemAssessmentProgress,validObservationDetails,type SystemRecognitionDiagnostic} from '../shared/system-assessment.ts';

interface SavedDiagnostic extends SystemRecognitionDiagnostic {responseVersion:number;audioHash:string}
const candidateLimit=240;

function diagnosticPath(dataDir:string,id:string,create=false){
  if(!/^[a-f0-9-]{36}$/.test(id))return;
  const folder=join(realpathSync(dataDir),'assessment-grader');
  if(create)mkdirSync(folder,{recursive:true});
  if(!existsSync(folder)||realpathSync(folder)!==folder)return;
  const file=join(folder,`recognition-${id}.json`);
  if(!existsSync(file)||realpathSync(file)===file)return file;
}

function savedDiagnostics(dataDir:string,id:string):SavedDiagnostic[]{
  try{
    const file=diagnosticPath(dataDir,id);
    if(!file||!existsSync(file)||statSync(file).size>512000)return [];
    const payload=JSON.parse(readFileSync(file,'utf8'));
    if(payload.version!==1||payload.id!==id||!Array.isArray(payload.rows)||payload.rows.length>30)return [];
    return payload.rows.filter((row:SavedDiagnostic)=>row&&typeof row.itemId==='string'
      &&Number.isSafeInteger(row.responseVersion)&&typeof row.audioHash==='string'&&/^[a-f0-9]{64}$/.test(row.audioHash)
      &&typeof row.result==='string'&&Object.hasOwn(assessmentResultLabels,row.result)
      &&recognitionReasons.includes(row.reason)&&['scoring','replay'].includes(row.source)
      &&(row.finalAnswer===undefined||row.finalAnswer&&Number.isFinite(row.finalAnswer.startMs)&&row.finalAnswer.startMs>=0
        &&Number.isFinite(row.finalAnswer.endMs)&&row.finalAnswer.endMs>row.finalAnswer.startMs&&row.finalAnswer.endMs<=20000)
      &&Array.isArray(row.observations)&&row.observations.length<=4&&row.observations.every(candidate=>candidate
        &&assessmentSpeechEngines.includes(candidate.engine)&&typeof candidate.text==='string'
        &&candidate.text.length<=candidateLimit&&typeof candidate.usable==='boolean'&&validObservationDetails(candidate)
        &&(candidate.window===undefined||candidate.window==='original'||candidate.window==='prepared')
        &&(candidate.otherText===undefined||typeof candidate.otherText==='string'&&candidate.otherText.length<=candidateLimit)
        &&(candidate.otherUsable===undefined||typeof candidate.otherUsable==='boolean')));
  }catch{return [];}
}

function matchesResponse(row:SavedDiagnostic,item:AssessmentItem){
  return row.itemId===item.id&&row.responseVersion===item.response?.version&&row.audioHash===item.response?.recording?.sha256;
}

export function saveSystemDiagnostics(dataDir:string,session:AssessmentSession,newRows:SystemRecognitionDiagnostic[],rechecked=false){
  if(!session.oralScoring||!session.submittedAt||!newRows.length)return;
  const rows=new Map(savedDiagnostics(dataDir,session.id).map(row=>[row.itemId,row]));
  for(const row of newRows){
    const item=session.items.find(item=>item.id===row.itemId);
    const response=item?.response;
    if(!item||!response?.recording||item.reviews?.at(-1)?.source!=='system')continue;
    const previous=rows.get(row.itemId);
    if(previous?.source==='scoring'&&row.source==='replay'&&matchesResponse(previous,item)&&!(rechecked&&row.result===item.result))continue;
    const observations=row.observations.map(candidate=>({...candidate,text:candidate.text.trim().slice(0,candidateLimit),
      ...(candidate.otherText?{otherText:candidate.otherText.trim().slice(0,candidateLimit)}:{})}))
      .filter(candidate=>candidate.text);
    rows.set(row.itemId,{...row,observations,responseVersion:response.version,audioHash:response.recording.sha256});
  }
  const path=diagnosticPath(dataDir,session.id,true);
  if(!path)throw Error('无法写入本机识别详情。');
  const temporary=`${path}.${randomUUID()}.tmp`;
  writeFileSync(temporary,JSON.stringify({version:1,id:session.id,rows:[...rows.values()]}),{flag:'wx'});
  renameSync(temporary,path);
}

export function systemDiagnosticsView(dataDir:string,sessions:AssessmentSession[],session:AssessmentSession){
  const progress=systemAssessmentProgress(sessions,session);
  if(!session.submittedAt||!progress)return [];
  const readings=new Map([...new Set(progress.answerSessions.values())].map(id=>[id,savedDiagnostics(dataDir,id)]));
  return progress.oral.flatMap(item=>{
    const row=readings.get(progress.answerSessions.get(item.id)!)?.find(row=>matchesResponse(row,item));
    if(!row||item.reviews?.at(-1)?.source!=='system')return [];
    const {responseVersion,audioHash,...diagnostic}=row;
    return [diagnostic];
  });
}
