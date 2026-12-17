import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyChildReview, canReviewReading, evaluatePhones, evaluateReading, wordsForChildReview, type Result} from '../scripts/auto-oral-preview/rules.ts';

const sounds = (spoken: string, strength = .92) => spoken.split(' ').map(symbol => ({symbol, strength}));

test('child pronunciation review can confirm the target without rewriting resolved answers or errors', () => {
  const uncertain: Result = {verdict: 'retry', detail: '词尾待确认', recognizedWord: 'black'};
  const clear = {supported: true, heard: 'blæk'};
  const unclear = {supported: false, heard: 'bæk'};
  assert.deepEqual(applyChildReview(uncertain, clear), {verdict: 'pass', detail: '关键音听清了。', childReview: clear});
  assert.deepEqual(applyChildReview(uncertain, unclear), {...uncertain, childReview: unclear});
  assert.deepEqual(applyChildReview({...uncertain, wordCandidate: 'back'}, unclear),
    {...uncertain, wordCandidate: 'back', childReview: unclear});
  assert.deepEqual(applyChildReview({...uncertain, wordCandidate: 'black'}, clear),
    {verdict: 'pass', detail: '关键音听清了。', wordCandidate: 'black', childReview: clear});
  for (const result of [
    {verdict: 'practice', detail: '原判有效'},
    {verdict: 'pass', detail: '原判有效'},
    {verdict: 'retry', issue: 'recording', detail: '设备异常'},
    {verdict: 'retry', issue: 'analysis', detail: '判定超时'},
  ] satisfies Result[]) {
    assert.equal(canReviewReading(result), false);
    assert.equal(applyChildReview(result, clear), result);
  }
});

test('a different word is confirmed only after lexical and pronunciation evidence agree', () => {
  const alternative = {word: 'be', openMargin: .47, contrastMargin: 5};
  const comparison = {openText: 'be', openMargin: null, contrastMargin: null, alternative};
  const words = wordsForChildReview('am', comparison);
  assert.deepEqual(words, [{word: 'be'}]);
  assert.deepEqual(wordsForChildReview('am', {...comparison, openText: 'the'}), []);
  assert.deepEqual(wordsForChildReview('am', {...comparison, alternative: {...alternative, openMargin: .20}}), words);
  assert.deepEqual(wordsForChildReview('am', {...comparison, alternative: {...alternative, openMargin: null}}), []);
  assert.deepEqual(wordsForChildReview('am', {...comparison, alternative: {...alternative, contrastMargin: .50}}), []);
  assert.deepEqual(wordsForChildReview('am', {...comparison, alternative: undefined}), []);

  const result = {...evaluateReading('am', [sounds('p i'), sounds('B IY')]), wordCandidate: 'be'};
  assert.equal(result.verdict, 'retry');
  assert.equal(applyChildReview(result, {supported: false, heard: 'bi'}, words).verdict, 'retry');
  assert.equal(applyChildReview(result, {supported: false, differentWord: 'bee'}, words).verdict, 'retry');
  const confirmed = applyChildReview(result, {supported: false, heard: 'bi', differentWord: 'be'}, words);
  assert.equal(confirmed.verdict, 'practice');
  assert.equal(confirmed.recognizedWord, 'be');
  assert.equal(applyChildReview(result, {supported: true, differentWord: 'be'}, words).verdict, 'pass');
  const failed = {...result, issue: 'recording'} as const;
  assert.equal(applyChildReview(failed, {supported: false, differentWord: 'be'}, words), failed);
});

test('a five-word alternative needs exact acoustic confirmation when open recognition suggests something else', () => {
  const quizAlternative = {word: 'be', margin: 5} as const;
  const comparison = {openText: 'the', openMargin: null, contrastMargin: null, quizAlternative};
  const candidates = wordsForChildReview('am', comparison);
  assert.deepEqual(candidates, [{word: 'be', requireExactPhones: true}]);
  assert.deepEqual(wordsForChildReview('be', comparison), []);
  assert.deepEqual(wordsForChildReview('am', {...comparison, quizAlternative: {...quizAlternative, margin: .50}}), []);

  const reading: Result = {verdict: 'retry', detail: '读音待确认', wordCandidate: 'the'};
  const review = {supported: false, heard: 'bi', differentWord: 'be'};
  const corrected = applyChildReview(reading, review, candidates);
  assert.equal(corrected.verdict, 'practice');
  assert.equal(corrected.recognizedWord, 'be');
  assert.equal(corrected.wordCandidate, 'the');
  assert.equal(applyChildReview(reading, review).verdict, 'retry');
});

test('five-word preview judges clear target sounds and known contrasts', () => {
  assert.equal(evaluatePhones('am', sounds('æ m')).verdict, 'pass');
  assert.equal(evaluatePhones('are', sounds('ɑ ɹ')).verdict, 'pass');
  assert.equal(evaluatePhones('ate', sounds('eɪ t')).verdict, 'pass');
  assert.equal(evaluatePhones('ate', sounds('iː t')).verdict, 'practice');
  assert.equal(evaluatePhones('black', sounds('b l æ k')).verdict, 'pass');
  assert.equal(evaluatePhones('black', sounds('l æ k')).verdict, 'practice');
  assert.equal(evaluatePhones('be', sounds('b iː')).verdict, 'pass');
});

test('weak, incomplete or conflicting phone evidence calls for another attempt', () => {
  assert.equal(evaluatePhones('am', sounds('t a')).verdict, 'retry');
  assert.equal(evaluatePhones('black', sounds('æ')).verdict, 'retry');
  assert.equal(evaluatePhones('be', sounds('pʰ iː', .40)).verdict, 'retry');
  assert.equal(evaluatePhones('be', [{symbol: 'b', strength: .06}, {symbol: 'iː', strength: .96}]).verdict, 'retry');
  assert.equal(evaluateReading('be', [sounds('p iː', .31), sounds('B IY')]).verdict, 'pass');
  const disagreement = evaluateReading('be', [sounds('p iː'), sounds('B IY')]);
  assert.equal(disagreement.verdict, 'retry');
  assert.match(disagreement.detail, /p i 和 b i/);
});

test('the observed am vowel ambiguity does not produce a wrong verdict', () => {
  const primary = [{symbol: 'ɛ', strength: .68}, {symbol: 'm', strength: .82}];
  const english = [{symbol: 'EH', strength: .81}, {symbol: 'M', strength: .63}];
  const result = evaluateReading('am', [primary, english]);
  assert.equal(result.verdict, 'retry');
  assert.match(result.detail, /元音/);
  assert.equal(evaluateReading('am', [sounds('ɛ ə m'), english]).verdict, 'pass');
  assert.equal(evaluateReading('am', [sounds('æ m'), english]).verdict, 'pass');
});

test('a wrong verdict requires both models to support the same distinction', () => {
  assert.equal(evaluateReading('ate', [sounds('iː d'), sounds('IY T')]).verdict, 'practice');
  assert.equal(evaluateReading('ate', [sounds('iː d'), []]).verdict, 'retry');
  assert.equal(evaluateReading('be', [sounds('p i'), sounds('S IY')]).verdict, 'retry');
  assert.equal(evaluateReading('black', [sounds('l æ k'), sounds('L AE K')]).verdict, 'practice');
});

test('black discounts a brief transition when the models jointly support the key sounds', () => {
  const primary = sounds('b ʌ l l a k');
  const framePhones = (durationMs: number) =>
    sounds('B AH L AE K').map(phone => ({...phone, durationMs: phone.symbol === 'AH' ? durationMs : 80}));
  const brief = evaluateReading('black', [primary, framePhones(30)]);
  assert.equal(brief.verdict, 'pass');
  assert.equal(brief.heard, 'b l æ k');
  assert.equal(evaluateReading('black', [primary, framePhones(90)]).verdict, 'retry');
  assert.equal(evaluateReading('black', [primary, sounds('B AH L AE K')]).verdict, 'retry');
  assert.equal(evaluateReading('black', [sounds('l a k'), framePhones(30)]).verdict, 'retry');
  assert.equal(evaluateReading('black', [sounds('b l l æ k'), sounds('B L AE K')]).verdict, 'pass');
  const briefWithoutB = framePhones(30).slice(1);
  assert.equal(evaluateReading('black', [primary, briefWithoutB]).verdict, 'pass');
  assert.equal(evaluateReading('black', [sounds('l a k'), briefWithoutB]).verdict, 'retry');
});

test('black gives a specific correction for a jointly recognised /t/ ending', () => {
  const agree = evaluateReading('black', [sounds('b ʌ l a t'), sounds('AH L AE T')]);
  assert.equal(agree.verdict, 'practice');
  assert.match(agree.detail, /词尾听成了 \/t\//);
  const conflict = evaluateReading('black', [sounds('b ʌ l a t'), sounds('B L AE K')]);
  assert.equal(conflict.verdict, 'retry');
  assert.match(conflict.detail, /词尾/);
});

test('black reports the confirmed /k/ and the onset uncertainty separately', () => {
  const primary = [
    {symbol: 'b', strength: .75}, {symbol: 'ə', strength: .30}, {symbol: 'l', strength: .75},
    {symbol: 'a', strength: .35}, {symbol: 'k', strength: .90},
  ];
  const english = [
    {symbol: 'AH', strength: .57, durationMs: 70}, ...sounds('L AE K'),
  ];
  const result = evaluateReading('black', [primary, english]);
  assert.equal(result.verdict, 'retry');
  assert.match(result.detail, /词尾 \/k\/ 已听清/);
  assert.match(result.detail, /把 \/b\/ 和 \/l\/ 连起来/);
});

test('black uses extra acoustic evidence only when the target beats the competing sounds', () => {
  const recorded = [sounds('b ɔ n l a k'), sounds('AH N AH K')];
  const review = {
    phones: sounds('b oː l a k').map(phone => phone.symbol === 'oː' ? {...phone, strength: .33} : phone),
    margin: 4.4,
  };
  assert.equal(evaluateReading('black', recorded).verdict, 'retry');
  assert.equal(evaluateReading('black', recorded, review).verdict, 'pass');
  assert.equal(evaluateReading('black', recorded, {...review, margin: -.33}).verdict, 'retry');
  assert.equal(evaluateReading('black', recorded, {...review, phones: sounds('b oː l a k')}).verdict, 'retry');
  assert.equal(evaluateReading('black', [sounds('b a k'), sounds('B AE K')], review).verdict, 'retry');
  assert.equal(evaluateReading('black', [sounds('b ʌ l a t'), sounds('AH L AE T')], review).verdict, 'practice');
});

test('am remains unconfirmed when the other model clearly hears and', () => {
  assert.equal(evaluateReading('am', [sounds('a m'), sounds('EH N D')]).verdict, 'retry');
  assert.equal(evaluateReading('am', [sounds('a m'), sounds('AE EH M')]).verdict, 'pass');
});

test('whole-word review can confirm raised am vowels when both word comparisons favor am', () => {
  const readings = [sounds('ɛ m'), sounds('EH M')];
  const words = {openMargin: .57, contrastMargin: 1.09};
  assert.equal(evaluateReading('am', readings).verdict, 'retry');
  assert.equal(evaluateReading('am', readings, undefined, words).verdict, 'pass');
  assert.equal(evaluateReading('am', readings, undefined, {...words, openMargin: null}).verdict, 'retry');
  assert.equal(evaluateReading('am', readings, undefined, {...words, contrastMargin: .05}).verdict, 'retry');
  assert.equal(evaluateReading('am', [sounds('ɛ m'), sounds('AE N')], undefined, words).verdict, 'retry');
});

test('whole-word review retains a reading tip when black has a supported transition', () => {
  const readings = [sounds('b ə l a k'), sounds('AH L AE K').map(phone => ({...phone, durationMs: 120}))];
  const words = {openMargin: 5, contrastMargin: 1.66};
  const result = evaluateReading('black', readings, undefined, words);
  assert.equal(result.verdict, 'pass');
  assert.match(result.hint ?? '', /连起来/);
  assert.equal(evaluateReading('black', [sounds('b ʌ l a t'), sounds('AH L AE T')], undefined, words).verdict, 'practice');
  assert.equal(evaluateReading('black', [sounds('b a k'), sounds('AH L AE K')], undefined, words).verdict, 'retry');
});

test('both key sounds and word comparison apply to the other words', () => {
  const readings = [sounds('b i', .32), sounds('B IY', .32)];
  const words = {openMargin: 1, contrastMargin: 1};
  assert.equal(evaluateReading('be', readings).verdict, 'retry');
  assert.equal(evaluateReading('be', readings, undefined, words).verdict, 'pass');
  assert.equal(evaluateReading('be', [sounds('p i'), sounds('P IY')], undefined, words).verdict, 'practice');
});

test('whole-word review can withhold an isolated phone match when both comparisons favor a competing word', () => {
  const readings = [sounds('a d'), sounds('EH T')];
  const review = {openMargin: null, contrastMargin: null,
    alternative: {word: 'at', openMargin: 1.64, contrastMargin: 5}};
  assert.equal(evaluateReading('ate', readings).verdict, 'pass');
  assert.equal(evaluateReading('ate', readings, undefined, review).verdict, 'retry');
  assert.equal(evaluateReading('ate', readings, undefined, {...review, alternative: {...review.alternative, openMargin: .1}}).verdict, 'pass');
  assert.equal(evaluateReading('ate', [sounds('eɪ t'), []], undefined, {
    ...review, alternative: {...review.alternative, word: 'it'},
  }).verdict, 'pass');
});

test('an identified black with conflicting final sound remains unconfirmed', () => {
  const readings = [sounds('b ʌ l a k'), sounds('B AH L AE K T')];
  const result = evaluateReading('black', readings, undefined, {openMargin: .82, contrastMargin: 5});
  assert.equal(result.verdict, 'retry');
  assert.equal(result.recognizedWord, 'black');
  assert.match(result.detail, /词尾/);
  assert.equal(evaluateReading('black', readings).recognizedWord, undefined);
});
