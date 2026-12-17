/** Restore closed engineering snapshots from the project's read-only content store. */
import {existsSync,readFileSync,realpathSync,linkSync,unlinkSync,writeFileSync,utimesSync} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import {dirname,extname,join,resolve,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=fileURLToPath(import.meta.url);
const root=resolve(dirname(here),'..');
const artifacts=join(root,'artifacts');
const recovery=join(artifacts,'verified-snapshot-media');
const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const extensions=new Set(['.png','.webp','.jpeg','.jpg','.svg','.avif']);

// Production data and public assets are never restored by this engineering tool.
export function restorePreviewMedia(folder:string):number{
  const prefix=resolve(folder);
  if(!prefix.startsWith(artifacts+sep)||prefix===recovery||prefix.startsWith(recovery+sep))return 0;
  const index=join(recovery,'manifest.json');
  if(!existsSync(index))return 0;
  const entries=JSON.parse(readFileSync(index,'utf8')).rows as [string,string,number,number][];
  let restored=0;
  for(const [name,key,size,mtimeNs] of entries){
    const target=resolve(root,name);
    if(target!==prefix&&!target.startsWith(prefix+sep))continue;
    if(!target.startsWith(artifacts+sep)||!extensions.has(extname(name).toLowerCase())||!/^[0-9a-f]{64}$/.test(key))throw Error('无效的历史素材索引。');
    if(existsSync(target))continue;
    // Old snapshot directories were retained. Validate ancestry before restoring a file.
    const parent=dirname(target);
    if(realpathSync.native(parent)!==parent)throw Error('历史素材目录已改变。');
    const blob=join(recovery,'objects',key);
    if(realpathSync.native(blob)!==blob)throw Error('历史素材副本路径无效。');
    const bytes=readFileSync(blob);
    if(bytes.length!==size||hash(bytes)!==key)throw Error('历史素材校验失败。');
    const temporary=join(parent,'.restore-'+randomUUID());
    writeFileSync(temporary,bytes,{flag:'wx'});
    try{
      utimesSync(temporary,new Date(),new Date(mtimeNs/1e6));
      try{linkSync(temporary,target);restored++;}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;}
    }finally{unlinkSync(temporary);}
  }
  return restored;
}
if(process.argv[1]&&resolve(process.argv[1])===here){
  const folder=process.argv[2];
  if(!folder||process.argv.length!==3||!resolve(folder).startsWith(artifacts+sep))throw Error('请指定 artifacts 下需要恢复的历史验收目录。');
  console.log('已恢复文件数',restorePreviewMedia(folder));
}
