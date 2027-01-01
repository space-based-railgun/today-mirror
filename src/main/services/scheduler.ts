// 调度器：22:00 日报 / 次日 00:10 清理 / 09:30 热点抓取 / 跨天授权过期 / 周期提醒
import { audit } from './audit'
import { expireTodayAuths, getConfig, todayStr } from './config'
import { hmCompare } from './time'
import { generateReport, reportExists, generateWeeklyReport } from './report'
import { runDailyCleanup, summarizeDay, countRawEvents, hasSummary, getReport, openTaskTitles, getPlan, listTasks, markTaskNotified, dueMemoAlarms, updateMemoReminder, futureTasks } from './store'
import { describeRepeat, nextOccurrence } from '../../../shared/recurrence'
import { shiftDate } from '../../../shared/usage'
import { updateProfileDay } from './profile'
import { fetchExternalHotspots } from './hotspots'
import { reminders } from './reminders'
import { FILE_NOISE_RE } from './noise'
import { inactive, type Sample } from './activity'
import { getUsageSamples, rankedFiles, pendingRawDays, pendingAlerts, agendaTasks } from './store'
import { buildPlan } from './plan'
import { setFocusMode, petSleepNudge } from './petBridge'
import { pickTop3Tasks, autoStaleSweep, setTaskRemind } from './tasks'
import { flushOutbox } from './taskBridge'
import { syncNotifications } from './notifications'
import fs from 'node:fs'
import path from 'node:path'

const flags = {
  reportDay: '',
  cleanupDay: '',
  hotspotDay: '',
  planDay: '',
  catchupDay: '',
  weeklyDay: '',
  briefingDay: '',
  backupDay: '',
  sleepNudgeDay: '',
  tomorrowDay: ''
}

let lastDay = ''
let timer: NodeJS.Timeout | null = null
let reminderTick = 0
let notifyTick = 0

function prevDayStr(): string {
  const d = new Date()
  d.setDate(d.getDate() - 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function nextDayStrOf(day: string): string {
  const d = new Date(day + 'T12:00:00')
  d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 晨间简报：05:00–12:00 之间每天一次（解锁/唤醒/启动触发）；含 AI 今日三件事 */
export async function maybeMorningBriefing(trigger: 'unlock' | 'resume' | 'tick'): Promise<void> {
  const h = new Date().getHours()
  if (h < 5 || h >= 12) return
  const day = todayStr()
  if (flags.briefingDay === day) return
  flags.briefingDay = day
  try {
    const y = prevDayStr()
    const lines: string[] = []
    const open=agendaTasks().filter(t=>t.status==='open')
    const fixed=open.filter(t=>t.day===day&&t.remindAt&&t.remindAt>=hm())
    const carry=open.filter(t=>t.day<day&&t.source!=='auto')
    if(fixed.length)lines.push('接下来的安排　'+fixed.slice(0,3).map(t=>t.remindAt+' '+t.title.slice(0,32)).join(' ｜ '))
    if(carry.length)lines.push('之前还有 '+carry.length+' 项未完成，可在私人助理里调整。')
    const yReport = getReport(y)
    if (yReport?.oneLiner) {
      // 日报总结是第二人称"你今天…"，简报里转成"昨天你…"
      const s = yReport.oneLiner.replace(/^你今天?/, '').replace(/^[:：，。\s]+/, '')
      lines.push(`昨天你${s}`)
    }
    else {
      const n = countRawEvents(y)
      if (n > 0) lines.push(`昨日记录 ${n} 条活动`)
    }
    const plan = fixed.length?null:getPlan(day)
    if (plan?.slots?.length) lines.push(`今日计划：${plan.slots[0].start} ${plan.slots[0].title}（共 ${plan.slots.length} 项）`)
    const top3 = await pickTop3Tasks(day)
    if (top3.length) {
      lines.push('今日三件事：' + top3.map((t, i) => `${i + 1}.${t.title.slice(0, 18)}`).join(' ｜ '))
    }
    const openN = openTaskTitles(day).length
    if (openN > 0) lines.push(`待办任务共 ${openN} 项`)
    // 远期任务预告：未来 7 天内已定时的任务提前亮出来（含 10 天后这类安排进入窗口时）
    const upcoming = futureTasks(day, shiftDate(day, 7))
    if (upcoming.length) {
      lines.push('未来 7 天安排　' + upcoming.slice(0, 3).map((t) => `${t.day.slice(5)} ${t.remindAt} ${t.title.slice(0, 18)}`).join(' ｜ ') + (upcoming.length > 3 ? ` 等 ${upcoming.length} 项` : ''))
    }
    if (lines.length === 0) return
    reminders.push({ kind: 'digest', title: '晨间简报', body: lines.join('\n') })
    audit('briefing:morning', { trigger })
  } catch (e) {
    audit('briefing:fail', { error: String(e) })
  }
}

function hm(): string {
  const n = new Date()
  return `${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`
}

function tick(onDayChange: () => void): void {
  const day = todayStr()
  const now = hm()

  // 跨天：授权过期 + 标志重置
  if (day !== lastDay) {
    lastDay = day
    expireTodayAuths()
    onDayChange()
    audit('day:rollover', { day })
  }

  const cfg = getConfig()

  // 22:00 日报（通知即内容：摘要+明日首项直接进通知）
  if (flags.reportDay !== day && hmCompare(now, cfg.reportTime) >= 0) {
    flags.reportDay = day
    void (async () => {
      try {
        if (!reportExists(day)) {
          await generateReport(day)
          const rep = getReport(day)
          const nextDayPlan = getPlan(nextDayStrOf(day))
          const firstSlot = nextDayPlan?.slots?.[0]
          reminders.push({
            kind: 'digest',
            title: '今日日报已生成',
            body: [rep?.oneLiner ?? '', firstSlot ? `明日 ${firstSlot.start}：${firstSlot.title}` : ''].filter(Boolean).join('\n'),
            solutions: [`完整内容见「日报」页（${day}），含工作任务与明日计划`]
          })
        }
      } catch (e) {
        audit('report:auto-fail', { error: String(e) })
        reminders.push({ kind: 'status', title: '日报生成失败', body: '定时日报生成出错，可尝试手动生成。' })
      }
    })()
  }

  // 次日 00:10 清理：先摘要/画像，再删原始
  if (flags.cleanupDay !== day && hmCompare(now, cfg.cleanupTime) >= 0) {
    flags.cleanupDay = day
    try {
      let summarized = 0
      for (const date of pendingRawDays(day)) {
        summarized += summarizeDay(date)
        updateProfileDay(date)
      }
      const { rawDeleted, summaryDeleted } = runDailyCleanup(day)
      audit('data:cleanup', { day, summarized, rawDeleted, summaryDeleted })
    } catch (e) {
      audit('data:cleanup-fail', { error: String(e) })
      reminders.push({ kind: 'status', title: '清理任务失败', body: '每日清理执行出错，将在明天重试；原始数据仍在本机。' })
    }
  }

  // 09:30 外部热点每日抓取
  if (flags.hotspotDay !== day && hmCompare(now, '09:30') >= 0) {
    flags.hotspotDay = day
    fetchExternalHotspots().catch((e) => audit('hotspot:auto-fail', { error: String(e) }))
  }

  // 补漏：昨天有活动数据但缺日报 → 用摘要补生成（清理后也能补，每天最多一次）
  if (flags.catchupDay !== day) {
    flags.catchupDay = day
    void (async () => {
      try {
        const y = prevDayStr()
        if (!reportExists(y) && (countRawEvents(y) > 0 || hasSummary(y))) {
          await generateReport(y)
          audit('report:catchup', { day: y })
          reminders.push({ kind: 'digest', title: '昨日日报已补生成', body: `发现 ${y} 有活动记录但缺日报，已自动补上（基于摘要）。` })
        }
        // 懒人自动托管：3 天没动静的未完成任务自动归档
        const sweep = autoStaleSweep(day)
        if (sweep.swept > 0) {
          reminders.push({
            kind: 'status',
            title: '自动归档完成',
            body: `帮你归档了 ${sweep.swept} 条 3 天没动静的任务，任务池清爽了。`,
            solutions: ['在「任务」页签可重新添加需要做的', '周报会汇总本周归档情况']
          })
        }
      } catch (e) {
        audit('report:catchup-fail', { error: String(e) })
      }
    })()
  }

  // 晨间简报：05:00–12:00 之间第一次触发（解锁/唤醒/启动都会调进来）
  void maybeMorningBriefing('tick')

  // 明日预告：20:00 后当天一次，提醒明天已定时的安排（对标滴答清单「明日提醒」）
  if (flags.tomorrowDay !== day && hmCompare(now, '20:00') >= 0) {
    flags.tomorrowDay = day
    const tomorrow = nextDayStrOf(day)
    const rows=agendaTasks()
    const done=rows.filter(t=>t.status==='done'&&t.doneAt&&todayStr(new Date(t.doneAt))===day)
    const left=rows.filter(t=>t.status==='open'&&t.day===day)
    const list=rows.filter(t=>t.status==='open'&&t.day===tomorrow)
    if(done.length||left.length||list.length){
      const first=list.find(t=>t.remindAt)??list[0]
      reminders.push({kind:'digest',title:'晚间复盘 · 明日安排',
        body:'今天完成 '+done.length+' 项，还有 '+left.length+' 项待办。'+
          (first?'明天共 '+list.length+' 项，先做 '+(first.remindAt||'')+' '+first.title+'。':'明天还没有固定安排。'),
        solutions:[left.length?'打开首页，预览未完成事项的建议时间。':'可以在首页写下今天的复盘。']})
    }
  }

  // L1：跨天回填——学伴任务下发时是「明天」（remind_at 为空），滚到当天后补算提醒
  for (const t of listTasks(day)) {
    if (t.status !== 'open' || t.source !== 'zhiyuan' || t.remindAt || t.notifiedDay === day) continue
    const dueAt = Number(t.dueAt)
    if (!Number.isFinite(dueAt)) continue
    const due = new Date(dueAt)
    const today = new Date()
    const sameDay = due.getFullYear() === today.getFullYear() && due.getMonth() === today.getMonth() && due.getDate() === today.getDate()
    if (!sameDay) continue
    // 已过期望开始点但 dueAt 未过：下一分钟立即提醒；目标点会跨天的放弃
    const start = dueAt - Math.max(5, t.estMinutes ?? 35) * 60_000
    const target = start > Date.now() + 60_000 ? start : Date.now() + 90_000
    const d = new Date(target)
    if (d.getMonth() !== today.getMonth() || d.getDate() !== today.getDate()) continue
    setTaskRemind(t.id, `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`)
  }

  // 休眠或退出后，在 7 天内补发。按任务单独确认送达。
  const due = pendingAlerts()
  for (const t of due) {
    const starts=new Date(t.day+'T'+t.remindAt+':00').getTime()
    const remaining=Math.ceil((starts-Date.now())/60000)
    const sent=reminders.push({
      taskId:t.id,
      kind: 'task',
      title: t.snoozeAt?'稍后提醒':remaining>0?remaining+' 分钟后开始':remaining===0?'任务到点':'错过的提醒',
      body: `${t.title}（${t.day===day?'今天':t.day} ${t.remindAt}）`
    })
    if(sent)markTaskNotified(t.id,t.day)
  }

  // 周日 21:00 周报
  if (new Date().getDay() === 0 && flags.weeklyDay !== day && hmCompare(now, '21:00') >= 0) {
    flags.weeklyDay = day
    void (async () => {
      try {
        const r = await generateWeeklyReport()
        reminders.push({
          kind: 'digest',
          title: '本周周报已生成',
          body: r.lines.join('\n'),
          solutions: [`已导出：${r.file}`, '统计口径与日报一致（空闲已剔除）']
        })
      } catch (e) {
        audit('weekly:fail', { error: String(e) })
      }
    })()
  }

  // 兜底：今天已有任务但没有计划 → 自动生成（每次启动最多尝试一次）
  if (flags.planDay !== day && countRawEvents(day) > 0 && openTaskTitles(day).length > 0 && !getPlan(day)) {
    flags.planDay = day
    try {
      buildPlan(day)
    } catch (e) {
      audit('plan:auto-fail', { error: String(e) })
    }
  }

  // 备忘录周期提醒（20 秒粒度，到点即触发）
  memoRemindersTick()

  // 系统通知摘要：约每 60 秒同步一次（仅开关打开且采集运行时读取本机通知库副本）
  notifyTick++
  if (notifyTick >= 3) {
    notifyTick = 0
    syncNotifications()
  }

  // 每 5 分钟：周期提醒（久坐/切换/无事件）
  reminderTick++
  if (reminderTick >= 15) {
    reminderTick = 0
    periodicReminders(day)
  }

  // L1：证据回写重试（内部 30 秒节流）
  void flushOutbox()
}

/** 备忘录周期提醒：到期触发醒目提醒并推进下次时间（单次提醒触发后自动清除） */
function memoRemindersTick(): void {
  const now = Date.now()
  let memos
  try { memos = dueMemoAlarms(now) } catch { return }
  for (const m of memos) {
    const r = m.reminder
    if (!r) continue
    const target = r.snoozeUntil ?? r.nextAt
    if (!Number.isFinite(target) || target > now) continue
    const title = m.title.trim() || m.body.trim().split('\n', 1)[0].slice(0, 60) || '备忘录'
    const sent=reminders.push({
      kind: 'memo',
      memoId: m.id,
      level: r.level ?? 'important',
      title: `备忘录提醒 · ${title.slice(0, 40)}`,
      body: m.body.trim().slice(0, 300) || title,
      solutions: [describeRepeat(r.repeat, r.hm)]
    })
    if(!sent)continue
    const anchor = r.repeat.kind === 'daily' ? r.repeat.anchor : undefined
    const nextAt = r.repeat.kind === 'none' ? 0 : (nextOccurrence(r.repeat, new Date(now), r.hm, anchor) ?? 0)
    updateMemoReminder(m.id, nextAt ? { ...r, nextAt, snoozeUntil: undefined } : null)
    audit('memo:remind', { id: m.id, nextAt })
  }
}

function periodicReminders(day: string): void {
  try {
    const now = Date.now()
    let last:Sample|undefined
    let start=0, switches=0
    for(const sample of getUsageSamples(day,now,now-2*3600_000,true)){
      if(inactive(sample)){last=undefined;continue}
      const connected=last && sample.ts-last.ts<=90000
      if(!connected || sample.app!==last?.app)start=sample.ts
      if(connected && last && last.ts>=now-3600_000 && sample.app!==last.app)switches++
      last=sample
    }
    const idleNow=!last||now-last.ts>90000
    const continuous=idleNow?0:Math.floor((now-start)/60000)
    reminders.checkPeriodic({
      continuousFocusMin: continuous,
      switchesLastHour: switches,
      hasEventsToday: countRawEvents(day) > 0
    })

    // 备份提醒：17:30 后且当天有高频修改的文件（每天最多一次）
    if (flags.backupDay !== day && hmCompare(hm(), '17:30') >= 0) {
      let hot
      for(const row of rankedFiles(day,now)){
        if(!FILE_NOISE_RE.test(row.name)){hot=row;break}
      }
      if (hot && hot.count >= 5) {
        flags.backupDay = day
        reminders.push({
          kind: 'backup',
          title: '备份提醒',
          body: `「${hot.name}」今天已修改 ${hot.count} 次。`,
          solutions: ['提交到代码仓库或同步到云盘', '导出一份副本到其它位置再收工']
        })
      }
    }

    // 状态驱动桌宠：专注安静模式 + 深夜催睡（23:00 后仍有活动，每天一次）
    setFocusMode(!idleNow && continuous >= 25)
    if (!flags.sleepNudgeDay && hmCompare(hm(), '23:00') >= 0 && !idleNow) {
      flags.sleepNudgeDay = day
      petSleepNudge()
    }
  } catch { /* 忽略 */ }
}

// Carry only today's run markers across UI / background handovers.
let checkpoint='',previous=''
export function initClock(dir:string):void{
  checkpoint=path.join(dir,'schedule-day.json')
  lastDay = todayStr()
  try{
    const saved=JSON.parse(fs.readFileSync(checkpoint,'utf8'))
    for(const key of Object.keys(flags) as (keyof typeof flags)[]){
      if(saved[key]===lastDay)flags[key]=lastDay
    }
  }catch{}
}
function saveClock(){
  const data=JSON.stringify(flags)
  if(!checkpoint||data===previous)return
  try{
    fs.writeFileSync(checkpoint+'.tmp',data)
    fs.renameSync(checkpoint+'.tmp',checkpoint)
    previous=data
  }catch{}
}
export function runTick(onDayChange:()=>void){
  tick(onDayChange)
  saveClock()
}
export function startScheduler(onDayChange: () => void,dir?:string): void {
  if(dir)initClock(dir)
  else lastDay=todayStr()
  if (timer) clearInterval(timer)
  timer = setInterval(runTick, 20_000, onDayChange)
  runTick(onDayChange)
}

export function stopScheduler(): void {
  saveClock()
  if (timer) clearInterval(timer)
  timer = null
}

/** 手动触发清理（设置页调试按钮）：摘要今天+昨天 → 画像 → 删除原始 */
export function cleanupNow(): { rawDeleted: number; summaryDeleted: number } {
  const day = todayStr()
  let summarized = summarizeDay(day)
  for (const date of pendingRawDays(day)) {
    summarized += summarizeDay(date)
    updateProfileDay(date)
  }
  updateProfileDay(day)
  const res = runDailyCleanup(day)
  audit('data:cleanup-manual', { day, summarized, ...res })
  return res
}
