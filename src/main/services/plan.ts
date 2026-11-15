// 每日计划：按画像节奏为任务分配时段（规则建议，标注推断）
import type { PlanData, PlanSlot, ProfileData } from '../../../shared/types'
import { openTaskTitles, savePlan, getPlan } from './store'
import { currentProfile } from './profile'
import { audit } from './audit'

function addMinutes(hm: string, minutes: number): string {
  const [h, m] = hm.split(':').map(Number)
  const total = h * 60 + m + minutes
  const hh = Math.floor(total / 60) % 24
  const mm = total % 60
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/** 取最近 7 天画像中 08–23 时最活跃的 3 个小时（升序返回） */
function focusHours(profile: ProfileData | null): number[] {
  const hist = new Array(24).fill(0) as number[]
  const days = (profile?.days ?? []).slice(-7)
  // ProfileDay 未存直方图，用 peakHour 加权近似
  for (const d of days) {
    if (d.peakHour >= 8 && d.peakHour <= 23) hist[d.peakHour] += d.activeMinutes || 1
  }
  const ranked = hist
    .map((v, h) => ({ h, v }))
    .filter((x) => x.h >= 8 && x.h <= 23)
    .sort((a, b) => b.v - a.v)
    .slice(0, 3)
    .map((x) => x.h)
    .sort((a, b) => a - b)
  // 兜底：没有画像数据时给默认节奏
  if (ranked.length === 0) return [10, 14, 20]
  while (ranked.length < 3) {
    const last = ranked[ranked.length - 1]
    const next = (last + 4) % 24
    ranked.push(next < 8 ? 10 : next)
    ranked.sort((a, b) => a - b)
  }
  return [...new Set(ranked)].slice(0, 3)
}

export function buildPlan(day: string): PlanData {
  const profile = currentProfile()
  const hours = focusHours(profile)
  const titles = openTaskTitles(day)
  // 手动任务优先：无法区分时按创建顺序；openTaskTitles 已按 created 排序，手动通常后建，
  // 这里反转让最新的排前面（用户刚加的最先安排）
  const queue = [...titles].reverse()

  const slots: PlanSlot[] = []
  const durations = [90, 90, 60]
  const labels = ['上午专注块', '下午专注块', '晚间专注块']
  hours.forEach((h, i) => {
    const start = `${String(h).padStart(2, '0')}:00`
    const end = addMinutes(start, durations[i])
    const task = queue.shift()
    slots.push({ start, end, title: task ?? `${labels[i]}：自由专注（无待办任务时使用）`, taskId: undefined })
  })
  // 收尾块：晚间块结束 +1h，30 分钟
  const wrapStart = addMinutes(`${String(hours[hours.length - 1]).padStart(2, '0')}:00`, durations[2] + 60)
  slots.push({ start: wrapStart, end: addMinutes(wrapStart, 30), title: '复盘与收尾：核对任务清单' })

  const plan: PlanData = { day, createdAt: Date.now(), slots }
  savePlan(plan)
  audit('plan:build', { day, slots: slots.length, tasks: titles.length })
  return plan
}

export function planFor(day: string): PlanData | null {
  return getPlan(day)
}
