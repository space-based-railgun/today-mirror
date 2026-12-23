import type { UsageReport, UsageTotals } from './types'

export function dateKey(date: Date): string {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-')
}

export function shiftDate(day: string, n: number): string {
  const d = new Date(day + 'T12:00:00')
  d.setDate(d.getDate() + n)
  return dateKey(d)
}

export function weekStart(day: string): string {
  return shiftDate(day, -((new Date(day + 'T12:00:00').getDay() + 6) % 7))
}

export function duration(minutes: number): string {
  if (minutes < 60) return minutes + ' 分钟'
  return Math.floor(minutes / 60) + ' 小时' + (minutes % 60 ? ' ' + minutes % 60 + ' 分' : '')
}

export function usageAppName(app: string): string {
  const labels: Record<string, string> = {
    code:'VS Code', msedge:'Edge', chrome:'Chrome', winword:'Word', excel:'Excel',
    powerpnt:'PowerPoint', wechat:'微信', weixin:'微信', qq:'QQ', wps:'WPS',
    powershell:'PowerShell', explorer:'资源管理器', cmd:'命令行', electron:'Electron'
  }
  return Object.hasOwn(labels, app.toLowerCase()) ? labels[app.toLowerCase()] : app
}

export function change(now: number, before: number, count = false): string {
  const diff = now - before
  if (!diff) return '持平'
  return (diff > 0 ? '多 ' : '少 ') + (count ? Math.abs(diff) + ' 次' : duration(Math.abs(diff)))
}

export function compareText(r: UsageReport, metric: 'active' | 'focus' | 'switches'): string {
  if (r.total.legacy && metric !== 'active') return metric === 'focus' && r.total.focus ? '仅含已知片段' : '旧档案无法核实'
  if (!r.paired) return '暂无同期数据'
  const {current, prior} = r.paired
  const a = current[metric], b = prior[metric]
  const pct = b ? Math.round(Math.abs(a-b) * 100 / b) : 0
  return change(a, b, metric === 'switches') + (pct ? ' · ' + (a > b ? '+' : '−') + pct + '%' : '')
}

export function coverage(r: UsageReport): string {
  const n = r.slots.filter(s => s.date <= r.until).length
  const label = r.mode === 'week' ? '上周同期' : '前一天同期'
  if (!r.recorded) return '该时段没有前台应用记录'
  if (!r.paired) return '缺少可比的' + label + '记录，暂不计算变化'
  if (r.mode === 'day') return '对比 ' + r.slots[0].previous + (r.asOf ? ' 同一时段' : ' 全天')
  return '已记录 ' + r.recorded + '/' + n + ' 天，与上周同期对比 ' + r.paired.count + ' 天'
}

export function appDiff(r: UsageReport, app: string): string {
  if (!r.paired || r.paired.count !== r.recorded || r.legacy) return '—'
  const find = (t: UsageTotals) => t.apps.find(x => x.app === app)?.minutes ?? 0
  return change(find(r.paired.current), find(r.paired.prior))
}
