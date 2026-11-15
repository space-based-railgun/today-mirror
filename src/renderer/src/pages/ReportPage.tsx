// 日报页：任意日期浏览（历史档案）+ 生成 + MD/PDF 导出
import { useCallback, useEffect, useState } from 'react'
import type { ReportData } from '../../../../shared/types'
import { api } from '../api'

function todayStr(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function shiftDay(day: string, delta: number): string {
  const d = new Date(day + 'T12:00:00')
  d.setDate(d.getDate() + delta)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function ReportPage() {
  const [day, setDay] = useState(todayStr())
  const [report, setReport] = useState<ReportData | null>(null)
  const [loading, setLoading] = useState(true)
  const [exportPath, setExportPath] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async (d: string) => {
    setLoading(true)
    try {
      setReport(await api.getReport(d))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load(day)
  }, [day, load])

  const generate = async () => {
    setBusy(true)
    try {
      setReport(await api.generateReport(day))
    } finally {
      setBusy(false)
    }
  }

  const exportAs = async (format: 'md' | 'pdf') => {
    if (!report) return
    setBusy(true)
    try {
      const p = await api.exportReport(report.day, format)
      setExportPath(p)
    } finally {
      setBusy(false)
    }
  }

  const isToday = day === todayStr()

  if (loading) {
    return <div className="splash"><div className="ring" /><div>加载日报…</div></div>
  }

  return (
    <div className="view-scroll">
      <div className="report-page">
        <div className="glass hud report-hero">
          <div className="r-date">日报档案 · {day}{!isToday && "（历史）"}</div>
          <div className="r-one">{report ? report.oneLiner : '该日期还没有日报'}</div>
          <div className="r-actions">
            <button onClick={() => setDay(shiftDay(day, -1))} title="前一天">← 前一天</button>
            <input
              type="date"
              value={day}
              max={todayStr()}
              onChange={(e) => { if (e.target.value) setDay(e.target.value) }}
            />
            <button disabled={isToday} onClick={() => setDay(shiftDay(day, 1))} title="后一天">后一天 →</button>
            <button onClick={() => setDay(todayStr())}>回到今天</button>
          </div>
          <div className="r-actions">
            <button className="primary" disabled={busy} onClick={() => void generate()}>{busy ? '处理中…' : report ? '重新生成' : '生成此日报'}</button>
            <button disabled={busy || !report} onClick={() => void exportAs('md')}>导出 Markdown</button>
            <button disabled={busy || !report} onClick={() => void exportAs('pdf')}>导出 PDF</button>
            {exportPath && <span className="r-path">已导出：{exportPath}</span>}
          </div>
        </div>

        {report ? (
          report.sections.map((s) => (
            <div className="glass report-section" key={s.key}>
              <h3>{s.title}</h3>
              {s.type === 'text' && <div className="sec-text">{s.text}</div>}
              {s.items && s.type !== 'text' && (
                <div>
                  {s.items.map((it, i) => (
                    <div className="sec-item" key={i}>
                      <span className="l">{it.label}</span>
                      {it.value && <span className="v">{it.value}</span>}
                      {it.sub && <span className="s" title={it.sub}>{it.sub}</span>}
                    </div>
                  ))}
                </div>
              )}
              {s.type !== 'text' && !s.items && <div className="sec-text">（暂无内容）</div>}
            </div>
          ))
        ) : (
          <div className="glass report-section">
            <h3>说明</h3>
            <div className="sec-text">
              该日期没有已生成的日报。若当天有活动数据，点上方「生成此日报」即可补生成（历史数据基于摘要）。
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
