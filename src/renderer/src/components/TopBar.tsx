// 顶栏：标识 / 视图切换 / 隐私状态 / 暂停控制
import type { AppSnapshot } from '../../../../shared/types'
import { api } from '../api'
import { PrivacyLight } from './PrivacyLight'

export type ViewKey = 'dashboard' | 'report' | 'settings'

export function TopBar({
  snap,
  view,
  onView
}: {
  snap: AppSnapshot
  view: ViewKey
  onView: (v: ViewKey) => void
}) {
  const state = snap.privacy.state
  const stateText = state === 'on' ? '采集中' : state === 'paused' ? `已暂停 ${snap.privacy.pauseRemainMin ?? 0} 分钟` : '已总关闭'

  return (
    <header className="topbar">
      <div className="logo">
        <span className="cn">今日镜</span>
        <span className="en">TODAY·MIRROR</span>
      </div>
      <nav className="nav-tabs">
        <button className={view === 'dashboard' ? 'active' : ''} onClick={() => onView('dashboard')}>驾驶舱</button>
        <button className={view === 'report' ? 'active' : ''} onClick={() => onView('report')}>日报</button>
        <button className={view === 'settings' ? 'active' : ''} onClick={() => onView('settings')}>设置</button>
      </nav>
      <div className="spacer" />
      {snap.privacy.dnd && <span className="chip violet">免打扰</span>}
      <span className={`state-chip ${state}`}>
        <PrivacyLight state={state} />
        {stateText}
      </span>
      {state === 'on' ? (
        <button onClick={() => void api.setPause(15).then(() => undefined)}>暂停 15′</button>
      ) : (
        <button className="primary" onClick={() => void api.setPause(0)}>恢复采集</button>
      )}
    </header>
  )
}
