// 系统情报桥：把「系统情报站」collectors.py --intel-json 的结论读进今日镜
// 只做一件事——日报里能带一句「这台电脑今天有没有事」，不采集、不写别人的库
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { app } from 'electron'
import { getConfig } from './config'
import { resolveCoreScript, resolvePython, runPython } from './python'

export interface IntelFinding {
  key: string
  severity: 'danger' | 'warn' | 'info' | 'ok'
  title: string
  detail: string
}

export interface IntelBrief {
  ok: boolean
  /** 读取时间（本地） */
  generatedAt: number
  /** 情报站上次真实采集的时间，null 表示还没采集过 */
  collectedAt: string | null
  machine: {
    model?: string
    cpu?: string
    cores?: number
    threads?: number
    memGb?: number
    uptimeH?: number
    build?: string
  }
  battery: { healthPct?: number; fullWh?: number; designWh?: number; cycles?: number } | null
  volumes: Array<{ letter?: string; freePct?: number; freeGb?: number; sizeGb?: number }>
  counts: { danger: number; warn: number; info: number; wardenFired: number }
  findings: IntelFinding[]
  /** 读取失败/未采集时的说明，成功时为空 */
  message?: string
}

const CACHE_TTL = 10 * 60 * 1000
let cache: { brief: IntelBrief; ts: number } | null = null

/** collectors.py 位置：与 core.py 同目录（同样支持配置里指定的 core.py 路径） */
function resolveCollectors(scriptPath?: string): string | null {
  const dirs: string[] = []
  const core = resolveCoreScript(scriptPath)
  if (core) dirs.push(path.dirname(core))
  dirs.push(path.join(os.homedir(), 'Desktop', '轻能管家-Windows桌面版'))
  try {
    dirs.push(path.join(app.getAppPath(), 'resources'))
  } catch { /* app 未就绪 */ }
  for (const d of dirs) {
    const file = path.join(d, 'collectors.py')
    try {
      if (fs.existsSync(file)) return file
    } catch { /* 忽略 */ }
  }
  return null
}

function num(v: unknown): number | undefined {
  const n = Number(v)
  return Number.isFinite(n) ? n : undefined
}

function mapBrief(raw: Record<string, unknown>, now: number): IntelBrief {
  const m = (raw['machine'] ?? {}) as Record<string, unknown>
  const b = raw['battery'] as Record<string, unknown> | null | undefined
  const c = (raw['counts'] ?? {}) as Record<string, unknown>
  const rows = Array.isArray(raw['findings']) ? (raw['findings'] as Array<Record<string, unknown>>) : []
  const sev = (v: unknown): IntelFinding['severity'] =>
    v === 'danger' || v === 'warn' || v === 'ok' ? v : 'info'
  return {
    ok: raw['ok'] !== false,
    generatedAt: now,
    collectedAt: typeof raw['collected_at'] === 'string' ? raw['collected_at'] : null,
    machine: {
      model: typeof m['model'] === 'string' ? m['model'] : undefined,
      cpu: typeof m['cpu'] === 'string' ? m['cpu'] : undefined,
      cores: num(m['cores']),
      threads: num(m['threads']),
      memGb: num(m['mem_gb']),
      uptimeH: num(m['uptime_h']),
      build: typeof m['build'] === 'string' ? m['build'] : undefined
    },
    battery: b
      ? {
          healthPct: num(b['health_pct']),
          fullWh: num(b['full_wh']),
          designWh: num(b['design_wh']),
          cycles: num(b['cycles'])
        }
      : null,
    volumes: (Array.isArray(raw['volumes']) ? (raw['volumes'] as Array<Record<string, unknown>>) : []).map(
      (v) => ({
        letter: typeof v['letter'] === 'string' ? v['letter'] : undefined,
        freePct: num(v['free_pct']),
        freeGb: num(v['free_gb']),
        sizeGb: num(v['size_gb'])
      })
    ),
    counts: {
      danger: num(c['danger']) ?? 0,
      warn: num(c['warn']) ?? 0,
      info: num(c['info']) ?? 0,
      wardenFired: num(c['warden_fired']) ?? 0
    },
    findings: rows.map((r) => ({
      key: String(r['key'] ?? ''),
      severity: sev(r['severity']),
      title: String(r['title'] ?? ''),
      detail: String(r['detail'] ?? '')
    })),
    message: typeof raw['message'] === 'string' ? raw['message'] : undefined
  }
}

/**
 * 读一份系统情报结论。
 * - 默认走 10 分钟缓存，日报/界面反复调用不会反复拉 Python
 * - 调用方需先确认「系统观测」开关已打开（与能耗共用 energy 开关）
 * - 任何失败都返回 null 并写入 lastError，不影响调用方
 */
export async function readIntelBrief(opts: { days?: number; force?: boolean } = {}): Promise<IntelBrief | null> {
  if (!getConfig().energy?.enabled) return null
  const now = Date.now()
  if (!opts.force && cache && now - cache.ts < CACHE_TTL) return cache.brief

  const cfg = getConfig().energy
  const script = resolveCollectors(cfg?.scriptPath)
  if (!script) {
    lastError = '未找到 collectors.py（可在设置里填写轻能管家 core.py 的路径）'
    return null
  }
  const python = await resolvePython(cfg?.pythonPath)
  if (!getConfig().energy?.enabled) return null
  if (!python) {
    lastError = '未找到可用的 Python（需能 import psutil）'
    return null
  }
  try {
    const out = await runPython(python, [script, '--intel-json', '--days', String(opts.days ?? 7)], 15_000)
    if (!getConfig().energy?.enabled) return null
    const parsed = JSON.parse(out.trim()) as Record<string, unknown>
    const brief = mapBrief(parsed, now)
    cache = { brief, ts: now }
    lastError = null
    return brief
  } catch (e) {
    lastError = `读取情报失败：${String(e).slice(0, 160)}`
    return null
  }
}

/** 最近一次读取失败的原因，给界面/日志用 */
export let lastError: string | null = null

export function clearIntelCache(): void {
  cache = null
}
