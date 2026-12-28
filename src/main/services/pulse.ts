import {dateKey,shiftDate,weekStart} from '../../../shared/usage'
import type {Pulse} from '../../../shared/pilot'
import {measureUsage} from './activity'
import {archivedUsage} from './history'
import {getUsageSamples,reportHead,getProfile,listTasks} from './store'
import {setImmediate as yieldUI} from 'node:timers/promises'

export async function pulse(end:string,span:1|7):Promise<Pulse>{
  const now=new Date(),today=dateKey(now)
  if(typeof end!=='string'||!/^\d{4}-\d\d-\d\d$/.test(end)||end>today||shiftDate(end,0)!==end||![1,7].includes(span))throw Error('日期无效')
  const start=span===1?end:weekStart(end)
  const profiles=new Map(getProfile()?.days.map(d=>[d.date,d]))
  const r:Pulse={trend:[],peak:null,samples:0,last:'',apps:[],planned:0,done:0,study:0,accepted:0,minutes:0,subjects:[],streak:0}
  const hours=Array<number>(24).fill(0),apps=new Map<string,number>()
  const counts=Array<number>(24).fill(0)
  for(let i=29;i>=0;i--){
    await yieldUI()
    const date=shiftDate(end,-i),cutoff=date===today?+now:new Date(shiftDate(date,1)+'T00:00:00').getTime()
    const raw=getUsageSamples(date,cutoff)
    const u=raw.length&&raw.every(s=>s.idle!=null)?measureUsage(raw,cutoff):
      date<today?archivedUsage(profiles.get(date),reportHead(date)):null
    r.trend.push({date,active:u&&!u.legacy?u.active:null,focus:u&&!u.legacy?u.focus:null})
    if(u&&!u.legacy){
      const seen=new Set<number>()
      for(const seg of u.segments??[]){
        const h=new Date(seg.start).getHours()
        if(h>=8&&h<=21&&seg.minutes>=10){hours[h]+=seg.minutes;seen.add(h)}
      }
      for(const h of seen)counts[h]++
      if(i>0&&i<=7&&u.apps.length)r.last=[...(u.segments??[])].sort((a,b)=>b.end-a.end)[0]?.app??u.apps[0].app
      if(date>=start){
        for(const a of u.apps)apps.set(a.app,(apps.get(a.app)||0)+a.minutes)
        r.streak=Math.max(r.streak,...(u.segments??[]).map(s=>s.minutes))
      }
    }
    if(i<7){
      const rows=listTasks(date).filter(t=>t.status!=='dismissed')
      if(date>=start){
        r.planned+=rows.length
        r.done+=rows.filter(t=>t.status==='done').length
      }
      for(const t of rows.filter(t=>t.source==='zhiyuan')){
        r.study++
        if(t.subject&&!r.subjects.includes(t.subject))r.subjects.push(t.subject)
        if(t.evidenceSentAt){r.accepted++;r.minutes+=t.evidenceMinutes||0}
      }
    }
  }
  r.apps=[...apps].sort((a,b)=>b[1]-a[1])
  const h=hours.reduce((best,v,i)=>counts[i]>=3&&v>(hours[best]||0)?i:best,-1)
  if(h>=0){r.peak=h;r.samples=counts[h]}
  return r
}
