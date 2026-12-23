import type { EnergyToday } from '../../../shared/types'

type AppWatts = { name: string; powerW: number }
type Totals = Omit<EnergyToday, 'latest' | 'running' | 'message'>

/** 按 (ts, id) 顺序追加。只保留上一帧、应用累计值及每分钟的合计。 */
export class EnergyAccumulator {
  private byApp = new Map<string, { wh: number; samples: number }>()
  private buckets = new Map<number, { sum: number; n: number }>()
  private samples = 0
  private wh = 0
  private peak = 0
  private sumW = 0
  private counted = 0
  private previousW = 0
  lastTs = -Infinity

  constructor(readonly day: string) {}

  add(ts: number, watts: number | null, apps: AppWatts[]): void {
    const w = watts ?? 0
    if (w > 0) {
      this.peak = Math.max(this.peak, w)
      this.sumW += w
      this.counted++
      const minute = Math.floor(ts / 60_000) * 60_000
      const bucket = this.buckets.get(minute) ?? { sum: 0, n: 0 }
      bucket.sum += w
      bucket.n++
      this.buckets.set(minute, bucket)
    }
    const dt = (ts - this.lastTs) / 1000
    const avg = (w + this.previousW) / 2
    if (dt > 0 && dt <= 60 && w > 0 && this.previousW > 0) {
      this.wh += (avg * dt) / 3600
      for (const a of apps) {
        if (!a || typeof a.name !== 'string' || !(a.powerW > 0)) continue
        const item = this.byApp.get(a.name) ?? { wh: 0, samples: 0 }
        item.wh += (a.powerW * dt) / 3600
        item.samples++
        this.byApp.set(a.name, item)
      }
    }
    this.samples++
    this.lastTs = ts
    this.previousW = w
  }

  snapshot(capacityWh: number | null, windowMs: number): Totals {
    const cutoff = Date.now() - windowMs
    const series = [...this.buckets]
      .filter(([ts]) => ts >= cutoff)
      .map(([ts, b]) => ({ ts, w: Math.round((b.sum / b.n) * 10) / 10 }))
    const topApps = [...this.byApp]
      .map(([name, v]) => ({ name, wh: Math.round(v.wh * 1000) / 1000, samples: v.samples }))
      .sort((a, b) => b.wh - a.wh)
      .slice(0, 5)
    return {
      day: this.day,
      samples: this.samples,
      whTotal: Math.round(this.wh * 100) / 100,
      avgW: this.counted ? Math.round((this.sumW / this.counted) * 10) / 10 : 0,
      peakW: Math.round(this.peak * 10) / 10,
      capacityWh,
      pctOfBattery: capacityWh ? Math.round(((this.wh / capacityWh) * 100) * 100) / 100 : null,
      topApps,
      series
    }
  }
}
