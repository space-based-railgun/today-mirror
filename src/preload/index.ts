// 渲染进程桥：contextBridge 暴露类型化 API；sandbox 模式下只允许 ipcRenderer
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import { IPC, type Memo, type MemoSource } from '../../shared/types'

function subscribe(channel: string, cb: (...args: unknown[]) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]) => cb(...args)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api = {
  // 状态与开关
  getState: () => ipcRenderer.invoke(IPC.getState),
  setMaster: (on: boolean) => ipcRenderer.invoke(IPC.setMaster, on),
  setCategory: (key: string, patch: { enabled?: boolean; auth?: 'none' | 'today' | 'permanent' }) =>
    ipcRenderer.invoke(IPC.setCategory, key, patch),
  setPause: (minutes: number) => ipcRenderer.invoke(IPC.setPause, minutes),
  setExclusions: (patch: Record<string, string[]>) => ipcRenderer.invoke(IPC.setExclusions, patch),
  setDnd: (patch: { enabled?: boolean; start?: string; end?: string }) => ipcRenderer.invoke(IPC.setDnd, patch),
  setGeneral: (patch: Record<string, unknown>) => ipcRenderer.invoke(IPC.setGeneral, patch),
  petTestBubble: () => ipcRenderer.invoke(IPC.petTestBubble) as Promise<boolean>,

  // 数据视图
  getTimeline: (hour?:number) => ipcRenderer.invoke(IPC.getTimeline,hour),
  getHighlights: () => ipcRenderer.invoke(IPC.getHighlights),
  getProfile: () => ipcRenderer.invoke(IPC.getProfile),
  getExternalHotspots: (force?: boolean) => ipcRenderer.invoke(IPC.getExternalHotspots, force),

  // 日报
  generateReport: (day?: string) => ipcRenderer.invoke(IPC.generateReport, day),
  getReport: (day?: string) => ipcRenderer.invoke(IPC.getReport, day),
  usageReport: (day: string, mode: 'day' | 'week') => ipcRenderer.invoke(IPC.usageReport, day, mode),
  briefDay: (seen?: string): Promise<string | null> => ipcRenderer.invoke(IPC.briefDay, seen),
  exportWeek: (day: string, format: 'md' | 'pdf') => ipcRenderer.invoke(IPC.exportWeek, day, format),
  exportReport: (day: string, format: 'md' | 'pdf') => ipcRenderer.invoke(IPC.exportReport, day, format),
  aiStatus: () => ipcRenderer.invoke(IPC.aiStatus),

  // 能耗（轻能管家内核）
  energyNow: () => ipcRenderer.invoke(IPC.energyNow),
  hub:(action:string,value?:unknown)=>ipcRenderer.invoke(IPC.hub,action,value) as Promise<boolean>,
  onHubFrame:(cb:(data:import('../../shared/hub').HubView|null)=>void)=>subscribe(IPC.hubFrame,cb as (...args:unknown[])=>void),
  onHubWake:(cb:()=>void)=>subscribe(IPC.hubWake,cb),
  care:{
    pins:(ids:string[])=>ipcRenderer.invoke(IPC.care,'pins',ids) as Promise<boolean>,
    until:()=>ipcRenderer.invoke(IPC.care,'until') as Promise<number>,
    keep:(minutes:number)=>ipcRenderer.invoke(IPC.care,'keep',minutes) as Promise<number>,
    onChange:(cb:(until:number)=>void)=>subscribe(IPC.careUpdate,cb as (...args:unknown[])=>void),
    review:()=>ipcRenderer.invoke(IPC.care,'review') as Promise<import('../../shared/care').Review>,
    locate:(id:string)=>ipcRenderer.invoke(IPC.care,'locate',id) as Promise<boolean>,
    clear:()=>ipcRenderer.invoke(IPC.care,'clear') as Promise<boolean>
  },
  energyToday: () => ipcRenderer.invoke(IPC.energyToday),
  onEnergy: (cb: (s: unknown) => void) => subscribe(IPC.pushEnergy, cb as (...args: unknown[]) => void),

  // 数据管理
  runCleanup: () => ipcRenderer.invoke(IPC.runCleanup),
  deleteToday: () => ipcRenderer.invoke(IPC.deleteToday),
  resetProfile: () => ipcRenderer.invoke(IPC.resetProfile),
  clearSummaries: () => ipcRenderer.invoke(IPC.clearSummaries),

  // 聊天导出 / 审计 / 提醒
  parseChat: (filePath: string) => ipcRenderer.invoke(IPC.parseChat, filePath),

  // 任务 / 计划 / 搜索
  memosList: () => ipcRenderer.invoke(IPC.memosList),
  studyLink:(port:number,sid:string,task?:number):Promise<import('../../shared/pilot').StudyLink>=>ipcRenderer.invoke(IPC.studyLink,port,sid,task),
  pulse:(day:string,span:1|7):Promise<import('../../shared/pilot').Pulse>=>ipcRenderer.invoke(IPC.pulse,day,span),
  undoPlan:(ids:number[]):Promise<boolean>=>ipcRenderer.invoke(IPC.undoPlan,ids),
  agenda: () => ipcRenderer.invoke(IPC.agenda),
  desktopFind: (command:import('../../shared/desktop').DesktopRequest,id?:string)=>ipcRenderer.invoke(IPC.desktopFind,command,id),
  workspace: (key:string,input:unknown) => ipcRenderer.invoke(IPC.workspace,key,input),
  consult: (mode:string,q:string,id?:string) => ipcRenderer.invoke(IPC.assistant,mode,q,id),
  schedule: (drafts:unknown) => ipcRenderer.invoke(IPC.schedule,drafts),
  snooze: (id:number, minutes?:number) => ipcRenderer.invoke(IPC.snooze,id,minutes),
  onMemoIncoming: (cb:(...args:unknown[])=>void) => subscribe(IPC.memoIncoming,cb),
  memoScan: (source:MemoSource, text:string, auto:boolean) => ipcRenderer.invoke(IPC.memoScan,source,text,auto),
  memoStart: () => ipcRenderer.invoke(IPC.memoStart),
  memosSave: (memo: Memo, immediate = false) => ipcRenderer.invoke(IPC.memosSave, memo, immediate),
  memosDelete: (id: string) => ipcRenderer.invoke(IPC.memosDelete, id),
  tasksList: (day?: string) => ipcRenderer.invoke(IPC.tasksList, day),
  tasksAdd: (title: string) => ipcRenderer.invoke(IPC.tasksAdd, title),
  tasksSetStatus: (id: number, status: 'open' | 'done' | 'dismissed') => ipcRenderer.invoke(IPC.tasksSetStatus, id, status),
  tasksSetRemind: (id: number, hm: string | null) => ipcRenderer.invoke(IPC.tasksSetRemind, id, hm),
  tasksTop3: (day?: string) => ipcRenderer.invoke(IPC.tasksTop3, day),
  tasksSweep: () => ipcRenderer.invoke(IPC.tasksSweep),
  tasksExtract: () => ipcRenderer.invoke(IPC.tasksExtract),
  planGet: (day?: string) => ipcRenderer.invoke(IPC.planGet, day),
  planGenerate: (day?: string) => ipcRenderer.invoke(IPC.planGenerate, day),
  searchRun: (query: string) => ipcRenderer.invoke(IPC.searchRun, query),
  chatAsk: (query: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
    ipcRenderer.invoke(IPC.chatAsk, query, history),
  chatStop: (requestId: string) => ipcRenderer.invoke(IPC.chatStop, requestId),
  getChats: (day?: string) => ipcRenderer.invoke(IPC.getChats, day),
  onChatChunk: (cb: (p: { requestId: string; delta?: string }) => void) => subscribe(IPC.chatChunk, cb as (...args: unknown[]) => void),
  onChatDone: (cb: (p: { requestId: string; answer?: string; ok?: boolean }) => void) => subscribe(IPC.chatDone, cb as (...args: unknown[]) => void),

  getAudit: () => ipcRenderer.invoke(IPC.getAudit),
  getReminders: () => ipcRenderer.invoke(IPC.getReminders),
  dismissReminder: (id: string) => ipcRenderer.invoke(IPC.dismissReminder, id),
  reminderAction: (action: string) => ipcRenderer.invoke(IPC.reminderAction, action),
  notifyDigest: () => ipcRenderer.invoke(IPC.notifyDigest),
  notifyScan: () => ipcRenderer.invoke(IPC.notifyScan),
  weatherNow: (force?: boolean) => ipcRenderer.invoke(IPC.weatherNow, force),
  geocodeCity: (name: string) => ipcRenderer.invoke(IPC.geocodeCity, name),
  quickAsk: (q: string) => ipcRenderer.invoke(IPC.quickAsk, q),
  autoStart: (enabled?: boolean) => ipcRenderer.invoke(IPC.autoStart, enabled),
  update: (action: string) => ipcRenderer.invoke(IPC.update, action),

  // 系统
  openExternal: (url: string) => ipcRenderer.invoke(IPC.openExternal, url),
  chooseFile: () => ipcRenderer.invoke(IPC.chooseFile),
  chooseDir: () => ipcRenderer.invoke(IPC.chooseDir),
  dataMigrate: (target: string) => ipcRenderer.invoke(IPC.dataMigrate, target),

  // 推送订阅
  onTrayAction: (cb:(target:string)=>void)=>subscribe(IPC.trayAction,cb as (...args:unknown[])=>void),
  onEvents: (cb: (events: unknown[]) => void) => subscribe(IPC.pushEvents, cb as (...args: unknown[]) => void),
  onState: (cb: (state: unknown) => void) => subscribe(IPC.pushState, cb as (...args: unknown[]) => void),
  onReminders: (cb: (r: unknown) => void) => subscribe(IPC.pushReminders, cb as (...args: unknown[]) => void)
}

// Keep editor state in its existing renderer. Never copy drafts into a cache.
const miniWindow=process.argv.includes('--mirror-mini')
let edited=false
if(!miniWindow){
  const mark=()=>{edited=true}
  window.addEventListener('input',mark,true)
  window.addEventListener('compositionstart',mark,true)
}
ipcRenderer.on(IPC.idleWindow,(_,token:number)=>{
  if(!document.hidden||edited||document.querySelector('dialog[open]'))return
  const safe=miniWindow?'.orb[data-idle="true"]':'.app-shell[data-idle="true"]'
  if(document.querySelector(safe))ipcRenderer.send(IPC.idleWindow,token)
})

if(miniWindow){
  contextBridge.exposeInMainWorld('mirrorMini',{
    motion:(event:string)=>ipcRenderer.send(IPC.orbMotion,event),
    action:(action:string,value?:string)=>ipcRenderer.invoke(IPC.mini,action,value),
    onChange:(fn:()=>void)=>subscribe(IPC.mini,fn)
  })
}else contextBridge.exposeInMainWorld('today', api)

export type TodayApi = typeof api
