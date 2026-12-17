import { ActionButton } from './ui-layout';
import {useEffect,useState} from 'react';
import type {AssessmentGrant} from '../shared/contracts';
import type {IllustrationReview} from '../shared/illustration-review';
import {api,errorMessage} from './api';
import './illustration-review.css';

export function IllustrationReviewPanel({grant,reload}:{grant:AssessmentGrant;reload:()=>Promise<unknown>}){
  const [batch,setBatch]=useState<IllustrationReview>();
  const [selected,setSelected]=useState<string[]>([]);
  const [loaded,setLoaded]=useState(new Set<string>());
  const [failed,setFailed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [refresh,setRefresh]=useState(0);
  const authorization='Bearer '+grant.token;
  useEffect(()=>{
    let cancelled=false;
    setBatch(undefined);setSelected([]);setLoaded(new Set());setFailed(false);
    api<IllustrationReview>('/api/illustration-review',{headers:{Authorization:authorization}}).then(
      result=>{if(!cancelled)setBatch(result);},
      error=>{if(!cancelled)setNotice(errorMessage(error));}
    );
    return ()=>{cancelled=true;};
  },[authorization,refresh]);
  const apply=async()=>{
    if(!batch||!selected.length||busy)return;
    setBusy(true);
    try{
      const result=await api<{applied:number}>('/api/illustration-review',{
        method:'POST',headers:{Authorization:authorization},body:JSON.stringify({version:batch.version,selected})
      });
      setNotice(`已替换 ${result.applied} 张图片。`);
      setRefresh(value=>value+1);
      await reload();
    }catch(error){setNotice(errorMessage(error));}
    finally{setBusy(false);}
  };
  if(!batch?.items.length&&!notice)return null;
  const items=batch?.items??[];
  const words=items.filter(row=>row.kind==='word').length;
  return <section className="parent-panel illustration-review">
    {notice&&<p role="status">{notice}</p>}
    {items.length>0&&<details>
      <summary>核对变形金刚新图 <span>{words} 张词图 · {items.length-words} 张句子图</span></summary>
      <div className="art-review-grid">
        {items.map(item=><label key={item.sha256} className="art-comparison">
          <span className="art-description">
            <input type="checkbox" checked={selected.includes(item.sha256)} disabled={busy||!loaded.has(item.sha256)}
              onChange={event=>setSelected(event.target.checked?[...selected,item.sha256]:selected.filter(id=>id!==item.sha256))}/>
            <strong>{item.term}</strong>{item.kind==='sentence'?'句子 · ':''}{item.caption}
          </span>
          <span className="art-pair">
            <span><img src={item.sourceUrl} alt={item.term+' 原图'}/>当前</span>
            <span><img src={item.previewUrl} alt={item.term+' 新图'} onLoad={()=>setLoaded(prev=>new Set(prev).add(item.sha256))}
              onError={()=>setFailed(true)}/>新图</span>
          </span>
        </label>)}
      </div>
      {failed&&<p role="alert">部分图片未加载，刷新后再核对这些图片。</p>}
      <div className="art-actions">
        <ActionButton type="button" tone="secondary" disabled={busy||!loaded.size} onClick={()=>setSelected(selected.length===loaded.size?[]:Array.from(loaded))}>
          {selected.length&&selected.length===loaded.size?'清空选择':`全选已加载的 ${loaded.size} 张`}
        </ActionButton>
        <button type="button" className="button primary" disabled={busy||!selected.length} onClick={()=>void apply()}>
          {busy?'正在替换…':`批准并替换 ${selected.length} 张`}
        </button>
      </div>
    </details>}
  </section>;
}
