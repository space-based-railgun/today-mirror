// 每日计划：连续时间轴排布（规则建议，标注推断）
// 细化策略：起床锚点起步 → 块间 10 分钟休息 → 午饭/晚饭空档 → 免打扰前收束；
// 块长按任务预估分钟钳制 25–120 分钟；每块生成执行步骤（规则模板打底，AI 可用时增强）
import type { PlanData, PlanSlot, ProfileData, TaskItem } from '../../../shared/types'
import { getConfig } from './config'
import { listTasks, savePlan, getPlan } from './store'
import { currentProfile } from './profile'
import { audit } from './audit'
import { aiTaskSteps } from './ai'

const MIN_BLOCK = 25
const MAX_BLOCK = 120
const DEFAULT_BLOCK = 45
const MAX_TASK_SLOTS = 10
const BREAK_MIN = 10
const DAY_END = 22 * 60 // 22:00 收束，给免打扰（默认 22:30）留缓冲
const MEALS = [
  { start: '12:00', end: '13:30' },
  { start: '18:00', end: '19:00' }
]

function fmt(min: number): string {
  return `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

function toMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

function clampBlock(est?: number): number {
  return Math.max(MIN_BLOCK, Math.min(MAX_BLOCK, est ?? DEFAULT_BLOCK))
}

function overlapsBlocked(startMin: number, dur: number, dnd: { enabled?: boolean; start: string; end: string }): boolean {
  if (!dnd?.enabled) return false
  const s = toMinutes(dnd.start)
  const e = toMinutes(dnd.end)
  const slotEnd = startMin + dur
  const hit = (bs: number, be: number): boolean => startMin < be && bs < slotEnd
  if (e <= s) return hit(s, 1440) || hit(0, e) // 跨午夜拆两段
  return hit(s, e)
}

/** 免打扰结束分钟（未启用时默认 08:00） */
function dndEndMinutes(): number {
  const dnd = getConfig().dnd
  if (!dnd?.enabled) return 8 * 60
  const e = toMinutes(dnd.end)
  return e <= toMinutes(dnd.start) ? e : 8 * 60 // 跨午夜取 end；同日取 8 点兜底
}

/** 起床锚点：身份卡作息里第一个 HH:MM（钳制 05:00–12:00），否则取免打扰结束与 8 点的较大值 */
function wakeMinutes(schedule?: string, profile?: ProfileData | null): number {
  const floor = dndEndMinutes()
  if (schedule) {
    const m = schedule.match(/([01]?\d|2[0-4])[:：点]([0-5]\d|半)?/)
    if (m) {
      const h = Math.min(23, Number(m[1]))
      const mm = m[2] === '半' ? 30 : Math.min(59, Number(m[2] ?? 0))
      const v = h * 60 + mm
      if (v >= 300 && v <= 720) return Math.max(floor, v)
    }
  }
  // 画像直方图：早晨最早出现活跃的整点（05–12 时）作为参考起点
  const hist = new Array(24).fill(0) as number[]
  for (const d of (profile?.days ?? []).slice(-7)) {
    const h = d.activeHistogram
    if (Array.isArray(h) && h.length === 24) for (let i = 5; i <= 12; i++) hist[i] += h[i] || 0
  }
  const firstActive = hist.findIndex((v) => v > 0)
  return Math.max(floor, firstActive >= 0 ? firstActive * 60 : 8 * 60)
}

/** 依据时段给块的来源标签 */
function phaseLabel(startMin: number, topPeak?: number): string {
  const h = Math.floor(startMin / 60)
  const phase = h < 12 ? '上午' : h < 18 ? '午后' : '晚间'
  return `${phase}${topPeak === h ? '（你的最高峰）' : ''}时段`
}

/** 规则步骤模板（AI 不可用/失败时的兜底） */
function ruleSteps(task: TaskItem, dur: number): string[] {
  const r = (f: number) => Math.max(5, Math.round(dur * f))
  if (task.source === 'zhiyuan') {
    return [`概念回顾 ${r(0.25)} 分钟`, `例题精做 ${r(0.4)} 分钟`, `变式自测 + 错因记录 ${r(0.35)} 分钟`]
  }
  if (task.source === 'auto') {
    return [`回到上次工作现场 ${r(0.2)} 分钟`, `推进核心改动 ${r(0.55)} 分钟`, `保存收尾 ${r(0.25)} 分钟`]
  }
  return [`明确目标 ${r(0.15)} 分钟`, `专注执行 ${r(0.65)} 分钟`, `核对完成 ${r(0.2)} 分钟`]
}

export function buildPlan(day: string): PlanData {
  const profile = currentProfile()
  const cfg = getConfig()
  const identity = cfg.identity
  const schedule = identity?.schedule?.trim()
  const rankedHours = ((): number[] => {
    // 复用直方图：取全天最高峰整点，用于给对应块打「最高峰」标签
    const hist = new Array(24).fill(0) as number[]
    for (const d of (profile?.days ?? []).slice(-7)) {
      const h = d.activeHistogram
      if (Array.isArray(h) && h.length === 24) for (let i = 8; i <= 23; i++) hist[i] += h[i] || 0
    }
    return hist.map((v, h) => ({ h, v })).sort((a, b) => b.v - a.v).map((x) => x.h)
  })()
  const topPeak = rankedHours[0]

  const tasks = listTasks(day).filter((t) => t.status === 'open')
  // 学伴任务（有截止时间）优先，其余最大块（est 长）优先、新任务在前
  const queue = [...tasks].sort((a, b) => {
    const ad = a.dueAt ?? Number.MAX_SAFE_INTEGER
    const bd = b.dueAt ?? Number.MAX_SAFE_INTEGER
    if (ad !== bd) return ad - bd
    const ae = a.estMinutes ?? 0
    const be = b.estMinutes ?? 0
    if (ae !== be) return be - ae
    return b.createdAt - a.createdAt
  })

  const slots: PlanSlot[] = []
  let cursor = wakeMinutes(schedule, profile)
  let scheduled = 0

  for (const task of queue) {
    if (scheduled >= MAX_TASK_SLOTS) break
    const dur = clampBlock(task.estMinutes)
    // 推出用餐间隙；块与餐段重叠则整块后移到餐段结束
    for (const meal of MEALS) {
      const ms = toMinutes(meal.start)
      const me = toMinutes(meal.end)
      if (cursor >= ms && cursor < me) cursor = me
      if (cursor < me && ms < cursor + dur) cursor = me
    }
    if (cursor + dur > DAY_END || overlapsBlocked(cursor, dur, cfg.dnd)) break // 今天排不下
    const start = cursor
    const end = cursor + dur
    const src = task.source === 'zhiyuan' ? '学伴任务' : task.source === 'auto' ? '提炼任务' : '手动任务'
    const estTxt = task.estMinutes ? `预估 ${task.estMinutes} 分钟` : `建议 ${DEFAULT_BLOCK} 分钟`
    slots.push({
      start: fmt(start),
      end: fmt(end),
      title: task.title,
      taskId: task.id,
      detail: `${src} · ${estTxt} · ${phaseLabel(start, topPeak)}`,
      steps: ruleSteps(task, dur)
    })
    scheduled++
    cursor = end + BREAK_MIN
  }

  // 剩余任务合并机动块（30 分钟，放在时间轴空位）
  const remaining = queue.length - scheduled
  if (remaining > 0) {
    for (const meal of MEALS) {
      const ms = toMinutes(meal.start)
      const me = toMinutes(meal.end)
      if (cursor >= ms && cursor < me) cursor = me
    }
    if (cursor + 30 <= DAY_END && !overlapsBlocked(cursor, 30, cfg.dnd)) {
      slots.push({
        start: fmt(cursor),
        end: fmt(cursor + 30),
        title: `机动专注：剩余 ${remaining} 条任务`,
        detail: '没排进专注块的任务，在此时段按优先级挑做',
        steps: [`挑最紧的一条开始 25 分钟`, `记录进度与下一步 5 分钟`]
      })
    }
  }

  // 收尾块：最后一个块结束 15 分钟后，15 分钟复盘（放不进今天就省略）
  const last = slots[slots.length - 1]
  if (last) {
    const ws = toMinutes(last.end) + 15
    if (ws + 15 <= Math.min(DAY_END + 30, 22 * 60 + 30) && !overlapsBlocked(ws, 15, cfg.dnd)) {
      slots.push({ start: fmt(ws), end: fmt(ws + 15), title: '复盘与收尾：核对任务清单', detail: '完成的勾掉，顺一眼明天', steps: ['核对任务清单 10 分钟', '写下明天第一件事 5 分钟'] })
    }
  }

  slots.sort((a, b) => a.start.localeCompare(b.start))
  const plan: PlanData = { day, createdAt: Date.now(), slots }
  savePlan(plan)
  audit('plan:build', { day, slots: slots.length, tasks: tasks.length })
  void enrichStepsWithAI(plan)
  return plan
}

/** AI 步骤增强：批量生成执行步骤，成功后覆盖规则模板（计划未被重建时才写回） */
async function enrichStepsWithAI(plan: PlanData): Promise<void> {
  try {
    const cfg = getConfig()
    if (!cfg.ai?.enabled || !cfg.ai.model) return
    const tasksById = new Map<number, TaskItem>()
    for (const s of plan.slots) {
      const t = s.taskId != null ? listTasks(plan.day, true).find((x) => x.id === s.taskId) : undefined
      if (t) tasksById.set(t.id, t)
    }
    if (tasksById.size === 0) return
    const r = await aiTaskSteps([...tasksById.values()].map((t) => ({
      id: t.id, title: t.title, estMinutes: t.estMinutes, source: t.source, subject: t.subject
    })))
    if (!r) return
    const cur = getPlan(plan.day)
    if (!cur || cur.createdAt !== plan.createdAt) return // 已被重建，放弃
    let changed = false
    for (const s of cur.slots) {
      if (s.taskId != null && r[String(s.taskId)]?.length) {
        s.steps = r[String(s.taskId)]
        changed = true
      }
    }
    if (changed) {
      savePlan(cur)
      audit('plan:steps-ai', { day: plan.day, slots: cur.slots.filter((s) => s.steps?.length).length })
    }
  } catch (e) {
    audit('plan:steps-ai-fail', { error: String((e as Error).message ?? e).slice(0, 80) })
  }
}

export function planFor(day: string): PlanData | null {
  return getPlan(day)
}
