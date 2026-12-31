// 今日重点分析：应用时长跨度、专注段、切换频率、文件/域名热度、主题聚类
import type { HighlightSet, SourceType } from '../../../shared/types'
import type { RawRow } from './store'
import { FILE_NOISE_RE } from './noise'

import { UsageAccumulator } from './activity'

const SOURCE_KEYS: SourceType[] = ['app', 'file', 'browser', 'system', 'clipboard', 'screen', 'chat']

const TOPIC_RULES: { topic: string; keywords: string[] }[] = [
  { topic: '开发编程', keywords: ['github', 'gitlab', 'stackoverflow', 'code', 'api', 'css', 'javascript', 'typescript', 'python', 'rust', 'java', 'npm', 'node', 'vscode', '博客', '编程', '代码', 'docs', 'npmjs'] },
  { topic: 'AI 情报', keywords: ['openai', 'anthropic', 'claude', 'chatgpt', 'gemini', '大模型', '机器学习', 'llm', 'ai ', '人工智能', 'huggingface'] },
  { topic: '时政要闻', keywords: ['新闻', '要闻', '时政', '国务院', '政策', '外交部', '国际', '公报', '选举', '议会', 'thepaper', 'news', 'xinwen', 'gov.cn', 'people.com'] },
  { topic: '购物消费', keywords: ['taobao', 'jd.com', 'pinduoduo', 'tmall', 'smzdm', '什么值得买', '购物', '淘宝', '京东', '价格', '优惠'] },
  { topic: '视频娱乐', keywords: ['bilibili', 'youtube', 'douyin', '抖音', 'video', '综艺', '电影', '剧'] },
  { topic: '办公文档', keywords: ['docs', 'notion', 'word', 'excel', 'ppt', 'pdf', '办公', '文档', '表格', '报告', 'feishu', '飞书', 'dingtalk', '钉钉'] },
  { topic: '社交通讯', keywords: ['weibo', 'weixin', 'wechat', '知乎', 'twitter', 'x.com', '微博', '微信', '朋友圈', 'tieba', '贴吧'] },
  { topic: '学习教育', keywords: ['课程', '教程', 'learn', 'course', 'coursera', 'mooc', '学习', '题', '考试'] }
]

export function classifyTopic(domain: string, title: string): string {
  const hay = `${domain} ${title}`.toLowerCase()
  for (const rule of TOPIC_RULES) {
    if (rule.keywords.some((k) => hay.includes(k))) return rule.topic
  }
  return '其他'
}

export type HighlightRow = Pick<RawRow, 'ts' | 'source' | 'app' | 'action' | 'idle' | 'sensitive' | 'object' | 'summary'>

/** 从当天 raw 事件计算重点集（ts 升序） */
export function computeHighlights(rows: Iterable<HighlightRow>): HighlightSet {
  const fileCounts = new Map<string, number>()
  const domainCounts = new Map<string, number>()
  const topicCounts = new Map<string, number>()
  let errorCount = 0
  let sensitiveCount = 0
  let firstTs = 0
  let lastTs = 0

  const apps = new UsageAccumulator()
  let eventCount = 0
  const sourceCounts = Object.fromEntries(SOURCE_KEYS.map((k) => [k, 0])) as Record<SourceType, number>
  for (const r of rows) {
    eventCount++
    sourceCounts[r.source] = (sourceCounts[r.source] ?? 0) + 1
    if (r.source === 'app' && r.action === 'focus') apps.add(r)
    if (!firstTs || r.ts < firstTs) firstTs = r.ts
    if (r.ts > lastTs) lastTs = r.ts
    if (r.sensitive) sensitiveCount++
    if (r.action === 'error') errorCount++

    if (r.source === 'file') {
      const k = r.object || '(未知)'
      fileCounts.set(k, (fileCounts.get(k) ?? 0) + 1)
    } else if (r.source === 'browser' && r.action === 'visit') {
      const d = r.object || '(未知)'
      domainCounts.set(d, (domainCounts.get(d) ?? 0) + 1)
      const t = classifyTopic(d, r.summary)
      topicCounts.set(t, (topicCounts.get(t) ?? 0) + 1)
    }
  }

  const usage = apps.snapshot(lastTs + 1)
  const topApps = usage.apps.slice(0,8)
  const focusSegments = usage.segments ?? []

  const hotFiles = [...fileCounts.entries()]
    .filter(([name]) => !FILE_NOISE_RE.test(name))
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6)

  const topDomains = [...domainCounts.entries()]
    .map(([domain, count]) => ({ domain, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 8)

  const topics = [...topicCounts.entries()]
    .map(([topic, count]) => ({ topic, count }))
    .sort((a, b) => b.count - a.count)

  return {
    topApps,
    hotFiles,
    focusSegments,
    switchCount: usage.switches,
    errorCount,
    sensitiveCount,
    topDomains,
    topics,
    eventCount,
    firstTs,
    lastTs,
    activeHistogram: usage.hours.map(v => (v ?? 0) * 60),
    sourceCounts
  }
}

export type { RawRow }
