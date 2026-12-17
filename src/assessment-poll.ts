import {useEffect,useRef} from 'react';
import {api} from './api';

/** Only one read is outstanding, and leaving the page cancels it. */
export function useAssessmentPoll<T>(path:string|undefined,receive:(value:T)=>void,interval=1200){
  const listener=useRef(receive);
  listener.current=receive;
  useEffect(()=>{
    if(!path)return;
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const refresh=async()=>{
      try{
        const value=await api<T>(path,{signal:controller.signal,cache:'no-store'});
        if(!controller.signal.aborted)listener.current(value);
      }catch{/* Retry transient read failures without blocking the child. */}
      if(!controller.signal.aborted)timer=setTimeout(refresh,interval);
    };
    void refresh();
    return ()=>{controller.abort();clearTimeout(timer);};
  },[path,interval]);
}
