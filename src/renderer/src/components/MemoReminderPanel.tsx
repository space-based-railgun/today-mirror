import { useState } from 'react'
import type { Memo, MemoReminder, ReminderLevel, RepeatRule } from '../../../../shared/types'
import { describeNextAt, describeRepeat, firstOccurrence, nextOccurrence, dateKey } from '../../../../shared/recurrence'

import {parseWhen} from '../../../../shared/agenda'
import {shiftDate} from '../../../../shared/usage'
type Frequency = RepeatRule['kind']
const WEEK = ['日', '一', '二', '三', '四', '五', '六']
const LEVELS: Array<[ReminderLevel, string]> = [
  ['normal', '轻提醒（静默卡片）'],
  ['important', '重要（响铃 + 醒目卡片）'],
  ['urgent', '紧急（响铃 + 窗口/托盘闪烁）']
]

function defaultRule(kind: Frequency, anchor:string): RepeatRule {
  const first=new Date(anchor+'T12:00:00')
  switch (kind) {
    case 'daily': return { kind, interval: 1, anchor }
    case 'weekdays': return { kind, anchor }
    case 'weekly': return { kind, days: [first.getDay()], anchor }
    case 'monthly': return { kind, day: first.getDate(), anchor }
    case 'yearly': return { kind, month: first.getMonth() + 1, day: first.getDate(), anchor }
    case 'none': return {kind,date:anchor}
  }
}

export function MemoReminderPanel({ memo, save, close }: {
  memo: Memo
  save: (reminder?: MemoReminder) => void
  close: () => void
}) {
  const existing = memo.reminder
  const [initial]=useState(()=>parseWhen(memo.body||memo.title,new Date(memo.capture?.ts??Date.now())))
  const [hm, setHm] = useState(existing?.hm || initial.hm || '09:00')
  const [rule, setRule] = useState<RepeatRule>(existing?.repeat ?? {kind:'none',date:initial.day===dateKey(new Date())&&!initial.hm&&new Date().getHours()>=9?shiftDate(initial.day,1):initial.day})
  const [level, setLevel] = useState<ReminderLevel>(existing?.level ?? 'important')
  const nextAt = firstOccurrence(rule, hm)

  const preview:number[]=[]
  for(let ts=nextAt;ts&&preview.length<3;ts=nextOccurrence(rule,new Date(ts),hm))preview.push(ts)
  const changeKind = (kind: Frequency) => {
    const date=(rule.kind==='none'?rule.date:rule.anchor)||''
    setRule(defaultRule(kind,date>dateKey(new Date())?date:dateKey(new Date())))
  }
  const patch = (r: RepeatRule) => setRule(r)

  return <form className="memo-inline memo-reminder-panel" onSubmit={e => {
    e.preventDefault()
    if (!/^\d{2}:\d{2}$/.test(hm) || !nextAt) return
    const fresh=firstOccurrence(rule,hm)
    if(fresh)save({ hm, repeat: rule, nextAt:fresh, level })
  }}>
    <div className="memo-reminder-head">
      <strong>备忘录提醒</strong>
      <small>到点在本机提醒，不上传云端</small>
      <button type="button" className="jump" onClick={close}>关闭</button>
    </div>
    <div className="memo-reminder-grid">
      <label>提醒时间<input type="time" value={hm} onChange={e => setHm(e.target.value)} /></label>
      <label>重复频率<select value={rule.kind} onChange={e => changeKind(e.target.value as Frequency)}>
        <option value="none">仅提醒一次</option>
        <option value="daily">每天 / 每 N 天</option>
        <option value="weekdays">周一至周五</option>
        <option value="weekly">每周指定日</option>
        <option value="monthly">每月</option>
        <option value="yearly">每年</option>
      </select></label>
      <label>提示力度<select value={level} onChange={e => setLevel(e.target.value as ReminderLevel)}>
        {LEVELS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
    </div>
    {rule.kind==='none'&&<div className="memo-reminder-sub">
      <label>提醒日期 <input aria-label="提醒日期" type="date" min={dateKey(new Date())} value={rule.date??''} onChange={e=>patch({...rule,date:e.target.value})}/></label>
      {[0,1,2].map((n,i)=><button type="button" key={n} onClick={()=>patch({...rule,date:shiftDate(dateKey(new Date()),n)})}>{['今天','明天','后天'][i]}</button>)}
    </div>}
    {rule.kind!=='none'&&<div className="memo-reminder-sub">
      <label>起始日 <input type="date" required value={rule.anchor??dateKey(new Date())} onChange={e=>patch({...rule,anchor:e.target.value})}/></label>
    </div>}
    {rule.kind === 'daily' && <div className="memo-reminder-sub">
      <span>每隔</span>
      <input type="number" min={1} max={365} value={rule.interval}
        onChange={e => patch({ ...rule, interval: Math.max(1, Math.min(365, Number(e.target.value) || 1)), anchor: rule.anchor ?? dateKey(new Date()) })} />
      <span>天</span>
    </div>}
    {rule.kind === 'weekly' && <div className="memo-reminder-sub weekdays">
      {WEEK.map((label, i) => <button type="button" key={i} aria-pressed={rule.days.includes(i)}
        onClick={() => {
          const days = rule.days.includes(i) ? rule.days.filter(d => d !== i) : [...rule.days, i]
          patch({ ...rule, days })
        }}>周{label}</button>)}
    </div>}
    {rule.kind === 'monthly' && <div className="memo-reminder-sub">
      <label><input type="radio" name="monthly-day" checked={rule.day === 'last'} onChange={() => patch({ ...rule, day: 'last' })} /> 每月最后一天</label>
      <label><input type="radio" name="monthly-day" checked={rule.day !== 'last'} onChange={() => patch({ ...rule, day: new Date().getDate() })} /> 每月
        <input type="number" min={1} max={31} value={rule.day === 'last' ? 1 : rule.day}
          onChange={e => patch({ ...rule, day: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })} /> 号</label>
    </div>}
    {rule.kind === 'yearly' && <div className="memo-reminder-sub">
      <input type="number" min={1} max={12} value={rule.month}
        onChange={e => patch({ ...rule, month: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })} /> 月
      <input type="number" min={1} max={31} value={rule.day}
        onChange={e => patch({ ...rule, day: Math.max(1, Math.min(31, Number(e.target.value) || 1)) })} /> 日
    </div>}
    {preview.length>1&&<div className="alarm-preview">接下来三次　{preview.map(t=>new Date(t).toLocaleDateString('zh-CN',{month:'numeric',day:'numeric',weekday:'short'})).join('　·　')}</div>}
    <div className="memo-reminder-foot">
      <small>{nextAt ? `下次提醒：${describeNextAt(nextAt)} · ${describeRepeat(rule)}` : rule.kind==='weekly'?'请至少选择一天':'请选择未来的日期和时间'}</small>
      <span className="memo-reminder-actions">
        {existing && <button type="button" className="danger" onClick={() => save(undefined)}>关闭提醒</button>}
        <button type="submit" className="primary" disabled={!nextAt||!((memo.title+memo.body).trim())}>保存提醒</button>
      </span>
    </div>
  </form>
}
