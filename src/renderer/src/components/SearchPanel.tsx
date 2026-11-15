// 联网搜索面板：仅发送查询词，结果仅存本地（加密）
import { useState } from 'react'
import type { SearchSnapshot } from '../../../../shared/types'
import { api } from '../api'

export function SearchPanel() {
  const [draft, setDraft] = useState('')
  const [snap, setSnap] = useState<SearchSnapshot | null>(null)
  const [loading, setLoading] = useState(false)

  const run = async () => {
    const q = draft.trim()
    if (!q || loading) return
    setLoading(true)
    try {
      setSnap(await api.searchRun(q))
    } finally {
      setLoading(false)
    }
  }

  const fetched = snap ? new Date(snap.fetchedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <div className="glass hud">
      <div className="card-title"><span className="bar" />联网搜索</div>
      <div className="search-input-row" style={{ marginBottom: 8 }}>
        <input
          style={{ flex: 1 }}
          placeholder="输入关键词，回车搜索"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') void run() }}
        />
        <button className="primary" disabled={loading || !draft.trim()} onClick={() => void run()}>
          {loading ? '搜索中…' : '搜索'}
        </button>
      </div>
      {snap?.error && <div className="wiz-risk" style={{ marginBottom: 8 }}>{snap.error}</div>}
      {snap && !snap.error && (
        <>
          {snap.items.length === 0 ? (
            <div className="empty-hint">没有解析到结果。</div>
          ) : (
            snap.items.map((it, i) => (
              <div className="hot-item" key={i}>
                <span className="hot-rank">{i + 1}</span>
                <span className="hot-title" title={it.url} onClick={() => void api.openExternal(it.url)}>{it.title}</span>
              </div>
            ))
          )}
          {snap.items.some((i) => i.snippet) && (
            <div style={{ marginTop: 4 }}>
              {snap.items.filter((i) => i.snippet).slice(0, 3).map((it, i) => (
                <div className="insight" key={i} title={it.url}>{it.title.slice(0, 18)}… — {it.snippet.slice(0, 60)}</div>
              ))}
            </div>
          )}
          <div style={{ fontSize: 10, color: 'var(--faint)', marginTop: 6 }}>
            Bing · 抓取于 {fetched} · 查询词会发送给搜索引擎，不携带任何本地数据；结果仅存本机（加密）
          </div>
        </>
      )}
      {!snap && <div className="empty-hint">例：「ComfyUI 学习路径」「职业规划大赛 成长赛道」。查询仅发送关键词本身。</div>}
    </div>
  )
}
