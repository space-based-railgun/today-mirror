// 聊天记录适配器（默认关闭，高危类）：仅解析用户显式提供的导出文件
// 支持 txt（"2026-11-13 10:00 名字: 消息"）/ json（[{time,text,from}]）/ csv；不破解任何应用加密。
import * as fs from 'node:fs'
import * as path from 'node:path'
import type { UnifiedEvent, ChatParseResult } from '../../../../shared/types'
import { sanitizeText, maskSensitive } from '../sanitize'

export type { ChatParseResult }

const STOPWORDS = new Set(['的', '了', '是', '我', '你', '他', '她', '在', '有', '和', '就', '不', '都', '一个', '我们', '你们', '他们', '这个', '那个', '什么', '吗', '吧', '呢', '啊', 'ok', '好的', '嗯', '哈哈', 'the', 'and', 'is', 'to', 'of'])

function extractHoursText(counts: Map<string, number>, hours: number[], lines: { ts: number; text: string }[]): { total: number; byDay: { date: string; count: number }[] } {
  const byDay = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([date, count]) => ({ date, count }))
  return { total: lines.length, byDay }
}

function countWords(texts: string[]): string[] {
  const freq = new Map<string, number>()
  for (const t of texts) {
    const tokens = t
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fa5]+/)
      .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    for (const w of tokens) freq.set(w, (freq.get(w) ?? 0) + 1)
  }
  return [...freq.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([w]) => w)
}

export function parseChatExport(filePath: string, onImport?:(rows:{ts:number;text:string}[])=>void): ChatParseResult {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '')
  const lines: { ts: number; text: string }[] = []
  const dayCounts = new Map<string, number>()
  const hours = new Array(24).fill(0) as number[]

  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.json') {
    const arr = JSON.parse(raw) as unknown
    if (!Array.isArray(arr)) throw new Error('JSON 需为数组 [{time, text}]')
    for (const item of arr as Array<Record<string, unknown>>) {
      const timeStr = String(item.time ?? item.timestamp ?? item.date ?? '')
      const text = String(item.text ?? item.content ?? item.message ?? '')
      const d = new Date(timeStr)
      if (!text || isNaN(d.getTime())) continue
      lines.push({ ts: d.getTime(), text })
    }
  } else {
    // txt / csv：按行解析
    const lineRe = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):\d{2}(?::\d{2})?\s*[^:：]{0,20}[:：]\s?(.*)$/
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(lineRe)
      if (!m) continue
      const ts = new Date(`${m[1]}T${m[2]}:00:00`).getTime()
      if (isNaN(ts) || !m[3]) continue
      lines.push({ ts, text: m[3] })
    }
    if (lines.length === 0) throw new Error('未解析到消息行，请确认导出格式为 "2026-11-13 10:30 名字: 消息"')
  }

  for (const l of lines) {
    const d = new Date(l.ts)
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    dayCounts.set(day, (dayCounts.get(day) ?? 0) + 1)
    hours[d.getHours()]++
    if (dayCounts.size > 366) break
  }

  const agg = extractHoursText(dayCounts, hours, lines)
  onImport?.(lines)
  const peakHour = hours.indexOf(Math.max(...hours))
  const topWords = countWords(lines.map((l) => l.text))
  const sample = lines.slice(0, 3).map((l) => sanitizeText(l.text, 40).text)

  return {
    total: agg.total,
    activeDays: dayCounts.size,
    byDayTop: agg.byDay,
    hours,
    peakHour,
    topWords,
    sample: sample.map((s) => maskSensitive(s))
  }
}

export function chatEventsFromParse(filePath: string, r: ChatParseResult): UnifiedEvent[] {
  const base = path.basename(filePath)
  return [
    {
      ts: Date.now(),
      source: 'chat',
      app: base,
      object: 'chat-export',
      action: 'chat',
      summary: `解析聊天导出：${r.total} 条消息，活跃 ${r.activeDays} 天，高峰时段 ${r.peakHour} 时${r.topWords.length ? `，高频词：${r.topWords.slice(0, 5).join('、')}` : ''}`,
      sensitive: false,
      meta: { total: r.total, days: r.activeDays, peakHour: r.peakHour }
    }
  ]
}
