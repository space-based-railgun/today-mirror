import { useEffect, useState } from 'react'
import type { EnergyToday, PowerSample } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import { Icon, type ViewKey } from './TopBar'
import {lazy,Suspense} from 'react'
const Hub=lazy(()=>import('./Hub').then(m=>({default:m.Hub})))

const watts=(value?:number|null)=>value==null?'—':value.toFixed(1)+' W'
const pct=(value?:number|null)=>value==null?'—':Math.round(value)+'%'
const time=(t:number)=>new Date(t).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'})

function Trend({data}:{data:EnergyToday|null}) {
  const points=data?.series??[]
  if (points.length<2) return <div className="trend-placeholder">{points.length?'下一分钟开始显示趋势':'等待有效功率读数'}</div>
  const max=Math.max(1,...points.map(p=>p.w))
  const start=points[0].ts, end=points.at(-1)!.ts
  const groups:typeof points[]=[]
  for(const p of points) {
    if(!groups.length || p.ts-groups.at(-1)!.at(-1)!.ts>60000) groups.push([])
    groups.at(-1)!.push(p)
  }
  const x=(ts:number)=>(ts-start)/(end-start)*640
  return <>
    <svg className="power-plot" viewBox="0 0 640 102" preserveAspectRatio="none" aria-label="每分钟平均功率曲线" role="img">
      <defs><linearGradient id="power-tint" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#f5ba65" stopOpacity=".34"/><stop offset="1" stopColor="#f5ba65" stopOpacity="0"/></linearGradient></defs>
      {[10,50,90].map(y=><path key={y} d={'M0 '+y+'H640'} stroke="#ffffff12" strokeDasharray="4 5"/>)}
      {groups.map((g,i)=>{
        const line=g.map((p,j)=>(j?'L':'M')+x(p.ts)+' '+(98-p.w/max*90)).join(' ')
        return <g key={i}>
          <path d={line+'V102H'+x(g[0].ts)+'Z'} fill="url(#power-tint)"/>
          <path d={line+(g.length===1?'h1':'')} stroke="#ffc778" fill="none" strokeWidth="2.3" strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
        </g>
      })}
    </svg>
    <div className="desk-line"><small>{time(start)}</small><small>每分钟均值</small><small>{time(end)}</small></div>
  </>
}

function SystemWatch({s}:{s:PowerSample|null}){
  const notes=[...(s?.warnings??[])]
  if(s?.memPct!=null && s.memPct>=85) notes.push('内存占用较高，可按内存排序，检查暂时不用的应用。')
  if(s?.batteryPct!=null && s.plugged===false && s.batteryPct<=20)notes.push('电量偏低，建议接通电源。')
  return <section className="glass watch">
    <div className="desk-line"><h2>守夜提醒</h2><small>{s?'只提醒':'已停止'}</small></div>
    {notes.length?notes.map(n=><p key={n} className="alert-note">{n}</p>):
      <p>{s?'暂无持续高负载提醒':'采样运行后会在这里显示提醒'}</p>}
    <small>进程组占用全机 30% CPU 或 20% 内存持续 1 分钟时提醒。不会自动结束进程。</small>
    {s?.uptimeSec!=null && <p>系统已运行 {Math.floor(s.uptimeSec/3600)} 小时 {Math.floor(s.uptimeSec/60)%60} 分钟</p>}
  </section>
}

function ProcessList({s}:{s:PowerSample|null}){
  const [by,sort]=useState<'cpuPct'|'memGb'|'powerW'>('cpuPct')
  const [q,search]=useState('')
  const [limit,setLimit]=useState(10)
  const rows=(s?.apps??[]).filter(a=>a.name.toLowerCase().includes(q.toLowerCase().trim())).sort((a,b)=>b[by]-a[by]||b.memGb-a.memGb)
  return <section className="glass process-list">
    <div className="desk-line"><h2>进程组 <small>{rows.length}</small></h2>
      <input aria-label="搜索进程" placeholder="搜索进程名称" value={q} onChange={e=>{search(e.target.value);setLimit(10)}}/>
    </div>
    <div className="proc-row head"><span>名称</span>
      {(['cpuPct','memGb','powerW'] as const).map((key,i)=><button key={key} aria-pressed={by===key} onClick={()=>sort(key)}>{['CPU','内存','分摊功率'][i]}{by===key?' ↓':''}</button>)}
    </div>
    {rows.slice(0,limit).map(a=><div className="proc-row" key={a.name+'-'+a.pid}>
      <span>{a.name}{(a.instances??1)>1 && <small> ×{a.instances}</small>}</span>
      <span>{(a.cpuPct/(s?.source==='python'?s.cores||1:1)).toFixed(1)}%</span>
      <span>{a.memGb>=1?a.memGb.toFixed(2)+' GB':Math.round(a.memGb*1024)+' MB'}</span>
      <span>{a.powerW>0?a.powerW.toFixed(2)+' W':'—'}</span>
    </div>)}
    {!rows.length && <p>{q?'未找到匹配的进程':'暂无进程数据'}</p>}
    {limit<rows.length && <button className="jump" onClick={()=>setLimit(n=>n+30)}>查看更多</button>}
    {limit>10 && <button className="jump" onClick={()=>setLimit(10)}>收起</button>}
    <p>按同名进程汇总。功率按 CPU 用量分摊，未单独测量显卡、屏幕和外设。进程占用不计入人的活跃时间。</p>
  </section>
}

export function EnergyPanel({go,compact=false}:{go:(v:ViewKey)=>void;compact?:boolean}){
  const stats=<EnergyStats compact={compact} go={go}/>
  return compact?stats:<Suspense fallback={null}><Hub>{stats}</Hub></Suspense>
}
function EnergyStats({go,compact}:{go:(v:ViewKey)=>void;compact:boolean}){
  const {snap,refresh}=useApp()
  const [data,setData]=useState<EnergyToday|null>(null)
  const [live,setLive]=useState<PowerSample|null>(null)
  const enabled=!!snap?.config.energy?.enabled
  const active=enabled && snap?.privacy.state==='on'
  const interval=snap?.config.energy?.intervalSec??5
  useEffect(()=>{
    let ready=true
    const load=()=>{
      if(document.hidden)return
      void api.energyToday().then(d=>{
        if(!ready)return
        setData(d)
        setLive(d.running?d.latest:null)
      }).catch(()=>{})
    }
    load()
    const off=api.onEnergy(s=>{if(!document.hidden)setLive(s)})
    const t=setInterval(load,15000)
    document.addEventListener('visibilitychange',load)
    return ()=>{ready=false;off();clearInterval(t);document.removeEventListener('visibilitychange',load)}
  },[active,interval])
  const s=active?live:null
  const valid=!!data?.peakW
  const scope=!enabled?'未开启':!active?'已暂停':!s?'等待采样':s.powerW==null?'功率不可用':s.powerScope==='system'?'整机实测':
    s.powerScope==='cpu'?'CPU 实测':s.powerScope==='estimate'?'整机估算':'功率不可用'
  const battery=s?.batteryPct==null?'—':pct(s.batteryPct)+(s.plugged==null?'':s.plugged?' · 插电':' · 放电')
  const main=<div className="power-number"><strong>{watts(s?.powerW)}</strong><span>{scope}</span></div>
  const meters=<div className="meters">{[['CPU',s?.cpuPct],['内存',s?.memPct]].map(([name,v])=>
    <div key={name}><span>{name}</span><i><i style={{width:(Number(v)||0)+'%'}}/></i><b>{pct(v as number)}</b></div>)}</div>
  if(compact)return <section className="glass mini-power">
    <div className="desk-line"><h2><Icon name="energy"/>轻能管家</h2><button className="jump" onClick={()=>go('energy')}>详情 <Icon name="arrow"/></button></div>
    {main}
    {meters}
    <div className="desk-line"><small>电池　{battery}</small><small>今日　{valid?data!.whTotal.toFixed(2)+' Wh':'—'}</small></div>
  </section>
  return <div>
    <div className="page-heading"><span>{enabled?active?data?.message:'采集已暂停或总开关已关':'能耗采样已关闭'}</span>
      <select aria-label="采样间隔" value={interval} onChange={e=>void api.setGeneral({energy:{intervalSec:Number(e.target.value)}}).then(refresh)}>
        {[...new Set([2,5,10,15,30,interval])].sort((a,b)=>a-b).map(v=><option value={v} key={v}>每 {v} 秒</option>)}
      </select>
      <button onClick={()=>void api.setGeneral({energy:{enabled:!enabled}}).then(refresh)}>{enabled?'关闭能耗采样':'开启能耗采样'}</button>
    </div>
    {!active && <div className="use-status">只读采集 CPU、内存、电池和进程组用量，仅在本机保存今日能耗。{enabled && <button onClick={()=>go('control')}>查看采集开关</button>}</div>}
    <div className="home-grid power-grid">
      <section className="glass power-detail">
        <div className="desk-line"><h2>功率趋势</h2><small>近 2 小时</small></div>
        {main}
        <Trend data={data}/>
        <div className="power-totals">
          <div><small>今日累计</small><b>{valid?data!.whTotal.toFixed(2)+' Wh':'—'}</b></div>
          <div><small>平均功率</small><b>{valid?watts(data?.avgW):'—'}</b></div>
          <div><small>峰值功率</small><b>{valid?watts(data?.peakW):'—'}</b></div>
        </div>
        <p>{s?.powerLabel??'等待功率读数'}{s?.packageW!=null?' · CPU 封装 '+watts(s.packageW):''}。累计值可能包含估算。</p>
      </section>
      <section className="glass device">
        <div className="desk-line"><h2>设备状态</h2><small>{s?.cores?s.cores+' 线程':''}</small></div>
        {meters}
        <div className="file-count"><span>物理内存</span><b>{s?.memTotalGb?s.memUsedGb?.toFixed(1)+' / '+s.memTotalGb.toFixed(1)+' GB':'—'}</b></div>
        <div className="file-count"><span>电池</span><b>{battery}</b></div>
        <div className="file-count"><span>满充容量</span><b>{data?.capacityWh?data.capacityWh.toFixed(1)+' Wh':'—'}</b></div>
        <div className="file-count"><span>单次采样</span><b>{s?.sampleMs!=null?s.sampleMs.toFixed(1)+' ms':'—'}</b></div>
      </section>
      <ProcessList s={s}/>
      <aside className="insights">
        <section className="glass"><h2>今日耗电排行</h2>
          {data?.topApps.length?data.topApps.map(a=><div className="rank-line" key={a.name}>
            <span>{a.name}</span><b>{a.wh.toFixed(3)} Wh</b><i><i style={{width:100*a.wh/(data.topApps[0].wh||1)+'%'}}/></i></div>):
            <p>有连续的应用功率读数后会显示排行。</p>}
          <small>按采样时功率最高的 8 组进程累计</small>
        </section>
        <SystemWatch s={s}/>
      </aside>
    </div>
  </div>
}
