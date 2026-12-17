import type {Word} from './contracts.ts';
import {sentenceIllustration} from './sentence-illustrations.ts';

export interface IllustrationVersion {
  wordId:string; learningVersion:number; kind:'word'|'sentence'; sourceUrl:string; sha256:string;
}
export interface IllustrationApproval extends IllustrationVersion {approvedAt:string}
/** Frozen exercise and sentence identities survive a change of the displayed illustration. */
export function approvedIllustrations(data:{illustrationApprovals?:IllustrationApproval[];words:Word[]}){
  const result=new Map<string,string>();
  for(const row of data.illustrationApprovals??[]){
    const word=data.words.find(w=>w.id===row.wordId);
    if(currentIllustration(word,row))result.set(row.sourceUrl,illustrationUrl(row.sha256));
  }
  return result;
}
export interface IllustrationProposal extends IllustrationVersion {
  term:string; meaning:string; sourceHash:string;
}
export interface IllustrationReview {
  version:string;
  items:(IllustrationProposal & {caption:string;previewUrl:string})[];
}
export const illustrationUrl=(sha256:string)=>`/media/images/transformers-lead-v1/${sha256}.png`;
export const validDigest=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export function illustrationSource(word:Word,kind:IllustrationVersion['kind']){
  if(kind==='word'&&word.imageUrl.startsWith('/media/images/'))return word.imageUrl;
  const scene=kind==='sentence'?sentenceIllustration(word):undefined;
  return scene?.src.startsWith('/assets/sentence-scenes/')?scene.src:undefined;
}
export function currentIllustration(word:Word|undefined,entry:IllustrationVersion){
  return !!word&&!word.deletedAt&&word.assetStatus==='approved'&&word.id===entry.wordId&&
    (word.learningVersion??0)===entry.learningVersion&&!!entry.sourceUrl&&
    illustrationSource(word,entry.kind)===entry.sourceUrl&&validDigest(entry.sha256);
}
