import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as el } from 'react';
import { renderToStaticMarkup as html } from 'react-dom/server';
import { visualTheme } from '../shared/visual-theme';
import { EntryHome } from '../src/entry-home';
import { ParentWorkspace } from '../src/parent-space-ui';
import { ActionButton, BookCover, ProgressTrack, SectionTabs } from '../src/ui-layout';

const noop = () => {};
const homeProps = {
  busy:false, begin:noop, openTest:noop, testLabel:'查看本组学习与测试',
  openParent:noop, openGrowth:noop, openCompanions:noop
};

test('大厅和家长空间沿用批准的品牌，横竖屏使用同一主题的两张插画',()=>{
  const home=html(el(EntryHome,homeProps));
  const parent=html(el(ParentWorkspace,{onExit:noop,children:'词表备课'}));
  for(const markup of [home,parent]){
    assert.match(markup,/class="ui-brand"/);
    assert.ok(markup.includes(visualTheme.brandIcon));
  }
  for(const path of [visualTheme.homeDesktop,visualTheme.homePortrait]) assert.ok(home.includes(path));
  assert.equal(home.match(/class="ui-primary"/g)?.length,1);
  assert.doesNotMatch(home,/继续本组/);
  const active=html(el(EntryHome,{...homeProps,resume:noop}));
  assert.match(active,/class="ui-secondary">继续本组/);
  assert.match(active,/查看本组学习与测试/);
});

test('操作按钮默认不提交表单，保留提交、进行中、禁用与无障碍状态',()=>{
  const main=html(el(ActionButton,{children:'继续',forward:true,disabled:true,'aria-busy':true}));
  assert.match(main,/type="button"/);
  assert.match(main,/disabled=""/);
  assert.match(main,/aria-busy="true"/);
  assert.match(main,/<svg aria-hidden="true"/);
  const submit=html(el(ActionButton,{type:'submit',tone:'secondary',children:'确认'}));
  assert.match(submit,/type="submit"/);
  assert.match(submit,/ui-secondary/);
  const tabs=html(el(SectionTabs,{label:'奖章范围',variant:'filter',children:el('button',{'aria-pressed':true},'目标')}));
  assert.match(tabs,/role="group" aria-label="奖章范围"/);
  assert.match(tabs,/aria-pressed="true"/);
});

test('进度条只显示有分母的任务，读屏范围与进度长度一致',()=>{
  const render=(completed:number,total:number)=>html(el(ProgressTrack,{name:'本组学习',completed,total}));
  assert.equal(render(0,0),'');
  for(const [completed,value,width] of [[-1,0,0],[1,1,25],[5,4,100]]){
    const markup=render(completed,4);
    assert.match(markup,/role="progressbar" aria-label="本组学习"/);
    assert.ok(markup.includes(`aria-valuenow="${value}"`));
    assert.ok(markup.includes(`width:${width}%`));
  }
});

test('词表无可用新词时保留封面、数量与原因，入口不可点击',()=>{
  const markup=html(el(BookCover,{character:'optimus',title:'第二册',wordCount:0,unavailable:'没有可用的新词',onChoose:noop}));
  assert.ok(markup.includes(visualTheme.characters.optimus.image));
  assert.match(markup,/disabled=""/);
  assert.match(markup,/共 0 个词/);
  assert.match(markup,/没有可用的新词/);
  assert.doesNotMatch(markup,/选这份词表/);
});


test('插画入口读取真实计数，空档案不编造奖章，封面只用起始伙伴',()=>{
  const base=html(el(EntryHome,homeProps));
  const ready=html(el(EntryHome,{...homeProps,unlockedCount:3,earnedCount:7}));
  assert.match(ready,/已解锁 3 位伙伴/);
  assert.match(ready,/已获得 7 枚奖章/);
  assert.doesNotMatch(base,/已获得 \d+ 枚奖章/);
  assert.ok(!base.includes(visualTheme.characters.bumblebee.image));
  for(const id of ['optimus','megatron'] as const)assert.ok(base.includes(visualTheme.characters[id].image));
  for(const kind of ['library','test','growth']){
    assert.ok(ready.includes(`data-art="${kind}" aria-hidden="true"`));
  }
});
