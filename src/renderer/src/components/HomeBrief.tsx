// 首页简报卡：问候 + 此刻重点关注 + 问今日镜（含推荐问句）+ 天气 + 通知摘要与历史
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { NotifDigest, NotifItem, TaskItem, WeatherNow } from '../../../../shared/types'
import { dateKey, shiftDate } from '../../../../shared/usage'
import { hmOf } from '../../../../shared/agenda'
import { api } from '../api'
import { useApp } from '../state'
import type { ViewKey } from './TopBar'
import '../styles/brief.css'

const QUESTION_CHIPS = ['今天还有什么没做？', '明天有什么安排？', '我今天专注了多久？', '最近有什么通知？']
const WEATHER_CHIP = '今天天气怎么样？'

function greetingText(nick?: string): string {
  const h = new Date().getHours()
  const g = h < 5 ? '夜深了' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : '晚上好'
  const n = nick?.trim()
  return n ? `${g}，${n}` : g
}

interface FocusItem {
  key: string
  tag: string
  tone: 'cyan' | 'violet' | 'warn' | 'bad'
  text: string
  onClick: () => void
}

export function HomeBrief({ go, ask }: { go: (v: ViewKey) => void; ask: (q: string) => void }) {
  const { snap, reminders } = useApp()
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [digest, setDigest] = useState<NotifDigest | null>(null)
  const [weather, setWeather] = useState<WeatherNow | null>(null)
  const [now, setNow] = useState(() => new Date())
  const [text, setText] = useState('')
  const [history, setHistory] = useState(false)
  const [busy, setBusy] = useState(false)
  const notifyOn = !!snap?.config.notifyWatch?.enabled
  const weatherOn = !!snap?.config.weather?.enabled

  // 任务（未完成全部 + 近 7 天已完成）：30 秒轮询 + 任务变更事件
  useEffect(() => {
    let alive = true
    const pull = () => {
      if (document.hidden) return
      void api.agenda().then((list) => { if (alive) setTasks(list) }).catch(() => {})
    }
    pull()
    window.addEventListener('agenda-change', pull)
    document.addEventListener('visibilitychange', pull)
    const id = setInterval(pull, 30000)
    const tick = setInterval(() => setNow(new Date()), 60000)
    return () => {
      alive = false
      window.removeEventListener('agenda-change', pull)
      document.removeEventListener('visibilitychange', pull)
      clearInterval(id)
      clearInterval(tick)
    }
  }, [])

  // 通知摘要：仅在开启时轮询
  useEffect(() => {
    if (!notifyOn) { setDigest(null); return }
    let alive = true
    const pull = () => {
      if (document.hidden) return
      void api.notifyDigest().then((d) => { if (alive) setDigest(d) }).catch(() => {})
    }
    pull()
    document.addEventListener('visibilitychange', pull)
    const id = setInterval(pull, 60000)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', pull)
      clearInterval(id)
    }
  }, [notifyOn])

  // 天气：仅在开启时轮询（主进程 30 分钟缓存，这里 15 分钟拉一次即可）
  useEffect(() => {
    if (!weatherOn) { setWeather(null); return }
    let alive = true
    const pull = () => {
      if (document.hidden) return
      void api.weatherNow().then((w) => { if (alive) setWeather(w) }).catch(() => {})
    }
    pull()
    document.addEventListener('visibilitychange', pull)
    const id = setInterval(pull, 15 * 60_000)
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', pull)
      clearInterval(id)
    }
  }, [weatherOn])

  const today = dateKey(now)
  const nowHm = hmOf(now)
  const open = tasks.filter((t) => t.status === 'open')
  const todays = open.filter((t) => t.day === today)
  const upcoming = todays
    .filter((t) => t.remindAt && t.remindAt >= nowHm)
    .sort((a, b) => (a.remindAt ?? '').localeCompare(b.remindAt ?? ''))
  const backlog = todays.filter((t) => !t.remindAt || t.remindAt < nowHm)
  const late = open.filter((t) => t.day < today)
  const tomorrow = shiftDate(today, 1)
  const tm = open
    .filter((t) => t.day === tomorrow)
    .sort((a, b) => (a.remindAt ?? '').localeCompare(b.remindAt ?? ''))

  const focusDesk = () => {
    document.querySelector('.daydesk')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }

  const focus: FocusItem[] = []
  if (late.length) {
    focus.push({
      key: 'late',
      tag: '逾期',
      tone: 'bad',
      text: `${late.length} 项未完成：${late[0].title}${late.length > 1 ? ' 等' : ''}`,
      onClick: focusDesk
    })
  }
  if (upcoming.length) {
    focus.push({
      key: 'next',
      tag: '待办',
      tone: 'cyan',
      text: `${upcoming[0].remindAt} ${upcoming[0].title}`,
      onClick: focusDesk
    })
  } else if (backlog.length) {
    focus.push({
      key: 'backlog',
      tag: '待办',
      tone: 'cyan',
      text: `今天还有 ${backlog.length} 项没做：${backlog[0].title}${backlog.length > 1 ? ' 等' : ''}`,
      onClick: focusDesk
    })
  }
  if (tm.length) {
    focus.push({
      key: 'tm',
      tag: '明日',
      tone: 'violet',
      text: `明天 ${tm[0].remindAt ?? '待定'} ${tm[0].title}${tm.length > 1 ? ` 等 ${tm.length} 项` : ''}`,
      onClick: focusDesk
    })
  }
  const rem = reminders.find((r) => r.kind !== 'task' || r.level === 'important' || r.level === 'urgent')
  if (rem && focus.length < 3) {
    focus.push({
      key: `rem-${rem.id}`,
      tag: '提醒',
      tone: rem.level === 'urgent' ? 'bad' : rem.level === 'important' ? 'warn' : 'cyan',
      text: `${rem.title}${rem.body ? ' · ' + rem.body.split('\n')[0].slice(0, 26) : ''}`,
      onClick: () => go('inbox')
    })
  }
  const topNotif = digest?.highlights[0]
  if (topNotif && focus.length < 3) {
    focus.push({
      key: `ntf-${topNotif.id}`,
      tag: '通知',
      tone: 'violet',
      text: `${topNotif.app} · ${topNotif.title}`,
      onClick: () => setHistory(true)
    })
  }
  const focusShown = focus.slice(0, 3)
  const chips = weatherOn ? [...QUESTION_CHIPS, WEATHER_CHIP] : QUESTION_CHIPS
  const dateText = `${now.getMonth() + 1}月${now.getDate()}日 星期${'日一二三四五六'[now.getDay()]}`

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const q = text.trim()
    if (!q) return
    ask(q)
    setText('')
  }

  const scan = async () => {
    if (busy) return
    setBusy(true)
    try {
      setDigest(await api.notifyScan())
    } catch {
      /* 保留已有摘要 */
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <section className={`brief${weatherOn || notifyOn ? '' : ' brief-solo'}`}>
        <div className="brief-main glass hud">
          <div className="brief-hi">
            <div>
              <h2>{greetingText(snap?.config.identity?.nickname)}</h2>
              <p>{dateText} · 今日简报</p>
            </div>
            <button className="jump" onClick={() => go('inbox')}>
              提醒中心{reminders.length ? ` · ${reminders.length}` : ''} →
            </button>
          </div>

          <div className="brief-focus">
            <div className="brief-label">此刻重点关注</div>
            {focusShown.length ? (
              focusShown.map((item) => (
                <button key={item.key} className={`brief-focus-row tone-${item.tone}`} onClick={item.onClick}>
                  <span className="brief-tag">{item.tag}</span>
                  <span className="brief-focus-text">{item.text}</span>
                </button>
              ))
            ) : (
              <p className="brief-empty">今天没有紧急事项，按自己的节奏来。</p>
            )}
          </div>

          <div className="brief-ask-wrap">
            <div className="brief-label">问今日镜 · 随时问</div>
            <form className="brief-ask" onSubmit={submit}>
              <span className="brief-spark" aria-hidden="true">✦</span>
              <input
                value={text}
                maxLength={200}
                onChange={(e) => setText(e.target.value)}
                placeholder="问今天做了什么、还有什么没做、明天有什么安排…"
                aria-label="问今日镜"
              />
              <button className="primary" disabled={!text.trim()}>问</button>
            </form>
            <div className="brief-chips">
              {chips.map((c) => (
                <button key={c} className="brief-chip" onClick={() => ask(c)}>{c}</button>
              ))}
            </div>
          </div>
        </div>

        {(weatherOn || notifyOn) && (
          <div className="brief-side">
            {weatherOn && (
              <section className="glass brief-card brief-wx">
                <div className="card-title">
                  <span className="bar" />天气
                  {weather?.city && (
                    <button className="jump brief-city" onClick={() => go('settings')}>{weather.city}</button>
                  )}
                </div>
                {weather?.ok && weather.current ? (
                  <>
                    <div className="wx-now">
                      <b>{Math.round(weather.current.temp)}°</b>
                      <div>
                        <strong>{weather.current.text}</strong>
                        <small>
                          体感 {Math.round(weather.current.feels)}° · 湿度 {Math.round(weather.current.humidity)}%
                          {Number.isFinite(weather.current.wind) ? ` · 风 ${Math.round(weather.current.wind)} km/h` : ''}
                        </small>
                      </div>
                    </div>
                    <div className="wx-days">
                      {weather.days.slice(0, 2).map((d, i) => (
                        <div className="wx-day" key={d.date}>
                          <span>{i === 0 ? '今天' : '明天'}</span>
                          <strong>{d.text}</strong>
                          <em>{Math.round(d.min)}~{Math.round(d.max)}℃{d.pop ? ` · 降水 ${d.pop}%` : ''}</em>
                        </div>
                      ))}
                    </div>
                    {weather.advice && <p className="wx-advice">{weather.advice}</p>}
                    {weather.stale && (
                      <small className="brief-warn">
                        网络不可用，显示上次缓存{weather.error ? `（${weather.error}）` : ''}
                      </small>
                    )}
                  </>
                ) : (
                  <p className="brief-empty">{weather?.error ?? '正在获取天气…'}</p>
                )}
              </section>
            )}

            {notifyOn && (
              <section className="glass brief-card brief-ntf">
                <div className="card-title">
                  <span className="bar" />通知摘要
                  <button className="jump brief-more" onClick={() => setHistory(true)}>
                    历史{digest ? ` · 今日 ${digest.todayCount}` : ''} →
                  </button>
                </div>
                {digest?.highlights.length ? (
                  digest.highlights.slice(0, 2).map((n) => (
                    <button className="ntf-row" key={n.id} onClick={() => setHistory(true)}>
                      <span className="ntf-app">{n.app}</span>
                      <span className="ntf-body">
                        <strong>{n.title}</strong>
                        {n.body && <small>{n.body}</small>}
                      </span>
                      <time>{hmOf(new Date(n.ts))}</time>
                    </button>
                  ))
                ) : (
                  <p className="brief-empty">
                    {digest?.error
                      ? `未读到通知：${digest.error}`
                      : '今天暂无通知摘要（通知中心为空或尚未同步）'}
                  </p>
                )}
              </section>
            )}
          </div>
        )}
      </section>

      {history && (
        <NotifyHistory digest={digest} busy={busy} onScan={() => void scan()} onClose={() => setHistory(false)} />
      )}
    </>
  )
}

function NotifyHistory({
  digest,
  busy,
  onScan,
  onClose
}: {
  digest: NotifDigest | null
  busy: boolean
  onScan: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    if (!el.open) el.showModal()
    return () => { if (el.open) el.close() }
  }, [])

  const groups = useMemo(() => {
    const map = new Map<string, NotifItem[]>()
    for (const n of digest?.items ?? []) {
      const d = dateKey(new Date(n.ts))
      const arr = map.get(d)
      if (arr) arr.push(n)
      else map.set(d, [n])
    }
    return [...map.entries()]
  }, [digest])

  const today = dateKey(new Date())
  const dayLabel = (d: string) =>
    d === today ? '今天' : d === shiftDate(today, -1) ? '昨天' : `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`

  return (
    <dialog ref={ref} className="capture brief-history" onCancel={(e) => { e.preventDefault(); onClose() }}>
      <header>
        <h2>通知摘要 · 历史</h2>
        <div className="brief-history-actions">
          <button disabled={busy} onClick={onScan}>{busy ? '扫描中…' : '立即扫描'}</button>
          <button onClick={onClose}>关闭</button>
        </div>
      </header>
      <div className="capture-scroll brief-history-body">
        {!digest && <p className="brief-empty">正在读取…</p>}
        {digest?.error && <p className="brief-warn">最近一次同步：{digest.error}</p>}
        {digest && !digest.items.length && !digest.error && (
          <p className="brief-empty">
            最近 7 天还没有读到通知摘要。系统通知到达后会出现在这里（最多保留 7 天）。
          </p>
        )}
        {groups.map(([d, list]) => (
          <section key={d} className="ntf-group">
            <h3>{dayLabel(d)} <small>{list.length} 条</small></h3>
            {list.map((n) => (
              <div className={`ntf-hist-row${n.important ? ' important' : ''}`} key={n.id}>
                <span className="ntf-app">{n.app}</span>
                <div className="ntf-body">
                  <strong>{n.title}</strong>
                  {n.body && <small>{n.body}</small>}
                </div>
                <time>{hmOf(new Date(n.ts))}</time>
              </div>
            ))}
          </section>
        ))}
        {digest && !!digest.items.length && (
          <p className="brief-foot">
            仅本机读取 Windows 通知数据库副本并加密保存，最多保留 7 天；命中验证码/卡号/令牌的通知整条跳过。
          </p>
        )}
      </div>
    </dialog>
  )
}
