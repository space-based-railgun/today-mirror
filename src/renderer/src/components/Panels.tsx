import { useEffect, useState } from 'react'
import type { HotspotSnapshot } from '../../../../shared/types'
import { api } from '../api'

const KIND_TABS = [
  { key: 'politics', label: '时政' },
  { key: 'tech', label: '科技' },
  { key: 'general', label: '综合' }
] as const

export function ExternalHotspotPanel() {
  const [snap, setSnap] = useState<HotspotSnapshot | null>(null)
  const [tab, setTab] = useState<(typeof KIND_TABS)[number]['key']>('politics')
  const [loading, setLoading] = useState(false)
  const [loaded, setLoaded] = useState(false)

  const load = async (force: boolean) => {
    setLoading(true)
    try {
      const s = await api.getExternalHotspots(force)
      setSnap(s)
      setLoaded(true)
    } catch {
      setSnap({ fetchedAt: Date.now(), items: [], failedSources: [{ source: '网络', error: '抓取失败' }] })
      setLoaded(true)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const items = (snap?.items ?? []).filter((it) => it.sourceKind === tab)
  const fetchedTime = snap ? new Date(snap.fetchedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) : ''

  return (
    <div className="glass hud">
      <div className="card-title"><span className="bar" />外部热点 <span style={{ marginLeft: 'auto', letterSpacing: 0 }}>
        <button style={{ padding: '2px 10px', fontSize: 11 }} disabled={loading} onClick={() => void load(true)}>
          {loading ? '抓取中…' : '刷新'}
        </button>
      </span></div>
      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        {KIND_TABS.map((t) => (
          <button key={t.key} className={tab === t.key ? 'primary' : ''} style={{ padding: '3px 12px', fontSize: 11.5 }} onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {snap?.sourceStats?.length ? (
        <div style={{ marginBottom: 8, display: 'flex', flexWrap: 'wrap', gap: 5 }}>
          {snap.sourceStats.map((s) => (
            <span
              className={`chip ${s.ok ? 'ok' : 'bad'}`}
              key={s.name}
              title={s.ok ? `${s.kind === 'politics' ? '时政' : s.kind === 'tech' ? '科技' : '综合'}源 · 本次 ${s.count} 条` : `失败原因：${s.error ?? '未知'}`}
            >
              {s.name} {s.ok ? `✓${s.count}` : '✗'}
            </span>
          ))}
        </div>
      ) : snap && snap.failedSources.length > 0 ? (
        <div style={{ marginBottom: 6, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {snap.failedSources.map((f) => (
            <span className="chip bad" key={f.source} title={f.error}>{f.source} 失败</span>
          ))}
        </div>
      ) : null}
      {items.length === 0 ? (
        <div className="empty-hint">{loading ? '正在抓取公开热榜…' : loaded ? '该分类暂无热点。' : ''}</div>
      ) : (
        items.map((it) => (
          <div className="hot-item" key={`${it.rank}-${it.title.slice(0, 16)}`}>
            <span className="hot-rank">{it.rank}</span>
            <span className="hot-title" title={`${it.summary}\n${it.url}`} onClick={() => void api.openExternal(it.url)}>{it.title}</span>
            <span className="hot-meta">
              {it.source}{it.heat ? ` · ${formatHeat(it.heat)}` : ''}
            </span>
          </div>
        ))
      )}
      {snap && <div style={{ fontSize: 10, color: 'var(--faint)', marginTop: 6 }}>抓取时间 {fetchedTime} · 仅标题/链接/概述，不存全文</div>}
    </div>
  )
}

function formatHeat(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`
  return String(n)
}
