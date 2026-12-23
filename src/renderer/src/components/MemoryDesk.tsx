import {useEffect,useState,useRef} from 'react'
import {kinds,type Fact,type Kind,type Turn} from '../../../../shared/workspace'
import {api} from '../api'
type Props={active:boolean;seed?:{q:string};read:(id:string)=>void;showDay:(date:string)=>void;report:(date:string)=>void;send:(text:string)=>void}
const blank=():Fact=>({id:'',type:'偏好',title:'',body:'',updated:0})
const types:Fact['type'][]=['偏好','项目','人物','约定','结论']
const failure=(e:unknown)=>String(e).split('Error: ').pop()!.slice(0,100)
export function MemoryDesk({active,seed,read,showDay,report,send}:Props){
  const [facts,load]=useState<Fact[]>([])
  const [entry,edit]=useState<Fact>()
  const [confirm,ask]=useState(false)
  const [q,write]=useState('')
  const [kind,choose]=useState<Kind|'all'>('all')
  const [period,range]=useState<0|7|30>(0)
  const [history,turns]=useState<Turn[]>([])
  const [busy,wait]=useState(false)
  const [error,hint]=useState('')
  const [filter,search]=useState('')
  const [follow,link]=useState(true)
  const [direct,verbatim]=useState(false)
  const current=history[0]
  const input=useRef<HTMLTextAreaElement>(null)
  const previous=useRef<Props['seed']>(undefined)
  const startEdit=(f:Fact)=>{edit(f);ask(false);hint('')}
  useEffect(()=>{
    if(!active)return
    void api.workspace('facts',undefined).then(load).catch(()=>hint('读取记忆失败'))
    if(seed&&seed!==previous.current){
      previous.current=seed
      if(/^记住/.test(seed.q)){
        const body=seed.q.replace(/^记住[：:，,\s]*/,'')
        startEdit({...blank(),title:body.slice(0,20),body})
      }else{write(seed.q);turns([]);choose('all');range(0)}
    }
  },[active,seed])
  const list=facts.filter(f=>(f.title+f.type+f.body).toLowerCase().includes(filter.toLowerCase()))
  const clear=()=>{turns([]);link(true);write('');hint('')}
  async function run(){
    if(!q.trim()||busy)return
    wait(true);hint('')
    try{
      const result=await api.workspace('recall',{query:q,period,kind,direct,
        previous:follow?history.slice(0,3).reverse().map(t=>({q:t.question,ids:t.hits.map(h=>h.kind+':'+h.id)})):[]})
      turns([result,...(follow?history:[])].slice(0,6));write('');link(true)
    }catch(e){hint(failure(e))}
    finally{wait(false)}
  }
  async function save(remove=false){
    if(!entry||busy)return
    wait(true)
    try{
      if(remove){
        await api.workspace('forget',entry.id)
        load(facts.filter(m=>m.id!==entry.id));clear()
      }else{
        const f=await api.workspace('remember',entry)
        load([f,...facts.filter(m=>m.id!==f.id)])
        if(entry.id)clear()
      }
      edit(undefined);ask(false);search('');hint(remove?'已删除这条长期记忆。':'已保存到长期记忆。')
    }catch(e){hint(failure(e))}
    finally{wait(false)}
  }
  return <div hidden={!active}><div className="aide-grid memory">
    <div className="aide-left">
      <section className="glass aide-main">
        <h2>想找回哪件事？</h2>
        <div className="desk-controls">
          <select aria-label="检索来源" value={kind} onChange={e=>{choose(e.target.value as Kind|'all');turns([])}} disabled={busy}>
            <option value="all">全部来源</option>{Object.entries(kinds).map(([k,v])=><option key={k} value={k}>{v}</option>)}
          </select>
          <select aria-label="资料时间" value={period} disabled={busy} onChange={e=>{range(Number(e.target.value) as 0|7|30);turns([])}}>
            <option value="0">不限日期</option><option value="7">近 7 天</option><option value="30">近 30 天</option>
          </select>
          <label><input type="checkbox" checked={direct} disabled={busy} onChange={e=>verbatim(e.target.checked)}/> 仅查原文</label>
        </div>
        <textarea ref={input} aria-label="记忆库问题" disabled={busy} maxLength={800} value={q} onChange={e=>write(e.target.value)}
          onKeyDown={e=>{if(e.ctrlKey&&e.key==='Enter'&&!e.nativeEvent.isComposing)void run()}}
          placeholder={current?'继续追问，例如「那哪些还没做完？」':'例如「上次评审有哪些决定？与原来的约定有冲突吗？」'}/>
        <div className="aide-row"><small>{current?'参考本次会话的相关来源':'联查长期记忆、笔记、任务和历史日报'}</small>
          {current&&<button className="jump" disabled={busy} onClick={clear}>新话题</button>}
          <button className="primary aide-run" disabled={busy||!q.trim()} onClick={()=>void run()}>{busy?'处理中…':direct?'检索':current?'继续追问':'查找并总结'}</button></div>
        {error&&<div role="status" className="aide-status">{error}</div>}
      </section>
      {history.map((t,n)=>n?<details key={n} className="glass aide-result"><summary>{t.question}</summary><p>{t.answer}</p>
        {t.hits.map((h,i)=><small key={i}>[{i+1}] {h.title}　</small>)}</details>:
        <section className="glass aide-result" key={n}>
          <small>{t.ai?'本机 AI 答复':'检索结果'} · {t.hits.length} 条来源</small><h2>{t.question}</h2><p>{t.answer}</p>
          {!!t.hits.length&&<div className="desk-controls">
            <button disabled={busy} onClick={()=>startEdit({...blank(),type:'结论',title:t.question.slice(0,100),
              body:(t.ai?t.answer+'\n\n'+t.hits.map((h,i)=>'['+(i+1)+'] '+h.title).join('\n'):t.hits[0].excerpt).slice(0,4000)})}>记住结论</button>
            <button disabled={busy} onClick={()=>send(t.question+'\n\n'+t.answer+'\n\n'+t.hits.map((h,i)=>'['+(i+1)+'] '+h.day+' '+h.title+(t.ai?'':'\n'+h.excerpt)).join('\n'))}>导出到电脑</button>
          </div>}
          {t.hits.map((h,i)=><details key={i} open={!t.ai}><summary>[{i+1}] {h.title}　<small>{kinds[h.kind]} · {h.day}</small></summary>
            <p>{h.excerpt}</p>
            {h.kind==='memo'?<button onClick={()=>read(h.id)}>查看原笔记</button>:h.kind==='report'?<button onClick={()=>report(h.day)}>查看日报</button>:
              h.kind==='task'?<button onClick={()=>showDay(h.day)}>查看当天日程</button>:<button onClick={()=>{const f=facts.find(r=>r.id===h.id);if(f)startEdit(f)}}>查看记忆</button>}
          </details>)}
        </section>)}
    </div>
    <section className="glass memory-list">
      <div className="desk-line"><h2>长期记忆 · {facts.length}</h2><button className="primary fact-new" disabled={busy} onClick={()=>startEdit(blank())}>＋ 记一条</button></div>
      {entry?<div className="fact-form">
        <select aria-label="记忆分类" value={entry.type} onChange={e=>edit({...entry,type:e.target.value as Fact['type']})}>{types.map(v=><option key={v}>{v}</option>)}</select>
        <input aria-label="记忆标题" maxLength={100} placeholder="例如 · 周报交付偏好" value={entry.title} onChange={e=>edit({...entry,title:e.target.value})}/>
        <textarea aria-label="记忆内容" value={entry.body} maxLength={4000} placeholder="希望助理记住什么？" onChange={e=>edit({...entry,body:e.target.value})}/>
        <div className="desk-controls"><button className="primary" disabled={busy||!entry.title.trim()||!entry.body.trim()} onClick={()=>void save()}>保存记忆</button>
          <button disabled={busy} onClick={()=>edit(undefined)}>取消</button>{entry.id&&<button className="danger" disabled={busy} onClick={()=>confirm?void save(true):ask(true)}>{confirm?'确认永久删除':'忘记这条'}</button>}</div>
      </div>:<>
        <input type="search" value={filter} onChange={e=>search(e.target.value)} placeholder="筛选人物、项目、约定或偏好" aria-label="筛选长期记忆"/>
        {!list.length&&<div className="memo-empty">{filter?'没有匹配项':'在这里记录长期约定和个人偏好。问答只保留在当前窗口，保存的记忆会跨天保留。'}</div>}
        {list.map(f=><button key={f.id} className="fact-item" onClick={()=>startEdit(f)}><small>{f.type}　{dateKeyOf(f.updated)}</small>
          <strong>{f.title}</strong><span>{f.body.slice(0,105)}</span></button>)}
      </>}
    </section>
  </div></div>
}
const dateKeyOf=(ts:number)=>new Date(ts).toLocaleDateString('zh-CN')
