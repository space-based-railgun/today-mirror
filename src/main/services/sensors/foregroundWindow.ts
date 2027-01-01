// 前台窗口采样：优先使用独立 Win32 进程，两种后端共用过滤与启停逻辑。
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { app } from 'electron'
import type { UnifiedEvent } from '../../../../shared/types'
import { audit } from '../audit'
import { encodePsCommand } from '../ps'
import { sanitizeText } from '../sanitize'
import { isAppExcluded, isTitleExcluded } from './exclusions'
import { FOREGROUND_SCRIPT } from './foregroundFallback'
import { updateQuiet } from '../config'
import { isSystemApp } from '../activity'

interface FgLine {
  ts: number
  proc: string
  title: string
  full?: boolean
  idle: number
}

const IDLE_THRESHOLD_SEC = 300

export class ForegroundSensor {
  private remote=false
  control?: (enabled:boolean)=>void
  frame(line:string){if(this.remote)this.accept(line)}
  private child: ChildProcess | null = null
  private retry: NodeJS.Timeout | null = null
  private counting = false

  constructor(
    private emit: (e: UnifiedEvent) => void,
    private onForeground: (fg: { proc: string; title: string; ts: number; idleSec: number }) => void,
    private onCrash: () => void
  ) {}

  get running(): boolean {
    return this.remote || !!this.child || !!this.retry
  }

  start(): void {
    if (this.running) return
    if(this.control){this.remote=true;this.control(true);return}
    const exe = path.join(app.getAppPath(), 'native', 'bin', 'foreground.exe')
    this.launch(existsSync(exe) ? exe : null, 0)
  }

  private launch(native: string | null, attempt: number): void {
    const args = native ? [String(process.pid)] : [
      '-NoProfile', '-NonInteractive', '-EncodedCommand', encodePsCommand(FOREGROUND_SCRIPT)
    ]
    const child = spawn(native ?? 'powershell.exe', args, {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']
    })
    this.child = child
    if (!attempt) audit('sensor:backend', { sensor: 'appWindow', backend: native ? 'win32' : 'powershell' })
    const lines = createInterface({ input: child.stdout })
    lines.on('line', (line) => {
      if (this.child === child) this.accept(line)
    })
    // spawn 失败也会触发 close。只在这里重试，忽略停止或重启前的旧进程。
    child.once('error', () => { /* close 统一处理 */ })
    child.once('close', () => {
      if (this.child !== child) return
      this.child = null
      if (native) {
        this.launch(null, 0)
      } else if (attempt < 3) {
        this.retry = setTimeout(() => {
          this.retry = null
          this.launch(null, attempt + 1)
        }, 2000 * (attempt + 1))
      } else {
        this.onCrash()
      }
    })
  }

  private accept(line: string): void {
    let m: FgLine
    try { m = JSON.parse(line.trim()) } catch { return }
    if (!m || !m.proc || typeof m.proc !== 'string' || typeof m.title !== 'string' ||
        !Number.isFinite(m.ts) || !Number.isFinite(m.idle)) return
    updateQuiet(!!m.full&&!isSystemApp(m.proc)||/^(zoom|voovmeeting|wemeetapp|tencentmeeting|csgo|cs2|valorant|league of legends|dota2|overwatch|genshinimpact)(\.exe)?$/i.test(m.proc)||/腾讯会议|会议中|正在共享屏幕|Google Meet|Meet - |Zoom Meeting|Teams Meeting/i.test(m.title))
    if (isSystemApp(m.proc) || isAppExcluded(m.proc) || isTitleExcluded(m.title)) {
      this.onForeground({ proc: '', title: '', ts: m.ts, idleSec: IDLE_THRESHOLD_SEC })
      this.interrupt(m.ts)
      return
    }
    this.onForeground({ proc: m.proc, title: m.title, ts: m.ts, idleSec: m.idle })
    this.counting = m.idle < IDLE_THRESHOLD_SEC
    const summary = sanitizeText(m.proc + ' · ' + m.title, 200)
    const title = sanitizeText(m.title, 160)
    this.emit({
      ts: m.ts, source: 'app', app: m.proc, windowTitle: title.text, action: 'focus',
      summary: summary.text, sensitive: summary.sensitive || title.sensitive,
      idle: m.idle >= IDLE_THRESHOLD_SEC
    })
  }

  // 只记录一次匿名分界，避免系统窗口的标题入库，也避免将该段时间归到上一个应用。
  private interrupt(ts: number): void {
    if (!this.counting) return
    this.counting = false
    this.emit({ts, source: 'app', action: 'focus', app: '系统界面', idle: true, summary: '活跃计时中断'})
  }

  stop(): void {
    if(this.remote){this.remote=false;this.control?.(false)}
    if (this.retry) clearTimeout(this.retry)
    this.retry = null
    const child = this.child
    this.child = null
    child?.kill()
    this.interrupt(Date.now())
  }
}
