import {useContext,useEffect,useRef,useState} from 'react';
import {ScreenRestContext} from './screen-time';
import {api,errorMessage} from './api';
import type {CompanionCharacter} from '../shared/companions';
import {companionEpisodes,earthsparkEpisodes,type CompanionVideo} from '../shared/companion-video-source';
import {animationDailyMs,type WatchAction,type WatchPermission} from '../shared/animation-watch';

export function BoundedEpisode({video,name,startMinute=0}:{video:CompanionVideo;name:string;startMinute?:number}){
  // Only catalogue entries can reach this frame. The third party never supplies an app control.
  const entry=[...Object.values(companionEpisodes),...Object.values(earthsparkEpisodes)].find(row=>row.cid===video.cid&&row.episodeNumber===video.episodeNumber);
  if(!entry)return <p role="status">这集暂时不能播放。</p>;
  const url=new URL(entry.embedUrl);
  url.searchParams.set('autoplay','1');
  if(startMinute && entry.startMinutes?.includes(startMinute))url.searchParams.set('t',String(startMinute*60));
  return <div className="companion-animation-player" inert aria-hidden="true">
    <iframe title={name+'的普通话动画'} tabIndex={-1} src={url.href}
      sandbox="allow-scripts allow-same-origin" allow="autoplay" referrerPolicy="strict-origin-when-cross-origin"/>
  </div>;
}

export function CompanionAnimation({id,name,video,unlocked,remaining}:{id:CompanionCharacter;name:string;video:CompanionVideo;unlocked:boolean;remaining?:number}){
  const rest=useContext(ScreenRestContext);
  const [requested,setRequested]=useState(false);
  const startKey='playroom-episode-start:'+video.cid;
  const [startMinute,setStartMinute]=useState(()=>{
    try{const saved=Number(localStorage.getItem(startKey));return video.startMinutes?.includes(saved)?saved:0;}
    catch{return 0;}
  });
  const chooseStart=(minute:number)=>{
    if(!video.startMinutes?.includes(minute))return;
    setStartMinute(minute);
    try{localStorage.setItem(startKey,String(minute));}catch{/* The selected start still works in this visit. */}
  };
  const [permitted,setPermitted]=useState(false);
  const [seconds,setSeconds]=useState<number>();
  const [notice,setNotice]=useState('');
  const player=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!requested||!unlocked||rest){setPermitted(false);setRequested(false);setSeconds(undefined);return;}
    const clientId=crypto.randomUUID();
    let live=true, until=0, balanceUntil=0;
    let renewal:ReturnType<typeof setTimeout>,deadline:ReturnType<typeof setTimeout>;
    const ask=(action:WatchAction)=>api<WatchPermission>('/api/animation/watch',{method:'POST',body:JSON.stringify({action,clientId,companionId:id}),keepalive:action==='stop'});
    const release=()=>{void ask('stop').catch(()=>{});};
    const finish=(message:string)=>{
      if(!live)return;
      live=false;clearTimeout(renewal);clearTimeout(deadline);
      setNotice(message);setPermitted(false);setRequested(false);release();
    };
    const request=async(action:'start'|'renew')=>{
      const sent=performance.now();
      try{
        const reply=await ask(action);
        if(!live){if(reply.state==='open')release();return;}
        if(reply.state!=='open'){
          finish(reply.state==='limit'?'今天的动画时间用完了。':reply.state==='elsewhere'?'另一个窗口正在看动画。':'播放已结束。');return;
        }
        const now=performance.now();
        until=sent+reply.validForMs;balanceUntil=sent+reply.remainingMs;
        if(now>=until){finish('播放连接已超时，可以重试。');return;}
        clearTimeout(deadline);clearTimeout(renewal);
        deadline=setTimeout(()=>finish(reply.remainingMs<=reply.validForMs?'今天的动画时间用完了。':'本次播放已结束。'),until-now);
        if(reply.remainingMs>reply.validForMs)renewal=setTimeout(()=>void request('renew'),Math.max(0,(until-now)/2));
        setSeconds(Math.max(0,Math.ceil((balanceUntil-now)/1000)));setPermitted(true);
      }catch(error){finish(errorMessage(error));}
    };
    const hide=()=>{if(document.hidden)finish('动画已收起。');};
    const leave=()=>finish('动画已收起。');
    if(document.hidden)hide();else void request('start');
    const tick=setInterval(()=>{if(live&&until)setSeconds(Math.max(0,Math.ceil((balanceUntil-performance.now())/1000)));},500);
    document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',leave);window.addEventListener('blur',leave);
    return ()=>{const shouldRelease=live;live=false;clearInterval(tick);clearTimeout(deadline);clearTimeout(renewal);
      document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',leave);window.removeEventListener('blur',leave);if(shouldRelease)release();};
  },[requested,unlocked,rest,id]);
  if(!unlocked)return <section className="companion-animation companion-animation-locked"><h3>{name}的动画待解锁</h3>
    <p>{remaining?'再新学会'+remaining+'个不同单词，就能解锁它的动画。':'继续新学会单词，就能解锁它的动画。'}</p></section>;
  return <section className="companion-animation" aria-label={name+'的中文动画'}><h3>{name}的中文动画</h3>
    <p>{video.title} · {video.language}</p>{video.note&&<p>{video.note}</p>}
    {!requested && video.startMinutes && <label className="companion-start-minute">从哪里开始看
      <select value={startMinute} onChange={event=>chooseStart(Number(event.target.value))}>
        {video.startMinutes.map(minute=><option key={minute} value={minute}>{minute===0?'从头看':'第 '+minute+' 分钟'}</option>)}
      </select></label>}
    <div ref={player} className="companion-watch-area">
    {permitted&&requested&&!rest&&<BoundedEpisode video={video} name={name} startMinute={startMinute}/>}
    <div className="companion-animation-options"><button disabled={rest} aria-expanded={requested} onClick={()=>{setNotice('');setPermitted(false);setRequested(!requested);}}>{requested?'收起动画':'看中文动画'}</button>
      {permitted&&requested&&!rest&&<button onClick={()=>{if(player.current?.requestFullscreen)void player.current.requestFullscreen().catch(()=>setNotice('当前设备暂时不能全屏。'));else setNotice('当前设备暂时不能全屏。');}}>全屏观看</button>}
      {requested&&seconds!==undefined&&<span>今天剩余 {Math.floor(seconds/60)} 分 {seconds%60} 秒</span>}</div></div>
    {!requested&&<p>所有伙伴每天共用 {animationDailyMs/60_000} 分钟，打开播放器时开始计时。</p>}
    {notice&&<p role="status">{notice}</p>}</section>;
}
