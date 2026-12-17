import {useEffect,useRef,useState} from 'react';
import type {PracticeFeedback,PracticeFeedbackReply} from '../shared/contracts';
import {api} from './api';

type Phase=PracticeFeedback|'listening';

// Saving, replay and navigation never await recognition. Only a new upload
// starts a request, so restoring an old activity cannot reprocess private audio.
export function usePracticeFeedback(query:string,resting:boolean){
  const [current,setCurrent]=useState<{query:string;id:string;phase:Phase}>();
  const request=useRef<AbortController|undefined>(undefined);
  function reset(){
    request.current?.abort();
    request.current=undefined;
    setCurrent(undefined);
  }
  useEffect(()=>{
    const hide=()=>{if(document.hidden)reset();};
    document.addEventListener('visibilitychange',hide);
    return ()=>{request.current?.abort();document.removeEventListener('visibilitychange',hide);};
  },[query]);
  useEffect(()=>{if(resting)reset();},[resting]);
  function check(id:string){
    if(resting||document.hidden)return;
    request.current?.abort();
    const owner=new AbortController();
    request.current=owner;
    const publish=(phase:Phase)=>{
      if(!owner.signal.aborted&&owner===request.current)setCurrent({query,id,phase});
    };
    publish('listening');
    const timer=setTimeout(()=>{publish('timeout');owner.abort();},5000);
    void api<PracticeFeedbackReply>(`/api/practice-recordings/${id}/feedback?${query}`,{signal:owner.signal})
      .then(reply=>publish(reply.takeId===id?reply.feedback:'unavailable'))
      .catch(()=>publish('unavailable'))
      .finally(()=>clearTimeout(timer));
  }
  return {check,reset,phase:(id?:string)=>current?.query===query&&current.id===id?current.phase:undefined};
}
