import {useApp} from '../state'
import { useEffect, useState } from 'react'
import type { HotspotSnapshot } from '../../../../shared/types'
import { api } from '../api'

const KIND_TABS = [
  { key: 'politics', label: '时政' },
  { key: 'tech', label: '科技' },
  { key: 'general', label: '综合' }
] as const

export function ExternalHotspotPanel() {
  const {snap:app,refresh}=useApp()
  const disabled=app?.config.hiddenFeeds??[]
  const [changing,change]=useState(false)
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
      <details className="feed-pick">
        <summary>管理来源 · {(app?.feeds??[]).filter(n=>!disabled.includes(n)).length} 个已启用
          {!!snap?.failedSources.length&&'　·　'+snap.failedSources.length+' 个暂不可用'}</summary>
        {app?.feeds.map(name=>{
          const stat=snap?.sourceStats?.find(v=>v.name===name)
          return <label key={name} title={stat?.error}><input type="checkbox" disabled={changing||loading} checked={!disabled.includes(name)} onChange={async e=>{
            change(true)
            try{
              await api.setGeneral({hiddenFeeds:e.target.checked?disabled.filter(n=>n!==name):[...disabled,name]})
              await refresh();await load(false)
            }finally{change(false)}
          }}/>{name} {stat?(stat.ok?'· '+stat.count+' 条':'· 暂不可用'):''}</label>
        })}
        <p>关闭后停止请求。重新开启后点击刷新获取最新内容。</p>
      </details>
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
