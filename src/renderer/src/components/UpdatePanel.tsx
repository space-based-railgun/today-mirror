import {useState} from 'react'
import type {AppSnapshot,UpdateAction} from '../../../../shared/types'
import {api} from '../api'
import '../styles/updates.css'

const releases='https://github.com/space-based-railgun/today-mirror/releases/latest'
const mb=(bytes=0)=>(bytes/1048576).toFixed(1)+' MB'
export function UpdatePanel({snap,refresh}:{snap:AppSnapshot;refresh:()=>Promise<void>}){
  const {phase,checked,latest,notes,bytes,total,error}=snap.update
  const [issue,tell]=useState('')
  const enabled=snap.config.autoCheckUpdates!==false
  const cancel=phase==='checking'||phase==='downloading'
  const busy=cancel||['verifying','extracting','restarting'].includes(phase)
  const percent=total?Math.floor((bytes||0)/total*100):0
  const status={
    idle:'从 GitHub 获取正式版',latest:'已是最新版本',available:'发现新版本 v'+latest,
    checking:'正在连接 GitHub…',downloading:'正在下载 v'+latest+' · '+percent+'%',
    verifying:'正在校验 SHA-256…',extracting:'正在验证和解压新版…',
    restarting:'即将重启今日镜…',error:'更新未完成'
  }[phase]
  async function run(action:UpdateAction){
    tell('')
    try{await api.update(action)}catch{tell('未能执行操作，请重试。')}
  }
  return <section className="glass set-card update-panel">
    <div className="update-row">
      <div>
        <h3>软件更新 <span>当前 v{snap.version}</span></h3>
        <strong role="status">{status}</strong>
        {phase==='available'&&<small>Windows x64 · {bytes?'已保留 '+mb(bytes)+' / ':''}{mb(total)}　下载完成后自动重启，请先保存草稿。</small>}
        {phase==='downloading'&&<small>{mb(bytes)} / {mb(total)}　可切换到其他页面</small>}
      </div>
      <div className="update-controls">
        {phase==='available'&&<button className="primary install-update" onClick={()=>void run('install')}>{bytes?'继续升级':'一键升级'}</button>}
        {cancel?<button onClick={()=>void run('cancel')}>{phase==='downloading'?'暂停下载':'取消'}</button>:
          !busy&&<button className="check-update" onClick={()=>void run('check')}>{phase==='error'?'重试':'检查更新'}</button>}
      </div>
    </div>
    {phase==='downloading'&&<progress aria-label="下载进度" max={total} value={bytes}/>}
    {(error||issue)&&<p role="alert">{issue||error}</p>}
    {notes&&phase==='available'&&<details key={latest}><summary>查看更新内容</summary>
      <div>{notes.replace(/^#+\s*/gm,'').replace(/\*\*/g,'')}</div></details>}
    <div className="update-row update-foot">
      <label><input type="checkbox" checked={enabled} onChange={async()=>{
        try{await api.setGeneral({autoCheckUpdates:!enabled});await refresh();tell('')}
        catch{tell('设置未保存，请重试。')}
      }}/> 每 12 小时自动检查</label>
      <small>{checked?'上次检查 '+new Date(checked).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'仅在点击升级后下载'}</small>
      <button className="jump" onClick={()=>void api.openExternal(releases)}>GitHub 发布页 ↗</button>
    </div>
  </section>
}
