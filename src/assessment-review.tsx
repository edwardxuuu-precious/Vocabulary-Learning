import {PagedList} from './ui-details';
import {isChoiceQuestion} from '../shared/assessment-meaning.ts';
import { PageHeading, ActionButton, ActionBar, BackButton } from './ui-layout';
import {challengeReviewResult} from '../shared/assessment-cues';
import {parentReviewSummary} from '../shared/parent-review';
import {sameAssessmentWord} from '../shared/assessment';
import { BufferedPlayer } from './buffered-player';
import { modeFetch } from './test-mode-context';
import { useEffect, useRef, useState } from 'react';
import type { AppState, AssessmentGrant, AssessmentItem, AssessmentResult } from '../shared/contracts';
import { assessmentLabels, assessmentResultLabels } from '../shared/assessment';
import { api, errorMessage } from './api';
import { ParentGate } from './parent-gate';
import { PlaybackIcon } from './playback-icon';
import {annotationLabels,listeningItems} from '../shared/assessment-listening';
import {AssessmentListeningRound} from './assessment-listening';

const statuses = { queued: '等待转写', transcribing: '正在转写', grading: '正在生成批注', review: '待家长核验', failed: '还有批注待处理', interrupted: '批注已中断' };
export function AssessmentReviewCenter({ state, grant, onGrant, reload, onExit }: { state: AppState; grant?: AssessmentGrant; onGrant: (grant?: AssessmentGrant) => void; reload: () => Promise<AppState>; onExit: () => void }) {
  const sessions=(state.assessments??[]).filter(row=>row.workflow==='recorded'&&!row.oralScoring&&row.submittedAt);
  const [listeningId,setListeningId]=useState<string>(),[officialId,setOfficialId]=useState<string>();
  const [filter,setFilter]=useState<'pending'|'reviewed'|'all'>('pending');
  const [selected, setSelected] = useState<Record<string, AssessmentResult>>({}), [error, setError] = useState(''), [busy, setBusy] = useState(false), [now, setNow] = useState(Date.now());
  const [audio, setAudio] = useState<{ id: string; url: string }>(); const audioUrl = useRef(''), lock = useRef(false);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => { clearInterval(timer); if (audioUrl.current) URL.revokeObjectURL(audioUrl.current); }; }, []);
  const refresh = async () => { await reload(); setSelected({}); };
  const review=parentReviewSummary({...state,assessments:sessions});
  const shown=sessions.filter(s=>filter==='all'||(filter==='pending'?review.pending(s)>0:review.pending(s)===0))
    .sort((a,b)=>b.submittedAt!.localeCompare(a.submittedAt!));
  const validGrant = grant && Date.parse(grant.expiresAt) > now;
  const operation = async (work: () => Promise<void>) => {
    if (lock.current) return; lock.current = true; setBusy(true); setError('');
    try { await work(); } catch (error) { setError(errorMessage(error)); if (errorMessage(error).includes('家长验证已失效')) onGrant(undefined); }
    finally { lock.current = false; setBusy(false); }
  };
  const hear = (sessionId: string, itemId: string) => void operation(async () => {
    const response = await modeFetch(`/api/assessments/${sessionId}/audio?itemId=${encodeURIComponent(itemId)}`, { headers: { Authorization: `Bearer ${grant!.token}` } });
    if (!response.ok) { let message = '原音暂不可用。'; try { message = (await response.json()).error; } catch {} throw new Error(message); }
    if (audioUrl.current) URL.revokeObjectURL(audioUrl.current);
    audioUrl.current = URL.createObjectURL(await response.blob()); setAudio({ id: `${sessionId}:${itemId}`, url: audioUrl.current });
  });
  const defaultResult = (item: AssessmentItem): AssessmentResult => item.reviews?.at(-1)?.result
    ??challengeReviewResult(item,item.response?.kind==='skipped'?'skipped':item.listeningCheck?.verdict??'unconfirmed',state.words);
  if (!validGrant) return <ParentGate onClose={onExit} onUnlock={onGrant} />;
  const clearAudio=()=>{
    if(audioUrl.current)URL.revokeObjectURL(audioUrl.current);
    audioUrl.current='';
    setAudio(undefined);
  };
  if(listeningId)return <AssessmentListeningRound key={listeningId} id={listeningId} grant={grant} onExpired={()=>onGrant(undefined)}
    onBack={()=>{setListeningId(undefined);void operation(refresh);}}
    onOfficial={async()=>{await refresh();setOfficialId(listeningId);setListeningId(undefined);}}/>;
  const session=sessions.find(row=>row.id===officialId);
  if(!session)return <section className="assessment-card assessment-review">
    <PageHeading title="集中核验挑战"/>
    <section className="review-plan-summary" aria-label="核验与下一步">
      <p>待核验 {review.waiting} 项{review.missing>0?` · 缺原音 ${review.missing} 项`:''}{review.changed>0?` · 词义变化 ${review.changed} 轮`:''}</p>
      <label>显示 <select value={filter} onChange={event=>setFilter(event.target.value as typeof filter)}>
        <option value="pending">待核验</option><option value="reviewed">已核验/改判</option><option value="all">全部</option>
      </select></label>
    </section>
    {error&&<p role="alert">{error}</p>}
    {shown.length===0&&<p>{sessions.length?'这个筛选下没有记录。':'暂无待核验的录音。'}</p>}
    <PagedList key={filter} items={shown} label="核验轮次分页">{rows=>rows.map(round=>{
      const oral=listeningItems(round),checked=oral.filter(item=>item.listeningCheck).length;
      const canConfirm=checked===oral.length;
      const date=new Date(round.submittedAt!).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false});
      return <section className="review-list-round" key={round.id}>
        <div><h2>{date}</h2><p>{round.wordIds.length} 词 / {round.items.length} 项{oral.length?` · 已核对 ${checked} / ${oral.length} 段口答`:''}</p></div>
        <div className="review-list-actions">
          {oral.length>0&&<ActionButton type="button" tone={canConfirm?"secondary":"primary"} className={canConfirm?undefined:"assessment-primary"} disabled={busy} onClick={()=>setListeningId(round.id)}>
            {canConfirm?'查看逐题对照':checked?'继续回听':'逐题回听'}</ActionButton>}
          {canConfirm&&round.items.some(item=>!isChoiceQuestion(item))&&<ActionButton type="button" tone="secondary" disabled={busy} onClick={()=>{setSelected({});setOfficialId(round.id);}}>正式核验</ActionButton>}
        </div>
      </section>;
    })}</PagedList>
  </section>;
  return <section className="assessment-card assessment-review">
    <BackButton onClick={()=>{clearAudio();setSelected({});setOfficialId(undefined);}}>返回本轮列表</BackButton>
    <PageHeading title="正式核验"/>
    <p>勾选要计入口头成绩的结论。{session.job&&statuses[session.job.status]}</p>
    {error&&<p role="alert">{error}</p>}
    <section className="assessment-review-round">
      {session.items.filter(item=>!isChoiceQuestion(item)).map(item=>{
        const stale=!sameAssessmentWord(state.words.find(w=>w.id===item.word.id&&!w.deletedAt),item.word);
        const key = `${session.id}:${item.id}`, checked = key in selected, recording = item.response?.recording;
        return <article className="assessment-review-item" key={key}>
          <label className="assessment-review-select"><input type="checkbox" checked={checked} disabled={busy||stale} onChange={event => setSelected(previous => { const next = { ...previous }; if (event.target.checked) next[key] = defaultResult(item); else delete next[key]; return next; })} /><strong>{item.word.term} · {item.word.meaning}</strong></label>
          <p>{stale?'词义或素材已变化，本项保留历史，请使用当前词义重新挑战。':''}</p><p>{assessmentLabels[item.dimension]} · 作答 {new Date(item.response!.answeredAt).toLocaleString('zh-CN')} · 第 {item.response!.version} 版</p>
          <div className="assessment-review-audio">{recording?.status === 'ready' && !item.reviews?.length ? <button disabled={busy} onClick={() => hear(session.id, item.id)}><PlaybackIcon size={20}/> 回听原音</button> : <span>{recording?.status === 'missing' ? '原音缺失，待重测' : recording?.status === 'purge-pending' ? '原音待清理' : recording?.status === 'deleted' ? '核验后原音已删除' : '本题未录音'}</span>}{audio?.id === key && <BufferedPlayer src={audio.url} autoPlay/>}</div>
          <p>{item.dimension==='zh-en'?`题面 ${item.cue?.text??item.word.meaning}`:null}{item.cue?.sentence?` · ${item.cue.sentence}`:null}{item.response?.pictureHinted?' · 本次回答用了图片提示':''}{item.dimension==='zh-en'&&challengeReviewResult(item,'correct',state.words)==='unconfirmed'?' · 原作答未记录区分语境':''}</p>
          <p><strong>系统转写</strong> {item.transcript?.text||(item.transcript?'未识别出内容':'尚未转写')}</p>
          <p><strong>系统建议</strong> {item.proposal?`${annotationLabels[item.proposal.verdict]} · ${item.proposal.reason}`:'尚未生成'}</p>
          {item.reviews?.length ? <p>家长已确认：{assessmentResultLabels[item.reviews.at(-1)!.result]} · {new Date(item.reviews.at(-1)!.at).toLocaleString('zh-CN')} · 可改判</p> : <p>尚未写入口头正式成绩</p>}
          <label>家长结论 <select aria-label={`${item.word.term}${assessmentLabels[item.dimension]}家长结论`} disabled={busy||stale} value={selected[key] ?? defaultResult(item)} onChange={event => setSelected(previous => ({ ...previous, [key]: event.target.value as AssessmentResult }))}>{(['correct', 'incorrect', 'hinted', 'unconfirmed', 'skipped',...(defaultResult(item)==='unavailable'?['unavailable' as const]:[])] as const).map(result => <option key={result} value={result} disabled={challengeReviewResult(item,result,state.words)!==result}>{assessmentResultLabels[result]}</option>)}</select></label>
        </article>;
      })}
    </section>
    <ActionBar className="assessment-review-toolbar" context="确认后结论计入成绩，对应原音会清理。" primary={<button className="assessment-primary" disabled={busy || !Object.keys(selected).length} onClick={() => void operation(async () => {
      const items = session.items.filter(item => selected[`${session.id}:${item.id}`]).map(item => ({ itemId: item.id, responseVersion: item.response!.version, proposalVersion: item.proposal?.version ?? 0, reviewVersion: item.reviews?.length ?? 0, result: selected[`${session.id}:${item.id}`] }));
      if (items.length) await api(`/api/assessments/${session.id}/review`, { method: 'POST', headers: { Authorization: `Bearer ${grant.token}` }, body: JSON.stringify({ items }) });
      clearAudio();
      await refresh();
    })}>确认选中的 {Object.keys(selected).length} 项</button>}/>
  </section>;
}
