import {app,BrowserWindow,ipcMain,shell,powerMonitor} from 'electron'
import {execFile,spawn,type ChildProcess} from 'node:child_process'
import {promisify} from 'node:util'
import path from 'node:path'
import {cpus,release} from 'node:os'
import {createInterface} from 'node:readline'
import {IPC} from '../../../shared/types'
import {type HubView,type HubFrame,isTool,type ToolId} from '../../../shared/hub'
import {openFixed} from './workspace'
import {desktopTool} from './mini'
import {getConfig} from './config'

const settings:Partial<Record<ToolId,string>>={
  storage:'storagesense',startup:'startupapps',apps:'appsfeatures',update:'windowsupdate',
  power:'powersleep',about:'about',display:'display',sound:'sound',mixer:'apps-volume',
  bluetooth:'bluetooth',printers:'printers',mouse:'mousetouchpad',network:'network-status',
  wifi:'network-wifi',vpn:'network-vpn',proxy:'network-proxy'
}
const helper=()=>path.join(app.getAppPath(),'native','bin','hub.exe')
const run=promisify(execFile)
export async function tool(id:ToolId){
  if(settings[id]){await shell.openExternal('ms-settings:'+settings[id]);return true}
  if(id==='clip'||id==='paint'||id==='captions')return desktopTool(id)
  if(id==='task')return !(await shell.openPath(path.join(process.env.SystemRoot||'C:\\Windows','System32','Taskmgr.exe')))
  if(id==='pictures')return !(await shell.openPath(app.getPath('pictures')))
  return openFixed(id)
}
export function initHub(win:BrowserWindow){
  let worker:ChildProcess|undefined,last:HubView|undefined
  let deadline:ReturnType<typeof setTimeout>|undefined
  let changing=false
  function stop(){
    clearTimeout(deadline)
    const child=worker
    worker=undefined;last=undefined
    if(child&&!child.killed)child.kill()
  }
  const visible=()=>!win.isDestroyed()&&win.isVisible()&&!win.isMinimized()&&powerMonitor.getSystemIdleState(300)!=='locked'
  function send(data:HubView|null){
    if(!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send(IPC.hubFrame,data)
  }
  function watch(){
    if(worker){if(last)send(last);return}
    const processors=cpus()
    const info={threads:processors.length,model:processors[0]?.model||'',system:(process.env.SystemDrive||'C:').slice(0,1).toUpperCase(),
      os:'Windows '+(Number(release().split('.')[2])>=22000?'11':'10')+' · '+release()}
    const proc=spawn(helper(),['--watch',String(process.pid)],{stdio:['ignore','pipe','ignore'],windowsHide:true})
    worker=proc
    const failed=()=>{if(worker===proc){stop();send(null)}}
    proc.once('error',failed);proc.once('exit',failed)
    const arm=()=>{clearTimeout(deadline);deadline=setTimeout(failed,8000)}
    arm()
    createInterface({input:proc.stdout}).on('line',line=>{
      if(worker!==proc)return
      if(!visible()){stop();return}
      try{
        const data:HubFrame=JSON.parse(line)
        if(!Array.isArray(data.drives)||!data.ram)throw Error()
        const displays=data.displays.sort((a,b)=>Number(b.primary)-Number(a.primary))
        last={...data,...info,ts:Date.now(),displays}
        send(last);arm()
      }catch{failed()}
    })
  }
  ipcMain.handle(IPC.hub,async(e,key:string,value?:unknown)=>{
    if(win.isDestroyed()||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame)return false
    if(key==='stop'){stop();return true}
    if(!visible()||!getConfig().wizardDone)return false
    try{
      if(key==='watch'){watch();return true}
      if(!win.isFocused())return false
      if(key==='tool'&&isTool(value))return await tool(value)
      if(key==='drive'&&typeof value==='string'&&/^[A-Z]$/.test(value)&&last?.drives.some(d=>d.letter===value))
        return !(await shell.openPath(value+':\\'))
      if((key==='volume'||key==='mute')&&!changing&&last?.audio&&typeof value==='number'&&Number.isInteger(value)&&value>=0&&value<=(key==='mute'?1:100)){
        changing=true
        try{
          const {stdout}=await run(helper(),['--'+key,String(value)],{encoding:'utf8',windowsHide:true,timeout:4000})
          const audio=JSON.parse(stdout)
          if(!audio)return false
          if(last){last={...last,audio};send(last)}
          return true
        }finally{changing=false}
      }
    }catch{return false}
    return false
  })
  win.on('hide',stop);win.on('minimize',stop);win.on('closed',stop)
  win.webContents.on('did-start-loading',stop)
  win.webContents.on('render-process-gone',stop)
  powerMonitor.on('lock-screen',stop);powerMonitor.on('suspend',stop)
  const wake=()=>{if(visible())win.webContents.send(IPC.hubWake)}
  win.on('show',wake);win.on('restore',wake);powerMonitor.on('unlock-screen',wake);powerMonitor.on('resume',wake)
  app.on('before-quit',stop)
  win.once('closed',()=>{
    ipcMain.removeHandler(IPC.hub)
    powerMonitor.off('lock-screen',stop);powerMonitor.off('suspend',stop)
    powerMonitor.off('unlock-screen',wake);powerMonitor.off('resume',wake)
    app.off('before-quit',stop)
  })
}
