// 任务服务：从当日活动提炼任务（AI 优先、规则兜底）+ 手动任务管理
// 去重原则：同日同题（任意状态）不重复；昨日已完成的不再复活到今日/次日
import type { HighlightSet, TaskItem } from '../../../shared/types'
import { addTask, openTaskTitles, listTasks, getRawEventsRange, setTaskRemind as setTaskRemindInStore, setTaskStatus, listOpenTasksBefore } from './store'
import { computeHighlights } from './highlights'
import { FILE_NOISE_RE } from './noise'
import { aiExtractTasks, aiPickTop3, type ExtractedTask } from './ai'
import { dayBounds } from './time'
import { todayStr } from './config'
import { audit } from './audit'

function shortName(display: string): string {
  const m = display.match(/[^/\\]+$/)
  return m ? m[0] : display
}

function dedupe(list: string[]): string[] {
  return [...new Set(list)]
}

/** 规则版候选（兜底）：只产出具体任务，拒绝噪音文件与「其他」主题、模板空话 */
function ruleCandidatesFromHighlights(h: HighlightSet): string[] {
  const out: string[] = []
  const files = h.hotFiles.filter((f) => !FILE_NOISE_RE.test(f.name))
  const topics = h.topics.filter((t) => t.topic !== '其他')
  const f1 = files[0]
  if (f1 && f1.count >= 5) out.push(`继续打磨 ${shortName(f1.name)}（今日已改 ${f1.count} 次）`)
  const f2 = files[1]
  if (f2 && f2.count >= 3) out.push(`收尾 ${shortName(f2.name)}`)
  const tp = topics[0]
  if (tp && tp.count >= 5) out.push(`整理「${tp.topic}」相关资料与笔记`)
  if (h.errorCount >= 3) out.push(`排查系统 ${h.errorCount} 条异常（见系统日志摘要）`)
  return dedupe(out).slice(0, 5)
}

/** 把候选落到指定天：与该天【任意状态】的同名任务去重（完成后再提炼不会复活同名） */
export function seedTasks(day: string, items: Array<{ title: string; detail?: string }>, skipTitles: string[] = []): number {
  const existing = new Set(listTasks(day, true).map((t) => t.title.toLowerCase()))
  const skip = new Set(skipTitles.map((t) => t.toLowerCase()))
  let added = 0
  for (const it of items) {
    const t = it.title
    if (!t) continue
    const k = t.toLowerCase()
    if (existing.has(k) || skip.has(k)) continue
    addTask(day, t, 'auto', undefined, it.detail)
    existing.add(k)
    added++
  }
  if (added > 0) {
    invalidateTop3()
    audit('tasks:seed', { day, added })
  }
  return added
}

// ---- 懒人智能：今日三件事 + 自动托管 ----

let top3Cache: { day: string; items: TaskItem[] } | null = null

export function invalidateTop3(): void {
  top3Cache = null
}

function addDays(day: string, n: number): string {
  const d = new Date(day + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 今日三件事：AI 从任务池挑 3 件（按天缓存；任务变动后失效） */
export async function pickTop3Tasks(day: string): Promise<TaskItem[]> {
  if (top3Cache?.day === day) return top3Cache.items
  const open = listTasks(day).filter((t) => t.status === 'open')
  if (open.length === 0) {
    top3Cache = { day, items: [] }
    return []
  }
  const [from, to] = dayBounds(day)
  const h = computeHighlights(getRawEventsRange(day, from, to))
  const recent = h.topApps.slice(0, 3).map((a) => `${a.app} ${a.minutes}分钟`).join('、')
  const hotFiles = h.hotFiles.slice(0, 2).map((f) => shortName(f.name)).join('、')
  const pickedLite = await aiPickTop3(day, open.map((t) => ({ id: t.id, title: t.title, source: t.source })), {
    hotFiles,
    topics: '',
    recent
  })
  const picked = pickedLite.map((p) => open.find((t) => t.id === p.id)!).filter(Boolean)
  top3Cache = { day, items: picked }
  audit('tasks:top3', { day, n: picked.length })
  return picked
}

/** 自动托管：3 天没动静的未完成任务自动归档（懒人零维护） */
export function autoStaleSweep(today: string, keepDays = 3): { swept: number; titles: string[] } {
  const cutoff = addDays(today, -keepDays)
  const stale = listOpenTasksBefore(cutoff)
  for (const t of stale) setTaskStatus(t.id, 'dismissed')
  if (stale.length > 0) {
    invalidateTop3()
    audit('tasks:stale-sweep', { swept: stale.length, cutoff })
  }
  return { swept: stale.length, titles: stale.map((t) => t.title) }
}

/** 驾驶舱按钮：AI 优先提炼并写入今天（AI 不可用回退规则）；屏幕内容摘要一并喂给模型 */
export async function extractTasksForToday(day = todayStr()): Promise<{ added: number; candidates: string[]; ai: boolean }> {
  const [from, to] = dayBounds(day)
  const rows = getRawEventsRange(day, from, to)
  const h = computeHighlights(rows)
  const screen = rows.filter((r) => r.source === 'screen').slice(-10).map((r) => r.summary.slice(0, 60)).join(' | ')
  const ruleList: ExtractedTask[] = ruleCandidatesFromHighlights(h).map((t) => ({ title: t }))

  let candidates = ruleList
  let ai = false
  const aiList = await aiExtractTasks({
    day,
    topApps: h.topApps.slice(0, 4).map((a) => `${a.app} ${a.minutes}分钟`).join('、'),
    hotFiles: h.hotFiles.slice(0, 3).map((f) => `${shortName(f.name)} 改${f.count}次`).join('、'),
    topics: h.topics.filter((x) => x.topic !== '其他').slice(0, 3).map((t) => `${t.topic} ${t.count}次`).join('、'),
    errorCount: h.errorCount,
    screen
  })
  if (aiList.length >= 2) {
    candidates = aiList
    ai = true
  }
  const added = seedTasks(day, candidates)
  audit('tasks:extract', { day, ai, added, candidates: candidates.length })
  return { added, candidates: candidates.map((c) => c.title), ai }
}

/** 报告时点：提炼当日任务落到次日；昨日已完成的同名任务不再复活 */
export async function seedNextDayTasks(day: string): Promise<number> {
  const [from, to] = dayBounds(day)
  const rows = getRawEventsRange(day, from, to)
  const h = computeHighlights(rows)
  const screen = rows.filter((r) => r.source === 'screen').slice(-10).map((r) => r.summary.slice(0, 60)).join(' | ')
  const ruleList: ExtractedTask[] = ruleCandidatesFromHighlights(h).map((t) => ({ title: t }))
  let candidates = ruleList
  const aiList = await aiExtractTasks({
    day,
    topApps: h.topApps.slice(0, 4).map((a) => `${a.app} ${a.minutes}分钟`).join('、'),
    hotFiles: h.hotFiles.slice(0, 3).map((f) => `${shortName(f.name)} 改${f.count}次`).join('、'),
    topics: h.topics.filter((x) => x.topic !== '其他').slice(0, 3).map((t) => `${t.topic} ${t.count}次`).join('、'),
    errorCount: h.errorCount,
    screen
  })
  if (aiList.length >= 2) candidates = aiList

  const doneToday = listTasks(day, true).filter((t) => t.status === 'done').map((t) => t.title)
  const d = new Date(day + 'T12:00:00')
  d.setDate(d.getDate() + 1)
  const next = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return seedTasks(next, candidates, doneToday)
}

export function addManualTask(day: string, title: string, remindAt?: string): number {
  const id = addTask(day, title.trim().slice(0, 120), 'manual', remindAt)
  invalidateTop3()
  audit('tasks:add', { day, manual: true, remindAt })
  return id
}

export function setTaskRemind(id: number, hm: string | null): void {
  setTaskRemindInStore(id, hm)
  audit('tasks:set-remind', { id, hm })
}

export function tasksFor(day: string): TaskItem[] {
  return listTasks(day)
}
