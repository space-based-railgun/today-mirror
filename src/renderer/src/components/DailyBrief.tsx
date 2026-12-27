import {useEffect,useRef,useState} from 'react'
import {dailyBoard} from '../../../../shared/brief'
import {dateKey,duration,shiftDate,usageAppName} from '../../../../shared/usage'
import {api} from '../api'

async function collect(day:string){
  const yesterday=shiftDate(day,-1)
  const [usage,tasks]=await Promise.all([
    api.usageReport(yesterday,'day').catch(()=>null),
    api.agenda().catch(()=>null)
  ])
  const board=dailyBoard(tasks??[],new Date())
  const done=tasks?.filter(t=>t.status==='done'&&t.doneAt&&dateKey(new Date(t.doneAt))===yesterday).length
  const carry=board.late.filter(t=>t.day<day)
  const ordered=board.next?[board.next,...board.today.filter(t=>t.id!==board.next!.id)]:board.today
  return {day,yesterday,usage,board,done,carry,ordered}
}

type Content=Awaited<ReturnType<typeof collect>>
type Props={manual:number;report:(day:string)=>void;plan:()=>void}

export function DailyBrief({manual,report,plan}:Props){
  const [data,setData]=useState<Content>()
  const dialog=useRef<HTMLDialogElement>(null)
  const previous=useRef(0)
  useEffect(()=>{
    let disposed=false,loading=false
    const open=async(force=false)=>{
      if(loading||(!force&&data?.day===dateKey(new Date())))return
      loading=true
      try{
        const day=force?dateKey(new Date()):await window.today.briefDay()
        if(disposed||!day)return
        const next=await collect(day)
        if(disposed||dateKey(new Date())!==day)return
        if(!force&&(!await window.today.briefDay()||document.querySelector('dialog[open]:not(.daily-brief)')))return
        if(!disposed)setData(next)
      }finally{loading=false}
    }
    const check=()=>{void open().catch(()=>{})}
    if(manual!==previous.current)void open(true)
    else check()
    previous.current=manual
    window.addEventListener('focus',check)
    return ()=>{disposed=true;window.removeEventListener('focus',check)}
  },[manual,data?.day])
  useEffect(()=>{
    if(!data||!dialog.current)return
    if(!dialog.current.open)dialog.current.showModal()
    void window.today.briefDay(data.day).catch(()=>{})
  },[data])
  if(!data)return null
  const {day,yesterday,usage,board,done,carry,ordered}=data
  const top=usage?.total.apps[0]
  const close=()=>setData(undefined)
  const label=(d:string)=>new Date(d+'T12:00:00').toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})
  return <dialog ref={dialog} className="daily-brief" onCancel={close} aria-labelledby="brief-heading">
    <header><img src={new URL('../../../../build/mirror.svg',import.meta.url).href} alt="" width="48"/>
      <div><small>{label(day)}</small><h1 id="brief-heading">每日简报</h1></div>
      <button className="brief-close" aria-label="关闭简报" onClick={close}>×</button>
    </header>
    <section>
      <h2>昨日总结 <small>{label(yesterday)}</small></h2>
      <div className="brief-stats">
        <span>{usage?.legacy?'已知用时':'活跃时间'}<b>{usage?.recorded?duration(Math.round(usage.total.active)):'—'}</b></span>
        <span>专注时间<b>{usage?.recorded&&!usage.legacy?duration(Math.round(usage.total.focus)):'—'}</b></span>
        <span>完成任务<b>{done===undefined?'—':done+' 项'}</b></span>
      </div>
      <p>{!usage?'昨天的用时读取失败，可稍后重试。':!usage.recorded?'昨天没有可用的活动记录。':top?
        '使用最多的是 '+usageAppName(top.app)+'，共 '+duration(Math.round(top.minutes))+'。': '昨天没有记录到活跃应用。'}</p>
    </section>
    <section>
      <h2>今日任务 <small>{done===undefined?'':ordered.length+' 项待办 · 已完成 '+board.done.length+' 项'}</small></h2>
      {ordered.slice(0,3).map(t=><div key={t.id} className="brief-item">
        <time>{t.remindAt||'待定'}</time><b title={t.title}>{t.title}</b>
        <small>{board.conflicts.has(t.id)?'时间冲突':board.next===t?(board.active?'进行中':'下一项'):board.late.includes(t)?'已过时':''}</small>
      </div>)}
      {!ordered.length&&<p>{done===undefined?'任务读取失败，请稍后重试。':board.done.length?'今天安排的任务都完成了。':'今天还没有安排，可以先定一件最重要的事。'}</p>}
      {ordered.length>3&&<p>还有 {ordered.length-3} 项，打开今日安排查看全部。</p>}
      {carry.length>0&&<p className="brief-carry" title={carry[0].title}>此前还有 {carry.length} 项未完成 · {carry[0].title}</p>}
    </section>
    <footer><button onClick={()=>{close();report(yesterday)}}>查看昨日日报</button>
      <button className="primary" onClick={()=>{close();plan()}}>{ordered.length?'查看今日安排':'安排今天'} →</button></footer>
  </dialog>
}
