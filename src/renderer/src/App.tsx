// 应用入口：向导 → 顶栏 + 三视图；高对比模式应用到 body
import { useEffect, useState } from 'react'
import { AppProvider, useApp } from './state'
import { TopBar, type ViewKey } from './components/TopBar'
import { Wizard } from './pages/Wizard'
import { Dashboard } from './pages/Dashboard'
import { ReportPage } from './pages/ReportPage'
import { SettingsPage } from './pages/SettingsPage'

function Shell() {
  const { snap, refresh } = useApp()
  const [view, setView] = useState<ViewKey>('dashboard')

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
      <TopBar snap={snap} view={view} onView={setView} />
      <main className="view-area">
        {view === 'dashboard' && <Dashboard goSettings={() => setView('settings')} />}
        {view === 'report' && <ReportPage />}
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
