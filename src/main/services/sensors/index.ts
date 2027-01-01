// 传感器管理器：按开关/授权/暂停统一启停；去重；1s 批量推送
import type { CategoryKey, CollectorState, UnifiedEvent } from '../../../../shared/types'
import { audit } from '../audit'
import { getConfig, isCategoryAllowed, isPaused } from '../config'
import { ForegroundSensor } from './foregroundWindow'
import { FileSensor } from './fileEvents'
import { BrowserHistorySensor } from './browserHistory'
import { SystemLogSensor } from './systemLog'
import { ClipboardSensor } from './clipboard'
import { ScreenOcrSensor } from './screenOcr'
import { PowerSensor } from './power'
import type { PowerSample } from '../../../../shared/types'

export interface SensorRuntime {
  start(): void
  stop(): void
  running: boolean
}

export type SensorSink = (events: UnifiedEvent[]) => void

export class SensorManager {
  lastForeground: { proc: string; title: string; ts: number; idleSec: number } | null = null

  private fg: ForegroundSensor
  private file: FileSensor
  private browser: BrowserHistorySensor
  private syslog: SystemLogSensor
  private clip: ClipboardSensor
  private ocr: ScreenOcrSensor
  /** 能耗：借轻能管家 core.py 只读采样，独立于 7 类事件（不进时间轴） */
  readonly power: PowerSensor

  private buf: UnifiedEvent[] = []
  private flushTimer: NodeJS.Timeout | null = null
  private resumeTimer: NodeJS.Timeout | null = null
  private lastKey = ''
  private lastKeyTs = 0
  private locked = false
  private sleeping = false
  nativeForeground(control:(enabled:boolean)=>void){
    this.fg.control=control
    return (line:string)=>this.fg.frame(line)
  }
  backgroundOcr(run:NonNullable<ScreenOcrSensor['delegate']>,firstSample:boolean){
    this.ocr.firstSample=firstSample
    this.ocr.delegate=run
  }

  setSessionState(change: {locked?: boolean; sleeping?: boolean}): void {
    const {locked,sleeping} = this
    this.locked = change.locked ?? this.locked
    this.sleeping = change.sleeping ?? this.sleeping
    if (locked===this.locked && sleeping===this.sleeping) return
    this.sync()
    if (this.locked || this.sleeping) this.flush()
  }

  constructor(
    private sink: SensorSink,
    private onStateChange: () => void,
    onPower?: (s: PowerSample) => void
  ) {
    const emitOne = (e: UnifiedEvent) => this.pushEvent(e)
    this.fg = new ForegroundSensor(
      emitOne,
      (fg) => {
        this.lastForeground = fg
      },
      () => {
        audit('sensor:crash', { sensor: 'appWindow' })
        this.onStateChange()
      }
    )
    this.file = new FileSensor(emitOne)
    this.browser = new BrowserHistorySensor(emitOne)
    this.syslog = new SystemLogSensor(emitOne)
    this.clip = new ClipboardSensor(emitOne)
    this.ocr = new ScreenOcrSensor(emitOne, () => this.lastForeground)
    this.power = new PowerSensor(
      (s) => onPower?.(s),
      () => {
        const e = getConfig().energy
        return { scriptPath: e?.scriptPath, pythonPath: e?.pythonPath, intervalSec: e?.intervalSec }
      }
    )
  }

  /** 依据配置同步所有传感器启停（配置变更/暂停恢复/跨天授权过期后调用） */
  sync(): void {
    if (this.resumeTimer) clearTimeout(this.resumeTimer)
    this.resumeTimer = null
    const cfg = getConfig()
    const now = Date.now()
    const paused = isPaused(now)
    if (paused && cfg.master) {
      this.resumeTimer = setTimeout(() => this.sync(), Math.min(2_147_483_647, cfg.pauseUntil - now))
    }
    const want = (k: CategoryKey): boolean => !paused && isCategoryAllowed(k)
    const interactive = !this.locked && !this.sleeping
    this.toggle(this.fg, interactive && want('appWindow'), 'appWindow')
    if (!this.fg.running) this.lastForeground = null
    this.toggle(this.file, want('files'), 'files')
    this.toggle(this.browser, want('browser'), 'browser')
    this.toggle(this.syslog, want('syslog'), 'syslog')
    this.toggle(this.clip, interactive && want('clipboard'), 'clipboard')
    this.toggle(this.ocr, interactive && want('ocr'), 'ocr')
    // 能耗属于「系统资源观测」，跟总开关走，但有自己的独立开关（默认关）
    const wantEnergy = cfg.master && !paused && !this.sleeping && !!cfg.energy?.enabled
    this.toggle(this.power, wantEnergy, 'energy')
    this.onStateChange()
  }

  private toggle(s: SensorRuntime, want: boolean, key: string): void {
    if (want && !s.running) {
      try {
        s.start()
        audit('sensor:start', { sensor: key })
      } catch (e) {
        audit('sensor:start-fail', { sensor: key, error: String(e) })
      }
    } else if (!want && s.running) {
      s.stop()
      audit('sensor:stop', { sensor: key })
    }
  }

  reloadEnergy(): void {
    this.power.stop()
    this.sync()
  }

  states(): Record<CategoryKey, CollectorState> {
    const st = (k: CategoryKey, running: boolean): CollectorState => {
      if (running) return 'on'
      if (isCategoryAllowed(k)) return 'blocked'
      return 'off'
    }
    return {
      appWindow: st('appWindow', this.fg.running),
      files: st('files', this.file.running),
      browser: st('browser', this.browser.running),
      syslog: st('syslog', this.syslog.running),
      clipboard: st('clipboard', this.clip.running),
      ocr: st('ocr', this.ocr.running),
      chat: 'off'
    }
  }

  stopAll(): void {
    if (this.resumeTimer) clearTimeout(this.resumeTimer)
    this.resumeTimer = null
    this.lastForeground = null
    for (const s of [this.fg, this.file, this.browser, this.syslog, this.clip, this.ocr, this.power] as SensorRuntime[]) {
      try {
        s.stop()
      } catch { /* 忽略 */ }
    }
    this.flush()
  }

  private flush(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer)
    this.flushTimer = null
    const batch = this.buf
    this.buf = []
    if (batch.length) this.sink(batch)
  }

  private pushEvent(e: UnifiedEvent): void {
    // 相同事件 1s 内去重
    const key = `${e.source}|${e.app}|${e.action}|${e.summary}`
    const now = Date.now()
    if (e.source !== 'app' && key === this.lastKey && now - this.lastKeyTs < 1000) return
    this.lastKey = key
    this.lastKeyTs = now
    this.buf.push(e)
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => this.flush(), 1000)
    }
  }
}
