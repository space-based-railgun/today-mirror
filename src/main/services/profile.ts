// 长期画像：用每日摘要增量更新，跨天积累；结论均为规则推断
import type { ProfileData, ProfileDay } from '../../../shared/types'
import { getDayHighlights, getUsageSamples, getProfile, saveProfile, resetProfile, usageTasks } from './store'
import { measureUsage } from './usage'
import { audit } from './audit'
import { dayBounds } from './time'

export function updateProfileDay(day: string): ProfileDay | null {
  const h = getDayHighlights(day)
  if (!h.eventCount) return null
  const cutoff = Math.min(dayBounds(day)[1], Date.now())
  const samples = getUsageSamples(day,cutoff)
  if (!samples.length || samples.some(s=>s.idle == null)) return null
  const usage = measureUsage(samples, cutoff)
  const histogram = usage.hours.map(h => (h ?? 0)*60)
  const peakHour = histogram.indexOf(Math.max(...histogram))
  const pd: ProfileDay = {
    activityVersion: 1,
    date: day,
    activeMinutes: usage.active,
    topApps: usage.apps.slice(0, 5),
    topTopics: h.topics.filter((t) => t.topic !== '其他').slice(0, 4),
    focusMinutes: usage.focus,
    switchCount: usage.switches,
    peakHour,
    activeHistogram: histogram
  }
  // 任务完成情况（行动层反馈进画像）
  const dayTasks = usageTasks(day,day)
  pd.taskDone = dayTasks.done
  pd.taskTotal = dayTasks.total

  const prev = getProfile()
  const days = (prev?.days ?? []).filter((d) => d.date !== day)
  days.push(pd)
  days.sort((a, b) => a.date.localeCompare(b.date))
  const retained = days.slice(-14)
  const recent = retained.filter(d=>d.activityVersion === 1)

  // 规则推断（均基于本机摘要）
  const insights: string[] = []
  const totalActive = recent.reduce((s, d) => s + d.activeMinutes, 0)
  const avgActive = recent.length ? Math.round(totalActive / recent.length) : 0
  const totalFocus = recent.reduce((s, d) => s + d.focusMinutes, 0)
  const avgFocus = recent.length ? Math.round(totalFocus / recent.length) : 0
  const appOverall = new Map<string, number>()
  for (const d of recent) for (const a of d.topApps) appOverall.set(a.app, (appOverall.get(a.app) ?? 0) + a.minutes)
  if (recent.length >= 2) {
    insights.push(`平均日活跃约 ${fmtMin(avgActive)}，平均日专注约 ${fmtMin(avgFocus)}（基于近 ${recent.length} 天摘要推断）`)
    const top3 = [...appOverall.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([a, m]) => `${a}(${fmtMin(m)})`)
    if (top3.length) insights.push(`常用应用：${top3.join('、')}`)
    const peakHours = recent.map((d) => d.peakHour).filter((x) => x >= 0)
    if (peakHours.length) {
      const sorted = [...peakHours].sort((a, b) => a - b)
      const mode = sorted[Math.floor(sorted.length / 2)]
      if (mode >= 22) insights.push(`你最近常在 ${mode} 点后才进入状态（推断）——注意别连续熬夜，白天状态会打折`)
      else insights.push(`你通常在 ${mode} 点左右最活跃（推断）——重要任务可以安排在这个时段`)
    }
    const avgSwitch = recent.reduce((s, d) => s + d.switchCount, 0) / Math.max(1, recent.length)
    if (avgSwitch > 60) insights.push(`平均每天切换应用 ${Math.round(avgSwitch)} 次左右，注意力比较碎片化——建议关掉不重要的通知，一次只专注一件事`)
    else insights.push(`平均每天切换应用 ${Math.round(avgSwitch)} 次左右，节奏平稳，适合安排需要长时间投入的任务`)
    const topicAgg = new Map<string, number>()
    for (const d of recent) for (const t of d.topTopics) topicAgg.set(t.topic, (topicAgg.get(t.topic) ?? 0) + t.count)
    const topTopics = [...topicAgg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t, c]) => `${t}(${c})`)
    if (topTopics.length) insights.push(`信息兴趣偏向：${topTopics.join('、')}`)
    const withTasks = recent.filter((d) => (d.taskTotal ?? 0) >= 5)
    if (withTasks.length >= 2) {
      const rate = Math.round((withTasks.reduce((s, d) => s + (d.taskDone ?? 0), 0) / Math.max(1, withTasks.reduce((s, d) => s + (d.taskTotal ?? 0), 0))) * 100)
      if (rate < 40) insights.push(`任务完成率约 ${rate}%，偏低——可能任务定得太大，试着把每条拆成半天能完成的小块`)
      else if (rate >= 80) insights.push(`任务完成率约 ${rate}%，执行不错——记得完成后给自己一点奖励`)
      else insights.push(`任务完成率约 ${rate}%，属于正常区间`)
    }
  } else {
    insights.push('数据积累中：再使用 1-2 天后将生成节奏与偏好推断')
  }

  const profile: ProfileData = {
    updatedAt: Date.now(),
    days: retained,
    insights,
    totals: {
      daysTracked: recent.length,
      activeHours: Math.round(totalActive / 60),
      topAppsOverall: [...appOverall.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([app, minutes]) => ({ app, minutes }))
    }
  }
  saveProfile(profile)
  audit('profile:update', { day, days: recent.length })
  return pd
}

export function currentProfile(): ProfileData | null {
  const profile = getProfile()
  if (!profile || profile.days.some(d=>d.activityVersion===1)) return profile
  return {...profile, insights:[], totals:{daysTracked:0,activeHours:0,topAppsOverall:[]}}
}

export function resetProfileNow(): void {
  resetProfile()
  audit('profile:reset', {})
}

function fmtMin(min: number): string {
  if (min >= 60) return `${Math.floor(min / 60)}小时${min % 60}分`
  return `${min}分钟`
}
