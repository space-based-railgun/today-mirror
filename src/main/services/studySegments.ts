// 学习片段聚合与标签提取，供 HTTP 桥和任务回写共用。
import { createHash } from 'node:crypto'
import type { BridgeDailyResponse, BridgeHint, BridgeSegment, BridgeSegmentsResponse } from '../../../shared/types'
import { getRawEventsRange, type RawRow } from './store'
import { dayBounds } from './time'
import { inactive, intervalEnd, measureUsage } from './activity'

export const API_VERSION = '1.1'
const MAX_SEGMENTS = 2000
const MAX_HINTS = 120
const MAX_SPAN_MS = 4 * 3600_000
const WINDOW_PAD_MS = 2 * 60_000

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
  // getRawEventsRange 已按时间正序读取。
  const samples = rows.filter((r) => r.source === 'app' && r.action === 'focus')

  const spans: Span[] = []
  const nowCap = Math.min(Date.now(), to)
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    if (inactive(s)) continue
    const next = i + 1 < samples.length ? samples[i + 1].ts : nowCap
    const dur = intervalEnd(s.ts, next, nowCap) - s.ts
    if (dur < 2500) continue // 当天最后一个采样点，尚未形成可计时的片段
    const start = s.ts
    const end = Math.min(start + dur, to)
    const prev = spans[spans.length - 1]
    if (prev && prev.app === s.app && start === prev.end) {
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
  let left = 0
  let right = rows.length
  while (left < right) {
    const mid = (left + right) >>> 1
    if (rows[mid].ts < lo) left = mid + 1
    else right = mid
  }
  for (let i = left; i < rows.length && rows[i].ts <= hi; i++) {
    const r = rows[i]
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

export function buildDaily(day: string): BridgeDailyResponse {
  const cutoff = Math.min(Date.now(),dayBounds(day)[1])
  const rows = getRawEventsRange(day,dayBounds(day)[0],cutoff)
  const usage = measureUsage(rows.filter(r=>r.source==='app' && r.action==='focus'),cutoff)
  return {
    apiVersion: API_VERSION, date: day,
    activeMinutes: usage.active, focusMinutes: usage.focus, switchCount: usage.switches,
    byApp: usage.apps.slice(0,20), byHour: usage.hours.map(h=>h ?? 0)
  }
}
