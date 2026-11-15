// 传感器管理器：按开关/授权/暂停统一启停；去重；1s 批量推送
import type { CategoryKey, CollectorState, UnifiedEvent } from '../../../../shared/types'
import { audit } from '../audit'
import { isCategoryAllowed, isPaused } from '../config'
import { ForegroundSensor } from './foregroundWindow'
import { FileSensor } from './fileEvents'
import { BrowserHistorySensor } from './browserHistory'
import { SystemLogSensor } from './systemLog'
import { ClipboardSensor } from './clipboard'
import { ScreenOcrSensor } from './screenOcr'

export interface SensorRuntime {
  start(): void
  stop(): void
  running: boolean
}

export type SensorSink = (events: UnifiedEvent[]) => void

interface TimedRuntime extends SensorRuntime {
  setEmitEnabled?(on: boolean): void
}

export class SensorManager {
  lastForeground: { proc: string; title: string; ts: number; idleSec: number } | null = null

  private fg: ForegroundSensor
  private file: FileSensor
  private browser: BrowserHistorySensor
  private syslog: SystemLogSensor
  private clip: ClipboardSensor
  private ocr: ScreenOcrSensor

  private buf: UnifiedEvent[] = []
  private flushTimer: NodeJS.Timeout | null = null
  private lastKey = ''
  private lastKeyTs = 0

  constructor(
    private sink: SensorSink,
    private onStateChange: () => void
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
  }

  /** 依据配置同步所有传感器启停（配置变更/暂停恢复/跨天授权过期后调用） */
  sync(): void {
    const want = (k: CategoryKey): boolean => !isPaused() && isCategoryAllowed(k)
    this.toggle(this.fg as unknown as TimedRuntime, want('appWindow'), 'appWindow')
    this.toggle(this.file as unknown as TimedRuntime, want('files'), 'files')
    this.toggle(this.browser as unknown as TimedRuntime, want('browser'), 'browser')
    this.toggle(this.syslog as unknown as TimedRuntime, want('syslog'), 'syslog')
    this.toggle(this.clip as unknown as TimedRuntime, want('clipboard'), 'clipboard')
    this.toggle(this.ocr as unknown as TimedRuntime, want('ocr'), 'ocr')
    this.onStateChange()
  }

  private toggle(s: TimedRuntime, want: boolean, key: string): void {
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

  /** 分类运行状态（给 UI） */
  states(): Record<CategoryKey, CollectorState> {
    const st = (k: CategoryKey, running: boolean): CollectorState => {
      if (running) return 'on'
      if (isCategoryAllowed(k)) return isPaused() ? 'blocked' : 'blocked'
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
    for (const s of [this.fg, this.file, this.browser, this.syslog, this.clip, this.ocr] as SensorRuntime[]) {
      try {
        s.stop()
      } catch { /* 忽略 */ }
    }
  }

  private pushEvent(e: UnifiedEvent): void {
    // 相同事件 1s 内去重
    const key = `${e.source}|${e.app}|${e.action}|${e.summary}`
    const now = Date.now()
    if (key === this.lastKey && now - this.lastKeyTs < 1000) return
    this.lastKey = key
    this.lastKeyTs = now
    this.buf.push(e)
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null
        const batch = this.buf
        this.buf = []
        if (batch.length > 0) this.sink(batch)
      }, 1000)
    }
  }
}
