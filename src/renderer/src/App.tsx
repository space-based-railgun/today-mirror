// 应用入口：向导 → 顶栏 + 三视图；高对比模式应用到 body
import { useEffect, useState } from 'react'
import { AppProvider, useApp } from './state'
import { TopBar, type ViewKey } from './components/TopBar'
import { Wizard } from './pages/Wizard'
import { Dashboard, ToolsPage } from './pages/Dashboard'
import { EnergyPanel } from './components/EnergyPanel'
import { ReportPage } from './pages/ReportPage'
import { SettingsPage } from './pages/SettingsPage'
import type { DeskRequest } from '../../../shared/brief'
import { MemoPage } from './pages/MemoPage'
import { AssistantPage } from './pages/AssistantPage'
import {api} from './api'

function Shell() {
  const { snap, refresh } = useApp()
  const initialized=!!snap
  useEffect(()=>{
    if(initialized)void api.update('ready').catch(()=>{})
  },[initialized])
  const [view, setView] = useState<ViewKey>('dashboard')
  const [openTasks,setOpenTasks]=useState(false)
  const [target,setTarget]=useState<string>()
  const [request,requestPlan]=useState<{id:string;title:string}|DeskRequest>()
  const [reportDay,pickDay]=useState<string>()
  const navigate=(v:ViewKey)=>{pickDay(undefined);setOpenTasks(false);setTarget(undefined);setView(v)}

  useEffect(() => {
    document.body.classList.toggle('hc', !!snap?.config.highContrast)
  }, [snap?.config.highContrast])

  if (!snap) {
    return (
      <div className="splash">
        <div className="ring" />
        <div>今日镜 启动中…</div>
      </div>
    )
  }

  if (!snap.config.wizardDone) {
    return <Wizard onDone={() => void refresh()} />
  }

  return (
    <div className="app-shell">
      <TopBar snap={snap} view={view} onView={navigate} />
      <main className="view-area">
        <MemoPage visible={view==='memo'} target={target} plan={(id,title)=>{requestPlan({id,title});navigate('assistant')}} openTasks={()=>{setOpenTasks(true);setView('dashboard')}}/>
        <AssistantPage report={day=>{navigate('report');pickDay(day)}} visible={view==='assistant'} request={request} read={id=>{setTarget(id);setView('memo')}}/>
        {view === 'dashboard' && <Dashboard plan={r=>{requestPlan(r);navigate('assistant')}} read={id=>{setTarget(id);setView('memo')}} go={navigate} startTasks={openTasks}/>}
        {view === 'energy' && <EnergyPanel go={setView} />}
        {(view === 'inbox' || view === 'explore' || view === 'control') && <ToolsPage key={view} view={view} go={navigate} tasks={()=>{setOpenTasks(true);setView('dashboard')}} read={id=>{setTarget(id);setView('memo')}}/>}
        {view === 'report' && <ReportPage initialDay={reportDay} plan={r=>{requestPlan(r);navigate('assistant')}}/>}
        {view === 'settings' && <SettingsPage />}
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
