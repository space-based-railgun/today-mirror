import {PulsePanel} from '../components/Pilot'
import { useEffect, useState } from 'react'
import type { ReportData, UsagePeriod, UsageReport } from '../../../../shared/types'
import { dateKey, shiftDate, weekStart } from '../../../../shared/usage'
import { api } from '../api'
import { UsageBoard } from '../components/UsageBoard'
import { ReportGuide } from '../components/ReportGuide'
import type {DeskRequest} from '../../../../shared/brief'
import '../styles/usage.css'
import '../styles/report-guide.css'

export function ReportPage({initialDay,plan}:{initialDay?:string;plan:(r:DeskRequest)=>void}){
  const [mode,setMode] = useState<UsagePeriod>('day')
  const [day,setDay] = useState(()=>initialDay??dateKey(new Date()))
  const [today,setToday] = useState(()=>dateKey(new Date()))
  const [usage,setUsage] = useState<UsageReport | null>(null)
  const [report,setReport] = useState<ReportData | null>(null)
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  const [version,refresh] = useState(0)
  const week = mode === 'week'
  const start = week ? weekStart(day) : day
  const current = start === (week ? weekStart(today) : today)
  const title = week ? start + ' — ' + shiftDate(start,6) : day + '　星期' + '日一二三四五六'[new Date(day+'T12:00:00').getDay()]

  function go(d:string, m:UsagePeriod = mode) {
    if (busy || d < '1900-01-01' || d > today || shiftDate(d,0) !== d) return
    setUsage(null)
    setReport(null)
    setStatus('')
    setDay(d)
    setMode(m)
    refresh(v=>v+1)
  }
  useEffect(()=>{
    let live = true
    const load = async () => {
      try {
        const [u,doc] = await Promise.all([api.usageReport(day,mode), week ? null : api.getReport(day)])
        if(live){setUsage(u);setReport(doc)}
      } catch(e){ if(live) setStatus('读取报告失败，'+String(e)) }
    }
    void load()
    const tick = () => {
      if(document.hidden || busy) return
      const next=dateKey(new Date())
      if (next !== today) {
        setToday(next)
        if(current) { setDay(next); setReport(null); setUsage(null); setStatus('') }
      } else if(current) void load()
    }
    const timer=setInterval(tick,60000)
    document.addEventListener('visibilitychange',tick)
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',tick)}
  },[day,mode,week,current,today,version,busy])

  async function run(action:'generate'|'md'|'pdf'){
    setBusy(true)
    setStatus('')
    try {
      if(action === 'generate') {
        await api.generateReport(day)
        setStatus('日报已更新')
      } else {
        const file = await (week ? api.exportWeek(day,action) : api.exportReport(day,action))
        setStatus('已导出到 '+file)
      }
    } catch(e){setStatus('处理失败，'+String(e))}
    finally {setBusy(false)}
  }
  const allowExport = week ? !!(usage?.recorded || usage?.tasks.total || usage?.energy) : !!report
  const archives = [...new Set((usage?.archiveDates ?? []).map(d=>week ? weekStart(d) : d))]
  return <div className="view-scroll" key={mode+day}>
    <div className="report-page use-page">
      <div className="use-toolbar">
        <div className="use-toggle">
          <button disabled={busy} aria-pressed={!week} onClick={()=>go(day,'day')}>日报</button>
          <button disabled={busy} aria-pressed={week} onClick={()=>go(day,'week')}>周报</button>
        </div>
        <button aria-label={week?'上一周':'前一天'} disabled={busy || start <= '1900-01-01'} onClick={()=>go(shiftDate(start,week?-7:-1))}>‹</button>
        <label className="use-date">{title}
          <input type="date" aria-label="选择日期" disabled={busy} min="1900-01-01" max={today} value={day} onChange={e=>go(e.target.value)} />
        </label>
        <button aria-label={week?'下一周':'后一天'} disabled={busy||current} onClick={()=>go(shiftDate(start,week?7:1))}>›</button>
        <button disabled={busy} onClick={()=>go(today)}>{week?'本周':'今天'}</button>
        {!!archives.length && <select className="use-archive" aria-label="查看历史档案" value="" disabled={busy}
          onChange={e=>go(e.target.value)}>
          <option value="" disabled>{week?'历史周报':'历史日报'}</option>
          {archives.map(d=><option key={d} value={d}>{d}{week?' 至 '+shiftDate(d,6):''}</option>)}
        </select>}
        <div style={{flex:1}}/>
        {!week && <button className="primary" disabled={busy||!usage||!!usage?.total.legacy} onClick={()=>void run('generate')}>{report?'重新生成':'生成日报'}</button>}
        <button disabled={busy||!allowExport} onClick={()=>void run('md')}>导出 Markdown</button>
        <button disabled={busy||!allowExport} onClick={()=>void run('pdf')}>导出 PDF</button>
      </div>
      {(status || busy) && <div role="status" className="use-status">{busy?'正在处理…':status}</div>}
      {usage&&<ReportGuide r={usage} plan={plan}/>}
      {usage&&<PulsePanel r={usage} plan={plan}/>}
      {usage ? <UsageBoard key={mode+day} r={usage} open={d=>go(d,'day')}/> :
        !status && <div className="use-empty">正在读取用时…</div>}
      {week && usage && <div className="use-muted">周一至周日为一周。每周日 21:00 起，今日镜运行时会自动导出当周的 Markdown 总结。</div>}
      {!week && usage && (report ? <>
        <div className="glass report-hero">
          <div className="r-date">日报档案 · 生成于 {new Date(report.createdAt).toLocaleString('zh-CN')}</div>
          <div className="r-one">{report.oneLiner}</div>
          <div className="use-muted">{!report.usageSnapshot ? '下方内容和日报导出保留生成时的原文，可能包含系统用时。请以上方重新统计的结果为准。' :
            '上方统计随记录更新。导出使用已生成的日报，需同步最新数据时请点「重新生成」。'}</div>
        </div>
        {report.sections.filter(s=>!['comparison','guidance'].includes(s.key)).map(s=>
          <details className="glass report-section" key={s.key} open={s.key==='top'||s.key==='tasks'}>
            <summary>{s.title}{!!s.items?.length&&<small>　{ s.items.length } 项</small>}</summary>
            {s.text && <div className="sec-text">{s.text}</div>}
            {s.type!=='text' && s.items?.map((it,i)=><div className="sec-item" key={i}>
              <span className="l">{it.label}</span>
              {it.value && <span className="v">{it.value}</span>}
              {it.sub && <span className="s" title={it.sub}>{it.sub}</span>}
            </div>)}
            {!s.text && !s.items?.length && <div className="sec-text">暂无内容</div>}
          </details>)}
      </> : <div className="use-muted">此日还没有日报档案。点击「生成日报」可查看详细时间线、任务和建议，并导出报告。</div>)}
    </div>
  </div>
}
