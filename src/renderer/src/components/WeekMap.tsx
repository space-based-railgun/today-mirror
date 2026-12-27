import {useState} from 'react'
import type {UsageReport} from '../../../../shared/types'
import {duration} from '../../../../shared/usage'
import {hourLabel} from '../../../../shared/guidance'

export function WeekMap({r,open}:{r:UsageReport;open:(day:string)=>void}){
  const [peek,hover]=useState('')
  const rows=r.slots.map(s=>({
    date:s.date,active:s.current?.active,
    values:Array.from({length:24},(_,h)=>s.current&&!s.current.legacy?s.current.hours[h]??null:null)
  }))
  const hours=Array.from({length:24},(_,h)=>rows.reduce((sum,d)=>sum+(d.values[h]??0),0))
  const peak=Math.max(...hours)
  const hour=hours.indexOf(peak)
  if(!peak)return null
  return <section className="glass week-map">
    <div className="desk-line"><h3>一周活跃时段</h3><small>{peek||'累计最活跃　'+hourLabel(hour)+'–'+hourLabel(hour+1)+' · '+duration(peak)}</small></div>
    <div className="week-matrix" onMouseLeave={()=>hover('')}>
      <div><span/>{hours.map((_,i)=><small key={i}>{i%3===0?String(i).padStart(2,'0'):''}</small>)}<span/></div>
      {rows.map((row,i)=>{
        const future=row.date>r.until
        const label='周'+'一二三四五六日'[i]
        return <button key={row.date} disabled={future} onClick={()=>open(row.date)}
          aria-label={label+' '+row.date+(future?' 尚未到来':' 查看日报')}
          onFocus={()=>hover(row.date+'　点击查看日报')} onBlur={()=>hover('')}>
          <span>{label}</span>
          {row.values.map((n,h)=>{
            const state=future||(row.date===r.until&&r.asOf&&h>Number(r.asOf.slice(0,2)))?'尚未到来':n===null?'无分时记录':duration(n)
            const hint=row.date.slice(5)+'　'+hourLabel(h)+'–'+hourLabel(h+1)+'　'+state
            return <i key={h} onMouseEnter={()=>hover(hint)} title={hint} data-level={n===null?0:n===0?1:n<=15?2:n<=30?3:n<=45?4:5}/>
          })}
          <span>{row.active===undefined?'—':duration(row.active)}</span>
        </button>
      })}
    </div>
    <footer>移入查看每小时用时，点击一行打开日报<span/>无记录 <i data-level="0"/> 少 {[1,2,3,4,5].map(n=><i key={n} data-level={n}/>)} 多</footer>
  </section>
}
