// 外部热点聚合：公开热榜/RSS 接口，10s 超时，去重聚类，仅存标题/链接/概述/来源/抓取时间
import type { HotspotItem, HotspotSnapshot } from '../../../shared/types'
import { todayStr, getConfig } from './config'
import { saveHotspots, getHotspots } from './store'
import { audit } from './audit'
import { reminders } from './reminders'

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) today-mirror-local-prototype'

interface RawItem {
  title: string
  url: string
  heat?: number
  desc?: string
}

interface Source {
  name: string
  kind: 'politics' | 'tech' | 'general'
  fetch(): Promise<RawItem[]>
}

async function httpGet(url: string, timeoutMs = 10000): Promise<string> {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, Accept: 'application/json, application/rss+xml, text/xml, */*' },
    signal: AbortSignal.timeout(timeoutMs)
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

// ---------- 解析工具 ----------

function pick(re: RegExp, s: string): string {
  const m = s.match(re)
  return m ? m[1].trim() : ''
}

function stripCdata(s: string): string {
  return s.replace(/^\s*<!\[CDATA\[/, '').replace(/\]\]>\s*$/, '').trim()
}

function parseRss(xml: string): RawItem[] {
  const items: RawItem[] = []
  const blocks = xml.match(/<item[\s\S]*?<\/item>/g) ?? []
  for (const b of blocks.slice(0, 20)) {
    const title = stripCdata(pick(/<title>([\s\S]*?)<\/title>/, b))
    const link = stripCdata(pick(/<link>([\s\S]*?)<\/link>/, b))
    const descRaw = stripCdata(pick(/<description>([\s\S]*?)<\/description>/, b))
    if (!title) continue
    items.push({ title, url: link, desc: descRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120) })
  }
  return items
}

// ---------- 数据源 ----------

const SOURCES: Source[] = [
  {
    name: 'B站热门',
    kind: 'general',
    async fetch() {
      const txt = await httpGet('https://api.bilibili.com/x/web-interface/popular?ps=20')
      const json = JSON.parse(txt) as {
        code: number
        data?: { list?: Array<{ title: string; bvid: string; short_link_v2?: string; desc?: string; stat?: { view: number } }> }
      }
      if (json.code !== 0 || !json.data?.list) throw new Error(`bilibili code=${json.code}`)
      return (json.data.list ?? []).map((v) => ({
        title: v.title,
        url: v.short_link_v2 || `https://www.bilibili.com/video/${v.bvid}`,
        heat: v.stat?.view,
        desc: v.desc
      }))
    }
  },
  {
    name: '少数派',
    kind: 'tech',
    async fetch() {
      return parseRss(await httpGet('https://sspai.com/feed'))
    }
  },
  {
    name: 'IT之家',
    kind: 'tech',
    async fetch() {
      return parseRss(await httpGet('https://www.ithome.com/rss/'))
    }
  },
  {
    name: '新浪新闻·国内',
    kind: 'politics',
    async fetch() {
      const txt = await httpGet('https://feed.mix.sina.com.cn/api/roll/get?pageid=153&lid=2509&num=30&page=1')
      const json = JSON.parse(txt) as {
        result?: { status?: { code?: number }; data?: Array<{ title: string; url: string; intro?: string }> }
      }
      const list = json.result?.data ?? []
      if (list.length === 0) throw new Error('新浪滚动接口为空')
      const out: RawItem[] = []
      for (const n of list) {
        if (n.title && /^https?:\/\//.test(n.url ?? '')) out.push({ title: n.title, url: n.url, desc: n.intro })
      }
      if (out.length === 0) throw new Error('新浪滚动无可解析条目')
      return out
    }
  },
  {
    name: '央视新闻·要闻',
    kind: 'politics',
    async fetch() {
      const txt = await httpGet('https://news.cctv.com/2019/07/gaiban/cmsdatainterface/page/news_1.jsonp?cb=news')
      // JSONP: news({...}) 兼容尾部分号/空白
      const inner = txt.slice(txt.indexOf('(') + 1, txt.lastIndexOf(')'))
      const json = JSON.parse(inner) as { data?: { list?: Array<{ title: string; url: string; brief?: string }> } }
      const list = json.data?.list ?? []
      if (list.length === 0) throw new Error('央视接口为空')
      const out: RawItem[] = []
      for (const n of list) {
        if (n.title && /^https?:\/\//.test(n.url ?? '')) out.push({ title: n.title, url: n.url, desc: n.brief })
      }
      if (out.length === 0) throw new Error('央视无可解析条目')
      return out
    }
  }
]

// ---------- 去重聚类 ----------

function normalizeTitle(t: string): string {
  return t.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

function bigrams(s: string): Set<string> {
  const out = new Set<string>()
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2))
  return out
}

function similar(a: string, b: string): boolean {
  const A = normalizeTitle(a)
  const B = normalizeTitle(b)
  if (!A || !B) return false
  if (A === B || A.includes(B) || B.includes(A)) return true
  const ga = bigrams(A)
  const gb = bigrams(B)
  let inter = 0
  for (const g of ga) if (gb.has(g)) inter++
  const union = ga.size + gb.size - inter
  return union > 0 && inter / union > 0.55
}

function firstSentence(s: string | undefined, fallback: string): string {
  if (!s) return fallback
  const cleaned = s.replace(/\s+/g, ' ').trim()
  if (!cleaned) return fallback
  const m = cleaned.match(/^(.{10,60}?)([。！？!?.]|$)/)
  return m ? m[1] + (m[2] ?? '') : cleaned.slice(0, 60)
}

// ---------- 抓取入口 ----------

export async function fetchExternalHotspots(): Promise<HotspotSnapshot> {
  const fetchedAt = Date.now()
  const failed: { source: string; error: string }[] = []
  const raws: Array<{ item: RawItem; source: Source; order: number }> = []

  const enabled = SOURCES.filter(s=>!getConfig().hiddenFeeds?.includes(s.name))
  await Promise.allSettled(
    enabled.map(async (s) => {
      try {
        const items = await s.fetch()
        items.forEach((item, i) => raws.push({ item, source: s, order: i }))
      } catch (e) {
        failed.push({ source: s.name, error: String((e as Error).message ?? e).slice(0, 120) })
      }
    })
  )

  // 去重聚类：相似标题合并（保留最高热度 + 合并来源）
  const clusters: Array<{ items: Array<{ item: RawItem; source: Source; order: number }> }> = []
  for (const r of raws) {
    let merged = false
    for (const c of clusters) {
      if (similar(r.item.title, c.items[0].item.title)) {
        c.items.push(r)
        merged = true
        break
      }
    }
    if (!merged) clusters.push({ items: [r] })
  }

  const kindLabel = { politics: '时政', tech: '科技', general: '综合' } as const

  // 按分类配额生成（heat ?? 0 的全局排序会让无热度字段 RSS 源永远被 B站挤出，时政/科技页签因此长期为空）
  const QUOTA: Record<HotspotItem['sourceKind'], number> = { politics: 8, tech: 8, general: 8 }
  const items: HotspotItem[] = []
  for (const kind of ['politics', 'tech', 'general'] as const) {
    const list = clusters
      .filter((c) => {
        const kinds = c.items.map((x) => x.source.kind)
        return kind === (kinds.includes('politics') ? 'politics' : kinds.includes('tech') ? 'tech' : 'general')
      })
      .map((c) => {
        const best = c.items.reduce((a, b) => ((b.item.heat ?? 0) > (a.item.heat ?? 0) ? b : a))
        const sources = [...new Set(c.items.map((x) => x.source.name))]
        const minOrder = Math.min(...c.items.map((x) => x.order))
        return {
          title: best.item.title,
          url: best.item.url,
          source: sources.join('+'),
          heat: best.item.heat,
          minOrder,
          summary: firstSentence(best.item.desc, `来自 ${sources.join('/')} 的${kindLabel[kind]}热点。`)
        }
      })
      .sort((a, b) => (b.heat ?? 0) - (a.heat ?? 0) || a.minOrder - b.minOrder)
      .slice(0, QUOTA[kind])
    list.forEach((x, i) => {
      items.push({
        title: x.title,
        url: x.url,
        source: x.source,
        sourceKind: kind,
        heat: x.heat,
        rank: i + 1,
        summary: x.summary,
        fetchedAt
      })
    })
  }

  const snap: HotspotSnapshot = {
    fetchedAt,
    items,
    failedSources: failed,
    // 每源健康状态：本次抓取各源成功条数 / 失败原因
    sourceStats: enabled.map((s) => {
      const count = raws.filter((r) => r.source.name === s.name).length
      const fail = failed.find((f) => f.source === s.name)
      return { name: s.name, kind: s.kind, ok: count > 0, count, error: fail?.error }
    })
  }
  saveHotspots(todayStr(fetchedAt ? new Date(fetchedAt) : new Date()), 'external', snap)
  audit('hotspot:fetch', { ok: items.length, failed: failed.length })

  // 每日首次抓取成功 → 推一条汇总提醒
  if (items.length > 0) {
    reminders.push({
      kind: 'digest',
      title: '今日热点已更新',
      body: `已聚合 ${items.length} 条时政/科技热点（${failed.length ? `${failed.length} 个来源失败` : '全部来源成功'}）。`
    })
  }
  return snap
}

export const feedNames = SOURCES.map(s=>s.name)

export function getExternalSnapshot(day = todayStr()): HotspotSnapshot | null {
  const activeSources=new Set(feedNames.filter(name=>!getConfig().hiddenFeeds?.includes(name)))
  const snap = getHotspots(day, 'external')
  if (!snap) return null

  // 旧缓存中的聚合条目只保留了一个链接，无法拆分出各源的原始链接。
  const ranks = { politics: 0, tech: 0, general: 0 }
  return {
    ...snap,
    items: snap.items
      .filter(item => item.source.split('+').every(name => activeSources.has(name)))
      .map(item => ({ ...item, rank: ++ranks[item.sourceKind] })),
    sourceStats: snap.sourceStats?.filter(s => activeSources.has(s.name)),
    failedSources: snap.failedSources.filter(f => activeSources.has(f.source))
  }
}
