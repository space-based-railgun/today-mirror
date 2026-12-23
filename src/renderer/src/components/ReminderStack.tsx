import { useState, useEffect } from 'react'
import type { ReminderItem, TaskItem } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import type { ViewKey } from './TopBar'
import {at,hmOf} from '../../../../shared/agenda'
import {dateKey} from '../../../../shared/usage'

const trigger=(t:TaskItem)=>t.snoozeAt??(at(t.day,t.remindAt??'')-(t.advance??0)*60000)

type Kind=ReminderItem['kind']
const labels:Record<Kind,string>={rest:'休息',focus:'专注',error:'异常',privacy:'隐私',status:'状态',digest:'简报',task:'任务',backup:'备份'}
const important=(item:ReminderItem)=>['privacy','error','backup','task'].includes(item.kind)
const clock=(ts:number)=>new Date(ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
type Props={items:ReminderItem[];onDismiss:(id:string)=>void;go:(view:ViewKey)=>void;tasks:()=>void}

function Entry({item,onDismiss,go,tasks}:{item:ReminderItem}&Omit<Props,'items'>){
  const {snap,refresh,refreshReminders}=useApp()
  async function later(){
    if(!item.taskId)return
    setBusy(true)
    try{
      if(!await api.snooze(item.taskId))setNotice('任务已变更，请查看日程。')
      await refreshReminders()
    }catch{setNotice('未能设置稍后提醒，请重试。')}
    finally{setBusy(false)}
  }
  const [confirm,ask]=useState(false)
  const [busy,setBusy]=useState(false)
  const [notice,setNotice]=useState('')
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
  return <div className="notice-entry">
    <div className="desk-line"><time>{clock(item.ts)}</time><button className="jump" onClick={()=>onDismiss(item.id)}>知道了</button></div>
    <div className="notice-body">{item.body}</div>
    {!!item.solutions?.length && <details><summary>处理建议</summary>
      {item.solutions.map((s,i)=><p key={i}>{s}</p>)}
    </details>}
    <div className="notice-tools">
      {item.kind==='task' && <button onClick={item.taskId?()=>go('assistant'):tasks}>{item.taskId?'查看日程':'打开任务'}</button>}
      {item.taskId && <button disabled={busy} onClick={()=>void later()}>15 分钟后再提醒</button>}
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

export function ReminderStack({items,onDismiss,go,tasks}:Props){
  const {refreshReminders}=useApp()
  const [pending,setPending]=useState<TaskItem[]>([])
  useEffect(()=>{
    let alive=true
    const pull=async()=>{
      if(document.hidden)return
      const list=await api.agenda()
      const now=new Date()
      if(alive)setPending(list.filter(t=>t.status==='open' && t.remindAt && t.notifiedDay!==t.day &&
        trigger(t)>=now.getTime() && dateKey(new Date(trigger(t)))===dateKey(now))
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
    const key=JSON.stringify([r.kind,r.title,['task','backup','error'].includes(r.kind)?r.body:''])
    if(!groups.has(key))groups.set(key,[])
    groups.get(key)!.push(r)
  }
  const sorted=[...groups].sort((a,b)=>Number(important(b[1][0]))-Number(important(a[1][0])) || b[1][0].ts-a[1][0].ts)
  const n=items.filter(important).length
  return <>
    {pending.length>0 && <section className="glass notice upcoming">
      <div className="desk-line"><h2>今天接下来的提醒</h2><button className="jump" onClick={()=>go('assistant')}>管理 {pending.length} 项定时任务 →</button></div>
      {pending.slice(0,3).map(t=><p key={t.id}><strong>{hmOf(new Date(trigger(t)))}　</strong>{t.title}{t.snoozeAt?' · 再次提醒':t.advance?' · '+t.remindAt+' 开始':''}</p>)}
    </section>}
    <div className="notice-tabs">
      {([['all','全部',items.length],['important','优先处理',n],['other','日常提示',items.length-n]] as const).map(([id,label,count])=>
        <button key={id} aria-pressed={mode===id} onClick={()=>setMode(id)}>{label} {count}</button>)}
      <small>{sorted.length} 组</small>
    </div>
    {!sorted.length && <section className="glass quiet"><h2>这里暂时没有提醒</h2><p>任务到点、休息建议和隐私提示会出现在这里。</p>
      <button onClick={tasks}>给任务设置提醒</button></section>}
    {sorted.map(([key,group])=>{
      const first=group[0]
      const open=unfold.includes(key)
      return <section key={key} className={'glass notice '+first.kind}>
        <div className="desk-line"><span>{labels[first.kind]}</span><h2>{first.title}</h2>
          {group.length>1 && <button className="jump" aria-expanded={open} onClick={()=>toggle(list=>open?list.filter(k=>k!==key):[...list,key])}>
            {open?'收起':'另有 '+(group.length-1)+' 条　⌄'}</button>}
        </div>
        {(open?group:[first]).map(item=><Entry key={item.id} item={item} onDismiss={onDismiss} tasks={tasks} go={go}/>)}
      </section>
    })}
  </>
}
