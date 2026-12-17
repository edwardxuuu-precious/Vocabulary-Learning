import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync, realpathSync, statSync} from 'node:fs';
import {createServer, type IncomingMessage, type ServerResponse} from 'node:http';
import {dirname, extname, isAbsolute, join, resolve, sep} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {fileURLToPath} from 'node:url';
import {build} from 'vite';
import {validateChallengeWav} from '../../server/challenges.ts';
import {learningBackgrounds} from '../../shared/learning-backgrounds.ts';
import type {Word, WordPack} from '../../shared/contracts.ts';
import {launchChildPhones, launchPhones} from './phones.ts';
import {applyChildReview, blackPhrase, canReviewReading, evaluateReading, needsWordComparison, terms, wordsForChildReview,
  type Result, type ReviewWord, type Term, type TrialWord} from './rules.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const args = process.argv.slice(2);
const option = (name: string) => args.find(arg => arg.startsWith(`--${name}=`))?.slice(name.length + 3);
const port = Number(option('port') ?? 8898);
const sourcePath = option('source');
const runtimePath = option('runtime');
const python = option('python');
const wordModel = option('word-model');
const childRuntimePath = option('pasketti-runtime');
assert.ok(args.every(arg => /^--(?:port|source|runtime|python|word-model|pasketti-runtime)=.+/.test(arg)));
assert.ok(Number.isInteger(port) && port >= 1024 && port <= 65535);
assert.ok(sourcePath && isAbsolute(sourcePath) && runtimePath && isAbsolute(runtimePath) && python && isAbsolute(python),
  '请显式指定 --source、--runtime 和 --python 的本机绝对路径。');
assert.ok(!wordModel || isAbsolute(wordModel));
assert.ok(!childRuntimePath || isAbsolute(childRuntimePath));
const source = realpathSync(sourcePath);
const artifacts = realpathSync(join(root, 'artifacts'));
const runtime = realpathSync(runtimePath);
assert.ok(runtime.startsWith(artifacts + sep) && runtime !== source && !runtime.startsWith(source + sep));
const childRuntime = childRuntimePath && realpathSync(childRuntimePath);
assert.ok(!childRuntime || (childRuntime.startsWith(artifacts + sep) && childRuntime !== source && !childRuntime.startsWith(source + sep)));
const origin = `http://127.0.0.1:${port}`;
const frozenMeanings: Record<Term, string> = {am: '是', are: '是', ate: '吃了', black: '黑色的', be: '是'};

const db = new DatabaseSync(join(source, 'playroom.sqlite'), {readOnly: true});
const row = db.prepare("SELECT json_extract(body, '$.packs') AS packs, json_extract(body, '$.words') AS words FROM documents WHERE id=1").get() as {packs: string; words: string};
db.close();
const enabled = (JSON.parse(row.packs) as WordPack[]).filter(pack => pack.enabled && pack.confirmedAt && !pack.isSample && !pack.deletedAt);
const bank = JSON.parse(row.words) as Word[];
const pack = enabled.find(candidate => terms.every(term => bank.some(word => word.packId === candidate.id
  && word.term === term && word.meaning.trim() === frozenMeanings[term] && word.assetStatus === 'approved' && !word.deletedAt)));
assert.ok(pack, '五个词缺少已确认的正式词义或批准词图。');
const images = new Map<string, {content: Buffer; extension: string}>();
const words: TrialWord[] = terms.map(term => {
  const word = bank.find(candidate => candidate.packId === pack.id && candidate.term === term
    && candidate.meaning.trim() === frozenMeanings[term] && candidate.assetStatus === 'approved' && !candidate.deletedAt)!;
  assert.ok(/^\/media\/images\/[a-z0-9/-]+\.(?:png|jpe?g|webp)$/i.test(word.imageUrl));
  const original = realpathSync(resolve(source, word.imageUrl.slice('/media/'.length)));
  assert.ok(original.startsWith(join(source, 'images') + sep) && statSync(original).isFile());
  const imageUrl = `/trial/images/${term}`;
  images.set(imageUrl, {content: readFileSync(original), extension: extname(original).toLowerCase()});
  return {term, imageUrl};
});
const scope = createHash('sha256').update(JSON.stringify(words)).update(childRuntime ? ':pasketti-v1' : '').digest('hex').slice(0, 18);
images.set('/trial/background', {content: readFileSync(join(root, 'public', learningBackgrounds[0].image.slice(1))), extension: '.png'});
const output = join(runtime, `reading-web-${port}`);
await build({root: here, configFile: false, publicDir: false, logLevel: 'error',
  esbuild: {jsx: 'automatic'}, build: {outDir: output, emptyOutDir: false}});
const phones = launchPhones(python, join(here, 'phones.py'), runtime, wordModel);
const childPhones = childRuntime ? launchChildPhones(python, join(here, 'pasketti.py'), childRuntime, terms) : undefined;
const types: Record<string, string> = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'};

class BodyTooLarge extends Error {}

async function readBody(request: IncomingMessage, limit: number) {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > limit) {
      request.resume();
      throw new BodyTooLarge();
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function judgeAudio(term: Term, audio: Buffer, signal: AbortSignal, phrase: boolean): Promise<Result> {
  const unreadable: Result = {verdict: 'retry', issue: 'recording', detail: phrase
    ? '请等录音开始，再把短句读一遍。' : '请等录音开始，再把这个词读一遍。'};
  try {validateChallengeWav(audio);}
  catch {return unreadable;}
  try {
    const reading = await phones.recognize(term, audio, signal, phrase ? 'phrase' : 'phones');
    if (!reading.hasSpeech) return unreadable;
    let result = evaluateReading(term, reading.phones, reading.blackReview);
    if (phrase) return reading.phraseMatched && result.verdict === 'pass'
      ? {verdict: 'pass', detail: '听清了短句中的 black，关键音有支持。'}
      : {verdict: 'retry', detail: '这次还不能确认短句中的 black。'};
    let alternatives: ReviewWord[] = [];
    if (phones.canCompare() && needsWordComparison(term, reading.phones, result)) {
      const comparison = await phones.compare(term, audio, AbortSignal.any([signal, AbortSignal.timeout(2000)]))
        .catch(() => undefined);
      if (comparison) {
        result = evaluateReading(term, reading.phones, reading.blackReview, comparison);
        if (comparison.openText) result = {...result, wordCandidate: comparison.openText};
        alternatives = wordsForChildReview(term, comparison);
      }
    }
    if (childPhones?.available() && canReviewReading(result)) {
      const review = await childPhones.review(term, audio, AbortSignal.any([signal, AbortSignal.timeout(1200)]), alternatives)
        .catch(() => undefined);
      if (review) result = applyChildReview(result, review, alternatives);
    }
    return result;
  } catch {
    return {verdict: 'retry', issue: 'analysis', detail: '本机识别暂时没完成。可以再试一次，或稍后复测。'};
  }
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  response.end(JSON.stringify(value));
}

const server = createServer(async (request, response) => {
  response.setHeader('Cache-Control', 'no-store');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Permissions-Policy', 'microphone=(self)');
  response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  try {
    if (request.headers.host !== `127.0.0.1:${port}` || !request.url?.startsWith('/')) return json(response, 403, {});
    const url = new URL(request.url, origin);
    if (request.method === 'GET') {
      if (url.pathname === '/trial/setup') return json(response, 200, {scope, words, childReview: Boolean(childPhones),
        blackPhrase: phones.canCompare() ? blackPhrase : undefined});
      if (url.pathname === '/trial/health') return json(response, 200, {isolated: true, localReading: phones.available(),
        wordComparison: phones.canCompare(), childReview: childPhones?.available()});
      const image = images.get(url.pathname);
      if (image) {
        response.writeHead(200, {'Content-Type': types[image.extension]});
        return response.end(image.content);
      }
      const file = url.pathname === '/' ? join(output, 'index.html')
        : /^\/assets\/[a-zA-Z0-9_-]+\.(?:js|css)$/.test(url.pathname) ? join(output, url.pathname.slice(1)) : undefined;
      if (!file) return json(response, 404, {});
      let content: Buffer;
      try {content = readFileSync(file);} catch {return json(response, 404, {});}
      response.writeHead(200, {'Content-Type': types[extname(file).toLowerCase()]});
      return response.end(content);
    }
    if (request.method !== 'POST' || url.pathname !== '/trial/judge' || request.headers.origin !== origin) return json(response, 403, {});
    const term = terms.find(word => `read-${word}` === url.searchParams.get('id'));
    if (!term) return json(response, 404, {});
    const mode = url.searchParams.get('mode');
    const phrase = mode === 'phrase';
    if (mode && (!phrase || term !== 'black' || !phones.canCompare())) return json(response, 404, {});
    if (request.headers['content-type'] !== 'audio/wav') return json(response, 415, {});
    const startedAt = performance.now();
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    const audio = await readBody(request, 640044);
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]);
    const judged = await judgeAudio(term, audio, signal, phrase);
    if (!response.destroyed) return json(response, 200, {...judged, elapsedMs: Math.round(performance.now() - startedAt)});
  } catch (error) {
    if (!response.destroyed) return json(response, error instanceof BodyTooLarge ? 413 : 500, {});
  }
});

const [localReading, childReview] = await Promise.all([phones.ready, childPhones?.ready]);
const closeModels = () => {phones.close(); childPhones?.close();};
if (childPhones && (!childReview || !localReading)) {
  closeModels();
  throw Error('五词补判试用所需的本机模型未就绪。');
}
server.once('error', error => {closeModels(); console.error(error.message); process.exitCode = 1;});
server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({origin, scope, localReading, pid: process.pid})));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => {closeModels(); server.close();});
