import {createContext,useContext,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import type {LearningSession,Word} from '../shared/contracts';
import {companionFor} from '../shared/companions';
import {LearningTopbar} from './learning-topbar';
import {Mascot} from './mascot';
import { PictureFrame, TaskHeading, TaskIcon } from './ui-layout';
import './learning-task-frame.css';

const ActionTarget=createContext<HTMLElement|null>(null);

export {TaskIcon} from './ui-layout';

export function LearningTaskFrame({session,title,instruction,cue,children,wide=false,onHome,onPause,kind}:{
  session:LearningSession;title:string;instruction?:string;cue?:ReactNode;children:ReactNode;wide?:boolean;onHome:()=>void;onPause:()=>void;kind:string;
}){
  const [actionTarget,setActionTarget]=useState<HTMLDivElement|null>(null);
  return <ActionTarget.Provider value={actionTarget}><main className={`unified-task unified-task-${kind} page-enter`}>
    <LearningTopbar session={session} onHome={onHome} onPause={onPause}/>
    <section className={`task-card${wide?' task-card-wide':''}`} aria-label={title}>
      <TaskHeading title={title} instruction={instruction}><Mascot small character={companionFor(session.id,0)}/></TaskHeading>
      {!wide&&<div className="task-cue">{cue}</div>}
      <div className="task-answer">{children}</div>
      <div className="task-action-row" ref={setActionTarget}/>
    </section>
  </main></ActionTarget.Provider>;
}

export function TaskPicture({word,meaning=false}:{word:Pick<Word,'imageUrl'|'meaning'>;meaning?:boolean}){
  return <figure className="task-picture"><PictureFrame src={word.imageUrl} alt={word.meaning}/>{meaning&&<figcaption>{word.meaning}</figcaption>}</figure>;
}
export function TaskWord({children}:{children:ReactNode}){return <div className="task-word-cue"><strong>{children}</strong></div>;}

export function TaskActionBar({skip,secondary,primary,status,tone='normal'}:{
  skip?:{action:()=>void;disabled?:boolean};secondary?:ReactNode;primary?:ReactNode;status?:ReactNode;tone?:'normal'|'success'|'error';
}){
  const target=useContext(ActionTarget);
  if(!target)return null;
  return createPortal(<div className={`task-action-bar tone-${tone}`}>
    <div className="task-feedback" role="status" aria-live="polite">{status}</div>
    <div className="task-skip-slot">{skip&&<button className="task-skip" disabled={skip.disabled} onClick={skip.action}>先跳过<TaskIcon kind="arrow"/></button>}</div>
    <div className="task-secondary-slot">{secondary}</div>
    <div className="task-primary-slot">{primary}</div>
  </div>,target);
}
