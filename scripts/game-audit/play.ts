import {findLetterPath} from '../../shared/game-boards.ts';
import type {LearningActivity,ActivityAction} from '../../shared/contracts.ts';

export const selfCheck=new Set(['portal','missing','draw','mimic','associate','quiz','pantomime','clue','cloze','information']);
type Move=(action:ActivityAction,value?:string)=>Promise<void>;
type Checkpoint=(state:string)=>Promise<void>;

function boxPath(positions:number[],from:number,to:number){
  const pending:[number,number[]][]=[[from,[]]],seen=new Set([from]);
  while(pending.length){
    const [at,moves]=pending.shift()!;
    if(at===to)return moves;
    for(const next of [at-6,at+6,at%6?at-1:-1,at%6<5?at+1:-1]){
      if(next<0||next>=36||seen.has(next)||positions.includes(next))continue;
      seen.add(next);pending.push([next,[...moves,next]]);
    }
  }
  throw Error('没有可行路线');
}

// All attempts, including deliberately incorrect ones, travel through visible
// controls. The frozen activity supplies the key, never the result.
export async function play(a:LearningActivity,go:Move,check:Checkpoint,record:()=>Promise<void>,challenge:boolean){
  const k=a.kind,m=a.material!,term=a.word.term.toLowerCase(),board=a.spellingBoard!;
  const wrongId=a.choices.find(x=>x.id!==a.wordId)?.id;
  const retry=async()=>check('wrong');
  if(k==='portal'||k==='missing'){
    if(k==='missing')await go('conceal');
    await record();await go('reveal');await check('reveal');await go('skip');return;
  }
  if(k==='draw'||k==='mimic'||k==='associate'||k==='quiz'){
    if(k==='draw'){await go('listen');await go('draw');await go('compare');}
    if(k==='mimic'){await go('listen');await go('reveal');}
    if(k==='associate'){await go('pick',wrongId);await go('compose');}
    if(k==='quiz'){await go('hand-over');await go('guess',challenge?wrongId:a.wordId);await go('reveal');}
    await check('reveal');await go('finish');return;
  }
  if(k==='pantomime'||k==='clue'||k==='cloze'||k==='information'){
    if(k==='information'){
      const id=m.answer[0];await go('hand-over');await go('listen-option',id);
      await go('pick',id);await go('guess',id+'@yes');
    }else await go(k==='pantomime'?'run':'listen');
    await record();await go('reveal');await check('reveal');await go('finish');return;
  }
  if(k==='gate'){
    await go('listen');const yes=a.cueWord!.id===a.wordId;
    if(challenge){await go('choose',yes?'no':'yes');await retry();}
    await go('choose',yes?'yes':'no');return;
  }
  if(['flip','supply','bingo','repair','treasure','listen-first','route','switch','peek','think-choice'].includes(k)){
    const sounds=k==='peek'||k==='think-choice'||(k==='switch'&&a.direction!=='hear-picture');
    if(k==='treasure')await go('conceal');
    if(k==='peek'){await go('uncover','0');if(challenge)await check('peek');}
    if(k==='think-choice'){await record();await go('show-options');}
    if(!sounds)await go('listen');
    const pick=async(id:string)=>{if(sounds)await go('listen-option',id);await go('choose',id);};
    if(challenge){await pick(wrongId!);await retry();}
    await pick(a.wordId);return;
  }
  if(k==='queue'||k==='collect'){
    const [x,y]=a.targets!.map(w=>w.id);
    await go('listen');
    if(challenge){
      await go('pick',y);await go('pick',k==='queue'?x:a.choices.find(w=>![x,y].includes(w.id))!.id);
      await go('submit');await retry();await go('undo');await go('undo');
    }
    await go('pick',x);await go('pick',y);await go('submit');return;
  }
  if(k==='letter-path'){
    await go('listen');
    if(challenge){
      const indices=[...term].map((_,i)=>i);
      if(indices.map(i=>a.letterGrid![i]).join('').toLowerCase()===term)indices.reverse();
      for(const i of indices)await go('letter',String(i));
      await go('submit');await retry();for(const _ of indices)await go('undo');
    }
    for(const i of findLetterPath(a.letterGrid!,term)!)await go('letter',String(i));
    await go('submit');return;
  }
  if(k==='intersection'){await go('clue');if(challenge)await check('clue');await go('clue');}
  else await go('listen');
  if(k==='cover-spell'){
    await go('conceal');
    if(challenge){await go('reveal');await check('peek');}
  }
  const answer=async(bad:boolean)=>{
    const other=m?.tiles?.find(t=>!m.answer.includes(t.id))?.id;
    const id=bad?other:m?.answer?.[0];
    if(['assemble','sort','parts','position','combine','assign'].includes(k)){
      for(const tile of bad?m.answer.slice(0,1):m.answer){
        const slot=m.placements![tile];await go('pick',tile);await go('place',bad?m.slots!.find(s=>s.id!==slot&&!m.acceptedSlots?.includes(s.id))!.id:slot);
      }
    }else if(k==='detective'){
      await go('tap',id);if(bad)return;await go('tap',m.placements![id!]);
    }else if(k==='paint'){await go('tap',id);await go('place','canvas');}
    else if(k==='quantity'){for(let i=0;i<(bad?1:m.count!);i++)await go('tap',id);}
    else if(k==='sentence-repair'){await go('pick',String(m.blank));await go('tap',id);}
    else if(k==='intersection'){
      for(const t of m.tiles)if(m.answer.includes(t.id)===bad)await go('tap',t.id);
    }else if(k==='letter-gap'){
      const c=term[Number(board[0])];await go('tap',bad?board.slice(1).find(x=>x!==c):c);
    }else if(k==='chunks'){
      for(let i=0;i<(bad?1:m.chunks!.length);i++)await go('tap',String(bad?1:i));
    }else if(k==='letter-sort'){
      const used=new Set<number>();
      for(const w of a.targets!){
        for(const c of w.term.toLowerCase()){
          const index=board.findIndex((v,i)=>!used.has(i)&&(bad?v!==c:v===c));used.add(index);
          await go('tap',String(index));await go('place',w.id);if(bad)break;
        }
        if(bad)break;
      }
    }else if(k==='letter-extra'){
      const s=board[0];await go('tap',String([...s].findIndex((_,i)=>(s.slice(0,i)+s.slice(i+1)===term)!==bad)));
    }else if(k==='letter-swap'){
      const s=board[0],diff=[...s].flatMap((c,i)=>c===term[i]?[]:[i]);
      await go('tap',String(diff[0]));await go('tap',String(bad?[...s].findIndex((_,i)=>!diff.includes(i)):diff[1]));
    }else if(k==='dictation'||k==='cover-spell'){
      for(const c of bad?'z':term)await go('letter',c);
    }else if(k==='letter-push'){
      if(bad){await go('tap','0');await go('place','12');}
      else{
        const positions=board.map((_,i)=>18+i),used=new Set<number>();
        for(const [goal,c] of [...term].entries()){
          const box=board.findIndex((v,i)=>v===c&&!used.has(i));used.add(box);
          await go('tap',String(box));
          for(const cell of boxPath(positions,positions[box],goal)){await go('place',String(cell));positions[box]=cell;}
        }
      }
    }else if(k==='word-morph'){
      const i=[...term].findIndex((c,j)=>c!==m.source![j]);
      await go('tap',String(i));await go('letter',bad?'z':term[i]);
    }else{
      const ordered=k==='story'||k==='program';
      const ids=bad?(ordered?[...m.answer].reverse():[other]):m.answer;
      for(const tile of ids)await go('tap',tile);
      if(ordered)await go('run');
    }
    await go('submit');
  };
  if(challenge){await answer(true);await retry();if(k!=='paint')await go('reset');}
  await answer(false);
}
