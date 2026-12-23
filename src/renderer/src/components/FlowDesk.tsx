import {useEffect,useRef,useState} from 'react'
import {stepNames,type ActionStep,type Prepared,type Receipt,type Routine,type Step} from '../../../../shared/workspace'
import {api} from '../api'

export type FlowSeed={steps:ActionStep[];answer?:string}
const templates:{title:string;steps:Step[]}[]=[
  {title:'准备开会',steps:['meeting','output']},
  {title:'下班前回顾',steps:['brief','output']}
]
const available:Step[]=['brief','meeting','output','file','folder','notepad','calculator','documents','downloads','desktop']
export function FlowDesk({active,seed}:{active:boolean;seed?:FlowSeed}){
  const [steps,set]=useState<ActionStep[]>([])
  const [answer,attach]=useState<string>()
  const [plans,list]=useState<Routine[]>([])
  const [title,name]=useState('')
  const [preview,show]=useState<Prepared>()
  const [receipt,finish]=useState<Receipt>()
  const [busy,work]=useState(false)
  const [message,hint]=useState('')
  const [confirm,ask]=useState('')
  const last=useRef<FlowSeed>(undefined)
  function change(next:ActionStep[]){
    set(next);show(undefined);finish(undefined);ask('');hint('')
    if(!next.some(s=>s.kind==='answer'))attach(undefined)
  }
  useEffect(()=>{
    if(!active)return
    void api.workspace('routines',undefined).then(list).catch(()=>hint('读取流程失败'))
    if(seed&&seed!==last.current){last.current=seed;change(seed.steps);attach(seed.answer);name('')}
  },[active,seed])
  async function run(f:()=>Promise<void>){
    if(busy)return
    work(true);hint('')
    try{await f()}catch(e){hint(String(e).split('Error: ').pop()!.slice(0,110))}
    finally{work(false)}
  }
  function add(kind:Step){
    void run(async()=>{
      const item=kind==='file'||kind==='folder'?await api.workspace('pick',kind):{kind,ref:undefined}
      if(!item)return
      if(steps.some(s=>s.kind===kind&&s.ref===item.ref))return hint('已添加此步骤。')
      change([...steps,item])
    })
  }
  function move(i:number,j:number){
    const copy=steps.slice()
    copy.splice(j,0,...copy.splice(i,1));change(copy)
  }
  return <div hidden={!active}><div className="aide-grid flow">
    <div className="aide-left">
      <section className="glass aide-main">
        <div className="aide-kicker">常用流程</div>
        <h2>这次要做什么？</h2>
        <div className="flow-options">{templates.map(t=><button key={t.title} disabled={busy}
          onClick={()=>{change(t.steps.map(kind=>({kind})));name('')}}><strong>{t.title}</strong>
          <small>{t.steps.map(k=>k==='output'?'打开文件':stepNames[k].replace('打开','')).join(' → ')}</small></button>)}</div>
        <h3>添加步骤</h3>
        <div className="desk-controls">{available.map(k=><button key={k} disabled={busy||steps.length>=8||(k==='output'&&!['answer','brief','meeting'].includes(steps.at(-1)?.kind??''))||(!['file','folder'].includes(k)&&steps.some(s=>s.kind===k))} onClick={()=>add(k)}>＋ {stepNames[k].replace(/^打开/,'')}</button>)}</div>
        <small>指定文档和文件夹需要你在系统窗口中选择。流程每次执行前都要确认。</small>
      </section>
      <section className="glass">
        <h2>我的流程 · {plans.length}</h2>
        {!plans.length&&<p>把常用步骤保存下来，下次可以直接载入。</p>}
        {plans.map(p=><div className="aide-row" key={p.id}>
          <button className="fact-item" disabled={busy} onClick={()=>{change(p.steps);name('')}}><strong>{p.title}</strong><small>{p.steps.map(s=>stepNames[s.kind]).join(' → ')}</small></button>
          <button disabled={busy} className="danger" onClick={()=>confirm!==p.id?ask(p.id):void run(async()=>{
            await api.workspace('remove',p.id);list(plans.filter(v=>v.id!==p.id));ask('')
          })}>{confirm===p.id?'确认删除':'删除'}</button>
          {confirm===p.id&&<button disabled={busy} onClick={()=>ask('')}>取消</button>}
        </div>)}
      </section>
    </div>
    <section className="glass aide-result">
      <div className="desk-line"><h2>{preview?'执行前核对':receipt?'执行结果':'本次操作'} · {steps.length} / 8</h2>
        {!!steps.length&&<button className="jump" disabled={busy} onClick={()=>{change([]);name('')}}>清空</button>}</div>
      {!steps.length&&<div className="memo-empty">选择一个常用流程，或逐步添加操作。可以先预览生成的文件内容。</div>}
      {steps.map((s,i)=>{
        const e=preview?.entries[i],r=receipt?.[i]
        return <article className="flow-step" key={i}>
          <div className="aide-row"><span><b>{i+1}</b>　{stepNames[s.kind]}</span>
            {!preview&&!receipt&&<><button disabled={busy||!i} aria-label="上移" onClick={()=>move(i,i-1)}>↑</button>
              <button disabled={busy||i===steps.length-1} aria-label="下移" onClick={()=>move(i,i+1)}>↓</button>
              <button disabled={busy} onClick={()=>change(steps.filter((_,j)=>i!==j))}>移除</button></>}</div>
          {(e?.path||s.label)&&<small>{e?.path||s.label}</small>}
          {e?.body&&<details open><summary>文件内容 · 明文 TXT</summary><p>{e.body}</p></details>}
          {r&&<p className={r.ok?'aide-status':'aide-warn'}>{r.message}</p>}
        </article>
      })}
      {!!steps.length&&!preview&&!receipt&&!answer&&<div className="aide-row"><input value={title} disabled={busy} maxLength={40} placeholder="给流程起名（可选）" onChange={e=>name(e.target.value)}/>
        <button className="save-routine" disabled={busy||!title.trim()} onClick={()=>void run(async()=>{
          const p=await api.workspace('preset',{id:'',title,steps})
          list([p,...plans]);name('');hint('已保存到「我的流程」')
        })}>保存为流程</button></div>}
      {message&&<div role="status" className="aide-status">{message}</div>}
      {preview?<><div className="aide-row"><small>本次预览 5 分钟内有效。失败时停止后续步骤。</small><button disabled={busy} onClick={()=>show(undefined)}>返回修改</button></div>
        <button className="primary aide-commit" disabled={busy} onClick={()=>void run(async()=>{
          try{finish(await api.workspace('execute',preview.token))}finally{show(undefined)}
        })}>{busy?'执行中…':'确认执行 '+steps.length+' 步'}</button></>:
        !!steps.length&&<button className="primary aide-commit flow-preview" disabled={busy} onClick={()=>void run(async()=>{
          finish(undefined);show(await api.workspace('prepare',{steps,answer}))
        })}>{receipt?'重新预览':'预览操作'}</button>}
    </section>
  </div></div>
}
