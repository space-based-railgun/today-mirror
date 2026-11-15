// 今日时间轴：按小时分组、新事件在上，支持来源筛选/敏感筛选/关键词搜索
import { useMemo, useState } from 'react'
import type { UnifiedEvent, SourceType } from '../../../../shared/types'

const SRC_ICON: Record<SourceType, string> = {
  app: '🪟',
  file: '📁',
  browser: '🌐',
  system: '🛠️',
  clipboard: '📋',
  screen: '🖥️',
  chat: '💬'
}

const SRC_ALL: SourceType[] = ['app', 'file', 'browser', 'system', 'clipboard', 'screen', 'chat']

function hhmmss(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function Timeline({ events }: { events: UnifiedEvent[] }) {
  const [off, setOff] = useState<Set<SourceType>>(new Set())
  const [sensitiveOnly, setSensitiveOnly] = useState(false)
  const [q, setQ] = useState('')

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase()
    return events.filter((e) => {
      if (off.has(e.source)) return false
      if (sensitiveOnly && !e.sensitive) return false
      if (query && !`${e.app} ${e.summary}`.toLowerCase().includes(query)) return false
      return true
    })
  }, [events, off, sensitiveOnly, q])

  const toggleSrc = (s: SourceType) => {
    setOff((prev) => {
      const next = new Set(prev)
      if (next.has(s)) next.delete(s)
      else next.add(s)
      return next
    })
  }

  const groups = new Map<number, UnifiedEvent[]>()
  for (const e of filtered) {
    const h = new Date(e.ts).getHours()
    if (!groups.has(h)) groups.set(h, [])
    groups.get(h)!.push(e)
  }
  const hoursDesc = [...groups.keys()].sort((a, b) => b - a)

  if (events.length === 0) {
    return <div className="empty-hint">今天还没有事件。启用左侧开关并正常使用电脑，几秒后这里就会滚动起来。</div>
  }

  return (
    <div className="timeline">
      <div className="search-input-row" style={{ marginBottom: 8 }}>
        <input
          style={{ flex: 1 }}
          placeholder="搜索应用或摘要…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <button className={sensitiveOnly ? 'primary' : ''} onClick={() => setSensitiveOnly(!sensitiveOnly)}>🔒 仅敏感</button>
      </div>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
        {SRC_ALL.map((s) => (
          <button
            key={s}
            style={{ padding: '2px 8px', fontSize: 11, opacity: off.has(s) ? 0.4 : 1 }}
            className={off.has(s) ? '' : 'primary'}
            onClick={() => toggleSrc(s)}
          >
            {SRC_ICON[s]} {s === 'app' ? '应用' : s === 'file' ? '文件' : s === 'browser' ? '浏览' : s === 'system' ? '系统' : s === 'clipboard' ? '剪贴' : s === 'screen' ? 'OCR' : '聊天'}
          </button>
        ))}
        <span style={{ alignSelf: 'center', fontSize: 10.5, color: 'var(--faint)', marginLeft: 4 }}>
          {filtered.length}/{events.length} 条
        </span>
      </div>
      {filtered.length === 0 ? (
        <div className="empty-hint">筛选条件下没有匹配的事件。</div>
      ) : (
        hoursDesc.map((h) => (
          <div key={h}>
            <div className="tl-hour">{String(h).padStart(2, '0')}:00 —</div>
            {groups
              .get(h)!
              .slice(0, 40)
              .map((e) => (
                <div className="tl-row" key={`${e.id ?? e.ts}-${e.summary.slice(0, 12)}`} title={`${e.app} · ${e.summary}`}>
                  <span className="tl-time">{hhmmss(e.ts)}</span>
                  <span className="tl-src">{SRC_ICON[e.source] ?? '·'}</span>
                  <span className="tl-app">{e.app}</span>
                  <span className="tl-summary">{e.summary}</span>
                  {e.idle && (
                    <span className="tl-badge" style={{ background: 'rgba(125,140,180,0.15)', borderColor: 'rgba(125,140,180,0.4)', color: '#9fb0d6' }}>
                      💤 空闲
                    </span>
                  )}
                  {e.sensitive && <span className="tl-badge">已脱敏</span>}
                </div>
              ))}
          </div>
        ))
      )}
    </div>
  )
}
