// 统计工具：雷达维度 / 近7日趋势（纯函数，渲染端本地计算，无需新 IPC）
import type { HighlightSet, ProfileData } from '../../../shared/types'

export interface RadarAxis {
  label: string
  today: number
  avg: number
  /** 归一化后 0–100 */
  todayN: number
  avgN: number
}

function topicCount(topics: { topic: string; count: number }[], keys: string[]): number {
  return topics.filter((t) => keys.includes(t.topic)).reduce((s, t) => s + t.count, 0)
}

/** 雷达五维：开发编程 / 资讯情报 / 娱乐消费 / 办公文档 / 专注深度（今日 vs 近7日均值） */
export function buildRadarAxes(h: HighlightSet | null, profile: ProfileData | null): RadarAxis[] {
  const todayTopics = h?.topics ?? []
  const prevDays = (profile?.days ?? []).slice(-7)
  const days = Math.max(1, prevDays.length)

  const avgTopics = (keys: string[]): number =>
    prevDays.reduce((s, d) => s + topicCount(d.topTopics, keys), 0) / days
  const todayFocus = (h?.focusSegments ?? []).reduce((s, f) => s + f.minutes, 0)
  const avgFocus = prevDays.reduce((s, d) => s + d.focusMinutes, 0) / days

  const defs: Array<{ label: string; today: number; avg: number }> = [
    { label: '开发编程', today: topicCount(todayTopics, ['开发编程']), avg: avgTopics(['开发编程']) },
    { label: '资讯情报', today: topicCount(todayTopics, ['时政要闻', 'AI 情报', '学习教育']), avg: avgTopics(['时政要闻', 'AI 情报', '学习教育']) },
    { label: '娱乐消费', today: topicCount(todayTopics, ['视频娱乐', '购物消费']), avg: avgTopics(['视频娱乐', '购物消费']) },
    { label: '办公文档', today: topicCount(todayTopics, ['办公文档', '社交通讯']), avg: avgTopics(['办公文档', '社交通讯']) },
    { label: '专注深度', today: todayFocus, avg: avgFocus }
  ]

  return defs.map((d) => {
    const base = Math.max(d.today, d.avg, 1)
    return { ...d, todayN: Math.min(100, (d.today / base) * 100), avgN: Math.min(100, (d.avg / base) * 100) }
  })
}

export interface WeekPoint {
  date: string
  label: string
  activeMinutes: number
  focusMinutes: number
}

export function weekTrend(profile: ProfileData | null): WeekPoint[] {
  return (profile?.days ?? []).slice(-7).map((d) => ({
    date: d.date,
    label: d.date.slice(5),
    activeMinutes: d.activeMinutes,
    focusMinutes: d.focusMinutes
  }))
}

export interface HeatmapDay {
  date: string
  label: string
  cells: number[] // 24 桶活跃秒数
}

/** 近 7 天 × 24 小时热力图数据（仅含有直方图的日子） */
export function buildHeatmap(profile: ProfileData | null): { days: HeatmapDay[]; max: number } {
  const days: HeatmapDay[] = (profile?.days ?? [])
    .filter((d) => Array.isArray(d.activeHistogram) && d.activeHistogram.length === 24)
    .slice(-7)
    .map((d) => ({
      date: d.date,
      label: d.date.slice(5),
      cells: d.activeHistogram as number[]
    }))
  const max = Math.max(1, ...days.flatMap((d) => d.cells))
  return { days, max }
}

/** 进程名 → 友好显示名 */
const APP_NAMES: Record<string, string> = {
  winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint',
  msedge: 'Edge',
  chrome: 'Chrome',
  explorer: '资源管理器',
  electron: 'Electron',
  weixin: '微信',
  wechat: '微信',
  wps: 'WPS',
  qq: 'QQ',
  code: 'VS Code',
  cmd: '命令行',
  powershell: 'PowerShell',
  baidunetdiskimageviewer: '百度网盘'
}

export function prettyApp(app: string): string {
  return APP_NAMES[app.toLowerCase()] ?? app
}

export function fmtMinutes(min: number): string {
  if (min >= 60) return `${Math.floor(min / 60)}小时${min % 60 ? `${min % 60}分` : ''}`
  return `${min}分钟`
}

export const SOURCE_COLORS: Record<string, string> = {
  app: '#22d3ee',
  file: '#a78bfa',
  browser: '#f472b6',
  system: '#fbbf24',
  clipboard: '#34d399',
  screen: '#60a5fa',
  chat: '#f87171'
}

export const SOURCE_LABELS: Record<string, string> = {
  app: '应用窗口',
  file: '文件',
  browser: '浏览器',
  system: '系统日志',
  clipboard: '剪贴板',
  screen: '屏幕OCR',
  chat: '聊天'
}
