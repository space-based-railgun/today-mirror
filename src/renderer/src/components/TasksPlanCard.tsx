// 中栏页签卡：时间轴 / 任务 / 计划 / 统计 / 问答
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ChatTurn, HighlightSet, PlanData, ProfileData, TaskItem, UnifiedEvent } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import { buildRadarAxes, buildHeatmap, weekTrend } from '../stats'
import { RadarChart, RadarLegend, DonutChart, WeekBars, Heatmap } from './charts'
import { Timeline } from './Timeline'

import { TaskList, Progress, byPriority } from './TaskList'

export type Tab = 'timeline' | 'tasks' | 'plan' | 'stats' | 'chat'

export function TasksPlanCard({events,highlights,profile,tab,setTab,hour,clearHour}:{
  events:UnifiedEvent[];highlights:HighlightSet|null;profile:ProfileData|null;tab:Tab
  setTab:(tab:Tab)=>void;hour?:number;clearHour:()=>void
}){
  const [pin,setPinned]=useState(()=>Number(sessionStorage.getItem('nextTask'))||0)
  const { snap } = useApp()
  const setPin=(id:number)=>{setPinned(id);sessionStorage.setItem('nextTask',String(id))}
  const entry=useRef<HTMLInputElement>(null)
  const revision=useRef(0)
  const [writing,setWriting]=useState(false)
  const [taskVersion,updateTasks]=useState(0)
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

  const askText = async (raw: string) => {
    const text = raw.trim()
    if (!text || thinking) return
    const history = turns.slice(-6).map((t) => ({ role: t.role, content: t.content }))
    setTurns((prev) => [...prev, { role: 'user', content: text }])
    setQuestion('')
    if (!snap?.config.ai?.enabled) {
      try {
        const answer = await api.quickAsk(text)
        setTurns((prev) => [...prev, { role: 'assistant', content: answer }])
      } catch {
        setTurns((prev) => [...prev, { role: 'assistant', content: '规则版速答暂时不可用，请稍后重试。' }])
      }
      return
    }
    try {
      const r = await api.chatAsk(text, history)
      streamingRef.current = { requestId: r.requestId, content: '' }
      setStreaming({ requestId: r.requestId, content: '' })
    } catch {
      // 本地模型不可用：回退规则速答，保证「问今日镜」始终可用
      try {
        const answer = await api.quickAsk(text)
        setTurns((prev) => [...prev, { role: 'assistant', content: answer }])
      } catch {
        setTurns((prev) => [...prev, { role: 'assistant', content: '问答暂时不可用，请检查 Ollama 是否运行，或稍后重试。' }])
      }
    }
  }
  const ask = () => void askText(question)

  // 首页简报「问今日镜」入口：切到问答页签并直接提问（每次渲染刷新监听，闭包始终最新）
  useEffect(() => {
    const onAsk = (e: Event) => {
      const q = (e as CustomEvent<{ q?: string }>).detail?.q
      if (typeof q === 'string' && q.trim()) {
        setTab('chat')
        void askText(q)
      }
    }
    window.addEventListener('today-ask', onAsk)
    return () => window.removeEventListener('today-ask', onAsk)
  })

  const reloadTasks = useCallback(async () => {
    const token=++revision.current
    const list=await api.tasksList()
    if(token!==revision.current)return
    setTasks(list)
    if(tab==='tasks' && list.filter(t=>t.status==='open').length>3)
      void api.tasksTop3().then(top=>{if(token===revision.current)setTop3(top)}).catch(()=>{})
    else if(list.length<=3)setTop3([])
  },[tab])
  const reloadPlan = useCallback(async () => {
    setPlan(await api.planGet())
  }, [])

  useEffect(()=>{
    const pull=()=>{if(!document.hidden)void reloadTasks().catch(()=>setHint('任务读取失败，请稍后重试'))}
    pull()
    window.addEventListener('agenda-change',pull)
    const id=setInterval(pull,60000)
    document.addEventListener('visibilitychange',pull)
    if(tab==='plan')void reloadPlan()
    return ()=>{window.removeEventListener('agenda-change',pull);revision.current++;clearInterval(id);document.removeEventListener('visibilitychange',pull)}
  },[tab,reloadTasks,reloadPlan])

  const open=byPriority(tasks,pin,top3)
  const startTask=(text?:string)=>{
    if(text!==undefined && draft && draft!==text){
      setHint('保留了未提交的草稿。请先保存或清空，再选其他片段。')
    }else{
      if(text!==undefined)setDraft(text)
      setHint(text===undefined?'':text?'草稿可编辑，点击添加后保存。':'为保护隐私，请自行填写任务名称。')
    }
    setTab('tasks')
    requestAnimationFrame(()=>entry.current?.focus())
  }

  const addTask = async () => {
    const t = draft.trim()
    if (!t || busy) return
    setBusy(true)
    try {
      await api.tasksAdd(t)
      setDraft('')
      setHint('任务已添加')
      updateTasks(v=>v+1)
      window.dispatchEvent(new Event('agenda-change'))
    } catch {setHint('任务添加失败，请重试')} finally {
      setBusy(false)
    }
  }

  const extract = async () => {
    setBusy(true)
    try {
      const r = await api.tasksExtract()
      setHint(r.added > 0 ? `从今日活动提炼了 ${r.added} 条任务` : '没有提炼出新的任务（可能已存在）')
      window.dispatchEvent(new Event('agenda-change'))
    } finally {
      setBusy(false)
    }
  }

  const setStatus = async (id:number,status:TaskItem['status']) => {
    if(writing)return
    setWriting(true)
    try {
      await api.tasksSetStatus(id,status)
      if(id===pin && status!=='open')setPin(0)
      window.dispatchEvent(new Event('agenda-change'))
      if (tab==='plan') await reloadPlan()
    } catch { setHint('任务未能更新，请重试') }
    finally {setWriting(false)}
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
          <button className={tab === 'tasks' ? 'active' : ''} onClick={() => setTab('tasks')}>任务 {open.length?'· '+open.length:''}</button>
          <button className={tab === 'plan' ? 'active' : ''} onClick={() => setTab('plan')}>计划</button>
          <button className={tab === 'stats' ? 'active' : ''} onClick={() => setTab('stats')}>统计</button>
          <button className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>问答</button>
        </div>
        <button className="jump quick-add" onClick={()=>startTask()}>＋ 新任务</button>
      </div>
      <div style={{flex:1,minWidth:0}}>
        {tab==='tasks' && <div className="priority-band">
          <Progress tasks={tasks}/>
          <div><small>今日进度</small><strong>{open.length?'还有 '+open.length+' 项待办':tasks.length?'全部完成，今天辛苦了':'从一件小事开始'}</strong></div>
        </div>}
        {hint && <div className="task-feedback" role="status">{hint}</div>}
        {tab==='timeline' && <Timeline events={events} hour={hour} clearHour={clearHour} makeTask={startTask}/>}
        {tab==='tasks' && <>
          <form className="feed-controls" onSubmit={e=>{e.preventDefault();void addTask()}}>
            <input ref={entry} value={draft} placeholder="写下任务，回车添加" maxLength={120} onChange={e=>setDraft(e.target.value)}/>
            <button className="primary" disabled={busy||!draft.trim()}>添加</button>
            <button type="button" disabled={busy} onClick={()=>void extract()}>从活动提炼</button>
          </form>
          <TaskList key={taskVersion} open={open} tasks={tasks} top={top3} pin={pin} setPin={setPin} busy={busy||writing} setStatus={setStatus} reload={reloadTasks}/>
        </>}

        {tab === 'plan' && (
          <div>
            <div className="search-input-row">
              <button className="primary" disabled={busy} onClick={() => void regenPlan()}>{busy ? '生成中…' : '重新生成计划'}</button>
              <span className="hint" style={{ alignSelf: 'center' }}>按你的活跃节奏推断分配，非强制日程</span>
            </div>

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
                  问今天/昨天做了什么、任务进展、计划安排……{snap?.config.ai?.enabled ? '本地模型基于你的脱敏活动数据回答（不联网）。' : '未启用本地模型时按本机规则速答（任务 / 专注时长 / 明天安排 / 通知 / 天气 / 提醒）。'}
                  <br />例：「我昨天下午在忙什么」「明天有什么安排」「我今天专注了多久」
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
                    window.dispatchEvent(new Event('agenda-change'))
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

