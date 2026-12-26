// 规则版速答：没有 Ollama 本地模型时「问今日镜」的兜底（完全基于本机数据，模板生成，不联网）
import type { TaskItem } from '../../../shared/types'
import {dailyBoard} from '../../../shared/brief'
import {describeNextAt} from '../../../shared/recurrence'
import { agendaTasks, listMemos } from './store'
import { reminders } from './reminders'
import { usageReport } from './usage'
import { weatherNow } from './weather'
import { getNotifyDigest } from './notifications'
import { dateKey, duration, shiftDate, usageAppName } from '../../../shared/usage'

const hmNow = (now: Date): string => `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

function fmtTask(t: TaskItem, today: string): string {
  const when = t.day === today ? (t.remindAt ?? '待定') : `${t.day.slice(5)} ${t.remindAt ?? '待定'}`
  return `· ${when} ${t.title}`
}

function sumTasks(today: string): string {
  const open = agendaTasks().filter(t=>t.status==='open')
  const board=dailyBoard(open,new Date())
  const pending=board.today
  const late=board.late.filter(t=>t.day!==today)
  const parts: string[] = []
  if (pending.length) {
    parts.push(`今天还有 ${pending.length} 项没做：\n` + pending.slice(0, 8).map((t) => fmtTask(t, today)).join('\n'))
  } else {
    parts.push('今天没有未完成的安排。')
  }
  const overdue=board.late.filter(t=>t.day===today)
  if(overdue.length)parts.push('其中 '+overdue.length+' 项已经过点，仍待确认完成。')
  if (late.length) {
    parts.push(`另有 ${late.length} 项已逾期：\n` + late.slice(0, 4).map((t) => fmtTask(t, today)).join('\n') + '\n可在「今日安排」里改期或重新找空档。')
  }
  const week = open
    .filter((t) => t.day > today && t.day <= shiftDate(today, 7))
    .sort((a, b) => a.day.localeCompare(b.day))
  if (week.length) parts.push(`未来 7 天还有 ${week.length} 项：\n` + week.slice(0, 4).map((t) => fmtTask(t, today)).join('\n'))
  return parts.join('\n')
}

function sumTomorrow(today: string): string {
  const tomorrow = shiftDate(today, 1)
  const open = agendaTasks().filter((t) => t.status === 'open')
  const tm = open
    .filter((t) => t.day === tomorrow)
    .sort((a, b) => (a.remindAt ?? '99').localeCompare(b.remindAt ?? '99'))
  if (!tm.length) {
    const near = open
      .filter((t) => t.day > tomorrow && t.day <= shiftDate(today, 7))
      .sort((a, b) => a.day.localeCompare(b.day))
    return (
      `明天（${tomorrow}）还没有安排。` +
      (near.length ? `\n未来 7 天内有：\n${near.slice(0, 5).map((t) => fmtTask(t, today)).join('\n')}` : '')
    )
  }
  return `明天（${tomorrow}）有 ${tm.length} 项安排：\n` + tm.slice(0, 8).map((t) => fmtTask(t, today)).join('\n')
}

function sumUsage(q: string, today: string): string {
  const yesterday = /昨天|昨日/.test(q)
  const day = yesterday ? shiftDate(today, -1) : today
  const r = usageReport(day, 'day')
  const cur = r.slots[0]?.current
  const label = yesterday ? `昨天（${day.slice(5)}）` : '今天'
  if (!cur || cur.active <= 0) return `${label}还没有活跃记录（采集未运行或没有数据）。`
  const apps = cur.apps
    .slice(0, 3)
    .map((a) => `${usageAppName(a.app)} ${duration(a.minutes)}`)
    .join('、')
  return `${label}活跃 ${duration(cur.active)}，专注 ${duration(cur.focus)}，应用切换 ${cur.switches} 次。\n主要用在：${apps || '—'}`
}

function sumNotify(): string {
  const d = getNotifyDigest()
  if (!d.enabled) {
    return '系统通知摘要未开启。可在「设置 → 首页简报 · 可选数据源 → 系统通知摘要」打开（只读本机 Windows 通知数据库，不联网）。'
  }
  if (d.error) return `通知读取遇到问题：${d.error}`
  if (!d.todayCount) return '今天还没有读到通知摘要（通知中心为空或尚未同步）。'
  const top = d.highlights
    .slice(0, 3)
    .map((n) => `· [${n.app}] ${n.title}${n.body ? '：' + n.body.slice(0, 40) : ''}`)
    .join('\n')
  return `今天共 ${d.todayCount} 条通知摘要，重点：\n${top}`
}

async function sumWeather(): Promise<string> {
  const w = await weatherNow()
  if (!w.enabled) return '天气卡还没开启。可在「设置 → 首页简报 · 可选数据源 → 天气」选择城市并打开。'
  if (!w.ok || !w.current) return `天气暂时取不到：${w.error ?? '网络不可用'}`
  const days = w.days
    .slice(0, 2)
    .map(
      (d, i) =>
        `${w.stale?d.date:i === 0 ? '今天' : '明天'}${d.text} ${Math.round(d.min)}~${Math.round(d.max)}℃${d.pop ? `（降水 ${d.pop}%）` : ''}`
    )
    .join('，')
  return (w.stale?'缓存天气，更新于 '+new Date(w.updatedAt).toLocaleString('zh-CN')+'。':'')+`${w.city}：当前 ${Math.round(w.current.temp)}℃ ${w.current.text}，体感 ${Math.round(w.current.feels)}℃，湿度 ${Math.round(w.current.humidity)}%。\n${days}。\n${w.advice}。`
}

function sumReminders(): string {
  const planned=listMemos().filter(m=>!m.archived&&m.reminder)
    .map(m=>({title:m.title||'未命名备忘录',ts:m.reminder!.snoozeUntil??m.reminder!.nextAt})).sort((a,b)=>a.ts-b.ts)
  const prefix=planned.length?'接下来的备忘录提醒\n'+planned.slice(0,5).map(r=>'· '+describeNextAt(r.ts)+' '+r.title).join('\n')+'\n':''
  const list = reminders.list()
  if (!list.length) return prefix||'当前没有待处理的提醒。'
  return (
    prefix+`当前有 ${list.length} 条提醒：\n` +
    list
      .slice(0, 5)
      .map((r) => {
        const lv = r.level === 'urgent' ? '紧急' : r.level === 'important' ? '重要' : '提醒'
        const body = r.body ? ' · ' + r.body.split('\n')[0].slice(0, 36) : ''
        return `· [${lv}] ${r.title}${body}`
      })
      .join('\n')
  )
}

function sumMemos(): string {
  const list = listMemos().filter((m) => !m.archived).slice(0, 5)
  if (!list.length) return '备忘录还是空的。'
  return (
    `最近 ${list.length} 条备忘录：\n` +
    list.map((m) => `· ${(m.title || m.body.split('\n')[0] || '无标题').slice(0, 30)}`).join('\n')
  )
}

function overview(today: string): string {
  const open = agendaTasks().filter((t) => t.status === 'open')
  const pending = open.filter((t) => t.day <= today).length
  const late = open.filter((t) => t.day < today).length
  const r = usageReport(today, 'day')
  const cur = r.slots[0]?.current
  const d = getNotifyDigest()
  const bits: string[] = []
  bits.push(
    pending
      ? `今天还有 ${pending} 项待办${late ? `（其中逾期 ${late} 项）` : ''}`
      : '今天的待办都完成了'
  )
  if (cur && cur.active > 0) bits.push(`已活跃 ${duration(cur.active)}、专注 ${duration(cur.focus)}`)
  if (d.enabled) bits.push(`通知摘要 ${d.todayCount} 条`)
  return (
    bits.join('；') +
    '。\n可以问我：「今天还有什么没做？」「明天有什么安排？」「我今天专注了多久？」「最近有什么通知？」「今天天气怎么样？」'
  )
}

export async function quickAsk(raw: string): Promise<string> {
  const q = String(raw ?? '').trim().slice(0, 200)
  const today = dateKey(new Date())
  if (!q) return '可以问我：今天还有什么没做、明天有什么安排、今天专注了多久、最近有什么通知、今天天气怎么样。'
  let answer: string
  if (/天气|气温|穿什么|下雨|下雪|冷不冷|温度|带伞/.test(q)) answer = await sumWeather()
  else if (/冲突|重叠|撞期/.test(q)){
    const board=dailyBoard(agendaTasks(),new Date())
    const rows=[...board.today,...board.tomorrow].filter(t=>board.conflicts.has(t.id)&&(!q.includes('明天')||t.day!==today))
    answer=rows.length?'以下安排存在时间重叠\n'+rows.map(t=>fmtTask(t,today)).join('\n'):'所查的今明日安排没有时间重叠。'
  }else if (/待确认|任务线索/.test(q)){
    const rows=listMemos().filter(m=>!m.archived&&m.capture?.candidate)
    answer=rows.length?'有 '+rows.length+' 条任务线索待确认\n'+rows.slice(0,6).map(m=>'· '+m.title).join('\n'):'暂无待确认任务。'
  }else if (/备忘.*提醒|提醒.*备忘/.test(q))answer=sumReminders()
  else if (/通知/.test(q)) answer = sumNotify()
  else if (/昨天|昨日/.test(q) || (/专注|活跃|多久|做了什么|干了什么|忙什么|用了.*(电脑|多久)/.test(q) && !/任务|待办|没做/.test(q))) {
    answer = sumUsage(q, today)
  } else if (/明天|明日/.test(q)) answer = sumTomorrow(today)
  else if (/任务|待办|没做|还没|安排|日程|计划|逾期|跟进/.test(q)) answer = sumTasks(today)
  else if (/提醒/.test(q)) answer = sumReminders()
  else if (/笔记|备忘|记录|收录/.test(q)) answer = sumMemos()
  else answer = overview(today)
  return answer
}
