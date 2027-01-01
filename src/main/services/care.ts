import {app,BrowserWindow,ipcMain,powerMonitor,powerSaveBlocker,shell,type MenuItemConstructorOptions} from 'electron'
import {randomUUID} from 'node:crypto'
import {opendir,realpath,lstat} from 'node:fs/promises'
import {readFileSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {getConfig} from './config'
import {isTitleExcluded,isFolderExcluded} from './sensors/exclusions'
import {defaultPins,validPins} from '../../../shared/hub'
import {durations,labelOf,type Review} from '../../../shared/care'
import {IPC} from '../../../shared/types'
import {tool} from './hub'

let pins=[...defaultPins]
let until=0,hold:number|undefined,expiry:ReturnType<typeof setTimeout>|undefined
export function keepingAwake(){return hold!==undefined}
let changed=()=>{}
let generation=0
const targets=new Map<string,{file:string;size:number;modified:number}>()
function forget(){
  ++generation
  targets.clear()
}
function keep(minutes:number){
  if(minutes!==0&&!durations.some(t=>t===minutes))throw Error('无效时长')
  if(minutes&&hold===undefined)hold=powerSaveBlocker.start('prevent-display-sleep')
  clearTimeout(expiry)
  if(!minutes){
    if(hold!==undefined)powerSaveBlocker.stop(hold)
    hold=undefined
    until=0
  }else{
    until=Date.now()+minutes*60000
    expiry=setTimeout(()=>keep(0),minutes*60000)
  }
  changed()
  return until
}
const allowed=(file:string)=>getConfig().fileShowNames&&/^[a-z]:\\/i.test(file)&&
  !/[:\r\n\u202a-\u202e\u2066-\u2069]/.test(file.slice(2))&&!isTitleExcluded(file)&&!isFolderExcluded(file)
async function review(active:()=>boolean):Promise<Review>{
  forget()
  const current=generation,root=app.getPath('downloads')
  if(!allowed(root)||path.normalize(await realpath(root)).toLowerCase()!==path.normalize(root).toLowerCase())throw Error('下载目录不可访问')
  const rows:Review['items']=[]
  let count=0,inspected=0,partial=false
  const dir=await opendir(root)
  for await(const entry of dir){
    if(++inspected>2000){partial=true;break}
    if(current!==generation||!active())throw Error('已停止')
    if(!entry.isFile()||entry.isSymbolicLink()||/^(?:\.|~\$)|\.(?:url|lnk|part|tmp|crdownload|ini|download)$/i.test(entry.name))continue
    const file=path.join(root,entry.name)
    if(!allowed(file))continue
    try{
      const info=await lstat(file)
      if(!info.isFile()||info.isSymbolicLink())continue
      ++count
      if(info.size<10*1024**2)continue
      rows.push({name:entry.name,id:randomUUID(),size:info.size,modified:info.mtimeMs})
    }catch{partial=true}
  }
  if(current!==generation||!active())throw Error('已停止')
  const items=rows.sort((a,b)=>b.size-a.size).slice(0,10)
  for(const x of items)targets.set(x.id,{file:path.join(root,x.name),modified:x.modified,size:x.size})
  return {at:Date.now(),count,partial,items}
}
export function careMenu(fail:(message:string)=>void):MenuItemConstructorOptions[]{
  if(!getConfig().wizardDone)return []
  const clock=new Date(until).toTimeString().slice(0,5)
  return [
    ...(pins.length?[{label:'常用工具',submenu:pins.map(id=>({
      label:labelOf(id),click:()=>{void tool(id).then(ok=>{if(!ok)fail('无法打开'+labelOf(id))},()=>fail('无法打开'+labelOf(id)))}
    }))}]:[]),
    {label:until?'保持亮屏至 '+clock:'临时保持亮屏',submenu:[
      ...(until?[{label:'立即结束',click:()=>keep(0)}]:[]),
      ...durations.map(min=>({label:(until?'从现在起 ':'')+min+' 分钟',click:()=>keep(min)}))
    ]}
  ]
}
export function attachCare(win:BrowserWindow){
  win.on('hide',forget);win.on('minimize',forget);win.on('closed',forget)
}
export function initCare(current:()=>BrowserWindow|null,refresh:()=>void){
  // The tray starts before localStorage is available. Cache validated tool IDs only.
  const file=path.join(app.getPath('userData'),'tray-tools.json')
  let stored=false
  try{pins=validPins(JSON.parse(readFileSync(file,'utf8')));stored=true}catch{}
  changed=()=>{
    const win=current()
    if(win&&!win.isDestroyed()&&!win.webContents.isDestroyed())win.webContents.send(IPC.careUpdate,until)
    setImmediate(refresh)
  }
  ipcMain.handle(IPC.care,async(e,key:string,value:unknown)=>{
    const win=current()
    if(!win||win.isDestroyed()||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||!getConfig().wizardDone)throw Error('窗口未就绪')
    const active=()=>!win.isDestroyed()&&win.isVisible()&&win.isFocused()&&!win.isMinimized()&&powerMonitor.getSystemIdleState(300)!=='locked'
    if(key==='pins'&&Array.isArray(value)){
      const next=validPins(value)
      const changed=next.join()!==pins.join()
      if(changed||!stored){
        try{writeFileSync(file,JSON.stringify(next));stored=true}catch{stored=false}
      }
      if(changed){pins=next;refresh()}
      return true
    }
    if(key==='until')return until
    if(key==='clear'){forget();return true}
    if(!active())throw Error('请在前台操作')
    if(key==='keep'&&typeof value==='number')return keep(value)
    if(key==='review')return review(active)
    if(key==='locate'&&typeof value==='string'){
      const row=targets.get(value)
      if(!row||!allowed(row.file)||path.dirname(row.file)!==app.getPath('downloads'))return false
      const info=await lstat(row.file)
      if(!info.isFile()||info.isSymbolicLink()||info.size!==row.size||info.mtimeMs!==row.modified||!active()||targets.get(value)!==row)return false
      shell.showItemInFolder(row.file)
      return true
    }
    throw Error('不可用的操作')
  })
  const reset=()=>{forget();if(hold!==undefined)keep(0)}
  powerMonitor.on('lock-screen',reset);powerMonitor.on('suspend',reset)
  app.on('before-quit',()=>{changed=()=>{};reset()})
}
