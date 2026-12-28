import {useState,useEffect,useMemo} from 'react'
import {api} from '../api'
import {dateKey,shiftDate,duration,usageAppName} from '../../../../shared/usage'
import {dailyBoard,type DeskRequest} from '../../../../shared/brief'
import {bucket,proposals,related,type Pulse} from '../../../../shared/pilot'
import type {TaskItem,Memo,UsageReport} from '../../../../shared/types'

const cache=new Map<string,{expires:number;value:Promise<Pulse>}>()
function usePulse(day:string,span:1|7){
  const [value,set]=useState<{key:string;r:Pulse}>()
  const key=day+'/'+span
  useEffect(()=>{
    let live=true,seq=0
    function load(){
      if(document.hidden)return
      const id=++seq
      let item=cache.get(key)
      if(!item||item.expires<Date.now()){
        if(cache.size>6)cache.clear()
        item={expires:Date.now()+120000,value:window.today.pulse(day,span)}
        cache.set(key,item)
      }
      void item.value.then(r=>{if(live&&id===seq)set({key,r})}).catch(()=>cache.delete(key))
    }
    const invalidate=()=>{cache.clear();load()}
    const timer=setInterval(load,120000)
    document.addEventListener('visibilitychange',load)
    window.addEventListener('agenda-change',invalidate)
    // Always refresh when reopening a page. Another view may have changed the diary.
    invalidate()
    return ()=>{live=false;clearInterval(timer);document.removeEventListener('visibilitychange',load);window.removeEventListener('agenda-change',invalidate)}
  },[key])
  return value?.key===key?value.r:undefined
}
type Plan=(r:DeskRequest)=>void
export function Compass({tasks,now,pending,plan,read,assistant,focus,recap}:{
  tasks:TaskItem[];now:Date;pending:Memo[];plan:Plan;read:(id:string)=>void;assistant:()=>void;focus?:TaskItem;recap:()=>void
}){
  const today=dateKey(now),evening=now.getHours()>=18
  const stats=usePulse(today,1)
  const [notes,receive]=useState<Memo[]>([])
  const [later,snooze]=useState(()=>Number(sessionStorage.getItem('pilot-later')||0))
  useEffect(()=>{
    let live=true
    const load=()=>{if(!document.hidden)void api.memosList().then(m=>{if(live)receive(m)}).catch(()=>{})}
    const off=api.onMemoIncoming(load)
    load();return ()=>{live=false;off()}
  },[])
  const board=dailyBoard(tasks,now)
  const missed=board.late.filter(t=>t.day<today)
  const focusNote=notes.find(m=>m.id===focus?.memoId)
  const match=useMemo(()=>focusNote??(focus?related({id:'seed',title:focus.title,body:'',pinned:false,archived:false,updatedAt:0},notes)[0]?.note:undefined),[focus,focusNote,notes])
  const slots=useMemo(()=>proposals(tasks,today,stats?.peak??null,now),[tasks,today,stats,now])
  const tomorrow=shiftDate(today,1)
  const future=useMemo(()=>proposals(tasks,tomorrow,stats?.peak??null,now),[tasks,tomorrow,stats,now])
  const list=slots.length?slots:future
  const repeat=missed.find(t=>t.day<=shiftDate(today,-2))
  const last=notes.filter(m=>!m.archived&&m.id!==match?.id).sort((a,b)=>b.updatedAt-a.updatedAt)[0]
  const study=tasks.find(t=>t.source==='zhiyuan'&&t.status==='open'&&t.day===today)
  const preview=()=>plan({drafts:list,notice:'优先安排有截止时间和逾期的事项，避开已有安排与午晚餐，间隔至少 5 分钟。确认后保存。'})
  const recurring=pending.find(m=>(m.capture?.repeats??0)>=3)
  const hint=board.conflicts.size?'有 '+board.conflicts.size+' 项安排重叠':repeat?'一直没做完 · '+repeat.title:
    missed.length?'还有 '+missed.length+' 项跨天待办':recurring?'多次提到 · '+recurring.title:pending.length?pending.length+' 条线索等你确认':study?'学伴复习 · '+study.title:'没有逾期和时间冲突'
  return <div className="compass">
    <div><small>{evening?'收尾与明日':'可用空档'}{stats?.peak!=null?'  ·  常在 '+stats.peak+' 时专注':''}</small>
      <strong>{list.length?(slots.length?'今天 ':'明天 ')+list[0].hm+'  '+list[0].title:evening?'回顾今天，准备明天':'先留出一段不被打断的时间'}</strong>
      {list.length?<button onClick={preview}>预览 {list.length} 项安排 →</button>:<button onClick={evening?recap:assistant}>{evening?'写晚间复盘':'打开日程'} →</button>}</div>
    <div><small>{match?'准备资料':'接着上次'}{stats?.last?'  ·  上次使用 '+usageAppName(stats.last):''}</small>
      <strong>{match?.title||last?.title||last?.body.slice(0,48)||'从今天的安排开始'}</strong>
      {match||last?<button onClick={()=>read((match||last)!.id)}>{match?'查看相关笔记':'继续上次的笔记'} →</button>:<button onClick={recap}>记录进展 →</button>}</div>
    <div><small>别忘了{stats?.streak&&stats.streak>=50?'  ·  长时间专注后记得休息':''}</small>
      <strong>{later>+now?'已暂时收起，30 分钟后再显示':hint}</strong>
      {later<=+now&&<><button onClick={()=>board.conflicts.size||missed.length||!pending.length?assistant():read((recurring??pending[0]).id)}>{board.conflicts.size?'调整冲突':missed.length?'查看待跟进':pending.length?'核对线索':'查看任务'} →</button>
      {(!!missed.length||!!pending.length)&&<button onClick={()=>{sessionStorage.setItem("pilot-later",String(+now+1800000));snooze(+now+1800000)}}>稍后</button>}</>}
    </div>
  </div>
}
export function PulsePanel({r,plan}:{r:UsageReport;plan:Plan}){
  const [span,choose]=useState<7|30>(7)
  const stats=usePulse(r.until,r.mode==='day'?1:7)
  if(!stats)return null
  const rows=stats.trend.slice(-span)
  const known=rows.filter(d=>d.focus!=null)
  const max=Math.max(1,...known.map(d=>d.focus!))
  const groups=new Map<string,number>()
  for(const {app,minutes} of r.total.apps)groups.set(bucket(app),(groups.get(bucket(app))??0)+minutes)
  const labels=[...groups].sort((a,b)=>b[1]-a[1])
  const colors=['#56c9af','#7d9ff2','#eab965','#af91e0','#86a1ac']
  const tomorrow=shiftDate(dateKey(new Date()),1)
  const peak=stats.peak
  return <section className="glass pulse">
    <div className="desk-line"><h2>专注趋势</h2><small>截至 {r.until} · 有记录 {known.length}/{span} 天</small>
      {[7,30].map(n=><button className={n===span?'primary':''} key={n} onClick={()=>choose(n as 7|30)}>{n} 天</button>)}</div>
    <div className="pulse-grid">
      <div><div className="focus-trend">{rows.map(d=><div key={d.date} title={d.date+' · '+(d.focus===null?'无明细':duration(d.focus))}>
        <i className={d.focus===null?'gap':''} style={{height:d.focus===null?'5px':Math.max(2,d.focus*100/max)+'%'}}/></div>)}</div>
        <div className="desk-line"><small>{rows[0].date.slice(5)}</small><small>{known.length?'日均专注 '+duration(Math.round(known.reduce((s,d)=>s+d.focus!,0)/known.length)):'暂无可核实的专注明细'}</small><small>{r.until.slice(5)}</small></div>
      </div>
      <div><b>时间去向</b> <small>按应用估算 · {r.mode==='week'?'本周':'当日'}</small>
        <div className="flow-line">{labels.map(([k,v],i)=><i key={k} style={{flex:v,background:colors[i]}}/>)}</div>
        <div className="flow-list">{labels.length?labels.map(([k,v],i)=><span key={k}><i style={{background:colors[i]}}/>{k} {duration(Math.round(v))}</span>):'没有可分类的应用明细'}</div>
      </div>
    </div>
    <div className="pulse-line">计划兑现　{r.tasks.total?r.tasks.done+' / '+r.tasks.total+' 项 · '+Math.round(r.tasks.done*100/r.tasks.total)+'%':'暂无计划'}　·　{peak==null?'同一时段至少有 3 天专注记录后再推荐': '近 30 天有 '+stats.samples+' 天在 '+peak+' 时开始持续专注'}
      {peak!=null&&<button onClick={()=>plan({drafts:[{day:tomorrow,hm:String(peak).padStart(2,'0')+':00',title:'专注处理重要事项',minutes:30,lead:5}],notice:'按近 30 天持续专注的起始时段建议。请核对明天的安排。'})}>预留明天 30 分钟</button>}</div>
    {!!stats.study&&<div className="pulse-line">知源学伴 · 近 7 天　{stats.subjects.join('、')}　{stats.study} 项复习 · 已确认 {stats.accepted} 项{stats.minutes>0?" · 有效片段 "+stats.minutes+" 分钟":""}
      <button onClick={()=>plan({drafts:[{day:tomorrow,title:'回顾学伴错题和薄弱点',minutes:25,hm:'',lead:0}],fit:true,notice:'仅建立本机复习计划，不写入学习积分。'})}>安排复习</button></div>}
  </section>
}
