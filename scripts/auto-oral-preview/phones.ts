import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import type {BlackReview, ChildReview, Phone, ReviewWord, Term, WordComparison} from './rules.ts';

interface Recognition {
  phones: Phone[][];
  hasSpeech: boolean;
  blackReview?: BlackReview;
  phraseMatched?: boolean;
}

interface ModelReply extends Partial<Recognition> {
  ready?: boolean;
  wordComparison?: boolean;
  id?: number;
  error?: string;
  comparison?: WordComparison | null;
  childReview?: ChildReview;
}

function validPhones(value: unknown): value is Phone[] {
  return Array.isArray(value) && value.every(phone => phone && typeof phone.symbol === 'string'
    && Number.isFinite(phone.strength) && phone.strength >= 0 && phone.strength <= 1
    && Number.isFinite(phone.durationMs) && phone.durationMs > 0);
}

function validMargins(value: WordComparison) {
  return [value.openMargin, value.contrastMargin].every(margin => margin === null || Number.isFinite(margin));
}

function launchModel(python: string, script: string, args: string[], dependencies?: string) {
  const {SystemRoot, WINDIR, PATH, USERPROFILE, TEMP, TMP} = process.env;
  const child = spawn(python, ['-X', 'utf8', script, ...args], {
    env: {SystemRoot, WINDIR, PATH, USERPROFILE, TEMP, TMP, PYTHONDONTWRITEBYTECODE: '1', HF_HUB_OFFLINE: '1',
      TRANSFORMERS_OFFLINE: '1', PYTHONPATH: dependencies},
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const pending = new Map<number, {resolve: (reply: ModelReply) => void; reject: (error: Error) => void}>();
  let serial = 0;
  let online = false;
  let canCompare = false;
  const unavailable = () => Error('本机语音模型暂时不可用。');
  const ready = new Promise<boolean>(resolve => {
    const timer = setTimeout(() => {resolve(false); child.kill();}, 30000);
    const fail = () => {
      clearTimeout(timer);
      online = false;
      canCompare = false;
      for (const item of pending.values()) item.reject(unavailable());
      resolve(false);
    };
    child.once('exit', fail);
    child.once('error', fail);
    child.stdin.on('error', fail);
    createInterface({input: child.stdout}).on('line', line => {
      let data: ModelReply;
      try { data = JSON.parse(line); } catch { return; }
      if (!data || typeof data !== 'object') return;
      if (data.ready) {
        clearTimeout(timer);
        online = true;
        canCompare = data.wordComparison === true;
        resolve(true);
        return;
      }
      const request = data.id === undefined ? undefined : pending.get(data.id);
      if (!request) return;
      if (data.error) request.reject(unavailable());
      else request.resolve(data);
    });
  });
  function requestModel(mode: 'phones' | 'words' | 'phrase' | 'child', term: string, audio: Buffer, signal: AbortSignal, alternatives?: readonly ReviewWord[]) {
    const token = ++serial;
    return new Promise<ModelReply>((resolve, reject) => {
      if (!online || pending.size >= 5 || signal.aborted) {reject(unavailable()); return;}
      const cleanup = () => {pending.delete(token); signal.removeEventListener('abort', abort); clearTimeout(timer);};
      const abort = () => {cleanup(); reject(unavailable());};
      const timer = setTimeout(abort, 8000);
      signal.addEventListener('abort', abort, {once: true});
      pending.set(token, {resolve: reply => {cleanup(); resolve(reply);}, reject: abort});
      child.stdin.write(JSON.stringify({id: token, mode, term, wav: audio.toString('base64'), alternatives}) + '\n');
    });
  }
  return {
    ready,
    available: () => online,
    canCompare: () => canCompare,
    close: () => child.kill(),
    request: requestModel,
  };
}

export function launchPhones(python: string, script: string, model: string, wordModel?: string) {
  const worker = launchModel(python, script, wordModel ? [model, wordModel] : [model]);
  return {
    ready: worker.ready,
    available: worker.available,
    canCompare: worker.canCompare,
    close: worker.close,
    async recognize(term: Term, audio: Buffer, signal: AbortSignal, mode: 'phones' | 'phrase' = 'phones'): Promise<Recognition> {
      const data = await worker.request(mode, term, audio, signal);
      if (typeof data.hasSpeech !== 'boolean' || !Array.isArray(data.phones) || data.phones.length !== 2
        || !data.phones.every(validPhones)) throw Error('本机语音模型暂时不可用。');
      const blackReview = data.blackReview;
      return {phones: data.phones, hasSpeech: data.hasSpeech, phraseMatched: data.phraseMatched === true,
        blackReview: blackReview && Number.isFinite(blackReview.margin) && validPhones(blackReview.phones) ? blackReview : undefined};
    },
    async compare(term: Term, audio: Buffer, signal: AbortSignal) {
      if (!worker.canCompare()) return;
      const {comparison} = await worker.request('words', term, audio, signal);
      if (!comparison || !validMargins(comparison)) return;
      const alternative = comparison.alternative;
      const quiz = comparison.quizAlternative;
      const openText = typeof comparison.openText === 'string' ? comparison.openText.trim() : '';
      return {...comparison, openText: openText.length <= 64 && /^[a-z][a-z' -]*$/i.test(openText) ? openText : undefined,
        alternative: alternative && typeof alternative.word === 'string' && validMargins(alternative)
          ? alternative : undefined,
        quizAlternative: quiz && typeof quiz.word === 'string' && (quiz.margin === null || Number.isFinite(quiz.margin))
          ? quiz : undefined};
    },
  };
}

export function launchChildPhones(python: string, script: string, runtime: string, terms: readonly string[]) {
  const worker = launchModel(python, script, [runtime, ...terms], join(runtime, 'deps'));
  return {
    ready: worker.ready,
    available: worker.available,
    close: worker.close,
    async review(term: string, audio: Buffer, signal: AbortSignal, alternatives: readonly ReviewWord[]) {
      const {childReview} = await worker.request('child', term, audio, signal, alternatives);
      if (!childReview || typeof childReview.supported !== 'boolean') return;
      const heard = typeof childReview.heard === 'string' && childReview.heard.length <= 64 ? childReview.heard : undefined;
      const differentWord = alternatives.find(candidate => candidate.word === childReview.differentWord)?.word;
      return {supported: childReview.supported, heard, differentWord};
    },
  };
}
