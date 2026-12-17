import type {PracticeFeedback} from '../shared/contracts';
import type { ComponentPropsWithRef, ReactNode, Ref } from 'react';
import { CollectionArt, type Collection } from './collection-art';
import { visualTheme } from '../shared/visual-theme';
import { lessonLabels, type LessonStatus } from '../shared/lesson-history';

export function TaskIcon({kind}:{kind:'sound'|'mic'|'check'|'arrow'|'retry'|'stop'}){
  return <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{kind==='sound'?<><path d="m10 4-5 5H2v6h3l5 5Z"/><path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></>:kind==='mic'?<><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-4 0h8"/></>:kind==='check'?<path d="m5 12 4 4L20 5"/>:kind==='retry'?<><path d="M4 10a8 8 0 1 1 1 8M4 4v6h6"/></>:kind==='stop'?<rect x="6" y="6" width="12" height="12" rx="2"/>:<path d="M4 12h16m-6-6 6 6-6 6"/>}</svg>;
}

export function PracticeNotice({phase,retry,hiddenAnswer=false}:{phase:PracticeFeedback|'listening';retry:boolean;hiddenAnswer?:boolean}){
  const text={
    listening:'正在识别…',
    matched:'说对啦！',
    close:'很接近啦！',
    different:hiddenAnswer?'听起来不一样，先听一听':retry?'听起来不一样，跟着读':'听起来不一样',
    unclear:retry?'没听清，可以再说一次':'这次没听清',
    unavailable:'已录好，暂时无法识别',
    timeout:'已录好，识别超时了',
  }[phase];
  const icon=phase==='matched'?'check':phase==='different'?'sound':phase==='unclear'?'retry':'mic';
  return <span className="practice-notice" data-feedback={phase} role="status" aria-atomic="true">
    {phase==='close'?<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <path d="M10 3c1 6 2 8 8 9-6 1-7 3-8 9-1-6-2-8-8-9 6-1 7-3 8-9Z"/>
      <path d="M19 1c.5 3 1 4 4 4.5-3 .5-3.5 1.5-4 4.5-.5-3-1-4-4-4.5 3-.5 3.5-1.5 4-4.5Z"/>
    </svg>:<TaskIcon kind={icon}/>}{text}
  </span>;
}

export function DirectionIcon({back = false, compact = false}:{back?:boolean; compact?:boolean}) {
  return <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={compact ? 'm9 6 6 6-6 6' : back ? 'M20 12H4m7-7-7 7 7 7' : 'M4 12h16m-7-7 7 7-7 7'}/>
  </svg>;
}

export function ActionButton({tone='primary', forward=false, className='', children, type='button', ...props}:
  ComponentPropsWithRef<'button'> & { tone?:'primary'|'secondary'|'quiet'; forward?:boolean }) {
  return <button type={type} className={`ui-${tone} ${className}`.trim()} {...props}>
    {children}{forward&&<DirectionIcon/>}
  </button>;
}

export function BrandBar({children,className=''}:{children:ReactNode;className?:string}){
  return <header className={`playroom-mast ${className}`.trim()}>
    <div className="ui-brand"><img src={visualTheme.brandIcon} alt=""/>单词游乐园</div>
    {children}
  </header>;
}

export function CollectionLink({kind,title,detail,busy,onClick}:{
  kind:Collection;title:string;detail:string;busy:boolean;onClick:()=>void;
}){
  return <button type="button" data-kind={kind} disabled={busy} onClick={onClick}>
    <span className="destination-text"><strong>{title}</strong><small>{detail}</small><DirectionIcon/></span>
    <CollectionArt kind={kind}/>
  </button>;
}

export function SectionTabs({label,children,className='',variant='section'}:{
  label:string;children:ReactNode;className?:string;variant?:'section'|'filter'
}){
  const base=variant==='section'?'ui-sections':'ui-tabs';
  return <div className={`${base} ${className}`.trim()} role="group" aria-label={label}>{children}</div>;
}

export function ProgressTrack({name,completed,total,description,className=''}:Pick<ActivityProgress,'name'|'completed'|'total'|'description'> & {className?:string}){
  if(total<=0)return null;
  const value=Math.min(total, Math.max(0,completed));
  return <div className={`ui-progress-track ${className}`.trim()} role="progressbar" aria-label={name}
    aria-valuetext={description} aria-valuemin={0} aria-valuemax={total} aria-valuenow={value}>
    <span style={{width:`${100*value/total}%`}}/>
  </div>;
}

export type BookCharacter='bumblebee'|'optimus';

export function BookPortrait({character}:{character:BookCharacter}) {
  return <span className="album-portrait" aria-hidden="true">
    <img src={visualTheme.characters[character].image} alt=""/>
  </span>;
}

type BookCoverProps = {
  character:BookCharacter;title:string;action?:string;accessibleName?:string;wordCount?:number;disabled?:boolean;unavailable?:string|null;onChoose:()=>void;
};
export function BookCover({character,title,action="选这份词表",accessibleName,wordCount,disabled,unavailable,onChoose}:BookCoverProps){
  return <button type="button" className="stage-book" aria-label={accessibleName} disabled={disabled||unavailable!=null} onClick={onChoose}>
    <span className="stage-name">{title}</span>
    {wordCount!==undefined&&<span className="stage-count">共 {wordCount} 个词</span>}
    {unavailable==null?<span className="stage-select">{action} <DirectionIcon/></span>:<span className="stage-empty">{unavailable}</span>}
    <BookPortrait character={character}/>
  </button>;
}

export function BookCard({children,...cover}:BookCoverProps & {children?:ReactNode}){
  return <li data-cover={cover.character}><BookCover {...cover}/>{children}</li>;
}

const stages = Object.keys(lessonLabels) as LessonStatus[];
export function LessonBreakdown({entries,filter,onFilter,mode='filter'}:{
  entries:readonly {status:LessonStatus}[];filter?:LessonStatus;onFilter:(filter?:LessonStatus)=>void;
  mode?:'filter'|'open'|'switch';
}){
  const totals = {complete:0, partial:0, unseen:0};
  for(const row of entries)totals[row.status]++;
  return <>
    {mode==='open'&&<div className="book-distribution" aria-hidden="true">{stages.map(status=>
      totals[status]>0?<span data-stage={status} key={status} style={{flexGrow:totals[status]}}/>:null
    )}</div>}
    <div className={mode==='switch'?'album-tabs':'lesson-counts'} role="group" aria-label="新词练习进度">
      {stages.map(status=><button type="button" key={status} aria-pressed={mode==='open'?undefined:filter===status}
        aria-haspopup={mode==='open'?'dialog':undefined} disabled={!totals[status]&&filter!==status}
        data-stage={status} onClick={()=>onFilter(mode==='filter'&&filter===status?undefined:status)}>
        {mode==='switch'?<>{lessonLabels[status]} <span>{totals[status]}</span></>:<><strong>{totals[status]}</strong>{lessonLabels[status]}</>}
      </button>)}
    </div>
  </>;
}

export function BackButton({ children, onClick, label, disabled }: {
  children: ReactNode;
  onClick: () => void;
  label?: string;
  disabled?: boolean;
}) {
  return <button type="button" className="ui-back" onClick={onClick} aria-label={label} disabled={disabled}>
    <DirectionIcon back/>
    <span>{children}</span>
  </button>;
}

/** Dialog headings keep the labelled title, optional cue and exit together. */
export function PanelHeading({id,children,icon,action,className='',headingRef}:{
  id:string;children:ReactNode;icon?:ReactNode;action?:ReactNode;className?:string;headingRef?:Ref<HTMLHeadingElement>;
}){
  return <header className={('ui-panel-heading '+className).trim()}>
    {icon&&<span className="ui-panel-icon" aria-hidden="true">{icon}</span>}
    <h2 id={id} tabIndex={headingRef?-1:undefined} ref={headingRef}>{children}</h2>
    {action}
  </header>;
}

export function PageHeading({ title, description, actions, className, art, symbol }: {
  symbol?: ReactNode;
  art?: Collection;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  return <header className={`ui-page-heading${className ? ` ${className}` : ''}`}>
    {symbol&&<span className="ui-page-symbol" aria-hidden="true">{symbol}</span>}
    <div className="ui-page-title">
      <h1>{title}</h1>
      {description && <p>{description}</p>}
    </div>
    {art&&<CollectionArt kind={art}/>}
    {actions && <div className="ui-page-actions">{actions}</div>}
  </header>;
}

export function ActionBar({ children, context, primary, className, label = '本页操作' }: {
  children?: ReactNode;
  context?: ReactNode;
  primary?: ReactNode;
  className?: string;
  label?: string;
}) {
  return <footer className={`ui-action-bar${className ? ` ${className}` : ''}`} aria-label={label}>
    {context != null && <div className="ui-action-context">{context}</div>}
    {(children || primary) && <div className="ui-action-controls">{children}{primary}</div>}
  </footer>;
}

/** Keep the outcome and the next action together, before any expandable history. */
export function ResultBanner({title,metric,status,primary,children,character='optimus'}:{
  title:string;
  metric?:{value:number;total:number;unit:string;note?:string};
  status?:ReactNode;
  character?:BookCharacter;
  primary:ReactNode;
  children?:ReactNode;
}){
  return <header className="ui-result-banner">
    <div className="ui-result-copy">
      <h1>{title}</h1>
      <div role="status">
        {metric&&<div className="ui-result-metric">
          <strong className="result-score"><b>{metric.value}</b> / {metric.total}</strong>
          <span>{metric.unit}</span>
          {metric.note&&<small>{metric.note}</small>}
        </div>}
        {status&&<p>{status}</p>}
      </div>
      {metric&&<ProgressTrack name={metric.unit} completed={metric.value} total={metric.total}/>}
    </div>
    <div className="ui-result-art" aria-hidden="true">
      <img src={visualTheme.characters[character].image} alt=""/>
    </div>
    <ActionBar label="结果操作" primary={primary}>{children}</ActionBar>
  </header>;
}

export type ActivityProgress = {
  label: string;
  name: string;
  completed: number;
  total: number;
  unit?: string;
  description?: string;
};

export function ActivityNavigation({ label, back, progress, actions }: {
  label: string;
  back: ReactNode;
  progress?: ActivityProgress;
  actions?: ReactNode;
}) {
  return <nav className="ui-activity-nav" aria-label={label}>
    {back}
    {progress && progress.total > 0 && <div className="ui-progress">
      <div className="ui-progress-summary">
        <span>{progress.label}</span>
        <span><strong>{progress.completed}</strong> / {progress.total}{progress.unit && ` ${progress.unit}`}</span>
      </div>
      <ProgressTrack {...progress}/>
    </div>}
    {actions && <div className="ui-activity-actions">{actions}</div>}
  </nav>;
}

/** Frame a single prompt, leaving selectable options and game pieces unframed. */
export function PictureFrame({src,alt,className='',imageClass}:{src:string;alt:string;className?:string;imageClass?:string}){
  return <span className={('ui-picture-frame '+className).trim()}>
    <img src={src} alt={alt} className={imageClass}/>
  </span>;
}

/** One instruction and its optional control stay together on every board. */
export function TaskHeading({ title, instruction, children, art, tool }: {
  title: string;
  instruction?: string;
  children?: ReactNode;
  art?: Collection;
  tool?: ReactNode;
}) {
  return <header className="ui-task-heading">
    <div className="ui-task-copy">
      <h1>{title}</h1>
      {(instruction || tool) && <div className="ui-task-guide">
        {instruction && <p>{instruction}</p>}
        {tool}
      </div>}
    </div>
    {children}
    {art && <CollectionArt kind={art}/>}
  </header>;
}
