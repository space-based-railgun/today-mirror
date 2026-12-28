import {useEffect,useRef,useState} from 'react'
import {api} from '../api'
import {useApp} from '../state'
import type {WorkspaceCommands} from '../../../../shared/workspace'

type Channel=WorkspaceCommands['capture']
const names:Record<string,string>={app:'应用窗口',file:'文件变动',browser:'网页标题',system:'系统异常',clipboard:'剪贴板摘要',screen:'屏幕 OCR',chat:'导入聊天'}
export function AutomationPanel({close}:{close:()=>void}){
  const {snap,refresh}=useApp()
  const ref=useRef<HTMLDialogElement>(null)
  const [state,update]=useState<Channel[1]>()
  const [key,reveal]=useState('')
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  const [confirm,ask]=useState<'disable'|'rotate'>()
  const on=!!snap?.config.memoAutoTasks
  async function command(op:Channel[0]){
    wait(true);fail('')
    try{
      const next=await api.workspace('capture',op)
      update(next);ask(undefined)
      if(op!=='scan')reveal(next.key??'')
    }catch{fail('设置未完成，请重试。')}
    finally{wait(false)}
  }
  useEffect(()=>{
    const el=ref.current!
    el.showModal()
    let live=true
    const pull=()=>void api.workspace('capture','status').then(s=>{if(live)update(s)}).catch(()=>fail('无法读取状态'))
    pull()
    const timer=setInterval(pull,5000)
    return ()=>{live=false;clearInterval(timer);el.close()}
  },[])
  return <dialog className="capture auto-dialog" ref={ref} onCancel={close}>
    <header><h2>自动收录与 Agent</h2><button onClick={close}>关闭</button></header>
    <div className="capture-scroll">
      <div className="capture-line"><h2>后台发现待办</h2>
        <button className="primary auto-toggle" disabled={busy} aria-pressed={on} onClick={async()=>{
          try{await api.setGeneral({memoAutoTasks:!on});await refresh();await command('status')}catch{fail('设置失败')}
        }}>{on?'已开启 · 点击暂停':'开启自动收录'}</button></div>
      <label className="set-row"><input type="checkbox" disabled={!on||busy} checked={!!snap?.config.captureIdeas} onChange={async e=>{
        await api.setGeneral({captureIdeas:e.target.checked});await refresh()
      }}/>额外收录标有「灵感」「想法」「约定」的授权摘要，长期保存为笔记</label>
      <p>今日镜运行时每 10 分钟检查当天已授权的摘要。仅有线索时才调用本机模型，模型不可用时按规则筛选明确请求。待确认任务加密保存，确认后才进入日程。</p>
      <div className="auto-chips">{Object.entries(names).map(([k,v])=><span key={k} className={state?.sources.includes(k)?'permitted':''}>{v}{state?.sources.includes(k)?' ✓':' · 关闭'}</span>)}</div>
      <div className="capture-line"><small>{snap?.privacy.state!=='on'?'采集暂停或已关闭':!on?'自动收录已暂停':state?.running?'正在检查…':(state?.last?new Date(state.last).toLocaleTimeString()+'  ':'')+(state?.message||'准备中')}</small>
        <button className="scan-now" disabled={busy||!on||state?.running||snap?.privacy.state!=='on'} onClick={()=>void command('scan')}>立即检查</button></div>
      <hr/>
      <div className="capture-line"><h2>外部 Agent · 本机写入</h2>
        {!state?.enabled?<button className="agent-enable" disabled={!state||busy} onClick={()=>void command('enable')}>开启接口</button>:
          <div className="memo-tabs"><button disabled={busy} onClick={()=>ask('rotate')}>重置密钥</button><button className="danger" disabled={busy} onClick={()=>ask('disable')}>关闭接口</button></div>}
      </div>
      {confirm&&<div className="capture-line">现有密钥会立即失效。<button onClick={()=>ask(undefined)}>取消</button><button className="danger" disabled={busy} onClick={()=>void command(confirm)}>确认{confirm==='rotate'?'重置':'关闭'}</button></div>}
      <p>此接口独立于采集总开关。只接收本机 Agent 发来的新内容，无权读取笔记、执行指令或更改日程。</p>
      {key&&<div className="agent-key">密钥仅显示一次，请存入 Agent 的密钥设置。<input aria-label="Agent 密钥" readOnly value={key} onFocus={e=>e.target.select()}/><button onClick={()=>reveal('')}>隐藏密钥</button></div>}
      <pre>{'POST '+(state?.url??'…')+'\nAuthorization: Bearer <密钥>\nContent-Type: application/json\n\n{"kind":"task","title":"准备评审","text":"明天下午三点参加设计评审"}'}</pre>
      <small>task 进入待确认列表，memo 保存为普通备忘录。每分钟最多 20 次，正文最多 4,000 字符。</small>
      {(error||state?.error)&&<div role="alert">{error||state?.error}</div>}
    </div>
  </dialog>
}
