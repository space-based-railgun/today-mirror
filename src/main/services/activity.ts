import type { UsageDay } from '../../../shared/types'

// 只匹配进程名，不按标题或子串过滤。保留终端、编辑器、浏览器等用户应用。
const systemApps = new Set([
  'system', 'system idle process', 'idle', 'registry', 'memory compression', 'ntoskrnl',
  'winlogon', 'logonui', 'lockapp', 'lockapphost', 'credentialuibroker', 'consent',
  'screensaverplayer', 'screensaver', 'scrnsave', '屏幕保护程序', '锁屏', '系统界面',
  'explorer', '资源管理器', 'windows 资源管理器', 'shellhost', 'shellexperiencehost',
  'startmenuexperiencehost', 'searchhost', 'searchui', 'searchapp', 'widgets', 'widgetservice',
  'textinputhost', 'inputapp', 'ctfmon', 'sihost', 'taskhostw', 'taskhost', 'dwm',
  'csrss', 'smss', 'wininit', 'fontdrvhost', 'services', 'lsass', 'svchost', 'dllhost',
  'runtimebroker', 'applicationframehost', 'backgroundtaskhost', 'conhost', 'systemsettings',
  'systemsettingsbroker', 'securityhealthsystray', 'securityhealthservice', 'msmpeng',
  'audiodg', 'spoolsv', 'useroobebroker', 'wudfhost', 'dashost'
])

export function isSystemApp(app: string): boolean {
  const name = app.trim().split(/[\\/]/).pop()!.toLowerCase().replace(/\.exe$/, '')
  return !name || name.endsWith('.scr') || systemApps.has(name)
}

export type Sample = {ts: number; app: string; idle?: boolean | number | null}
export function inactive(s: Sample): boolean {
  return !!s.idle || isSystemApp(s.app)
}

export function intervalEnd(current: number, next: number, cutoff: number): number {
  return Math.min(cutoff, next - current > 90_000 ? current + 30_000 : next)
}

const minutes = (ms: number) => Math.round(ms / 60000)

// 空闲、锁屏、系统窗口都是时间边界。不能预先删除这些行，否则时长会转嫁到上一应用。
export function measureUsage(samples: Sample[], cutoff: number): UsageDay {
  const hours = Array<number | null>(24).fill(null)
  const apps = new Map<string, number>()
  let active = 0, focus = 0, switches = 0, streak = 0
  let prev = ''
  let streakStart = 0
  const segments: NonNullable<UsageDay['segments']> = []
  const finish = () => {
    if (streak >= 25 * 60000) {
      focus += streak
      segments.push({app: prev, start: streakStart, end: streakStart + streak, minutes: minutes(streak)})
    }
    streak = 0
    prev = ''
  }
  for (let i = 0; i < samples.length; i++) {
    const {ts, app} = samples[i]
    if (ts >= cutoff) break
    const hour = new Date(ts).getHours()
    hours[hour] ??= 0
    if (inactive(samples[i])) { finish(); continue }
    if (prev && prev !== app) { switches++; finish() }
    if (!prev) streakStart = ts
    const next = samples[i+1]?.ts ?? cutoff
    const end = intervalEnd(ts, next, cutoff)
    const ms = Math.max(0, end - ts)
    active += ms
    streak += ms
    prev = app
    apps.set(app, (apps.get(app) ?? 0) + ms)
    let at = ts
    while (at < end) {
      const d = new Date(at)
      const h = d.getHours()
      const stop = Math.min(end, d.setMinutes(60, 0, 0))
      if (stop <= at) break
      hours[h] = (hours[h] ?? 0) + stop - at
      at = stop
    }
    if (next - ts > 90000) finish()
  }
  finish()
  return {
    active: minutes(active), focus: minutes(focus), switches,
    segments: segments.sort((a,b) => b.minutes - a.minutes).slice(0,6),
    apps: [...apps].map(([app, ms]) => ({app, minutes: minutes(ms)})).filter(a => a.minutes > 0)
      .sort((a,b) => b.minutes - a.minutes || a.app.localeCompare(b.app)),
    hours: hours.map(v => v === null ? null : minutes(v))
  }
}
