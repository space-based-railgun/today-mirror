import {StudyDesk} from '../components/StudyLink'
import {useCallback,useEffect,useRef,useState} from 'react'
import type { AgendaDraft,AssistantReply,TaskItem } from '../../../../shared/types'
import {arrangeDay,asDraft,at,hmOf,overlaps,sameTitle,validate} from '../../../../shared/agenda'
import {fillGaps,frequencyNames,repeating,type DeskRequest,type Frequency} from '../../../../shared/brief'
import {dateKey,shiftDate} from '../../../../shared/usage'
import { api } from '../api'
import {useApp} from '../state'
import { Icon } from '../components/TopBar'
import {MemoryDesk} from '../components/MemoryDesk'
import {FlowDesk,type FlowSeed} from '../components/FlowDesk'
import type {ActionStep} from '../../../../shared/workspace'
import '../styles/assistant.css'

type Props={visible:boolean;request?:{id:string;title:string}|DeskRequest;report:(d:string)=>void;read:(id:string)=>void}
type Mode='study'|'plan'|'recall'|'launch'
const modes={plan:'安排事项',recall:'记忆库',launch:'电脑操作',study:'知源学伴'}
const clock=(s:string)=>s.slice(5).replace('-','月')+'日'
const weekdays='日一二三四五六'
const dayName=(s:string,today:string)=>s===today?'今天':s===shiftDate(today,1)?'明天':clock(s)
const closed=(t:TaskItem)=>t.status==='done'
const overdue=(t:TaskItem,now:Date)=>!closed(t)&&(t.day<dateKey(now)||!!t.remindAt&&at(t.day,t.remindAt)+(t.estMinutes??30)*60000<now.getTime())

function alternative(d:AgendaDraft,others:AgendaDraft[],now:Date){
  if(!d.day||!Number.isFinite(at(d.day,'')))return ''
  const initial=Math.max(at(d.day,d.hm||'09:00'),now.getTime()+60000*(d.lead+1))
  for(let ts=Math.ceil(initial/900000)*900000;ts+d.minutes*60000<=at(d.day,'22:00');ts+=900000){
    const hm=hmOf(new Date(ts))
    if(!others.some(o=>overlaps({...d,hm},o)))return hm
  }
  return ''
}

export function AssistantPage({visible,request,read,report}:Props){
  const {snap,refreshReminders}=useApp()
  const [tasks,setTasks]=useState<TaskItem[]>([])
  const [now,tick]=useState(()=>new Date())
  const [day,setDay]=useState('')
  const [mode,setMode]=useState<Mode>('plan')
  const [query,write]=useState('')
  const [items,review]=useState<AgendaDraft[]>([])
  const [reply,answer]=useState<AssistantReply>()
  const [busy,working]=useState('')
  const [undo,remember]=useState<number[]>([])
  useEffect(()=>{if(undo.length){const timer=setTimeout(()=>remember([]),120000);return ()=>clearTimeout(timer)}},[undo])
  const [notice,tell]=useState('')
  const [past,showPast]=useState(false)
  const [offline,markOffline]=useState(false)
  const [memorySeed,seedMemory]=useState<{q:string}>()
  const [flowSeed,seedFlow]=useState<FlowSeed>()
  const [memo,link]=useState<{id:string;title:string}>()
  const [frequency,repeat]=useState<Frequency>('weekly')
  const [copies,count]=useState(4)
  const [replace,propose]=useState<Props['request']>()
  const [confirm,ask]=useState<number>()
  const [done,showDone]=useState(false)
  const seen=useRef<Props['request']>(undefined)
  const input=useRef<HTMLTextAreaElement>(null)
  const area=useRef<HTMLDivElement>(null)
  const model=snap?.config.ai
  const enabled=!!model?.enabled&&!!model.model?.trim()&&!/cloud|https?:|@/i.test(model.model)
  const reload=useCallback(async()=>{
    const list=await api.agenda()
    setTasks(list);tick(new Date())
  },[])
  useEffect(()=>{
    if(!visible)return
    const update=()=>{if(!document.hidden)void reload().catch(()=>tell('日程读取失败，请重新打开助理。'))}
    update()
    const t=setInterval(update,30000)
    document.addEventListener('visibilitychange',update)
    let live=true
    if(enabled)void api.aiStatus().then(s=>{if(live)markOffline(!s.ok)}).catch(()=>markOffline(true))
    return ()=>{live=false;clearInterval(t);document.removeEventListener('visibilitychange',update)}
  },[visible,reload,enabled])
  useEffect(()=>{
    if(!visible||!request||request===seen.current||busy)return
    seen.current=request
    if('drafts' in request&&!request.drafts.length){setMode('plan');area.current?.scrollTo(0,0);return}
    if(items.length||memo||query.trim()){propose(request);setMode('plan');area.current?.scrollTo(0,0)}
    else accept(request)
  },[visible,request,busy])

  function accept(r:NonNullable<Props['request']>){
    propose(undefined);reset('plan')
    area.current?.scrollTo(0,0)
    if('drafts' in r){
      const take=(drafts:AgendaDraft[])=>{
        review(drafts);tell(r.notice)
        const raw=drafts[0]?.quote??''
        repeat(/工作日/.test(raw)?'workday':/每天|每日/.test(raw)?'daily':'weekly')
        if(drafts.length)selectDay(drafts[0].day)
      }
      if(r.fit){
        working('正在查找空档…')
        void api.agenda().then(rows=>take(fillGaps(r.drafts,rows,new Date())))
          .catch(()=>{take(r.drafts);tell('暂时无法读取空档，请手动核对。')}).finally(()=>working(''))
      }else take(r.drafts)
    }else{
      link(r);tell('已关联这条备忘录。核对提取结果后再加入日程。')
    }
  }


  const today=dateKey(now)
  const chosen=day||today
  const open=tasks.filter(t=>!closed(t))
  const scheduled=open.filter(t=>t.remindAt)
  const todayList=open.filter(t=>t.day===today)
  const late=open.filter(t=>overdue(t,now))
  const next=scheduled.find(t=>at(t.day,t.remindAt!)+(t.estMinutes??30)*60000>now.getTime())
  const active=next&&at(next.day,next.remindAt!)<=now.getTime()
  const nextTime=next&&dayName(next.day,today)+' '+next.remindAt
  const visibleTasks=done?tasks.filter(closed).sort((a,b)=>(b.doneAt??0)-(a.doneAt??0)):past?late:open.filter(t=>t.day===chosen)
  const chips=Array.from({length:7},(_,i)=>shiftDate(today,i))
  const context=items.map((d,i)=>{
    const others=[...open.filter(t=>!items.some(r=>r.id===t.id)).map(asDraft),...items.filter((_,j)=>i!==j)]
    const collision=others.find(t=>overlaps(d,t))
    const conflict=others.some(t=>t.day===d.day&&t.hm===d.hm&&sameTitle(t.title)===sameTitle(d.title))
    const issue=validate(d,now)||(conflict?'同一时刻有同名安排':'')
    const alt=(collision||!d.hm||issue)?alternative(d,others,now):''
    return {collision,issue,alt}
  })
  const conflicts=context.some(r=>r.collision)
  const planDay=hmOf(now)>='18:00'?shiftDate(today,1):today
  const flexible=open.filter(t=>!t.remindAt&&t.day<=planDay&&t.source!=='zhiyuan')
  function arrange(d:string){
    reset('plan')
    selectDay(d)
    const {drafts,remaining}=arrangeDay(tasks,d,now)
    review(drafts)
    tell((drafts.length?'建议排入 '+drafts.length+' 项。':'没有合适的空档。')+
      '按 09:00 至 18:00 规划，避开午休和已有安排，预留 5 分钟缓冲。'+(remaining?'还有 '+remaining+' 项未安排。':''))
  }
  function reset(m:Mode){
    count(4);repeat('weekly');setMode(m);answer(undefined);review([]);tell('');write('');link(undefined);ask(undefined)
  }
  function selectDay(d:string){
    setDay(d===today?'':d);showPast(false);showDone(false);ask(undefined)
  }
  function update(i:number,p:Partial<AgendaDraft>){
    review(items.map((d,k)=>k===i?{...d,...p}:d))
  }
  async function start(){
    working('正在启动本机模型…')
    try{if(!await api.memoStart())throw Error()
      markOffline(false);tell('本机模型已启动。')
    }catch{tell('未能启动 Ollama，仍可使用本地时间解析和笔记检索。')}
    finally{working('')}
  }
  async function run(){
    if(busy)return
    const q=query.trim()
    if(!q&&!memo)return
    if(mode==='plan'&&!memo&&/^(请|帮我|请帮我)?(安排|规划|排一下|安排一下)(今天|明天)(的)?(日程|工作|任务)?[。！!]*$/.test(q)){
      arrange(q.includes('明天')?shiftDate(today,1):today);return
    }
    if(mode==='plan'&&!memo&&/(今天|明天).*(什么安排|有什么事|有什么会|有啥安排|有哪些任务|有哪些安排|忙不忙)/.test(q)){
      const d=q.includes('明天')?shiftDate(today,1):today
      const matches=open.filter(t=>t.day===d)
      selectDay(d)
      answer({ai:false,drafts:[],sources:[],text:dayName(d,today)+'有 '+matches.length+' 项安排。\n'+matches.map(t=>(t.remindAt||'待定')+'　'+t.title).join('\n')})
      return
    }
    if(!memo&&/^(?:请|帮我|请帮我)?(?:打开|启动|导出|新建)/.test(q)){
      const words:Record<string,ActionStep['kind']>={'记事本':'notepad','计算器':'calculator','文档':'documents','下载':'downloads','桌面':'desktop','今日简报':'brief','会议纪要':'meeting'}
      const kinds=Array.from(new Set((q.match(/记事本|计算器|文档|下载|桌面|今日简报|会议纪要/g)??[]).map(k=>words[k])))
      if(!kinds.length){tell('请在「电脑操作」中选择可用步骤或指定文档。');return}
      reset('launch');seedFlow({steps:kinds.map(kind=>({kind}))});return
    }
    if(!memo&&/^(记住|查一下|查找|搜索|回忆|上次|总结一下)/.test(q)){reset('recall');seedMemory({q});return}
    const how='plan'
    working('正在核对时间与事项…')
    tell('');answer(undefined);review([])
    try{
      const result=await api.consult(how,q,memo?.id)
      answer(result);review(result.drafts)
      const text=result.drafts[0]?.quote??q
      repeat(/工作日/.test(text)?'workday':/每天|每日/.test(text)?'daily':'weekly')
      await reload()
    }catch{tell('处理失败，没有写入日程。请稍后重试。')}
    finally{working('')}
  }
  function edit(t:TaskItem){
    reset('plan');review([asDraft(t)])
    area.current?.scrollTo({top:0,behavior:'smooth'})
  }
  async function commit(){
    if(busy||!items.length||context.some(c=>c.issue))return
    working('正在保存…')
    try{
      remember(await api.schedule(items))
      window.dispatchEvent(new Event('agenda-change'))
      const dates=[...new Set(items.map(d=>d.day))]
      reset('plan');selectDay(dates.sort()[0])
      tell('已保存 '+items.length+' 项安排 · '+dates.map(d=>dayName(d,today)).join('、'))
      await reload();void refreshReminders()
    }catch{tell('保存失败，请核对时间、原笔记或同名安排。')}
    finally{working('')}
  }
  async function change(t:TaskItem,status:'done'|'open'|'dismissed'){
    working('更新中…')
    try{
      if(!await api.tasksSetStatus(t.id,status))throw Error()
      window.dispatchEvent(new Event('agenda-change'))
      ask(undefined);await reload();void refreshReminders()
      tell(t.externalId?.startsWith('v2:')&&status==='done'?'已在本机完成，可到知源学伴页确认同步。':t.source==='zhiyuan'&&status==='done'&&snap?.config.bridge?.enabled?'已完成 · 如有回调，15 秒后同步。可立即在近 7 天完成中恢复。':status==='done'?'已完成，可在「近 7 天完成」中恢复。':status==='open'?'已恢复任务。':'已取消该安排。')
    }catch{tell('更新失败，请重试。')}
    finally{working('')}
  }
  return <div className="view-scroll" ref={area} style={visible?undefined:{display:'none'}}><div className="desk aide">
    <header className="page-heading"><h1>私人助理</h1><span>{now.toLocaleDateString('zh-CN',{month:'long',day:'numeric',weekday:'long'})}</span>
      {enabled&&offline?<button disabled={!!busy} onClick={()=>void start()}>启动本机 AI</button>:<small>{enabled?model?.model+' · 本机处理':'本机规则模式'}</small>}
    </header>
    <div className="aide-modes aide-nav">{(Object.keys(modes) as Mode[]).map(m=><button key={m} disabled={!!busy} aria-pressed={mode===m}
          onClick={()=>{setMode(m)}}>{modes[m]}</button>)}</div>
    {mode==='study'&&<StudyDesk plan={r=>{if(items.length||memo||query.trim()){propose(r);setMode('plan')}else accept(r)}}/>}
    <MemoryDesk active={visible&&mode==='recall'} seed={memorySeed} read={read} report={report}
      showDay={d=>{setMode('plan');selectDay(d)}} send={text=>{setMode('launch');seedFlow({steps:[{kind:'answer'}],answer:text})}}/>
    <FlowDesk active={visible&&mode==='launch'} seed={flowSeed}/>
    <div className="aide-grid" hidden={mode!=='plan'}>
    <div className="aide-left">
      {replace&&<section className="glass"><h2>你还有未保存的安排</h2><div className="aide-row"><button onClick={()=>propose(undefined)}>保留当前草稿</button>
        <button className="primary" onClick={()=>accept(replace)}>换成刚选的事项</button></div></section>}
      <section className="glass aide-main" hidden={!!items.length}>
        <div className="aide-kicker"><Icon name="assistant"/>{active?'正在进行':next?'下一项安排':'今日简报'}</div>
        <h2>{next?next.title:todayList.length?'今天还有 '+todayList.length+' 项待办':late.length?'还有 '+late.length+' 项需要跟进':'今天没有待办安排'}</h2>
        <div className="aide-sub">{next&&<button className="jump" onClick={()=>selectDay(next.day)}>{nextTime}　·　{next.estMinutes??30} 分钟 →</button>}
          今天 {todayList.length} 项待办　·　{late.length} 项待跟进</div>
        {!!flexible.length && !items.length&&!query&&!memo&&mode==='plan'&&<div className="aide-offer">
          <span>{flexible.length} 项待办还没定时间</span>
          <button disabled={!!busy} onClick={()=>arrange(planDay)}>帮我排{dayName(planDay,today)} →</button>
        </div>}
          {memo?<div className="aide-row"><span>来源 · {memo.title||'未命名笔记'}</span><button disabled={!!busy} onClick={()=>reset('plan')}>移除</button></div>:
          <textarea ref={input} aria-label="交给助理" disabled={!!busy} maxLength={4000} value={query} onChange={e=>{write(e.target.value);answer(undefined);review([]);tell('')}}
            placeholder={mode==='plan'?'明天下午三点开设计评审会，提前半小时提醒我。\n多件事可以分行写。':'上次评审决定了什么？哪些事项还需要跟进？'}
            onKeyDown={e=>{if(e.ctrlKey&&e.key==='Enter'&&!e.nativeEvent.isComposing)void run()}}/>}
          <div className="aide-row"><small>{mode==='plan'?'确认后加入本机日程':'搜索未归档笔记 · 相关片段供本机模型参考'}</small>
            <button className="primary aide-run" disabled={!!busy||(!query.trim()&&!memo)} onClick={()=>void run()}>{mode==='plan'?'预览安排':'查找并总结'} <Icon name="arrow"/></button></div>
        {undo.length>0&&<button disabled={!!busy} onClick={async()=>{
          working('撤销中…')
          try{
            const ok=await window.today.undoPlan(undo)
            remember([]);tell(ok?'已撤销本次安排。':'安排已变化或已过期，没有覆盖新的更改。')
            window.dispatchEvent(new Event('agenda-change'));await reload();void refreshReminders()
          }catch{tell('撤销失败，请检查日程。')}finally{working('')}
        }}>撤销上次保存 · 2 分钟内</button>}
        {(busy||notice)&&<div className="aide-status" role="status">{busy||notice}</div>}
      </section>
      {reply&&!items.length&&<section className="glass aide-result">
        <h2>{reply.ai?'本机 AI 答复':'检索结果'}</h2>
        <p>{reply.text}</p>
        {reply.sources.map((s,i)=><details key={s.id} open={!reply.ai}>
          <summary>[{i+1}] {s.title}</summary><p>{s.excerpt}</p><button onClick={()=>read(s.id)}>查看原笔记</button></details>)}
      </section>}
      {!!items.length&&<section className="glass aide-review">
        <div className="desk-line"><h2>待确认安排</h2><button className="jump" disabled={!!busy} onClick={()=>reset('plan')}>放弃草稿</button></div>
        <small>{busy||notice||reply?.text||'可修改日期、时间和时长。清空时间可取消提醒。'}</small>
        {conflicts&&<div className="aide-warn">有时间重叠，请检查下方标出的安排。</div>}
        {items.length===1&&items[0].id===undefined&&<div className="repeat-row">
          <select aria-label="重复频率" value={frequency} disabled={!!busy} onChange={e=>repeat(e.target.value as Frequency)}>
            {Object.entries(frequencyNames).map(([value,label])=><option key={value} value={value}>{label}</option>)}
          </select>
          <label>共 <input type="number" min="2" max="12" value={copies||''} aria-label="重复总次数" disabled={!!busy} onChange={e=>count(Number(e.target.value))}/> 次</label>
          <button className="repeat-add" disabled={!!busy||!repeating(items[0],frequency,copies).length} onClick={()=>{
            const list=repeating(items[0],frequency,copies)
            review(list);selectDay(list[0].day)
            tell('已展开 '+list.length+' 次独立安排，可逐项调整。周一至周五不判断节假日。')
          }}>展开重复安排</button>
        </div>}
        {items.some(d=>!d.hm)&&<div className="aide-row">
          <small>09:00–18:00 · 避开午休和已有安排</small>
          <button disabled={!!busy} className="fill-slots" onClick={()=>{
            const next=fillGaps(items,tasks,new Date());review(next)
            tell('已为 '+next.filter((d,i)=>d.hm&&!items[i].hm).length+' 项建议时间。已有时间保持不变。')
          }}>给未定时项找空档</button>
          {items.some(d=>!d.hm&&d.day<=today)&&<button className="fit-next" disabled={!!busy} onClick={()=>{
            const tomorrow=shiftDate(today,1)
            const rows=items.map(d=>!d.hm&&d.day<=today?{...d,day:tomorrow}:d)
            const next=fillGaps(rows,tasks,new Date())
            review(next);selectDay(tomorrow)
            tell('已将今天及之前的未定时项移至明天预览。请确认后再保存。')
          }}>未定时项改到明天</button>}
        </div>}
        {items.map((d,i)=>{
          const {issue,collision,alt}=context[i]
          const study=!!d.studyKey||tasks.some(t=>t.id===d.id&&t.source==='zhiyuan')
          return <div className="aide-draft" key={i}>
            {d.quote&&<small>{items.length>1?(i+1)+' / '+items.length+'　':'原文　'}{d.quote}</small>}
            <div className="aide-row"><input aria-label="事项名称" disabled={!!busy||study} maxLength={120} value={d.title} onChange={e=>update(i,{title:e.target.value})}/>
              {items.length>1&&<button disabled={!!busy} onClick={()=>review(items.filter((_,k)=>k!==i))}>移除</button>}</div>
            <fieldset disabled={!!busy}>
              <label>日期<input disabled={study&&!d.studyKey} type="date" min={today} value={d.day} onChange={e=>update(i,{day:e.target.value})}/></label>
              <label>开始时间<input type="time" value={d.hm} onChange={e=>update(i,{hm:e.target.value,lead:e.target.value?d.lead:0,warning:''})}/></label>
              <label>时长（分）<input disabled={study} type="number" min="1" max="1440" value={d.minutes||''} onChange={e=>update(i,{minutes:Number(e.target.value)})}/></label>
              <label>提前（分）<input type="number" min="0" max="1440" disabled={!d.hm} value={d.lead} onChange={e=>update(i,{lead:Number(e.target.value)})}/></label>
            </fieldset>
            {(issue||d.warning)&&<div className="aide-warn">{issue||d.warning}</div>}
            {collision&&<div className="aide-warn">与「{collision.title}」的 {collision.hm} 安排重叠</div>}
            <div className="aide-row"><small>{d.hm&&!issue?new Date(at(d.day,d.hm)-d.lead*60000).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})+' 提醒':'未设置有效提醒'}</small>
              {alt&&<button disabled={!!busy} onClick={()=>update(i,{hm:alt,warning:''})}>改到空档 {alt}</button>}</div>
          </div>
        })}
        <button className="primary aide-commit" disabled={!!busy||!!replace||context.some(c=>c.issue!=='' )} onClick={()=>void commit()}>
          {conflicts?'保留冲突并确认':'确认保存'} {items.length} 项</button>
      </section>}
    </div>
    <section className="glass aide-calendar">
      <div className="desk-line"><h2>我的日程</h2><input type="date" aria-label="查看日期" value={chosen} onChange={e=>selectDay(e.target.value||today)}/></div>
      <div className="aide-week">{chips.map((d,i)=><button key={d} aria-pressed={!past&&!done&&chosen===d} onClick={()=>selectDay(d)}>
        <small>{i?'周'+weekdays[new Date(d+'T12:00').getDay()]:'今天'}</small><b>{Number(d.slice(-2))}</b><i className={open.some(t=>t.day===d)?'filled':''}/></button>)}</div>
      <div className="aide-modes"><button aria-pressed={!past&&!done} onClick={()=>selectDay(chosen)}>{dayName(chosen,today)}</button>
        <button aria-pressed={past} onClick={()=>{showPast(true);showDone(false)}}>待跟进 {late.length}</button>
        <button aria-pressed={done} onClick={()=>{showDone(true);showPast(false)}}>近 7 天完成</button></div>
      {!visibleTasks.length&&<div className="memo-empty">{done?'近 7 天暂无完成记录':past?'暂时没有逾期事项':'当天没有待办安排'}</div>}
      {visibleTasks.map(t=><article key={t.id} className={'aide-task '+(overdue(t,now)?'late':'')}>
        <div className="aide-time">{(past||done)&&clock(t.day)+'　'}{t.remindAt||'待定'}{t.estMinutes?'　·　'+t.estMinutes+' 分钟':''}
          {!!t.advance&&'　·　提前 '+t.advance+' 分钟'}{t.snoozeAt&&t.snoozeAt>now.getTime()?'　·　'+hmOf(new Date(t.snoozeAt))+' 再提醒':''}</div>
        <strong>{t.title}</strong>
        <div className="aide-buttons">
          {t.evidenceSentAt?<small>学伴已确认 {t.evidenceMinutes?t.evidenceMinutes+" 分钟":""}</small>:<button className="primary" disabled={!!busy} onClick={()=>void change(t,done?'open':'done')}>{done?'恢复':'✓ 完成'}</button>}
          {!done&&t.source==='zhiyuan'&&t.day>=today&&<button disabled={!!busy} onClick={()=>edit(t)}>学伴提醒</button>}
          {!done&&t.source!=='zhiyuan'&&<button disabled={!!busy} onClick={()=>edit(t)}>调整</button>}
          {t.memoId&&<button onClick={()=>read(t.memoId!)}>原笔记</button>}
          {!done&&t.source!=='zhiyuan'&&(confirm===t.id?<><button className="danger" disabled={!!busy} onClick={()=>void change(t,'dismissed')}>确认取消</button>
            <button onClick={()=>ask(undefined)}>保留</button></>:<button className="jump" disabled={!!busy} onClick={()=>ask(t.id)}>取消安排</button>)}
        </div>
      </article>)}
    </section>
    </div>
  </div></div>
}
