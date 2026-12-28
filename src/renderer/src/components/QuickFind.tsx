import {memoMatch} from '../../../../shared/pilot'
import {useEffect,useMemo,useRef,useState} from 'react'
import type {Memo,TaskItem} from '../../../../shared/types'
import {asDraft,parseWhen} from '../../../../shared/agenda'
import type {DeskRequest} from '../../../../shared/brief'
import {api} from '../api'
import type {ViewKey} from './TopBar'

type Item={title:string;kind:string;hint?:string;run:()=>void}
type Props={go:(v:ViewKey)=>void;read:(id:string)=>void;plan:(r:DeskRequest)=>void;close:()=>void}
const pages:[ViewKey,string,string][]=[
  ['dashboard','今日概览','首页'],['memo','备忘录','收录 笔记'],['assistant','私人助理','日程 任务 记忆库'],
  ['report','日报与周报','用时 统计'],['inbox','提醒中心','稍后提醒'],['energy','轻能管家','电量'],
  ['control','采集管理','暂停'],['explore','资讯与搜索','热点'],['settings','设置','软件更新 天气']
]
export function QuickFind({go,read,plan,close}:Props){
  const panel=useRef<HTMLDialogElement>(null)
  const [text,write]=useState('')
  const [at,choose]=useState(0)
  const [notes,setNotes]=useState<Memo[]>([])
  const [tasks,setTasks]=useState<TaskItem[]>([])
  const [error,tell]=useState('')
  const [loading,wait]=useState(true)
  const q=text.trim().toLowerCase()
  useEffect(()=>{
    const el=panel.current!
    el.showModal()
    el.querySelector('input')?.focus()
    const hide=()=>{if(document.hidden)close()}
    document.addEventListener('visibilitychange',hide)
    return ()=>{el.close();document.removeEventListener('visibilitychange',hide)}
  },[])
  const searching=!!q
  useEffect(()=>{
    if(!searching){wait(true);tell('');setNotes([]);setTasks([]);return}
    let live=true
    const id=setTimeout(async()=>{
      const [m,t]=await Promise.allSettled([api.memosList(),api.agenda()])
      if(!live)return
      if(m.status==='fulfilled')setNotes(m.value)
      if(t.status==='fulfilled')setTasks(t.value.filter(t=>t.status==='open'&&t.source!=='zhiyuan'))
      if(m.status==='rejected'||t.status==='rejected')tell('部分本机数据无法读取，请重新打开搜索。')
      wait(false)
    },90)
    return ()=>{live=false;clearTimeout(id)}
  },[searching])
  const rows=useMemo(()=>{
    const results:Item[]=[]
    const words=q.split(/\s+/)
    const matches=(text:string)=>{const s=text.toLowerCase();return words.every(w=>s.includes(w))}
    if(q){
      for(const t of tasks){
        if(matches(t.title+' '+t.day+' '+(t.remindAt||'')))results.push({
          title:t.title,kind:'日程',hint:t.day+' '+(t.remindAt||'未定时'),
          run:()=>plan({drafts:[asDraft(t)],notice:'可核对或调整该安排，确认后才更新。'})})
        if(results.length>=12)break
      }
      for(const m of notes){
        if(matches(m.title+' '+m.body)||memoMatch(m,q))results.push({
          title:m.title||m.body.split('\n')[0].slice(0,64)||'无标题',kind:m.archived?'已归档':'备忘录',
          hint:new Date(m.updatedAt).toLocaleDateString('zh-CN'),run:()=>read(m.id)})
        if(results.length>=32)break
      }
    }
    for(const [id,title,extra] of pages)if(matches(title+' '+extra))results.push({title,kind:'页面',run:()=>go(id)})
    if(q&&!loading)results.push({title:'安排「'+text.trim()+'」',kind:'新建',hint:'先预览',
      run:()=>plan({drafts:[parseWhen(text.trim(),new Date())],notice:'核对日期和时间，确认后才加入日程。'})})
    return results
  },[notes,tasks,q,text,loading,go,read,plan])
  const active=Math.min(at,rows.length-1)
  useEffect(()=>{panel.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})},[active])
  function pick(i:number){const it=rows[i];if(it){close();it.run()}}
  return <dialog ref={panel} aria-label="全局搜索" className="quick-find" onCancel={close}
      onClick={e=>{if(e.target===panel.current)close()}}>
    <div>
      <header>
        <input placeholder="搜索备忘录、日程、页面，或输入新安排" maxLength={120} autoComplete="off" role="combobox"
          aria-label="全局搜索" aria-expanded={true} aria-controls="quick-results" aria-activedescendant={active>=0?'res-'+active:undefined}
          value={text} onChange={e=>{choose(0);write(e.target.value)}}
          onKeyDown={e=>{
            if(e.nativeEvent.isComposing)return
            if(e.key==='Enter'){e.preventDefault();pick(active)}
            if(rows.length&&['ArrowUp','ArrowDown'].includes(e.key)){
              e.preventDefault();choose((active+rows.length+(e.key==='ArrowDown'?1:-1))%rows.length)
            }
          }}/>
        <button onClick={close}>Esc</button>
      </header>
      <section id="quick-results" role="listbox">
        {rows.map((item,i)=><button key={i} id={'res-'+i} role="option" aria-selected={active===i}
          tabIndex={-1} onClick={()=>pick(i)}>
          <small>{item.kind}</small><span>{item.title}</span><time>{item.hint}</time>
        </button>)}
      </section>
      <footer>{error||(!q?'快速跳转':loading?'正在读取本机记录…':'仅搜索本机记录')}<span>↑ ↓ 选择　Enter 打开</span></footer>
    </div>
  </dialog>
}
