// 首页简报卡：问候 + 此刻重点关注 + 问今日镜（含推荐问句）+ 天气 + 通知摘要与历史
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { NotifDigest, NotifItem, WeatherNow } from '../../../../shared/types'
import { dateKey, shiftDate } from '../../../../shared/usage'
import { hmOf } from '../../../../shared/agenda'
import { api } from '../api'
import { useApp } from '../state'
import type { ViewKey } from './TopBar'
import '../styles/brief.css'

const QUESTION_CHIPS = ['今天还有什么没做？', '明天有什么安排？', '我今天专注了多久？', '最近有什么通知？']
const WEATHER_CHIP = '今天天气怎么样？'

export function greetingText(nick?: string): string {
  const h = new Date().getHours()
  const g = h < 5 ? '夜深了' : h < 11 ? '早上好' : h < 13 ? '中午好' : h < 18 ? '下午好' : '晚上好'
  const n = nick?.trim()
  return n ? `${g}，${n}` : g
}

export function QuickEntry({plan,ask,children}:{plan:(text:string)=>void;ask:(q:string)=>void;children:ReactNode}){
  const {snap}=useApp()
  const [mode,choose]=useState<'plan'|'ask'>('plan')
  const [text,write]=useState({ask:'',plan:''})
  const [answer,show]=useState('')
  const [busy,wait]=useState(false)
  const [last,remember]=useState('')
  const chips=QUESTION_CHIPS.slice(0,3)
  chips.push('有哪些时间冲突？','有待确认任务吗？')
  if(snap?.config.notifyWatch?.enabled)chips.push(QUESTION_CHIPS[3])
  if(snap?.config.weather?.enabled)chips.push(WEATHER_CHIP)
  async function query(q:string){
    if(busy||!q.trim())return
    wait(true);show('');remember(q)
    try{show(await api.quickAsk(q))}
    catch{show('读取失败，请重试。')}
    finally{wait(false)}
  }
  function submit(e:FormEvent){
    e.preventDefault()
    const q=text[mode].trim()
    if(q)mode==='ask'?void query(q):plan(q)
  }
  return <div className="quick-entry">
    <form onSubmit={submit}>
      <input maxLength={mode==='plan'?240:200} value={text[mode]} onChange={e=>write({...text,[mode]:e.target.value})}
        aria-label={mode==='plan'?'快速安排':'问今日镜'} placeholder={mode==='plan'?'明天下午三点参加评审':'今天还有什么没做？'}/>
      <button className="primary" disabled={!text[mode].trim()||busy}>{mode==='plan'?'预览安排':'提问'}</button>
    </form>
    <div className="day-links">
      <button className="jump ask-switch" onClick={()=>choose(mode==='plan'?'ask':'plan')}>{mode==='plan'?'✦ 问今日镜':'返回安排'}</button>
      {children}
    </div>
    {mode==='ask'&&<><div className="brief-chips">{chips.map(q=><button className="brief-chip" disabled={busy} key={q} onClick={()=>void query(q)}>{q}</button>)}</div>
      {(busy||answer)&&<div className="brief-reply" role="status"><strong>{last}</strong>
        <p>{busy?'正在读取…':answer}</p>
        {!busy&&<div className="desk-line"><small>本机速答</small>
          {snap?.config.ai?.enabled&&<button className="jump" onClick={()=>ask(last)}>在问答中深入分析 →</button>}
          <button className="jump" onClick={()=>show('')}>收起</button></div>}</div>}</>}
  </div>
}
export function HomeBrief({go}:{go:(v:ViewKey)=>void}){
  const {snap}=useApp()
  const [digest, setDigest] = useState<NotifDigest | null>(null)
  const [weather, setWeather] = useState<WeatherNow | null>(null)
  const [history, setHistory] = useState(false)
  const [refreshing,spin]=useState(false)
  const [busy, setBusy] = useState(false)
  const notifyOn = !!snap?.config.notifyWatch?.enabled
  const weatherOn = !!snap?.config.weather?.enabled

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
  }, [weatherOn,snap?.config.weather?.city,snap?.config.weather?.lat,snap?.config.weather?.lon])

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

  if(!weatherOn&&!notifyOn)return null
  return (<>
      <section className={'brief-side'+(weatherOn&&notifyOn?' combined':'')}>
            {weatherOn && (
              <section className="glass brief-card brief-wx">
                <div className="card-title">
                  <span className="bar" />天气
                  {!weather?.city&&<button className="jump brief-city" onClick={()=>go('settings')}>设置城市 →</button>}
                  {weather?.city && (
                    <button className="jump brief-city" onClick={() => go('settings')}>{weather.city}</button>
                  )}
                  {weather?.city&&<button className="jump" disabled={refreshing} onClick={async()=>{
                    spin(true)
                    try{setWeather(await api.weatherNow(true))}finally{spin(false)}
                  }}>{refreshing?'刷新中':'刷新'}</button>}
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
                      {weather.days.slice(0, 3).map((d, i) => (
                        <div className="wx-day" key={d.date}>
                          <span>{weather.stale?d.date.slice(5):['今天','明天','后天'][i]}</span>
                          <strong>{d.text}</strong>
                          <em>{Math.round(d.min)}~{Math.round(d.max)}℃{d.pop ? ` · 降水 ${d.pop}%` : ''}</em>
                        </div>
                      ))}
                    </div>
                    {weather.advice && <p className="wx-advice">{weather.advice}</p>}
                    <small>更新于 {hmOf(new Date(weather.updatedAt))}</small>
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

  const [query,search]=useState('')
  const [important,filter]=useState(false)
  const groups = useMemo(() => {
    const map = new Map<string, NotifItem[]>()
    for (const n of digest?.items ?? []) {
      if(important&&!n.important)continue
      if(![n.app,n.title,n.body].join(' ').toLowerCase().includes(query.trim().toLowerCase()))continue
      const d = dateKey(new Date(n.ts))
      const arr = map.get(d)
      if (arr) arr.push(n)
      else map.set(d, [n])
    }
    return [...map.entries()]
  }, [digest,query,important])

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
      <div className="history-filter">
        <input type="search" value={query} placeholder="按应用、标题或正文筛选" onChange={e=>search(e.target.value)} aria-label="搜索通知"/>
        <button aria-pressed={important} onClick={()=>filter(!important)}>仅看重点</button>
      </div>
      <div className="capture-scroll brief-history-body">
        {!groups.length&&!!digest?.items.length&&<p>没有符合条件的通知</p>}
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
            显示近 7 天内最新 {digest.items.length} 条通知，筛选范围为当前列表。
          </p>
        )}
      </div>
    </dialog>
  )
}
