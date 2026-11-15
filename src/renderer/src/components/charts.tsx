// SVG 图表组件：雷达图（双序列）+ 环形图 + 迷你柱状趋势 + 周热力图，零第三方依赖
import type { HeatmapDay, RadarAxis, WeekPoint } from '../stats'
import { SOURCE_COLORS, SOURCE_LABELS } from '../stats'

export function Heatmap({ days, max, cell = 13 }: { days: HeatmapDay[]; max: number; cell?: number }) {
  if (days.length === 0) return <div className="empty-hint">热力图需要 1 天以上的画像直方图数据。</div>
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ minWidth: 24 * (cell + 2) + 40 }}>
        {days.map((d) => (
          <div key={d.date} style={{ display: 'flex', alignItems: 'center', gap: 2, marginBottom: 3 }}>
            <span style={{ fontSize: 9.5, color: 'var(--faint)', width: 38, flexShrink: 0 }}>{d.label}</span>
            {d.cells.map((v, h) => (
              <span
                key={h}
                title={`${d.date} ${String(h).padStart(2, '0')}:00 · ${Math.round(v / 60)} 分钟`}
                style={{
                  width: cell,
                  height: cell,
                  borderRadius: 3,
                  background: v > 0 ? `rgba(34, 211, 238, ${0.15 + (v / max) * 0.75})` : 'rgba(20, 32, 62, 0.7)',
                  flexShrink: 0
                }}
              />
            ))}
          </div>
        ))}
        <div style={{ display: 'flex', gap: 2, marginLeft: 40 }}>
          {Array.from({ length: 24 }).map((_, h) => (
            <span key={h} style={{ width: cell, fontSize: 8.5, color: 'var(--faint)', textAlign: 'center' }}>
              {h % 3 === 0 ? h : ''}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

export function RadarChart({ axes, size = 250 }: { axes: RadarAxis[]; size?: number }) {
  const cx = size / 2
  const cy = size / 2 + 6
  const R = size / 2 - 51 // 图形收缩，给外圈标签让出净空
  const n = Math.max(3, axes.length)
  const pt = (i: number, v: number): [number, number] => {
    const ang = (Math.PI * 2 * i) / n - Math.PI / 2
    const r = (Math.max(0, Math.min(100, v)) / 100) * R
    return [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]
  }
  const poly = (vals: number[]) => vals.map((v, i) => pt(i, v).map((x) => x.toFixed(1)).join(',')).join(' ')
  const rings = [25, 50, 75, 100]
  // 标签沿顶点向外延伸（右 start / 左 end / 上下偏移），文字永远背向图形——边线不可能穿过字
  const truncLabel = (s: string) => (s.length > 4 ? s.slice(0, 3) + '…' : s)
  const labelPos = (i: number): { x: number; y: number; anchor: 'start' | 'middle' | 'end' } => {
    const ang = (Math.PI * 2 * i) / n - Math.PI / 2
    const cos = Math.cos(ang)
    const [vx, vy] = pt(i, 100)
    if (cos > 0.3) return { x: vx + 6, y: vy, anchor: 'start' }
    if (cos < -0.3) return { x: vx - 6, y: vy, anchor: 'end' }
    return { x: vx, y: vy + (Math.sin(ang) < 0 ? -12 : 12), anchor: 'middle' }
  }

  return (
    <div style={{ width: '100%', maxWidth: size, margin: '0 auto', aspectRatio: '1 / 1' }}>
      <svg viewBox={`0 0 ${size} ${size}`} width="100%" height="100%" style={{ display: 'block' }}>
        {rings.map((r) => (
          <polygon
            key={r}
            points={poly(axes.map(() => r))}
            fill="none"
            stroke="rgba(103,232,249,0.14)"
            strokeWidth="1"
          />
        ))}
        {axes.map((a, i) => {
          const [x, y] = pt(i, 100)
          return <line key={a.label} x1={cx} y1={cy} x2={x} y2={y} stroke="rgba(103,232,249,0.14)" strokeWidth="1" />
        })}
        {/* 近7日均值（紫，虚线） */}
        <polygon points={poly(axes.map((a) => a.avgN))} fill="rgba(167,139,250,0.14)" stroke="#a78bfa" strokeWidth="1.5" strokeDasharray="4 3" />
        {/* 今日（青，实线） */}
        <polygon points={poly(axes.map((a) => a.todayN))} fill="rgba(34,211,238,0.22)" stroke="#22d3ee" strokeWidth="2" />
        {axes.map((a, i) => {
          const p = labelPos(i)
          return (
            <text key={a.label} x={p.x} y={p.y} textAnchor={p.anchor} dominantBaseline="middle" fontSize="10.5" fill="#808db2">
              <title>{a.label}</title>
              {truncLabel(a.label)}
            </text>
          )
        })}
        {axes.map((a, i) => {
          const [x, y] = pt(i, a.todayN)
          return <circle key={'d' + i} cx={x} cy={y} r="2.5" fill="#22d3ee" />
        })}
      </svg>
    </div>
  )
}

export function RadarLegend() {
  return (
    <div style={{ display: 'flex', gap: 12, justifyContent: 'center', fontSize: 11, color: 'var(--dim)', marginBottom: 6 }}>
      <span><span style={{ color: '#22d3ee' }}>—●—</span> 今日</span>
      <span><span style={{ color: '#a78bfa' }}>--- </span> 近7日均值</span>
    </div>
  )
}

export function DonutChart({ counts, size = 150 }: { counts: Record<string, number>; size?: number }) {
  const entries = Object.entries(counts).filter(([, v]) => v > 0)
  const total = entries.reduce((s, [, v]) => s + v, 0)
  if (total === 0) return <div className="empty-hint">今天还没有事件分布。</div>
  const r = size / 2 - 12
  const C = 2 * Math.PI * r
  let acc = 0
  return (
    <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
      <svg width={size} height={size} style={{ flexShrink: 0 }}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(20,32,62,0.9)" strokeWidth="16" />
        {entries.map(([k, v]) => {
          const frac = v / total
          const dash = `${frac * C} ${C}`
          const offset = -acc * C
          acc += frac
          return (
            <circle
              key={k}
              cx={size / 2}
              cy={size / 2}
              r={r}
              fill="none"
              stroke={SOURCE_COLORS[k] ?? '#60a5fa'}
              strokeWidth="16"
              strokeDasharray={dash}
              strokeDashoffset={offset}
              transform={`rotate(-90 ${size / 2} ${size / 2})`}
            />
          )
        })}
        <text x={size / 2} y={size / 2} textAnchor="middle" dominantBaseline="middle" fontSize="15" fill="#d7e2ff" fontWeight="600">
          {total}
        </text>
      </svg>
      <div style={{ flex: 1 }}>
        {entries.map(([k, v]) => (
          <div className="bar-row" key={k} style={{ margin: '3px 0' }}>
            <span className="bl" style={{ width: 64, display: 'flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 8, height: 8, borderRadius: 2, background: SOURCE_COLORS[k] ?? '#60a5fa', flexShrink: 0 }} />
              {SOURCE_LABELS[k] ?? k}
            </span>
            <div className="btrack"><div className="bfill" style={{ width: `${(v / total) * 100}%`, background: SOURCE_COLORS[k] ?? '#60a5fa', boxShadow: 'none' }} /></div>
            <span className="bv">{v}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function WeekBars({ points }: { points: WeekPoint[] }) {
  if (points.length === 0) return <div className="empty-hint">画像积累中：再使用 1-2 天出趋势。</div>
  const max = Math.max(1, ...points.map((p) => p.activeMinutes))
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 64, margin: '6px 0 2px' }}>
        {points.map((p) => (
          <div key={p.date} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }} title={`${p.date}：活跃 ${p.activeMinutes}′ / 专注 ${p.focusMinutes}′`}>
            <div style={{ width: '100%', height: `${Math.max(6, (p.activeMinutes / max) * 52)}px`, borderRadius: '3px 3px 0 0', background: 'linear-gradient(180deg, rgba(34,211,238,0.85), rgba(167,139,250,0.55))', position: 'relative' }}>
              {p.focusMinutes > 0 && (
                <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: `${Math.min(100, (p.focusMinutes / Math.max(1, p.activeMinutes)) * 100)}%`, background: 'rgba(52,211,153,0.55)', borderRadius: '3px 3px 0 0' }} />
              )}
            </div>
            <span style={{ fontSize: 9.5, color: 'var(--faint)' }}>{p.label}</span>
          </div>
        ))}
      </div>
      <div style={{ fontSize: 10, color: 'var(--faint)' }}>青紫=活跃分钟 · 绿=其中专注分钟（悬停看数值）</div>
    </div>
  )
}
