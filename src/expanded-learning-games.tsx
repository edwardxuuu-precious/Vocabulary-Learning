import { PictureFrame, TaskHeading } from './ui-layout';
import { ExtendedLearningGame } from './extended-games';
import { LearningTopbar } from './learning-topbar';
import { extendedKinds } from '../shared/game-materials';
import { useState } from 'react';
import type { ActivityAction, LearningActivity, LearningSession } from '../shared/contracts';
import { activityDone, activityTitles } from '../shared/game-plan';
import { gameAccepted } from '../shared/game-rules';
import { companionFor } from '../shared/companions';
import { Mascot } from './mascot';
import { batchTwoKinds } from '../shared/game-boards';
import { BatchTwoLearningGame } from './batch-two-games';
import { GameActionBar, GameSoundIcon } from './game-action-bar';
import { OralPractice } from './oral-practice';
import './expanded-learning-games.css';
import './listen-first-game.css';
import {RepairTask} from './repair-task';

interface Props { activity: LearningActivity; session: LearningSession; busy: boolean; playing: boolean; onAction: (action: ActivityAction, selectedId?: string) => void | Promise<unknown>; onHome: () => void; onPause: () => void; stopAudio: () => void }
export function ExpandedLearningGame({ activity: a, session, busy: appBusy, playing, onAction, onHome, onPause, stopAudio }: Props) {
  const [oralBusy,setOralBusy]=useState(false);
  const [pendingChoiceId,setPendingChoiceId]=useState<string>();
  const busy=appBusy||oralBusy||!!pendingChoiceId;
  if(a.kind==='repair')return <RepairTask activity={a} session={session} busy={busy} playing={playing} onAction={onAction} onHome={onHome} onPause={onPause}/>;
  if(extendedKinds.has(a.kind))return <ExtendedLearningGame activity={a} session={session} busy={busy} playing={playing} onAction={onAction} onHome={onHome} onPause={onPause} stopAudio={stopAudio}/>;
  if(batchTwoKinds.has(a.kind))return <BatchTwoLearningGame activity={a} session={session} busy={busy} playing={playing} onAction={onAction} onHome={onHome} onPause={onPause} stopAudio={stopAudio}/>;
  const state = session.activityStates?.[a.id] ?? {}, accepted = gameAccepted(state);
  const group = session.activities?.filter(item => item.kind === a.kind && item.groupId === a.groupId) ?? [];
  const matched = new Set(group.filter(item => activityDone(session, item) && session.activityStates?.[item.id]?.outcome === 'correct').map(item => item.wordId));
  const choosePicture = async (id: string) => {
    if (busy || accepted) return;
    setPendingChoiceId(id);
    try { await onAction('choose', id); }
    finally { setPendingChoiceId(undefined); }
  };
  const picture = (image: typeof a.word, index: number, covered = false, markCompleted = false) => {
    const selected = (pendingChoiceId ?? state.selectedId) === image.id, done = markCompleted && matched.has(image.id);
    const pending = selected && !!pendingChoiceId && !accepted;
    const result = pending ? 'pending' : done || selected && state.outcome === 'correct' ? 'correct' : selected && state.outcome === 'try' ? 'retry' : undefined;
    const revealed = !covered || state.selectedId === image.id && !!state.outcome;
    return <button key={image.id} className={`game-picture extra-picture ${covered && !revealed ? 'is-covered' : ''} ${result ? `is-${result}` : ''} ${done ? 'is-collected' : ''} ${accepted && state.outcome === 'correct' && !selected && !done ? 'is-other' : ''}`} disabled={busy || accepted || done || !state.heard} onClick={() => void choosePicture(image.id)} aria-busy={pending || undefined} aria-label={covered ? `选择第${index + 1}格` : `选择${image.meaning}`}>
      {revealed ? <img src={image.imageUrl} alt={image.meaning} /> : <span className="extra-question" aria-hidden="true">?</span>}
      {result && <span className={`extra-choice-result is-${result}`}><span aria-hidden="true">{result === 'correct' ? '✓' : result === 'retry' ? '↻' : '···'}</span><span className="choice-result-text">{result === 'correct' ? done ? '已点亮' : '选对了' : result === 'retry' ? '再试试' : '已选中'}</span></span>}
    </button>;
  };
  const audio = <button className={`game-audio ${playing?'is-playing':''}`} disabled={busy || accepted} onClick={() => onAction('listen')} aria-label={`${activityTitles[a.kind]}：听英文`}><GameSoundIcon/><span className="game-audio-label">{playing ? '播放中' : state.heard ? '再听一遍' : '听一听'}</span></button>;
  const success = a.kind==='bingo'?(matched.size+1===a.choices.length?'全部点亮啦！':'点亮一格！'):a.kind==='gate'?'开门啦！':a.kind==='treasure'?'找到啦！':'选对啦！';
  function instruction() {
    switch (a.kind) {
      case 'bingo': return '听到谁，就点亮它的小格子';
      case 'gate': return '听听来访的声音，是图里的它吗？';
      case 'treasure': return state.concealed ? '听听声音，它藏在哪一格？' : '看看伙伴分别住在哪';
      case 'listen-first': return state.optionsVisible ? '刚才听到的是谁？' : '先听一听，记住这个单词';
      case 'missing': return state.revealed ? '找回来啦，听听它的英文' : state.concealed ? '谁不见了？先说说它的英文' : '先看看，记住这几个伙伴';
      case 'think-choice': return state.optionsVisible ? '听几个声音，再选一个' : '先想想，这个词你会说吗？';
    }
  }
  return <main className={`lesson-page game-page game-extra-${a.kind}`}>
<LearningTopbar session={session} onHome={onHome} onPause={onPause} />
    <section className="game-stage extra-stage" aria-label={activityTitles[a.kind]}>
      <TaskHeading title={activityTitles[a.kind]} instruction={instruction()}><Mascot small character={companionFor(session.id, Math.max(0, session.activities?.findIndex(item => item.id === a.id) ?? 0))} />{session.tasks?.find(task => task.wordId === a.wordId)?.mode === 'review' && <span className="lesson-review">复习</span>}</TaskHeading>
      {a.kind === 'bingo' && <>
        {audio}
        <div className="extra-bingo-board" role="group" aria-label="宾果棋盘，点亮三个单词格">
          {a.choices.map((choice, index) => picture(choice, index, false, true))}<div className="extra-free-square" aria-label="起点星星，免费格">★<span>起点</span></div>
        </div>
        <div className="extra-stars" aria-label={`点亮${matched.size + (state.outcome === 'correct' ? 1 : 0)}格，共${a.choices.length}格`}>{a.choices.map((choice, index) => <span key={choice.id} className={index < matched.size + (state.outcome === 'correct' ? 1 : 0) ? 'is-lit' : ''} aria-hidden="true">★</span>)}</div>
      </>}
      {a.kind === 'gate' && <>
        <div className={`extra-gate-scene ${state.outcome === 'correct' ? 'is-open' : ''}`}><span className="extra-gate-post" aria-hidden="true" /><img src={a.word.imageUrl} alt={a.word.meaning} /><span className="extra-gate-post" aria-hidden="true" /></div>{audio}
        <div className="extra-gate-actions" role="group" aria-label="判断声音与图片是否匹配"><button disabled={busy || accepted || !state.heard} onClick={() => onAction('choose','yes')} aria-label="声音和图片一样"><span aria-hidden="true">✓</span>是它</button><button disabled={busy || accepted || !state.heard} onClick={() => onAction('choose','no')} aria-label="声音和图片不一样"><span aria-hidden="true">↔</span>不是它</button></div>
      </>}
      {a.kind === 'treasure' && <>
        <div className="game-picture-choices extra-treasure" role="group" aria-label="藏宝格">{a.choices.map((choice, index) => picture(choice, index, !!state.concealed))}</div>
        {state.concealed ? audio : <button className="game-audio" disabled={busy || accepted} onClick={() => onAction('conceal')}><span aria-hidden="true">▦</span>记好啦，合上格子</button>}
      </>}
      {a.kind === 'listen-first' && <>
        {state.optionsVisible&&<div className="listen-first-heading">{audio}</div>}
        {!state.optionsVisible && <div className={`listen-first-start${playing?' is-playing':''}`}>{audio}</div>}
        {state.optionsVisible && <div className="game-picture-choices" role="group" aria-label="选择刚才听到的图片">{a.choices.map((choice, index) => picture(choice, index))}</div>}
        {!state.optionsVisible&&state.audioUnavailable&&<p className="game-prompt" role="status">声音没播完，点声音重试，或先跳过。</p>}
      </>}
      {a.kind === 'missing' && <>
        <div className="game-picture-choices extra-missing-board">{a.choices.map(choice => <div className={`extra-memory-picture ${state.concealed && !state.revealed && choice.id === a.wordId ? 'is-empty' : ''}`} key={choice.id}>{state.concealed && !state.revealed && choice.id === a.wordId ? <span aria-label="不见的伙伴">?</span> : <img src={choice.imageUrl} alt={choice.meaning} />}</div>)}</div>
        {state.revealed && <p className="game-revealed-word">{a.word.term}</p>}
        {state.concealed?<OralPractice target={{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:a.id}}
          active={!appBusy} busy={appBusy} stopAudio={stopAudio} onBusy={setOralBusy}
          gameTurn={{revealed:!!state.revealed,playExample:session.reviewSupport||playing||accepted?undefined:()=>onAction('reveal'),listen:<button className="turn-listen" disabled={busy||playing||accepted}
            onClick={()=>onAction('reveal')} aria-label={state.revealed?'再听答案':'揭晓并听答案'}>
            <GameSoundIcon/>{playing?'播放中':state.revealed?'再听一遍':'听答案'}</button>}}/>:
          <button className="game-audio" disabled={busy || accepted} onClick={() => onAction('conceal')}><span aria-hidden="true">◌</span>藏起一个伙伴</button>}
      </>}
      {a.kind === 'think-choice' && <>
        <PictureFrame className="extra-think-picture" src={a.word.imageUrl} alt={a.word.meaning}/>
        <OralPractice target={{sessionId:session.id,planVersion:session.learningPolicy?.version??1,activityId:a.id}}
          active={!appBusy} busy={appBusy} stopAudio={stopAudio} onBusy={setOralBusy}
          gameTurn={{revealed:!!state.optionsVisible,listen:!state.optionsVisible&&<button className="turn-listen" disabled={busy||accepted} onClick={()=>onAction('show-options')}><GameSoundIcon/>听选项</button>}}/>
        {state.optionsVisible && <div className="extra-sound-options" role="group" aria-label="声音选项">{a.choices.map((choice, index) => <div className={`extra-sound-row ${state.selectedId === choice.id ? state.outcome === 'correct' ? 'is-correct' : 'is-retry' : ''}`} key={choice.id}><button disabled={busy || accepted} onClick={() => onAction('listen-option', choice.id)} aria-label={`听声音${index + 1}`}><span aria-hidden="true">♫</span>{playing && state.heardOptionIds?.at(-1) === choice.id ? '播放中' : `声音 ${index + 1}`}</button><button disabled={busy || accepted || !state.heardOptionIds?.includes(choice.id)} onClick={() => onAction('choose', choice.id)} aria-label={`选择声音${index + 1}`}>选这个</button></div>)}</div> }
      </>}
      <GameActionBar kind={a.kind} outcome={state.outcome} pending={!!pendingChoiceId} success={success} revealed={a.kind==='missing'&&state.revealed} busy={busy} accepted={accepted} onSkip={()=>onAction('skip')} primary={accepted?{label:'继续冒险',action:()=>onAction('next')}:a.kind==='missing'&&state.revealed?{label:'继续',action:()=>onAction('skip')}:undefined}/>
    </section>
  </main>;
}
