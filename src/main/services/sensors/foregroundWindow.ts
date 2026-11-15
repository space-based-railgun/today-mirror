// 前台窗口传感器：常驻 PowerShell 通过 user32 轮询（2.5s）
// 仅变化时 + 每 30s 心跳输出 JSONL；携带键盘/鼠标空闲秒数（GetLastInputInfo）。
// 空闲 ≥5 分钟的事件标记 idle=true，不计入专注/时长统计。
import type { UnifiedEvent } from '../../../../shared/types'
import { sanitizeText } from '../sanitize'
import { isAppExcluded, isTitleExcluded } from './exclusions'
import { spawnPersistentPowerShell, type PersistentPs } from '../ps'

const FOREGROUND_SCRIPT = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class FGWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [StructLayout(LayoutKind.Sequential)] public struct LASTINPUTINFO { public uint cbSize; public uint dwTime; }
  [DllImport("user32.dll")] public static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);
  [DllImport("kernel32.dll")] public static extern uint GetTickCount();
}
"@
$cache = @{}
$last = ''
$lastEmit = 0
$info = New-Object FGWin+LASTINPUTINFO
$info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
while ($true) {
  try {
    $h = [FGWin]::GetForegroundWindow()
    if ($h -ne [IntPtr]::Zero) {
      $sb = New-Object System.Text.StringBuilder 1024
      [void][FGWin]::GetWindowText($h, $sb, 1024)
      $title = $sb.ToString()
      $wpid = [uint32]0
      [void][FGWin]::GetWindowThreadProcessId($h, [ref]$wpid)
      $proc = ''
      if ($wpid -gt 0) {
        if (-not $cache.ContainsKey($wpid)) {
          try { $cache[$wpid] = (Get-Process -Id $wpid -ErrorAction Stop).ProcessName } catch { $cache[$wpid] = '' }
        }
        $proc = $cache[$wpid]
      }
      [void][FGWin]::GetLastInputInfo([ref]$info)
      $idleSec = [int](([FGWin]::GetTickCount() - $info.dwTime) / 1000)
      $key = "$wpid|$title"
      $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
      if ($key -ne $last -or ($nowMs - $lastEmit) -ge 30000) {
        $last = $key
        $lastEmit = $nowMs
        $obj = @{ ts = $nowMs; proc = $proc; pid = $wpid; title = $title; idle = $idleSec }
        ($obj | ConvertTo-Json -Compress)
      }
    }
  } catch {}
  Start-Sleep -Milliseconds 2500
}
`

interface FgLine {
  ts: number
  proc: string
  pid: number
  title: string
  idle: number
}

const IDLE_THRESHOLD_SEC = 300

export class ForegroundSensor {
  private ps: PersistentPs | null = null
  private _running = false

  constructor(
    private emit: (e: UnifiedEvent) => void,
    private onForeground: (fg: { proc: string; title: string; ts: number; idleSec: number }) => void,
    private onCrash: () => void
  ) {}

  get running(): boolean {
    return this._running
  }

  start(): void {
    if (this._running) return
    this._running = true
    let restarts = 0
    const boot = () => {
      this.ps = spawnPersistentPowerShell(
        FOREGROUND_SCRIPT,
        (line) => {
          try {
            const m = JSON.parse(line) as FgLine
            if (!m.proc) return
            const idle = m.idle ?? 0
            this.onForeground({ proc: m.proc, title: m.title ?? '', ts: m.ts, idleSec: idle })
            if (isAppExcluded(m.proc)) return
            if (isTitleExcluded(m.title ?? '')) return
            const s = sanitizeText(`${m.proc} · ${m.title ?? ''}`, 200)
            this.emit({
              ts: m.ts,
              source: 'app',
              app: m.proc,
              windowTitle: m.title ?? '',
              action: 'focus',
              summary: s.text,
              sensitive: s.sensitive,
              idle: idle >= IDLE_THRESHOLD_SEC
            })
          } catch { /* 跳过坏行 */ }
        },
        () => {
          if (!this._running) return
          restarts++
          if (restarts <= 3) {
            setTimeout(() => {
              if (this._running) boot()
            }, 2000 * restarts)
          } else {
            this.onCrash()
          }
        }
      )
    }
    boot()
  }

  stop(): void {
    this._running = false
    this.ps?.stop()
    this.ps = null
  }
}
