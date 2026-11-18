// 每日计划：按画像直方图为任务分配时段（规则建议，标注推断）
// 细化策略：任务按截止/预估时长定块长（25–120 分钟），时段取 7 天活跃直方图加权高峰，避让免打扰时段
import type { AppConfig, PlanData, PlanSlot, ProfileData } from '../../../shared/types'
import { getConfig } from './config'
import { listTasks, savePlan, getPlan } from './store'
import { currentProfile } from './profile'
import { audit } from './audit'

const MIN_BLOCK = 25
const MAX_BLOCK = 120
const DEFAULT_BLOCK = 45
const MAX_TASK_SLOTS = 5

function addMinutes(hm: string, minutes: number): string {
  const [h, m] = hm.split(':').map(Number)
  const total = h * 60 + m + minutes
  const hh = Math.floor(total / 60) % 24
  const mm = total % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

function toMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** 免打扰时段（支持跨午夜）与 [startMin, startMin+dur) 是否重叠 */
function overlapsBlocked(startMin: number, dur: number, dnd: AppConfig['dnd']): boolean {
  if (!dnd?.enabled) return false
  const s = toMinutes(dnd.start)
  const e = toMinutes(dnd.end)
  const slotEnd = startMin + dur
  const hit = (bs: number, be: number): boolean => startMin < be && bs < slotEnd
  if (e <= s) return hit(s, 1440) || hit(0, e) // 跨午夜拆两段
  return hit(s, e)
}

/** 取最近 7 天画像的 24 小时活跃直方图加权和，返回 08–23 时按活跃度降序的小时列表 */
function focusHoursRanked(profile: ProfileData | null): number[] {
  const hist = new Array(24).fill(0) as number[]
  const days = (profile?.days ?? []).slice(-7)
  let hit = false
  for (const d of days) {
    const h = d.activeHistogram
    if (Array.isArray(h) && h.length === 24) {
      hit = true
      const total = Math.max(1, h.reduce((s: number, x: number) => s + (x || 0), 0))
      const w = Math.max(1, d.activeMinutes || 1) / total
      for (let i = 0; i < 24; i++) hist[i] += (h[i] || 0) * w
    } else if (d.peakHour >= 8 && d.peakHour <= 23) {
      // 旧画像没有直方图：退回 peakHour 加权
      hit = true
      hist[d.peakHour] += d.activeMinutes || 1
    }
  }
  const ranked = hist
    .map((v, h) => ({ h, v }))
    .filter((x) => x.h >= 8 && x.h <= 23 && x.v > 0)
    .sort((a, b) => b.v - a.v)
    .map((x) => x.h)
  // 兜底：没有画像数据时给默认节奏
  if (!hit || ranked.length < 3) for (const fb of [10, 14, 20]) if (!ranked.includes(fb)) ranked.push(fb)
  return ranked
}

export function buildPlan(day: string): PlanData {
  const profile = currentProfile()
  const rankedHours = focusHoursRanked(profile)
  const dnd = getConfig().dnd
  const tasks = listTasks(day).filter((t) => t.status === 'open')
  // 学伴任务（有截止时间）优先，其余最新在前
  const queue = [...tasks].sort((a, b) => {
    const ad = a.dueAt ?? Number.MAX_SAFE_INTEGER
    const bd = b.dueAt ?? Number.MAX_SAFE_INTEGER
    if (ad !== bd) return ad - bd
    return b.createdAt - a.createdAt
  })

  const slots: PlanSlot[] = []
  const usedHours = new Set<number>()
  const schedule = getConfig().identity?.schedule?.trim()

  for (const task of queue) {
    if (slots.filter((s) => s.taskId !== undefined).length >= MAX_TASK_SLOTS) break
    const dur = Math.max(MIN_BLOCK, Math.min(MAX_BLOCK, task.estMinutes ?? DEFAULT_BLOCK))
    const h = rankedHours.find((x) => !usedHours.has(x) && !overlapsBlocked(x * 60, dur, dnd))
    if (h === undefined) break // 可用高峰时段排满
    usedHours.add(h)
    const start = `${String(h).padStart(2, '0')}:00`
    const src = task.source === 'zhiyuan' ? '学伴任务' : task.source === 'auto' ? '提炼任务' : '手动任务'
    const estTxt = task.estMinutes ? `预估 ${task.estMinutes} 分钟` : `建议 ${DEFAULT_BLOCK} 分钟`
    slots.push({
      start,
      end: addMinutes(start, dur),
      title: task.title,
      taskId: task.id,
      detail: `${src} · ${estTxt} · 依据你的活跃高峰${schedule ? ` · 作息参考：${schedule.slice(0, 24)}` : ''}`
    })
  }

  // 剩余任务合并进一个机动块（优先未占用的高峰时段；高峰排满则在 8–23 点全域找空位）
  const scheduled = slots.filter((s) => s.taskId !== undefined).length
  const remaining = queue.length - scheduled
  if (remaining > 0) {
    const allHours = [...rankedHours, ...Array.from({ length: 16 }, (_, i) => i + 8).filter((x) => !rankedHours.includes(x))]
    const h = allHours.find((x) => !usedHours.has(x) && !overlapsBlocked(x * 60, 30, dnd))
    if (h !== undefined) {
      usedHours.add(h)
      const start = `${String(h).padStart(2, '0')}:00`
      slots.push({
        start,
        end: addMinutes(start, 30),
        title: `机动专注：剩余 ${remaining} 条任务`,
        detail: '没排进专注块的任务，在此时段按优先级挑做'
      })
    }
  }

  // 收尾块：最后一个时段结束 +1 小时
  const last = slots[slots.length - 1]
  const wrapStart = addMinutes(last.end, 60)
  slots.push({ start: wrapStart, end: addMinutes(wrapStart, 30), title: '复盘与收尾：核对任务清单', detail: '核对任务清单，完成的勾掉，顺一眼明天' })

  slots.sort((a, b) => a.start.localeCompare(b.start))
  const plan: PlanData = { day, createdAt: Date.now(), slots }
  savePlan(plan)
  audit('plan:build', { day, slots: slots.length, tasks: tasks.length })
  return plan
}

export function planFor(day: string): PlanData | null {
  return getPlan(day)
}
