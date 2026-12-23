// 学习联动桥：把当天已脱敏的活动聚合成片段，仅在 127.0.0.1 回环提供给知源学伴。
// 隐私口径：不返回窗口标题、完整路径、页面正文、剪贴板与聊天内容；tags 只允许来自内置学术词表。
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { Notification } from 'electron'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { BridgeStatus } from '../../../shared/types'
import { getConfig, isCategoryAllowed, privacyState, todayStr } from './config'
import { API_VERSION, buildDaily, buildSegments } from './studySegments'
export { buildSegments } from './studySegments'
import { audit } from './audit'
import { getCurrentDataDir } from './dataDir'
import { receiveTasks } from './taskBridge'
import { listTasks } from './store'
import { setFocusMode } from './petBridge'

let focusResetTimer: NodeJS.Timeout | null = null

const MAX_REQ_PER_MIN = 30

let server: http.Server | null = null
let port = 0
let token = ''
let startedAt = 0
let discoveryPaths: string[] = []
let lastQueryAt = 0
let requestTimes: number[] = []
const auditedDays = new Set<string>()

// ---------- HTTP ----------
function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const payload = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(payload.length),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(payload)
}

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const [y, m, d] = day.split('-').map(Number)
  const t = new Date(y, m - 1, d).getTime()
  if (!Number.isFinite(t) || new Date(t).getDate() !== d) return false
  return day === todayStr() || day === todayStr(new Date(Date.now() - 86_400_000))
}

function tokenOk(header: string | undefined): boolean {
  const got = (header ?? '').replace(/^Bearer\s+/i, '').trim()
  if (!got || got.length !== token.length) return false
  try {
    return timingSafeEqual(Buffer.from(got), Buffer.from(token))
  } catch {
    return false
  }
}

function rateLimited(): boolean {
  const now = Date.now()
  requestTimes = requestTimes.filter((t) => now - t < 60_000)
  if (requestTimes.length >= MAX_REQ_PER_MIN) return true
  requestTimes.push(now)
  return false
}

function collectorsOn(): boolean {
  return isCategoryAllowed('appWindow') || isCategoryAllowed('files') || isCategoryAllowed('browser')
}

function readBody(req: http.IncomingMessage, limit = 64 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        req.destroy()
        reject(new Error('请求体过大'))
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    if (!url.pathname.startsWith('/bridge/')) {
      sendJson(res, 404, { error: '未知接口' })
      return
    }
    if (!tokenOk(req.headers.authorization)) {
      sendJson(res, 401, { error: 'token 无效或已轮换' })
      return
    }
    if (rateLimited()) {
      sendJson(res, 429, { error: '请求过频' })
      return
    }

    if (url.pathname === '/bridge/health') {
      sendJson(res, 200, {
        ok: true,
        version: API_VERSION,
        support: ['app', 'file', 'browser'],
        capabilities: ['segments', 'daily', 'tasks'],
        collectorOn: collectorsOn(),
        privacy: privacyState()
      })
      return
    }

    // L1：学伴下发任务。任务与采集授权无关，采集暂停时仍可接收/提醒
    if (req.method === 'POST') {
      if (url.pathname === '/bridge/focus/start') {
        // L1 结合器：学伴一键指挥今日镜进入专注（气泡 + 专注安静模式，到期自动解除）
        let body: Record<string, unknown> = {}
        try {
          body = JSON.parse(await readBody(req)) as Record<string, unknown>
        } catch { /* 允许空体 */ }
        const minutes = Math.max(5, Math.min(180, Math.round(Number(body.minutes ?? 25)) || 25))
        const label = String(body.label ?? '').trim().slice(0, 60)
        setFocusMode(true)
        if (focusResetTimer) clearTimeout(focusResetTimer)
        focusResetTimer = setTimeout(() => setFocusMode(false), minutes * 60_000)
        // 专注提醒走系统通知，不依赖桌宠（鲸语联动开关开启时 petBridge 会自行叠加气泡）
        if (Notification.isSupported()) {
          new Notification({
            title: '今日镜 · 专注开始',
            body: `${label || '学习'} · ${minutes} 分钟（安静模式已开启，完成后来勾掉任务）`
          }).show()
        }
        audit('bridge:focus-start', { minutes, label: label.slice(0, 40) })
        sendJson(res, 200, { ok: true, minutes })
        return
      }
      if (url.pathname !== '/bridge/tasks') {
        sendJson(res, 404, { error: '未知接口' })
        return
      }
      let body: unknown
      try {
        body = JSON.parse(await readBody(req))
      } catch (e) {
        sendJson(res, 400, { error: `请求体不是合法 JSON: ${String((e as Error)?.message ?? e).slice(0, 80)}` })
        return
      }
      try {
        const result = receiveTasks(body)
        sendJson(res, 200, { ok: true, ...result })
      } catch (e) {
        sendJson(res, 400, { error: String((e as Error)?.message ?? e).slice(0, 160) })
      }
      return
    }

    // L1 结合器：学伴回查下发任务的今日镜侧状态（进行中/已完成/证据分钟）
    if (req.method === 'GET' && url.pathname === '/bridge/tasks/status') {
      const day = url.searchParams.get('day') ?? todayStr()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        sendJson(res, 400, { error: 'day 格式应为 YYYY-MM-DD' })
        return
      }
      const items = listTasks(day, true)
        .filter((t) => t.source === 'zhiyuan' && t.externalId)
        .map((t) => ({ externalId: t.externalId, status: t.status, evidenceMinutes: t.evidenceMinutes ?? null }))
      sendJson(res, 200, { ok: true, day, items })
      return
    }

    if (req.method !== 'GET') {
      sendJson(res, 405, { error: '仅支持 GET / POST /bridge/tasks' })
      return
    }

    if (privacyState() !== 'on') {
      sendJson(res, 503, { error: '采集已暂停或关闭' })
      return
    }
    if (!collectorsOn()) {
      sendJson(res, 503, { error: '应用窗口/文件/浏览器均未授权采集' })
      return
    }

    const day = url.searchParams.get('date') ?? todayStr()
    if (!validDay(day)) {
      sendJson(res, 400, { error: 'date 仅支持今天或昨天' })
      return
    }

    if (!auditedDays.has(day)) {
      auditedDays.add(day)
      audit('bridge:query', { day })
    }
    lastQueryAt = Date.now()

    if (url.pathname === '/bridge/segments') {
      const raw = Number(url.searchParams.get('minMinutes') ?? '1')
      const minMinutes = Number.isFinite(raw) ? Math.max(0, Math.min(30, Math.floor(raw))) : 1
      sendJson(res, 200, buildSegments(day, minMinutes))
      return
    }
    if (url.pathname === '/bridge/daily') {
      sendJson(res, 200, buildDaily(day))
      return
    }
    sendJson(res, 404, { error: '未知接口' })
  } catch (e) {
    sendJson(res, 500, { error: `桥服务内部错误: ${String((e as Error)?.message ?? e).slice(0, 160)}` })
  }
}

// ---------- 生命周期 ----------
function collectDiscoveryPaths(dataDir: string): string[] {
  const out = [path.join(dataDir, 'bridge.json')]
  const current = getCurrentDataDir()
  // 数据目录可能已迁移：默认目录与当前目录各写一份，知源学伴任一路径都能发现
  if (current && path.resolve(current) !== path.resolve(dataDir)) {
    out.push(path.join(current, 'bridge.json'))
  }
  return [...new Set(out)]
}

export function startBridge(dataDir: string): void {
  if (server) return
  token = randomBytes(24).toString('hex')
  discoveryPaths = collectDiscoveryPaths(dataDir)
  const srv = http.createServer((req, res) => { void handle(req, res) })
  srv.on('error', (e) => {
    audit('bridge:error', { message: String(e?.message ?? e).slice(0, 120) })
    server = null
    port = 0
  })
  srv.listen(0, '127.0.0.1', () => {
    const addr = srv.address()
    port = typeof addr === 'object' && addr ? addr.port : 0
    startedAt = Date.now()
    requestTimes = []
    auditedDays.clear()
    const content = JSON.stringify({
      port,
      token,
      pid: process.pid,
      startedAt,
      version: API_VERSION,
      capabilities: ['app', 'file', 'browser', 'tasks']
    })
    for (const p of discoveryPaths) {
      try {
        fs.writeFileSync(p, content, { encoding: 'utf8', mode: 0o600 })
      } catch (e) {
        audit('bridge:error', { message: `写入发现文件失败: ${String(e).slice(0, 100)}` })
      }
    }
    server = srv
    audit('bridge:start', { port })
  })
}

export function stopBridge(): void {
  const wasRunning = server !== null
  if (server) {
    const srv = server
    server = null
    port = 0
    startedAt = 0
    try { srv.close() } catch { /* 忽略 */ }
  }
  for (const p of discoveryPaths) {
    try { fs.rmSync(p, { force: true }) } catch { /* 忽略 */ }
  }
  discoveryPaths = []
  if (wasRunning) audit('bridge:stop', {})
}

/** 按配置同步桥服务状态；配置未开启时确保已停止 */
export function syncBridge(dataDir: string): void {
  if (getConfig().bridge?.enabled) startBridge(dataDir)
  else stopBridge()
}

export function getBridgeStatus(): BridgeStatus {
  return {
    enabled: !!getConfig().bridge?.enabled,
    running: !!server,
    port: server ? port : 0,
    startedAt: server ? startedAt : 0,
    lastQueryAt,
    apiVersion: API_VERSION
  }
}
