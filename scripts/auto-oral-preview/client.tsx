import {useEffect, useRef, useState, type CSSProperties} from 'react';
import {createRoot} from 'react-dom/client';
import {prepareChallengeRecording} from '../../src/challenge-recording';
import type {PreparedRecording} from '../../src/follow-along';
import {MicrophoneAccessError} from '../../src/microphone-access';
import {ActivityNavigation, BackButton, TaskHeading} from '../../src/ui-layout';
import {ChallengeIcon} from '../../src/challenge-ui';
import {verdictName, type Result, type Term, type TrialWord} from './rules';
import '../../src/ui-tokens.css';
import '../../src/child-challenge.css';
import '../../src/ui-system.css';
import './preview.css';

type Setup = {scope: string; words: TrialWord[]; blackPhrase?: string; childReview?: boolean};
type Round = {
  scope: string;
  sequence: Term[];
  cursor: number;
  retest: boolean;
  takes: number;
  results: Partial<Record<Term, Result[]>>;
};
type Take = {controller: AbortController; capture?: PreparedRecording; judging?: boolean; finishingTimer?: ReturnType<typeof setTimeout>};
type Phase = 'idle' | 'opening' | 'recording' | 'finishing' | 'judging';
const storageKey = 'word-playroom-five-reading-preview-v2';
const requestedRetest = new URLSearchParams(window.location.search).get('retest');
const requestedPhrase = new URLSearchParams(window.location.search).get('phrase') === 'black';
const blackPhraseLink = '/?phrase=black';
const reportKinds = ['pass', 'practice', 'pending', 'skipped'] as const;
const noRecording: Result = {verdict: 'retry', issue: 'recording', detail: '请等录音开始，再把这个词读一遍。'};
const analysisUnavailable: Result = {verdict: 'retry', issue: 'analysis', detail: '可以再试一次，或稍后复测。'};

function feedbackLabel(result: Result, phrase = false) {
  if (result.issue === 'recording' || result.detail === '这次录到的声音太少。') return '这次没录清';
  if (result.issue === 'analysis') return '这次没能判定';
  if (phrase && result.verdict === 'pass') return '句中读音已确认';
  if (phrase && result.verdict === 'pending') return '本次未确认';
  if (result.verdict === 'pending') return '已安排复测';
  return verdictName[result.verdict];
}

function ReadingFeedback({result, phrase}: {result: Result; phrase: boolean}) {
  const {verdict, issue, hint, detail} = result;
  const unclear = !phrase && !issue && (verdict === 'retry' || verdict === 'pending');
  const guidance = issue || (phrase && verdict !== 'pass') ? detail
    : unclear && verdict === 'pending' ? '已安排复测' : verdict === 'pass' ? hint : undefined;
  return <>
    <p className="five-feedback" data-verdict={verdict} data-issue={issue}>
      {verdict === 'pass' && <ChallengeIcon name="check"/>}
      {unclear ? '没听清' : feedbackLabel(result, phrase)}
    </p>
    {guidance && <p className="five-feedback-detail">{guidance}</p>}
  </>;
}

function ReadingEvidence({result}: {result: Result}) {
  const {recognizedWord, wordCandidate} = result;
  const sounds = result.childReview?.heard || result.heard;
  if (!recognizedWord && !wordCandidate && !sounds) return null;
  return <div className="five-reading-evidence">
    {recognizedWord && <p>识别到的词 <strong lang="en">{recognizedWord}</strong></p>}
    {wordCandidate && wordCandidate !== recognizedWord && <p>整词识别候选 <strong lang="en">{wordCandidate}</strong></p>}
    {sounds && <p>{result.childReview?.heard ? '儿童模型听到的音' : '听到的音'} <strong lang="en">{sounds}</strong></p>}
  </div>;
}

function restore(setup: Setup, key: string): Round | undefined {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const round: Round = JSON.parse(raw);
    const known = new Set(setup.words.map(word => word.term));
    if (round.scope !== setup.scope || !Array.isArray(round.sequence) || !round.sequence.length
      || round.sequence.some(term => !known.has(term)) || !Number.isInteger(round.cursor)
      || round.cursor < 0 || round.cursor > round.sequence.length || ![0, 1, 2].includes(round.takes)
      || !round.results) return;
    return round;
  } catch { return; }
}

async function judge(term: Term, audio: Blob, signal: AbortSignal, phrase: boolean): Promise<Result> {
  const response = await fetch(`/trial/judge?id=read-${term}${phrase ? '&mode=phrase' : ''}`, {
    method: 'POST',
    headers: {'Content-Type': 'audio/wav'},
    body: audio,
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  });
  if (!response.ok) throw Error('朗读判定暂时不可用');
  return response.json();
}

function Preview({setup, phrase}: {setup: Setup; phrase?: string}) {
  const recordKey = phrase ? `${storageKey}-black-phrase` : storageKey;
  const recordingPrompt = phrase ? {...noRecording, detail: '请等录音开始，再把短句读一遍。'} : noRecording;
  const [round, setRound] = useState<Round | undefined>(() => restore(setup, recordKey));
  const current = useRef(round);
  const [opened, setOpened] = useState(false);
  const [phase, setPhase] = useState<Phase>('idle');
  const [issue, setIssue] = useState<Result>();
  const [level, setLevel] = useState(0);
  const take = useRef<Take | undefined>(undefined);
  const action = useRef<HTMLButtonElement>(null);

  const change = (next: Round) => {
    current.current = next;
    setRound(next);
    try { localStorage.setItem(recordKey, JSON.stringify(next)); } catch {}
  };
  const start = () => {
    change({scope: setup.scope, sequence: setup.words.map(word => word.term), cursor: 0, takes: 0, retest: Boolean(phrase), results: {}});
    setOpened(true);
  };
  const stopCapture = () => {
    const entry = take.current;
    take.current = undefined;
    clearTimeout(entry?.finishingTimer);
    entry?.controller.abort();
    entry?.capture?.cancel();
    setPhase('idle');
  };
  useEffect(() => {
    const visibility = () => {
      if (document.hidden && take.current && !take.current.judging) stopCapture();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);

  const term = round?.sequence[round.cursor];
  const shown = term && round?.takes ? round.results[term]?.at(-1) : undefined;
  const feedback = phase === 'idle' ? issue ?? shown : undefined;
  const finished = opened && round !== undefined && !term;
  const waiting = phase === 'judging' || phase === 'finishing';
  const mayContinue = Boolean(shown && (shown.verdict !== 'retry' || round?.retest));
  const mayRetryWrong = shown?.verdict === 'practice' && round?.takes === 1;
  const retryNow = phase === 'idle' && Boolean(issue || mayRetryWrong || (shown && !mayContinue));
  const mayDefer = !mayContinue && Boolean(issue || shown?.verdict === 'retry');

  const showResult = (target: Term, result: Result, advance = false) => {
    const active = current.current;
    if (!active || active.sequence[active.cursor] !== target) return;
    const takes = active.takes + 1;
    const mark: Result = result.verdict === 'retry' && (active.retest || takes >= 2) ? {...result, verdict: 'pending'} : result;
    change({
      ...active,
      cursor: active.cursor + (advance ? 1 : 0),
      takes: advance ? 0 : takes,
      results: {...active.results, [target]: [...(active.results[target] ?? []), mark]},
    });
  };

  const begin = async (target: Term) => {
    const active = current.current;
    if (take.current || !active || active.sequence[active.cursor] !== target || active.takes >= 2) return;
    const controller = new AbortController();
    const entry: Take = {controller};
    take.current = entry;
    setIssue(undefined);
    setLevel(0);
    setPhase('opening');
    try {
      entry.capture = await prepareChallengeRecording(controller.signal, {
        finishOnSilence: Boolean(phrase),
        keepShortTakes: true,
        onLevel: value => setLevel(Math.round(value * 20) / 20),
        onFinishing: () => {
          if (controller.signal.aborted) return;
          setPhase('finishing');
          entry.finishingTimer = setTimeout(() => {
            if (take.current !== entry) return;
            stopCapture();
            setIssue({...noRecording, detail: '结束录音超时了。请再录一次。'});
          }, 5000);
        },
      });
      if (controller.signal.aborted) return;
      setPhase('recording');
      const audio = await entry.capture.record();
      clearTimeout(entry.finishingTimer);
      if (controller.signal.aborted) return;
      if (!audio) {
        setIssue(recordingPrompt);
        return;
      }
      entry.judging = true;
      setPhase('judging');
      const result = await judge(target, audio, controller.signal, Boolean(phrase)).catch(() => analysisUnavailable);
      if (controller.signal.aborted) return;
      if (result.issue) setIssue(result);
      else showResult(target, result);
    } catch (error) {
      if (!controller.signal.aborted) setIssue({...noRecording, detail: error instanceof MicrophoneAccessError
        ? error.message : '麦克风没录成功。可以再录一次，或稍后复测。'});
    } finally {
      clearTimeout(entry.finishingTimer);
      if (take.current === entry) {
        take.current = undefined;
        setPhase('idle');
      }
    }
  };

  const next = () => {
    const active = current.current;
    if (take.current || !active || !term || !mayContinue || active.sequence[active.cursor] !== term) return;
    if (shown?.verdict === 'retry') {
      park(term);
      return;
    }
    setIssue(undefined);
    change({...active, cursor: active.cursor + 1, takes: 0});
  };
  const park = (target: Term) => {
    stopCapture();
    const active = current.current;
    const tries = active?.results[target];
    const last = tries?.at(-1);
    if (issue) {
      showResult(target, {...issue, verdict: 'pending'}, true);
    } else if (active && tries && active.sequence[active.cursor] === target && last?.verdict === 'retry') {
      const pending: Result = {...last, verdict: 'pending'};
      change({...active, cursor: active.cursor + 1, takes: 0, results: {...active.results, [target]: [...tries.slice(0, -1), pending]}});
    }
    setIssue(undefined);
  };
  const goHome = () => {
    stopCapture();
    setIssue(undefined);
    setOpened(false);
  };

  const rows = setup.words.flatMap(word => {
    const tries = round?.results[word.term];
    const latest = tries?.at(-1);
    return tries && latest ? [{term: word.term, tries, latest}] : [];
  });
  const pending = rows.filter(row => row.latest.verdict === 'pending').map(row => row.term);
  const focusedWord = setup.words.find(word => word.term === requestedRetest && (!round ||
    (term ? round.retest && round.sequence.length === 1 && term === word.term : pending.includes(word.term))));
  const retest = (sequence = pending) => {
    if (!sequence.length) return;
    change({scope: setup.scope, sequence, cursor: 0, takes: 0, retest: true, results: round?.results ?? {}});
    setOpened(true);
  };
  const enter = () => {
    if (term) setOpened(true);
    else if (focusedWord) retest([focusedWord.term]);
    else if (round) setOpened(true);
    else start();
  };
  useEffect(() => {
    if (opened && feedback) action.current?.focus({preventScroll: true});
  }, [feedback, opened]);

  return <main className="child-challenge five-oral" style={{'--learning-scene': 'url("/trial/background")'} as CSSProperties}>
    <div className="quest-shell five-shell">
      {!opened && <>
        <header className="five-intro">
          <span className="five-mode">{setup.childReview && !phrase ? '儿童判音补判试用' : '独立试用'}</span>
          <h1>{phrase ? 'black 短句复测' : focusedWord ? '单词朗读复测' : '五词朗读'}</h1>
          {!focusedWord && !phrase && <p>5 个词，5 道朗读题。读完就能看到本题结果。</p>}
        </header>
        <section className="five-entry" aria-label="本轮单词">
          {phrase ? <p className="five-phrase" lang="en"><strong>{phrase}</strong></p> :
          <ul className="five-words">{(focusedWord ? [focusedWord] : setup.words).map(word => <li key={word.term}>
            <img src={word.imageUrl} alt=""/><strong lang="en">{word.term}</strong>
          </li>)}</ul>}
          <p className="five-privacy">读音在这台电脑上分析。结果保存在当前浏览器。</p>
          <button type="button" className="quest-button quest-primary" onClick={enter}>
            {term ? '继续朗读' : focusedWord ? `只复测 ${focusedWord.term}` : round ? '查看本轮结果' : phrase ? '开始短句复测' : '开始朗读'}<ChallengeIcon name="arrow"/>
          </button>
        </section>
      </>}
      {opened && round && term && <>
        <ActivityNavigation label="朗读导航" back={<BackButton onClick={goHome} disabled={waiting}>先休息</BackButton>}
          progress={{label: phrase ? '短句复测' : round.retest ? '朗读复测' : '朗读测试', name: '朗读进度',
            completed: round.cursor + (mayContinue ? 1 : 0), total: round.sequence.length, unit: phrase ? '句' : '词'}} />
        <section className="quest-question five-question" key={term}>
          <TaskHeading title={phrase ? '读出下面这句话' : '读出这个英文词'}/>
          <div className="quest-question-body five-question-body">
            <div className={phrase ? 'quest-word five-phrase' : 'quest-word'}><strong lang="en">{phrase ?? term}</strong></div>
            <div className="five-mic">
              <div className="five-feedback-slot" role="status" aria-live="polite">
                {waiting ? <p className="five-feedback">{phase === 'finishing' ? '正在结束录音…' : '正在判断…'}</p>
                  : feedback && <ReadingFeedback result={feedback} phrase={Boolean(phrase)}/>}
              </div>
              {phase === 'idle' && (mayContinue || retryNow) ? <div className="five-answer-actions">
                {retryNow && <button ref={action} type="button" className="quest-button quest-primary" onClick={() => void begin(term)}>
                  {issue ? '重新录音' : '再读一次'}
                </button>}
                {mayContinue && <button ref={retryNow ? undefined : action} type="button"
                  className={retryNow ? 'ui-secondary' : 'quest-button quest-primary'} onClick={next}>
                  {round.cursor + 1 === round.sequence.length ? '查看结果' : '下一词'}
                  {!retryNow && <ChallengeIcon name="arrow"/>}
                </button>}
                {mayDefer && <button type="button" className="ui-secondary" onClick={() => park(term)}>稍后复测</button>}
              </div> : !waiting && <>
                <button type="button" className={`quest-mic-button${phase === 'recording' ? ' is-recording' : ''}`} disabled={phase === 'opening'}
                  onClick={() => phase === 'recording' ? take.current?.capture?.stop() : void begin(term)}>
                  <ChallengeIcon name={phase === 'recording' ? 'stop' : 'mic'}/>
                  <span>{phase === 'recording' ? '说完了' : phase === 'opening' ? '正在打开' : '开始录音'}</span>
                </button>
                {phase === 'recording' && <>
                  <meter className="five-level" aria-label="收音音量" min={0} max={1} value={level}/>
                  <p className="five-recording-status">{phrase ? '说完停一下，或点「说完了」。' : '最多录 20 秒，读完点「说完了」。'}</p>
                </>}
              </>}
              {feedback?.verdict === 'practice' && (feedback.recognizedWord || feedback.hint) && <details className="five-answer-details">
                <summary>识别详情</summary>
                {feedback.recognizedWord && <p>系统听到 <strong lang="en">{feedback.recognizedWord}</strong></p>}
                {feedback.hint && <p>{feedback.hint}</p>}
              </details>}
            </div>
          </div>
          {!mayContinue && !mayDefer && <footer className="five-question-actions">
            <button type="button" className="ui-secondary" disabled={waiting} onClick={() => {
              stopCapture();
              showResult(term, {verdict: 'skipped', detail: '本词已跳过。'}, true);
            }}>先跳过</button>
          </footer>}
        </section>
      </>}
      {finished && <>
        <ActivityNavigation label="结果导航" back={<BackButton onClick={goHome}>返回</BackButton>} />
        <header className="five-intro"><h1>{phrase ? '短句复测结果' : '朗读结果'}</h1></header>
        <div className="five-totals" aria-label="本轮结果">
          {reportKinds.map(verdict => <span key={verdict} data-verdict={verdict}><strong>
            {rows.filter(row => row.latest.verdict === verdict).length}
          </strong> {phrase && verdict === 'pass' ? '句中已确认' : verdictName[verdict]}</span>)}
        </div>
        <div className="five-report-actions">
          {!phrase && !!pending.length && <button type="button" className="quest-button quest-primary" onClick={() => retest()}>
            复测 {pending.length} 个词<ChallengeIcon name="arrow"/>
          </button>}
          {!phrase && setup.blackPhrase && pending.includes('black') &&
            <a className="ui-secondary" href={blackPhraseLink}>用短句复测 black</a>}
          {phrase ? <a className="ui-secondary" href="/">返回五词朗读</a>
            : <button type="button" className="ui-secondary" onClick={start}>开始新一轮</button>}
        </div>
        <section className="five-entry five-report" aria-label="逐词判定">
          {rows.map(row => <details key={row.term}>
            <summary><strong lang="en">{row.term}</strong> <span className="five-mark" data-verdict={row.latest.verdict}>
              {phrase && row.latest.verdict === 'pass' ? '句中已确认' : verdictName[row.latest.verdict]}
            </span></summary>
            <ol>
              {row.tries.map((result, index) => <li key={index}>
                <strong>{feedbackLabel(result, Boolean(phrase))}</strong>
                <p>{result.detail}</p>
                <ReadingEvidence result={result}/>
                {result.childReview && !result.childReview.differentWord &&
                  <p>{result.childReview.supported ? '儿童模型补判通过' : '儿童模型仍未确认'}</p>}
                {setup.childReview && result.elapsedMs !== undefined && <p>判定用时 {(result.elapsedMs / 1000).toFixed(2)} 秒</p>}
              </li>)}
            </ol>
          </details>)}
        </section>
      </>}
    </div>
  </main>;
}

const root = createRoot(document.getElementById('root')!);
root.render(<main className="child-challenge five-oral"><p className="five-loading" role="status">正在准备五词朗读…</p></main>);
void fetch('/trial/setup').then(async response => {
  if (!response.ok) throw Error('试用服务未就绪');
  const setup: Setup = await response.json();
  if (requestedPhrase) {
    if (!setup.blackPhrase) throw Error('短句复测未就绪');
    root.render(<Preview setup={{...setup, words: setup.words.filter(word => word.term === 'black')}} phrase={setup.blackPhrase}/>);
  } else root.render(<Preview setup={setup}/>);
}).catch(() => root.render(<main className="child-challenge five-oral">
  <p className="five-loading" role="alert">试用服务暂时没准备好。刷新后再试。</p>
</main>));
