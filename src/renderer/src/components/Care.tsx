import {useState,useEffect} from 'react'
import {useApp} from '../state'
import {api} from '../api'
import {assess,durations,labelOf,readable,topics,type Sample,type Topic,type Review} from '../../../../shared/care'
import {type HubView,type ToolId} from '../../../../shared/hub'
import type {PowerSample} from '../../../../shared/types'
import '../styles/care.css'

export function Awake(){
  const [until,set]=useState(0)
  const [failed,fail]=useState(false)
  const [waiting,wait]=useState(false)
  const [editing,edit]=useState(false)
  const [minutes,duration]=useState(30)
  useEffect(()=>{
    let live=true
    const off=window.today.care.onChange(t=>{set(t);edit(false)})
    void window.today.care.until().then(t=>{if(live)set(t)}).catch(()=>fail(true))
    return ()=>{off();live=false}
  },[])
  async function change(n:number){
    wait(true);fail(false)
    try{set(await window.today.care.keep(n));edit(false)}catch{fail(true)}finally{wait(false)}
  }
  return <div className="care-awake">
    <button disabled={waiting} onClick={()=>edit(!editing)} aria-expanded={editing} className={until?'care-on':''}>
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
        <circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2"/>
      </svg>
      {until?'亮屏至 '+new Date(until).toTimeString().slice(0,5):'临时亮屏'}　{editing?'⌃':'⌄'}
    </button>
    {editing&&<div className="care-pop" onKeyDown={e=>{if(e.key==='Escape')edit(false)}}>
      <b>临时保持屏幕常亮</b>
      <p>适合演示或看资料。到时、锁屏、休眠或退出今日镜时结束，不改电源计划。</p>
      <div>{durations.map(n=><button key={n} aria-pressed={minutes===n} onClick={()=>duration(n)}>{n} 分钟</button>)}</div>
      <div>{!!until&&<button disabled={waiting} onClick={()=>void change(0)}>立即结束</button>}
        <button className="primary" disabled={waiting} onClick={()=>void change(minutes)}>{until?'重新计时':'开始亮屏'}</button></div>
      {failed&&<small role="alert">操作失败，请重试。</small>}
    </div>}
  </div>
}

function DownloadReview(){
  const [list,set]=useState<Review>()
  const [busy,wait]=useState(false)
  const [hint,tell]=useState('')
  const {snap}=useApp()
  const enabled=snap?.config.fileShowNames
  useEffect(()=>{
    let live=true
    const clear=()=>{
      if(live)set(undefined)
      void window.today.care.clear().catch(()=>{})
    }
    const hide=()=>{if(document.hidden)clear()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{live=false;document.removeEventListener('visibilitychange',hide);clear()}
  },[enabled])
  async function scan(){
    tell('');wait(true);set(undefined)
    try{const v=await window.today.care.review();if(!document.hidden)set(v)}
    catch{tell('检查已停止，或本地下载目录不可用。')}finally{wait(false)}
  }
  async function locate(id:string){
    tell('')
    if(!await window.today.care.locate(id).catch(()=>false))tell('文件可能已移动或更改，请重新检查。')
  }
  return <section className="care-files">
    <div className="desk-line"><b>下载目录中的大文件</b>
    <button disabled={busy||!enabled} onClick={()=>void scan()}>{busy?'检查中…':list?'重新检查':'检查下载目录'}</button></div>
    <small>{!enabled?'文件名已隐藏，不读取目录。':'仅查看第一层文件名、大小和修改时间，列出至少 10 MB 的前 10 项。只定位，不删除。'}</small>
    {list&&enabled&&<>
      <p>已检查 {list.count} 个文件{list.partial?'，部分条目未检查':''} · {list.items.length?'显示 '+list.items.length+' 个大文件':'未发现符合条件的文件'}</p>
      {list.items.map(f=><button className="care-file" key={f.id} title={f.name} onClick={()=>void locate(f.id)}>
        <span>{f.name}</span><small>{new Date(f.modified).toLocaleDateString('zh-CN')}</small><b>{readable(f.size)}</b>定位 ↗
      </button>)}
    </>}
    {hint&&<small role="status">{hint}</small>}
  </section>
}

function LoadLeaders({sort}:{sort:'cpu'|'power'}){
  const {snap}=useApp()
  const allowed=snap?.privacy.state==='on'&&snap.config.energy?.enabled
  const [sample,set]=useState<PowerSample|null>(null)
  useEffect(()=>{
    if(!allowed)return
    let live=true
    function receive(row:PowerSample|null){if(live)set(row&&Date.now()-row.ts<120000?row:null)}
    void api.energyNow().then(receive).catch(()=>receive(null))
    const off=api.onEnergy(receive)
    return ()=>{off();live=false}
  },[allowed])
  if(!allowed||!sample)return null
  const rows=sample.apps.map(app=>({name:app.name,value:sort==='cpu'?app.cpuPct/(sample.source==='python'?sample.cores||1:1):app.powerW}))
    .filter(x=>x.value>0).sort((a,b)=>b.value-a.value).slice(0,3)
  return rows.length?<div className="care-leaders"><small>{sort==='cpu'?'本次 CPU 占用':'本次分摊功率估算'}</small>
    {rows.map(x=><span key={x.name}>{x.name}　{Number(x.value.toFixed(2))}{sort==='cpu'?'%':' W'}</span>)}</div>:null
}

type Props={v:HubView|null;history:Sample[];open:(id:ToolId)=>void;more:()=>void}
export function Care({v,history,open,more}:Props){
  const [topic,pick]=useState<Topic>()
  const result=v&&topic?assess(topic,v,history):null
  return <section className="care">
    <div className="care-top"><b>快速排查</b>
      {topics.map(t=><button key={t} aria-pressed={topic===t} onClick={()=>pick(topic===t?undefined:t)}>{t}</button>)}
      {!!topic&&<button className="jump" onClick={()=>pick(undefined)}>收起 ↑</button>}
    </div>
    {topic&&<div className="care-body">
      {result?<><h3 data-alert={result.attention}>{result.title}</h3>
        {result.notes.map((line,i)=><p key={i}>{line}</p>)}</>:<p>暂时没有可用读数，可以先打开系统工具。</p>}
      {(topic==='电脑卡顿'||topic==='电池不耐用')&&<LoadLeaders sort={topic==='电脑卡顿'?'cpu':'power'}/>}
      <div className="care-ops">
        {(result?.actions||['task' as const]).map(id=><button key={id} onClick={()=>open(id)}>{labelOf(id)} ↗</button>)}
        {(topic==='电脑卡顿'||topic==='电池不耐用')&&<button onClick={more}>能耗与进程 →</button>}
        {topic==='没有声音'&&v?.audio&&<button onClick={()=>document.querySelector('.hub-audio')?.scrollIntoView({block:'center'})}>去调音量 ↓</button>}
      </div>
      {topic==='空间不足'&&<DownloadReview/>}
    </div>}
  </section>
}
