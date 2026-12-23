// 轻能管家。默认使用应用自带的 Win32 内核，兼容用户指定的 core.py。
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable } from 'node:stream'
import * as path from 'node:path'
import { app, powerMonitor } from 'electron'
import { existsSync } from 'node:fs'
import { isAppExcluded } from './exclusions'
import { resolveCoreScript, resolvePython } from '../python'
import type { PowerSample, PowerScope } from '../../../../shared/types'

export type PowerSink = (sample: PowerSample) => void

function scopeOf(v: unknown): PowerScope {
  return v === 'system' || v === 'cpu' || v === 'estimate' ? v : 'none'
}

function mapWire(d: Record<string, unknown>, builtin: boolean): PowerSample | null {
  const ts = Number(d['ts'] ?? Date.now())
  const cpu = (d['cpu'] ?? {}) as Record<string, unknown>
  const mem = (d['mem'] ?? {}) as Record<string, unknown>
  const power = (d['power'] ?? {}) as Record<string, unknown>
  const battery = (d['battery'] ?? {}) as Record<string, unknown>
  const meta = (d['meta'] ?? {}) as Record<string, unknown>
  const appsRaw = Array.isArray(d['apps']) ? (d['apps'] as Array<Record<string, unknown>>) : []
  const w = power['w'] === null || power['w'] === undefined ? null : Number(power['w'])
  return {
    ts: Number.isFinite(ts) ? ts : Date.now(),
    source: builtin ? 'win32' : 'python',
    packageW: typeof power.package_w === 'number' ? power.package_w : undefined,
    sampleMs: typeof meta.sample_ms === 'number' ? meta.sample_ms : undefined,
    uptimeSec: typeof meta.uptime === 'number' ? meta.uptime : undefined,
    cpuPct: cpu['pct'] === undefined ? null : Math.round(Number(cpu['pct']) * 100) / 100,
    cpuModel: typeof cpu['model'] === 'string' ? cpu['model'] : undefined,
    cores: cpu['cores'] === undefined ? undefined : Number(cpu['cores']),
    memUsedGb: mem['used_gb'] === undefined ? undefined : Number(mem['used_gb']),
    memTotalGb: mem['total_gb'] === undefined ? undefined : Number(mem['total_gb']),
    memPct: mem['pct'] === undefined ? undefined : Number(mem['pct']),
    powerW: w !== null && Number.isFinite(w) && w > 0 ? w : null,
    powerScope: scopeOf(power['scope']),
    powerLabel: typeof power.label === 'string' ? power.label : power.scope === 'system' ? '电池放电实测' :
      power.package_w != null ? 'CPU 封装实测加固定开销估算' : '按 CPU 负载估算',
    batteryPct: battery['pct'] === undefined ? null : (battery['pct'] === null ? null : Number(battery['pct'])),
    plugged: power['plugged'] === undefined || power['plugged'] === null ? null : Boolean(power['plugged']),
    apps: appsRaw.filter(a=>a && typeof a.name==='string' && !isAppExcluded(a.name)).map((a) => ({
      pid: Number(a['pid'] ?? 0),
      name: String(a['name'] ?? ''),
      instances: Number(a.instances ?? 1),
      cpuPct: Number(a['cpu_pct'] ?? 0),
      memGb: Number(a['mem_gb'] ?? 0),
      powerW: Number(a['power_w'] ?? 0)
    })),
    notes: Array.isArray(meta['errors']) ? (meta['errors'] as string[]) : undefined
  }
}

export class PowerSensor {
  private builtin = false
  private highSince = new Map<string,number>()
  private active = false
  get running(): boolean {
    return this.active || !!this.retryTimer
  }
  latest: PowerSample | null = null
  capacityWh: number | null = null
  /** 面向用户的状态说明（未运行原因 / 降级说明） */
  message = '未启动'
  private probe: AbortController | null = null

  private child: ChildProcessByStdio<null, Readable, Readable> | null = null
  private stopping = false
  private buf = ''
  private retryTimer: NodeJS.Timeout | null = null
  private nativeTimer: NodeJS.Timeout | null = null
  private failures = 0
  private lastStderr = ''

  constructor(
    private sink: PowerSink,
    private getOptions: () => { scriptPath?: string; pythonPath?: string; intervalSec?: number }
  ) {}

  start(): void {
    if (this.running) return
    this.stopping = false
    const opt = this.getOptions()
    const exe = path.join(app.getAppPath(),'native','bin','energy.exe')
    this.builtin = existsSync(exe) && !(opt.scriptPath && existsSync(opt.scriptPath))
    if (this.builtin) {
      this.active = true
      this.startProcess(exe,exe,opt.intervalSec)
      return
    }
    const script = resolveCoreScript(opt.scriptPath)
    if (!script) {
      this.startNative('未找到内置采样器')
      return
    }
    this.active = true
    this.message = '正在检查 Python 采样环境'
    const probe = new AbortController()
    this.probe = probe
    void resolvePython(opt.pythonPath, probe.signal).catch(() => null).then((python) => {
      if (probe.signal.aborted) return
      this.probe = null
      this.startProcess(script, python, opt.intervalSec)
    })
  }

  private startProcess(script: string, python: string | null, intervalSec?: number): void {
    if (!python) {
      this.startNative('未找到可用的 Python（需能 import psutil）')
      return
    }
    const interval = Math.max(2, Math.min(60, Number(intervalSec) || 5))
    this.buf = ''
    this.lastStderr = ''
    this.message = (this.builtin ? '内置 Win32' : path.basename(python)) + ' · 每 ' + interval + ' 秒采样'
    try {
      // 强制 Python 子进程用 UTF-8 写 stdout：GUI 环境下默认编码会退回系统
      // 区域（GBK），中文 label 会被 Node 按 UTF-8 解码成乱码菱形
      const child = spawn(
        python,
        this.builtin ? [String(process.pid),String(interval)] : [script, '--watch', '--interval', String(interval), '--ndjson'],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
        }
      )
      this.child = child
      child.stdout.setEncoding('utf8')
      child.stderr.setEncoding('utf8')
      child.stdout.on('data', (chunk: string) => {
        if (this.child === child) this.onData(chunk)
      })
      child.stderr.on('data', (chunk: string) => {
        if (this.child === child) this.lastStderr = chunk.trim().slice(-300)
      })
      child.once('close', (code) => {
        if (this.child === child) this.onExit(code)
      })
      child.on('error', (err) => {
        if (this.child === child) this.lastStderr = String(err)
      })
    } catch (e) {
      this.message = `启动采样进程失败：${String(e)}`
      this.active = false
      this.scheduleRetry()
    }
  }

  private onData(chunk: string): void {
    this.buf += chunk
    let idx = this.buf.indexOf('\n')
    while (idx >= 0) {
      const line = this.buf.slice(0, idx).trim()
      this.buf = this.buf.slice(idx + 1)
      idx = this.buf.indexOf('\n')
      if (!line) continue
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(line) as Record<string, unknown>
      } catch {
        continue
      }
      if (parsed['ready']) {
        this.failures = 0
        continue
      }
      if (parsed['error']) {
        this.message = `采样内核报错：${String(parsed['error']).slice(0, 120)}`
        continue
      }
      const sample = mapWire(parsed,this.builtin)
      if (!sample) continue
      // 首帧（CPU/功率基线未建立）丢弃，避免出现 0 W 假数据
      if (sample.notes?.length && sample.powerW === null) continue
      // 同名进程持续高负载才提示。采样中断后重新计时，只提醒，不操作进程。
      if (!this.latest || sample.ts-this.latest.ts>65_000) this.highSince.clear()
      const warnings:string[] = []
      const high = new Map<string,number>()
      for (const a of sample.apps) {
        const cpu = this.builtin ? a.cpuPct : a.cpuPct / (sample.cores || 1)
        const heavy = cpu>=30 ? 'CPU 占用超过 30%' :
          sample.memTotalGb && a.memGb>=sample.memTotalGb*0.2 ? '内存占用超过 20%' : ''
        if (!heavy) continue
        const key = a.name+' '+heavy
        const start = this.highSince.get(key) ?? sample.ts
        high.set(key,start)
        if (sample.ts-start>=60_000) warnings.push(key+'，持续 '+Math.floor((sample.ts-start)/60_000)+' 分钟')
      }
      this.highSince=high
      sample.warnings=warnings
      this.latest = sample
      const cap = (parsed['battery'] as Record<string, unknown> | undefined)?.['capacity_wh']
      if (typeof cap === 'number' && cap > 10) this.capacityWh = cap
      // 功率口径已在面板徽章展示（scopeText），状态行保持启动时的简短说明，
      // 不再每帧覆盖成长中文 label——既重复又曾因编码问题渲染成乱码
      this.failures = 0
      this.sink(sample)
    }
  }

  private onExit(code: number | null): void {
    this.latest = null
    this.highSince.clear()
    this.child = null
    this.active = false
    if (this.stopping) return
    const hint = this.lastStderr ? `：${this.lastStderr.slice(0, 120)}` : ''
    this.message = `采样进程退出（code ${code ?? '?'}）${hint}`
    this.failures++
    // 连续失败 3 次就降级为原生采样，不再反复拉起
    if (this.failures >= 3) {
      this.startNative('内核连续启动失败，已降级为仅电池/内存采样')
      return
    }
    this.scheduleRetry()
  }

  private scheduleRetry(): void {
    if (this.retryTimer) return
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null
      if (!this.stopping) this.start()
    }, 15_000)
  }

  /** 降级：Electron 只能可靠拿到电池插拔状态与系统内存，功率留空并标注原因 */
  private startNative(reason: string): void {
    this.active = true
    this.message = `${reason} · 已降级（仅电池与内存）`
    const emit = () => {
      let memUsed: number | undefined
      let memTotal: number | undefined
      let memPct: number | undefined
      try {
        const info = process.getSystemMemoryInfo()
        memTotal = info.total / 1024 / 1024
        memUsed = (info.total - info.free) / 1024 / 1024
        memPct = memTotal > 0 ? Math.round((memUsed / memTotal) * 1000) / 10 : undefined
      } catch { /* 非 Windows 忽略 */ }
      let plugged: boolean | null = null
      try {
        plugged = !powerMonitor.isOnBatteryPower()
      } catch { /* 无电池设备 */ }
      const sample: PowerSample = {
        ts: Date.now(),
        source: 'native',
        cpuPct: null,
        memUsedGb: memUsed === undefined ? undefined : Math.round(memUsed * 100) / 100,
        memTotalGb: memTotal === undefined ? undefined : Math.round(memTotal * 100) / 100,
        memPct,
        powerW: null,
        powerScope: 'none',
        powerLabel: '未接入功率采样',
        batteryPct: null,
        plugged,
        apps: [],
        notes: [reason]
      }
      this.latest = sample
      this.sink(sample)
    }
    emit()
    this.nativeTimer = setInterval(emit, 30_000)
  }

  stop(): void {
    this.latest = null
    this.highSince.clear()
    this.stopping = true
    this.probe?.abort()
    this.probe = null
    if (this.retryTimer) {
      clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    if (this.nativeTimer) {
      clearInterval(this.nativeTimer)
      this.nativeTimer = null
    }
    try {
      this.child?.kill()
    } catch { /* 已退出 */ }
    this.child = null
    this.active = false
    this.failures = 0
    this.message = '未启动'
  }
}
