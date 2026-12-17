import {createHash} from 'node:crypto';
import {existsSync,readFileSync,realpathSync} from 'node:fs';
import path from 'node:path';
import {assessmentCue} from '../shared/assessment-cues.ts';
import {currentIllustration,illustrationUrl,validDigest,type IllustrationReview,type IllustrationProposal} from '../shared/illustration-review.ts';
import {visualTheme} from '../shared/visual-theme.ts';
import {AppError,safeRelative,type StoredData} from './store.ts';

const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
const changed=()=>new AppError('词义或配图版本已变，请刷新后重新核对。','ILLUSTRATION_CHANGED',409);
function pictureHash(url:string,root:string,dataDir:string){
  const media=url.startsWith('/media/'),relative=media?url.slice(7):url.slice(1);
  if(media?!safeRelative(relative):!/^assets\/sentence-scenes\/[a-z-]+\.png$/.test(relative))throw changed();
  const base=media?dataDir:path.join(root,'public');
  const file=path.resolve(base,relative);
  if(!existsSync(file)||!realpathSync(file).startsWith(realpathSync(base)+path.sep))throw changed();
  return hash(readFileSync(file));
}

/** The client can choose exact, locally staged versions, never supply file paths. */
export function illustrationReview(data:StoredData,root:string,dataDir:string):IllustrationReview{
  const file=path.join(dataDir,'illustration-proposal.json');
  if(!existsSync(file))return {version:'',items:[]};
  const proposals:IllustrationProposal[]=JSON.parse(readFileSync(file,'utf8'));
  if(!Array.isArray(proposals)||proposals.length>500)throw changed();
  const items:IllustrationReview['items']=[];
  const sources=new Set<string>(),seen=new Set<string>();
  for(const item of proposals){
    if(!item||!validDigest(item.sha256)||!validDigest(item.sourceHash)||sources.has(item.sourceUrl)||seen.has(item.sha256))throw changed();
    sources.add(item.sourceUrl);seen.add(item.sha256);
    const word=data.words.find(w=>w.id===item.wordId);
    if(!word||!currentIllustration(word,item)||word.meaning!==item.meaning||word.term!==item.term||
       !data.packs.some(p=>p.id===word.packId&&!p.deletedAt&&!p.isSample))continue;
    if(data.illustrationApprovals?.some(row=>row.sha256===item.sha256&&row.sourceUrl===item.sourceUrl&&currentIllustration(word,row)))continue;
    const previewUrl=illustrationUrl(item.sha256);
    if(pictureHash(item.sourceUrl,root,dataDir)!==item.sourceHash||pictureHash(previewUrl,root,dataDir)!==item.sha256)throw changed();
    const caption=item.kind==='word'?word.meaning:assessmentCue(word).text;
    items.push({...item,caption,previewUrl});
  }
  return {version:hash(JSON.stringify(items)),items};
}

export function approveIllustrations(data:StoredData,root:string,dataDir:string,body:{version?:unknown;selected?:unknown},now:Date){
  const review=illustrationReview(data,root,dataDir);
  const selected=body?.selected;
  if(!Array.isArray(selected)||!selected.length||selected.some(key=>!validDigest(key))||body.version!==review.version)throw changed();
  const choices=review.items.filter(item=>selected.includes(item.sha256));
  if(choices.length!==selected.length)throw changed();
  const approvedAt=now.toISOString();
  const previous=data.illustrationApprovals??[];
  data.illustrationApprovals=previous.filter(row=>!choices.some(choice=>choice.sourceUrl===row.sourceUrl));
  for(const {wordId,learningVersion,kind,sourceUrl,sha256} of choices){
    const word=data.words.find(w=>w.id===wordId)!;
    if(kind==='word'){
      word.imageTheme=visualTheme.wordArtId;
      delete word.pictureTest;
    }
    data.illustrationApprovals.push({wordId,learningVersion,kind,sourceUrl,sha256,approvedAt});
  }
  return {applied:choices.length};
}
