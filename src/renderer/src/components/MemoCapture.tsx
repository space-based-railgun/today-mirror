import { useEffect, useRef, useState } from 'react'
import type { Memo, MemoSource } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'

const names={text:'粘贴文字',browser:'今日网页',clipboard:'剪贴板摘要'}
const allNames={...names,agent:'外部 Agent',app:'应用窗口',file:'文件变动',screen:'OCR 摘要',system:'系统异常',chat:'聊天导入'}
export function origin(m:Memo) {
  const c=m.capture
  if(!c)return ''
  return (c.ai?'AI · ':'')+(c.repeats?'出现 '+c.repeats+' 次 · ':'')+c.category+' · '+allNames[c.source]+' · '+
    new Date(c.ts).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
}

type Props={close:()=>void;accept:(items:Memo[])=>void}
export function MemoCapture({close,accept}:Props){
  const {snap,refresh}=useApp()
  const dlg=useRef<HTMLDialogElement>(null)
  const [source,choose]=useState<MemoSource>('text')
  const [text,write]=useState('')
  const [items,show]=useState<Memo[]>([])
  const [selected,check]=useState<string[]>([])
  const [message,hint]=useState('')
  const [busy,setBusy]=useState('')
  const [status,modelStatus]=useState('检测中')
  const ai=snap?.config.ai
  const enabled=!!ai?.enabled && !!ai.model?.trim() && !/cloud|https?:|@/i.test(ai.model)
  const auto=!!snap?.config.memoAutoBrowser
  const allowed=(k:MemoSource)=>k==='text'||(snap?.privacy.state==='on'&&snap.privacy.collectorStates?.[k]==='on')
  const canScan=source==='text'?!!text.trim():allowed(source)
  useEffect(()=>{
    const el=dlg.current!
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    if(!enabled){modelStatus('未启用');return}
    let live=true
    void api.aiStatus().then(s=>{if(live)modelStatus(!s.ok?'未启动':s.models.some(m=>m===ai?.model||m===ai?.model+':latest')?'已就绪':'未找到模型')})
      .catch(()=>{if(live)modelStatus('未启动')})
    return ()=>{live=false}
  },[ai?.model,enabled])

  function reset(){show([]);check([]);hint('')}
  async function scan(){
    reset()
    setBusy('正在整理…')
    try{
      const result=await api.memoScan(source,source==='text'?text:'')
      show(result.items)
      check(result.items.map(m=>m.id))
      hint(result.message)
      if(result.offline && !(await api.aiStatus()).ok)modelStatus('未启动')
    }catch{hint('暂时无法读取素材，请重试。')}
    finally{setBusy('')}
  }
  async function start(){
    setBusy('正在启动…')
    try{
      if(!await api.memoStart())throw Error()
      const st=await api.aiStatus()
      modelStatus(st.models.some(m=>m===ai?.model||m===ai?.model+':latest')?'已就绪':'未找到模型')
      reset()
    }catch{hint('启动失败，请检查本机 Ollama 是否安装。')}
    finally{setBusy('')}
  }
  async function collect(){
    setBusy('保存中…')
    const keep=items.filter(m=>selected.includes(m.id))
    const results=await Promise.allSettled(keep.map(m=>api.memosSave(m,true)))
    const done=keep.filter((_,i)=>results[i].status==='fulfilled')
    if(done.length)accept(done)
    setBusy('')
    if(done.length===keep.length){close();return}
    show(keep.filter((_,i)=>results[i].status==='rejected'))
    check(keep.filter((_,i)=>results[i].status==='rejected').map(m=>m.id))
    hint('有内容未能保存，请重试。')
  }
  async function toggle(){
    setBusy('更新中…')
    try{await api.setGeneral({memoAutoBrowser:!auto});await refresh()}
    catch{hint('自动收录设置未保存。')}
    finally{setBusy('')}
  }
  return <dialog ref={dlg} className="capture" aria-label="AI 智能收录"
    onCancel={e=>{e.preventDefault();if(busy!=='保存中…')close()}}>
    <header><h2>AI 智能收录</h2>
      <button disabled={busy==='保存中…'} aria-label="关闭智能收录" onClick={close}>关闭</button>
    </header>
    <div className="capture-scroll">
      <div className="capture-model"><span>{enabled?ai?.model:'本机模型'} · {status}</span>
        {status==='未启动' && <button disabled={!!busy} onClick={()=>void start()}>启动本机 Ollama</button>}
        {status==='未启动'?<small>未启动时可用规则预览</small>:status==='未启用'||status==='未找到模型'?<small>可在设置中配置本机 Ollama 模型</small>:<small>仅在本机处理</small>}
      </div>
      <div className="memo-tabs">{(Object.keys(names) as MemoSource[]).map(k=>
        <button key={k} aria-pressed={source===k} disabled={!!busy} onClick={()=>{choose(k);reset()}}>{names[k]}</button>)}</div>
      {source==='text'?<textarea aria-label="待整理文字" value={text} maxLength={4000} disabled={!!busy}
        onChange={e=>{write(e.target.value);reset()}} placeholder="粘贴会议纪要、灵感或资料。用空行分隔多条内容，最多 4,000 字符。"/>:
        <div className="capture-explain">{!allowed(source)?'当前来源未开启或已暂停，请检查采集管理中的授权。':
          source==='browser'?'只整理今天已采集的网页标题，不读取网址或网页正文。':'只整理今天已授权采集的剪贴板摘要，可能有截断。不会读取当前剪贴板。'}</div>}
      <div className="capture-line"><small>跳过重复和识别出的敏感片段，每次最多 5 条。</small>
        <button className="primary" disabled={!!busy||!canScan} onClick={()=>void scan()}>{busy||'开始整理'}</button>
      </div>
      {message && <div role="status" className="capture-hint">{message}</div>}
      {items.map((m,i)=><div key={m.id} className="capture-row">
        <input type="checkbox" aria-label={'选择第'+(i+1)+'条'} checked={selected.includes(m.id)} disabled={!!busy}
          onChange={e=>check(e.target.checked?[...selected,m.id]:selected.filter(id=>id!==m.id))}/>
        <div><small>{origin(m)}</small>
          <input value={m.title} aria-label={'第'+(i+1)+'条标题'} maxLength={160} disabled={!!busy} onChange={e=>show(items.map(x=>x===m?{...m,title:e.target.value}:x))}/>
          <p>{m.body}</p>
        </div>
      </div>)}
    </div>
    <footer>
      {snap?.config.memoAutoTasks?<small>后台任务筛选已开启，详情见「自动收录 / Agent」。</small>:<label><input type="checkbox" checked={auto} disabled={!!busy||(!auto&&(!enabled||!allowed('browser')))} onChange={()=>void toggle()}/>
        进入备忘录时自动收录今日网页标题
        <small>{!allowed('browser')?'请先在采集管理中开启浏览器历史。':'仅在本机 AI 可用时直接保存，跨天保留。'}</small></label>}
      <button className="primary" disabled={!!busy||!selected.length||!allowed(source)} onClick={()=>void collect()}>收录所选 {selected.length} 条</button>
    </footer>
  </dialog>
}
