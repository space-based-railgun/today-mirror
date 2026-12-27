import { useState } from 'react'
import {AppMix} from './ReportGuide'
import {WeekMap} from './WeekMap'
import {hourDiff} from '../../../../shared/guidance'
import type { UsageReport } from '../../../../shared/types'
import { appDiff, compareText, coverage, duration, usageAppName } from '../../../../shared/usage'

const weekdays = ['周一','周二','周三','周四','周五','周六','周日']
const display = (n: number | null) => n === null ? '无记录' : duration(n)

function UsageBars({r, open}: {r: UsageReport; open: (date: string) => void}) {
  const week = r.mode === 'week'
  const [hover, setHover] = useState<number | null>(null)
  const [chosen, choose] = useState<number|null>(null)
  const values = week ? r.slots.map((s,i) => ({
    label: weekdays[i], name: s.date.slice(5) + ' ' + weekdays[i],
    now: s.current?.active ?? null, before: s.prior?.active ?? null,
    future: s.date > r.until
  })) : Array.from({length: 24}, (_,i) => ({
    label: i%3 === 0 ? String(i).padStart(2,'0') : '', name: i + ':00–' + (i+1) + ':00',
    now: r.slots[0].current?.hours[i] ?? null, before: r.slots[0].prior?.hours[i] ?? r.priorHours?.[i] ?? null,
    future: !!r.asOf && i > Number(r.asOf.slice(0,2))
  }))
  const max = Math.max(1,...values.flatMap(v => [v.now ?? 0, v.before ?? 0]))
  const step = max <= 60 ? Math.max(5, Math.ceil(max/15)*5) :
    max <= 180 ? Math.ceil(max/45)*15 : Math.ceil(max/180)*60
  const period = week ? (r.asOf ? ['本周','上周'] : ['所选周','前一周']) : ['当日','前一天']
  const scale = (v:number) => v === 0 ? '0' : v%60 ? v+'分' : (v/60)+'时'
  const hint = (v: typeof values[number]) => v.name + (v.future ? ' · 尚未到来' :
    '　' + period[0] + ' ' + display(v.now) + '　' + period[1] + ' ' + display(v.before))
  const hour=week?null:values[chosen??values.reduce((a,v,i)=>(v.now??-1)>(values[a].now??-1)?i:a,0)]
  return <div className="use-chart">
    <div className="use-row">
      <h3>{week ? '每日活跃' : '分时活跃'}</h3>
      <div className="use-legend"><i />{period[0]}<i />{period[1]}</div>
      <span className="use-tip">{hover === null ? (week ? '点选柱形查看当天' : '点选时段查看用时差异') : hint(values[hover])}</span>
    </div>
    <div className={'use-plot ' + (week ? 'seven' : 'hours')} onMouseLeave={() => setHover(null)}>
      {[3,2,1,0].map(v => <div key={v} className="use-grid" style={{bottom:(v*100/3)+'%'}}><span>{scale(v*step)}</span></div>)}
      {values.map((v,i) => {
        const bars = <>
          {[v.now, v.before].map((n,k) => <i key={k} style={{height: n ? Math.max(1.2,n/(step*3)*100)+'%' : 0}} />)}
          {v.now === null && v.before === null && week && <small>{v.future ? '待记录' : '无记录'}</small>}
          <span>{v.label}</span>
        </>
        const props = {className:'use-pair', 'aria-label':hint(v), onMouseEnter:()=>setHover(i)}
        return week
          ? <button {...props} key={i} disabled={v.future} onFocus={()=>setHover(i)} onBlur={()=>setHover(null)}
              onClick={()=>open(r.slots[i].date)}>{bars}</button>
          : <button {...props} key={i} disabled={v.future} aria-pressed={hour===v} onClick={()=>choose(i)}
              onFocus={()=>setHover(i)} onBlur={()=>setHover(null)}>{bars}</button>
      })}
    </div>
    {hour&&<div className="report-hour">
      <b>{chosen===null&&hour.now?'活跃高峰':'选中时段'}　{hour.name}</b>
      <span>当日 {display(hour.now)}</span><span>前一天 {display(hour.before)}</span>
      <small>{hourDiff(hour.now,hour.before)}</small>
    </div>}
    {r.priorHours&&<small className="use-muted">前一天来自历史日报，仅对比已结束的整小时，未计入全天差值。</small>}
  </div>
}

export function UsageBoard({r,open}: {r: UsageReport; open: (date: string) => void}) {
  const week = r.mode === 'week'
  const t = r.total
  const [more, setMore] = useState(false)
  const rate = r.tasks.total ? Math.round(100*r.tasks.done/r.tasks.total) : null
  return <>
    <section className="glass use-board">
      <div className="use-overview">
        <div>
          <span>{week ? '周累计活跃' : '当日活跃时间'}{t.legacy && ' · 估算'}</span>
          <strong>{r.recorded ? duration(t.active) : '暂无记录'}</strong>
          <b>{compareText(r,'active')}</b>
        </div>
        <div><span>连续专注</span><strong>{r.recorded && (!t.legacy || t.focus) ? duration(t.focus) : '—'}</strong><b>{compareText(r,'focus')}</b></div>
        <div><span>应用切换</span><strong>{r.recorded && !t.legacy ? t.switches + ' 次' : '—'}</strong><b>{compareText(r,'switches')}</b></div>
        <div><span>任务完成率</span><strong>{rate === null ? '—' : rate + '%'}</strong>
          <b>{rate === null ? '暂无任务' : '已完成 ' + r.tasks.done + ' / ' + r.tasks.total + ' 项'}</b></div>
      </div>
      <div className="use-note">{coverage(r)}
        {!!r.recorded && week && <span>日均活跃 {duration(Math.round(t.active/r.recorded))}</span>}
        {r.energy && <span>耗电约 {r.energy.wh.toFixed(2)} Wh（{r.energy.days} 天）</span>}
        {r.asOf && <span>截至 {r.until.slice(5)} {r.asOf}</span>}
      </div>
      {!week && t.legacy ? <div className="use-empty">旧日报只保留了部分应用用时，无法还原每小时的分布。可在周报中查看每日对比。</div> :
        r.recorded || r.slots.some(s=>s.prior) ? <UsageBars r={r} open={open}/> :
        <div className="use-empty">有前台应用记录后，这里会显示{week ? '每天' : '每小时'}的用时对比。缺少记录的日期不计入平均值。</div>}
    </section>
    {week&&<WeekMap r={r} open={open}/>}
    <div className="use-lower">
      <section className="glass use-card">
        <div className="use-row"><h3>应用用时</h3><span className="use-tip">{week ? '较上周同期' : '较前一天同期'}</span></div>
        <AppMix r={r}/>
        {!t.apps.length && <div className="use-muted">暂无可统计的应用用时</div>}
        {t.apps.slice(0,more ? undefined : 5).map((a,i)=><div key={a.app} className="use-app">
          <em>{String(i+1).padStart(2,'0')}</em>
          <div><div className="use-row"><span>{usageAppName(a.app)}</span><b>{duration(a.minutes)}</b></div>
            <div className="use-track"><i style={{width:100*a.minutes/t.apps[0].minutes+'%'}}/></div>
          </div>
          <small>{appDiff(r,a.app)}</small>
        </div>)}
        {t.apps.length > 5 && <button className="use-more" onClick={()=>setMore(!more)}>{more ? '收起' : '查看全部 '+t.apps.length+' 个应用'}</button>}
      </section>
      <section className="glass use-card">
        <h3>{week ? '一周回顾' : '用时回顾'}</h3>
        {r.insights.length ? r.insights.map((line,i)=><p className="use-insight" key={i}>{line}</p>) :
          <div className="use-muted">记录积累后，会显示高峰时段和用时变化。</div>}
        <div className="use-help">同一应用连续使用满 25 分钟计为专注。系统界面、资源管理器、屏保、锁屏、休眠和空闲时段不计时。
          {r.legacy && <p>旧档案仅统计能识别的非系统应用。变化只比较双方都有同类记录的日期。</p>}
        </div>
      </section>
    </div>
  </>
}
