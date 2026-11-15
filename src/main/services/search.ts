// 联网搜索：Bing 中国版公开结果页解析。仅发送用户输入的查询词，不携带任何本地数据。
// 结果仅存本地（加密），并写入审计。
import type { SearchSnapshot, SearchResultItem } from '../../../shared/types'
import { saveSearch } from './store'
import { audit } from './audit'

const SEARCH_URL = 'https://cn.bing.com/search?q='
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

let lastSearchTs = 0

function decodeEntities(s: string): string {
  return s
    .replace(/&ensp;|&emsp;|&#8194;|&#8195;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
}

function stripTags(s: string): string {
  return decodeEntities(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim()
}

export async function runSearch(query: string): Promise<SearchSnapshot> {
  const q = query.trim().slice(0, 120)
  if (!q) return { query, fetchedAt: Date.now(), engine: 'bing', items: [], error: '查询词为空' }

  // 限频：两次搜索至少间隔 3 秒
  const now = Date.now()
  if (now - lastSearchTs < 3000) {
    await new Promise((r) => setTimeout(r, 3000 - (now - lastSearchTs)))
  }
  lastSearchTs = Date.now()

  const fetchedAt = Date.now()
  try {
    const res = await fetch(SEARCH_URL + encodeURIComponent(q), {
      headers: { 'User-Agent': UA, 'Accept-Language': 'zh-CN,zh;q=0.9' },
      signal: AbortSignal.timeout(12000)
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const html = await res.text()

    const items: SearchResultItem[] = []
    const blocks = html.match(/<li class="b_algo"[\s\S]*?<\/li>/g) ?? []
    for (const b of blocks) {
      const href = b.match(/<h2[^>]*><a[^>]*href="([^"]+)"/)?.[1] ?? b.match(/<a[^>]*href="(https?:\/\/[^"]+)"/)?.[1]
      const title = stripTags(b.match(/<h2[^>]*>([\s\S]*?)<\/h2>/)?.[1] ?? '')
      const snippet = stripTags(b.match(/<p[^>]*>([\s\S]*?)<\/p>/)?.[1] ?? '')
      if (!href || !title) continue
      if (!/^https?:\/\//.test(href)) continue
      items.push({ title, url: href, snippet: snippet.slice(0, 160) })
      if (items.length >= 10) break
    }
    if (items.length === 0) throw new Error('页面结构变化，未解析到结果')

    const snap: SearchSnapshot = { query: q, fetchedAt, engine: 'bing', items }
    saveSearch(snap)
    audit('search:run', { q: q.slice(0, 40), results: items.length })
    return snap
  } catch (e) {
    const cause = (e as Error).cause as { code?: string } | undefined
    const msg = String(cause?.code ?? (e as Error).message ?? e).slice(0, 120)
    audit('search:fail', { q: q.slice(0, 40), error: msg })
    return { query: q, fetchedAt, engine: 'bing', items: [], error: `搜索失败：${msg}（不影响其它功能）` }
  }
}
