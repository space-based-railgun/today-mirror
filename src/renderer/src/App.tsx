// 应用入口：向导 → 顶栏 + 三视图；高对比模式应用到 body
import { lazy, Suspense, useEffect, useState } from 'react'
import { AppProvider, useApp } from './state'
import { TopBar, type ViewKey } from './components/TopBar'
import { Wizard } from './pages/Wizard'
import { Dashboard, ToolsPage } from './pages/Dashboard'
import { EnergyPanel } from './components/EnergyPanel'
import type { DeskRequest } from '../../../shared/brief'
import {api} from './api'
import {QuickFind} from './components/QuickFind'
import {DailyBrief} from './components/DailyBrief'
import {pinsKey} from '../../../shared/care'
import {validPins} from '../../../shared/hub'

const ReportPage=lazy(()=>import('./pages/ReportPage').then(m=>({default:m.ReportPage})))
const SettingsPage=lazy(()=>import('./pages/SettingsPage').then(m=>({default:m.SettingsPage})))
const MemoPage=lazy(()=>import('./pages/MemoPage').then(m=>({default:m.MemoPage})))
const AssistantPage=lazy(()=>import('./pages/AssistantPage').then(m=>({default:m.AssistantPage})))

function Shell() {
  const { snap, refresh } = useApp()
  const initialized=!!snap
  useEffect(()=>{
    if(!snap?.config.wizardDone)return
    try{void window.today.care.pins(validPins(JSON.parse(localStorage.getItem(pinsKey)||'null'))).catch(()=>{})}catch{}
  },[snap?.config.wizardDone])
  useEffect(()=>{
    if(initialized)void api.update('ready').catch(()=>{})
  },[initialized])
  const [view, setView] = useState<ViewKey>('dashboard')
  // Defer editors until first use, then keep their drafts alive during navigation.
  const [opened,markOpened]=useState({memo:false,assistant:false})
  useEffect(()=>{
    if(view==='memo'||view==='assistant')markOpened(old=>old[view]?old:{...old,[view]:true})
  },[view])
  const [find,showFind]=useState(false)
  const [brief,showBrief]=useState(0)
  useEffect(()=>{
    function shortcut(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey)&&!e.altKey&&!e.isComposing&&e.key.toLowerCase()==='k'&&snap?.config.wizardDone){
        e.preventDefault()
        if(!e.repeat&&!document.querySelector('dialog[open]'))showFind(true)
      }
    }
    window.addEventListener('keydown',shortcut)
    return ()=>window.removeEventListener('keydown',shortcut)
  },[snap?.config.wizardDone])
  const [openTasks,setOpenTasks]=useState(false)
  const [target,setTarget]=useState<string>()
  const [request,requestPlan]=useState<{id:string;title:string}|DeskRequest>()
  const [reportDay,pickDay]=useState<string>()
  const navigate=(v:ViewKey)=>{pickDay(undefined);setOpenTasks(false);setTarget(undefined);setView(v)}
  useEffect(()=>window.today.onTrayAction(target=>{
    if(!snap?.config.wizardDone)return
    if(target==='find'){showFind(true);return}
    if(target==='energy'||target==='assistant'||target==='inbox'||target==='report'||target==='memo'||target==='settings'){
      showFind(false)
      navigate(target)
    }
  }),[snap?.config.wizardDone])

  useEffect(() => {
    document.body.classList.toggle('hc', !!snap?.config.highContrast)
  }, [snap?.config.highContrast])

  useEffect(()=>{
    const media=window.matchMedia('(prefers-color-scheme: light)')
    const apply=()=>document.body.classList.toggle('light',snap?.config.theme==='light'||(snap?.config.theme==='system'&&media.matches))
    apply();media.addEventListener('change',apply)
    return ()=>media.removeEventListener('change',apply)
  },[snap?.config.theme])
  if (!snap) {
    return (
      <div className="splash">
        <img src={new URL('../../../build/mirror.svg',import.meta.url).href} width="64" height="64" alt=""/>
        <div>今日镜 启动中…</div>
      </div>
    )
  }

  if (!snap.config.wizardDone) {
    return <Wizard canSkip={!snap.config.master} onDone={() => void refresh()} />
  }

  return (
    <div className="app-shell" data-idle={view==='dashboard'&&!find&&!request&&!openTasks&&!target}>
      <TopBar snap={snap} view={view} onView={navigate} find={()=>showFind(true)} />
      <DailyBrief manual={brief} report={day=>{navigate('report');pickDay(day)}}
        plan={()=>{requestPlan({drafts:[],notice:''});navigate('assistant')}}/>
      {find&&<QuickFind go={navigate} close={()=>showFind(false)}
        read={id=>{setTarget(id);setView('memo')}} plan={r=>{requestPlan(r);navigate('assistant')}}/>}
      <main className="view-area">
        <Suspense fallback={null}>
        {(view==='memo'||opened.memo)&&<MemoPage visible={view==='memo'} target={target} plan={(id,title)=>{requestPlan({id,title});navigate('assistant')}} openTasks={()=>{setOpenTasks(true);setView('dashboard')}}/>}
        {(view==='assistant'||opened.assistant)&&<AssistantPage report={day=>{navigate('report');pickDay(day)}} visible={view==='assistant'} request={request} read={id=>{setTarget(id);setView('memo')}}/>}
        {view === 'dashboard' && <Dashboard brief={()=>showBrief(n=>n+1)} plan={r=>{requestPlan(r);navigate('assistant')}} read={id=>{setTarget(id);setView('memo')}} go={navigate} startTasks={openTasks}/>}
        {view === 'energy' && <EnergyPanel go={setView} />}
        {(view === 'inbox' || view === 'explore' || view === 'control') && <ToolsPage key={view} view={view} go={navigate} tasks={()=>{setOpenTasks(true);setView('dashboard')}} read={id=>{setTarget(id);setView('memo')}}/>}
        {view === 'report' && <ReportPage key={reportDay} initialDay={reportDay} plan={r=>{requestPlan(r);navigate('assistant')}}/>}
        {view === 'settings' && <SettingsPage />}
        </Suspense>
      </main>
    </div>
  )
}

export default function App() {
  return (
    <AppProvider>
      <Shell />
    </AppProvider>
  )
}
