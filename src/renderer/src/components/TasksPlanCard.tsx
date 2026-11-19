// 中栏页签卡：时间轴 / 任务 / 计划 / 统计 / 问答
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatTurn, HighlightSet, PlanData, ProfileData, TaskItem, UnifiedEvent } from '../../../../shared/types'
import { api } from '../api'
import { buildRadarAxes, buildHeatmap, weekTrend } from '../stats'
import { RadarChart, RadarLegend, DonutChart, WeekBars, Heatmap } from './charts'
import { Timeline } from './Timeline'

type Tab = 'timeline' | 'tasks' | 'plan' | 'stats' | 'chat'

function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function TasksPlanCard({ events, highlights, profile }: { events: UnifiedEvent[]; highlights: HighlightSet | null; profile: ProfileData | null }) {
  const [tab, setTab] = useState<Tab>('timeline')
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [plan, setPlan] = useState<PlanData | null>(null)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [hint, setHint] = useState('')
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [question, setQuestion] = useState('')
  const [streaming, setStreaming] = useState<{ requestId: string; content: string } | null>(null)
  const streamingRef = useRef<{ requestId: string; content: string } | null>(null)
  const [top3, setTop3] = useState<TaskItem[]>([])
  const [qaBusy, setQaBusy] = useState(false)
  const chatEndRef = useRef<HTMLDivElement | null>(null)
  const chatLoadedRef = useRef(false)
  const thinking = streaming !== null || qaBusy

  function shiftDayLocal(day: string, n: number): string {
    const d = new Date(day + 'T12:00:00')
    d.setDate(d.getDate() + n)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  function todayStrLocal(): string {
    const d = new Date()
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [turns, streaming])

  // 当日问答历史恢复（进入页签时一次性）
  useEffect(() => {
    if (tab === 'chat' && !chatLoadedRef.current) {
      chatLoadedRef.current = true
      void api.getChats().then((history) => {
        if (history.length > 0) setTurns(history.map((h) => ({ role: h.role, content: h.content })))
      })
    }
  }, [tab])

  // 流式分片与完成事件
  useEffect(() => {
    const offChunk = api.onChatChunk((p) => {
      if (!streamingRef.current || streamingRef.current.requestId !== p.requestId) return
      streamingRef.current.content += p.delta ?? ''
      setStreaming({ ...streamingRef.current })
    })
    const offDone = api.onChatDone((p) => {
      if (!streamingRef.current || streamingRef.current.requestId !== p.requestId) return
      const answer = p.answer ?? ''
      setTurns((prev) => [...prev, { role: 'assistant', content: answer }])
      setStreaming(null)
      streamingRef.current = null
    })
    return () => {
      offChunk()
      offDone()
    }
  }, [])

  const ask = async () => {
    const text = question.trim()
    if (!text || thinking) return
    const history = turns.slice(-6).map((t) => ({ role: t.role, content: t.content }))
    setTurns((prev) => [...prev, { role: 'user', content: text }])
    setQuestion('')
    const r = await api.chatAsk(text, history)
    streamingRef.current = { requestId: r.requestId, content: '' }
    setStreaming({ requestId: r.requestId, content: '' })
  }

  const reloadTasks = useCallback(async () => {
    setTasks(await api.tasksList())
    void api.tasksTop3().then(setTop3)
  }, [])
  const reloadPlan = useCallback(async () => {
    setPlan(await api.planGet())
  }, [])

  useEffect(() => {
    if (tab === 'tasks') {
      void reloadTasks()
      void api.tasksTop3().then(setTop3)
    }
    if (tab === 'plan') void reloadPlan()
  }, [tab, reloadTasks, reloadPlan])

  const addTask = async () => {
    const t = draft.trim()
    if (!t) return
    setBusy(true)
    try {
      await api.tasksAdd(t)
      setDraft('')
      await reloadTasks()
    } finally {
      setBusy(false)
    }
  }

  const extract = async () => {
    setBusy(true)
    try {
      const r = await api.tasksExtract()
      setHint(r.added > 0 ? `从今日活动提炼了 ${r.added} 条任务` : '没有提炼出新的任务（可能已存在）')
      await reloadTasks()
    } finally {
      setBusy(false)
    }
  }

  const setStatus = async (id: number, status: 'open' | 'done' | 'dismissed') => {
    await api.tasksSetStatus(id, status)
    await reloadTasks()
    if (tab === 'plan') await reloadPlan()
  }

  const regenPlan = async () => {
    setBusy(true)
    try {
      setPlan(await api.planGenerate())
      setHint('计划已按你的活跃节奏重新生成（推断）')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="glass hud" style={{ flex: 1, minHeight: 300, display: 'flex', flexDirection: 'column' }}>
      <div className="card-title">
        <span className="bar" />
        <div className="tabbar">
          <button className={tab === 'timeline' ? 'active' : ''} onClick={() => setTab('timeline')}>时间轴</button>
          <button className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}>任务 {tasks.filter((t) => t.status === 'open').length > 0 ? `· ${tasks.filter((t) => t.status === 'open').length}` : ''}</button>
          <button className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}>计划</button>
          <button className={tab === 'stats' ? 'active' : ''} onClick={() => setTab('stats')}>统计</button>
          <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>问答</button>
        </div>
        <span style={{ marginLeft: 'auto', letterSpacing: 0, color: 'var(--faint)', fontSize: 11 }}>
          {tab === 'timeline' ? `${events.length} 条 · 6s 刷新` : ''}
        </span>
      </div>

      <div style={{ flex: 1, overflow: 'hidden auto' }}>
        {tab === 'timeline' && <Timeline events={events} />}

        {tab === 'tasks' && (
          <div>
            <div className="search-input-row">
              <input
                style={{ flex: 1 }}
                placeholder="添加任务，回车确认"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void addTask() }}
              />
              <button className="primary" disabled={busy || !draft.trim()} onClick={() => void addTask()}>添加</button>
              <button disabled={busy} title="结合屏幕 OCR 内容与活动统计，由本地模型提炼任务" onClick={() => void extract()}>从今日活动提炼</button>
              <span className="hint" style={{ alignSelf: 'center' }}>
                已完成 {tasks.filter((t) => t.status === 'done').length}/{tasks.length} · 点行任意处即可勾选完成
              </span>
            </div>
            {hint && <div className="empty-hint" style={{ padding: '6px 0' }}>{hint}</div>}
            {tasks.length === 0 ? (
              <div className="empty-hint">还没有任务：手动添加，或点「从今日活动提炼」让今日镜帮你整理。</div>
            ) : (
              <>
                {top3.length > 0 && (
                  <div className="top3-block">
                    <div className="top3-title">⭐ 今日三件事（AI 推荐 · 其余先不管）</div>
                    {top3.map((t, i) => (
                      <div className={`task-row top3-row ${t.status === 'done' ? 'done-row' : ''}`} key={'t3-' + t.id} title="点击整行：勾选/取消完成" onClick={() => void setStatus(t.id, t.status === 'done' ? 'open' : 'done')}>
                        <span className="top3-n">{i + 1}</span>
                        <span className={`task-title ${t.status === 'done' ? 'done' : ''}`}>{t.title}</span>
                        {t.status !== 'done' && (
                          <input
                            type="time"
                            className="task-remind"
                            value={t.remindAt ?? ''}
                            title="到点提醒（当天）"
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => void api.tasksSetRemind(t.id, e.target.value || null)}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                )}
              {tasks.map((t) => (
                <div key={t.id}>
                <div
                  className={`task-row ${t.status === 'done' ? 'done-row' : ''}`}
                  title="点击整行：勾选/取消完成"
                  onClick={() => void setStatus(t.id, t.status === 'done' ? 'open' : 'done')}
                >
                  <input
                    type="checkbox"
                    checked={t.status === 'done'}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => void setStatus(t.id, t.status === 'done' ? 'open' : 'done')}
                  />
                  <span className={`task-title ${t.status === 'done' ? 'done' : ''}`} title={t.title}>{t.title}</span>
                  <span className={`chip ${t.source === 'auto' ? 'violet' : t.source === 'zhiyuan' ? 'ok' : ''}`} style={{ fontSize: 10, padding: '1px 7px' }}>
                    {t.source === 'auto' ? '提炼' : t.source === 'zhiyuan' ? '学伴' : '手动'}
                  </span>
                  {t.status === 'done' && t.evidenceMinutes != null && (
                    <span className="hot-meta" title="已回写学伴的有效学习时长">证据 {t.evidenceMinutes} 分钟</span>
                  )}
                  {t.status !== 'done' && (
                    <input
                      type="time"
                      className="task-remind"
                      value={t.remindAt ?? ''}
                      title="到点提醒（当天）"
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => void api.tasksSetRemind(t.id, e.target.value || null)}
                    />
                  )}
                  {t.status === 'done' && t.doneAt && <span className="hot-meta">{hhmm(t.doneAt)} 完成</span>}
                  {(t.source === 'auto' || t.source === 'zhiyuan') && t.status !== 'done' && (
                    <button className="x" title={t.source === 'zhiyuan' ? '忽略这条（今天不再重建）' : '忽略这条'} onClick={(e) => { e.stopPropagation(); void setStatus(t.id, 'dismissed') }}>×</button>
                  )}
                </div>
                {t.detail && t.status !== 'done' && (
                  <div style={{ fontSize: 11, color: 'var(--faint)', padding: '0 4px 4px 28px', marginTop: -2 }} title={t.detail}>{t.detail}</div>
                )}
                </div>
              ))}
              </>
            )}
          </div>
        )}

        {tab === 'plan' && (
          <div>
            <div className="search-input-row">
              <button className="primary" disabled={busy} onClick={() => void regenPlan()}>{busy ? '生成中…' : '重新生成计划'}</button>
              <span className="hint" style={{ alignSelf: 'center' }}>按你的活跃节奏推断分配，非强制日程</span>
            </div>
            {hint && <div className="empty-hint" style={{ padding: '6px 0' }}>{hint}</div>}
            {!plan ? (
              <div className="empty-hint">还没有今天的计划：点「重新生成计划」，按画像节奏给任务分配时段。</div>
            ) : (
              plan.slots.map((s, i) => (
                <div className="plan-slot" key={i}>
                  <span className="plan-time">{s.start}–{s.end}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="plan-title">{s.title}</div>
                    {s.detail && <div style={{ fontSize: 10.5, color: 'var(--faint)', marginTop: 2 }}>{s.detail}</div>}
                    {s.steps?.length ? (
                      <div style={{ fontSize: 11, color: 'var(--dim)', marginTop: 3, lineHeight: 1.5 }}>
                        {s.steps.map((st, k) => <div key={k}>{k + 1}. {st}</div>)}
                      </div>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'stats' && (
          <div>
            <div style={{ fontSize: 11, color: 'var(--faint)', margin: '2px 0 4px' }}>画像雷达 · 今日 vs 近7日均值（维度按当日数据归一）</div>
            <div style={{ padding: '2px 10px 0' }}>
              <RadarChart axes={buildRadarAxes(highlights, profile)} />
            </div>
            <RadarLegend />
            <div style={{ borderTop: '1px dashed rgba(103,232,249,0.12)', margin: '8px 0 10px' }} />
            <div style={{ fontSize: 11, color: 'var(--faint)', marginBottom: 6 }}>今日事件来源分布（共 {highlights?.eventCount ?? 0} 条）</div>
            <DonutChart counts={highlights?.sourceCounts ?? {}} />
            <div style={{ borderTop: '1px dashed rgba(103,232,249,0.12)', margin: '10px 0' }} />
            <div style={{ fontSize: 11, color: 'var(--faint)', marginBottom: 4 }}>近 7 日活跃趋势</div>
            <WeekBars points={weekTrend(profile)} />
            <div style={{ borderTop: '1px dashed rgba(103,232,249,0.12)', margin: '10px 0' }} />
            <div style={{ fontSize: 11, color: 'var(--faint)', marginBottom: 6 }}>近 7 天 × 24 小时 热力图（越亮越活跃）</div>
            <Heatmap days={buildHeatmap(profile).days} max={buildHeatmap(profile).max} />
          </div>
        )}

        {tab === 'chat' && (
          <div style={{ display: 'flex', flexDirection: 'column', minHeight: 260 }}>
            <div style={{ flex: 1, overflow: 'hidden auto' }}>
              {turns.length === 0 && (
                <div className="empty-hint">
                  问今天/昨天/本周做了什么、任务进展、计划安排……本地模型基于你的脱敏活动数据回答（不联网）。
                  <br />例：「我昨天下午在忙什么」「本周专注比平时多吗」「帮我看看明天的计划合理吗」
                </div>
              )}
              {turns.map((t, i) => (
                <div className={`chat-turn ${t.role}`} key={i}>
                  <div className="chat-bubble">{t.content}</div>
                </div>
              ))}
              {streaming && (
                <div className="chat-turn assistant">
                  <div className="chat-bubble">{streaming.content || '思考中…（本地模型推理）'}</div>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>
            <div className="search-input-row" style={{ marginTop: 8 }}>
              <input
                style={{ flex: 1 }}
                placeholder="问今日镜…（支持「昨天」「本周」等时间词，回车发送）"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') void ask() }}
                disabled={thinking}
              />
              {thinking ? (
                <button onClick={() => void api.chatStop(streaming?.requestId ?? '')}>停止</button>
              ) : (
                <button className="primary" disabled={!question.trim()} onClick={() => void ask()}>发送</button>
              )}
              <button
                disabled={qaBusy}
                title="3 天没动静的任务自动归档"
                onClick={async () => {
                  setQaBusy(true)
                  try {
                    const r = await api.tasksSweep()
                    setTurns((prev) => [...prev, { role: 'assistant', content: r.swept > 0 ? `已帮你归档 ${r.swept} 条 3 天没动静的任务：\n${r.titles.slice(0, 3).map((t) => '· ' + t).join('\n')}` : '任务池很干净，没有需要归档的任务。' }])
                    await reloadTasks()
                  } finally {
                    setQaBusy(false)
                  }
                }}
              >🧹 整理任务</button>
              <button
                disabled={qaBusy}
                title="为明天生成时段计划"
                onClick={async () => {
                  setQaBusy(true)
                  try {
                    const tm = shiftDayLocal(todayStrLocal(), 1)
                    const plan = await api.planGenerate(tm)
                    setTurns((prev) => [...prev, { role: 'assistant', content: `明天（${tm}）已排好 ${plan.slots.length} 个时段：\n${plan.slots.map((s) => `${s.start} ${s.title}`).join('\n')}` }])
                    void reloadTasks()
                  } finally {
                    setQaBusy(false)
                  }
                }}
              >📅 排明天</button>
              <button disabled={turns.length === 0} onClick={() => setTurns([])}>清屏</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

