import { useState } from 'react'
import type { TaskItem } from '../../../../shared/types'
import { api } from '../api'

type Status = (id:number,status:TaskItem['status'])=>Promise<void>
type Common={tasks:TaskItem[];pin:number;setPin:(id:number)=>void;setStatus:Status;busy:boolean}

export function byPriority(tasks:TaskItem[],pin:number,top:TaskItem[]){
  const priority=(t:TaskItem)=>t.id===pin?-1:top.some(x=>x.id===t.id)?0:1
  return tasks.filter(t=>t.status==='open').sort((a,b)=>Number(b.id===pin)-Number(a.id===pin) ||
    (a.remindAt||'99:99').localeCompare(b.remindAt||'99:99') || priority(a)-priority(b) || a.createdAt-b.createdAt)
}

export function Progress({tasks}:{tasks:TaskItem[]}){
  const n=tasks.filter(t=>t.status==='done').length
  const pct=tasks.length?Math.round(n/tasks.length*100):0
  return <div className="done-ring" style={{background:'conic-gradient(var(--cyan) '+pct+'%,#35434c 0)'}} aria-label={'完成 '+n+' 项，共 '+tasks.length+' 项'}>
    <span>{tasks.length?n+'/'+tasks.length:'＋'}</span>
  </div>
}

export function TaskList({tasks,pin,setPin,setStatus,busy,open,top,reload}:Common & {
  open:TaskItem[];top:TaskItem[];reload:()=>Promise<void>
}){
  const [filter,select]=useState<'open'|'remind'|'done'>('open')
  const [error,fail]=useState('')
  const done=tasks.filter(t=>t.status==='done').sort((a,b)=>(b.doneAt??0)-(a.doneAt??0))
  const timed=open.filter(t=>t.remindAt)
  const rows={open,remind:timed,done}[filter]
  return <>
    <div className="task-filters">
      {([['open','待办',open.length],['remind','已定时',timed.length],['done','已完成',done.length]] as const).map(([key,name,n])=>
        <button key={key} aria-pressed={filter===key} onClick={()=>select(key)}>{name} {n}</button>)}
    </div>
    {!!error && <p role="alert">{error}</p>}
    {!rows.length && <div className="empty-hint">
      {filter==='done'?'完成的任务会收在这里。':filter==='remind'?'在待办右侧设置时间，到点会收到提醒。':
        done.length?'今天的任务都已完成。':'写下下一件要做的事，也可以从活动片段创建任务。'}
    </div>}
    {rows.map(t=><div key={t.id} className={'focus-row '+(pin===t.id?'pinned':'')}>
      <label>
        <input type="checkbox" disabled={busy} checked={t.status==='done'} onChange={()=>void setStatus(t.id,t.status==='done'?'open':'done')}/>
        <span>{t.title}
          <small>{t.source==='zhiyuan'?'学伴':t.source==='auto'?'活动提炼':t.memoId?'备忘录':'手动'}
            {t.advance?' · 提前 '+t.advance+' 分钟提醒':''}
            {pin===t.id?' · 已置顶':open.length>3 && top.some(x=>x.id===t.id)?' · 推荐优先':''}
            {t.estMinutes?' · 预计 '+t.estMinutes+' 分钟':''}
            {t.evidenceMinutes?' · 有效学习 '+t.evidenceMinutes+' 分钟':''}</small>
          {!!t.detail && t.status!=='done' && <small>{t.detail}</small>}
        </span>
      </label>
      {t.status==='done'?<button disabled={busy} onClick={()=>void setStatus(t.id,'open')}>恢复</button>:<>
        <input type="time" title="当天提醒，离开输入框后保存" aria-label={'提醒时间 '+t.title} disabled={busy} defaultValue={t.remindAt??''}
          key={t.remindAt??'empty'} onBlur={async e=>{
            const value=e.target.value
            if(value===(t.remindAt??''))return
            if(value && new Date(t.day+'T'+value).getTime()-(t.advance??0)*60000<=Date.now()){
              e.currentTarget.value=t.remindAt??''
              fail('提醒时间已过，请选更晚的时间或在私人助理中调整提前量。')
              return
            }
            fail('')
            try{await api.tasksSetRemind(t.id,value||null);await reload()}catch{fail('提醒时间未能保存，请重试。')}
          }} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/>
        <button disabled={busy} aria-pressed={pin===t.id} onClick={()=>setPin(pin===t.id?0:t.id)}>{pin===t.id?'取消置顶':'置顶'}</button>
        {t.source!=='manual' && <button disabled={busy} onClick={()=>void setStatus(t.id,'dismissed')}>忽略</button>}
      </>}
    </div>)}
  </>
}
