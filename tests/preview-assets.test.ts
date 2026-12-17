import {test, type TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {build, preview} from 'vite';
import {createApp} from '../server/index.ts';
import {copyQaClient, previewAssets} from '../scripts/preview-assets.ts';

function fixture(t: TestContext) {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, 'playroom-asset-test-'));
  t.after(() => {
    if (dirname(realpathSync(root)) === parent && realpathSync(root) === root) rmSync(root, {recursive:true});
  });
  function put(path:string, value:string) {
    mkdirSync(dirname(join(root, path)), {recursive:true});
    writeFileSync(join(root, path), value);
  }
  put('index.html','<!doctype html><title>preview</title>');
  put('public/assets/words/test.svg','<svg>approved</svg>');
  put('docs/ASSETS.json', JSON.stringify({assets:[{path:'public/assets/words/test.svg'}]}));
  const config = () => ({root, configFile:false as const, envFile:false as const, logLevel:'silent' as const, plugins:[previewAssets()]});
  return {root, put, config};
}

test('only local QA output skips public copies, while regular and portable builds keep images', async t => {
  const {root, config} = fixture(t);
  for (const [folder, mode, included] of [
    ['dist', 'production', true], ['artifacts-other/client', 'production', true],
    ['artifacts/portable', 'standalone', true], ['artifacts/iteration', 'production', false],
  ] as const) {
    const outDir=join(root,folder);
    await build({...config(), mode, build:{outDir}});
    assert.ok(existsSync(join(outDir,'index.html')));
    assert.equal(existsSync(join(outDir,'assets/words/test.svg')),included,folder);
  }
  const server=await preview({...config(),build:{outDir:'artifacts/iteration'},preview:{host:'127.0.0.1',port:0}});
  try {
    const addr=server.httpServer.address();
    assert.ok(addr && typeof addr==='object');
    const url='http://127.0.0.1:'+addr.port+'/assets/words/test.svg';
    const image=await fetch(url+'?test');
    assert.match(image.headers.get('content-type')??'',/image\/svg/);
    assert.equal(await image.text(),'<svg>approved</svg>');
    assert.equal((await fetch(url,{method:'HEAD'})).status,200);
  } finally { await server.close(); }
});

test('a QA client serves its own bundle with shared public images and isolated media', async t => {
  const {root,put}=fixture(t);
  put('dist/index.html','selected');
  put('dist/assets/sample.js','selected JS');
  put('dist/assets/words/test.svg','<svg>approved</svg>');
  put('data/images/formal.png','private');
  const sandbox=join(root,'artifacts/session');
  const clientDir=await copyQaClient(root,join(root,'dist'),sandbox);
  assert.equal(existsSync(join(clientDir,'assets/words/test.svg')),false);
  put('dist/index.html','other');
  put('dist/assets/sample.js','other JS');
  const app=createApp({rootDir:root, clientDir, dataDir:join(sandbox,'data'),chatEnabled:false});
  try {
    await new Promise<void>(ok=>app.server.listen(0,'127.0.0.1',ok));
    const addr=app.server.address();
    assert.ok(addr && typeof addr==='object');
    const get=(path:string)=>fetch('http://127.0.0.1:'+addr.port+path);
    assert.equal(await (await get('/')).text(),'selected');
    assert.equal(await (await get('/assets/sample.js')).text(),'selected JS');
    assert.equal(await (await get('/assets/words/test.svg')).text(),'<svg>approved</svg>');
    assert.equal((await get('/media/images/formal.png')).status,404);
    assert.equal(readFileSync(join(root,'dist/index.html'),'utf8'),'other');
  } finally { await app.close(); }
});
