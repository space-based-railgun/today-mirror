import {memoMatch} from '../../../../shared/pilot'
import {tools,type ToolId} from '../../../../shared/hub'
import {useEffect,useMemo,useRef,useState} from 'react'
import type {Memo,TaskItem} from '../../../../shared/types'
import {findDesktop,indexDesktop,type DesktopEntry,type DesktopList} from '../../../../shared/desktop'
import {asDraft,parseWhen} from '../../../../shared/agenda'
import type {DeskRequest} from '../../../../shared/brief'
import {api} from '../api'
import type {ViewKey} from './TopBar'

type Item={id:string;title:string;kind:string;detail:string;hint?:string;entry?:DesktopEntry;tool?:ToolId;run?:()=>void}
type Props={go:(v:ViewKey)=>void;read:(id:string)=>void;plan:(r:DeskRequest)=>void;close:()=>void}
const tabs=['全部','文件','应用','工具','今日镜'] as const
const pages:[ViewKey,string,string][]=[
  ['dashboard','今日概览','首页'],['memo','备忘录','收录 笔记'],['assistant','私人助理','日程 任务 记忆库'],
  ['report','日报与周报','用时 统计'],['inbox','提醒中心','稍后提醒'],['energy','轻能管家','电量'],
  ['control','采集管理','暂停'],['explore','资讯与搜索','热点'],['settings','设置','软件更新 天气']
]
function when(ts:number){
  if(!ts)return ''
  const d=new Date(ts),now=new Date()
  const hm=d.toTimeString().slice(0,5)
  if(d.toDateString()===now.toDateString())return '今天 '+hm
  now.setDate(now.getDate()-1)
  if(d.toDateString()===now.toDateString())return '昨天 '+hm
  return d.toLocaleDateString('zh-CN')
}
function computer(entry:DesktopEntry):Item{
  const file=entry.kind==='file'
  return {entry,id:entry.id,title:entry.name,kind:file?'文件':'应用',detail:entry.location,
    hint:when(entry.used)||(file?'本机文件':'已安装')}
}
function shortFolder(path:string){
  const parts=path.split('\\')
  return parts.length>4&&path.length>35?parts[0]+'\\…\\'+parts.slice(-2).join('\\'):path
}
function ResultIcon({item}:{item:Item}){
  const e=item.entry
  const [src,set]=useState('')
  useEffect(()=>{
    if(e?.kind!=='app'||!e.reveal)return
    let live=true
    const t=setTimeout(()=>void window.today.desktopFind('icon',e.id).then(icon=>{
      if(live&&typeof icon==='string'&&icon.startsWith('data:image/png;'))set(icon)
    }).catch(()=>{}),60)
    return ()=>{live=false;clearTimeout(t)}
  },[e])
  const ext=e?.kind==='file'?e.name.split('.').pop()?.slice(0,4).toUpperCase():''
  return <i className="find-icon" data-kind={item.kind} data-ext={ext}>{src?<img src={src} alt=""/>:
    e?.kind==='app'?<svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      {[1,9].flatMap(x=>[1,9].map(y=><rect key={x+':'+y} x={x} y={y} width="6" height="6" rx="1.5"/>))}</svg>:
    ext||item.kind.slice(0,2)}</i>
}
function highlight(text:string,q:string){
  const w=q.split(/\s+/).find(v=>v&&text.toLowerCase().includes(v))
  if(!w)return text
  const pos=text.toLowerCase().indexOf(w)
  return <>{text.slice(0,pos)}<mark>{text.slice(pos,pos+w.length)}</mark>{text.slice(pos+w.length)}</>
}
export function QuickFind({go,read,plan,close}:Props){
  const panel=useRef<HTMLDialogElement>(null)
  const input=useRef<HTMLInputElement>(null)
  const [text,write]=useState('')
  const [tab,switchTab]=useState<typeof tabs[number]>('全部')
  const [selected,choose]=useState('')
  const [files,setFiles]=useState<DesktopList>()
  const [apps,setApps]=useState<DesktopList>()
  const [notes,setNotes]=useState<Memo[]>()
  const [tasks,setTasks]=useState<TaskItem[]>()
  const [error,tell]=useState('')
  const [busy,wait]=useState(false)
  const [limit,more]=useState(40)
  const q=text.trim().toLowerCase()
  const local=tab==='今日镜'||(tab==='全部'&&!!q)
  useEffect(()=>{
    const el=panel.current!
    el.showModal()
    input.current?.focus()
    const hide=()=>{if(document.hidden)close()}
    document.addEventListener('visibilitychange',hide)
    let live=true
    for(const key of ['files','apps'] as const){
      const publish=key==='files'?setFiles:setApps
      void window.today.desktopFind(key).then(data=>{if(live)publish(data)}).catch(()=>{
        if(live)publish({items:[],notice:key==='files'?'无法读取最近文件':'无法读取应用目录'})
      })
    }
    return ()=>{live=false;el.close();document.removeEventListener('visibilitychange',hide)}
  },[])
  useEffect(()=>{
    if(!local||notes)return
    let live=true
    const timer=setTimeout(async()=>{
      const [m,t]=await Promise.allSettled([api.memosList(),api.agenda()])
      if(!live)return
      setNotes(m.status==='fulfilled'?m.value:[])
      setTasks(t.status==='fulfilled'?t.value.filter(t=>t.status==='open'&&t.source!=='zhiyuan'):[])
      if(m.status==='rejected'||t.status==='rejected')tell('部分日程或笔记无法读取')
    },60)
    return ()=>{live=false;clearTimeout(timer)}
  },[local,notes])
  const index=useMemo(()=>indexDesktop([...(apps?.items||[]),...(files?.items||[])]),[apps,files])
  const desktop=useMemo(()=>{
    if(tab==='今日镜'||tab==='工具')return []
    const matches=findDesktop(index,q)
    if(tab!=='全部')return matches.filter(e=>e.kind===(tab==='文件'?'file':'app'))
    if(q)return matches
    const recent=matches.filter(e=>e.used)
    const front=recent.slice(0,4)
    for(const kind of ['file','app']){
      const next=recent.find(e=>e.kind===kind)
      if(next&&!front.includes(next))front.splice(3,1,next)
    }
    const rest=recent.filter(e=>!front.includes(e))
    return [...front,...rest].slice(0,16)
  },[index,q,tab])
  const launch=useMemo(()=>{
    if(q||tab!=='全部'||!apps)return []
    const preferred=/微信|记事本|浏览器|计算器|^QQ$|^Microsoft Edge$|^Google Chrome$|^Visual Studio Code$|^Word$|^ChatGPT$/i
    return apps.items.filter(e=>!e.used&&preferred.test(e.name)).slice(0,4).map(computer)
  },[apps,q,tab])
  const inside=useMemo(()=>{
    const results:Item[]=[]
    if(!local)return results
    const words=q.split(/\s+/)
    const matches=(s:string)=>words.every(w=>s.toLowerCase().includes(w))
    for(const t of tasks||[]){
      if(matches(t.title+' '+t.day+' '+(t.remindAt||'')))results.push({id:'t'+t.id,title:t.title,
        kind:'日程',detail:t.day+' '+(t.remindAt||'未定时'),hint:'查看日程',
        run:()=>plan({drafts:[asDraft(t)],notice:'可核对或调整该安排，确认后才更新。'})})
      if(results.length>=12)break
    }
    for(const m of notes||[]){
      if((q||!m.archived)&&(matches(m.title+' '+m.body)||memoMatch(m,q))){
        const start=Math.max(0,m.body.toLowerCase().indexOf(words[0])-12)
        results.push({id:'m'+m.id,title:m.title||m.body.split('\n')[0].slice(0,64)||'无标题',
          kind:'笔记',detail:(start?'…':'')+m.body.slice(start,start+120),hint:m.archived?'已归档':when(m.updatedAt),run:()=>read(m.id)})
      }
      if(results.length>=32)break
    }
    for(const [id,title,extra] of pages)if(matches(title+' '+extra))results.push({
      id:'p'+id,title,kind:'页面',detail:'今日镜 · '+extra,run:()=>go(id)})
    if(q&&(tab==='今日镜'||/提醒我|安排|点[半钟]|明天|后天|[0-9]点|\d:\d\d/.test(q)))results.push({
      id:'new',title:'安排「'+text.trim()+'」',kind:'新建',detail:'先预览，确认后保存',
      run:()=>plan({drafts:[parseWhen(text.trim(),new Date())],notice:'核对日期和时间，确认后才加入日程。'})})
    return results
  },[local,notes,tasks,q,text,tab,go,read,plan])
  const actions:Item[]=tab==='工具'||(tab==='全部'&&q.length>=2)?tools.filter(([,name,,tags])=>
    q.split(/\s+/).every(part=>(name+' '+tags).toLowerCase().includes(part)))
    .map(([tool,title,group])=>({id:'tool-'+tool,title,kind:'工具',detail:'轻能管家 · '+group,hint:'打开 ↗',tool})):[]
  const head=actions.filter(a=>a.title.toLowerCase().startsWith(q))
  const rest=actions.filter(a=>!head.includes(a))
  const rows=[...head,...desktop.slice(0,limit).map(computer),...rest,...inside].slice(0,limit)
  const total=desktop.length+inside.length+actions.length
  const loading=(tab!=='工具'&&tab!=='今日镜'&&((tab!=='应用'&&!files)||(tab!=='文件'&&!apps)))||(local&&!notes)
  const active=rows.length?Math.max(0,rows.findIndex(x=>x.id===selected)):-1
  const current=rows[active]
  useEffect(()=>{panel.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})},[active,current?.id])
  function reset(){choose('');tell('');more(40)}
  async function pick(it:Item|undefined,locate=false){
    if(!it||busy)return
    if(it.tool){
      if(locate)return
      wait(true)
      try{
        if(await window.today.hub('tool',it.tool)){close();return}
        tell('暂时无法打开这个工具')
      }catch{tell('暂时无法打开这个工具')}finally{wait(false)}
      return
    }
    if(!it.entry){if(!locate){close();it.run?.()}return}
    if(locate&&!it.entry.reveal)return
    wait(true);tell('')
    try{
      const ok=await window.today.desktopFind(locate||!it.entry.open?'reveal':'open',it.id)
      if(!panel.current?.open)return
      if(ok){close();return}
      tell('无法打开，文件可能已移动或应用已卸载。')
    }catch{tell('打开失败，请重新搜索。')}
    finally{wait(false)}
  }
  const notice=tab==='今日镜'||tab==='工具'?'':(tab!=='应用'&&files?.notice)||(tab!=='文件'&&apps?.notice)||''
  const summary=q?total+' 个结果':tab==='全部'?'最近使用':tab==='文件'?'最近文件与常用目录':tab==='应用'?'最近使用与已安装应用':tab==='工具'?'轻能管家 · '+tools.length+' 项':'日程、笔记与页面'
  return <dialog ref={panel} aria-label="搜索电脑和今日镜" className="quick-find" onCancel={close}
      onClick={e=>{if(e.target===panel.current)close()}}>
    <div>
      <header>
        <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="8" cy="8" r="6"/><path d="m12.5 12.5 5 5"/></svg>
        <input ref={input} placeholder="搜索文件、应用、工具、笔记和日程" maxLength={120} autoComplete="off" role="combobox"
          aria-label="全局搜索" aria-expanded={true} aria-controls="quick-results" aria-activedescendant={current?'res-'+active:undefined}
          value={text} onChange={e=>{reset();write(e.target.value)}}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing||e.nativeEvent.keyCode===229)return
            if(e.key==='Enter'){e.preventDefault();if(!e.repeat)void pick(current,e.ctrlKey)}
            if(rows.length&&['ArrowUp','ArrowDown'].includes(e.key)){
              e.preventDefault()
              if(e.key==='ArrowDown'&&active===rows.length-1&&total>rows.length){
                const pos=rows.length-head.length
                more(limit+40);choose(desktop[pos]?.id||[...rest,...inside][pos-desktop.length]?.id||'')
              }else choose(rows[(active+rows.length+(e.key==='ArrowDown'?1:-1))%rows.length].id)
            }
          }}/>
        <button onClick={close} aria-label="关闭搜索">Esc</button>
      </header>
      <div className="find-tabs">{tabs.map(t=><button key={t} aria-pressed={t===tab}
        onClick={()=>{reset();switchTab(t);input.current?.focus()}}>{t}</button>)}
        <span role="status">{loading?'正在查找…':summary}</span>
      </div>
      {!!launch.length&&<div className="find-launch" aria-label="快捷启动">
        <small>快捷启动</small>{launch.map(it=><button key={it.id} title={it.title} disabled={busy} onClick={()=>void pick(it)}>
          <ResultIcon item={it}/><span>{it.title}</span>
        </button>)}
      </div>}
      <section id="quick-results" role="listbox" aria-label="搜索结果">
        {!rows.length&&!loading&&<div className="find-empty">
          <b>{q?'没有匹配的结果':'暂无记录'}</b>
          <p>{tab==='今日镜'?'试试笔记正文或日程名称':tab==='工具'?'试试蓝牙、混音或开机':'可查找 Windows 最近文件、桌面、下载和文档目录下的文件，以及已安装的应用。'}</p>
        </div>}
        {rows.map((item,i)=><div className="find-row" key={item.id}>
          <button id={'res-'+i} role="option" aria-selected={active===i} disabled={busy}
            title={item.title+' · '+item.detail} tabIndex={-1} onClick={()=>void pick(item)}>
            <ResultIcon item={item}/>
            <span className="find-copy"><b>{highlight(item.title,q)}</b>
              <small>{highlight(item.entry?shortFolder(item.detail):item.detail,q)}</small></span>
            <time>{item.entry&&!item.entry.open?'仅定位':item.hint}</time>
          </button>
          {item.entry?.reveal&&<button className="find-locate" title="打开所在文件夹  Ctrl + Enter"
            aria-label={'定位 '+item.title} disabled={busy} tabIndex={-1} onClick={()=>void pick(item,true)}>
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round">
              <path d="M2 16V4h6l2 2h7v3M2 16l2-7h15l-2 7z"/></svg>
          </button>}
        </div>)}
        {total>rows.length&&<button className="find-more" onClick={()=>more(limit+40)}>显示更多结果</button>}
      </section>
      <footer><span role="status">{error||notice||(busy?'正在打开…':'仅在本机查找')}</span>
        <span>{current?.entry?.reveal&&current.entry.open?'Ctrl + Enter 定位　':''}↑ ↓ 选择　Enter {current?.entry&&!current.entry.open?'定位':'打开'}</span></footer>
    </div>
  </dialog>
}
