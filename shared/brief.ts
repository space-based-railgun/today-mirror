import type {TaskItem,AgendaDraft,Memo,UsageReport} from './types'
import {dateKey,shiftDate,duration,usageAppName,change} from './usage'
import {asDraft,at,hmOf,overlaps,parseWhen,validate} from './agenda'

export type DeskRequest={drafts:AgendaDraft[];notice:string;fit?:boolean}
export type Frequency='daily'|'workday'|'weekly'
export const frequencyNames={daily:'每天',workday:'周一至周五',weekly:'每周'}
const workday=(day:string)=>![0,6].includes(new Date(day+'T12:00:00').getDay())
export function repeating(d:AgendaDraft,frequency:Frequency,count:number){
  if(d.id!==undefined||!d.day||!Number.isFinite(at(d.day,''))||!Number.isInteger(count)||count<2||count>12)return []
  const rows:AgendaDraft[]=[]
  let day=d.day
  for(let i=0;i<36&&rows.length<count;i++){
    if(frequency!=='workday'||workday(day)){
      const title=d.title.replace(/^每(?:天|日|个工作日|工作日|周[一二三四五六日天]?)/,'').trim()||d.title
      rows.push({...d,day,title,warning:d.warning?.startsWith('本次只安排')?'':d.warning})
    }
    day=shiftDate(day,frequency==='weekly'?7:1)
  }
  return rows
}

export function candidateDraft(m:Memo,now:Date):AgendaDraft{
  const base=new Date(m.capture?.ts??m.updatedAt)
  const original=m.body.trim()||m.title
  const d=parseWhen(original,base)
  if(!/今天|今晚|今日|明天|明早|明晚|后天|星期|周|礼拜|(?:分钟|小时|天|日|个月|月)\s*以?后|\d+[-月/]\d+/.test(original))d.day=dateKey(now)
  if(!d.hm)d.lead=0
  if(/[。；;\n].+\S/.test(original))d.warning='可能含多个事项，请核对原文并拆分'
  return {...d,memoId:m.id,quote:original.slice(0,400)}
}

export function byStart(a:TaskItem,b:TaskItem){
  return a.day.localeCompare(b.day)||(a.remindAt||'99').localeCompare(b.remindAt||'99')||a.id-b.id
}
export function dailyBoard(tasks:TaskItem[],now:Date){
  const day=dateKey(now),tomorrow=shiftDate(day,1)
  const open=tasks.filter(t=>t.status==='open').sort(byStart)
  const ended=(t:TaskItem)=>t.remindAt?at(t.day,t.remindAt)+(t.estMinutes??30)*60000<=now.getTime():t.day<day
  const late=open.filter(ended)
  const today=open.filter(t=>t.day===day||t.day<day&&!ended(t))
  const done=tasks.filter(t=>t.status==='done'&&!!t.doneAt&&dateKey(new Date(t.doneAt))===day)
  const future=open.filter(t=>t.day===tomorrow)
  const next=today.find(t=>t.remindAt&&!ended(t))
  const active=next&&at(next.day,next.remindAt!)<=now.getTime()
  const conflicts=new Set<number>()
  const soon=open.filter(t=>t.remindAt&&t.day>=shiftDate(day,-1)&&t.day<=shiftDate(day,2))
  for(let i=0;i<soon.length;i++)for(let j=i+1;j<soon.length;j++){
    const a=asDraft(soon[i]),b=asDraft(soon[j])
    if(at(b.day,b.hm)>=at(a.day,a.hm)+a.minutes*60000)break
    if(overlaps(a,b)){conflicts.add(a.id!);conflicts.add(b.id!)}
  }
  return {today,tomorrow:future,late,done,next,active,conflicts}
}

// Only fill unscheduled items. Preserve fixed appointments and reserve lunch plus five-minute buffers.
export function fillGaps(drafts:AgendaDraft[],tasks:TaskItem[],now:Date){
  const busy=tasks.filter(t=>t.status==='open'&&t.remindAt&&!drafts.some(d=>d.id===t.id)).map(asDraft)
  busy.push(...drafts.filter(d=>d.hm))
  const step=5*60000
  return drafts.map(d=>{
    if(d.hm||d.day<dateKey(now)||!Number.isFinite(at(d.day,''))||!(d.minutes>=1&&d.minutes<=1440))return d
    const begin=Math.max(at(d.day,'09:00'),Math.ceil((now.getTime()+step+d.lead*60000)/step)*step)
    for(let x=begin;x+d.minutes*60000<=at(d.day,'18:00');x+=step){
      const y=x+d.minutes*60000
      if(x<at(d.day,'13:00')&&y>at(d.day,'12:00'))continue
      if(busy.some(b=>x<at(b.day,b.hm)+b.minutes*60000+step&&y>at(b.day,b.hm)-step))continue
      const next={...d,hm:hmOf(new Date(x)),warning:'建议时间，可自行修改'}
      if(validate(next,now))continue
      busy.push(next)
      return next
    }
    return {...d,warning:'当天工作时段没有足够空档，可改期或保持未定时'}
  })
}

export function summarize(tasks:TaskItem[],reports:UsageReport[],now:Date,days:1|7){
  const today=dateKey(now),first=shiftDate(today,1-days),tomorrow=shiftDate(today,1)
  const title=days===1?today+' · 今日复盘':first+' 至 '+today+' · 七天回顾'
  const board=dailyBoard(tasks,now)
  const done=tasks.filter(t=>t.status==='done'&&!!t.doneAt&&dateKey(new Date(t.doneAt))>=first&&dateKey(new Date(t.doneAt))<=today)
    .sort((a,b)=>a.doneAt!-b.doneAt!)
  const slots=new Map(reports.flatMap(r=>r.slots.filter(s=>s.current&&s.date>=first&&s.date<=today).map(s=>[s.date,s.current!] as const)))
  const totals=new Map<string,number>()
  let minutes=0,focus=0
  const hours=Array<number>(24).fill(0)
  const pairs=new Map(reports.flatMap(r=>r.slots.filter(s=>s.current&&s.prior&&s.date>=first&&s.date<=today&&
    !!s.current.legacy===!!s.prior.legacy).map(s=>[s.date,{current:s.current!.active,prior:s.prior!.active}] as const)))
  const previous=[...pairs.values()].reduce((n,s)=>n+s.prior,0)
  const comparable=[...pairs.values()].reduce((n,s)=>n+s.current,0)
  for(const s of slots.values()){
    minutes+=s.active;focus+=s.focus
    s.hours?.forEach((v,i)=>{hours[i]+=v??0})
    for(const a of s.apps)totals.set(a.app,(totals.get(a.app)??0)+a.minutes)
  }
  const apps=[...totals].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([k,v])=>usageAppName(k)+' '+duration(Math.round(v)))
  const peak=hours.indexOf(Math.max(...hours))
  const legacy=[...slots.values()].some(s=>s.legacy)
  const usage=slots.size?[(legacy?'已知应用用时 ':'活跃 ')+duration(Math.round(minutes))+' · 有记录 '+slots.size+'/'+days+' 天',
    pairs.size?(days===1?'较上周同日同期':'与前七天对比（可比 '+pairs.size+' 天）')+' '+change(comparable,previous):'',
    focus&&!legacy?'累计专注 '+duration(Math.round(focus)):'',
    hours[peak]>0?'最活跃时段 '+String(peak).padStart(2,'0')+':00–'+String(peak+1).padStart(2,'0')+':00':'',
    apps.length?'主要应用　'+apps.join(' / '):''].filter(Boolean).join('\n'):'暂无可用的活跃时长记录'
  const line=(t:TaskItem)=>[t.day.slice(5),t.remindAt||'未定时',t.title].join('  ')
  const section=(label:string,rows:string[])=>label+'（'+rows.length+'）\n'+(rows.slice(0,30).map(v=>'• '+v).join('\n')||'暂无')+(rows.length>30?'\n另有 '+(rows.length-30)+' 项未展开':'')
  const remaining=[...board.late,...board.today.filter(t=>!board.late.includes(t))]
  return {title,body:[usage,section('已完成',done.map(t=>dateKey(new Date(t.doneAt!)).slice(5)+'  '+t.title)),
    section('截至现在待跟进',remaining.map(line)),section('明日安排',board.tomorrow.map(line))].join('\n\n')}
}
