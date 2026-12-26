import type {UsageReport} from '../../../../shared/types'
import type {DeskRequest} from '../../../../shared/brief'
import {guidance} from '../../../../shared/guidance'
import {dateKey,shiftDate,duration,usageAppName} from '../../../../shared/usage'

export function ReportGuide({r,plan}:{r:UsageReport;plan:(p:DeskRequest)=>void}){
  const g=guidance(r)
  const ratio=g.ratio
  const prev=r.mode==='week'?'上周同期':'前一天同期'
  const change=g.delta===null?'':g.delta===0?'与'+prev+'持平':'比'+prev+(g.delta>0?'高 ':'低 ')+Math.abs(g.delta)+' 个百分点'
  const arrange=()=>{
    const day=shiftDate(dateKey(new Date()),1)
    plan({drafts:[{day,hm:g.preferred,minutes:g.minutes,title:g.task,lead:0,quote:r.start+' 报告建议 · '+g.tip}],
      fit:!g.preferred,notice:'根据 '+r.start+' 的记录拟定，目标日期为明天 '+day+'。请检查时间和任务内容后确认。'})
  }
  return <section className="glass report-guide">
    {ratio!==null&&<div className="report-ring" title="同一应用连续使用满 25 分钟的累计时长，占全部活跃时间的比例">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="44" stroke="#37494d"/>
        <circle cx="50" cy="50" r="44" pathLength="100" stroke="var(--cyan)" strokeDasharray={ratio+' 100'} transform="rotate(-90 50 50)"/>
      </svg>
      <div><b>{ratio}%</b><span>专注占比</span></div>
    </div>}
    <div className="guide-main">
      <small>{r.mode==='day'?'当日观察':'本周观察'}{change&&'　·　'+change}</small>
      <h2>{g.title}</h2>
      <p>{g.fact}{g.rate!==null&&g.rate>0&&g.rate<15?' 每活跃小时约切换 '+g.rate+' 次应用。':''}</p>
    </div>
    <div className="guide-next">
      <small>{g.task?'下一步建议':'关于记录'}</small>
      <p>{g.tip}</p>
      {g.task&&<button className="jump" onClick={arrange}>预览明天{g.preferred?' '+g.preferred:''} 的安排 · {g.minutes} 分钟 →</button>}
    </div>
  </section>
}

export function AppMix({r}:{r:UsageReport}){
  const top=r.total.apps.slice(0,3)
  if(!top.length||!r.total.active)return null
  const rest=Math.max(0,r.total.active-top.reduce((n,a)=>n+a.minutes,0))
  const groups=top.map(a=>({label:usageAppName(a.app),minutes:a.minutes}))
  if(rest)groups.push({label:'其他',minutes:rest})
  const total=groups.reduce((n,g)=>n+g.minutes,0)
  return <div className="app-mix">
    <div>{groups.map((g,i)=><i key={i} style={{flex:g.minutes}} title={g.label+' · '+duration(g.minutes)}/>)}</div>
    <div>{groups.map((g,i)=><span key={i} title={g.label}>{g.label} {Math.round(100*g.minutes/total)}%</span>)}</div>
  </div>
}
