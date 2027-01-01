import {app,BrowserWindow,globalShortcut,ipcMain,screen,shell} from 'electron'
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import {getConfig,isDndNow} from './config'
import {agendaTasks,saveMemo} from './store'
import {dailyBoard} from '../../../shared/brief'
import {IPC} from '../../../shared/types'
import {brandIcon} from './icons'
import {dragPoint,miniLayout,orbSize,placeOrb,type MiniMode,type MiniState,type MiniTarget,type Point} from '../../../shared/mini'
import {quickAsk} from './quickAsk'
import {local} from './localReply'
import {idleWindow} from './idleWindow'
import {Resident} from './resident'

const key='CommandOrControl+Shift+Space'
let mini:BrowserWindow|null=null,blocked=false,registered=false
let mode:MiniMode='closed'
let main:()=>BrowserWindow|null,route:(target:MiniTarget)=>void
let timer:ReturnType<typeof setInterval>|undefined
let pin:Point|undefined, right=true,bottom=true
let drag:{start:Point;origin:Point;moved:boolean}|undefined
let busy=false,hideUntil=0
const positionFile=()=>path.join(app.getPath('userData'),'orb-position.json')
let stopping=false
let changed:()=>void
export function shortcutReady(){return registered||resident.shortcut}
function toggle(){present(mode!=='closed'&&mini?.isFocused()?'closed':'menu')}
const resident=new Resident({
  move:p=>{pin=p;remember();syncResident()},
  action:toggleKey=>{
    if(blocked||stopping||!getConfig().orb)return
    if(toggleKey){if(getConfig().quickKey!==false)toggle()}
    else if(mode==='closed'&&canShowOrb())present('menu')
  },
  changed:()=>{if(!stopping){syncMini();changed()}}
})
function syncResident(){
  if(!resident.running)return
  let point:Point|null=null
  if(!blocked&&mode==='closed'&&canShowOrb()){
    const p=pin??savedPoint()
    point=pin=placeOrb(p,screen.getDisplayNearestPoint({x:p.x+29,y:p.y+29}).workArea)
  }
  resident.sync(point,!blocked&&getConfig().quickKey!==false)
}
function savedPoint(){
  try{
    const file=path.join(app.getPath('userData'),'orb-physical.json')
    const raw=JSON.parse(fs.readFileSync(file,'utf8'))
    if(Number.isSafeInteger(raw.x)&&Number.isSafeInteger(raw.y)){
      const dip=screen.screenToDipPoint({x:raw.x,y:raw.y})
      fs.writeFileSync(positionFile(),JSON.stringify(dip))
      fs.unlinkSync(file)
      return dip
    }
  }catch{}
  try{
    const p=JSON.parse(fs.readFileSync(positionFile(),'utf8'))
    if(Number.isSafeInteger(p.x)&&Number.isSafeInteger(p.y))return {x:p.x,y:p.y}
  }catch{}
  const a=screen.getPrimaryDisplay().workArea
  return {x:a.x+a.width-90,y:a.y+a.height-100}
}
export function serviceOrb(){
  const p=pin??savedPoint()
  return {...screen.dipToScreenPoint(p),size:Math.round(orbSize*screen.getDisplayNearestPoint(p).scaleFactor),hideUntil}
}
export function serviceIdle(){return !busy&&!mini&&mode==='closed'}
function remember(){
  try{fs.writeFileSync(positionFile(),JSON.stringify(pin))}catch{}
}
function position(){
  if(!mini)return
  const p=pin??savedPoint()
  const area=screen.getDisplayNearestPoint({x:p.x+29,y:p.y+29}).workArea
  const layout=miniLayout(p,area,mode)
  pin=layout.pin;right=layout.right;bottom=layout.bottom
  mini.setBounds(layout.bounds)
}
function refreshPosition(){
  syncResident()
  if(!mini||blocked)return
  drag=undefined
  position()
  mini.webContents.send(IPC.mini)
}
export function resetOrb(){
  const a=screen.getPrimaryDisplay().workArea
  pin={x:a.x+a.width-90,y:a.y+a.height-100}
  remember()
  refreshPosition()
}
function canShowOrb(){return getConfig().orb&&!isDndNow()&&Date.now()>=hideUntil}
export function present(next:MiniMode='menu'){
  if(blocked||stopping||!getConfig().wizardDone)return
  if(next==='closed'&&resident.running){
    drag=undefined;mode=next
    mini?.webContents.send(IPC.mini)
    mini?.hide()
    syncResident()
    return
  }
  if(!mini){
    if(next==='closed'&&!getConfig().orb)return
    mini=new BrowserWindow({width:orbSize,height:orbSize,frame:false,
      backgroundColor:'#00000000',transparent:true,show:false,resizable:false,
      alwaysOnTop:true,skipTaskbar:true,hasShadow:false,icon:brandIcon(),
      webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,
        preload:path.join(__dirname,'../preload/index.js'),additionalArguments:['--mirror-mini']}})
    mini.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    mini.webContents.on('will-navigate',e=>e.preventDefault())
    mini.on('closed',()=>{mini=null;mode='closed';drag=undefined;if(!stopping)syncResident()})
    const panel=mini
    idleWindow(panel,()=>mini===panel&&mode==='closed'&&!busy&&(!getConfig().orb||resident.running),()=>panel.destroy())
    mini.on('blur',()=>{if(mode==='menu'&&!blocked)present('closed')})
    if(process.env.VITE_DEV_SERVER_URL&&!app.isPackaged)void mini.loadURL(process.env.VITE_DEV_SERVER_URL+'#mini')
    else void mini.loadFile(path.join(__dirname,'../renderer/index.html'),{hash:'mini'})
  }
  drag=undefined;mode=next
  syncResident()
  position()
  mini.webContents.send(IPC.mini)
  if(next!=='closed'){mini.show();mini.focus()}
  else if(canShowOrb())mini.showInactive()
  else mini.hide()
}
export function syncMini(){
  if(stopping)return
  const cfg=getConfig()
  resident.enable(!!(cfg.wizardDone&&cfg.orb))
  const enabled=cfg.wizardDone&&cfg.quickKey!==false&&!resident.running
  if(enabled&&!registered)try{registered=globalShortcut.register(key,toggle)}catch{}
  if(!enabled&&registered){globalShortcut.unregister(key);registered=false}
  syncResident()
  if(!cfg.wizardDone){mini?.destroy();return}
  if(mode==='closed'&&(cfg.orb||mini))present('closed')
  else mini?.webContents.send(IPC.mini)
}
export function blockMini(on:boolean){
  blocked=on
  if(on){mode='closed';drag=undefined;mini?.hide();syncResident()}
  else syncMini()
}
function moveOrb(action:string){
  if(!mini||!pin||mode!=='closed'||!getConfig().orb)return
  if(action==='cancel'){drag=undefined;return}
  const current=screen.getCursorScreenPoint()
  if(action==='press'){drag={start:current,origin:pin,moved:false};return}
  if(!drag)return
  const p=dragPoint(drag.origin,drag.start,current)
  if(p||drag.moved){
    drag.moved=true
    pin=placeOrb(p??drag.origin,screen.getDisplayNearestPoint(current).workArea)
    // setPosition reuses rounded DIP dimensions, accumulating pixels on scaled monitors.
    mini.setBounds({...pin,width:orbSize,height:orbSize})
  }
  if(action==='release'){
    const moved=drag.moved
    drag=undefined
    if(moved)remember()
    else present('menu')
  }
}
function state():MiniState{
  const cfg=getConfig()
  const board=mode!=='closed'?dailyBoard(agendaTasks(),new Date()):null
  const next=board?.next??board?.today[0]
  return {mode,right,bottom,theme:cfg.theme,title:next?.title,hm:next?.remindAt,
    ai:!!(cfg.ai?.enabled&&cfg.ai?.model?.trim()&&!/cloud|https?:|@/i.test(cfg.ai.model))}
}
export async function desktopTool(tool:string){
  if(blocked||!getConfig().wizardDone)return false
  try{
    if(tool==='clip'){
      hideUntil=Date.now()+6000
      if(mini||resident.running)present('closed')
      await new Promise(resolve=>setTimeout(resolve,220))
      if(blocked)return false
      await shell.openExternal('ms-screenclip:')
    }else if(tool==='paint')await shell.openExternal('ms-paint:')
    else if(tool==='captions'){
      const file=path.join(process.env.SystemRoot||'C:\\Windows','System32','LiveCaptions.exe')
      if(!fs.existsSync(file)||await shell.openPath(file))return false
    }else return false
    return true
  }catch{return false}
}
async function answer(kind:string,q:string){
  if(kind==='ask'&&(/今天|明天|昨天|日程|提醒|待办|任务|笔记|备忘|用时|通知|专注|天气|活跃|冲突|安排/.test(q)||!state().ai))
    return quickAsk(q)
  const instruction=kind==='translate'?'把中文翻译为英文，其他语言翻译为简体中文。保留段落与专有名词。':
    kind==='summary'?'将给出的笔记整理成简洁的要点、决定和待办。不得编造内容。':'用中文简短回答用户的问题。不执行外部操作。'
  const data=await local(instruction+' 输出对象仅含 answer 字符串。',{text:q})
  return typeof data?.answer==='string'?data.answer.trim().slice(0,4000):''
}
export function initMini(window:()=>BrowserWindow|null,navigate:(target:MiniTarget)=>void,notify:()=>void){
  main=window;route=navigate;changed=notify
  const allowed=(e:Electron.IpcMainInvokeEvent|Electron.IpcMainEvent)=>!blocked&&!!mini&&e.sender===mini.webContents&&e.senderFrame===mini.webContents.mainFrame&&getConfig().wizardDone
  ipcMain.on(IPC.orbMotion,(e,a)=>{if(allowed(e)&&['press','move','release','cancel'].includes(a))moveOrb(a)})
  ipcMain.handle(IPC.mini,async(e,action:string,value?:string)=>{
    if(!allowed(e))return null
    if(action==='save'){
      if(typeof value!=='string'||!value.trim()||value.length>4000)throw Error('请输入 1 至 4000 个字符')
      await saveMemo({id:randomUUID(),title:value.trim().split('\n')[0].slice(0,64),body:value.trim(),
        archived:false,pinned:false,updatedAt:Date.now()},true)
      main()?.webContents.send(IPC.memoIncoming)
    }
    if(action==='open')present('menu')
    if(action==='close')present('closed')
    if(action==='mode'&&(value==='note'||value==='menu'||value==='translate'||value==='ask'||value==='summary'))present(value)
    if(action==='go'&&(value==='find'||value==='assistant'||value==='inbox'||value==='report'||value==='memo'||value==='settings')){
      present('closed')
      route(value)
    }
    if(action==='tool'&&value){
      const ok=await desktopTool(value)
      if(ok)present('closed')
      else {present('menu');return {...state(),error:'Windows 工具不可用，请检查系统组件'}}
    }
    if(action==='ask'||action==='translate'||action==='summary'){
      if(busy||typeof value!=='string'||!value.trim()||value.length>4000)return {...state(),error:'请输入内容或稍后重试'}
      busy=true
      try{
        const result=await answer(action,value.trim())
        if(!allowed(e))return null
        return {...state(),answer:result,error:result?undefined:'请在设置中检查本机 Ollama 模型，或稍后重试'}
      }finally{busy=false}
    }
    return state()
  })
  screen.on('display-added',refreshPosition)
  screen.on('display-removed',refreshPosition)
  screen.on('display-metrics-changed',refreshPosition)
  syncMini()
  timer=setInterval(()=>{
    if(resident.running){syncResident();return}
    if(blocked||!mini||!getConfig().orb||mode!=='closed'||drag)return
    if(!canShowOrb())mini.hide()
    else if(!mini.isVisible())mini.showInactive()
  },2500)
}
export function stopMini(){
  stopping=true
  resident.stop()
  clearInterval(timer)
  if(registered)globalShortcut.unregister(key)
  mini?.destroy()
}
