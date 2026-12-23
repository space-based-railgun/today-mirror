import { useMemo, useState } from 'react'
import type { UnifiedEvent, SourceType } from '../../../../shared/types'
import { prettyApp, SOURCE_LABELS } from '../stats'

const sources:SourceType[]=['app','file','browser','system','clipboard','screen','chat']
const clock=(ts:number)=>new Date(ts).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
type Group={event:UnifiedEvent;rows:UnifiedEvent[];start:number}

// 先分段再筛选，隐藏的空闲、系统窗口及其它活动仍会中断片段。
function collect(events:UnifiedEvent[],raw:boolean) {
  const groups:Group[]=[]
  for(const e of events) {
    const last=groups.at(-1)
    const p=last?.event
    const batch=e.source==='file' && p?.source==='file' && p.ts-e.ts<=300000
    if(!raw && last && p && p.source===e.source && p.app===e.app &&
      (batch || (p.action===e.action && p.summary===e.summary)) &&
      !!p.sensitive===!!e.sensitive && !!p.idle===!!e.idle &&
      last.start>=e.ts && last.start-e.ts<=90000 && new Date(p.ts).getHours()===new Date(e.ts).getHours()){
      last.rows.push(e)
      last.start=e.ts
    }else groups.push({event:e,rows:[e],start:e.ts})
  }
  return groups
}

export function Timeline({events,hour,clearHour,makeTask}:{
  events:UnifiedEvent[];hour?:number;clearHour:()=>void;makeTask:(title:string)=>void
}){
  const [q,search]=useState('')
  const [src,choose]=useState('all')
  const [sensitive,onlySensitive]=useState(false)
  const [raw,showRaw]=useState(false)
  const [limit,more]=useState(12)
  const [expanded,toggle]=useState('')
  const groups=useMemo(()=>collect(events,raw),[events,raw])
  const query=q.trim().toLowerCase()
  const list=groups.flatMap(g=>{
    const e=g.event
    if((src!=='all' && e.source!==src) || (sensitive && !e.sensitive))return []
    if(!query)return [g]
    const rows=g.rows.filter(r=>[r.app,prettyApp(r.app),r.summary].join(' ').toLowerCase().includes(query))
    return rows.length?[{event:rows[0],start:rows.at(-1)!.ts,rows}]:[]
  })
  const count=list.reduce((n,g)=>n+g.rows.length,0)
  return <div className="activity-feed">
    <div className="feed-controls">
      <input aria-label="搜索活动" placeholder="搜索应用或摘要" value={q} onChange={e=>search(e.target.value)}/>
      <select aria-label="活动来源" value={src} onChange={e=>choose(e.target.value)}>
        <option value="all">全部来源</option>
        {sources.map(k=><option key={k} value={k}>{SOURCE_LABELS[k]}</option>)}
      </select>
      <button aria-pressed={sensitive} onClick={()=>onlySensitive(!sensitive)}>仅敏感</button>
      <button aria-pressed={raw} onClick={()=>showRaw(!raw)}>{raw?'合并重复':'逐条查看'}</button>
    </div>
    <div className="feed-meta">
      {hour!==undefined && <button onClick={clearHour}>{hour}:00–{hour+1}:00　×</button>}
      <small>{raw?'':list.length+' 个片段 · '}{events.length>=300 && count===events.length?'最近 300 条记录':count+' 条记录'+(events.length>=300?'（最近 300 条内）':'')}</small>
    </div>
    {!list.length && <div className="empty-hint">{events.length?'没有匹配项':hour!==undefined?'这个时段没有活动记录':'今天还没有活动记录'}
      {(query||src!=='all'||sensitive) && <button onClick={()=>{search('');choose('all');onlySensitive(false)}}>清除筛选</button>}</div>}
    {list.slice(0,limit).map(({event:e,rows,start},i)=>{
      const id=String(rows.at(-1)?.id??start)+'-'+e.source+'-'+e.app
      const batch=e.source==='file' && rows.length>1
      const created=batch?rows.filter(r=>r.action==='create').length:0
      const name=batch?'批量文件活动':prettyApp(e.app)
      const summary=batch?['新建 '+created+' 次','修改 '+(rows.length-created)+' 次'].join(' · '):''
      const title=e.summary.startsWith(e.app+' · ')?e.summary.slice(e.app.length+3):e.summary
      const open=expanded===id
      return <article key={id+'-'+i} className={'flow-entry '+(open?'open':'')}>
        <button className="flow-head" onClick={()=>toggle(open?'':id)} aria-expanded={open}>
          <time>{clock(e.ts)}</time><i className={'mark '+e.source}/>
          <span className="flow-text"><b>{name}</b>
            {e.idle && <small>计时暂停</small>}{e.sensitive && <small>已脱敏</small>}
            <span>{summary || title || SOURCE_LABELS[e.source]}</span>
          </span>
          <span className="flow-count">{rows.length>1?rows.length+' 次':SOURCE_LABELS[e.source]}</span>
          <span aria-hidden="true">{open?'−':'＋'}</span>
        </button>
        {open && <div className="flow-body">
          <small>{SOURCE_LABELS[e.source]}　{clock(start)}{start!==e.ts?' – '+clock(e.ts):''}</small>
          {batch?<FileBatch key={query} rows={rows} created={created}/>:<>
            <p>{e.summary}</p>
            {rows.length>1 && <small>采样时间　{rows.map(r=>new Date(r.ts).toLocaleTimeString('zh-CN',{hour12:false})).join('  ·  ')}</small>}
          </>}
          {!e.idle && <button className="primary" onClick={()=>makeTask(e.sensitive||e.source==='clipboard'||e.source==='screen'?'':batch?'检查 '+clock(start)+' 的文件变动':(name+' · '+title).slice(0,120))}>转为任务草稿</button>}
        </div>}
      </article>
    })}
    {list.length>limit && <button className="jump" onClick={()=>more(limit+24)}>再看 {Math.min(24,list.length-limit)} 条</button>}
  </div>
}

function FileBatch({rows,created}:{rows:UnifiedEvent[];created:number}){
  const [filter,setFilter]=useState<'all'|'create'|'modify'>('all')
  const [showAll,setShowAll]=useState(false)
  const mixed=created>0 && created<rows.length
  const active=mixed?filter:'all'
  const visible=active==='all'?rows:rows.filter(r=>r.action===active)
  const options=[['all','全部',rows.length],['create','新建',created],['modify','修改',rows.length-created]] as const
  return <div className="file-batch">
    {(mixed || visible.length>5) && <div className="batch-tools" role="group" aria-label="文件明细">
      {mixed && options.map(([key,label,n])=><button key={key} aria-pressed={active===key} onClick={()=>setFilter(key)}>{label} {n}</button>)}
      {visible.length>5 && <button className="jump" aria-expanded={showAll} onClick={()=>setShowAll(!showAll)}>
        {showAll?'收起明细':'查看全部 '+visible.length+' 条'}
      </button>}
    </div>}
    <div className="batch-rows" key={active+'-'+showAll}>
      {(showAll?visible:visible.slice(0,5)).map((r,i)=><p key={r.id??i}><small>{clock(r.ts)}　</small>{r.summary}</p>)}
    </div>
  </div>
}
