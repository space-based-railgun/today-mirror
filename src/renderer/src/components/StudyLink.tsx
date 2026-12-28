import {useState} from 'react'
import type {StudyLink} from '../../../../shared/pilot'
import {dateKey,shiftDate} from '../../../../shared/usage'
import type {DeskRequest} from '../../../../shared/brief'

export function StudyDesk({plan}:{plan:(r:DeskRequest)=>void}){
  const [port,setPort]=useState(8765),[sid,select]=useState('')
  const [data,show]=useState<StudyLink>(),[busy,wait]=useState(false),[hint,tell]=useState('')
  async function read(id:string,task?:number){
    wait(true);tell('');select(id)
    try{
      const info=await window.today.studyLink(port,id,task)
      if(task!==undefined){
        tell(info.message||'');window.dispatchEvent(new Event('agenda-change'))
        show(await window.today.studyLink(port,id))
      }else show(info)
    }catch{show(undefined);tell('无法核对档案或学习计划，请检查本机学伴及端口。若刚同步过，请先在学伴核对进度。')}
    finally{wait(false)}
  }
  const next=data?.next
  const date=new Date(),day=shiftDate(dateKey(date),date.getHours()>=18?1:0)
  return <section className="glass link-study">
    <h2>知源学伴 · 本机联动</h2>
    <p>先打开学伴桌面版。连接后选择自己的档案，读取当前学习计划和掌握度低于 70% 的知识点。</p>
    <div className="set-row">本机端口 <input aria-label="学伴端口" type="number" min={8765} max={8794} value={port} disabled={busy}
      onChange={e=>{setPort(Number(e.target.value));select('');show(undefined)}}/>
      <button className="primary" disabled={busy} onClick={()=>void read('')}>{busy?'正在连接…':'读取档案列表'}</button>
      {data?.profiles.map(p=><button key={p.id} disabled={busy} aria-pressed={p.id===sid} onClick={()=>void read(p.id)}>{p.name}</button>)}
    </div>
    {hint&&<p role="status">{hint}</p>}
    {data&&!data.profiles.length&&<p>学伴还没有可用的学习档案。</p>}
    {sid&&data&&<>
      <h3>学习计划</h3>
      {next?<div className="pulse-line">第 {next.day} 天 · {next.title} · {next.minutes} 分钟
        {next.done?<button disabled={busy} onClick={()=>void read(sid,next.linked)}>确认同步完成状态…</button>:
        next.linked?<button disabled={busy} onClick={()=>void read(sid)}>已排入日程 · 刷新</button>:
        <button disabled={busy} onClick={()=>plan({drafts:[{day,minutes:next.minutes,lead:0,hm:'',title:'学伴 · '+next.title,
          studyKey:next.key,subject:next.subject}],fit:true,notice:'保存后只建立本地日程，完成后再回此页确认同步。'})}>找空档学习</button>}</div>
        :<p>没有待完成的学习计划。</p>}
      <h3>建议复习</h3>
      {data.weak.map((w,i)=><div className="pulse-line" key={i}>{w.name==='english_vocab'?'英语词汇':w.name} · {w.score}%
        <button onClick={()=>plan({fit:true,drafts:[{day,minutes:25,lead:0,hm:'',title:'复习 · '+w.name}],notice:'独立复习安排，不会改变学伴成绩。'})}>安排 25 分钟</button></div>)}
      {!data.weak.length&&<p>暂无需要加强的知识点。</p>}
      <p>完成学习后，回到这里点击档案刷新。只有点击同步并二次确认，才会写入学伴计划，可能产生积分。</p>
    </>}
  </section>
}
