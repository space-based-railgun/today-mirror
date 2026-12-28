import {app,BrowserWindow,globalShortcut,ipcMain,screen} from 'electron'
import {randomUUID} from 'node:crypto'
import path from 'node:path'
import {getConfig,isDndNow} from './config'
import {agendaTasks,saveMemo} from './store'
import {dailyBoard} from '../../../shared/brief'
import {IPC} from '../../../shared/types'
import {brandIcon} from './icons'

const key='CommandOrControl+Shift+Space'
let mini:BrowserWindow|null=null, expanded=false, blocked=false, registered=false
let main:()=>BrowserWindow|null
let timer:ReturnType<typeof setInterval>|undefined
export function shortcutReady(){return registered}
function position(open:boolean){
  if(!mini)return
  const area=screen.getDisplayMatching(mini.getBounds()).workArea
  const width=open?372:56,height=open?264:56
  const prev=mini.getBounds()
  const x=prev.x+prev.width-width,y=prev.y+prev.height-height
  mini.setBounds({x:Math.max(area.x,Math.min(x,area.x+area.width-width)),
    y:Math.max(area.y,Math.min(y,area.y+area.height-height)),width,height})
}
function present(open:boolean){
  if(blocked||!getConfig().wizardDone)return
  if(!mini){
    const {x,y,width,height}=screen.getPrimaryDisplay().workArea
    mini=new BrowserWindow({x:x+width-86,y:y+height-92,width:56,height:56,frame:false,
      backgroundColor:'#00000000',transparent:true,show:false,resizable:false,
      alwaysOnTop:true,skipTaskbar:true,hasShadow:false,icon:brandIcon(),
      webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true,
        preload:path.join(__dirname,'../preload/index.js'),additionalArguments:['--mirror-mini']}})
    mini.webContents.setWindowOpenHandler(()=>({action:'deny'}))
    mini.webContents.on('will-navigate',e=>e.preventDefault())
    mini.on('closed',()=>{mini=null;expanded=false})
    if(process.env.VITE_DEV_SERVER_URL&&!app.isPackaged)void mini.loadURL(process.env.VITE_DEV_SERVER_URL+'#mini')
    else void mini.loadFile(path.join(__dirname,'../renderer/index.html'),{hash:'mini'})
  }
  expanded=open
  position(open)
  mini.webContents.send(IPC.mini)
  if(open){mini.show();mini.focus()}
  else if(getConfig().orb&&!isDndNow())mini.showInactive()
  else mini.hide()
}
export function syncMini(){
  const cfg=getConfig()
  const enabled=cfg.wizardDone&&cfg.quickKey!==false
  if(enabled&&!registered)try{registered=globalShortcut.register(key,()=>present(!expanded||!mini?.isFocused()))}catch{}
  if(!enabled&&registered){globalShortcut.unregister(key);registered=false}
  if(!cfg.wizardDone||(!enabled&&!cfg.orb)){mini?.destroy();return}
  if(!expanded&&(cfg.orb||mini))present(false)
}
export function blockMini(on:boolean){
  blocked=on
  if(on){expanded=false;mini?.hide()}
  else syncMini()
}
export function initMini(window:()=>BrowserWindow|null){
  main=window
  ipcMain.handle(IPC.mini,async(e,action:string,value?:string)=>{
    if(blocked||!mini||e.sender!==mini.webContents||e.senderFrame!==mini.webContents.mainFrame||!getConfig().wizardDone)return null
    if(action==='save'){
      if(typeof value!=='string'||!value.trim()||value.length>4000)throw Error('请输入 1 至 4000 个字符')
      await saveMemo({id:randomUUID(),title:value.trim().split('\n')[0].slice(0,64),body:value.trim(),
        archived:false,pinned:false,updatedAt:Date.now()},true)
      main()?.webContents.send(IPC.memoIncoming)
    }
    if(action==='open'||action==='close')present(action==='open')
    const b=expanded?dailyBoard(agendaTasks(),new Date()):null
    const next=b?.next??b?.today[0]
    return {expanded,title:next?.title,hm:next?.remindAt,theme:getConfig().theme}
  })
  syncMini()
  timer=setInterval(()=>{
    if(blocked||!mini||!getConfig().orb||expanded)return
    if(isDndNow())mini.hide()
    else if(!mini.isVisible())mini.showInactive()
  },2500)
}
export function stopMini(){
  clearInterval(timer)
  if(registered)globalShortcut.unregister(key)
  mini?.destroy()
}
