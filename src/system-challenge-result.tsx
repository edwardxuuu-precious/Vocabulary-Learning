import {companionCharacters} from '../shared/companions';
import type {nextRoundPractice} from '../shared/round-achievement';
import {PagedList} from './ui-details';
import {SentenceChoiceResults} from './meaning-choice';
import {isMeaningChoice} from '../shared/assessment-meaning';
import {useCallback,useContext,useEffect,useRef,useState} from 'react';
import {assessmentDimensions,childMasterySummary} from '../shared/assessment';
import {assessmentResultLabels,recognitionReasons,type RecognitionReason,type SystemRecognitionView,type systemAssessmentProgress} from '../shared/system-assessment';
import type {AssessmentSpeechEngine} from '../shared/contracts';
import {api} from './api';
import {unlockBrowserAudio} from './buffered-audio';
import {playBrowserAudio} from './browser-speech';
import {PlaybackIcon} from './playback-icon';
import {ScreenRestContext} from './screen-time';
import {modeFetch} from './test-mode-context';
import {ActionButton,ResultBanner,SectionTabs} from './ui-layout';
import {ChallengeIcon,challengeStages} from './challenge-ui';

type Result=NonNullable<ReturnType<typeof systemAssessmentProgress>>;
const modelNames:Record<AssessmentSpeechEngine,string>={whisper:'Whisper',sense:'SenseVoice',vosk:'Vosk','child-phones':'儿童音素对照'};
const reasons:Record<RecognitionReason,{short:string;detail:string}>={
  confirmed:{short:'多路一致',detail:'多个模型支持同一判定。'},
  'single-clear-match':{short:'一路转写匹配',detail:'一路可用转写与本题答案相符。'},
  'sentence-agreement':{short:'整句一致',detail:'两路转写都与补完整的句子相符，其中一路由整句一致性佐证。'},
  'are-in-context':{short:'符合 are 的英式读音',detail:'这道填空只要说 are。单独读时，英式 are 可以和 ah 同音，三路识别都符合这个读法。'},
  'same-pronunciation':{short:'同音朗读已确认',detail:'两个独立模型听到了相同的读音。本机发音词典确认，这个读音与题目中的单词相同。'},
  'near-pronunciation':{short:'近音朗读通过',detail:'一个模型听到了题目中的词，其他可靠转写的读音也很接近。'},
  'english-only-candidate':{short:'候选含英文目标词',detail:'候选里有这个英文词，还没有足够证据确认说出了中文意思。'},
  'no-usable-text':{short:'无可用转写',detail:'这段录音没有产生可用于判题的转写。'},
  'single-engine':{short:'只有一路可用',detail:'只有一个模型给出可用于判定的候选。'},
  disagreement:{short:'候选不一致',detail:'模型给出的可用候选不同。'},
  'unresolved-answer':{short:'候选无法判定',detail:'识别出的内容不足以判断这题是否答对。'},
  'window-conflict':{short:'两种听法结果不同',detail:'直接听原音和处理后的录音，各有多个模型支持不同的词。'},
  'short-word-ambiguous':{short:'短词读音相近',detail:'有模型听到了目标词，也有模型听成了相近的词。系统还不能确认这两个读音。'},
};

type AudioTarget={sessionId:string;itemId:string};
type Playback={itemId:string}&({phase:'loading'|'playing'}|{phase:'error';message:string});

function useOriginalAudio(disabled:boolean){
  const owner=useRef<{itemId:string;controller:AbortController}|undefined>(undefined);
  const [playback,setPlayback]=useState<Playback>();
  const stop=useCallback((itemId?:string)=>{
    if(!itemId||owner.current?.itemId===itemId){
      owner.current?.controller.abort();
      owner.current=undefined;
    }
    setPlayback(current=>!itemId||current?.itemId===itemId?undefined:current);
  },[]);
  useEffect(()=>{
    const hide=()=>{if(document.hidden)stop();};
    document.addEventListener('visibilitychange',hide);
    return()=>{
      document.removeEventListener('visibilitychange',hide);
      owner.current?.controller.abort();
    };
  },[stop]);
  useEffect(()=>{if(disabled)stop();},[disabled,stop]);

  async function toggle({sessionId,itemId}:AudioTarget){
    if(disabled||document.hidden)return;
    const same=owner.current?.itemId===itemId;
    stop();
    if(same)return;
    void unlockBrowserAudio();
    const controller=new AbortController(),{signal}=controller;
    owner.current={itemId,controller};
    setPlayback({itemId,phase:'loading'});
    let url:string|undefined;
    try{
      const endpoint=`/api/assessments/${encodeURIComponent(sessionId)}/result-audio?itemId=${encodeURIComponent(itemId)}`;
      const response=await modeFetch(endpoint,{cache:'no-store',
        signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])});
      if(signal.aborted)return;
      if(!response.ok){
        const message=response.status===404?'原音已缺失。'
          :response.status===409?'原音文件已变化，无法播放。':'录音暂时打不开，请重试。';
        setPlayback({itemId,phase:'error',message});
        return;
      }
      const blob=await response.blob();
      if(signal.aborted)return;
      url=URL.createObjectURL(blob);
      const completed=await playBrowserAudio(url,{signal,onStart:()=>setPlayback({itemId,phase:'playing'})},30000);
      if(!signal.aborted)setPlayback(completed?undefined:{itemId,phase:'error',message:'没能播完，请重试。'});
    }catch{
      if(!signal.aborted)setPlayback({itemId,phase:'error',message:'暂时无法播放，请再点一次。'});
    }finally{
      if(url)URL.revokeObjectURL(url);
      if(owner.current?.controller===controller)owner.current=undefined;
    }
  }
  return {playback,toggle,stop};
}

export function SystemChallengeResult({progress,practice,busy,onExit,onRetry,onAnswer}:{
  progress:Result;practice?:ReturnType<typeof nextRoundPractice>;busy:boolean;onExit:()=>void;onRetry:()=>void;onAnswer:(scope?:'meaning')=>void;
}){
  const {root,latest,items,answerSessions,oral,passed,processing,failed,retry}=progress;
  const [selectedStage,setSelectedStage]=useState<typeof assessmentDimensions[number]>();
  const stages=assessmentDimensions.filter(key=>items.some(item=>item.dimension===key));
  const activeStage=stages.find(key=>key===selectedStage)??stages[0];
  const resuming=!latest.submittedAt;
  const meaningCount=retry.filter(item=>item.dimension==='en-zh').length;
  const selections=items.filter(isMeaningChoice);
  const offerMeaning=meaningCount>0&&!resuming&&!processing&&!failed;
  const resting=useContext(ScreenRestContext);
  const audioDisabled=resting||busy||processing||failed;
  const audio=useOriginalAudio(audioDisabled);
  const [diagnostics,setDiagnostics]=useState<SystemRecognitionView[]>();
  const [loading,setLoading]=useState(false);
  const [loadError,setLoadError]=useState(false);
  const loadDiagnostics=async()=>{
    if(loading||diagnostics)return;
    setLoading(true);setLoadError(false);
    try{setDiagnostics(await api<SystemRecognitionView[]>(`/api/assessments/${encodeURIComponent(root.id)}/recognition`));}
    catch{setLoadError(true);}
    finally{setLoading(false);}
  };
  const diagnosticByItem=new Map(diagnostics?.map(row=>[row.itemId,row]));
  const unclearDiagnostics=oral.filter(item=>item.result==='unconfirmed').flatMap(item=>{
    const diagnostic=diagnosticByItem.get(item.id);
    return diagnostic?.result==='unconfirmed'?[diagnostic]:[];
  });
  const summary=recognitionReasons.flatMap(reason=>{
    const count=unclearDiagnostics.filter(row=>row.reason===reason).length;
    return count?[`${count} 题${reasons[reason].short}`]:[];
  });
  const full=root.mode==='full';
  const metric=processing||failed?undefined:{
    value:full?passed:items.filter(item=>item.result==='correct').length,
    total:full?root.wordIds.length:items.length,
    unit:full?'个词通过':'道题答对',
    note:latest.id!==root.id?'含历次补答':undefined
  };
  const status=processing?progress.recognitionStatus.replace(' / ','\u00a0/\u00a0').replace(' 段','\u00a0段'):failed?'识别暂未完成':resuming?'补答进度已保存':undefined;
  const achievement=!processing&&!failed&&latest.achievement;
  const learned=achievement?achievement.wordIds.flatMap(id=>{
    const word=latest.items.find(item=>item.word.id===id)?.word??root.items.find(item=>item.word.id===id)?.word;
    return word?[word]:[];
  }):[];
  const next=!processing&&!resuming&&!failed&&practice;
  const recordings=(processing||latest.oralScoring?.originalId)&&latest.submittedAt
    ?latest.items.filter(item=>item.response?.kind==='recording'):[];
  const primary=failed
    ?<ActionButton disabled={busy} onClick={onRetry}><ChallengeIcon name="refresh"/>重新识别</ActionButton>
    :offerMeaning?<ActionButton forward disabled={busy} onClick={()=>onAnswer('meaning')}>做中文选择题（{meaningCount} 题）</ActionButton>
    :!processing&&(resuming||retry.length)
      ?<ActionButton forward disabled={busy} onClick={()=>onAnswer()}>{resuming?'继续补答':`补答 ${retry.length} 题`}</ActionButton>
      :<ActionButton forward onClick={onExit}>回学习</ActionButton>;

  return <section className="quest-result quest-system-result">
    <ResultBanner title="本轮测试结果" metric={metric} status={status} primary={primary}>
      {offerMeaning&&retry.length>meaningCount&&<ActionButton tone="secondary" disabled={busy} onClick={()=>onAnswer()}>补答全部 {retry.length} 题</ActionButton>}
      {(failed||!processing&&(resuming||retry.length>0))&&<ActionButton tone="secondary" disabled={busy} onClick={onExit}>回学习</ActionButton>}
    </ResultBanner>
    {(next||achievement)&&<div className="result-highlights">
      {achievement&&<section aria-label="本轮新学会">
        <span className="result-mark"><ChallengeIcon name="check"/></span>
        <div><h2>{learned.length?'新学会':'新奖励'}</h2>
          <div className="result-words">{learned.map(word=><strong key={word.id} lang="en">{word.term}</strong>)}</div>
          {achievement.characters.map(id=><p key={id}>{companionCharacters[id].name}的图鉴打开了</p>)}
          {achievement.animations.map(id=><p key={id}>{companionCharacters[id].name}的动画可以看了</p>)}
        </div>
      </section>}
      {next&&<section aria-label="下次练习">
        <span className="result-mark practice"><ChallengeIcon name="book"/></span>
        <div><h2>下次练习</h2>
          <div className="result-words"><strong lang="en">{next.term}</strong>
            <span>{next.missing.map(dim=>({'zh-en':'看中文说英文','read':'读出单词','en-zh':'选中文意思','look':'选对图片'})[dim]).join('、')}</span>
          </div>
        </div>
      </section>}
    </div>}
    <div className="result-breakdown">
    {!processing&&!failed&&<details className="quest-system-details result-questions" onToggle={event=>{if(event.currentTarget.open)void loadDiagnostics();else audio.stop();}}>
      <summary><ChallengeIcon name="flag"/><span>查看每题结果</span><small>{progress.unclear>0?`口答 ${progress.unclear} 题未确认`:`共 ${items.length} 题`}</small><ChallengeIcon name="down"/></summary>
      <div className="result-context">
        {full&&<p>{childMasterySummary}</p>}
        {oral.length>0&&<p>口答 {progress.correct} 题通过
          {progress.incorrect>0?` · ${progress.incorrect} 题需要再练`:''}{progress.unclear>0?` · ${progress.unclear} 题未确认`:''}</p>}
        {selections.length>0&&<p>选中文意思答对 {selections.filter(item=>item.result==='correct').length} / {selections.length} 题</p>}
      </div>
      {loading&&<p role="status" className="quest-recognition-summary">正在加载识别详情…</p>}
      {loadError&&<ActionButton type="button" tone="secondary" onClick={()=>void loadDiagnostics()}>重试加载识别详情</ActionButton>}
      {summary.length>0&&<div className="ui-facts">{summary.map(text=><span key={text}>{text}</span>)}{diagnostics?.some(row=>row.source==='replay')&&<span>基于原音复跑</span>}</div>}
      {stages.length>1&&<SectionTabs variant="filter" className="result-stage-switch" label="按关卡查看">
        {stages.map(key=><button type="button" key={key} aria-pressed={key===activeStage}
          onClick={()=>{audio.stop();setSelectedStage(key);}}>{challengeStages[key].name}</button>)}
      </SectionTabs>}
      <div className="quest-answer-groups">{stages.filter(key=>key===activeStage).map(dimension=>
        <section className={`quest-answer-group quest-${challengeStages[dimension].color}`} key={dimension}>
          {stages.length===1&&<h2>{challengeStages[dimension].name}</h2>}
          {items.filter(item=>item.dimension===dimension).map(item=>{
            const label=item.dimension==='zh-en'?item.cue?.text??item.word.meaning:item.word.term;
            const diagnostic=diagnosticByItem.get(item.id);
            const singleWordMatch=diagnostic?.reason==='single-engine'&&item.dimension!=='en-zh'
              ?diagnostic.observations.find(row=>row.usable&&row.text.toLowerCase()===item.word.term.toLowerCase()):undefined;
            const heard=[...new Set(diagnostic?.observations.filter(row=>row.usable&&row.engine!=='child-phones').map(row=>row.text.trim()).filter(Boolean))];
            const recorded=item.response?.kind==='recording';
            const sessionId=answerSessions.get(item.id);
            const playback=audio.playback?.itemId===item.id?audio.playback:undefined;
            const playing=playback?.phase==='loading'||playback?.phase==='playing';
            const audioLabel=playing?'停止播放':'播放原音';
            return <div className="quest-system-answer" key={item.id}>
              <div className="quest-system-answer-head">
                <strong lang={item.dimension==='zh-en'?'zh':'en'}>{label}</strong>
                <span data-result={item.result}>{item.result?assessmentResultLabels[item.result]:'等待判定'}</span>
              </div>
              {isMeaningChoice(item)&&item.response?.kind==='choice'&&<p>你选了「{item.choices.find(choice=>choice.id===item.selectedId)?.meaning}」{item.result==='incorrect'&&`，正确意思是「${item.word.meaning}」`}</p>}
              {isMeaningChoice(item)&&root.items.some(old=>old.id===item.id&&old.response?.recording?.status==='ready')&&
                <div className="quest-original-audio"><ActionButton type="button" tone="secondary" disabled={audioDisabled} onClick={()=>void audio.toggle({sessionId:root.id,itemId:item.id})}>
                  <PlaybackIcon size={18}/>{playing?'停止播放':'听上次口答'}</ActionButton>
                  {playback?.phase==='error'&&<span role="alert">{playback.message}</span>}</div>}
              {(diagnostic||recorded)&&<details className="quest-recognition-detail" name="recording-explanation" onToggle={event=>{if(!event.currentTarget.open)audio.stop(item.id);}}>
                <summary aria-label={`${label}的识别详情`}>识别详情</summary>
                {heard.length>0&&<p className="result-heard">模型听到 {heard.map(text=>'「'+text+'」').join('、')}</p>}
                {item.dimension==='zh-en'&&<p>目标词：<b lang="en">{item.word.term}</b>{item.cue?.sentence&&item.response?.cueVersion===item.cue.version?`。也可以说 ${item.cue.sentence.replace('___',item.word.term)}`:''}</p>}
                {item.dimension==='read'&&<p>读出英文单词：<b lang="en">{item.word.term}</b></p>}
                {item.dimension==='en-zh'&&<p>用中文说意思：<b>{item.word.meaning}</b></p>}
                {recorded&&<div className="quest-original-audio">
                  {item.response?.recording?.status==='ready'&&sessionId
                    ?<ActionButton type="button" tone="secondary" disabled={audioDisabled}
                      aria-label={`${audioLabel}：${label}`} onClick={()=>void audio.toggle({sessionId,itemId:item.id})}>
                      <PlaybackIcon size={18}/>{audioLabel}
                    </ActionButton>:<span>原音已缺失</span>}
                  {playback?.phase==='loading'&&<span role="status">正在加载原音…</span>}
                  {playback?.phase==='error'&&<span role="status">{playback.message}</span>}
                </div>}
                {diagnostic?<><p>{singleWordMatch?`${modelNames[singleWordMatch.engine]} 听到了「${item.word.term}」，现有证据还不能确认这次回答。`:(reasons[diagnostic.detailReason??diagnostic.reason]??reasons[diagnostic.reason]).detail}</p>
                  {diagnostic.finalAnswer&&<p>最后一次完整回答 · {(diagnostic.finalAnswer.startMs/1000).toFixed(1)} 到 {(diagnostic.finalAnswer.endMs/1000).toFixed(1)} 秒</p>}
                  {diagnostic.source==='replay'&&diagnostic.result!==item.result&&<p>复跑判定 · {assessmentResultLabels[diagnostic.result]}。</p>}
                  {diagnostic.observations.length>0?<details className="recognition-engines ui-fold"><summary>各模型记录 <span>{diagnostic.observations.length}</span></summary><dl>{diagnostic.observations.map(candidate=><div key={candidate.engine}>
                    <dt>{modelNames[candidate.engine]}</dt>
                    <dd>{candidate.window==='original'?'原音 ':candidate.window==='prepared'?'处理后 ':''}「{candidate.text}」<small>{candidate.usable?'可用于判定':'低把握'}</small>
                      {candidate.otherText&&<small>{candidate.window==='original'?'处理后':'原音'}「{candidate.otherText}」{candidate.otherUsable===false?' · 低把握':''}</small>}
                      {candidate.confidence!==undefined&&<small>识别把握 {Math.round(candidate.confidence*100)}%{candidate.otherConfidence!==undefined?` · ${candidate.window==='original'?'处理后':'原音'}「${candidate.otherText??candidate.text}」${Math.round(candidate.otherConfidence*100)}%`:''}</small>}
                      {candidate.autoLanguageText&&<small>原音自动辨别语种「{candidate.autoLanguageText}」</small>}
                      {candidate.pronunciationMatch&&<small>{candidate.pronunciationMatch.accent==='en-GB'?'英式':'美式'}读音与「{candidate.pronunciationMatch.term}」{candidate.pronunciationMatch.kind==='near'?'接近':'一致'}</small>}
                    </dd>
                  </div>)}</dl></details>:<p>没有可显示的识别候选。</p>}
                </>:diagnostics&&<p>暂无识别候选。</p>}
              </details>}
            </div>;
          })}
        </section>)}</div>
    </details>}
    <SentenceChoiceResults items={[...progress.sentenceChoices.values()]} submitted/>
    {recordings.length>0&&<details className="result-recordings" aria-label="本次录音结果">
      <summary><ChallengeIcon name="mic"/><span>本次录音</span><small>{recordings.length} 段</small><ChallengeIcon name="down"/></summary>
      <PagedList items={recordings} label="录音结果分页">
        {rows=><ul>{rows.map(item=><li key={item.id}>
          <strong lang="en">{item.word.term}</strong>
          <span>{challengeStages[item.dimension].name}</span>
          <b data-result={item.result}>{item.result?assessmentResultLabels[item.result]:failed?'待重新识别':'正在识别'}</b>
        </li>)}</ul>}
      </PagedList>
    </details>}
    </div>
  </section>;
}
