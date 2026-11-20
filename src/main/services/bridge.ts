// 学习联动桥：把当天已脱敏的活动聚合成片段，仅在 127.0.0.1 回环提供给知源学伴。
// 隐私口径：不返回窗口标题、完整路径、页面正文、剪贴板与聊天内容；tags 只允许来自内置学术词表。
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { Notification } from 'electron'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type {
  BridgeDailyResponse,
  BridgeHint,
  BridgeSegment,
  BridgeSegmentsResponse,
  BridgeStatus
} from '../../../shared/types'
import { getConfig, isCategoryAllowed, privacyState, todayStr } from './config'
import { getRawEventsRange, type RawRow } from './store'
import { dayBounds } from './time'
import { audit } from './audit'
import { getCurrentDataDir } from './dataDir'
import { receiveTasks } from './taskBridge'
import { listTasks } from './store'
import { setFocusMode } from './petBridge'

let focusResetTimer: NodeJS.Timeout | null = null

const API_VERSION = '1.1'
const MAX_REQ_PER_MIN = 30
const MAX_SEGMENTS = 2000
const MAX_HINTS = 120
const SAMPLE_CAP_MS = 30 * 60_000
const SPAN_GAP_MS = 5 * 60_000
const MAX_SPAN_MS = 4 * 3600_000
const WINDOW_PAD_MS = 2 * 60_000

let server: http.Server | null = null
let port = 0
let token = ''
let startedAt = 0
let discoveryPaths: string[] = []
let lastQueryAt = 0
let requestTimes: number[] = []
const auditedDays = new Set<string>()

// ---------- 学术词表：只有命中这里的词才可能出现在片段 tags 里 ----------
const ACADEMIC_TERMS: { term: string; subject?: string }[] = [
  // 线性代数
  { term: '线性代数', subject: 'linear_algebra' }, { term: '线代', subject: 'linear_algebra' },
  { term: '矩阵', subject: 'linear_algebra' }, { term: '行列式', subject: 'linear_algebra' },
  { term: '特征值', subject: 'linear_algebra' }, { term: '特征向量', subject: 'linear_algebra' },
  { term: '二次型', subject: 'linear_algebra' }, { term: '正交', subject: 'linear_algebra' },
  { term: '线性相关', subject: 'linear_algebra' }, { term: '线性无关', subject: 'linear_algebra' },
  { term: '初等变换', subject: 'linear_algebra' }, { term: '可逆', subject: 'linear_algebra' },
  { term: '相似', subject: 'linear_algebra' }, { term: '对角化', subject: 'linear_algebra' },
  { term: '伴随矩阵', subject: 'linear_algebra' }, { term: '基础解系', subject: 'linear_algebra' },
  // 数学分析
  { term: '数学分析', subject: 'calculus' }, { term: '数分', subject: 'calculus' },
  { term: '高等数学', subject: 'calculus' }, { term: '高数', subject: 'calculus' },
  { term: '微积分', subject: 'calculus' }, { term: '极限', subject: 'calculus' },
  { term: '导数', subject: 'calculus' }, { term: '微分', subject: 'calculus' },
  { term: '积分', subject: 'calculus' }, { term: '级数', subject: 'calculus' },
  { term: '泰勒', subject: 'calculus' }, { term: '洛必达', subject: 'calculus' },
  { term: '中值定理', subject: 'calculus' }, { term: '偏导', subject: 'calculus' },
  { term: '重积分', subject: 'calculus' }, { term: '微分方程', subject: 'calculus' },
  { term: '收敛', subject: 'calculus' },
  // C 语言
  { term: 'c语言', subject: 'c_lang' }, { term: 'c程序设计', subject: 'c_lang' },
  { term: '指针', subject: 'c_lang' }, { term: '结构体', subject: 'c_lang' },
  { term: '链表', subject: 'c_lang' }, { term: '递归', subject: 'c_lang' },
  { term: '数组', subject: 'c_lang' }, { term: '内存泄漏', subject: 'c_lang' },
  { term: '头文件', subject: 'c_lang' }, { term: '编译', subject: 'c_lang' },
  // 生物
  { term: '生物', subject: 'biology' }, { term: '细胞', subject: 'biology' },
  { term: '线粒体', subject: 'biology' }, { term: '光合', subject: 'biology' },
  { term: '呼吸作用', subject: 'biology' }, { term: '遗传', subject: 'biology' },
  { term: '基因', subject: 'biology' }, { term: 'dna', subject: 'biology' },
  { term: '染色体', subject: 'biology' }, { term: '酶', subject: 'biology' },
  { term: '生态系统', subject: 'biology' }, { term: '种群', subject: 'biology' },
  // 化学
  { term: '化学', subject: 'chemistry' }, { term: '摩尔', subject: 'chemistry' },
  { term: '化学键', subject: 'chemistry' }, { term: '平衡', subject: 'chemistry' },
  { term: '酸碱', subject: 'chemistry' }, { term: 'ph值', subject: 'chemistry' },
  { term: '氧化', subject: 'chemistry' }, { term: '还原', subject: 'chemistry' },
  { term: '电解', subject: 'chemistry' }, { term: '有机', subject: 'chemistry' },
  { term: '官能团', subject: 'chemistry' }, { term: '滴定', subject: 'chemistry' },
  // 通用学习信号（不指向具体科目，但提高“像学习”的置信度）
  { term: '习题' }, { term: '试卷' }, { term: '期中' }, { term: '期末' },
  { term: '复习' }, { term: '讲义' }, { term: '笔记' }, { term: '作业' },
  { term: '实验报告' }, { term: '课件' }, { term: '网课' }, { term: '课程' },
  { term: '教程' }, { term: '真题' }, { term: '考研' }, { term: '考试' },
  { term: 'mooc' }, { term: 'coursera' }
]

// ---------- 应用类别与先验 ----------
type AppClass = 'office' | 'reader' | 'ide' | 'browser' | 'media' | 'game' | 'chat' | 'other'

const APP_CLASS_RULES: { cls: AppClass; names: string[] }[] = [
  { cls: 'office', names: ['winword', 'excel', 'powerpnt', 'wps', 'et', 'wpp', 'onenote', 'visio', 'outlook'] },
  { cls: 'reader', names: ['acrobat', 'acrord32', 'sumatrapdf', 'foxitreader', 'foxitpdfreader', 'zotero', 'calibre', 'mupdf', 'pdf'] },
  { cls: 'ide', names: ['code', 'code - insiders', 'pycharm', 'pycharm64', 'idea64', 'webstorm', 'clion', 'goland', 'sublime_text', 'notepad++', 'notepad3', 'devenv', 'matlab'] },
  { cls: 'browser', names: ['msedge', 'chrome', 'firefox', 'opera', 'brave', '360se', '360chrome', 'qqbrowser', 'sogouexplorer'] },
  { cls: 'media', names: ['potplayermini64', 'potplayer', 'vlc', 'cloudmusic', 'qqmusic', 'spotify', 'iqiyi', 'youku', 'bilibili', 'douyin', 'tiktok'] },
  { cls: 'game', names: ['steam', 'epicgameslauncher', 'leagueclient', 'genshinimpact', 'yuanshen', 'javaw', 'rustedwarfare', 'minecraft'] },
  { cls: 'chat', names: ['wechat', 'weixin', 'qq', 'telegram', 'discord', 'dingtalk', 'feishu', 'lark', 'slack'] }
]

const CLASS_BASE: Record<AppClass, number> = {
  office: 0.4,
  reader: 0.4,
  ide: 0.35,
  browser: 0.22,
  media: 0.05,
  game: 0.02,
  chat: 0.05,
  other: 0.1
}

function classifyApp(app: string): AppClass {
  const a = app.toLowerCase()
  for (const rule of APP_CLASS_RULES) {
    if (rule.names.some((n) => a === n || a.includes(n))) return rule.cls
  }
  return 'other'
}

// ---------- 词表提取 ----------
function extractTags(text: string): { tags: string[]; subjectHint?: string } {
  const hay = text.toLowerCase()
  const hits: { term: string; subject?: string }[] = []
  for (const t of ACADEMIC_TERMS) {
    if (t.term.length < 2) continue
    if (hay.includes(t.term)) hits.push(t)
  }
  hits.sort((a, b) => b.term.length - a.term.length)
  const tags = [...new Set(hits.map((h) => h.term))].slice(0, 3)
  const weight = new Map<string, number>()
  for (const h of hits) {
    if (!h.subject) continue
    weight.set(h.subject, (weight.get(h.subject) ?? 0) + h.term.length)
  }
  let subjectHint: string | undefined
  let best = 0
  for (const [s, w] of weight) {
    if (w > best) {
      best = w
      subjectHint = s
    }
  }
  return { tags, subjectHint }
}

function extOf(text: string): string {
  const m = /\.([a-z0-9]{1,8})\s*$/i.exec(text.trim())
  return m ? m[1].toLowerCase() : '(无扩展名)'
}

// ---------- 聚合 ----------
interface Span {
  app: string
  start: number
  end: number
  texts: string[]
}

function buildSpans(day: string): { spans: Span[]; rows: RawRow[] } {
  const [from, to] = dayBounds(day)
  const rows = getRawEventsRange(day, from, to)
  const samples = rows
    .filter((r) => r.source === 'app' && r.action === 'focus')
    .map((r) => ({ ts: r.ts, app: r.app, idle: !!r.idle, summary: r.summary }))
    .sort((a, b) => a.ts - b.ts)

  const spans: Span[] = []
  const nowCap = Math.min(Date.now(), to)
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    if (s.idle) continue
    const next = i + 1 < samples.length ? samples[i + 1].ts : nowCap
    const dur = Math.max(0, Math.min(next - s.ts, SAMPLE_CAP_MS))
    if (dur < 2500) continue // 当天最后一个采样点，尚未形成可计时的片段
    const start = s.ts
    const end = Math.min(start + dur, to)
    const prev = spans[spans.length - 1]
    if (prev && prev.app === s.app && start - prev.end < SPAN_GAP_MS && start >= prev.end) {
      prev.end = Math.max(prev.end, end)
      prev.texts.push(s.summary)
    } else {
      spans.push({ app: s.app, start, end, texts: [s.summary] })
    }
  }
  for (const sp of spans) {
    if (sp.end - sp.start > MAX_SPAN_MS) sp.end = sp.start + MAX_SPAN_MS
  }
  return { spans, rows }
}

function spanText(sp: Span, rows: RawRow[]): string {
  const parts = [...sp.texts]
  const lo = sp.start - WINDOW_PAD_MS
  const hi = sp.end + WINDOW_PAD_MS
  for (const r of rows) {
    if (r.ts < lo || r.ts > hi) continue
    if (r.source === 'file') {
      parts.push(r.object ?? '', r.summary)
    } else if (r.source === 'browser' && r.action === 'visit') {
      parts.push(r.object ?? '', r.summary)
    }
  }
  return parts.join(' ').slice(0, 4000)
}

export function buildSegments(day: string, minMinutes: number): BridgeSegmentsResponse {
  const { spans, rows } = buildSpans(day)
  const segments: BridgeSegment[] = []
  for (const sp of spans) {
    const minutes = Math.round((sp.end - sp.start) / 60000)
    if (minutes < minMinutes) continue
    const cls = classifyApp(sp.app)
    const { tags, subjectHint } = extractTags(spanText(sp, rows))
    const confidence = Math.max(
      0.03,
      Math.min(0.92, CLASS_BASE[cls] + (subjectHint ? 0.18 : 0) + Math.min(3, tags.length) * 0.08)
    )
    segments.push({
      id: createHash('sha1').update(`app|${sp.app}|${sp.start}|${sp.end}`).digest('hex').slice(0, 12),
      start: sp.start,
      end: sp.end,
      minutes,
      source: 'app',
      app: sp.app,
      target: cls,
      tags,
      subjectHint,
      confidence: Math.round(confidence * 100) / 100,
      idle: false
    })
    if (segments.length >= MAX_SEGMENTS) break
  }

  // 文件/浏览器的弱提示：只聚合“目标 + 命中的学术词”，不含原文
  const hintMap = new Map<string, BridgeHint>()
  for (const r of rows) {
    let source: 'file' | 'browser'
    let target: string
    if (r.source === 'file') {
      source = 'file'
      target = extOf(r.object || r.summary)
    } else if (r.source === 'browser' && r.action === 'visit') {
      source = 'browser'
      target = r.object || '(未知域名)'
    } else {
      continue
    }
    const { tags, subjectHint } = extractTags(`${r.object ?? ''} ${r.summary}`)
    if (tags.length === 0) continue
    const key = `${source}|${target}|${tags.join(',')}`
    const prev = hintMap.get(key)
    if (prev) prev.count++
    else hintMap.set(key, { source, target, tags, subjectHint, count: 1 })
  }
  const hints = [...hintMap.values()].sort((a, b) => b.count - a.count).slice(0, MAX_HINTS)

  return {
    apiVersion: API_VERSION,
    date: day,
    generatedAt: Date.now(),
    truncated: segments.length >= MAX_SEGMENTS,
    segments,
    hints
  }
}

function buildDaily(day: string): BridgeDailyResponse {
  const { spans } = buildSpans(day)
  const byHour = new Array(24).fill(0) as number[]
  const byApp = new Map<string, number>()
  let activeMs = 0
  let focusMs = 0
  for (const sp of spans) {
    const ms = Math.max(0, sp.end - sp.start)
    activeMs += ms
    if (ms >= 25 * 60_000) focusMs += ms
    byApp.set(sp.app, (byApp.get(sp.app) ?? 0) + ms)
    const startH = new Date(sp.start).getHours()
    const endH = new Date(sp.end).getHours()
    const slots = Math.max(1, endH - startH + 1)
    for (let h = startH; h <= endH && h < 24; h++) byHour[h] += Math.round(ms / 60000 / slots)
  }
  return {
    apiVersion: API_VERSION,
    date: day,
    activeMinutes: Math.round(activeMs / 60000),
    focusMinutes: Math.round(focusMs / 60000),
    switchCount: Math.max(0, spans.length - 1),
    byApp: [...byApp.entries()]
      .map(([app, ms]) => ({ app, minutes: Math.round(ms / 60000) }))
      .filter((x) => x.minutes >= 1)
      .sort((a, b) => b.minutes - a.minutes)
      .slice(0, 20),
    byHour
  }
}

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
