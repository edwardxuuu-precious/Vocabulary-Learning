import {resolve} from 'node:path';
import type {Page} from 'playwright-core';
import {gameRegistry} from '../../shared/game-registry.ts';
import {visualTheme} from '../../shared/visual-theme.ts';
import type {Scene} from './observe.ts';

export async function visitBoards(page:Page,origin:string,inspect:(scene:Scene)=>Promise<void>){
  // Explicit placeholders for absent optional demo tiles, never family media.
  const art=Object.values(visualTheme.characters);
  const tiles=origin+'/media/images/game-demo/**';
  await page.route(tiles,route=>{
    const key=new URL(route.request().url()).pathname;
    const index=[...key].reduce((n,c)=>n+c.charCodeAt(0),0)%art.length;
    return route.fulfill({path:resolve('public','.'+art[index].image)});
  });
  for(const game of gameRegistry){
    await page.goto('about:blank');await page.goto(origin+'/#isolated-play-'+game.kind);
    await inspect({key:'board-'+game.kind,title:'玩法题面 · '+game.title,source:'src/learning-games.tsx · '+game.kind,
      ready:'.screen-play main',check:'隔离示例，部分素材使用角色占位。检查已听音题面的操作提示、棋盘、按钮及换行，不评估素材语义和通关结果。'});
    if(game.kind==='draw'){
      const grid=page.locator('.batch-pixels');
      await grid.getByRole('button').first().focus();
      await page.keyboard.press('ArrowRight');await page.keyboard.press('ArrowDown');
      if(!await grid.getByRole('button').nth(13).evaluate(e=>e===document.activeElement))
        throw Error('画板方向键移动失败');
    }
    if(game.kind==='story'){
      await page.locator('.ext-help').click();
      await inspect({key:'board-help',title:'玩法题面 · 展开故事玩法说明',source:'src/extended-games.tsx',
        ready:'.ext-help-text',check:'文字说明展开后，步骤序号不与线索重叠，收起入口清楚。'});
    }
  }
  await page.unroute(tiles);
}
