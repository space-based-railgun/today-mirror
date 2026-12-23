import { useState, useEffect } from 'react'
import type { ReminderItem, ReminderLevel, TaskItem } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import type { ViewKey } from './TopBar'
import {at,hmOf} from '../../../../shared/agenda'
import {dateKey,shiftDate} from '../../../../shared/usage'

const trigger=(t:TaskItem)=>t.snoozeAt??(at(t.day,t.remindAt??'')-(t.advance??0)*60000)

type Kind=ReminderItem['kind']
const labels:Record<Kind,string>={rest:'休息',focus:'专注',error:'异常',privacy:'隐私',status:'状态',digest:'简报',task:'任务',backup:'备份',memo:'备忘'}
const important=(item:ReminderItem)=>['privacy','error','backup','task','memo'].includes(item.kind)
const levelOf=(item:ReminderItem):ReminderLevel=>item.level ?? (important(item)?'important':'normal')
const clock=(ts:number)=>new Date(ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
const high=(item:ReminderItem)=>{const l=levelOf(item);return l==='urgent'||l==='important'}
type Props={items:ReminderItem[];onDismiss:(id:string)=>void;go:(view:ViewKey)=>void;tasks:()=>void;openMemo?:(id:string)=>void}

function Entry({item,onDismiss,go,tasks,openMemo}:{item:ReminderItem}&Omit<Props,'items'>){
  const {snap,refresh,refreshReminders}=useApp()
  const [confirm,ask]=useState(false)
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
  const [snoozeMenu,setSnoozeMenu]=useState(false)
  async function later(minutes:number){
    if(!item.taskId && !item.memoId)return
    setBusy(true)
    try{
      if(item.taskId){
        if(!await api.snooze(item.taskId,minutes))setNotice('任务已变更，请查看日程。')
      }else if(item.memoId){
        const list=await api.memosList()
        const memo=list.find(m=>m.id===item.memoId)
        if(memo?.reminder){
          await api.memosSave({...memo,reminder:{...memo.reminder,snoozeUntil:Date.now()+minutes*60000}},true)
          await api.dismissReminder(item.id)
        }else setNotice('该备忘录已取消提醒。')
      }
      setSnoozeMenu(false)
      await refreshReminders()
    }catch{setNotice('未能设置稍后提醒，请重试。')}
    finally{setBusy(false)}
  }
  const act=async(action:string)=>{
    if(busy)return
    setBusy(true)
    try{
      if(!await api.reminderAction(action))throw Error()
      ask(false)
      await refresh()
      setNotice(action==='pause-15'?'已暂停采集 15 分钟':'已清空当前剪贴板')
    }catch{setNotice('操作失败，请稍后重试')}
    finally{setBusy(false)}
  }
  const level=levelOf(item)
  return <div className={'notice-entry level-'+level}>
    <div className="desk-line"><time>{clock(item.ts)}</time><button className="jump" onClick={()=>onDismiss(item.id)}>知道了</button></div>
    <div className="notice-body">{item.body}</div>
    {!!item.solutions?.length && <details><summary>处理建议</summary>
      {item.solutions.map((s,i)=><p key={i}>{s}</p>)}
    </details>}
    <div className="notice-tools">
      {item.kind==='task' && <button onClick={item.taskId?()=>go('assistant'):tasks}>{item.taskId?'查看日程':'打开任务'}</button>}
      {item.kind==='memo' && item.memoId && openMemo && <button className="primary" onClick={()=>openMemo(item.memoId!)}>打开备忘录</button>}
      {(item.taskId||item.memoId) && <>
        <button disabled={busy} aria-expanded={snoozeMenu} onClick={()=>setSnoozeMenu(v=>!v)}>稍后提醒…</button>
        {snoozeMenu && <span className="snooze-options">
          {[15,60,180].map(m=><button key={m} disabled={busy} onClick={()=>void later(m)}>{m>=60?m/60+' 小时':m+' 分钟'}</button>)}
          <button disabled={busy} onClick={()=>{
            const d=new Date();d.setDate(d.getDate()+1);d.setHours(9,0,0,0)
            return later(Math.max(1,Math.round((d.getTime()-Date.now())/60000)))
          }}>明天 09:00</button>
        </span>}
      </>}
      {item.kind==='rest' && snap?.privacy.state==='on' && <button disabled={busy} onClick={()=>void act('pause-15')}>暂停采集 15 分钟</button>}
      {item.kind==='digest' && (item.title==='晨间简报'?<button onClick={()=>go('assistant')}>查看日程</button>:
        /日报|周报/.test(item.title)?<button onClick={()=>go('report')}>查看报告</button>:<button onClick={()=>go('explore')}>查看资讯</button>)}
      {item.kind==='focus' && <button onClick={()=>go('report')}>查看用时</button>}
      {item.kind==='error' && <button onClick={()=>go('energy')}>检查进程负载</button>}
      {item.kind==='privacy' && <>
        <button onClick={()=>go('control')}>查看采集开关</button>
        {!confirm && !notice && <button onClick={()=>ask(true)}>清空剪贴板…</button>}
        {confirm && <><span>将清空当前剪贴板，内容可能已变化。确定清空？</span>
          <button disabled={busy} onClick={()=>ask(false)}>取消</button>
          <button disabled={busy} className="danger" onClick={()=>void act('clear-clipboard')}>确认清空</button></>}
      </>}
      {notice && <small role="status">{notice}</small>}
    </div>
  </div>
}

export function ReminderStack({items,onDismiss,go,tasks,openMemo}:Props){
  const {refreshReminders}=useApp()
  const [pending,setPending]=useState<TaskItem[]>([])
  useEffect(()=>{
    let alive=true
    const pull=async()=>{
      if(document.hidden)return
      const list=await api.agenda()
      const now=new Date()
      const horizon=shiftDate(dateKey(now),7)
      if(alive)setPending(list.filter(t=>t.status==='open' && t.remindAt && t.notifiedDay!==t.day &&
        trigger(t)>=now.getTime() && dateKey(new Date(trigger(t)))<=horizon)
        .sort((a,b)=>trigger(a)-trigger(b)))
    }
    const refresh=()=>{void pull().catch(()=>{});void refreshReminders().catch(()=>{})}
    refresh()
    const timer=setInterval(()=>void pull().catch(()=>{}),30000)
    document.addEventListener('visibilitychange',refresh)
    return ()=>{alive=false;clearInterval(timer);document.removeEventListener('visibilitychange',refresh)}
  },[refreshReminders])
  const [mode,setMode]=useState<'all'|'important'|'other'>('all')
  const [unfold,toggle]=useState<string[]>([])
  const groups=new Map<string,ReminderItem[]>()
  for(const r of items){
    if(mode!=='all' && (mode==='important')!==important(r))continue
    // 任务、备份可能涉及不同对象。只有相同正文才折叠，所有条目仍可独立处理。
    const key=JSON.stringify([r.kind,r.title,['task','backup','error'].includes(r.kind)?r.body:r.memoId??''])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(r)
  }
  const sorted=[...groups].sort((a,b)=>Number(important(b[1][0]))-Number(important(a[1][0])) || b[1][0].ts-a[1][0].ts)
  const n=items.filter(important).length
  const spotlight=items.filter(high).sort((a,b)=>Number(levelOf(b)==='urgent')-Number(levelOf(a)==='urgent')||b.ts-a.ts)[0]
  return <>
    {spotlight && <section className={'glass notice spotlight level-'+levelOf(spotlight)} role="alert">
      <div className="spotlight-mark" aria-hidden="true">⏰</div>
      <div className="spotlight-main">
        <div className="desk-line"><span className="spotlight-tag">{levelOf(spotlight)==='urgent'?'需要立即处理':'重要提醒'}</span>
          <time>{clock(spotlight.ts)}</time><button className="jump" onClick={()=>onDismiss(spotlight.id)}>知道了</button></div>
        <h2>{spotlight.title}</h2>
        <div className="notice-body">{spotlight.body}</div>
        <div className="notice-tools">
          {spotlight.memoId && openMemo ? <button className="primary" onClick={()=>openMemo(spotlight.memoId!)}>打开备忘录</button> :
            spotlight.kind==='task' ? <button className="primary" onClick={()=>go('assistant')}>查看日程</button> :
            spotlight.kind==='privacy' ? <button className="danger" onClick={()=>go('control')}>查看采集开关</button> :
            <button onClick={()=>go('inbox')}>查看全部提醒</button>}
        </div>
      </div>
    </section>}
    {pending.length>0 && <section className="glass notice upcoming">
      <div className="desk-line"><h2>接下来的提醒</h2><button className="jump" onClick={()=>go('assistant')}>管理 {pending.length} 项定时任务 →</button></div>
      {pending.slice(0,3).map(t=>{
        const due=new Date(trigger(t))
        const label=dateKey(due)===dateKey(new Date())?'今天 '+hmOf(due):`${due.getMonth()+1} 月 ${due.getDate()} 日 ${hmOf(due)}`
        return <p key={t.id}><strong>{label}　</strong>{t.title}{t.snoozeAt?' · 再次提醒':t.advance?' · '+t.remindAt+' 开始':''}</p>
      })}
      {pending.length>3 && <p><small>另有 {pending.length-3} 项，点右侧进入日程查看。</small></p>}
    </section>}
    <div className="notice-tabs">
      {([['all','全部',items.length],['important','优先处理',n],['other','日常提示',items.length-n]] as const).map(([id,label,count])=>
        <button key={id} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label} {count}</button>)}
      <small>{sorted.length} 组</small>
    </div>
    {!sorted.length && <section className="glass quiet"><h2>这里暂时没有提醒</h2><p>任务到点、周期备忘、休息建议和隐私提示会出现在这里。</p>
      <button onClick={tasks}>给任务设置提醒</button></section>}
    {sorted.map(([key,group])=>{
      const first=group[0]
      const open=unfold.includes(key)
      return <section key={key} className={'glass notice '+first.kind+' level-'+levelOf(first)}>
        <div className="desk-line"><span>{labels[first.kind]}{high(first)&&' · 优先'}</span><h2>{first.title}</h2>
          {group.length>1 && <button className="jump" aria-expanded={open} onClick={()=>toggle(list=>open?list.filter(k=>k!==key):[...list,key])}>
            {open?'收起':'另有 '+(group.length-1)+' 条　⌄'}</button>}
        </div>
        {(open?group:[first]).map(item=><Entry key={item.id} item={item} onDismiss={onDismiss} tasks={tasks} go={go} openMemo={openMemo}/>)}
      </section>
    })}
  </>
}
