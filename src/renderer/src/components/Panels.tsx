// 右栏面板：主人画像 / 本机热点 / 外部热点
import { useEffect, useState } from 'react'
import type { HighlightSet, HotspotSnapshot, ProfileData } from '../../../../shared/types'
import { api } from '../api'
import { prettyApp } from '../stats'

export function ProfilePanel({ profile, highlights }: { profile: ProfileData | null; highlights: HighlightSet | null }) {
  const max = Math.max(1, ...(highlights?.activeHistogram ?? [1]))
  return (
    <div className="glass hud">
      <div className="card-title"><span className="bar" />主人画像</div>
      {highlights && (
        <>
          <div style={{ fontSize: 11, color: 'var(--faint)' }}>今日活跃分布（24h）</div>
          <div className="spark">
            {highlights.activeHistogram.map((v, i) => (
              <span className="sbar" key={i} style={{ height: `${Math.max(6, (v / max) * 100)}%`, opacity: v > 0 ? 1 : 0.25 }} title={`${i}:00 · ${Math.round(v / 60)} 分钟`} />
            ))}
          </div>
        </>
      )}
      {profile ? (
        <div style={{ marginTop: 8 }}>
          {profile.insights.slice(0, 5).map((s, i) => (
            <div className="insight" key={i}>{s}</div>
          ))}
          <div style={{ fontSize: 10, color: 'var(--faint)', marginTop: 8 }}>基于本机脱敏摘要推断 · 可在设置中重置</div>
        </div>
      ) : (
        <div className="empty-hint">画像将在积累 1 天摘要后生成。</div>
      )}
    </div>
  )
}

export function LocalHotspotPanel({ highlights }: { highlights: HighlightSet | null }) {
  if (!highlights) return null
  const maxMin = Math.max(1, ...highlights.topApps.map((a) => a.minutes))
  return (
    <div className="glass hud">
      <div className="card-title"><span className="bar" />电脑使用热点</div>
      {highlights.topApps.length === 0 && <div className="empty-hint">暂无应用时长数据。</div>}
      {highlights.topApps.slice(0, 5).map((a) => (
        <div className="bar-row" key={a.app} title={`${prettyApp(a.app)} 今日约 ${a.minutes} 分钟`}>
          <span className="bl">{prettyApp(a.app)}</span>
          <div className="btrack"><div className="bfill" style={{ width: `${(a.minutes / maxMin) * 100}%` }} /></div>
          <span className="bv">{a.minutes >= 60 ? `${Math.floor(a.minutes / 60)}时${a.minutes % 60 ? `${a.minutes % 60}分` : ''}` : `${a.minutes}分`}</span>
        </div>
      ))}
      {highlights.hotFiles.slice(0, 3).map((f) => (
        <div className="bar-row" key={f.name}>
          <span className="bl" title={f.name}>📄 {f.name.split('/').pop()}</span>
          <div className="btrack"><div className="bfill" style={{ width: `${Math.min(100, f.count * 20)}%` }} /></div>
          <span className="bv">×{f.count}</span>
        </div>
      ))}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
        <span className="chip" title="今天从应用 A 切到应用 B 的总次数">切换 {highlights.switchCount} 次</span>
        <span className={`chip ${highlights.errorCount > 0 ? 'warn' : ''}`} title="系统/应用日志中的错误与警告条数">系统异常 {highlights.errorCount} 条</span>
        <span className={`chip ${highlights.sensitiveCount > 0 ? 'bad' : ''}`} title="剪贴板/屏幕敏感模式次数（已自动脱敏）">敏感 {highlights.sensitiveCount} 次</span>
      </div>
    </div>
  )
}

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
