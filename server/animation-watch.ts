import type {DatabaseSync} from 'node:sqlite';
import {animationDailyMs, animationLeaseMs, type WatchAction, type WatchPermission, type WatchState} from '../shared/animation-watch.ts';

const dayMs = 86_400_000;
const shanghaiOffset = 8 * 3_600_000;
const dayOf = (ms:number) => Math.floor((ms + shanghaiOffset) / dayMs);
interface Window { day:number; used:number; at:number; owner:string; until:number }

/** One metered player window per profile. Charged time is the union of valid leases. */
export function animationWatch(db:DatabaseSync, clock:Date, owner:string, action:WatchAction):WatchPermission {
  db.exec('CREATE TABLE IF NOT EXISTS animation_watch (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row=db.prepare('SELECT body FROM animation_watch WHERE id=1').get() as {body:string}|undefined;
    const saved:Window|undefined=row&&JSON.parse(row.body);
    const now=clock.getTime();
    // A wall-clock rollback must never renew the same paid interval repeatedly.
    if(saved && now<saved.at){
      db.exec('COMMIT');
      return {state:'expired',remainingMs:Math.max(0,animationDailyMs-saved.used),validForMs:0};
    }
    const day=dayOf(now);
    const data:Window=saved?.day===day?saved:{day,used:0,at:now,owner:'',until:now};
    data.used+=Math.max(0,Math.min(now,data.until)-data.at);
    data.at=now;
    if(now>=data.until)data.owner='';
    const remainingMs=Math.max(0,animationDailyMs-data.used);
    let state:WatchState;
    if(action==='stop'){
      if(data.owner===owner){data.owner='';data.until=now;}
      state='closed';
    }else if(remainingMs===0)state='limit';
    else if(data.owner && data.owner!==owner)state='elsewhere';
    else if(action==='renew' && data.owner!==owner)state='expired';
    else{
      data.owner=owner;
      data.until=Math.min(now+animationLeaseMs,now+remainingMs,(day+1)*dayMs-shanghaiOffset);
      state='open';
    }
    db.prepare('INSERT INTO animation_watch(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body').run(JSON.stringify(data));
    db.exec('COMMIT');
    return {state,remainingMs,validForMs:state==='open'?data.until-now:0};
  }catch(error){db.exec('ROLLBACK');throw error;}
}
