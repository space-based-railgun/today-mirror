import {memoMatch,related} from '../../../../shared/pilot'
import {useMemo as useRelated} from 'react'
import { dateKey } from '../../../../shared/usage'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Memo, MemoReminder } from '../../../../shared/types'
import { describeNextAt, describeRepeat } from '../../../../shared/recurrence'
import { api } from '../api'
import { useApp } from '../state'
import { MemoCapture, origin } from '../components/MemoCapture'
import { AutomationPanel } from '../components/AutomationPanel'
import { MemoReminderPanel } from '../components/MemoReminderPanel'
import '../styles/memo.css'

const blank = (): Memo => ({
  id: crypto.randomUUID(), title: '', body: '', updatedAt: Date.now(), pinned: false, archived: false
})
const heading = (m: Memo) => m.title.trim() || m.body.trim().split('\n',1)[0].slice(0,80)
const order = (a: Memo, b: Memo) => Number(b.pinned)-Number(a.pinned) || b.updatedAt-a.updatedAt
const when = (time: number) => {
  const d = new Date(time)
  return d.toDateString()===new Date().toDateString()
    ? d.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
    : d.toLocaleDateString('zh-CN',{month:'short',day:'numeric',year:d.getFullYear()===new Date().getFullYear()?undefined:'numeric'})
}

type Props = {visible:boolean; openTasks:()=>void;target?:string;plan:(id:string,title:string)=>void}
type Panel = 'task'|'added'|'delete'|'reminder'|null

export function MemoPage({visible,openTasks,target,plan}:Props) {
  const {snap,refreshReminders}=useApp()
  const [capturing,capture]=useState(false)
  const [automation,configure]=useState(false)
  const [pending,onlyPending]=useState(false)
  const [linked,setLinked]=useState(new Set<string>())
  const [notice,notify]=useState('')
  const entered=useRef(false)
  const [notes,setNotes] = useState<Memo[]>([])
  const [draft,setDraft] = useState(blank)
  const [ready,setReady] = useState(false)
  const [loadError,setLoadError] = useState(false)
  const [query,search] = useState('')
  const [archive,setArchive] = useState(false)
  const [panel,setPanel] = useState<Panel>(null)
  const [task,setTask] = useState('')
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [status,setStatus] = useState<Record<string,'saving'|'error'>>({})
  const latest = useRef(new Map<string,Memo>())
  const title = useRef<HTMLInputElement>(null)
  const body = useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    if(!ready)return
    let alive=true
    let timer:ReturnType<typeof setTimeout>
    const sync=()=>{
      clearTimeout(timer)
      timer=setTimeout(()=>void api.memosList().then(all=>{
        if(!alive)return
        setLinked(prev=>new Set([...prev,...all.filter(m=>m.capture?.category==='待确认任务'&&!m.capture.candidate).map(m=>m.id)]))
        setNotes(prev=>{
          const ids=new Set(prev.map(m=>m.id))
          const captures=new Map(all.map(m=>[m.id,m.capture]))
          const alarms=new Map(all.map(m=>[m.id,m.reminder]))
          return [...prev.map(m=>({...m,capture:latest.current.has(m.id)?m.capture:captures.get(m.id)??m.capture,reminder:alarms.get(m.id)})),...all.filter(m=>!ids.has(m.id))].sort(order)
        })
        setDraft(prev=>({...prev,reminder:all.find(m=>m.id===prev.id)?.reminder}))
      }).catch(()=>notify('更新失败，请重试')),160)
    }
    if(visible){
      sync()
      void api.agenda().then(rows=>{if(alive)setLinked(prev=>new Set([...prev,...rows.map(t=>t.memoId??'')]))}).catch(()=>{})
    }
    const changes=api.onReminders(item=>{if(item?.memoId&&visible)sync()})
    const off=api.onMemoIncoming(sync)
    return ()=>{alive=false;changes();off();clearTimeout(timer)}
  },[ready,visible])
  useEffect(()=>{
    if(!visible||!target||!ready)return
    const note=notes.find(m=>m.id===target)
    if(!note){
      let active=true
      void api.memosList().then(all=>{
        if(!active)return
        const item=all.find(m=>m.id===target)
        if(!item){notify('原笔记已删除');return}
        setNotes(prev=>prev.some(m=>m.id===target)?prev:[item,...prev].sort(order))
        search('');onlyPending(false);setArchive(item.archived);select(item)
      }).catch(()=>{if(active)notify('打开笔记失败')})
      return ()=>{active=false}
    }
    search('');onlyPending(false);setArchive(note.archived);select(note)
  },[visible,target,ready])

  useEffect(()=>{
    if(!visible){entered.current=false;return}
    if(!ready||entered.current)return
    entered.current=true
    if(snap?.config.memoAutoTasks||!snap?.config.memoAutoBrowser||snap.privacy.collectorStates?.browser!=='on')return
    notify('正在整理今日网页标题…')
    void api.memoScan('browser','',true).then(r=>{
      if(r.items.length)setNotes(prev=>[...r.items,...prev].sort(order))
      notify(r.message)
    }).catch(()=>notify('自动收录失败，可打开智能收录重试。'))
  },[visible,ready,snap])

  const create=useCallback(()=>{
    onlyPending(false)
    search('')
    setArchive(false)
    select(blank())
    requestAnimationFrame(()=>title.current?.focus())
  },[])

  useEffect(()=>{
    if(!visible || !ready || busy || capturing||automation)return
    const shortcut=(e: KeyboardEvent)=>{
      if(e.ctrlKey && !e.altKey && !e.isComposing && e.key.toLowerCase()==='n'){
        e.preventDefault()
        if(!e.repeat)create()
      }
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[visible,ready,busy,create,capturing,automation])

  useEffect(()=>{
    if(!visible || ready || loadError) return
    let live=true
    void api.memosList().then(items=>{
      if(!live)return
      setNotes(items)
      const first=items.find(m=>!m.archived)
      setDraft(first ?? blank())
      if(!first)requestAnimationFrame(()=>title.current?.focus())
      setReady(true)
    }).catch(()=>{if(live)setLoadError(true)})
    return ()=>{live=false}
  },[visible,ready,loadError])

  const links=useRelated(()=>visible&&!archive&&!pending&&!query?related(draft,notes):[],[visible,archive,pending,query,draft,notes])
  if(!visible)return null
  if(!ready)return <div className="view-scroll"><div className="desk">
    <div className="page-heading"><h1>备忘录</h1></div>
    {loadError?<div role="alert">读取失败，原有内容已保留。 <button onClick={()=>setLoadError(false)}>重试</button></div>:'正在打开备忘录…'}
  </div></div>

  const candidate=(m:Memo)=>!!m.capture?.candidate&&!m.archived&&!linked.has(m.id)
  const filter = (archived:boolean, text:string,waiting=pending) => {
    const q=text.trim().toLowerCase()
    return notes.filter(m=>m.archived===archived && (!waiting||candidate(m)) && (!q ||
      memoMatch(m,q)||origin(m).toLowerCase().includes(q)))
  }
  const rows=filter(archive,query)
  const saved=notes.some(m=>m.id===draft.id)
  const showEditor=!pending&&!archive && !query.trim() || rows.some(m=>m.id===draft.id)
  const failed=notes.find(m=>status[m.id]==='error')
  const activeCount=notes.filter(m=>!m.archived).length

  function select(m: Memo) {
    setDraft(m)
    setPanel(null)
    setError('')
  }
  function browse(archived:boolean,text:string,waiting=pending) {
    onlyPending(waiting)
    search(text)
    setArchive(archived)
    const next=filter(archived,text,waiting)
    select(next.find(m=>m.id===draft.id) ?? next[0] ?? blank())
  }
  function save(m:Memo, immediate=false) {
    latest.current.set(m.id,m)
    setStatus(prev=>({...prev,[m.id]:'saving'}))
    const finish=(ok:boolean)=>{
      if(latest.current.get(m.id)!==m)return
      latest.current.delete(m.id)
      setStatus(prev=>{
        const next={...prev}
        if(ok)delete next[m.id]
        else next[m.id]='error'
        return next
      })
    }
    void api.memosSave(m,immediate).then(()=>finish(true),()=>finish(false))
  }
  function edit(patch:Partial<Memo>,immediate=false) {
    const next={...draft,...patch,updatedAt:Date.now()}
    if(!saved && !heading(next)){setDraft(next);return}
    if(query)search('')
    setDraft(next)
    setNotes(prev=>[next,...prev.filter(m=>m.id!==next.id)].sort(order))
    save(next,immediate)
    if(next.archived!==archive)select(rows.find(m=>m.id!==next.id)??blank())
  }
  async function saveReminder(reminder?: MemoReminder) {
    if(busy||!saved)return
    setBusy(true)
    try{
      const actual=await api.workspace('alarm',{id:draft.id,reminder:reminder??null})
      const patch=(m:Memo)=>m.id===draft.id?{...m,reminder:actual??undefined}:m
      setDraft(patch);setNotes(prev=>prev.map(patch));setPanel(null);setError('')
      void refreshReminders()
      notify(actual?'下次提醒 · '+describeNextAt(actual.nextAt)+' · '+describeRepeat(actual.repeat):'已关闭该备忘录的提醒')
    }catch{setError('保存失败，请检查日期与时间后重试。')}
    finally{setBusy(false)}
  }
  async function remove() {
    setBusy(true)
    try {
      if(!await api.memosDelete(draft.id))throw Error()
      setNotes(prev=>prev.filter(m=>m.id!==draft.id))
      select(rows.find(m=>m.id!==draft.id)??blank())
    }catch{setError('删除失败，请稍后再试。')}
    finally{setBusy(false)}
  }
  async function addTask() {
    if(!task.trim()||busy)return
    setBusy(true)
    try{
      if(candidate(draft)){
        await api.schedule([{title:task.trim(),day:dateKey(new Date()),hm:'',lead:0,minutes:30,memoId:draft.id}])
        setLinked(prev=>new Set([...prev,draft.id]))
        onlyPending(false)
      }else if(await api.tasksAdd(task.trim())<=0)throw Error()
      setPanel('added')
      setError('')
    }catch{setError('添加失败，请稍后再试。')}
    finally{setBusy(false)}
  }

  return <div className="view-scroll"><div className="desk memo-page" onKeyDown={e=>{
    if(!e.ctrlKey || e.nativeEvent.isComposing || busy || capturing||automation)return
    if(e.key.toLowerCase()==='s'){
      e.preventDefault()
      if(saved && !archive)save(draft,true)
    }
  }}>
    <header className="page-heading"><h1>备忘录</h1><span>本机加密保存 · 跨天保留</span>
      <button className="auto-settings" aria-pressed={!!snap?.config.memoAutoTasks} onClick={()=>configure(true)}>自动收录{snap?.config.memoAutoTasks?' · 开':' · 关'}　/　Agent</button>
      <button className="memo-ai" disabled={busy} onClick={()=>{capture(true);notify('')}}>✦ AI 智能收录</button>
      <button className="primary memo-new" disabled={busy} onClick={create}>＋ 新建备忘录</button>
    </header>
    {automation&&<AutomationPanel close={()=>configure(false)}/>}
    {capturing && <MemoCapture close={()=>capture(false)} accept={items=>{
      onlyPending(false);search('');setArchive(false);setNotes(prev=>[...items,...prev].sort(order))
      select(items[0]);notify('已收录 '+items.length+' 条备忘录')
    }}/>}
    {notice && <div className="capture-notice" role="status">{notice}<button onClick={()=>notify('')}>关闭</button></div>}
    {failed && <div className="memo-alert" role="alert">有备忘录未能保存，请在退出前重试。
      <button onClick={()=>save(failed,true)}>重新保存</button></div>}
    <div className="memo-layout">
      <aside className="glass memo-list">
        <input type="search" aria-label="搜索备忘录" placeholder="搜索内容，或问「上周记了什么」" value={query} disabled={busy}
          onChange={e=>browse(archive,e.target.value)}/>
        <div className="memo-tabs">
          <button aria-pressed={!archive&&!pending} disabled={busy} onClick={()=>browse(false,'',false)}>全部 {activeCount}</button>
          <button aria-pressed={pending} disabled={busy} onClick={()=>browse(false,'',true)}>待确认 {notes.filter(candidate).length}</button>
          <button aria-pressed={archive} disabled={busy} onClick={()=>browse(true,'',false)}>归档 {notes.length-activeCount}</button>
        </div>
        <div className="memo-items">
          {!rows.length && <div className="memo-empty">{query.trim()?'没有匹配的备忘录':pending?'暂无待确认任务':archive?'暂无归档':'写下第一条备忘录，内容会自动保存。'}</div>}
          {rows.map(m=><button key={m.id} className="memo-item" disabled={busy} aria-current={m.id===draft.id} onClick={()=>select(m)}>
            <strong>{m.pinned && !archive && <em>置顶</em>}{m.reminder && !m.archived && <em className="memo-tag" title={describeRepeat(m.reminder.repeat, m.reminder.hm)}>⏰ {describeNextAt(m.reminder.snoozeUntil ?? m.reminder.nextAt)}</em>}{m.capture && <em className="memo-tag">{m.capture.category}</em>}{heading(m)||'无标题'}</strong>
            <small><time>{when(m.updatedAt)}</time>{(m.title.trim()?m.body:m.body.trim().split('\n').slice(1).join(' ')).trim().slice(0,100)||'暂无正文'}</small>
          </button>)}
        </div>
      </aside>
      <section className="glass memo-paper">
        {!showEditor?<div className="memo-empty">{query.trim()?'试试其他关键词':pending?'暂时没有需要确认的任务。':'归档的备忘录可以随时恢复。'}</div>:<>
          <div className="memo-actions">
            <small role="status">{archive?'已归档 · 只读':status[draft.id]==='error'?'保存失败':status[draft.id]==='saving'?'保存中…':saved?'已保存 · '+when(draft.updatedAt):'输入后自动保存'}</small>
            {archive?<><button disabled={busy} onClick={()=>edit({archived:false},true)}>恢复</button>
              <button className="danger" disabled={busy || !!status[draft.id]} onClick={()=>setPanel('delete')}>永久删除</button></>:<>
              <button disabled={!saved||busy} aria-pressed={draft.pinned} onClick={()=>edit({pinned:!draft.pinned},true)}>{draft.pinned?'取消置顶':'置顶'}</button>
              <button disabled={!saved||busy||!!status[draft.id]} aria-pressed={!!draft.reminder} onClick={()=>{notify('');setPanel(panel==='reminder'?null:'reminder')}}>
                {draft.reminder?'⏰ '+describeRepeat(draft.reminder.repeat,draft.reminder.hm):'设置提醒'}</button>
              <button disabled={!saved||busy} onClick={()=>edit({archived:true},true)}>归档</button>
              <button className="memo-ai" disabled={!saved||busy||!!status[draft.id]} onClick={()=>plan(draft.id,heading(draft))}>提取安排</button>
              <button className="primary" disabled={!heading(draft)||busy} onClick={()=>{
                setTask((body.current?.value.substring(body.current.selectionStart,body.current.selectionEnd).trim()||heading(draft)).replace(/\s+/g,' ').slice(0,120))
                setPanel('task');setError('')
              }}>转为任务</button>
            </>}
          </div>
          {!!links.length&&<div className="note-links"><small>相关笔记</small>{links.map(({note,score})=><button key={note.id} title={note.body.slice(0,128)} onClick={()=>select(note)}>{score>=0.75?'相似 · ':''}{heading(note)}</button>)}</div>}
          {draft.capture && <small className="memo-origin">{origin(draft)}{linked.has(draft.id)?' · 已转任务':''}</small>}
          {!archive && draft.reminder && panel!=='reminder' && <small className="memo-origin memo-reminder-hint">
            ⏰ {describeRepeat(draft.reminder.repeat, draft.reminder.hm)} · 下次 {describeNextAt(draft.reminder.snoozeUntil ?? draft.reminder.nextAt)}
            <button onClick={()=>setPanel('reminder')}>修改</button>
          </small>}
          {!archive && panel==='reminder' && <MemoReminderPanel memo={draft} save={saveReminder} close={()=>setPanel(null)}/>}
          {candidate(draft)&&<div className="memo-inline">确认后才加入日程。<button onClick={()=>{edit({capture:{...draft.capture!,candidate:false,category:'资料'}},true);onlyPending(false)}}>仅留作笔记</button></div>}
          {panel==='task' && <form className="memo-inline" onSubmit={e=>{e.preventDefault();void addTask()}}>
            <input autoFocus aria-label="任务标题" maxLength={120} value={task} disabled={busy} onChange={e=>setTask(e.target.value)}/>
            <button type="submit" className="primary" disabled={busy||!task.trim()}>添加到今日任务</button>
            <button type="button" disabled={busy} onClick={()=>{setPanel(null);setError('')}}>取消</button>
          </form>}
          {panel==='added' && <div className="memo-inline" role="status">已添加到今日任务 <button onClick={openTasks}>查看任务 →</button></div>}
          {panel==='delete' && <div className="memo-inline">永久删除这条备忘录？删除后无法恢复。
            <button disabled={busy} onClick={()=>{setPanel(null);setError('')}}>取消</button>
            <button disabled={busy} className="danger" onClick={()=>void remove()}>确认删除</button></div>}
          {error && <div role="alert">{error}</div>}
          <input className="memo-title" aria-label="备忘录标题" key={draft.id+'-title'} ref={title} value={draft.title} maxLength={160}
            placeholder="标题" readOnly={archive} onChange={e=>edit({title:e.target.value})}
            onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)body.current?.focus()}}/>
          <textarea key={draft.id} ref={body} aria-label="备忘录正文" placeholder="记下想法、会议要点或待办事项…" maxLength={100000} readOnly={archive}
            value={draft.body} onChange={e=>edit({body:e.target.value})}/>
          <footer><small>{archive?'恢复后可继续编辑':'选中正文后，可将选中内容转为任务'}</small><small>{draft.body.length.toLocaleString()} 字符</small></footer>
        </>}
      </section>
    </div>
  </div></div>
}
