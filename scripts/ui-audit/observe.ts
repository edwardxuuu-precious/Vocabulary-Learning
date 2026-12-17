/** Runs in the isolated page. Return only UI measurements and selectors. */
export type Finding={level:'error'|'review'; kind:string; at:string; actual:string; fix:string};
export type Observation={opened?:string[];issues:Finding[];controls:number;images:number;texts:number;contentWidth:number;contrast:number};
export type Scene={key:string;title:string;source:string;ready:string;check:string;main?:string};

export function observe(scene:Scene):Observation {
  const issues:Finding[]=[];
  const {flag,visible,locate,light,solid}={
  flag(level:Finding['level'],kind:string,at:string,actual:string,fix:string){
    if(!issues.some(f=>f.kind===kind&&f.at===at&&f.actual===actual))issues.push({level,kind,at,actual,fix});
  },
  visible(el:Element){
    const box=el.getBoundingClientRect();
    if(!box.width||!box.height||getComputedStyle(el).visibility!=='visible'||el.closest('[hidden],[inert]'))return false;
    for(let p=el.parentElement;p&&p!==scope;p=p.parentElement){
      if(p instanceof HTMLDetailsElement&&!p.open&&!p.querySelector(':scope > summary')?.contains(el))return false;
    }
    return true;
  },
  locate(el:Element){
    const cls=el.closest('[class]:not(.app)');
    const name=el.id?'#'+el.id:(cls?'.'+[...cls.classList].slice(0,2).join('.'):'')+(cls===el?'':' '+el.localName);
    return el.hasAttribute('data-stage')?name+'['+el.getAttribute('data-stage')+']':name;
  },
  light(rgb:number[]){
    return rgb.reduce((sum,v,i)=>sum+[.2126,.7152,.0722][i]*(v<=10?v/3294.6:((v/255+.055)/1.055)**2.4),0);
  },
  solid(value:string){
    return value.match(/^rgb\((\d+), (\d+), (\d+)\)$/)?.slice(1).map(Number);
  }
  };
  const root=document.documentElement;
  const width=Math.min(root.clientWidth,Math.round(root.getBoundingClientRect().width));
  const dialog=document.querySelector('dialog[open] [aria-modal="true"]')??document.querySelector('dialog[open],[aria-modal="true"]');
  const scope=dialog??document.body;
  if(root.scrollWidth>width+1)flag('error','横向溢出','页面',root.scrollWidth+'px 超出可用宽度 '+width+'px','去掉固定最小宽度，列宽改用 minmax(0, 1fr)，长词在容器内换行。');
  if(dialog){
    const box=dialog.getBoundingClientRect();
    if(box.top< -1||box.bottom>innerHeight+1||box.left< -1||box.right>width+1)
      flag('error','弹窗越界',locate(dialog),'弹窗超出窗口','使用 DialogSurface，让长内容在弹窗内部滚动。');
    if(!dialog.contains(document.activeElement))flag('error','弹窗焦点',locate(dialog),'焦点留在弹窗外','打开时聚焦弹窗内的标题或第一个可用控件。');
  }
  if(dialog?.matches('.ui-detail-dialog:not(.progress-album),.flow-pause-dialog,.parent-pin-modal,.hub-adjust-dialog,.review-help-dialog')){
    const banner=dialog.querySelector('.ui-panel-heading');
    const title=banner?.querySelector('h2');
    if(!banner||!title||!visible(title)||title.id!==dialog.getAttribute('aria-labelledby')||getComputedStyle(banner).backgroundImage==='none'){
      flag('error','弹窗标题',locate(dialog),'缺少共用标题或无障碍名称不匹配','使用 PanelHeading 并关联弹窗名称。');
    }else{
      // Transparent ancestors cannot reliably describe the ink over a gradient.
      const ink=solid(getComputedStyle(title).color);
      if(!ink||light(ink)<.72)
        flag('error','深色标题栏',locate(title),'标题被所在页的深色字样式覆盖','使用浅色标题，避免外层面板选择器影响弹窗。');
    }
  }
  if(scope.querySelector('.assessment-page .assessment-nav')&&scope.querySelector('.assessment-page .quest-lobby .ui-activity-nav'))
    flag('error','重复返回','家长测试','入口有两处返回操作','入口只保留家长导航，答题时再显示题目进度。');
  for(const frame of scope.querySelectorAll('.ui-picture-frame')){
    const image=frame.querySelector('img');
    if(!image||!visible(image)||getComputedStyle(image).objectFit!=='contain'||getComputedStyle(frame).overflow!=='visible')
      flag('error','题图外框',locate(frame),'题图消失、裁切或边饰被遮盖','用 PictureFrame 并把边饰留在原图外侧。');
  }
  // Retain the actual hierarchy after a theme update, including live board and retry states.
  if(dialog?.matches('.parent-pin-modal,.badge-detail') && dialog.getBoundingClientRect().width>481)
    flag('error','短弹窗过宽',locate(dialog),Math.round(dialog.getBoundingClientRect().width)+'px','PIN 和奖章详情使用短弹窗宽度，保留内部滚动。');
  if(dialog?.matches('.badge-detail')){
    const visibleStatus=(dialog as HTMLElement).innerText.match(/已获得|已经获得/g)??[];
    if(visibleStatus.length>1||dialog.matches('.is-earned')&&dialog.querySelector('.badge-progress')||
      (dialog as HTMLElement).innerText.includes('还没有设置'))
      flag('error','奖章重复信息',locate(dialog),'重复获得状态、满进度或空奖励','只保留一条成果，奖励有内容才显示。');
  }
  const portal=scope.querySelector('.game-portal');
  if(portal&&visible(portal)){
    const picture=portal.querySelector<HTMLImageElement>('.portal-art img');
    if(!picture||!picture.naturalWidth||!visible(picture)||picture.clientWidth<96||picture.clientHeight<80||
        getComputedStyle(picture).objectFit!=='contain'||portal.querySelector('.game-portal-ring'))
      flag('error','传送门词图',locate(portal),'词图未完整展示','使用单幅原图，去除不匹配的圆形遮罩。');
    if(portal.querySelector('.oral-skip')&&portal.querySelector('.game-skip'))
      flag('error','跳过入口重复',locate(portal),'同一题出现两个跳过','提供一个跳过整题操作，需要时可直接听答案。');
  }
  for(const mic of scope.querySelectorAll('.game-voice[data-turn=recording],.quest-recorder.is-recording')){
    if(visible(mic)&&(!mic.querySelector('[role=meter]')||mic.querySelector('.turn-listen')))
      flag('error','录音操作冲突',locate(mic),'没有输入反馈或录音时还显示听答案','录音时显示真实音量和结束按钮。');
  }
  const actionByScene:Record<string,string>={
    'lesson-spell-filled':'.task-primary-slot button','lesson-judge':'.task-yes-no button',
    'lesson-memory':'.task-speech .task-mic-action','lesson-sound':'.task-sound-options button,.task-primary-slot button'
  };
  const actionSelector=actionByScene[scene.key];
  if(actionSelector){
    const actions=[...scope.querySelectorAll(actionSelector)].filter(visible);
    if(!actions.length)flag('error','作答按钮缺失',actionSelector,'题面没有操作','检查当前题型应有的操作按钮。');
    for(const action of actions)if(action.getBoundingClientRect().bottom>innerHeight+1)
      flag('error','作答按钮离开首屏',locate(action),'需滚动才能看到完整动作','按可用高度重排题图与操作区，保留按钮和文字尺寸。');
  }
  const listening=scope.querySelector('.unified-task-listen');
  if(listening&&listening.querySelector('.task-audio-cue')&&listening.querySelector('.task-secondary-slot button'))
    flag('error','重复播放入口',locate(listening),'听音题同时提供两个播放按钮','同一按钮播放和重听。');
  const meaning=scope.querySelector('.unified-task-practice-en-zh');
  if(meaning&&meaning.querySelector('.task-picture-choices'))
    flag('error','选义题型错配',locate(meaning),'要求选中文却显示图片','使用中文选项，图只用于选图题。');
  const frames='.game-stage,.unified-task:not(.unified-task-learn) .task-card,.quest-question[data-answer],.quest-review-card,.sentence-lesson';
  for(const card of scope.querySelectorAll(frames)){
    if(!visible(card))continue;
    const banner=card.querySelector(':scope>.ui-task-heading');
    const title=banner?.querySelector('.ui-task-copy>h1');
    const art=banner?.querySelector('.mascot,.collection-art');
    const area=card.getBoundingClientRect(),head=banner?.getBoundingClientRect();
    if(!banner||!head||!title||!visible(title)||!art||!visible(art)||
      head.width<area.width*.94||Math.abs(head.top-area.top)>4||
      getComputedStyle(banner).backgroundImage==='none'){
      flag('error','任务页头',locate(card),'缺少完整的主题页头、标题或插画','用 TaskHeading 包含题目、指令、提示入口和插画，页头与题面两侧对齐。');
    }else{
      const text=title.getBoundingClientRect(),image=art.getBoundingClientRect();
      if(text.width<Math.min(150,head.width*.51)||text.height>parseFloat(getComputedStyle(title).lineHeight)*2.1||
          text.bottom>head.bottom+1||image.right>head.right+1||image.width<40)
        flag('error','任务标题挤压',locate(title),Math.round(text.width)+'px 宽，'+Math.round(text.height)+'px 高','优先保留标题和指令宽度，进度、复习标记换行。');
    }
  }
  for(const group of scope.querySelectorAll('.game-picture-choices,.task-picture-choices,.quest-picture-choices')){
    if(!visible(group))continue;
    if(group.matches('.quest-picture-choices')){
      const labels=[...group.querySelectorAll('button>span')].map(label=>label.getBoundingClientRect().top);
      if(labels.length===3&&Math.max(...labels)-Math.min(...labels)>5)
        flag('error','选项编号错位',locate(group),'图片下的编号没有对齐','选项使用统一画幅，图片按原比例居中。');
    }
    for(const img of group.querySelectorAll('button>img')){
      if(!visible(img))continue;
      const b=img.getBoundingClientRect(),tile=img.parentElement!.getBoundingClientRect();
      if(b.height>tile.height+2||b.width>tile.width+2||getComputedStyle(img).objectFit!=='contain')
        flag('error','选项图裁切',locate(group),Math.round(b.width)+' × '+Math.round(b.height)+'px','用有界网格和 contain 保留整张词图。');
    }
  }
  const waiting=scope.querySelector('.waiting-card .ui-action-controls');
  if(waiting&&visible(waiting)&&waiting.getBoundingClientRect().bottom>innerHeight+1)
    flag('error','等待页首屏',locate(waiting),'需要滚动才能返回或进入家长空间','限制角色画幅，保留访问家长空间和回首页的按钮。');
  const strategy=scope.querySelector('.parent-preferences .learning-strategy-setting');
  if(strategy&&visible(strategy)&&strategy.getBoundingClientRect().width<strategy.parentElement!.getBoundingClientRect().width*.92)
    flag('error','设置分组',locate(strategy),'学习方式挤入数字输入列','学习方式单独占一行，数值并排或在手机上改成单列。');
  const tokens=getComputedStyle(root);
  if(tokens.getPropertyValue('--ui-touch')){
    const narrow=matchMedia('(max-width:700px)').matches;
    for(const [name,expected] of Object.entries({
      'page-title':narrow?'28px':'40px','task-title':narrow?'24px':'28px',
      'panel-radius':narrow?'22px':'28px','card-radius':narrow?'18px':'22px',
      gutter:innerWidth<=360?'12px':narrow?'16px':'24px'
    })){
      const actual=tokens.getPropertyValue('--ui-'+name).trim();
      if(actual!==expected)flag('error','响应式样式','--ui-'+name,actual+'，期望 '+expected,'核对 ui-tokens.css 基准和 700px、360px 断点。');
    }
  }
  const controls=[...scope.querySelectorAll<HTMLElement>('button, a[href], summary, input:not([type=hidden]), select, textarea, [role=button]')].filter(visible);
  for(const el of controls){
    const box=el.getBoundingClientRect();
    const at=locate(el);
    const label=el.closest('label');
    // Drawing has one continuous pointer surface with keyboard-navigable pixels.
    const canvas=el.closest('.batch-pixels');
    const target=canvas?canvas.getBoundingClientRect():el.matches('input[type=radio], input[type=checkbox]')&&label?label.getBoundingClientRect():box;
    if(el.matches('.ui-primary,.ui-secondary,.ui-quiet,.ui-back')&&matchMedia('(prefers-reduced-motion:reduce)').matches&&
      getComputedStyle(el).transitionDuration.split(',').some(t=>parseFloat(t)>0))
      flag('review','减弱动效',at,'系统要求减少动效，按钮仍有过渡','在 prefers-reduced-motion 下关闭过渡。');
    if(el.matches('button,[role=button],summary') && !el.innerText.trim() && !el.getAttribute('aria-label')?.trim() &&
      !el.getAttribute('title')&&!el.querySelector('img[alt]:not([alt=""])')&&!document.getElementById(el.getAttribute('aria-labelledby')||'')?.textContent?.trim())
      flag('error','无名称控件',at,'无可读名称','为图标操作提供明确的 aria-label。');
    if(box.left< -1||box.right>width+1)flag('error','控件越界',at,Math.round(box.left)+'–'+Math.round(box.right)+'px','按窄屏单列重排，保留完整按钮和标签。');
    if(!el.matches('a, input[type=range]')&&Math.min(target.width,target.height)<43.5){
      flag(dialog&&el.matches('button,summary')||el.matches('button.ui-primary,button.ui-back,button.ui-secondary,button.ui-quiet,.lesson-counts button,.ui-sections button')?'error':'review',
        '触控面积',at,Math.round(target.width)+' × '+Math.round(target.height)+'px','点击区至少 44 × 44px。扩大内边距或让整个标签可点。');
    }
    if(el.matches('button,summary')){
      if(box.width<parseFloat(getComputedStyle(el).fontSize)*1.6&&box.height>90&&el.innerText.trim().length>2)
        flag('error','按钮挤压',at,Math.round(box.width)+'px 宽','操作排成独立行，避免文字竖排。');
      if(dialog&&box.top>=0&&box.bottom<=innerHeight){
        const hit=document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest('button,summary');
        if(hit&&!el.contains(hit)&&!hit.contains(el)&&!el.closest('[disabled]'))
          flag('error','弹窗操作遮挡',at,'被 '+locate(hit)+' 覆盖','为固定操作区预留空间，缩短内容滚动区域。');
      }
    }
    if(el.matches('button,summary')&&el.scrollWidth>el.clientWidth+2&&getComputedStyle(el).overflowX==='hidden')
      flag('review','按钮内容',at,'内容比按钮宽 '+(el.scrollWidth-el.clientWidth)+'px','核对截断与装饰层，按钮文字优先换行，避免省略动作。');
  }
  for(const grid of scope.querySelectorAll('.batch-pixels')){
    const box=grid.getBoundingClientRect(),cells=[...grid.querySelectorAll('button')];
    if(cells.length!==96||cells.filter(cell=>cell.tabIndex===0).length!==1||box.width<192||box.height<128)
      flag('error','画板操作',locate(grid),'画区不足或无法用方向键定位','保留 12 × 8 连续画区和单一键盘入口。');
  }
  for(const group of scope.querySelectorAll('.ui-action-bar,.playroom-actions,.ui-activity-nav,.ui-tabs,.ui-sections')){
    if(!visible(group))continue;
    const main=[...group.querySelectorAll('.ui-primary,.quest-primary,.hub-start,.growth-primary,.prep-primary,.sentence-primary')].filter(visible);
    if(main.length>1)flag('error','主操作冲突',locate(group),main.length+' 个主操作','只突出下一步，其他操作使用 secondary 或 quiet。');
    if(group.matches('.ui-tabs,.ui-sections') && group.querySelectorAll('[aria-pressed=true],[aria-current=page]').length>1)
      flag('review','选中状态',locate(group),'多个选中项','单选分区只标记当前项，检查是否确为多选过滤器。');
  }
  if(scene.main){
    const el=scope.querySelector(scene.main);
    const b=el?.getBoundingClientRect();
    if(!el||!b||!visible(el)||b.top< -1||b.bottom>innerHeight+1||!el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)))
      flag('error','首屏主操作',scene.main,b?'底边 '+Math.round(b.bottom)+'px，窗口 '+innerHeight+'px，或中心被遮挡':'未找到操作','优先缩短装饰区和列表，确认主要按钮完整可点。');
  }
  const images=[...scope.querySelectorAll('img')].filter(visible);
  for(const img of images){
    if(img.loading==='lazy'&&img.getBoundingClientRect().top>=innerHeight&&!img.complete)continue;
    if(!img.naturalWidth||!img.complete)flag('error','图片加载',locate(img),'图片未显示','核对批准的素材路径、资源清单及加载状态。');
    else if(getComputedStyle(img).objectFit==='fill' && Math.abs(img.clientWidth/img.clientHeight/(img.naturalWidth/img.naturalHeight)-1)>.08)
      flag('review','图片比例',locate(img),'宽高比偏离原图','检查词图和机甲是否变形，优先用 contain 或自动高度。');
  }
  const tracks=[...scope.querySelectorAll('[role=progressbar]')].filter(visible);
  for(const el of tracks){
    const value=Number(el.getAttribute('aria-valuenow')), total=Number(el.getAttribute('aria-valuemax'));
    if(el.matches('.ui-progress-track')&&(!el.hasAttribute('aria-valuenow')||!(total>0&&value>=0&&value<=total)))
      flag('error','进度',locate(el),value+' / '+total,'使用 ProgressTrack，分母为零时不显示进度条。');
  }
  let texts=0,contrast=0;
  for(const el of scope.querySelectorAll<HTMLElement>('*')){
    if(!(el instanceof HTMLElement)||el.closest('[aria-hidden=true],script,style,svg')||
       ![...el.childNodes].some(n=>n.nodeType===3&&n.textContent?.trim())||!visible(el))continue;
    const css=getComputedStyle(el);
    if(css.clipPath==='inset(50%)'||el.getBoundingClientRect().width<=1)continue;
    const size=parseFloat(css.fontSize);
    texts++;
    if(size<14)flag('review','文字大小',locate(el),css.fontSize,'确认文字用途。操作和状态至少 14px，儿童说明优先 16px，窄屏改用换行。');
    if(el.matches('p,li,summary')&&el.innerText.length>60&&el.clientHeight>parseFloat(css.lineHeight)*3.5)
      flag('review','信息密度',locate(el),el.innerText.length+' 字连续说明','保留当前决定所需内容，规则分组按需展开，操作旁就地反馈。');
    const fg=solid(css.color);
    if(!fg||el.closest(':disabled,[aria-disabled=true]'))continue;
    for(let node:HTMLElement|null=el;node;node=node.parentElement){
      const style=getComputedStyle(node);
      if(style.backgroundImage!=='none'||style.opacity!=='1'||style.textShadow!=='none')break;
      if(style.backgroundColor==='rgba(0, 0, 0, 0)')continue;
      const bg=solid(style.backgroundColor);
      if(!bg)break;
      contrast++;
      const a=light(fg), b=light(bg), ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
      const min=size>=24||(size>=18.67&&Number(css.fontWeight)>=700)?3:4.5;
      if(ratio<min)flag('review','文字对比度',locate(el),ratio.toFixed(2)+'∶1，建议 ≥ '+min+'∶1','检查实际底色和文字，优先用 ink 或 muted。渐变及图片背景需看截图。');
      break;
    }
  }
  if(scene.key==='home'||scene.key==='resume'){
    const hero=scope.querySelector('.playroom-scenery')!;
    const text=scope.querySelector('.playroom-hero h1')!.getBoundingClientRect();
    const actions=scope.querySelector('.playroom-actions')!.getBoundingClientRect();
    if(text.bottom>actions.top||(!matchMedia('(max-width:700px)').matches&&text.right>innerWidth*.52))
      flag('error','场景构图','标题','标题与操作或人物区重叠','横屏让出人物区，竖屏将标题和操作分置人物上下。');
    if(!getComputedStyle(hero,'::before').backgroundImage.includes(matchMedia('(max-width:700px)').matches?'portrait':'desktop'))
      flag('error','主题背景','基地场景','方向与屏幕不符','沿用 visualTheme 横屏和竖屏插画及 700px 断点。');
    const launch=scope.querySelector('.playroom-actions .ui-primary');
    if(!launch||!getComputedStyle(launch).backgroundImage.includes('rgb(255, 204, 64)')||
       getComputedStyle(launch).color!=='rgb(16, 31, 66)'||!launch.querySelector('svg'))
      flag('error','首页主操作','开始新一组','主操作偏离基准','恢复 --ui-hero-action 金色底、--ui-night 文字和前进箭头。');
    const links=[...scope.querySelectorAll('.playroom-links button')].filter(visible);
    for(const link of links){
      const kind=link.getAttribute('data-kind');
      if(getComputedStyle(link).getPropertyValue('--tile-base').trim()!==tokens.getPropertyValue('--ui-tile-'+kind).trim())
        flag('error','入口配色',locate(link),'底色与用途不符','使用 --ui-tile-'+kind+'，沿用对应插画与配色。');
    }
    if(links.length!==3||links.some(el=>!el.querySelector('[data-art="'+el.getAttribute('data-kind')+'"]')))
      flag('error','入口插画','测试、图鉴、成长','入口或对应插画缺失','复用 CollectionLink 和 CollectionArt。');
  }
  if(scene.key==='packs'){
    for(const card of scope.querySelectorAll('.stage-books li[data-cover]')){
      const symbols=[...card.querySelectorAll('.lesson-counts button')];
      if(symbols.length!==3||!card.querySelector('.album-portrait img'))flag('error','词书封面',locate(card),'缺少角色或进度分组','复用 BookCard 与 LessonBreakdown。');
      for(const button of symbols){
        const count=Number(button.querySelector('strong')?.textContent);
        const segment=card.querySelector('.book-distribution [data-stage="'+button.getAttribute('data-stage')+'"]');
        if((segment?Number(getComputedStyle(segment).flexGrow):0)!==count||(!count)!==button.matches(':disabled'))
          flag('error','进度分组',locate(button),'数字、色带或空状态不一致','用同一个 LessonBreakdown 计算色带和词数，无词时禁用该组。');
      }
    }
  }
  // A closed disclosure may sit directly in a grid or alone inside a grid cell.
  // Compare visible content heights, since grid stretch can mask an empty column.
  if(width>=900)for(const fold of scope.querySelectorAll('details:not([open])')){
    if(!visible(fold))continue;
    const wrap=fold.parentElement;
    if(!wrap)continue;
    const cell=getComputedStyle(wrap).display==='grid'?fold:wrap;
    const grid=cell.parentElement;
    if(!grid||getComputedStyle(grid).display!=='grid'||cell!==fold&&[...cell.children].filter(visible).length!==1)continue;
    const siblings=[...grid.children].filter(el=>el!==cell&&visible(el));
    if(siblings.length!==1)continue;
    const total=grid.getBoundingClientRect().width;
    const adjacent=siblings[0].getBoundingClientRect();
    const closed=fold.getBoundingClientRect();
    if(closed.width>total*.5&&adjacent.width<total*.43&&adjacent.height>Math.max(380,closed.height*2.5)&&
        Math.abs(adjacent.top-closed.top)<48&& (closed.left>=adjacent.right-1||closed.right<=adjacent.left+1)){
      flag('error','收起后空栏',locate(grid),'收起的明细占 '+Math.round(100*closed.width/total)+'%，相邻内容高 '+Math.round(adjacent.height)+'px',
        '把明细放到摘要下方，收起时释放整栏宽度。');
    }
  }
  if(scene.key.startsWith('result-')){
    const container=scope.querySelector('.quest-result');
    const banner=container?.querySelector(':scope > .ui-result-banner');
    const art=banner?.querySelector('.ui-result-art img');
    const actions=container?[...container.querySelectorAll('.ui-primary')].filter(visible):[];
    if(!banner||!container||!art||!visible(art)||banner.clientWidth<container.clientWidth*.95||
       actions.length!==1||!banner.contains(actions[0])||container.firstElementChild!==banner)
      flag('error','结果首屏','.quest-result','摘要、角色或主操作不完整','使用全宽 ResultBanner，主操作和成绩在同一区域，明细放在下方。');
    for(const heading of scope.querySelectorAll('.result-breakdown > details > summary')){
      if(visible(heading)&&parseFloat(getComputedStyle(heading).fontSize)<16)
        flag('error','结果明细字号',locate(heading),getComputedStyle(heading).fontSize,'明细入口至少使用正文字号，不继承辅助说明的小字。');
    }
    if(scene.key==='result-retry'&&container&&container.getBoundingClientRect().height>innerHeight*1.1)
      flag('error','成绩摘要过长',locate(container),'收起后仍占 '+Math.round(container.getBoundingClientRect().height)+'px','将逐题和录音状态移入各自的明细，优先显示成绩和下一步。');
  }
  if(scene.key==='challenge'){
    const boxes=[...scope.querySelectorAll('.quest-plan-pictures img')].map(e=>e.getBoundingClientRect());
    if(boxes.length!==3||boxes.some((box,i)=>box.width<55||i>0&&boxes[i-1].right>box.left+1))
      flag('error','图片排布','挑战预览','预览图缺失、过小或重叠','保留三张独立预览，收紧图片外侧的留白。');
  }
  const opened=[...document.querySelectorAll<HTMLElement>('[data-ui-check]')].filter(el=>
    (el.matches('dialog[open],details[open],[aria-modal=true],[role=dialog],[aria-expanded=true]')&&
      visible(el)&&
      (scope.contains(el)||el===scope||el.getAttribute('aria-expanded')==='true'&&dialog)))
    .map(el=>el.dataset.uiCheck!);
  const shell=document.querySelector<HTMLElement>('.app');
  const screen=shell&&visible(shell)&&[...shell.classList].find(c=>c.startsWith('screen-'));
  if(screen&&!dialog&&shell?.querySelector('main,section'))opened.push('screen/'+screen.slice(7));
  if(dialog)for(const mark of scope.querySelectorAll<HTMLElement>('[data-ui-owner]'))opened.push(mark.dataset.uiOwner!);
  return {opened:[...new Set(opened)],issues,controls:controls.length,images:images.length,texts,contrast,contentWidth:width};
}
