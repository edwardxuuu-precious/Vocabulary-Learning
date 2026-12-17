import { ActionButton } from './ui-layout';
import { createContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { GameWord } from '../shared/contracts';
import { TaskPicture } from './learning-task-frame';
import { PlaybackIcon } from './playback-icon';
import { useVoice } from './voice';
import { learningWordAudio } from './word-introduction';
import './answer-pronunciation.css';

type LearningWord = Pick<GameWord,'term'|'meaning'|'imageUrl'>;
export const PracticePronunciationContext = createContext<LearningWord | undefined>(undefined);

/** Mounted only after a new oral answer has been saved. */
export function AnswerPronunciation({ word, paused, onDone, embedded=false, actionLabel, feedback }: { feedback?:ReactNode; embedded?:boolean; actionLabel?:string; word: LearningWord; paused: boolean; onDone: () => void }) {
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const {speaking,speakSequence,getPlaybackId,stopIfPlayback}=useVoice(!paused&&visible);
  const played = useRef<string|undefined>(undefined);
  const [interrupted,setInterrupted]=useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const visibility = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  useEffect(() => {
    const key=JSON.stringify([word.term,attempt]);
    if (paused || !visible) { if(played.current===key)setInterrupted(true); return; }
    if(played.current===key)return;
    played.current=key;
    setInterrupted(false);
    let active=true;
    setFailed(false);
    const playback=speakSequence([learningWordAudio(word.term)]);
    const id=getPlaybackId();
    void playback.then(complete=>{
      if(!active)return;
      if(complete)done.current();
      else setFailed(true);
    }).catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;stopIfPlayback(id);};
  }, [word.term, attempt, paused, visible, speakSequence, getPlaybackId, stopIfPlayback]);

  return <section className={`answer-pronunciation${embedded?' is-embedded':''}`} aria-label="听标准读音">
    {!embedded&&<TaskPicture word={word}/>}
    <div className="demo-word">{feedback??<p className="demo-saved">✓ 录音已保存</p>}<strong lang="en">{word.term}</strong>
      <p role="status"><PlaybackIcon size={22}/>{failed?'示范暂时没播出来。':interrupted?'示范已暂停。':speaking?'正在播放示范读音':'正在准备示范读音…'}</p></div>
    <footer><ActionButton tone="secondary" disabled={paused} onClick={()=>setAttempt(n=>n+1)}>再听一遍</ActionButton>
      <ActionButton tone="primary" disabled={paused} onClick={onDone}>{embedded?'结束示范':actionLabel??'下一题 →'}</ActionButton></footer>
  </section>;
}
