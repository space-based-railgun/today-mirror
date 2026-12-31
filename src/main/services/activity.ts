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

// 按时间顺序消费。只保留还没有结束时间的最后一帧，锁屏和系统窗口也会截断上一帧。
export class UsageAccumulator {
  private hours = Array<number | null>(24).fill(null)
  private apps = new Map<string, number>()
  private segments: NonNullable<UsageDay['segments']> = []
  private active = 0
  private focus = 0
  private switches = 0
  private streak = 0
  private prev = ''
  private streakStart = 0
  private tail?: Sample

  add(sample: Sample) {
    if (this.tail) this.advance(this.tail, sample.ts, sample.ts)
    this.tail = {ts: sample.ts, app: sample.app, idle: sample.idle}
  }

  private finish() {
    if (this.streak >= 25 * 60000) {
      this.focus += this.streak
      this.segments.push({app:this.prev, start:this.streakStart, end:this.streakStart + this.streak, minutes:minutes(this.streak)})
      this.segments.sort((a,b)=>b.minutes-a.minutes)
      if (this.segments.length > 6) this.segments.pop()
    }
    this.streak = 0
    this.prev = ''
  }

  private advance(sample: Sample, next: number, cutoff: number) {
    const {ts,app}=sample
    const date=new Date(ts)
    this.hours[date.getHours()] ??= 0
    if (inactive(sample)) { this.finish(); return }
    if (this.prev && this.prev !== app) { this.switches++; this.finish() }
    if (!this.prev) this.streakStart = ts
    const end = intervalEnd(ts, next, cutoff)
    const ms = Math.max(0, end - ts)
    this.active += ms
    this.streak += ms
    this.prev = app
    this.apps.set(app, (this.apps.get(app) ?? 0) + ms)
    let at = ts
    while (at < end) {
      const h = date.getHours()
      const stop = Math.min(end, date.setMinutes(60, 0, 0))
      if (stop <= at) break
      this.hours[h] = (this.hours[h] ?? 0) + stop - at
      at = stop
    }
    if (next - ts > 90000) this.finish()
  }

  // 快照只结算副本。下一次采样可能提前结束尾帧，也可能延长专注段。
  snapshot(cutoff: number, next = cutoff): UsageDay {
    const out = Object.assign(new UsageAccumulator(), this)
    out.hours = [...this.hours]
    out.apps = new Map(this.apps)
    out.segments = this.segments.map(s=>({...s}))
    if (this.tail && this.tail.ts < cutoff) out.advance(this.tail,next,cutoff)
    out.finish()
    return {
      active: minutes(out.active), focus: minutes(out.focus), switches: out.switches,
      segments: out.segments,
      apps: [...out.apps].map(([app, ms]) => ({app, minutes: minutes(ms)})).filter(a => a.minutes > 0)
        .sort((a,b) => b.minutes - a.minutes || a.app.localeCompare(b.app)),
      hours: out.hours.map(v => v === null ? null : minutes(v))
    }
  }
}

export function measureUsage(samples: Iterable<Sample>, cutoff: number): UsageDay {
  const acc=new UsageAccumulator()
  for (const sample of samples) {
    if (sample.ts >= cutoff) return acc.snapshot(cutoff,sample.ts)
    acc.add(sample)
  }
  return acc.snapshot(cutoff)
}
