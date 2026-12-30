import {useEffect,useRef,useState,type ReactNode} from 'react'
import {alerts,bytes,defaultPins,speed,tools,validPins,type HubView,type ToolId} from '../../../../shared/hub'
import '../styles/hub.css'
import {Awake,Care} from './Care'
import {pinsKey,type Sample} from '../../../../shared/care'

const shapes={
  cpu:'M5 5h14v14H5zM9 9h6v6H9zM2 9h3m-3 6h3m14-6h3m-3 6h3M9 2v3m6-3v3M9 19v3m6-3v3',
  power:'M13 2 4 14h7l-1 8 10-13h-8z',
  disk:'M3 13l3-9h12l3 9v6H3zM3 13h18M7 16h.5m3 0h.5',
  memory:'M2 6h20v11H2zM6 10v3m4-3v3m4-3v3m4-3v3M5 17v3m5-3v3m4-3v3m5-3v3',
  grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  sync:'M3 10a9 9 0 0 1 16-4l2 3M21 4v5h-5M21 14a9 9 0 0 1-16 4l-2-3m0 5v-5h5',
  monitor:'M2 4h20v13H2zM8 21h8m-4-4v4',
  volume:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14',
  mute:'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m-6 0 6-6',
  sliders:'M3 7h4m4 0h10M3 17h10m4 0h4M7 4h4v6H7zM13 14h4v6h-4z',
  bt:'M6 6l12 12-6 4V2l6 4L6 18',
  print:'M6 8V3h12v5m0 9h3V8H3v9h3m1-3h10v7H7zM6 11h1',
  mouse:'M5 10a7 7 0 0 1 14 0v4a7 7 0 0 1-14 0zM12 6v4',
  network:'M12 21a9 9 0 1 1 .01 0ZM3 12h18M12 3q-8 9 0 18m0-18q8 9 0 18',
  wifi:'M2 8Q12-1 22 8M5 12q7-7 14 0M8 16q4-4 8 0M12 20h.1',
  folder:'M3 19V5h7l2 2h9v12z',
  download:'M12 3v12l-5-5m5 5 5-5M4 15v5h16v-5',
  image:'M3 4h18v16H3zM3 17l6-6 5 5 3-3 4 4M16 9h.1',
  clip:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5M8 12h8m-4-4v8',
  calc:'M5 2h14v20H5zM8 6h8v3H8zM9 13h.2m5 0h.2M9 17h.2m5 0h.2',
  note:'M4 3h16v13l-5 5H4zM8 8h8m-8 4h5m2 9v-5h5',
  chat:'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
  star:'M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z'
}
function SymbolIcon({name}:{name:keyof typeof shapes}){
  return <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={shapes[name]}/></svg>
}
const tabs=['电脑总览','工具箱','能耗与进程'] as const
const pref=pinsKey
const loadPins=()=>{try{return validPins(JSON.parse(localStorage.getItem(pref)||'null'))}catch{return [...defaultPins]}}
const elapsed=(seconds:number)=>Math.floor(seconds/3600)+' 小时 '+Math.floor(seconds%3600/60)+' 分钟'
const pct=(n:number|null)=>n==null?'—':Math.round(n)+'%'
const spark=(values:number[],color:string)=>{
  const coords=values.slice(-30).map((n,i,a)=>[i*200/Math.max(1,a.length-1),32-n*.3].join(','))
  return <svg className="hub-spark" width="100%" height="34" viewBox="0 0 200 34" preserveAspectRatio="none" aria-hidden>
    <path d="M0 33H200" stroke="var(--border)"/>
    {coords.length>1&&<polyline fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" points={coords.join(' ')}/>}
  </svg>
}
const bars=(n:number)=><div className="hub-track"><i style={{width:Math.max(0,Math.min(n,100))+'%'}}/></div>
export function Hub({children}:{children:ReactNode}){
  const [tab,choose]=useState<typeof tabs[number]>('电脑总览')
  const [pins,setPins]=useState<ToolId[]>(loadPins)
  const [query,search]=useState('')
  const [group,filter]=useState('全部')
  const [view,show]=useState<HubView|null>(null)
  const [history,track]=useState<Sample[]>([])
  const [fault,failed]=useState(false)
  const [hint,tell]=useState('')
  const [preview,adjust]=useState<number>()
  const [pending,wait]=useState(false)
  const audioBusy=useRef(false)
  const scroll=useRef<HTMLDivElement>(null)
  const onOverview=tab===tabs[0]
  useEffect(()=>{
    scroll.current?.scrollTo(0,0);tell('')
    if(!onOverview)return
    let live=true
    const off=window.today.onHubFrame(data=>{
      if(!live)return
      show(data);failed(!data)
      if(data)track(h=>{
        const point={cpu:data.cpu,mem:100-100*data.available/data.ram,ts:data.ts}
        return !h.length||point.ts-h[h.length-1].ts>5500?[point]:point.ts-h[h.length-1].ts<500?h:[...h.slice(-29),point]
      })
    })
    const start=()=>{
      if(document.hidden){void window.today.hub('stop');return}
      void window.today.hub('watch').catch(()=>{if(live)failed(true)})
    }
    const wake=window.today.onHubWake(start)
    start();document.addEventListener('visibilitychange',start)
    return ()=>{live=false;off();wake();document.removeEventListener('visibilitychange',start);void window.today.hub('stop');show(null);track([]);adjust(undefined)}
  },[tab])
  async function perform(action:string,value?:string|number){
    tell('')
    try{
      if(!await window.today.hub(action,value))tell('操作未完成，请确认对应设备或 Windows 组件可用。')
    }catch{tell('暂时无法操作，请重试。')}
  }
  async function sound(action:'volume'|'mute',value:number){
    if(audioBusy.current)return
    audioBusy.current=true;wait(true)
    try{await perform(action,value)}finally{adjust(undefined);audioBusy.current=false;wait(false)}
  }
  function save(list:ToolId[]){
    if(list.length>8){tell('最多固定 8 项，请先取消一个星标。');return}
    tell('');setPins(list)
    void window.today.care.pins(list).catch(()=>tell('托盘工具同步失败。'))
    try{localStorage.setItem(pref,JSON.stringify(list))}catch{tell('本次调整仅在当前窗口生效。')}
  }
  const open=(id:ToolId)=>void perform('tool',id)
  const catalog=tools.filter(t=>(group==='全部'||t[2]===group)&&query.trim().toLowerCase().split(/\s+/).every(q=>t.join(' ').toLowerCase().includes(q)))
  const v=view,a=v?.audio,n=v?.net
  const memory=v?100-100*v.available/v.ram:0
  const net=!n?'未读取':n.wifi?(n.ether?'Wi-Fi + 有线':'Wi-Fi'):n.ether?'有线网络':'未连接'
  const board=<>
    <section className="glass hub-favs">
      <div className="desk-line"><h2>常用操作</h2><button className="jump" onClick={()=>choose('工具箱')}>编辑常用 · 全部 {tools.length} 项 →</button></div>
      <div className="hub-buttons">{pins.map(id=>{
        const tool=tools.find(t=>t[0]===id)!
        return <button key={id} onClick={()=>open(id)}><SymbolIcon name={tool[4]}/>{tool[1]}</button>
      })}{!pins.length&&<button onClick={()=>choose('工具箱')}>＋ 添加常用</button>}</div>
    </section>
    {fault&&<div className="hub-tip">设备状态读取失败，工具仍可用。<button onClick={()=>void perform('watch')}>重新连接</button></div>}
    {v&&alerts(v).map(t=><div key={t.info} className="hub-tip">{t.info}<button className="jump" onClick={()=>open(t.action)}>{t.button} →</button></div>)}
    <Care v={v} history={history} open={open} more={()=>choose('能耗与进程')}/>
    <div className="hub-stats">
      <button onClick={()=>open('task')} title={v?.model}><span><SymbolIcon name="cpu"/>处理器</span><strong>{pct(v?.cpu??null)}</strong>
        <small>{v?v.threads+' 线程 · 任务管理器 ↗':'读取中'}</small>{spark(history.flatMap(h=>h.cpu==null?[]:[h.cpu]),'var(--cyan)')}</button>
      <button onClick={()=>open('task')}><span><SymbolIcon name="memory"/>内存</span><strong>{v?pct(memory):'—'}</strong>
        <small>{v?bytes(v.ram-v.available)+' / '+bytes(v.ram):'读取中'}</small>{spark(history.map(h=>h.mem),'var(--violet)')}</button>
      <button onClick={()=>open('network')}><span><SymbolIcon name="wifi"/>网络</span><strong>{net}</strong>
        <small>↓ 接收　{speed(n?.rx)}</small><small>↑ 发送　{speed(n?.tx)}</small></button>
      <button onClick={()=>open('power')}><span><SymbolIcon name="power"/>电源</span>
        <strong>{v&&v.battery>=0?pct(v.battery):v?.ac===1?'交流供电':'—'}</strong>
        <small>{v?.ac===1?'已接通电源':v?.ac===0?'电池供电':'电源设置 ↗'}</small>
        <small>{v?.ac===0&&v.seconds>0?'预计剩余 '+elapsed(v.seconds):v?'运行 '+elapsed(v.uptime):'读取中'}</small></button>
    </div>
    <div className="hub-columns">
      <section className="glass hub-storage">
        <div className="desk-line"><h2>磁盘空间</h2><button className="jump" onClick={()=>open('storage')}>管理存储 ↗</button></div>
        {v?.drives.map(d=><button className="hub-drive" key={d.letter} aria-description={d.free/d.capacity<.1?'空间不足':undefined} title={'打开 '+d.letter+' 盘'} onClick={()=>void perform('drive',d.letter)}>
          <span><SymbolIcon name="disk"/>{d.letter} 盘{d.letter===v.system?' · 系统':''}<small>可用 {bytes(d.free)} / {bytes(d.capacity)}　↗</small></span>
          {bars(100-100*d.free/d.capacity)}
        </button>)}
        {!v?.drives.length&&<p>{v||fault?'未读取到本地磁盘':'正在读取本地磁盘…'}</p>}
        <small>仅统计固定磁盘容量，点击盘符可打开目录。</small>
      </section>
      <div className="hub-stack">
        <section className="glass hub-audio">
          <div className="desk-line"><h2>声音</h2><button className="jump" onClick={()=>open('sound')}>输出设备 ↗</button></div>
          {a?<><p>{a.name||'默认播放设备'}</p>
            <div className="hub-volume">
              <button onClick={()=>void sound('mute',a.mute?0:1)} aria-pressed={a.mute} disabled={pending} title={a.mute?'取消静音':'静音'} aria-label={a.mute?'取消静音':'静音'}><SymbolIcon name={a.mute?'mute':'volume'}/></button>
              <input type="range" min="0" max="100" step="1" aria-label="系统音量" disabled={pending} value={preview??a.volume}
                onChange={e=>adjust(Number(e.target.value))}
                onPointerUp={e=>void sound('volume',Number(e.currentTarget.value))}
                onPointerCancel={()=>adjust(undefined)}
                onKeyUp={e=>{if(preview!==undefined)void sound('volume',Number(e.currentTarget.value))}}
                onBlur={()=>adjust(undefined)}/>
              <b>{a.mute?'静音':pct(preview??a.volume)}</b>
            </div></>:<p>{v||fault?'未检测到默认播放设备':'读取中…'}</p>}
          <button className="jump" onClick={()=>open('mixer')}>按应用调整音量 ↗</button>
        </section>
        <section className="glass hub-screens">
          <div className="desk-line"><h2>显示器</h2><button className="jump" onClick={()=>open('display')}>显示设置 ↗</button></div>
          {v?.displays.map((d,i)=><div key={i}><SymbolIcon name="monitor"/><b>{d.primary?'主屏':'扩展屏 '+i}</b><span>{d.w} × {d.h}　{d.hz?d.hz+' Hz　':''}{d.scale?'缩放 '+d.scale+'%':''}</span></div>)}
          {v&&!v.displays.length&&<p>未读取到显示参数</p>}
        </section>
      </div>
    </div>
    <div className="hub-foot"><span>{v?[v.os,v.model].join('　·　'):'正在读取设备状态'}</span><button className="jump" onClick={()=>open('about')}>关于这台电脑 ↗</button></div>
    <small>页面可见时每 2 秒更新，不保存总览历史。网络速度为活动的物理有线和 Wi-Fi 网卡合计。</small>
  </>
  return <div className="view-scroll" ref={scroll}><div className="desk hub">
    <div className="page-heading"><h1>轻能管家</h1>
      <div className="hub-tabs">{tabs.map(t=><button key={t} aria-pressed={tab===t} onClick={()=>choose(t)}>{t}</button>)}</div>
      <Awake/>
      {onOverview&&<small>{v?'更新于 '+new Date(v.ts).toLocaleTimeString('zh-CN',{hour12:false}):fault?'状态不可用':'正在连接'}</small>}
    </div>
    {hint&&<div role="status" className="hub-tip">{hint}<button onClick={()=>tell('')}>知道了</button></div>}
    {onOverview?board:tab==='工具箱'?<section className="glass">
      <div className="hub-filter">
        <input type="search" autoFocus value={query} placeholder="搜索工具，如蓝牙、网卡、启动…" aria-label="搜索工具" onChange={e=>search(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing&&!e.repeat&&catalog.length)open(catalog[0][0])}}/>
        <span>已固定 {pins.length} / 8</span><button className="jump" onClick={()=>save([...defaultPins])}>恢复默认</button>
      </div>
      <div className="hub-filter">{['全部',...new Set(tools.map(t=>t[2]))].map(g=><button key={g} aria-pressed={group===g} onClick={()=>filter(g)}>{g}</button>)}
        <small>星标同步到总览和托盘 · Ctrl + K 搜工具</small></div>
      <div className="hub-catalog">{catalog.map(([id,name,category,,icon])=><div key={id}>
        <button title={'打开'+name} onClick={()=>open(id)}><SymbolIcon name={icon}/><span>{name}<small>{category}</small></span></button>
        <button aria-pressed={pins.includes(id)} aria-label={(pins.includes(id)?'取消固定':'固定')+name} title={pins.includes(id)?'取消固定':'固定到总览'}
          onClick={()=>save(pins.includes(id)?pins.filter(k=>k!==id):[...pins,id])}><SymbolIcon name="star"/></button>
      </div>)}</div>
      {!catalog.length&&<p>没找到匹配工具。<button className="jump" onClick={()=>{filter('全部');search('')}}>清除筛选</button></p>}
    </section>:children}
  </div></div>
}
