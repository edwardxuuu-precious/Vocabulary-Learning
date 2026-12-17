import {PagedList} from './ui-details';
import {useEffect,useRef,useState} from 'react';
import type {AssessmentGrant,AssessmentItem,ListeningVerdict} from '../shared/contracts';
import {assessmentLabels} from '../shared/assessment';
import {annotationLabels,listeningLabels,listeningVerdicts,type AssessmentListeningView} from '../shared/assessment-listening';
import { ActionButton, ActionBar, BackButton, PageHeading, ProgressTrack } from './ui-layout';
import {api,ApiRequestError,errorMessage} from './api';
import {modeFetch} from './test-mode-context';
import {BufferedPlayer} from './buffered-player';
import {PlaybackIcon} from './playback-icon';
import './assessment-listening.css';

export function AssessmentListeningRound({id,grant,onBack,onOfficial,onExpired}:{
  id:string;grant:AssessmentGrant;onBack:()=>void;onOfficial:()=>Promise<void>;onExpired:()=>void;
}){
  const [view,setView]=useState<AssessmentListeningView>();
  const [itemId,setItemId]=useState<string>(),[verdict,setVerdict]=useState<ListeningVerdict>();
  const [overview,setOverview]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const [audio,setAudio]=useState<{id:string;url:string}>();
  const [audioFailed,setAudioFailed]=useState(false);
  const blob=useRef(''),lock=useRef(false);
  const mounted=useRef(false),operationAbort=useRef<AbortController>(undefined);
  const endpoint=`/api/assessments/${encodeURIComponent(id)}`,authorization=`Bearer ${grant.token}`;
  const report=(error:unknown)=>{
    if(error instanceof ApiRequestError&&error.code==='ASSESSMENT_AUTH_REQUIRED'){onExpired();return;}
    if(mounted.current)setError(errorMessage(error));
  };
  const releaseAudio=()=>{
    if(blob.current)URL.revokeObjectURL(blob.current);
    blob.current='';
    setAudio(undefined);
  };
  const fetchView=(signal?:AbortSignal)=>api<AssessmentListeningView>(endpoint+'/listening',{signal,headers:{Authorization:authorization}});
  useEffect(()=>{
    mounted.current=true;
    const controller=new AbortController();
    void fetchView(controller.signal).then(data=>{if(!controller.signal.aborted)setView(data);}).catch(error=>{if(!controller.signal.aborted)report(error);});
    return ()=>{
      mounted.current=false;
      controller.abort();
      operationAbort.current?.abort();
      if(blob.current)URL.revokeObjectURL(blob.current);
      blob.current='';
    };
  },[endpoint,authorization]);
  const processing=view?.job&&['queued','transcribing','grading'].includes(view.job.status);
  useEffect(()=>{
    if(!processing)return;
    const controller=new AbortController();
    let fetching=false;
    const timer=setInterval(async()=>{
      if(lock.current||fetching)return;
      fetching=true;
      try{
        const data=await fetchView(controller.signal);
        if(!controller.signal.aborted&&!lock.current)setView(previous=>!previous||previous.summary.checked<=data.summary.checked?data:previous);
      }catch(error){if(!controller.signal.aborted)report(error);}
      finally{fetching=false;}
    },1800);
    return ()=>{clearInterval(timer);controller.abort();};
  },[processing,endpoint,authorization]);

  const run=async(work:(signal:AbortSignal)=>Promise<void>)=>{
    if(lock.current)return;
    lock.current=true;
    const controller=new AbortController();
    operationAbort.current=controller;
    setBusy(true);
    setError('');
    try{await work(controller.signal);}catch(error){if(!controller.signal.aborted)report(error);}
    finally{
      operationAbort.current=undefined;
      lock.current=false;
      if(mounted.current)setBusy(false);
    }
  };
  const goTo=(next?:string,showOverview=false)=>{
    releaseAudio();
    setAudioFailed(false);
    setError('');
    setVerdict(undefined);
    setItemId(next);
    setOverview(showOverview);
  };
  const item=overview?undefined:view?.items.find(row=>row.id===itemId)??view?.items.find(row=>!row.listeningCheck);
  const count=view?.summary;
  const complete=!!count&&count.checked===count.total;
  const revealed=item?.listeningCheck;
  const position=item?view!.items.findIndex(row=>row.id===item.id)+1:0;
  const canHear=item?.response?.recording?.status==='ready'&&!item?.reviews?.length;
  const hear=()=>item&&run(async signal=>{
    const response=await modeFetch(endpoint+`/audio?itemId=${encodeURIComponent(item.id)}`,{signal,headers:{Authorization:authorization}});
    if(!response.ok){
      const body=await response.json().catch(()=>({}));
      if(!signal.aborted)setAudioFailed(true);
      throw new ApiRequestError(body.error??'原音暂不可用。',body.code,response.status);
    }
    const wav=await response.blob();
    if(signal.aborted)return;
    releaseAudio();
    blob.current=URL.createObjectURL(wav);
    setAudio({id:item.id,url:blob.current});
    setAudioFailed(false);
  });
  const save=()=>item&&verdict&&run(async signal=>{
    const next=await api<AssessmentListeningView>(endpoint+'/listening',{method:'POST',signal,headers:{Authorization:authorization},
      body:JSON.stringify({itemId:item.id,responseVersion:item.response!.version,verdict})});
    if(signal.aborted)return;
    setItemId(item.id);
    setView(next);
  });
  const retry=()=>run(async signal=>{
    await api(endpoint+'/retry',{method:'POST',signal,headers:{Authorization:authorization}});
    const data=await fetchView(signal);
    if(!signal.aborted)setView(data);
  });

  return <section className="assessment-card listening-round">
    <div className="listening-top"><BackButton onClick={onBack}>返回本轮列表</BackButton>
      {item&&<ActionButton type="button" tone="secondary" disabled={busy} onClick={()=>goTo(undefined,true)}>查看本轮记录</ActionButton>}
    </div>
    <PageHeading title={item?(revealed?'对照本题判断':'听原音，先给出你的判断'):'本轮口答核对'}
      description={count&&<>已核对 <strong>{count.checked} / {count.total}</strong> 段口答</>}/>
    {count&&<ProgressTrack className="listening-progress" name="本轮回听进度" total={count.total} completed={count.checked}/>}
    {!view&&!error&&<p role="status">正在打开本轮记录…</p>}
    {error&&<p className="listening-notice" role="alert">{error}</p>}
    {view&&count&&<div className="listening-job">
      <p aria-live="polite">{processing?`正在生成逐题批注 · 已完成 ${count.total-count.pending} / ${count.total}`
        :count.pending?`还有 ${count.pending} 题的批注待处理`:`已生成 ${count.total} 题批注`}</p>
      {count.pending>0&&!processing&&view.job?.error&&<><p>{view.job.error}</p><ActionButton type="button" tone="secondary" disabled={busy} onClick={()=>void retry()}>补齐未完成批注</ActionButton></>}
    </div>}
    {item&&<>
      <section className="listening-panel">
        <p className="listening-kicker">第 {position} 题 · {assessmentLabels[item.dimension]}</p>
        <h2>{item.dimension==='zh-en'?item.cue?.text??item.word.meaning:
          item.dimension==='read'?<>请朗读 <span lang="en">{item.word.term}</span></>:<>“<span lang="en">{item.word.term}</span>” 的中文意思是什么？</>}</h2>
        {item.dimension==='zh-en'&&item.cue?.sentence&&item.response?.cueVersion===item.cue.version&&<p className="listening-sentence" lang="en">{item.cue.sentence}</p>}
        {item.dimension==='zh-en'&&item.response?.pictureHinted&&<p>孩子答题时看过图片提示。</p>}
        <div className="listening-audio">
          {audio?.id===item.id?<BufferedPlayer key={audio.url} src={audio.url} autoPlay label="重听原音"/>:
            canHear?<ActionButton type="button" tone="secondary" disabled={busy} onClick={()=>void hear()}><PlaybackIcon size={20}/>播放原音</ActionButton>:
            <span>{item.reviews?.length?'正式核验后原音已清理':'原音暂不可用'}</span>}
          {canHear&&<span>{(item.response!.recording!.seconds).toFixed(1)} 秒</span>}
        </div>
        {revealed&&<><p className="listening-heard"><strong>系统转写</strong> {item.transcript?.text?.trim()||(item.transcript?'未辨出内容':'尚未转写')}</p>
          {item.transcript?.localCheck?.text&&item.transcript.localCheck.text!==item.transcript.text&&
            <p className="listening-heard"><strong>本机复听候选</strong> {item.transcript.localCheck.text}</p>}</>}
      </section>
      {revealed?<Comparison item={item} busy={busy} isLast={complete} onNext={()=>goTo(undefined,complete)}/>:
        <section className="listening-panel">
          <fieldset className="listening-options"><legend>孩子这次回答得怎么样？</legend>
            {listeningVerdicts.map(value=><label key={value}><input type="radio" name="listening-verdict" value={value} checked={verdict===value}
              disabled={busy||value!=='unconfirmed'&&(!canHear||audioFailed)} onChange={()=>setVerdict(value)}/>{listeningLabels[value]}</label>)}
          </fieldset>
          <ActionBar className="listening-actions" primary={<button type="button" className="assessment-primary" disabled={!verdict||busy||verdict!=='unconfirmed'&&(!canHear||audioFailed)} onClick={()=>void save()}>保存判断并对照</button>}/>
        </section>}
    </>}
    {view&&!item&&<ListeningSummary view={view} onOpen={goTo} onOfficial={()=>void run(onOfficial)} busy={busy}/>}
  </section>;
}

function Comparison({item,busy,isLast,onNext}:{item:AssessmentItem;busy:boolean;isLast:boolean;onNext:()=>void}){
  const judge=item.listeningCheck!.verdict,proposal=item.proposal;
  const comparable=judge!=='unconfirmed'&&proposal&&proposal.verdict!=='unclear';
  const disagreement=comparable&&(judge==='correct')!==(proposal?.verdict==='matched');
  const heading=disagreement?'两项判断有分歧':comparable?'两项判断一致':'本题需要回听';
  return <section className="listening-panel">
    <h2>{proposal?heading:'已保存你的判断'}</h2>
    <div className="listening-comparison">
      <div><p>你的首次判断</p><strong>{listeningLabels[judge]}</strong></div>
      <div><p>系统建议</p><strong>{proposal?annotationLabels[proposal.verdict]:'尚未完成'}</strong>
        {(proposal?.reason||item.annotationIssue?.reason)&&<p>{proposal?.reason??item.annotationIssue?.reason}</p>}</div>
    </div>
    {item.dimension==='en-zh'&&<p className="listening-heard"><strong>本轮词义</strong> {item.word.meaning}</p>}
    <ActionBar className="listening-actions" primary={<button type="button" className="assessment-primary" disabled={busy} onClick={onNext}>
      {isLast?'查看整轮对照':disagreement?'保留分歧，下一题':'下一题'} <span aria-hidden="true">→</span>
    </button>}/>
  </section>;
}

function ListeningSummary({view,onOpen,onOfficial,busy}:{view:AssessmentListeningView;onOpen:(id?:string)=>void;onOfficial:()=>void;busy:boolean}){
  const stats=view.summary,totalCompared=stats.matched+stats.falseWrong+stats.falseRight;
  const discrepancies=view.items.filter(item=>item.listeningCheck?.verdict&&item.listeningCheck.verdict!=='unconfirmed'
    &&item.proposal&&item.proposal.verdict!=='unclear'&&(item.listeningCheck.verdict==='correct')!==(item.proposal.verdict==='matched'));
  const complete=stats.total>0&&stats.checked===stats.total;
  return <>
    <section className="listening-panel listening-report">
      <h2>逐题对照结果</h2>
      <dl className="listening-metrics">
        <div><dt>给出明确建议</dt><dd>{stats.machineClear} / {stats.total}</dd></div>
        <div><dt>系统与家长判断一致</dt><dd>{totalCompared?`${stats.matched} / ${totalCompared}`:'等双方都有明确判断'}</dd></div>
      </dl>
      <div className="listening-dimensions">{Object.entries(view.byDimension).map(([dimension,row])=><section key={dimension}>
        <h3>{assessmentLabels[dimension as keyof typeof view.byDimension]}</h3>
        <dl>{Object.entries({
          '明确建议':row.machineClear,'判断一致':row.matched,'答对判错':row.falseWrong,'答错判对':row.falseRight,'系统待回听':row.machineUnclear,'批注未完成':row.pending,'家长听不清':row.humanUnclear,
        }).map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      </section>)}</div>
    </section>
    {discrepancies.length>0&&<section className="listening-panel"><h2>分歧题目 · {discrepancies.length}</h2><PagedList items={discrepancies} label="分歧题目分页">{rows=><div className="listening-items">
      {rows.map(item=><ActionButton type="button" tone="secondary" key={item.id} onClick={()=>onOpen(item.id)}><strong lang="en">{item.word.term}</strong> · {assessmentLabels[item.dimension]} · {item.listeningCheck!.verdict==='correct'?'答对判错':'答错判对'}</ActionButton>)}
    </div>}</PagedList></section>}
    {view.items.some(item=>item.listeningCheck)&&<section className="listening-panel"><h2>已核对的口答</h2><PagedList items={view.items.filter(item=>item.listeningCheck)} label="口答分页">{rows=><div className="listening-items">
      {rows.map(item=><ActionButton type="button" tone="secondary" key={item.id} onClick={()=>onOpen(item.id)}><strong lang="en">{item.word.term}</strong> · {assessmentLabels[item.dimension]} · {item.proposal?annotationLabels[item.proposal.verdict]:'批注待处理'}</ActionButton>)}
    </div>}</PagedList></section>}
    {stats.total>0&&<ActionBar className="listening-actions" primary={complete?
      <button type="button" className="assessment-primary" disabled={busy} onClick={onOfficial}>进入正式核验</button>:
      <button type="button" className="assessment-primary" disabled={busy} onClick={()=>onOpen()}>继续回听 <span aria-hidden="true">→</span></button>}/>}
  </>;
}
