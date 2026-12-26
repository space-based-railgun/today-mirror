import type {UsageReport,UsageTotals} from './types'
import {change,duration,usageAppName} from './usage'

export function share(t:UsageTotals){
  if(t.legacy||t.active<=0||t.focus<0||t.focus>t.active)return null
  return Math.round(t.focus*100/t.active)
}
export function hourLabel(h:number){return String(h).padStart(2,'0')+':00'}
export function guidance(r:UsageReport){
  const t=r.total
  const days=r.slots.flatMap(s=>s.current&&!s.current.legacy?[s.current]:[])
  const byHour=Array.from({length:24},(_,h)=>days.reduce((n,d)=>n+(d.hours[h]??0),0))
  const peak=byHour.indexOf(Math.max(...byHour))
  const longest=days.flatMap(d=>d.segments??[]).sort((a,b)=>b.minutes-a.minutes)[0]
  const ratio=share(t)
  const rate=!t.legacy&&t.active>=60?Math.round(t.switches*60/t.active):null
  const a=r.paired&&share(r.paired.current),b=r.paired&&share(r.paired.prior)
  const delta=ratio!==null&&a!==null&&b!==null&&r.paired?.count===r.recorded?a-b:null
  const left=Math.max(0,r.tasks.total-r.tasks.done)
  const app=t.apps[0]
  const when=longest?new Date(longest.start).getHours():peak
  const preferred=!t.legacy&&when>=9&&when<18&&when!==12&&byHour[when]>=15?hourLabel(when):''
  const label=r.mode==='week'?'本周':'当日'
  let title='',fact='',tip='',task='',minutes=25
  if(!r.recorded||!t.active){
    title=left?'还有 '+left+' 项任务待处理':'暂时没有可分析的活跃时间'
    fact=r.tasks.total?'已完成 '+r.tasks.done+' / '+r.tasks.total+' 项。':'前台应用记录不足，暂不判断专注情况。'
    tip=left?'用 10 分钟选出最重要的一项，写下第一步。':'需要用时分析时，可在采集管理中查看应用使用记录的开关。'
    if(left){task='整理待办，明确第一步';minutes=10}
  }else if(t.legacy){
    title='旧档案仅保留了部分用时'
    fact=app?'已知用时最多的是 '+usageAppName(app.app)+'，约 '+duration(app.minutes)+'。':'只统计可核实的应用记录。'
    tip='缺少连续记录，暂不计算专注占比和切换频率。'
  }else if(t.active<25){
    title='再积累一些记录后看专注趋势'
    fact=label+'活跃 '+duration(t.active)+'，还不足一个 25 分钟的专注时段。'
    tip='先选一件有明确结果的事，留出一段连续时间。'
    task='专注完成一件重要的事'
  }else if(rate!==null&&rate>=15){
    title='试着把零散处理的事情集中起来'
    fact='每活跃小时切换约 '+rate+' 次应用，共 '+t.switches+' 次。'
    tip='挑一件重要任务，留出 25 分钟。消息和邮件放到这段时间结束后统一处理。'
    task='专注处理首要任务，结束后统一看消息'
  }else if(delta!==null&&delta<=-10){
    title='专注占比较同期下降 '+(-delta)+' 个百分点'
    fact='从 '+b+'% 降至 '+a+'%，累计专注 '+duration(t.focus)+'。'
    tip='先留出 25 分钟完成最重要的一步，再处理临时事项。'
    task='专注推进首要任务'
  }else if(!t.focus){
    title='还没有连续 25 分钟的单应用记录'
    fact='已活跃 '+duration(t.active)+'。跨应用协作也可能需要专注。'
    tip='如果有适合独立完成的任务，试着为它单独留出 25 分钟。'
    task='安排一段不被打断的时间'
  }else if(longest){
    const d=new Date(longest.start)
    title='最长连续专注 '+duration(longest.minutes)
    fact=(r.mode==='week'?(d.getMonth()+1)+' 月 '+d.getDate()+' 日 ':'')+d.toTimeString().slice(0,5)+' 开始，持续使用 '+usageAppName(longest.app)+'。'
    tip=preferred?'试着在相近时段安排重点任务，结束后记录进展。':'下次把最重要的任务放在一段连续空档里，结束后记录进展。'
    task='集中推进重点任务并记录进展'
  }else{
    title='累计专注 '+duration(t.focus)
    fact=byHour[peak]>0?hourLabel(peak)+' 至 '+hourLabel(peak+1)+' 活跃最多，累计 '+duration(byHour[peak])+'。':'已记录 '+duration(t.active)+' 活跃时间。'
    tip='挑一项需要连续思考的任务，预留 25 分钟后再检查进度。'
    task='专注推进重点任务'
  }
  return {title,fact,tip,task,minutes,preferred,ratio,delta,rate,peak,byHour}
}

export function guidanceLines(r:UsageReport){
  const g=guidance(r)
  const details=[g.ratio===null?'':'专注占比 '+g.ratio+'%',g.rate===null?'':'每活跃小时约切换 '+g.rate+' 次'].filter(Boolean)
  return [g.title,g.fact,...(details.length?[details.join(' · ')]:[]),g.tip]
}

export function hourDiff(now:number|null,before:number|null){
  if(now===null||before===null)return '该时段缺少可比记录'
  return '比前一天同期'+change(now,before)
}
