// 系统日志传感器：System/Application 日志中 Error+Warning 增量查询（每 60 秒）
import type { UnifiedEvent } from '../../../../shared/types'
import { sanitizeText } from '../sanitize'
import { runPowerShell } from '../ps'

const SYSLOG_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$cutoff = (Get-Date).AddMinutes(-70)
$items = @()
try {
  $events = @(Get-WinEvent -FilterHashtable @{ LogName = @('System','Application'); Level = @(1,2,3); StartTime = $cutoff } -MaxEvents 80 -ErrorAction Stop)
  foreach ($e in $events) {
    $msg = ''
    if ($e.Message) { $msg = ((($e.Message -split "\\r?\\n") | Select-Object -First 2) -join ' ') }
    $items += [ordered]@{
      ts = ([DateTimeOffset]$e.TimeCreated).ToUnixTimeMilliseconds()
      provider = [string]$e.ProviderName
      id = [int]$e.Id
      level = [int]$e.Level
      log = [string]$e.LogName
      msg = $msg
    }
  }
} catch {}
(ConvertTo-Json -InputObject $items -Compress)
`

interface SysLogLine {
  ts: number
  provider: string
  id: number
  level: number
  log: string
  msg: string
}

export class SystemLogSensor {
  private timer: NodeJS.Timeout | null = null
  private _running = false
  private lastTs = Date.now() - 70_000

  constructor(private emit: (e: UnifiedEvent) => void) {}

  get running(): boolean {
    return this._running
  }

  start(): void {
    if (this._running) return
    this._running = true
    this.poll()
    this.timer = setInterval(() => this.poll(), 60_000)
  }

  stop(): void {
    this._running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private poll(): void {
    if (!this._running) return
    runPowerShell(SYSLOG_SCRIPT, 25000)
      .then((out) => {
        if (!this._running) return
        let arr: SysLogLine[] = []
        try {
          const parsed = JSON.parse(out.trim())
          if (Array.isArray(parsed)) arr = parsed
        } catch { /* 输出异常，下轮再试 */ }
        const fresh = arr.filter((x) => x.ts > this.lastTs && x.ts <= Date.now() + 5000)
        if (fresh.length === 0) return
        this.lastTs = Math.max(...fresh.map((x) => x.ts))

        // 同一 (provider,id) 突发折叠
        const groups = new Map<string, SysLogLine[]>()
        for (const x of fresh) {
          const k = `${x.provider}|${x.id}`
          if (!groups.has(k)) groups.set(k, [])
          groups.get(k)!.push(x)
        }
        for (const [, list] of groups) {
          const head = list[0]
          const msg = sanitizeText(head.msg || '(无消息文本)', 160)
          const repeats = list.length > 6 ? `（同类事件折叠 ×${list.length}）` : ''
          this.emit({
            ts: head.ts,
            source: 'system',
            app: head.provider || 'Windows',
            object: `EventID ${head.id} · ${head.log}`,
            action: head.level <= 2 ? 'error' : 'warn',
            summary: `${msg.text}${repeats}`,
            sensitive: msg.sensitive,
            meta: { level: head.level, repeats: list.length }
          })
        }
      })
      .catch(() => { /* 本轮失败，下轮再试 */ })
  }
}
