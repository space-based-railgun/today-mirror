import { useEffect, useState } from 'react'
import type { UsageReport, HighlightSet, ProfileData, UnifiedEvent } from '../../../../shared/types'
import { CATEGORY_ORDER } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import { MiniSwitchRow } from '../components/SwitchCards'
import type {DeskRequest} from '../../../../shared/brief'
import {DayDesk} from '../components/DayDesk'
import {HomeBrief,greetingText} from '../components/HomeBrief'
import { TasksPlanCard } from '../components/TasksPlanCard'
import { ReminderStack } from '../components/ReminderStack'
import { ExternalHotspotPanel } from '../components/Panels'
import { SearchPanel } from '../components/SearchPanel'
import { PrivacyLight } from '../components/PrivacyLight'
import { EnergyPanel } from '../components/EnergyPanel'
import { prettyApp } from '../stats'


import { Icon, type ViewKey } from '../components/TopBar'
import { dateKey, duration, compareText } from '../../../../shared/usage'
import { guidance } from '../../../../shared/guidance'

type Nav = {go:(v:ViewKey)=>void;read?:(id:string)=>void}

export function ToolsPage({view,go,tasks,read}:Nav & {view:'inbox'|'explore'|'control';tasks:()=>void}) {
  const {snap,reminders,dismissReminder,refresh}=useApp()
  if (!snap) return null
  const paused=snap.privacy.state==='paused'
  return <div className="view-scroll"><div className="desk tools">
    <div className="page-heading"><h1>{{inbox:'提醒中心',explore:'资讯与搜索',control:'采集管理'}[view]}</h1></div>
    {view==='inbox' && <ReminderStack items={reminders} onDismiss={dismissReminder} go={go} tasks={tasks} openMemo={read}/>}
    {view==='explore' && <div className="tools-stack"><SearchPanel/><ExternalHotspotPanel/></div>}
    {view==='control' && <div className="tools-stack">
        <div className="glass hud">
          <div className="card-title"><span className="bar" />总开关</div>
          <div className="switch-row">
            <PrivacyLight state={snap.privacy.state} big />
            <div className="meta">
              <div className="name">{snap.privacy.state === 'on' ? '采集运行中' : snap.privacy.state === 'paused' ? `已暂停 ${snap.privacy.pauseRemainMin ?? 0} 分钟` : '全部停止'}</div>
              <div className="sub">本机处理 · 不上传云端 · 次日 {snap.config.cleanupTime} 清理原始日志</div>
            </div>
            <div
              className={`toggle ${snap.config.master ? 'on' : ''}`}
              role="switch"
              aria-checked={snap.config.master}
              tabIndex={0}
              onClick={() => void api.setMaster(!snap.config.master).then(() => refresh())}
              onKeyDown={(e) => { if (e.key === 'Enter') void api.setMaster(!snap.config.master).then(() => refresh()) }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button disabled={paused} onClick={() => void api.setPause(15).then(() => refresh())}>暂停15′</button>
            <button disabled={paused} onClick={() => void api.setPause(30).then(() => refresh())}>暂停30′</button>
            <button disabled={paused} onClick={() => void api.setPause(60).then(() => refresh())}>暂停60′</button>
            {paused && <button className="primary" onClick={() => void api.setPause(0).then(() => refresh())}>恢复</button>}
          </div>
          <div style={{ marginTop: 10, fontSize: 11, color: 'var(--faint)' }}>
            今日事件 {snap.eventCountToday} 条 · 日报时间 {snap.config.reportTime}
          </div>
        </div>

        <div className="glass hud">
          <div className="card-title"><span className="bar" />分类开关</div>
          {CATEGORY_ORDER.map((k) => (
            <MiniSwitchRow key={k} snap={snap} k={k} onOpen={()=>go('settings')} />
          ))}
        </div>


      <button onClick={()=>go('settings')}>更多设置与排除名单</button>
    </div>}
  </div></div>
}

function Activity({usage,go,selected,select}:Nav & {usage:UsageReport|null;selected?:number;select:(hour?:number)=>void}) {
  const [at,setAt]=useState<number|null>(null)
  const day=usage?.slots[0].current
  const hours=day?.hours ?? Array<number|null>(24).fill(null)
  const max=Math.max(15,...hours.map(v=>v??0))
  const now=new Date().getHours()
  return <section className="glass activity">
    <div className="desk-line"><h2>今日活跃</h2>
      <button className="jump" onClick={()=>go('report')}>查看日报 <Icon name="arrow"/></button>
    </div>
    <div className="daily-metrics">
      <div><strong>{day?duration(day.active):'暂无记录'}</strong>
        <small>{usage?.paired?'较昨天同期 '+compareText(usage,'active'):'已排除系统界面与空闲时段'}</small></div>
      <div><b>{day?duration(day.focus):'—'}</b><small>累计专注</small></div>
      <div><b>{day?day.switches+' 次':'—'}</b><small>应用切换</small></div>
    </div>
    <div className="active-plot" onMouseLeave={()=>setAt(null)}>
      {hours.map((v,i)=><button key={i} onMouseEnter={()=>setAt(i)} onFocus={()=>setAt(i)} onBlur={()=>setAt(null)}
        className={i===now?'now':''} aria-pressed={selected===i} aria-label={'查看 '+i+' 点的活动'} disabled={i>now}
        onClick={()=>select(selected===i?undefined:i)}>
        {at===i && <em style={{left:i<4?0:'auto',right:i>19?0:'auto'}}>{i} 点 · {i>now?'尚未到来':v===null?'无记录':duration(v)}</em>}
        <i className={v?'used':''} style={{height:v?Math.max(6,v/max*100)+'%':3}}/>
        {i%4===0 && <span>{String(i).padStart(2,'0')}</span>}
      </button>)}
    </div>
  </section>
}

function FocusToday({usage,go}:Nav & {usage:UsageReport|null}){
  const g=usage&&guidance(usage)
  return <section className="glass focus-today">
    <div className="desk-line"><h2>专注节奏</h2>
      <button className="jump" onClick={()=>go('energy')}>轻能管家 <Icon name="arrow"/></button>
    </div>
    {g&&g.ratio!==null?<div className="focus-detail">
      <div className="report-ring">
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="44" stroke="#37494d"/>
          <circle cx="50" cy="50" r="44" pathLength="100" stroke="var(--cyan)" strokeDasharray={g.ratio+' 100'} transform="rotate(-90 50 50)"/>
        </svg>
        <div><b>{g.ratio}%</b><span>专注占比</span></div>
      </div>
      <div><strong>{g.title}</strong><small>{g.fact}</small></div>
    </div>:<p>同一应用连续使用满 25 分钟后，会在此显示专注时间和使用节奏。</p>}
    <button className="jump" onClick={()=>go(g&&g.ratio!==null?'report':'control')}>
      {g&&g.ratio!==null?'查看建议与明日安排':'查看采集设置'} <Icon name="arrow"/>
    </button>
  </section>
}

export function Dashboard({go,startTasks,plan,read,brief}:Nav & {brief:()=>void;startTasks:boolean;plan:(r:DeskRequest)=>void;read:(id:string)=>void}) {
  const {snap,reminders}=useApp()
  const [hour,selectHour]=useState<number>()
  const [tab,setTab]=useState<import('../components/TasksPlanCard').Tab>(startTasks?'tasks':'timeline')
  const [day,setDay]=useState(()=>dateKey(new Date()))
  const [usage,setUsage]=useState<UsageReport|null>(null)
  useEffect(()=>{
    let live=true
    const pull=()=>{if(!document.hidden) void api.usageReport(dateKey(new Date()),'day').then(r=>{
      if(!live)return
      if(day!==r.start){selectHour(undefined);setDay(r.start)}
      setUsage(r)
    }).catch(()=>{})}
    pull()
    const id=setInterval(pull,30000)
    document.addEventListener('visibilitychange',pull)
    return ()=>{live=false;clearInterval(id);document.removeEventListener('visibilitychange',pull)}
  },[snap?.privacy.state,day])
  const [events, setEvents] = useState<UnifiedEvent[]>([])
  const [highlights, setHighlights] = useState<HighlightSet | null>(null)
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [expanded,expand]=useState(startTasks)
  useEffect(()=>{if(startTasks){expand(true);setTab('tasks')}},[startTasks])
  const showTimeline=expanded&&tab==='timeline'

  useEffect(() => {
    if(!expanded)return
    let alive = true
    let busy = false
    let revision = 0
    let synced = -1
    let last: HighlightSet | null = null
    const poll = async () => {
      if (document.hidden || busy) return
      busy = true
      const atStart = revision
      try {
        const hl = await api.getHighlights()
        if (!alive || (synced === atStart && last?.eventCount === hl.eventCount &&
            last.firstTs === hl.firstTs && last.lastTs === hl.lastTs)) return
        const tl = showTimeline ? await api.getTimeline(hour) : null
        if (!alive) return
        setHighlights(hl)
        if (atStart !== revision) return
        synced = atStart
        last = hl
        if(tl) setEvents(tl)
      } catch { /* 下一轮重试 */ } finally { busy = false }
    }
    const loadProfile = () => {
      if (!document.hidden) void api.getProfile().then((p) => { if (alive) setProfile(p) }).catch(() => undefined)
    }
    const onVisible = () => {
      if (document.hidden) return
      revision++
      void poll()
      loadProfile()
    }
    document.addEventListener('visibilitychange', onVisible)
    onVisible()
    const t = setInterval(() => void poll(), 6000)
    const p = setInterval(loadProfile, 60000)
    const off = showTimeline ? api.onEvents((batch) => {
      revision++
      if (document.hidden) return
      setEvents((prev) => {
        const key = (e: UnifiedEvent) => `${e.ts}|${e.app}|${e.summary}`
        const seen = new Set(prev.map(key))
        const fresh = batch.filter(e=>(hour===undefined||new Date(e.ts).getHours()===hour) && !seen.has(key(e)))
        return fresh.length ? [...fresh.reverse(), ...prev].slice(0, 300) : prev
      })
    }) : ()=>{}
    return () => {
      alive = false
      document.removeEventListener('visibilitychange', onVisible)
      clearInterval(t)
      clearInterval(p)
      off()
    }
  }, [hour,day,showTimeline,expanded])


  const rank=usage?.total.apps ?? []
  return <div className="view-scroll"><div className="desk">
    <div className="page-heading">
      <h1>{greetingText(snap?.config.identity?.nickname)}</h1><span>{new Date().toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}</span>
      <button className="jump" onClick={brief}>每日简报</button>
      <button className="primary" onClick={()=>go('assistant')}>✦ 私人助理</button>
      <button className="jump" onClick={()=>go('inbox')}><Icon name="inbox"/>{reminders.length?'查看 '+reminders.length+' 条提醒':'暂无提醒'}</button>
    </div>
    <DayDesk plan={plan} read={read} assistant={()=>plan({drafts:[],notice:''})} ask={q=>{
      expand(true);setTab('chat')
      requestAnimationFrame(()=>requestAnimationFrame(()=>window.dispatchEvent(new CustomEvent('today-ask',{detail:{q}}))))
      requestAnimationFrame(()=>document.querySelector('.workbench')?.scrollIntoView({block:'start'}))
    }}/>
    <HomeBrief go={go}/>
    <div className="home-grid">
      <Activity usage={usage} go={go} selected={hour} select={next=>{
        if(next!==hour)setEvents([])
        expand(true);selectHour(next); setTab('timeline')
        if(next!==undefined)requestAnimationFrame(()=>document.querySelector('.workbench')?.scrollIntoView({block:'nearest'}))
      }}/>
      {snap?.config.energy?.enabled?<EnergyPanel compact go={go}/>:<FocusToday usage={usage} go={go}/>}
      <button className="detail-toggle" aria-expanded={expanded} onClick={()=>expand(v=>!v)}>{expanded?'收起明细  ↑':'时间轴、任务、计划与应用明细  ↓'}</button>
      {expanded&&<><div className="workbench"><TasksPlanCard events={events} highlights={highlights} profile={profile}
        tab={tab} setTab={setTab} hour={hour} clearHour={()=>{setEvents([]);selectHour(undefined)}}/></div>
      <aside className="insights">
        <section className="glass">
          <div className="desk-line"><h2>应用用时</h2><small>今日</small></div>
          {!rank.length && <div className="empty-hint">有应用用时后会显示排行</div>}
          {rank.slice(0,5).map((a,i)=><div key={a.app} className="rank-line">
            <span>{prettyApp(a.app)}</span><b>{duration(a.minutes)}</b>
            <i><i style={{width:a.minutes/rank[0].minutes*100+'%',background:['#65dfbd','#86aafa','#c5a5ff','#f6c987','#f39c98'][i]}}/></i>
          </div>)}
        </section>
        <section className="glass">
          <div className="desk-line"><h2>今日记录</h2><small>{highlights?.eventCount??0} 条</small></div>
          <div className="counts">系统异常 {highlights?.errorCount??0} 次　·　敏感内容 {highlights?.sensitiveCount??0} 次</div>
          {highlights?.hotFiles.slice(0,3).map(f=><div key={f.name} className="file-count"><span>{f.name.split(/[\\/]/).pop()}</span><b>× {f.count}</b></div>)}
          {highlights?.topics.filter(t=>t.topic!=='其他').slice(0,2).map(t=><div className="file-count" key={t.topic}><span>{t.topic}</span><b>{t.count} 次</b></div>)}
        </section>
        {!!profile?.insights.length && <section className="glass"><h2>使用习惯</h2>{profile.insights.map((v,i)=><p key={i}>{v}</p>)}</section>}
      </aside></>}
    </div>
  </div></div>
}
