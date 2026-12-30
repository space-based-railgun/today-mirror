import {useEffect,useRef,useState} from 'react'
import type {MiniMode,MiniState} from '../../../../shared/mini'

declare global{
  interface Window {mirrorMini?:{
    action:(action:string,text?:string)=>Promise<MiniState|null>
    motion:(event:string)=>void
    onChange:(fn:()=>void)=>()=>void
  }}
}
const icons={
  ask:'M20 11a8 8 0 0 1-8 8H8l-5 2 1.5-5A8.5 8.5 0 1 1 20 11ZM8 11h.1M12 11h.1M16 11h.1',
  find:'M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5-2 6 6',
  translate:'M2 6h12M8 3v3m3 0c0 5-4 10-9 12m3-9c1 3 3 5 6 7m1 5 5-13 5 13m-8-5h6',
  note:'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-7M16 5l3 3M9 12l9-9a2 2 0 0 1 3 3l-9 9-4 1z',
  assistant:'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM7 3v5m10-5v5M3 11h18M9 16l2 2 4-4',
  summary:'M13 4H5v16h14v-7M8 10h4m-4 4h7m3-12 1.3 3.7L23 7l-3.7 1.3L18 12l-1.3-3.7L13 7l3.7-1.3z',
  captions:'M5 5h14q3 0 3 3v8q0 3-3 3H5q-3 0-3-3V8q0-3 3-3zm5 5a2.7 2.7 0 1 0 0 4m8-4a2.7 2.7 0 1 0 0 4',
  paint:'M3 5h18v14H3zM3 16l6-6 5 5 3-3 4 4M16 9h.1',
  clip:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5M8 12h8m-4-4v8',
  back:'m14 5-7 7 7 7',close:'M6 6l12 12M6 18 18 6'
}
function Icon({name}:{name:keyof typeof icons}){
  return <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={icons[name]}/></svg>
}
const commands=[
  ['ask','问问今日镜','mode','用时与待办'],['find','搜索电脑','go','文件与应用'],['assistant','安排日程','go',''],
  ['note','随手记','mode','Ctrl + Enter'],['summary','整理笔记','mode','本地 AI'],['translate','中英翻译','mode','本地 AI'],
  ['captions','实时字幕','tool','Windows'],['paint','画图','tool',''],['clip','截图','tool','']
] as const
const tips={ask:'问问今天的用时、待办或明天的安排…',note:'随手记下想法、会议要点或待办…',translate:'输入中文或英文，自动翻译成另一种语言…',summary:'粘贴会议或课堂笔记，提取要点和待办…',menu:'问今日镜，或直接记一笔…',closed:''}
const label={ask:'提问',translate:'翻译',summary:'整理',note:'保存',menu:'提问',closed:''}
export function Mini(){
  const bridge=window.mirrorMini!
  const [s,state]=useState<MiniState>()
  const [drafts,edit]=useState<Partial<Record<MiniMode,string>>>({})
  const [answers,answer]=useState<Partial<Record<MiniMode,string>>>({})
  const [hint,tell]=useState('')
  const [busy,wait]=useState(false)
  const area=useRef<HTMLTextAreaElement>(null)
  const mode=s?.mode??'closed', text=drafts[mode]||'',result=answers[mode]||''
  const requiresAI=mode==='translate'||mode==='summary'
  const motion=useRef<number|null>(null)
  const act=async(key:string,v?:string)=>{
    try{
      const next=await bridge.action(key,v)
      if(next?.error)tell(next.error)
      return next
    }catch{tell('操作未完成，请稍后重试。');return null}
  }
  useEffect(()=>{
    document.body.classList.add('mini-window')
    const media=matchMedia('(prefers-color-scheme: light)')
    let live=true,seq=0
    const refresh=async()=>{
      const id=++seq,v=await act('state')
      if(!v||!live||id!==seq)return
      state(v)
      document.body.classList.toggle('light',v.theme==='light'||v.theme==='system'&&media.matches)
    }
    const off=bridge.onChange(refresh)
    const timer=setInterval(()=>{if(!document.hidden&&area.current)void refresh()},30000)
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.isComposing)void act('close')}
    window.addEventListener('keydown',esc);media.addEventListener('change',refresh)
    void refresh()
    return ()=>{live=false;off();clearInterval(timer);window.removeEventListener('keydown',esc);media.removeEventListener('change',refresh)}
  },[])
  useEffect(()=>{tell('');area.current?.focus()},[mode])
  async function submit(save=false,value=text){
    if(busy||!value.trim())return
    const target=mode==='menu'&&!save?'ask':mode
    wait(true);tell('')
    try{
      if(target!==mode){
        edit(old=>({...old,ask:value,menu:''}))
        answer(old=>({...old,ask:''}))
        await act('mode','ask')
      }
      const reply=await act(save?'save':target,value)
      if(!reply||reply.error)return
      if(save){
        if(text===value)edit(old=>({...old,[mode]:''}))
        tell('已保存到备忘录')
      }else if(reply.answer)answer(old=>({...old,[target]:reply.answer}))
    }finally{wait(false);requestAnimationFrame(()=>area.current?.focus())}
  }
  if(!s)return null
  const logo=<img width="42" draggable={false} src={new URL('../../../../build/mirror.svg',import.meta.url).href} alt="今日镜"/>
  if(mode==='closed')return <button className="orb" title="单击展开 · 按住拖动" aria-label="打开快捷面板"
    data-idle={!busy&&!Object.values(drafts).some(Boolean)&&!Object.values(answers).some(Boolean)}
    onPointerDown={e=>{
      if(!e.isPrimary||e.button!==0)return
      e.currentTarget.setPointerCapture(e.pointerId)
      motion.current=e.pointerId;bridge.motion('press')
    }}
    onPointerMove={e=>{if(motion.current===e.pointerId)bridge.motion('move')}}
    onPointerUp={e=>{if(motion.current===e.pointerId){motion.current=null;bridge.motion('release')}}}
    onLostPointerCapture={e=>{if(motion.current===e.pointerId){motion.current=null;bridge.motion('cancel')}}}
    onContextMenu={e=>{e.preventDefault();void act('open')}}
    onClick={e=>{if(!e.detail)void act('open')}}>{logo}</button>
  const field=<textarea ref={area} rows={mode==='menu'?1:4} placeholder={tips[mode]} maxLength={4000}
    aria-label={tips[mode]} value={text} disabled={busy}
    onChange={e=>{const value=e.target.value;edit(old=>({...old,[mode]:value}));answer(old=>({...old,[mode]:''}));tell('')}}
    onKeyDown={e=>{
      if(e.key!=='Enter'||e.nativeEvent.isComposing||e.shiftKey)return
      if(e.ctrlKey||mode==='menu'||mode==='ask'){
        e.preventDefault()
        if(!e.repeat)void submit(e.ctrlKey||mode==='note')
      }
    }}/>
  const close=<button className="fly-icon" title="收起  Esc" aria-label="收起" onClick={()=>void act('close')}><Icon name="close"/></button>
  if(mode==='menu')return <div className={'fly-menu'+(s.bottom?'':' fly-down')}>
    <section className="fly-deck">
      <header><b>今日镜</b><small title={s.title}>{hint|| (s.title?(s.hm||'待办')+' · '+s.title:'快捷面板')}</small>{close}</header>
      <nav>{commands.map(([id,title,key,side])=><button key={id} data-action={id} disabled={busy} onClick={()=>void act(key,id)}>
        <Icon name={id}/>{title}<small>{side}</small>
      </button>)}</nav>
    </section>
    <div className={'fly-bar'+(s.right?'':' fly-left')}>{field}
      <button title={text.trim()?'提问 · Ctrl + Enter 存笔记':'收起'} disabled={busy} onClick={()=>text.trim()?void submit():void act('close')}>{logo}</button>
    </div>
  </div>
  const blocked=requiresAI&&!s.ai
  return <section className="mini-panel fly-detail">
    <header><button className="fly-icon" aria-label="返回" onClick={()=>void act('mode','menu')}><Icon name="back"/></button>
      <b>{commands.find(row=>row[0]===mode)?.[1]}</b>{close}</header>
    <aside>{mode==='note'?(s.title?'下一项 · '+(s.hm||'待定')+' '+s.title:'保存到本机备忘录'):blocked?'请先配置本机 Ollama 模型':mode==='ask'&&!s.ai?'当前可查询今日用时、日程、提醒和笔记':'由本机模型处理'}</aside>
    {field}
    {busy?<article role="status">正在处理…</article>:result?<article tabIndex={0}>{result}</article>:null}
    <footer>
      <small role="status">{hint||(mode==='note'?'Ctrl + Enter 保存':'只在本机处理')}</small>
      {result&&<button disabled={busy} onClick={()=>void submit(true,result)}>存入笔记</button>}
      {blocked?<button onClick={()=>void act('go','settings')}>打开设置</button>:
      <button className="primary" disabled={!text.trim()||busy} onClick={()=>void submit(mode==='note')}>{label[mode]}</button>}
    </footer>
  </section>
}
