import {createHash} from 'node:crypto';
import {existsSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import type {AssessmentItem} from '../shared/contracts.ts';
import {AppError} from './store.ts';

export function assessmentRecordingDirectory(dataDir:string){
  const directory=join(realpathSync(dataDir),'assessment-recordings');
  if(realpathSync(directory)!==directory)throw new AppError('录音目录无效。','RECORDING_DIRECTORY',500);
  return directory;
}

export function assessmentRecordingPath(dataDir:string,id:string){
  const directory=assessmentRecordingDirectory(dataDir);
  if(!/^[a-f0-9-]{36}$/.test(id))throw new AppError('录音编号无效。');
  const target=join(directory,`${id}.wav`);
  if(existsSync(target)&&realpathSync(target)!==target)throw new AppError('录音路径无效。');
  return target;
}

export function verifiedAssessmentAudio(dataDir:string,item:AssessmentItem){
  const audio=item.response?.recording;
  if(audio?.status!=='ready')throw new AppError('原音已清理或缺失。','ASSESSMENT_AUDIO_MISSING',404);
  const target=assessmentRecordingPath(dataDir,audio.id);
  if(!existsSync(target))throw new AppError('原音已清理或缺失。','ASSESSMENT_AUDIO_MISSING',404);
  const bytes=readFileSync(target);
  if(bytes.length!==audio.bytes||createHash('sha256').update(bytes).digest('hex')!==audio.sha256){
    throw new AppError('录音已变化，请回听其他题或标记未确认。','ASSESSMENT_AUDIO_CHANGED',409);
  }
  return bytes;
}
