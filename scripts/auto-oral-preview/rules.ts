export const terms = ['am', 'are', 'ate', 'black', 'be'] as const;
export const blackPhrase = 'Read black again.';
export type Term = (typeof terms)[number];
export interface TrialWord { term: Term; imageUrl: string }
export type Verdict = 'pass' | 'practice' | 'retry' | 'pending' | 'skipped';
export interface Result {
  verdict: Verdict;
  detail: string;
  hint?: string;
  recognizedWord?: string;
  issue?: 'recording' | 'analysis';
  heard?: string;
  wordCandidate?: string;
  elapsedMs?: number;
  childReview?: ChildReview;
}
export interface ChildReview { supported: boolean; heard?: string; differentWord?: string }

export function canReviewReading(result: Result) {
  return !result.issue && (result.verdict === 'retry' || result.verdict === 'pending');
}

export function applyChildReview(result: Result, childReview: ChildReview, alternatives: readonly ReviewWord[] = []): Result {
  if (!canReviewReading(result)) return result;
  if (childReview.supported) {
    return {verdict: 'pass', detail: '关键音听清了。', childReview,
      ...(result.wordCandidate ? {wordCandidate: result.wordCandidate} : {})};
  }
  const confirmed = alternatives.find(candidate => candidate.word === childReview.differentWord);
  if (confirmed) {
    return {...result, verdict: 'practice', recognizedWord: confirmed.word, childReview, hint: undefined,
      detail: confirmed.requireExactPhones ? '五词对照和发音复核都指向另一个词。' : '整词识别和发音复核都指向另一个词。'};
  }
  return {...result, childReview};
}

export interface Phone { symbol: string; strength: number; durationMs?: number }
export interface BlackReview { phones: Phone[]; margin: number }
interface ComparisonMargins { openMargin: number | null; contrastMargin: number | null }
export interface WordComparison extends ComparisonMargins {
  openText?: string;
  alternative?: ComparisonMargins & {word: string};
  quizAlternative?: {word: Term; margin: number | null};
}
export interface ReviewWord {word: string; requireExactPhones?: boolean; transcribedRival?: boolean}

export const verdictName: Record<Verdict, string> = {
  pass: '读对了',
  practice: '读错了',
  retry: '读音还需确认',
  pending: '待复测',
  skipped: '已跳过',
};

const acceptedPhones: Record<Term, string[]> = {
  am: ['æ m', 'a m', 'ɛ ə m', 'ɛə m', 'e ə m', 'eə m'],
  are: ['ɑ ɹ', 'ɑɹ', 'a ɹ', 'ɚ', 'ɑ ə ɹ', 'ɑ', 'a'],
  ate: ['e ɪ t', 'eɪ t', 'e t', 'ɛ t'],
  black: ['b l æ k', 'b l a k'],
  be: ['b i'],
};
const contrasts: Record<Term, Record<string, string[]>> = {
  am: {ham: ['h æ m', 'h a m'], an: ['æ n', 'ɛ n'], and: ['æ n d', 'ɛ n d']},
  are: {art: ['ɑ ɹ t', 'ɑɹ t', 'ɑ t'], am: ['æ m']},
  ate: {eat: ['i t', 'ɪ t', 'i d']},
  black: {lack: ['l æ k', 'l a k'], back: ['b æ k'], block: ['b l ʌ k']},
  be: {pea: ['p i'], see: ['s i'], bay: ['b ɛ']},
};
const additionalWordContrasts: Partial<Record<Term, Record<string, string[]>>> = {
  am: {em: ['ɛ m', 'e m'], um: ['ʌ m', 'ə m']},
  ate: {at: ['a t', 'æ t', 'a d', 'æ d'], it: ['ɪ t', 'ɪ d']},
  black: {back: ['b æ k', 'b a k'], block: ['b l ɑ k', 'b l ɒ k', 'b l ʌ k']},
};
const heardContrast = (term: Term, heard: string) => Object.entries(contrasts[term]).find(([, phones]) => phones.includes(heard))?.[0];

function canonicalPhone(symbol: string) {
  return symbol.replace(/^(p|t|k)h$/u, '$1').replace(/[ːˈˌʰ\u031a]/gu, '').replace(/r|ɻ|ɹ̩/gu, 'ɹ')
    .replace('e̞', 'e').replace('ɪ̯', 'ɪ').replace('ɝ', 'ɚ');
}

function normalizePhones(term: Term, phones: Phone[]) {
  const sounds = phones.filter(phone => phone.symbol !== '<blk>').map(phone => ({...phone, symbol: canonicalPhone(phone.symbol)}));
  if (sounds[0]?.symbol === 'ʔ') sounds.shift();
  if (term !== 'black') return sounds;
  const collapsed: Phone[] = [];
  for (const phone of sounds) {
    const previous = collapsed.at(-1);
    if (phone.symbol === 'l' && previous?.symbol === 'l') previous.strength = Math.max(previous.strength, phone.strength);
    else collapsed.push(phone);
  }
  return collapsed;
}

const sequence = (phones: Phone[]) => phones.map(phone => phone.symbol).join(' ');
const reliable = (phones: Phone[], cutoff: number) => phones.length > 0 && phones.every(phone => phone.strength >= cutoff);
const wordContrastMargin = .75;

function supportedByWords(comparison?: ComparisonMargins) {
  return (comparison?.openMargin ?? 0) >= .35 && (comparison?.contrastMargin ?? 0) >= wordContrastMargin;
}

export function wordsForChildReview(term: Term, comparison: WordComparison): ReviewWord[] {
  const words: ReviewWord[] = [];
  const quiz = comparison.quizAlternative;
  if (quiz && quiz.word !== term && terms.includes(quiz.word) && (quiz.margin ?? 0) >= wordContrastMargin) {
    words.push({word: quiz.word, requireExactPhones: true});
  }
  const candidate = comparison.alternative;
  if (candidate && candidate.word !== term && candidate.word === comparison.openText && /^[a-z]{1,32}$/.test(candidate.word)
    && (candidate.openMargin ?? -1) >= 0 && (candidate.contrastMargin ?? 0) >= wordContrastMargin) {
    words.push({word: candidate.word});
  }
  return words;
}

function evaluateSequence(term: Term, sounds: Phone[]): Result {
  const heard = sequence(sounds);
  const nonRhoticAre = term === 'are' && (heard === 'ɑ' || heard === 'a');
  if (acceptedPhones[term].includes(heard) && reliable(sounds, nonRhoticAre ? .30 : .38)) {
    return {verdict: 'pass', heard, detail: '识别到目标词的关键音和顺序。'};
  }
  if (heardContrast(term, heard) && reliable(sounds, .54)) {
    return {verdict: 'practice', heard, detail: '识别到与目标词不同的读音。'};
  }
  return {verdict: 'retry', heard, detail: '关键读音还不能确认。'};
}

export function evaluatePhones(term: Term, phones: Phone[]): Result {
  return evaluateSequence(term, normalizePhones(term, phones));
}

const englishPhones: Record<string, string> = {
  AA:'ɑ', AE:'æ', AH:'ʌ', AO:'ɔ', AW:'aʊ', AY:'aɪ', B:'b', CH:'tʃ', D:'d', DH:'ð', EH:'ɛ', ER:'ɚ', EY:'eɪ',
  F:'f', G:'ɡ', HH:'h', IH:'ɪ', IY:'i', JH:'dʒ', K:'k', L:'l', M:'m', N:'n', NG:'ŋ', OW:'oʊ', OY:'ɔɪ',
  P:'p', R:'ɹ', S:'s', SH:'ʃ', T:'t', TH:'θ', UH:'ʊ', UW:'u', V:'v', W:'w', Y:'j', Z:'z', ZH:'ʒ',
};

function normalizeReading(term: Term, [primary, english]: Phone[][]) {
  return [normalizePhones(term, primary),
    normalizePhones(term, english.map(phone => ({...phone, symbol: englishPhones[phone.symbol] ?? phone.symbol})))];
}

export function needsWordComparison(term: Term, predictions: Phone[][], result: Result) {
  return result.verdict === 'retry' || (result.verdict === 'pass' && normalizeReading(term, predictions)
    .some(phones => evaluateSequence(term, phones).verdict !== 'pass'));
}

function blackParts(phones: Phone[]) {
  if (phones.length < 3 || phones.length > 5) return;
  const [l, vowel, ending] = phones.slice(-3);
  if (l.symbol !== 'l' || !['æ', 'a'].includes(vowel.symbol) || !['k', 't'].includes(ending.symbol)) return;
  const onset = phones.slice(0, -3);
  const b = onset[0]?.symbol === 'b' ? onset.shift() : undefined;
  const [transition] = onset;
  if (onset.length > 1 || (transition && !['ʌ', 'ə', 'ɐ'].includes(transition.symbol))) return;
  return {b, l, vowel, ending, transition};
}

function evaluateBlack(primary: Phone[], english: Phone[], comparison?: WordComparison): Result | undefined {
  const first = blackParts(primary);
  const second = blackParts(english);
  if (!first || !second) return;
  if ((!first.b && !first.transition) || (!second.b && !second.transition)) return;
  const bStrength = Math.max(first.b?.strength ?? 0, second.b?.strength ?? 0);
  const vowelStrength = Math.max(first.vowel.strength, second.vowel.strength);
  if (bStrength < .54 || vowelStrength < .54 || !reliable([first.l, first.ending, second.l, second.ending], .54)) return;

  const heard = sequence(primary);
  if (first.ending.symbol !== second.ending.symbol) {
    return {verdict: 'retry', detail: '两个模型在词尾的 /t/ 和 /k/ 之间有分歧。请再读一次。'};
  }
  if (first.ending.symbol === 't') {
    return {verdict: 'practice', heard, detail: '两个模型都把词尾听成了 /t/。试着用 /k/ 收尾。',
      hint: '试着用 /k/ 收尾。'};
  }
  if (!first.transition && !second.transition) return;
  // The frame classifier estimates the cue duration. The length of a CTC spike does not.
  const transitionMs = second.transition?.durationMs;
  if (transitionMs !== undefined && transitionMs > 0 && transitionMs <= 40) {
    return {verdict: 'pass', heard: `b ${sequence([second.l, second.vowel, second.ending])}`,
      detail: '识别到了关键音。开头的过渡音很短。'};
  }
  if (supportedByWords(comparison)) {
    return {verdict: 'pass', heard, detail: '整词对照确认了 black，也听到了 /bl/、元音和 /k/。',
      hint: '开头把 /b/ 和 /l/ 连起来会更清楚。'};
  }
  return {verdict: 'retry', heard, detail: '词尾 /k/ 已听清，开头的过渡音还需确认。试着把 /b/ 和 /l/ 连起来读。',
    hint: '试着把 /b/ 和 /l/ 连起来读。'};
}

function confirmedBlack(primary: Phone[], review: BlackReview | undefined) {
  if (!review || review.margin < 3.5) return false;
  const first = primary[0];
  const tail = primary.slice(-3);
  if (first?.symbol !== 'b' || first.strength < .54 || tail.length !== 3 || !reliable(tail, .50)) return false;
  if (!acceptedPhones.black.includes(sequence([first, ...tail]))) return false;

  const secondary = normalizePhones('black', review.phones);
  if (secondary.length === 5 && ['ɑ', 'ɔ', 'a', 'æ', 'o', 'ʌ', 'ə', 'ɐ'].includes(secondary[1].symbol)
    && secondary[1].strength < .40) secondary.splice(1, 1);
  return acceptedPhones.black.includes(sequence(secondary)) && reliable(secondary, .60);
}

export function evaluateReading(term: Term, predictions: Phone[][], blackReview?: BlackReview, comparison?: WordComparison): Result {
  const [primarySounds, englishSounds] = normalizeReading(term, predictions);
  const first = evaluateSequence(term, primarySounds);
  const second = evaluateSequence(term, englishSounds);
  const black = term === 'black' ? evaluateBlack(primarySounds, englishSounds, comparison) : undefined;
  const blackConfirmed = term === 'black' && first.verdict === 'retry' && second.verdict === 'retry'
    && (!black || black.verdict === 'retry') && confirmedBlack(primarySounds, blackReview);
  const alternative = comparison?.alternative;
  if (alternative && supportedByWords(alternative) && (first.verdict === 'pass' || second.verdict === 'pass' || black?.verdict === 'pass' || blackConfirmed)) {
    const alternatePhones = additionalWordContrasts[term]?.[alternative.word] ?? contrasts[term][alternative.word];
    if (alternatePhones && [primarySounds, englishSounds].some(sounds => alternatePhones.includes(sequence(sounds)) && reliable(sounds, .38))) {
      return {verdict: 'retry', detail: `关键音和整词结果有分歧，整词识别更接近 ${alternative.word}。`};
    }
  }
  if (black && black.verdict !== 'retry') return black;
  if (blackConfirmed) {
    return {verdict: 'pass', heard: `b ${sequence(primarySounds.slice(-3))}`, detail: '复核确认了 /bl/、元音和词尾 /k/。'};
  }
  if (black) return black;
  if ((first.verdict === 'pass' && second.verdict === 'practice') || (first.verdict === 'practice' && second.verdict === 'pass')) {
    return {verdict: 'retry', detail: `两种本机读音分析有分歧。分别听到 ${first.heard} 和 ${second.heard}。`};
  }
  if (first.verdict === 'pass') return first;
  if (second.verdict === 'pass') return second;
  if (first.verdict === 'practice' && second.verdict === 'practice') {
    const recognizedWord = heardContrast(term, first.heard ?? '');
    if (recognizedWord && recognizedWord === heardContrast(term, second.heard ?? '')) {
      return {...first, recognizedWord, detail: '两种模型都识别到了同一个读音差异。'};
    }
  }
  const compatible = term === 'am' ? [...acceptedPhones.am, 'ɛ m', 'e m'] : acceptedPhones[term];
  if (supportedByWords(comparison) && [primarySounds, englishSounds].every(
    sounds => compatible.includes(sequence(sounds)) && reliable(sounds, .30))) {
    return {verdict: 'pass', heard: first.heard || second.heard, detail: '整词识别与相近词对照都支持目标词，关键音也已确认。'};
  }
  if (term === 'am' && [first.heard, second.heard].some(heard => heard === 'ɛ m' || heard === 'e m')) {
    return {verdict: 'retry', heard: first.heard || second.heard, detail: '听到了词尾 m，前面的元音和 em 很接近。'};
  }
  if (term === 'black' && supportedByWords(comparison) && first.verdict === 'retry' && second.verdict === 'retry') {
    const heard = blackParts(primarySounds);
    if (heard?.b && heard.ending.symbol === 'k' && reliable([heard.b, heard.l, heard.vowel, heard.ending], .38)) {
      return {verdict: 'retry', recognizedWord: 'black', heard: first.heard,
        detail: englishSounds.at(-1)?.symbol === 't' ? '词尾的两路判断还有分歧。' : '有些音还不能确认。'};
    }
  }
  if (first.verdict === 'practice' || second.verdict === 'practice') {
    return {verdict: 'retry', detail: '听到可能的读音差异，另一种分析还无法确认。'};
  }
  return first.heard ? first : second;
}
