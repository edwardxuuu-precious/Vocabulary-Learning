import type { GameKind, LearningActivity, LearningSession } from './contracts.ts';

export type RuleDemoKind='pictures'|'meaning'|'sounds'|'match'|'remember'|'oral'|'sequence'|'place'|'move'|'difference'|'draw'|'letters'|'wires';
export interface LearningGuidanceProgress {version:1;seen:string[];ruleHelpActivityIds:string[];struggles:Record<string,number>}
export type GuideIcon='sound'|'hand'|'mic'|'arrow'|'check'|'cards'|'letters'|'eye'|'move'|'draw';
export interface RuleGuide {icons?:[GuideIcon,GuideIcon,GuideIcon];key:string;title:string;demo:RuleDemoKind;steps:[string,string,string];burden:1|2|3}
const guide=(key:string,title:string,demo:RuleDemoKind,steps:RuleGuide['steps'],burden:RuleGuide['burden']=1):RuleGuide=>({key,title,demo,steps,burden});
const pictures=guide('pictures','听一听，再点图片','pictures',['点声音','点对应的图片','点箭头继续']);
const sounds=guide('sounds','看图片，选声音','sounds',['点声音听一听','点“选这个”','点箭头继续']);
const match=guide('match','看看是不是一对','match',['看英文和图片','选“是它”或“不是它”','点“继续”']);
const oral=guide('oral','自己说，保存后继续','oral',['点麦克风开始说','说完停一停，或点“说完了”','保存后点“继续”']);
const sequence=guide('sequence','按顺序点，再检查','sequence',['按任务顺序点卡片','放好后点检查','不合适可以撤回'],2);
const place=guide('place','先选，再放进去','place',['先点一块','再点要放的位置','放好后点检查'],2);
const move=guide('move','点相邻格，再前进','move',['看自己在哪一格','点旁边的格子','一步一步走过去'],2);
const remember=guide('remember','先看清，再藏起来','remember',['先看看位置','点按钮藏起来','想一想再选'],2);
const difference=guide('difference','仔细看，找不同','difference',['先看几张卡','点不一样的一张','再点检查'],2);
// Retain the acknowledged rule keys in existing sessions. Only the instructions
// and the rehearsal controls vary with the actual mechanism.
const walk=(base:RuleGuide,title:string,steps:RuleGuide['steps'],icons:RuleGuide['icons']=['sound','hand','check']):RuleGuide=>({...base,title,steps,icons});
const pairSounds:RuleGuide['icons']=['sound','sound','hand'];
const recordWord:RuleGuide['icons']=['sound','mic','sound'];
const spelling:RuleGuide['icons']=['sound','letters','check'];
const byKind:Record<GameKind,RuleGuide>={
  flip:pictures,supply:pictures,bingo:pictures,
  repair:{...pictures,title:'听声音，修好连接',demo:'wires',steps:['点声音','点对应的图片','修好后点“继续”']},
  gate:walk({...match,key:'match-listen'},'声音和图片配得上吗？',['听英文，看图片','选“是它”或“不是它”','选对后点“继续”']),
  treasure:walk(remember,'记住图片的位置',['看清图片，再藏起来','听一听是哪个词','点它原来的位置'],['eye','sound','hand']),
  'listen-first':{...pictures,key:'listen-first',title:'听完再选图片',steps:['点声音','听完会出现图片','选出刚才听到的图片']},
  portal:walk(oral,'看图说英文',['看图，想想怎么说','录下自己说的英文','揭晓后听一听'],['cards','mic','sound']),
  missing:walk(oral,'找出不见的伙伴',['看清图片，藏起一个','录下少了哪个词','揭晓后听一听'],['eye','mic','sound']),
  'think-choice':walk(oral,'自己说，再选声音',['看图，先录下你说的词','打开选项，听一听','选出对应的声音'],['mic','sound','hand']),
  queue:walk(sequence,'把图片排好队',['听两个词','按听到的顺序点两张图','点“检查顺序”']),
  collect:walk({...sequence,key:'collect'},'收集两张图片',['听两个词','点出对应的两张图','点“放入收集篮”']),
  switch:sounds,
  peek:walk({...sounds,key:'peek',burden:2},'揭开一点，选声音',['点小格揭开图片','点声音听一听','选对应的声音'],['eye','sound','hand']),
  draw:walk({...place,key:'draw',demo:'draw',burden:3},'画出听到的词',['先听声音','选颜色，在画板上画','打开图片核对'],['sound','draw','eye']),
  mimic:walk(oral,'听英文，做动作',['听一听动作词','跟着做一次','打开动作图比一比'],['sound','move','eye']),
  associate:walk(place,'给这个词找个伙伴',['看这张词图','选一个伙伴','记住两个词的场景'],['cards','hand','eye']),
  quiz:walk(oral,'这次你来出题',['画图或做手势','请家人选一张图','一起揭晓答案'],['draw','hand','eye']),
  route:walk(move,'沿着图片走',['听一听目标词','看相邻的图片','点对应的图片前进'],['sound','cards','move']),
  'letter-path':walk(move,'连起字母拼单词',['听清单词','按顺序点相邻的字母','点“检查拼写”'],spelling),
  variants:walk(pictures,'找出同一个词的图片',['先听单词','选出所有符合的图','选齐后点检查']),
  assemble:walk(place,'把词图拼完整',['先听单词','点碎片，再点拼图位置','拼好后点检查']),
  detective:walk(difference,'找出关键区别',['听词，点对应的图片','再选它的特点','点检查']),
  opposites:walk(pictures,'找意思相反的图片',['听英文，看图','点意思相反的图','点检查']),
  sort:walk(place,'给图片分组',['听清任务','点一张图，再点篮子','分好后点检查']),
  odd:walk(difference,'哪个不一样？',['听一听三个词','点不一样的那个','点检查']),
  parts:walk(place,'把部件放回原位',['听部件的名字','点部件，再选图中的位置','放好后点检查']),
  paint:walk(place,'给图案涂颜色',['听颜色','选颜料，再点图案','涂好后点检查'],['sound','draw','check']),
  position:walk(place,'摆到指定位置',['听位置','点物品，再点位置','摆好后点检查']),
  pantomime:walk(oral,'看动作说英文',['播放动作','录下动作的英文','揭晓后听一听'],['eye','mic','sound']),
  clue:walk(oral,'听线索猜单词',['听一听线索','录下你猜的英文','揭晓后听一听'],recordWord),
  cloze:walk(oral,'补上缺少的词',['听句子，看空格','录下缺少的英文单词','揭晓后听完整句子'],recordWord),
  story:walk(sequence,'排出故事的顺序',['听完故事','按顺序点图片','先运行，再检查'],['sound','cards','check']),
  program:walk(sequence,'排好动作积木',['先听任务','按顺序点动作','先运行，再检查'],['sound','move','check']),
  combine:walk(place,'组合图片',['听清要组合什么','选部件，再选位置','放好后点检查']),
  'sentence-repair':walk(difference,'找错，换个词',['听一听句子','点错词，再选替换词','点检查']),
  negative:walk(pictures,'听清不要选什么',['听完整句话','选符合要求的图','点检查']),
  intersection:walk(pictures,'留下符合条件的图',['听第一条，点掉不合适的图','再听第二条，继续选','留下符合两条的图再检查'],pairSounds),
  information:walk(oral,'和家人轮流猜',['把题目交给家人','听选项，一起猜','录下答案，再揭晓'],['hand','sound','mic']),
  assign:walk(place,'给角色分任务',['听动作词','选动作，再选合适的角色','点检查']),
  quantity:walk({...place,key:'quantity'},'按数量收集',['听清要几个','要几个，就点几下','点检查']),
  'letter-gap':walk(place,'补上缺少的字母',['听单词','点缺少的字母','点检查'],spelling),
  chunks:walk(sequence,'拼出单词',['听单词','按顺序点字母块','点检查'],spelling),
  'letter-sort':walk(place,'给字母找位置',['听两个词','点字母，再点对应的词框','拼好两个词再检查'],spelling),
  'letter-extra':walk(difference,'找多出的字母',['听单词','点多出来的字母','点检查'],spelling),
  'letter-swap':walk({...sequence,key:'swap'},'交换两个字母',['听单词','依次点要交换的两个字母','点检查'],spelling),
  dictation:walk(sequence,'听音拼单词',['听单词','点字母拼出来','点检查'],spelling),
  'cover-spell':walk(remember,'记住再拼',['听一听，看清单词','合上后点字母拼出来','点检查，也能打开核对'],spelling),
  'letter-push':walk(move,'移动字母箱',['听单词，点一个字母箱','点相邻空格移动它','排好后点检查'],['sound','move','check']),
  'word-morph':walk(place,'把它变成新词',['听目标词','选位置，换字母、插入或删除','点检查'],spelling)
};
/** Guides contain only operation rules: never a word, image, answer, cue or material from the question. */
export function ruleGuide(activity:LearningActivity):RuleGuide|undefined {
  if(activity.step==='learn')return;
  if(activity.step==='practice-look')return guide('recognize','看词，点图片','meaning',['先看看英文','点对应的图片','点箭头继续']);
  if(activity.step==='recall'&&activity.kind!=='standard'&&activity.kind!=='associate')return byKind[activity.kind];
  if(activity.step==='recall'||activity.step==='read'||activity.step.startsWith('practice-'))return oral;
  if(activity.step==='recognize')return activity.kind==='gate'?match:guide('recognize','看词，点图片','meaning',['先看看英文','点对应的图片','点箭头继续']);
  if(activity.kind==='gate')return byKind.gate;
  if(activity.kind==='switch')return activity.direction==='hear-picture'?pictures:sounds;
  if(activity.kind==='standard')return activity.step==='spell'?{...sequence,title:'点字母，把词拼出来',demo:'letters',steps:['点下面的字母','放错了，点上面的字母撤回','排好后点“拼好啦”']}:activity.step==='sound'?guide('sounds','听完，点一个答案','sounds',['先把声音听完','点一个声音作答','选对后点“继续”']):pictures;
  return byKind[activity.kind];
}
export const blankGuidance=():LearningGuidanceProgress=>({version:1,seen:[],ruleHelpActivityIds:[],struggles:{}});
export function usesDirectTaskInteraction(activity:LearningActivity){return activity.kind==='repair'||['recognize','read'].includes(activity.step)||activity.step==='recall'&&activity.kind==='portal'||activity.kind==='standard'&&['listen','sound','recall','spell'].includes(activity.step);}
export function needsAutomaticRuleGuide(session:LearningSession,activity:LearningActivity){return session.learningPolicy?.guidanceVersion===1&&!usesDirectTaskInteraction(activity)&&needsRuleGuide(session,activity);}
export function needsRuleGuide(session:LearningSession,activity:LearningActivity){const guide=ruleGuide(activity);return !!guide&&!['correct','practice'].includes(session.activityStates?.[activity.id]?.outcome??'')&&!session.guidance?.seen.includes(guide.key)&&!session.completedSteps?.[activity.wordId]?.includes(activity.step);}
export function validGuidance(session:LearningSession){
  const value=session.guidance;if(value===undefined)return true;
  if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1||Object.keys(value).some(key=>!['version','seen','ruleHelpActivityIds','struggles'].includes(key)))return false;
  const activities=session.activities??[],keys=new Set(activities.map(row=>ruleGuide(row)?.key).filter(Boolean)),ids=new Set(activities.map(row=>row.id));
  const strings=(rows:unknown,allowed:Set<string|undefined>)=>Array.isArray(rows)&&rows.length<=10000&&new Set(rows).size===rows.length&&rows.every(row=>typeof row==='string'&&allowed.has(row));
  return strings(value.seen,keys)&&strings(value.ruleHelpActivityIds,ids)&&!!value.struggles&&typeof value.struggles==='object'&&!Array.isArray(value.struggles)&&Object.entries(value.struggles).every(([id,n])=>ids.has(id)&&Number.isInteger(n)&&n>=0&&n<=2);
}
