import {PanelHeading} from './ui-layout';
import {useLayoutEffect,useId,useRef,useState,type ReactNode} from 'react';
import './ui-details.css';

export function DialogSurface({labelledBy,children,onClose,className=''}:{
  labelledBy:string;children:ReactNode;onClose:()=>void;className?:string;
}){
  const ref=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const dialog=ref.current!;
    dialog.showModal();
    return ()=>dialog.close();
  },[]);
  return <dialog className={`ui-detail-dialog ${className}`} ref={ref} aria-labelledby={labelledBy}
    onCancel={event=>{event.preventDefault();onClose();}}
    onClick={event=>{if(event.target===ref.current)onClose();}}>
    {children}
  </dialog>;
}

export function DetailDialog({title,children,onClose,className,closeLabel="关闭",busy=false}:{
  title:ReactNode;children:ReactNode;onClose:()=>void;className?:string;closeLabel?:string;busy?:boolean;
}){
  const id=useId();
  return <DialogSurface labelledBy={id} className={className} onClose={()=>{if(!busy)onClose();}}>
    <div className="ui-detail-frame">
      <PanelHeading id={id} className="ui-detail-title" action={
        <button type="button" aria-label={closeLabel} disabled={busy} onClick={onClose}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M6 18 18 6"/></svg>
        </button>
      }>{title}</PanelHeading>
      <div className="ui-detail-body">{children}</div>
    </div>
  </DialogSurface>;
}

export function PageControls({current,pages,onPage,label,disabled}:{
  current:number;pages:number;onPage:(page:number)=>void;label:string;disabled?:boolean;
}){
  if(pages<2)return null;
  return <nav className="ui-detail-pages" aria-label={label}>
    <button type="button" disabled={disabled||!current} onClick={()=>onPage(current-1)}>上一页</button>
    <span aria-live="polite">{current+1} / {pages}</span>
    <button type="button" disabled={disabled||current>=pages-1} onClick={()=>onPage(current+1)}>下一页</button>
  </nav>;
}

// The owner keeps the full draft, IDs and selections. Slice only the visible rows.
export function usePageWindow(count:number,size:number){
  const [requested,setPage]=useState(0);
  const pages=Math.max(1,Math.ceil(count/size));
  const current=Math.min(requested,pages-1);
  const start=current*size;
  const show=(index:number)=>setPage(Math.max(0,Math.floor(index/size)));
  return {start,end:start+size,show,controls:{current,pages,onPage:setPage}};
}

// Only for read-only lists. Keep edits, review selections and audio playback under their original owners.
export function PagedList<T>({items,children,label,size=8}:{
  items:readonly T[];children:(rows:readonly T[])=>ReactNode;label:string;size?:number;
}){
  const {start,end,controls}=usePageWindow(items.length,size);
  return <>
    <PageControls {...controls} label={label}/>
    {children(items.slice(start,end))}
  </>;
}
