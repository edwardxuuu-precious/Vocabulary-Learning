import type {CSSProperties} from 'react';
import {visualTheme} from '../shared/visual-theme';
import {ParentSymbol} from './parent-space-ui';
import {ActionButton, BrandBar, CollectionLink} from './ui-layout';

type HomeProps = {
  busy:boolean; begin:()=>void; resume?:()=>void; openTest:()=>void; testLabel:string;
  openParent:()=>void; openGrowth:()=>void; openCompanions:()=>void;
  unlockedCount?:number; earnedCount?:number;
};

export function EntryHome({busy,begin,resume,openTest,testLabel,openParent,openGrowth,openCompanions,unlockedCount,earnedCount}:HomeProps){
  return <main className="playroom-home page-enter" style={{
    '--courtyard':`url("${visualTheme.homeDesktop}")`,
    '--courtyard-portrait':`url("${visualTheme.homePortrait}")`,
  } as CSSProperties}>
    <div className="playroom-scenery">
      <BrandBar><ActionButton tone="secondary" disabled={busy} onClick={openParent}><ParentSymbol kind="shield"/>家长空间</ActionButton></BrandBar>
      <section className="playroom-hero">
        <h1>今天<br/><span>学什么？</span></h1>
        <div className="playroom-actions">
          <ActionButton forward disabled={busy} onClick={begin}>开始新一组</ActionButton>
          {resume&&<ActionButton tone="secondary" disabled={busy} onClick={resume}>继续本组</ActionButton>}
        </div>
      </section>
    </div>
    <nav className="playroom-links" aria-label="测试与成长">
      <CollectionLink kind="test" title="本轮测试" detail={testLabel} busy={busy} onClick={openTest}/>
      <CollectionLink kind="library" title="伙伴图鉴" detail={unlockedCount!==undefined?`已解锁 ${unlockedCount} 位伙伴`:'查看已解锁的伙伴'} busy={busy} onClick={openCompanions}/>
      <CollectionLink kind="growth" title="我的成长" detail={earnedCount?`已获得 ${earnedCount} 枚奖章`:'学习记录与奖章'} busy={busy} onClick={openGrowth}/>
    </nav>
  </main>;
}
