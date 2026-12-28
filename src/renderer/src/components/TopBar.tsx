import {useEffect,useState} from 'react'
import type { AppSnapshot } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import { PrivacyLight } from './PrivacyLight'

const icons = {
  assistant:'M10 3l2.2 6.8L19 12l-6.8 2.2L10 21l-2.2-6.8L1 12l6.8-2.2z M19 2v6m-3-3h6',
  dashboard:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  memo:'M5 3h14a1 1 0 0 1 1 1v10l-7 7H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M13 21v-7h7 M8 8h8 M8 12h3',
  report:'M4 3v18h17 M9 16v-5 M14 16V5 M19 16V8',
  energy:'M13 2L4 14h7l-1 8 10-12h-8z',
  inbox:'M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3z M9 20q3 4 6 0',
  explore:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M16 8l-2.6 5.4L8 16l2.6-5.4z',
  control:'M12 2L4 5v6q0 7 8 11 8-4 8-11V5z M8 11l3 3 5-5',
  settings:'M3 6h4m4 0h10M3 18h10m4 0h4M7 3h4v6H7zM13 15h4v6h-4z',
  arrow:'M5 12h14m-6-6 6 6-6 6',
  clock:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M12 6v6l4 2'
}
export function Icon({name}:{name:keyof typeof icons}) {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]}/></svg>
}

const names = {dashboard:'今日概览',memo:'备忘录',assistant:'私人助理',report:'日报与周报',energy:'轻能管家',inbox:'提醒中心',explore:'资讯与搜索',control:'采集管理',settings:'设置'}
export type ViewKey = keyof typeof names

export function TopBar({snap,view,onView,find}:{snap:AppSnapshot;view:ViewKey;onView:(v:ViewKey)=>void;find:()=>void}) {
  const {reminders,refresh}=useApp()
  const [newMemos,badge]=useState(0)
  useEffect(()=>{
    if(view==='memo'){badge(0);return}
    return api.onMemoIncoming(()=>badge(n=>n+1))
  },[view])
  const state=snap.privacy.state
  const phase=snap.update?.phase
  const updateLabel=phase==='available'?'新版本':phase==='downloading'?'下载中':
    ['extracting','verifying','restarting'].includes(phase)?'升级中':''
  const item=(k:ViewKey)=><button key={k} className={view===k?'selected':''} aria-current={view===k?'page':undefined} onClick={()=>onView(k)}>
    <Icon name={k}/>{names[k]}{k==='settings'&&updateLabel&&<small>{updateLabel}</small>}{k==='memo'&&newMemos>0&&<small title="新收录的备忘录">{newMemos}</small>}{k==='inbox' && !!reminders.length && <small>{reminders.length}</small>}
  </button>
  return <aside className="rail">
    <div className="wordmark">
      <img src={new URL('../../../../build/mirror.svg',import.meta.url).href} alt="" width="40" height="40"/>今日镜
    </div>
    <button className="find-open" aria-keyshortcuts="Control+k" title="搜索最近文件、应用、日程和笔记" onClick={find}>
      <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"><circle cx="8" cy="8" r="6"/><path d="m12.5 12.5 5 5"/></svg>
      搜索 <kbd>Ctrl K</kbd>
    </button>
    <nav className="nav-tabs">{item('dashboard')}{item('memo')}{item('assistant')}{item('report')}{item('energy')}{item('inbox')}{item('explore')}</nav>
    <nav className="rail-tools">{item('control')}{item('settings')}</nav>
    <div className="rail-foot">
      <div><PrivacyLight state={state}/>{state==='on'?'采集中':state==='off'?'采集已关闭':'已暂停 '+snap.privacy.pauseRemainMin+' 分钟'}</div>
      <small>{snap.privacy.dnd?'免打扰已开启':'仅在本机处理'}</small>
      <button onClick={()=>state==='off'?onView('control'):void api.setPause(state==='on'?15:0).then(refresh)}>
        {state==='off'?'管理开关':state==='on'?'暂停 15 分钟':'恢复采集'}
      </button>
    </div>
  </aside>
}
