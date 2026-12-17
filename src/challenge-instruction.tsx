import { CollectionArt } from './collection-art';
import { ActionButton } from './ui-layout';
import {useCallback, useEffect, useRef, useState} from 'react';
import type {AssessmentItem, GameWord, SpeechResponse} from '../shared/contracts';
import {sentenceLesson} from '../shared/sentence-study';
import type {AssessmentCue} from '../shared/assessment-cues';
import {isChoiceQuestion, isMeaningChoice, isSentenceChoice} from '../shared/assessment-meaning';
import {api} from './api';
import {playOriginalBrowserAudio} from './browser-speech';
import {ChallengeIcon, type ChallengeIconName} from './challenge-ui';
import {PlaybackIcon} from './playback-icon';

const instructions = {
  sentenceChoice: {title: '选词补句', text: '看看句子的意思，点一下横线上该填的英文词。'},
  blank: {title: '看横线，填单词', text: '看横线，读出这里要填的英文单词就好。'},
  english: {title: '看中文，说英文', text: '看看中文意思，说出对应的英文单词。'},
  read: {title: '读出英文单词', text: '看屏幕上的英文单词，把它读出来。'},
  meaning: {title: '看英文，选中文', text: '看看英文单词，选出它的中文意思。'},
  spokenMeaning: {title: '看英文，说中文', text: '看看英文单词，用中文说出它的意思。'},
  picture: {title: '看英文，选图片', text: '看看英文单词，点一下对应的图片。'}
} as const;
type Instruction = typeof instructions[keyof typeof instructions];

export function instructionExample(guide:Instruction, words:Pick<GameWord,'term'|'meaning'|'imageUrl'>[], roundTerms:string[]) {
  const inTest = new Set(roundTerms.map(term=>term.trim().toLowerCase()));
  for (const word of words) {
    if (inTest.has(word.term.trim().toLowerCase())) continue;
    const lesson = sentenceLesson(word);
    if (guide === instructions.blank || guide === instructions.sentenceChoice) {
      if (!lesson?.cue.sentence || lesson.full.toLowerCase().split(/[^a-z']+/).some(token=>inTest.has(token))) continue;
      return {cue:lesson.cue.sentence, action:(guide===instructions.blank?'说 ':'点 ')+word.term};
    }
    if (guide === instructions.picture) return {cue:word.term, action:'点这张图', image:word.imageUrl};
    if (guide === instructions.meaning || guide === instructions.spokenMeaning) return {cue:word.term,action:(guide===instructions.meaning?'点 ':'说 ')+word.meaning};
    return {cue:guide===instructions.english?word.meaning:word.term,action:'说 '+word.term};
  }
  if(guide===instructions.blank||guide===instructions.sentenceChoice)
    return {cue:'＿＿＿',action:guide===instructions.blank?'说出这里的词':'点选这里的词'};
  return undefined;
}

export function challengeInstruction(item: AssessmentItem, cue?: AssessmentCue) {
  if (cue?.kind === 'needs-context' || (isChoiceQuestion(item) && item.choices.length < 2)) return;
  switch (item.dimension) {
    case 'zh-en': return isSentenceChoice(item) ? instructions.sentenceChoice : cue?.sentence ? instructions.blank : instructions.english;
    case 'read': return instructions.read;
    case 'en-zh': return isMeaningChoice(item) ? instructions.meaning : instructions.spokenMeaning;
    case 'look': return instructions.picture;
  }
}

type Stage = {icon: ChallengeIconName; color: string};

export function ChallengeInstructionIntro({guide, example, stage, enabled, paused, onStart}: {
  guide: Instruction; example?:ReturnType<typeof instructionExample>; stage: Stage; enabled: boolean; paused: boolean; onStart: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  const pending = useRef<AbortController | undefined>(undefined);
  const audioUrl = useRef<string | undefined>(undefined);
  const [playing,setPlaying]=useState(false);
  const [failed, setFailed] = useState(false);
  const listen = useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setFailed(false);setPlaying(false);
    try {
      if (!audioUrl.current) {
        const asset = await api<SpeechResponse>('/api/speech/tts', {
          method: 'POST', body: JSON.stringify({text: guide.text, locale: 'zh-CN', tone: 'clear'}),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
        });
        if (controller.signal.aborted) return;
        if (asset.mode === 'api') audioUrl.current = asset.audioUrl;
      }
      const completed = audioUrl.current && await playOriginalBrowserAudio(audioUrl.current, {
        signal: controller.signal, onStart: () => setPlaying(true)
      }, 10000);
      if (!controller.signal.aborted) {
        if (completed) onStart();
        else setFailed(true);
      }
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    }
  }, [guide, onStart]);

  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    if (enabled && !paused) void listen();
    return () => pending.current?.abort();
  }, [enabled, paused, listen]);

  return <section className={`quest-question quest-${stage.color} quest-instruction-intro`} aria-labelledby="quest-intro-title">
    <div className="quest-intro-art"><CollectionArt kind="test"/></div>
    <div className="quest-intro-copy">
    <span className="quest-instruction-symbol" aria-hidden="true"><ChallengeIcon name={stage.icon}/></span>
    <h1 id="quest-intro-title" tabIndex={-1} ref={heading}>{guide.title}</h1>
    {!example&&<p>{guide.text}</p>}
    {example&&<div className="quest-example" aria-label="示例，不计分"><span>例如</span><b>{example.cue}</b><span aria-hidden="true">→</span>
      {example.image&&<img src={example.image} alt=""/>}<strong>{example.action}</strong></div>}
    {enabled&&!failed&&<span className="guide-sound"><PlaybackIcon size={18}/>{paused?'说明已暂停':playing?'正在播放说明':'正在准备说明…'}</span>}
    <div className="quest-instruction-actions">
      <button type="button" className="quest-button quest-primary" disabled={paused}
        onClick={() => { pending.current?.abort(); onStart(); }}>开始答题<ChallengeIcon name="arrow"/></button>
      {enabled && failed && <ActionButton type="button" tone="secondary" disabled={paused}
        onClick={() => void listen()}><PlaybackIcon size={18}/>再听提示</ActionButton>}
    </div>
    {enabled && failed && <p role="status">提示音暂时没播出来。</p>}
    </div>
  </section>;
}
