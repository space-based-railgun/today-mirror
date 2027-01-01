import {Compass} from './Pilot'
import {useEffect,useRef,useState} from 'react'
import type {Memo,TaskItem,UsageReport} from '../../../../shared/types'
import {candidateDraft,dailyBoard,summarize,type DeskRequest} from '../../../../shared/brief'
import {asDraft,at,hmOf,parseWhen} from '../../../../shared/agenda'
import {dateKey,shiftDate,weekStart} from '../../../../shared/usage'
import {api} from '../api'
import {useApp} from '../state'
import {QuickEntry} from './HomeBrief'
import {origin} from './MemoCapture'
import '../styles/daydesk.css'

type Props={plan:(r:DeskRequest)=>void;read:(id:string)=>void;assistant:()=>void;ask:(q:string)=>void}
const names={today:'今天',tomorrow:'明天',late:'待跟进',pending:'待确认'}
type Tab=keyof typeof names
const empty={today:'今天的待办已经清空',tomorrow:'明天还没有安排',late:'没有逾期事项',pending:'没有待确认的任务'}
export function DayDesk({plan,read,assistant,ask}:Props){
  const {snap,refreshReminders}=useApp()
  const [now,tick]=useState(()=>new Date())
  const [tasks,load]=useState<TaskItem[]>([])
  const [pending,receive]=useState<Memo[]>([])
  const [tab,view]=useState<Tab>('today')
  const [ids,pick]=useState<string[]>([])
  const [busy,wait]=useState(false)
  const [hint,tell]=useState('')
  const [undo,restore]=useState<TaskItem>()
  const [recap,open]=useState(false)
  const [ready,loaded]=useState(false)
  const today=dateKey(now)
  const tomorrow=shiftDate(today,1)
  useEffect(()=>{
    let alive=true,index=0,seq=0
    const pull=()=>{
      if(document.hidden)return
      const k=++index
      void api.agenda().then(rows=>{if(alive&&k===index){load(rows);tick(new Date());loaded(true)}}).catch(()=>{if(alive)tell('日程读取失败，将自动重试')})
    }
    const notes=()=>{
      if(document.hidden)return
      const k=++seq
      void api.workspace('pending',undefined).then(list=>{if(alive&&seq===k){
        receive(list);pick(old=>old.filter(id=>list.some(m=>m.id===id)))
      }}).catch(()=>{if(alive)tell('待确认列表读取失败')})
    }
    const sync=()=>{pull();notes()}
    sync()
    let timer:ReturnType<typeof setTimeout>
    const off=api.onMemoIncoming(()=>{clearTimeout(timer);timer=setTimeout(notes,230)})
    const id=setInterval(pull,30000)
    document.addEventListener('visibilitychange',sync)
    window.addEventListener('agenda-change',pull)
    return ()=>{alive=false;clearInterval(id);clearTimeout(timer);off();document.removeEventListener('visibilitychange',sync);window.removeEventListener('agenda-change',pull)}
  },[today])
  const board=dailyBoard(tasks,now)
  const rows=tab==='pending'?[]:board[tab]
  const {next,active,done,late,conflicts}=board
  const later=board.tomorrow[0]
  const focus=next??board.today.find(t=>!late.includes(t))??late[0]??later
  const dt=next?Math.ceil((at(next.day,next.remindAt!)-now.getTime())/60000):0
  const when=active?'正在进行':next?dt<60?dt+' 分钟后开始':'下一项安排':focus===later&&later?'明日优先':focus&&late.includes(focus)?'需要重新安排':focus?'今天可以先做':'下一步'
  const title=focus?.title??(pending.length?'有 '+pending.length+' 条任务线索待确认':done.length?'今天的安排都完成了':'给今天安排一件事')
  async function mark(t:TaskItem,status:'done'|'open'){
    if(busy)return
    wait(true);tell('')
    try{
      if(!await api.tasksSetStatus(t.id,status))throw Error()
      restore(status==='done'?t:undefined)
      window.dispatchEvent(new Event('agenda-change'));void refreshReminders()
    }catch{tell('未能更新这项任务。请稍后重试。')}
    finally{wait(false)}
  }
  function edit(t:TaskItem){
    if(t.source==='zhiyuan'){assistant();return}
    plan({drafts:[asDraft(t)],notice:'核对后保存，原安排才会更新。'})
  }
  function batch(){
    const drafts=pending.filter(m=>ids.includes(m.id)).map(m=>candidateDraft(m,now))
    if(drafts.length)plan({drafts,notice:'已按每条线索的收录时间解析。每条生成一项，请核对原文、日期和时长。'})
  }
  function select(t:Tab){view(t);tell('')}
  const counts={...board,pending}
  const total=done.length+board.today.length
  const pct=total?Math.round(done.length/total*100):0
  return <section className="daydesk glass">
    <div className="daylead">
      <div className="daystamp"><span/> {ready?when:'正在读取安排'} {focus?.remindAt&&<b>{focus.remindAt}</b>}</div>
      <h2>{ready?title:'今日安排'}</h2>
      <div className="day-progress">今日完成 {done.length} 项　·　待办 {board.today.length} 项
        {total>0&&<span className="day-meter" aria-label={'今日进度 '+pct+'%'}><i style={{width:pct+'%'}}/></span>}
        {!!late.length&&<button className="jump" onClick={()=>select('late')}>待跟进 {late.length} 项 →</button>}</div>
      <QuickEntry ask={ask} plan={text=>plan({drafts:[parseWhen(text,new Date())],notice:'已识别时间，确认后才加入日程。'})}>
        <button className="jump start-review" onClick={()=>open(true)}>写复盘 ↗</button>
        <button className="jump" onClick={assistant}>打开日程 ↗</button>
      </QuickEntry>
    </div>
    <div className="daylist">
      <div className="daytabs">{(Object.keys(names) as Tab[]).map(k=><button key={k} aria-pressed={tab===k} onClick={()=>select(k)}>{names[k]} <b>{counts[k].length}</b></button>)}</div>
      <div className="dayrows" key={tab}>
        {!counts[tab].length&&<div className="dayempty">{ready?empty[tab]:'正在加载…'}<small>{tab==='pending'?snap?.config.memoAutoTasks?'后台发现的线索和 Agent 待办会显示在这里。':'可在备忘录中开启自动收录。':tab==='tomorrow'?'可以在快速安排中输入「明天」和具体时间。':tab==='today'?'用左侧输入框添加安排，也可以直接查看明天。':'已过时间且未完成的安排会保留在这里。'}</small></div>}
        {tab==='pending'&&pending.map(m=><div className="dayrow" key={m.id}>
          <input aria-label={'选中 '+m.title} type="checkbox" checked={ids.includes(m.id)} disabled={!ids.includes(m.id)&&ids.length>=12} onChange={()=>pick(ids.includes(m.id)?ids.filter(i=>i!==m.id):[...ids,m.id])}/>
          <button className="row-title" onClick={()=>read(m.id)} title={m.body}>{m.title}<small>{origin(m).replace('待确认任务 · ','')}　{m.body.slice(0,50)}</small></button>
          <button className="jump" onClick={()=>plan({drafts:[candidateDraft(m,now)],notice:'核对原文和日期后再保存。'})}>安排</button>
        </div>)}
        {rows.map(t=><div className={'dayrow'+(late.includes(t)?' delayed':'')} key={t.id}>
          {t.source==='zhiyuan'?<small>学伴</small>:<button className="daycheck" aria-label={'完成 '+t.title} disabled={busy} title="标记完成" onClick={()=>void mark(t,'done')}>✓</button>}
          <time>{tab==='late'?t.day.slice(5)+' ':''}{t.remindAt||'待定'}</time>
          <button className="row-title" onClick={()=>edit(t)} title={t.title}>{t.title}</button>
          {conflicts.has(t.id)?<em>冲突</em>:<small>{t.estMinutes??30} 分</small>}
          {t.source!=='zhiyuan'&&<button className="jump" onClick={()=>edit(t)}>调整</button>}
        </div>)}
      </div>
      {tab==='pending'&&!!pending.length?<div className="desk-line dayfoot">
        <button className="jump" onClick={()=>pick(ids.length?[]:pending.slice(0,12).map(m=>m.id))}>{ids.length?'清空选择':pending.length>12?'选前 12 条':'全选'}</button>
        <button className="primary batch-plan" disabled={!ids.length} onClick={batch}>预览排期 {ids.length||''}</button>
      </div>:tab==='late'&&late.some(t=>t.source!=='zhiyuan')?<div className="desk-line dayfoot">
        <small>保留时长，重新选择时间</small><button className="primary replan" onClick={()=>{
          const day=hmOf(now)>='17:30'?tomorrow:today
          const drafts=late.filter(t=>t.source!=='zhiyuan').slice(0,12).map(t=>({...asDraft(t),day,hm:'',lead:0,quote:'原安排 '+t.day+' '+(t.remindAt||'未定时')}))
          plan({drafts,notice:'已选最早的 '+drafts.length+' 项，可移除、改期或重新设置提前提醒。',fit:true})
        }}>重新找空档</button></div>:null}
      {undo&&<div className="dayundo" role="status"><span>已完成 · {undo.title}</span><button className="jump" disabled={busy} onClick={()=>void mark(undo,'open')}>撤销</button></div>}
      {hint&&<small role="status">{hint}</small>}
    </div>
    {ready&&<Compass tasks={tasks} now={now} pending={pending} plan={plan} read={read} assistant={assistant} focus={focus} recap={()=>open(true)}/>}
    {recap&&<Review close={()=>open(false)} read={read}/>}
  </section>
}

function Review({close,read}:{close:()=>void;read:(id:string)=>void}){
  const ref=useRef<HTMLDialogElement>(null)
  const [range,choose]=useState<1|7>(1)
  const [content,update]=useState<Record<number,{title:string;body:string}>>({})
  const [error,hint]=useState('')
  const [busy,wait]=useState(false)
  const [dirty,changed]=useState(false)
  const [edited,track]=useState<number[]>([])
  function modifying(){changed(true);track(prev=>prev.includes(range)?prev:[...prev,range])}
  const [discard,ask]=useState(false)
  const [confirmSave,verify]=useState(false)
  const [suggestion,show]=useState('')
  const [writing,generate]=useState(false)
  const draft=content[range]
  const {snap}=useApp()
  async function digest(){
    generate(true);hint('')
    try{show(await api.workspace('digest',draft.body))}
    catch(e){hint(String(e).split('Error: ').pop()!.slice(0,95))}
    finally{generate(false)}
  }
  const cancel=()=>{if(!busy){if(dirty)ask(true);else close()}}
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close()},[])
  useEffect(()=>{
    let alive=true
    const now=new Date(),today=dateKey(now)
    const dates=[today,shiftDate(today,-6)].filter((d,i)=>!i||weekStart(d)!==weekStart(today))
    void Promise.all([api.agenda(),Promise.all(dates.map(d=>api.usageReport(d,'week').catch(()=>null)))]).then(([tasks,reports])=>{
      if(!alive)return
      const valid=reports.filter((r):r is UsageReport=>!!r)
      update({1:summarize(tasks,valid,now,1),7:summarize(tasks,valid,now,7)})
      if(valid.length<dates.length)hint('部分用时记录不可用，已保留日程内容。')
    }).catch(()=>{if(alive)hint('读取失败，请关闭后重试。')})
    return ()=>{alive=false}
  },[])
  async function save(){
    if(!confirmSave&&edited.some(n=>n!==range)){verify(true);return}
    wait(true)
    const id=crypto.randomUUID()
    try{
      await api.memosSave({...draft,id,pinned:false,archived:false,updatedAt:Date.now()},true)
      close();read(id)
    }catch{hint('保存失败，请重试。');wait(false)}
  }
  return <dialog ref={ref} aria-labelledby="review-heading" className="capture review-note" onCancel={e=>{e.preventDefault();cancel()}}>
    <header><h2 id="review-heading">工作复盘</h2><button disabled={busy} onClick={cancel}>关闭</button></header>
    <div className="capture-scroll">
      <div className="daytabs">{([1,7] as const).map(n=><button key={n} disabled={busy||writing} aria-pressed={range===n} onClick={()=>{verify(false);show('');choose(n)}}>{n===1?'今天':'近七天'}</button>)}
        {snap?.config.ai?.enabled&&<button className="digest-start" disabled={busy||writing||!draft?.body.trim()} onClick={()=>void digest()}>{writing?'本机提炼中…':'✦ AI 提炼汇报'}</button>}</div>
      {suggestion&&<div className="digest-tip"><small>本机 AI 建议 · 采用前请核对</small><p>{suggestion}</p>
        <button className="primary use-digest" onClick={()=>{
          update({...content,[range]:{...draft,body:suggestion+'\n\n'+draft.body}});modifying();show('')
        }}>加入正文</button> <button onClick={()=>show('')}>忽略</button></div>}
      {draft?<><input aria-label="复盘标题" maxLength={160} disabled={busy} value={draft.title} onChange={e=>{modifying();update({...content,[range]:{...draft,title:e.target.value}})}}/>
        <textarea aria-label="复盘正文" maxLength={100000} disabled={busy||writing} value={draft.body} onChange={e=>{show('');modifying();update({...content,[range]:{...draft,body:e.target.value}})}}/></>:!error&&<p>正在汇总本机记录…</p>}
      {error&&<p role="alert">{error}</p>}
    </div>
    <footer>{discard?<><span>放弃未保存的复盘？</span><button onClick={()=>ask(false)}>继续编辑</button><button className="danger" onClick={close}>放弃</button></>:
      <><small>{confirmSave?'另一页也有修改，继续会丢弃另一页草稿。':'按完成时间和实际用时汇总，仅保存当前页。'}</small><button disabled={busy||writing||!draft?.body.trim()||!draft.title.trim()} className="primary save-review" onClick={()=>void save()}>{confirmSave?'仅保存当前页':'存为备忘录'}</button></>}</footer>
  </dialog>
}
