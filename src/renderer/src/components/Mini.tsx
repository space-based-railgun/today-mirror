import {useEffect,useRef,useState} from 'react'

type State={expanded:boolean;hm?:string;title?:string;theme?:string}
declare global{
  interface Window {mirrorMini?:{action:(action:string,text?:string)=>Promise<State|null>;onChange:(fn:()=>void)=>()=>void}}
}
export function Mini(){
  const bridge=window.mirrorMini!
  const [s,state]=useState<State>()
  const [text,write]=useState('')
  const [hint,tell]=useState('')
  const [saving,wait]=useState(false)
  const area=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    document.body.classList.add('mini-window')
    const media=matchMedia('(prefers-color-scheme: light)')
    const refresh=()=>void bridge.action('state').then(v=>{
      if(!v)return
      state(v)
      document.body.classList.toggle('light',v.theme==='light'||v.theme==='system'&&media.matches)
    })
    const off=bridge.onChange(refresh)
    const timer=setInterval(()=>{if(!document.hidden&&area.current)refresh()},30000)
    const esc=(e:KeyboardEvent)=>{if(e.key==='Escape')void bridge.action('close')}
    window.addEventListener('keydown',esc)
    media.addEventListener('change',refresh)
    refresh()
    return ()=>{off();clearInterval(timer);window.removeEventListener('keydown',esc);media.removeEventListener('change',refresh)}
  },[])
  useEffect(()=>{if(s?.expanded)area.current?.focus()},[s?.expanded])
  async function save(){
    if(saving||!text.trim())return
    wait(true)
    try{
      const result=await bridge.action('save',text)
      if(!result)throw Error()
      write('');tell('已保存到备忘录')
    }catch{tell('未保存，请重试')}
    finally{wait(false)}
  }
  if(!s)return null
  const logo=<img width="40" src={new URL('../../../../build/mirror.svg',import.meta.url).href} alt="今日镜"/>
  if(!s.expanded)return <button className="orb" onClick={()=>void bridge.action('open')} title="打开速记 · 拖动外圈移动">{logo}</button>
  return <section className="mini-panel">
    <header>{logo}<b>随手记</b><button aria-label="收起" onClick={()=>void bridge.action('close')}>×</button></header>
    <div title={s.title}>{s.title?(s.hm||'待定')+'　'+s.title:'今天暂无待办'}</div>
    <textarea ref={area} placeholder="记下想法或待办…" maxLength={4000} value={text} disabled={saving} onChange={e=>{write(e.target.value);tell('')}}
      onKeyDown={e=>{if(e.ctrlKey&&e.key==='Enter'&&!e.nativeEvent.isComposing)void save()}}/>
    <footer><small>{hint||'Ctrl + Enter 保存 · Esc 收起'}</small>
      <button className="primary" disabled={!text.trim()||saving} onClick={()=>void save()}>保存</button></footer>
  </section>
}
