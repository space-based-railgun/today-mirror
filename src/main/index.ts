// 今日镜 · 主进程入口：窗口 / 托盘隐私灯 / IPC / 服务装配
import { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, clipboard, powerMonitor } from 'electron'
import * as path from 'node:path'
import { IPC, APP_VERSION, type AppSnapshot, type AuthLevel, type CategoryKey, type UnifiedEvent, type EnergyToday, type PowerSample } from '../../shared/types'
import { initAudit, tailAudit, audit } from './services/audit'
import { initCrypto, isCryptoFallback } from './services/crypto'
import { initConfig, getConfig, isDndNow, privacyState, setMaster, setCategory, setPause, setExclusions, setDnd, setGeneral, todayStr } from './services/config'
import { openStore, closeStore, insertRawEvents, getRawEvents, getDayHighlights, countRawEvents, getReport, deleteDayData, clearAllSummaries, listTasks, getPlan, getChats, insertEnergySample, aggregateEnergy } from './services/store'
import { extractTasksForToday, addManualTask, setTaskRemind, pickTop3Tasks, autoStaleSweep, invalidateTop3 } from './services/tasks'
import { buildPlan } from './services/plan'
import { runSearch } from './services/search'
import { setTaskStatus, listMemos, saveMemo, deleteMemo } from './services/store'
import { scanMemos, startMemoModel, stopMemoModel } from './services/memoAI'
import { consult } from './services/assistant'
import { agendaTasks, scheduleTasks, snoozeTask, getTaskById } from './services/store'
import { workspace } from './services/workspace'
import { connectCapture,disconnectCapture,blockSession,importChatTasks,invalidateCapture } from './services/capture'
import { resumeAgent,stopAgent } from './services/memoAgent'
import { SensorManager } from './services/sensors'
import { currentProfile, resetProfileNow } from './services/profile'
import { generateReport, generateWeeklyReport, exportReportMd, exportReportPdf, reportExists } from './services/report'
import { usageReport } from './services/usage'
import { fetchExternalHotspots, getExternalSnapshot, feedNames } from './services/hotspots'
import { reminders } from './services/reminders'
import { startScheduler, stopScheduler, cleanupNow, maybeMorningBriefing } from './services/scheduler'
import { petCelebrate, petAvailablePublic } from './services/petBridge'
import { petShowBubble } from './services/petBubble'
import { brandIcon } from './services/icons'
import { parseChatExport, chatEventsFromParse } from './services/sensors/chatAdapter'
import { ollamaStatus, chatAskStream, abortChat } from './services/ai'
import { notificationSession, getNotifyDigest, syncNotifications } from './services/notifications'
import { geocodeCity, weatherNow } from './services/weather'
import { quickAsk } from './services/quickAsk'
import { applyAutoStart, getAutoStart, syncAutoStartState, AUTO_START_FLAG } from './services/autoStart'
import { randomUUID } from 'node:crypto'
import { initDataDir, getCurrentDataDir, migrateDataDir } from './services/dataDir'
import { getBridgeStatus, stopBridge, syncBridge } from './services/bridge'
import { onTaskDone, flushOutbox } from './services/taskBridge'
import {studyLink} from './services/studyLink'
import {desktopFind} from './services/desktop'
import {initHub} from './services/hub'
import {attachCare,careMenu,initCare} from './services/care'
import {idleWindow} from './services/idleWindow'
import {pulse} from './services/pulse'
import {initMini,stopMini,syncMini,blockMini,shortcutReady,present,resetOrb,desktopTool} from './services/mini'
import type {MiniTarget} from '../../shared/mini'
import {undoPlan} from './services/store'
import { Updater } from './services/updater'
import {drainService,handover,ocrOnce} from './services/background'

let win: BrowserWindow | null = null
let tray: Tray | null = null
let manager: SensorManager | null = null
let quitting = false
let pageReady=false
let trayTarget:MiniTarget|undefined
let lastBounds:Electron.Rectangle|undefined
let maximized=false

const isDev = !!process.env['VITE_DEV_SERVER_URL']
// 登录自启：只在托盘常驻，不主动弹主窗口（点托盘/通知照常打开）
const launchedByAutoStart = process.argv.includes(AUTO_START_FLAG)

// Windows 的高分屏下默认使用软件绘制。需要硬件加速时可加 --mirror-gpu。
if(process.platform==='win32'&&!process.argv.includes('--mirror-gpu'))app.disableHardwareAcceleration()
else app.commandLine.appendSwitch('disable-gpu-shader-disk-cache')

const sampling=app.isPackaged&&process.argv.includes('--mirror-ocr-once')
const gotLock = sampling||app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_e,args) => {if(!args.includes(AUTO_START_FLAG))showWindow()})
}

// 数据目录重定向：读取原始默认目录下的指针文件（app ready 前生效）
const defaultUserDataDir = app.getPath('userData')
const updater=new Updater(path.join(defaultUserDataDir,'updates'),
  ()=>getConfig().autoCheckUpdates!==false,notifyStateChange,
  exe=>{
    app.relaunch({execPath:exe,args:[]})
    app.quit()
  })
const dataDirInfo = initDataDir(defaultUserDataDir)
if (dataDirInfo.redirected) {
  app.setPath('userData', dataDirInfo.dir)
  app.setPath('cache', path.join(dataDirInfo.dir, 'Cache'))
}

function showWindow(): void {
  if (!win) createWindow()
  else {
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  }
}

function createWindow(inactive=false): void {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    ...lastBounds,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#05070f',
    title: '今日镜 · AI 只读监控助手',
    icon: brandIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win=window
  initHub(window)
  attachCare(window)
  window.webContents.on('did-start-loading',()=>{pageReady=false})
  window.once('closed',()=>{
    if(win===window){win=null;pageReady=false;trayTarget=undefined}
  })
  idleWindow(window,()=>!quitting&&win===window&&pageReady&&!window.isMinimized()&&!trayTarget,()=>{
    lastBounds=window.getNormalBounds()
    maximized=window.isMaximized()
    window.destroy()
  })
  // A hidden Windows launch can consume the first show request.
  // Retry only while the window is still hidden, never after a user close.
  let presented=false
  const reveal=()=>{
    if(presented||quitting||window.isDestroyed()||window.isVisible()||window.isMinimized())return
    presented=true
    if(maximized)window.maximize()
    const show=()=>inactive?window.showInactive():window.show()
    show()
    if(!window.isVisible()&&!window.isMinimized())show()
  }
  window.once('ready-to-show',reveal)
  window.webContents.once('did-finish-load',()=>setTimeout(reveal,350))
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  // 关闭 → 最小化到托盘（托盘常驻应用）
  win.on('close', (e) => {
    presented=true
    if (!quitting) {
      e.preventDefault()
      win?.hide()
    }
  })
  if (isDev) {
    void win.loadURL(process.env['VITE_DEV_SERVER_URL'] as string)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

// ---------- 托盘 ----------

let trayIcons: { on: Electron.NativeImage; paused: Electron.NativeImage; off: Electron.NativeImage } | null = null
let alertBlink: NodeJS.Timeout | null = null
let alertActive = false

function ensureTrayIcons(): void {
  if (trayIcons) return
  trayIcons = {
    on: brandIcon('on'),
    paused: brandIcon('paused'),
    off: brandIcon('off')
  }
}

function trayIconForState(): Electron.NativeImage {
  const state = privacyState()
  return state === 'on' ? trayIcons!.on : state === 'paused' ? trayIcons!.paused : trayIcons!.off
}

/** 重要提醒未确认时托盘闪烁 + 窗口闪烁，直到点「知道了」或通知 */
function setAlertActive(on: boolean): void {
  alertActive = on
  if (alertBlink) { clearInterval(alertBlink); alertBlink = null }
  if (on) {
    let flip = false
    alertBlink = setInterval(() => {
      flip = !flip
      if (tray && trayIcons) tray.setImage(flip ? trayIcons.paused : trayIconForState())
    }, 900)
  }
  updateTray()
}

let previousTray=''
function updateTray(): void {
  if (!tray || !manager) return
  ensureTrayIcons()
  const state = privacyState()
  const key=state+'|'+alertActive
  if(previousTray===key)return
  previousTray=key
  tray.setImage(trayIconForState())
  const label = state === 'on' ? '采集运行中' : state === 'paused' ? '已暂停' : '已总关闭'
  tray.setToolTip(`今日镜 — ${label}${alertActive ? ' · 有重要提醒待确认' : ''}（本机处理 · 不上传云端）`)
}

function openFromTray(target:MiniTarget){
  trayTarget=target
  showWindow()
  flushTrayTarget()
}
function flushTrayTarget(){
  if(!pageReady||!trayTarget||!win||win.isDestroyed())return
  win.webContents.send(IPC.trayAction,trayTarget)
  trayTarget=undefined
}
function refreshTrayMenu(){
  if(!tray)return
  const cfg=getConfig()
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开今日镜', click: () => showWindow() },
      { label: '快捷面板'+(shortcutReady()?'   Ctrl+Shift+空格':''), enabled:cfg.wizardDone, click:()=>present() },
      { label: '搜索文件与应用',click:()=>openFromTray('find') },
      { label: '轻能管家 · 电脑控制中心',click:()=>openFromTray('energy') },
      ...careMenu(message=>dialog.showErrorBox('轻能管家',message)),
      { label: '随手记',click:()=>present('note') },
      { label: '安排日程',click:()=>openFromTray('assistant') },
      { label: '提醒中心',click:()=>openFromTray('inbox') },
      { label: '桌面工具',submenu:[
        {label:'问问今日镜',click:()=>present('ask')},
        {label:'中英翻译',click:()=>present('translate')},
        {label:'整理笔记',click:()=>present('summary')},
        ...([['clip','截图'],['captions','Windows 实时字幕'],['paint','画图']] as const).map(([id,label])=>({
          label,click:()=>{void desktopTool(id).then(ok=>{if(!ok)dialog.showErrorBox('今日镜',label+'不可用，请检查 Windows 系统组件。')})}
        }))
      ]},
      { label: '显示悬浮球',type:'checkbox',checked:!!cfg.orb,enabled:cfg.wizardDone,click:item=>{
          setGeneral({orb:item.checked});syncMini();notifyStateChange()
      }},
      { label:'重置悬浮球位置',click:()=>resetOrb() },
      { type: 'separator' },
      { label: '暂停 15 分钟', click: () => doPause(15) },
      { label: '暂停 30 分钟', click: () => doPause(30) },
      { label: '暂停 60 分钟', click: () => doPause(60) },
      { label: '恢复采集', click: () => doPause(0) },
      { type: 'separator' },
      { label: '日报与周报',click:()=>openFromTray('report') },
      { label: '立即生成日报', click: () => { void generateReport(todayStr()).then(() => pushRemindersNow()) } },
      { label:'设置',click:()=>openFromTray('settings') },
      { type: 'separator' },
      { label: '退出', click: () => app.quit() }
    ])
  )
}
function buildTray(): void {
  ensureTrayIcons()
  tray = new Tray(trayIcons!.off)
  refreshTrayMenu()
  tray.on('click', () => showWindow())
  updateTray()
}

function doPause(minutes: number): void {
  setPause(minutes)
  manager?.sync()
  notifyStateChange()
}

// ---------- 状态推送 ----------

let pushStateTimer: NodeJS.Timeout | null = null

function buildSnapshot(): AppSnapshot {
  const cfg = getConfig()
  const state = privacyState()
  const day = todayStr()
  return {
    feeds:feedNames,quickReady:shortcutReady(),
    config: cfg,
    privacy: {
      state,
      pauseRemainMin: state === 'paused' ? Math.max(1, Math.ceil((cfg.pauseUntil - Date.now()) / 60000)) : undefined,
      dnd: isDndNow(),
      collectorStates: manager ? manager.states() : ({} as never)
    },
    eventCountToday: countRawEvents(day),
    hasReportToday: reportExists(day),
    dataDir: getCurrentDataDir(),
    version: APP_VERSION,
    update: updater.state,
    bridge: getBridgeStatus()
  }
}

function pushState(): void {
  if (win && !win.isDestroyed()) win.webContents.send(IPC.pushState, buildSnapshot())
}

function notifyStateChange(): void {
  updateTray()
  if (pushStateTimer) return
  pushStateTimer = setTimeout(() => {
    pushStateTimer = null
    pushState()
  }, 200)
}

function pushRemindersNow(): void {
  if (win && !win.isDestroyed()) {
    win.webContents.send(IPC.pushReminders, reminders.list())
  }
}

// ---------- 能耗 ----------

/** 一帧能耗：落库 + 推送驾驶舱（5 秒一帧，量级很小） */
function onPowerSample(s: PowerSample): void {
  insertEnergySample(s)
  if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) win.webContents.send(IPC.pushEnergy, s)
}

function buildEnergyToday(): EnergyToday {
  const day = todayStr()
  const capacity = manager?.power.capacityWh ?? null
  const agg = aggregateEnergy(day, capacity)
  return {
    ...agg,
    latest: manager?.power.latest ?? null,
    running: !!manager?.power.running,
    message: getConfig().energy?.enabled ? manager?.power.message : '未开启（设置 → 常规设置 → 能耗采集）'
  }
}

// ---------- IPC ----------

function registerIpc(): void {
  ipcMain.handle(IPC.getState, () => buildSnapshot())

  ipcMain.handle(IPC.setMaster, (_e, on: boolean) => {
    setMaster(!!on)
    invalidateCapture()
    manager?.sync()
    notifyStateChange()
    return buildSnapshot()
  })

  ipcMain.handle(IPC.setCategory, (_e, key: CategoryKey, patch: { enabled?: boolean; auth?: AuthLevel }) => {
    if (!key) return buildSnapshot()
    setCategory(key, patch ?? {})
    invalidateCapture()
    manager?.sync()
    notifyStateChange()
    // 聊天是「导入解析」型：开启但还没给导出文件时，主动引导
    if (key === 'chat' && getConfig().categories.chat.enabled && !getConfig().chatExportPath) {
      reminders.push({
        kind: 'status',
        title: '聊天记录需要导出文件',
        body: '聊天记录不会自动采集，需要你显式提供导出文件。',
        solutions: [
          '去「设置 → 聊天记录适配器」点「选择导出文件并解析」',
          '支持 txt / json / csv 导出；文件由你手动创建，本应用不破解任何应用加密'
        ]
      })
    }
    return buildSnapshot()
  })

  ipcMain.handle(IPC.setPause, (_e, minutes: number) => {
    setPause(Number(minutes) || 0)
    invalidateCapture()
    manager?.sync()
    notifyStateChange()
    return buildSnapshot()
  })

  ipcMain.handle(IPC.setExclusions, (_e, patch: Record<string, string[]>) => {
    setExclusions(patch)
    invalidateCapture()
    notifyStateChange()
    return buildSnapshot()
  })

  ipcMain.handle(IPC.setDnd, (_e, patch: { enabled?: boolean; start?: string; end?: string }) => {
    setDnd(patch)
    notifyStateChange()
    return buildSnapshot()
  })

  ipcMain.handle(IPC.setGeneral, (_e, patch: Record<string, unknown>) => {
    setGeneral(patch as Parameters<typeof setGeneral>[0])
    if(['orb','theme','quickKey','wizardDone'].some(k=>k in patch)){syncMini();refreshTrayMenu()}
    if ('captureIdeas' in patch||'memoAutoTasks' in patch||'ai' in patch)invalidateCapture()
    // 学习联动开关变更：立即启停桥服务（默认关闭，仅回环监听）
    if (patch && typeof patch === 'object' && 'bridge' in patch) syncBridge(defaultUserDataDir)
    // 能耗采样开关变更：拉起/停止采样子进程
    if (patch && typeof patch === 'object' && 'energy' in patch) manager?.reloadEnergy()
    // 系统通知摘要开启：稍后立即扫描一次
    if (patch && typeof patch === 'object' && 'notifyWatch' in patch) {
      const nw = (patch as { notifyWatch?: { enabled?: boolean } }).notifyWatch
      if (nw?.enabled) setTimeout(() => { syncNotifications(true) }, 80)
    }
    notifyStateChange()
    return buildSnapshot()
  })

  ipcMain.handle(IPC.getTimeline, (_e,hour?:number) => {
    if (hour!==undefined && (!Number.isInteger(hour) || hour<0 || hour>23)) throw Error('无效的小时')
    return getRawEvents(todayStr(),300,hour)
  })

  ipcMain.handle(IPC.getHighlights, () => getDayHighlights(todayStr()))

  ipcMain.handle(IPC.getProfile, () => currentProfile())

  ipcMain.handle(IPC.getExternalHotspots, async (_e, force?: boolean) => {
    if (force) return fetchExternalHotspots()
    return getExternalSnapshot()
  })

  ipcMain.handle(IPC.generateReport, async (_e, day?: string) => generateReport(day ?? todayStr()))

  ipcMain.handle(IPC.getReport, (_e, day?: string) => getReport(day ?? todayStr()))
  ipcMain.handle(IPC.usageReport, (_e, day, mode) => usageReport(day, mode))
  // Background launch and inactive notification windows must not consume today's brief.
  ipcMain.handle(IPC.briefDay, (e, seen?: string) => {
    if (!win || win.isDestroyed() || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame ||
        !win.isVisible() || win.isMinimized() || !win.isFocused()) return null
    const cfg = getConfig()
    const day = todayStr()
    if (!cfg.wizardDone || cfg.lastBriefDay === day) return null
    if (seen === day) setGeneral({lastBriefDay: day})
    return day
  })
  ipcMain.handle(IPC.exportWeek, async (_e, day, format) => {
    if (format !== 'md' && format !== 'pdf') throw new Error('无效格式')
    return (await generateWeeklyReport(day, format)).file
  })

  ipcMain.handle(IPC.exportReport, async (_e, day: string, format: 'md' | 'pdf') => {
    const r = getReport(day) ?? (await generateReport(day))
    return format === 'pdf' ? exportReportPdf(day, r.md,false,r.usageSnapshot?.day) : exportReportMd(day, r.md)
  })

  ipcMain.handle(IPC.aiStatus, () => ollamaStatus())

  // 能耗：实时一帧 / 今日聚合
  ipcMain.handle(IPC.energyNow, () => manager?.power.latest ?? null)
  ipcMain.handle(IPC.energyToday, () => buildEnergyToday())

  ipcMain.handle(IPC.getChats, (_e, day?: string) => getChats(day ?? todayStr()))

  ipcMain.handle(IPC.chatAsk, (_e, query: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) => {
    const requestId = randomUUID()
    const send = (p: { delta?: string; answer?: string; ok?: boolean }) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.chatChunk, { requestId, delta: p.delta })
        if (p.answer !== undefined) win.webContents.send(IPC.chatDone, { requestId, answer: p.answer, ok: p.ok })
      }
    }
    const hist = Array.isArray(history)
      ? history
          .filter((h) => h && (h.role === 'user' || h.role === 'assistant') && typeof h.content === 'string')
          .slice(-6)
          .map((h) => ({ role: h.role, content: String(h.content).slice(0, 600) }))
      : []
    void chatAskStream({ requestId, query: String(query ?? ''), history: hist, send })
    return { requestId }
  })

  ipcMain.handle(IPC.chatStop, (_e, requestId: string) => {
    abortChat(String(requestId ?? ''))
    return true
  })

  ipcMain.handle(IPC.runCleanup, () => {
    const res = cleanupNow()
    notifyStateChange()
    return res
  })

  ipcMain.handle(IPC.deleteToday, () => {
    deleteDayData(todayStr())
    audit('data:delete-today', { day: todayStr() })
    notifyStateChange()
    return true
  })

  ipcMain.handle(IPC.resetProfile, () => {
    resetProfileNow()
    return true
  })

  ipcMain.handle(IPC.clearSummaries, () => {
    clearAllSummaries()
    audit('data:clear-summaries', {})
    notifyStateChange()
    return true
  })

  ipcMain.handle(IPC.parseChat, (_e, filePath: string) => {
    const result = parseChatExport(filePath,lines=>{void importChatTasks(lines).catch(()=>audit('memo:chat-failed',{}))})
    insertRawEvents(chatEventsFromParse(filePath, result))
    setGeneral({ chatExportPath: filePath })
    manager?.sync()
    notifyStateChange()
    return result
  })

  ipcMain.handle(IPC.getAudit, () => tailAudit(150))
  ipcMain.handle(IPC.getReminders, () => reminders.list())
  ipcMain.handle(IPC.dismissReminder, (_e, id: string) => {
    reminders.dismiss(id)
    if (!reminders.list().some((r) => r.level === 'urgent' || r.level === 'important')) setAlertActive(false)
    return true
  })

  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return true
  })

  ipcMain.handle(IPC.chooseFile, async () => {
    if (!win) return null
    const res = await dialog.showOpenDialog(win, {
      title: '选择聊天导出文件（显式授权，只读解析）',
      properties: ['openFile'],
      filters: [
        { name: '聊天导出文件', extensions: ['txt', 'json', 'csv'] },
        { name: '全部文件', extensions: ['*'] }
      ]
    })
    return res.canceled ? null : res.filePaths[0]
  })

  // ---- 任务 / 计划 / 搜索 ----
  ipcMain.handle(IPC.memosList, () => listMemos())
  ipcMain.handle(IPC.studyLink,(e,port,sid,task)=>{
    if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame||!getConfig().wizardDone)throw Error('请打开今日镜')
    return studyLink(win,port,sid,task)
  })
  ipcMain.handle(IPC.pulse,(_e,day,span)=>pulse(day,span))
  ipcMain.handle(IPC.undoPlan,(_e,ids)=>{
    const ok=undoPlan(ids)
    if(ok){invalidateTop3();pushRemindersNow()}
    return ok
  })
  ipcMain.handle(IPC.agenda, () => agendaTasks())
  ipcMain.handle(IPC.assistant, (_e, mode, query, memoId) => consult(mode,query,memoId))
  ipcMain.handle(IPC.schedule, (_e, drafts) => {
    const ids=scheduleTasks(drafts)
    invalidateTop3()
    pushRemindersNow()
    return ids
  })
  ipcMain.handle(IPC.snooze, (_e,id,minutes) => {
    const ok=snoozeTask(Number(id), Number(minutes) || 15)
    if(ok)pushRemindersNow()
    return ok
  })
  ipcMain.handle(IPC.desktopFind,async(e,command,id)=>{
    const owner=win
    if(!owner||e.sender!==owner.webContents||e.senderFrame!==owner.webContents.mainFrame)throw Error('窗口未就绪')
    return desktopFind(command,id,()=>!owner.isDestroyed()&&owner.isFocused()&&owner.isVisible()&&powerMonitor.getSystemIdleState(300)!=='locked')
  })
  ipcMain.handle(IPC.workspace, (e,key,input)=>{
    if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame)throw Error('窗口未就绪')
    return workspace(win,key,input)
  })
  ipcMain.handle(IPC.memoScan, (_e, source, text, auto) => scanMemos(source,text,auto===true))
  ipcMain.handle(IPC.memoStart, () => startMemoModel())
  ipcMain.handle(IPC.memosSave, (_e, value, immediate) => saveMemo(value, immediate === true))
  ipcMain.handle(IPC.memosDelete, (_e, id) => deleteMemo(id))
  ipcMain.handle(IPC.tasksList, (_e, day?: string) => listTasks(day ?? todayStr()))
  ipcMain.handle(IPC.tasksAdd, (_e, title: string) => addManualTask(todayStr(), String(title ?? '')))
  const studyPending=new Map<number,ReturnType<typeof setTimeout>>()
  ipcMain.handle(IPC.tasksSetStatus, async (_e, id: number, status: 'open' | 'done' | 'dismissed') => {
    const t = getTaskById(Number(id))
    if(!t||!['open','done','dismissed'].includes(status))return false
    if(t.source==='zhiyuan'&&!t.externalId?.startsWith('v2:')&&status==='done'){
      if(!win||t.status!=='open'||t.evidenceSentAt)return false
      const result=await dialog.showMessageBox(win,{type:'question',buttons:['取消','确认完成'],defaultId:0,cancelId:0,
        message:'完成「'+t.title+'」？',detail:getConfig().bridge?.enabled?'若配置了学伴回调，15 秒后发送任务标识、匹配的学习片段编号和分钟数。发送前可在助理的已完成列表恢复任务。':'联动关闭，仅在本机标记完成。'})
      if(!result.response||getTaskById(t.id)?.status!=='open')return false
    }
    if(t.source==='zhiyuan'&&status==='open'&&t.evidenceSentAt)return false
    clearTimeout(studyPending.get(t.id));studyPending.delete(t.id)
    setTaskStatus(Number(id), status)
    pushRemindersNow()
    invalidateTop3()
    // 行动层闭环：任务完成 → 桌宠庆祝气泡
    if (status === 'done' && t) {
      petCelebrate(t.title)
      // L1：学伴任务完成时回写脱敏证据（异步，不阻塞 UI）
      if(t.source==='zhiyuan'&&!t.externalId?.startsWith('v2:')&&getConfig().bridge?.enabled){
        studyPending.set(t.id,setTimeout(()=>{
          studyPending.delete(t.id)
          const done=getTaskById(t.id)
          if(done?.status==='done'&&getConfig().bridge?.enabled)void onTaskDone(done).finally(notifyStateChange)
        },15000))
      }
    }
    return true
  })
  ipcMain.handle(IPC.tasksTop3, (_e, day?: string) => pickTop3Tasks(day ?? todayStr()))
  // 桌宠联测：直发一条气泡（走 pet.enabled 闸门，绕过类型冷却），返回桌宠是否在线（离线时 petShowBubble 静默跳过）
  ipcMain.handle(IPC.petTestBubble, () => {
    const online = petAvailablePublic()
    if (online) petShowBubble('联测气泡：今日镜 ↔ 鲸语链路正常 ✅', '今日镜 · 联测', 15000)
    return online
  })
  ipcMain.handle(IPC.tasksSweep, () => {
    const r = autoStaleSweep(todayStr())
    notifyStateChange()
    return r
  })
  ipcMain.handle(IPC.tasksSetRemind, (_e, id: number, hm: string | null) => {
    setTaskRemind(Number(id), hm)
    return true
  })
  ipcMain.handle(IPC.tasksExtract, () => extractTasksForToday())
  ipcMain.handle(IPC.planGet, (_e, day?: string) => getPlan(day ?? todayStr()))
  ipcMain.handle(IPC.planGenerate, (_e, day?: string) => buildPlan(day ?? todayStr()))
  ipcMain.handle(IPC.searchRun, async (_e, query: string) => runSearch(String(query ?? '').slice(0, 120)))

  // 首页简报：通知摘要 / 天气 / 规则版速答
  ipcMain.handle(IPC.notifyDigest, () => getNotifyDigest())
  ipcMain.handle(IPC.notifyScan, () => {
    syncNotifications(true)
    return getNotifyDigest()
  })
  ipcMain.handle(IPC.weatherNow, (_e, force?: boolean) => weatherNow(force === true))
  ipcMain.handle(IPC.geocodeCity, (_e, name: string) => geocodeCity(String(name ?? '')))
  ipcMain.handle(IPC.quickAsk, (_e, q: string) => quickAsk(String(q ?? '')))
  ipcMain.handle(IPC.update,(e,action)=>{
    if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame)throw Error('窗口未就绪')
    if(!['ready','check','install','cancel'].includes(action))throw Error('无效的更新操作')
    updater.action(action)
    if(action==='ready'){pageReady=true;flushTrayTarget()}
  })
  ipcMain.handle(IPC.autoStart, (e, enabled?: boolean) =>{
    if(!win||e.sender!==win.webContents||e.senderFrame!==win.webContents.mainFrame)throw Error('窗口未就绪')
    return typeof enabled==='boolean'?applyAutoStart(enabled):getAutoStart()
  })

  // 提醒附带的一键动作
  ipcMain.handle(IPC.reminderAction, (_e, action: string) => {
    if (action === 'clear-clipboard') {
      clipboard.clear()
      audit('privacy:clipboard-cleared', {})
      return true
    }
    if (action === 'pause-15') {
      setPause(15)
      manager?.sync()
      notifyStateChange()
      return true
    }
    return false
  })

  // 目录选择（导出目录 / 数据目录迁移）
  ipcMain.handle(IPC.chooseDir, async () => {
    if (!win) return null
    const res = await dialog.showOpenDialog(win, { title: '选择目录', properties: ['openDirectory', 'createDirectory'] })
    return res.canceled ? null : res.filePaths[0]
  })

  ipcMain.handle(IPC.dataMigrate, async (_e, target: string) => {
    const t = String(target ?? '').trim()
    if (!t || !win) return { ok: false, message: '目标为空或窗口未就绪' }
    const confirmRes = await dialog.showMessageBox(win, {
      type: 'warning',
      title: '迁移数据目录',
      message: `将把数据（数据库/配置/审计/密钥）复制到：\n${t}\n并写指针文件，重启后生效。继续？`,
      buttons: ['取消', '迁移并重启'],
      defaultId: 1,
      cancelId: 0
    })
    if (confirmRes.response !== 1) return { ok: false, message: '已取消' }
    const result = migrateDataDir(t, defaultUserDataDir, () => {
      manager?.stopAll()
      stopScheduler()
      disconnectCapture()
      stopAgent()
      closeStore()
    })
    audit('data:migrate', { target: t, ok: result.ok, message: result.message })
    await dialog.showMessageBox(win, {
      type: result.ok ? 'info' : 'warning',
      title: '迁移结果',
      message: result.message,
      detail: result.ok ? '应用即将退出，请用桌面快捷方式重新启动。' : ''
    })
    if (result.ok) {
      quitting = true
      stopMemoModel()
      app.exit(0)
    }
    return result
  })
}

// ---------- 生命周期 ----------

void app.whenReady()
  .then(async () => {
    try {
      if(!gotLock)return
      if(sampling){
        setTimeout(()=>app.exit(1),48000)
        try{await ocrOnce(app.getPath('userData'));app.exit(0)}catch{app.exit(1)}
        return
      }
      const newer=isDev?null:updater.redirect()
      if(newer){
        app.relaunch({execPath:newer,args:launchedByAutoStart?[AUTO_START_FLAG]:[]})
        app.exit(0)
        return
      }
      app.setAppUserModelId('com.todaymirror.prototype')
  drainService()
  const userData = app.getPath('userData')
  initAudit(userData)
  const cryptoRes = initCrypto(userData)
  if (cryptoRes.fallback) audit('crypto:dpapi-fallback', {})
  initConfig(userData)
  syncAutoStartState()
  const canRelease=()=>!quitting&&!win&&!trayTarget&&!alertActive&&
    !['checking','downloading','verifying','extracting','restarting'].includes(updater.state.phase)
  if(launchedByAutoStart&&await handover(defaultUserDataDir,canRelease,true))return
  updater.start()
  openStore(userData)
  connectCapture(()=>{if(win&&!win.isDestroyed())win.webContents.send(IPC.memoIncoming)})
  void resumeAgent().catch(()=>audit('memo:agent-unavailable',{}))
  syncBridge(defaultUserDataDir)

  // 事件流：入库 → 提醒检测 → 推送 UI
  manager = new SensorManager(
    (events: UnifiedEvent[]) => {
      insertRawEvents(events)
      reminders.observe(events)
      if (win && !win.isDestroyed()) win.webContents.send(IPC.pushEvents, events)
    },
    () => notifyStateChange(),
    onPowerSample
  )
  reminders.setNotifier((r, source) => {
    if (win && !win.isDestroyed()) win.webContents.send(IPC.pushReminders, r)
    // 通知点击：打开驾驶舱直达内容并停止闪烁
    if (source === 'click') {
      showWindow()
      setAlertActive(false)
      return
    }
    if (source === 'push' && !isDndNow() && (r.level === 'important' || r.level === 'urgent')) {
      win?.flashFrame(true)
      setAlertActive(true)
      if (r.level === 'urgent'){
        if(win)win.showInactive()
        else createWindow(true)
      }
    }
    updateTray()
  })
  startScheduler(() => manager?.sync(),userData)
  // L1：上次退出前未送达的证据回写，启动后自动补交
  void flushOutbox()
  // 晨间简报：解锁/唤醒时推送（05:00–12:00，每天一次）
  powerMonitor.on('lock-screen', () => {blockMini(true);blockSession({locked:true});notificationSession({locked:true});manager?.setSessionState({locked: true})})
  powerMonitor.on('suspend', () => {blockMini(true);blockSession({sleeping:true});notificationSession({sleeping:true});manager?.setSessionState({sleeping: true})})
  powerMonitor.on('unlock-screen', () => {
    blockMini(false);blockSession({locked:false});notificationSession({locked:false})
    manager?.setSessionState({locked: false})
    void maybeMorningBriefing('unlock')
  })
  powerMonitor.on('resume', () => {
    const locked = powerMonitor.getSystemIdleState(300) === 'locked'
    blockMini(locked);blockSession({sleeping:false,locked});notificationSession({sleeping:false,locked})
    manager?.setSessionState(locked ? {sleeping: false, locked: true} : {sleeping: false})
    if (!locked) void maybeMorningBriefing('resume')
  })
  if (powerMonitor.getSystemIdleState(300) === 'locked') {blockMini(true);blockSession({locked:true});notificationSession({locked:true});manager.setSessionState({locked: true})}
  manager.sync()
  syncNotifications()
  registerIpc()
  initCare(()=>win,refreshTrayMenu)
  const route=process.argv.find(a=>a.startsWith('--mirror-open='))?.split('=')[1]??''
  const panel=['menu','note','ask','summary','translate'].includes(route)
  if(!launchedByAutoStart&&!win&&!panel)createWindow()
  initMini(()=>win,openFromTray,()=>{refreshTrayMenu();notifyStateChange()})
  buildTray()
  if(panel)present(route as Exclude<import('../../shared/mini').MiniMode,'closed'>)
  if(['find','assistant','inbox','report','settings','energy','memo'].includes(route))openFromTray(route as MiniTarget)
  if(route==='reset')resetOrb()
  if(route==='digest')void generateReport(todayStr()).then(()=>pushRemindersNow())
  if(['clip','captions','paint'].includes(route))void desktopTool(route)
  // Only take over after the existing renderer idle protocol has safely
  // discarded every window. Never discard a minimised page or an editor.
  setInterval(()=>{if(canRelease())void handover(defaultUserDataDir,canRelease,false)},5000).unref()
  audit('app:start', { version: APP_VERSION,pid:process.pid,autoStart:launchedByAutoStart,dpapi: cryptoRes.fallback ? 'fallback' : 'dpapi' })

  if (isCryptoFallback()) {
    setTimeout(() => {
      reminders.push({
        kind: 'status',
        title: '加密降级提示',
        body: 'DPAPI 不可用，已退化为机器特征派生密钥保护本地数据。'
      })
    }, 3000)
  }
  } catch (e) {
    // 启动链路任何一步失败都要可见，绝不静默无窗运行
    dialog.showErrorBox('今日镜启动失败', String((e as Error).stack ?? e).slice(0, 800))
    app.exit(1)
  }
})

app.on('before-quit', () => {
  quitting = true
  if(sampling)return
  stopMini()
  updater.stop()
  if(!gotLock)return
  disconnectCapture()
  stopAgent()
  stopMemoModel()
  manager?.stopAll()
  stopScheduler()
  stopBridge()
  closeStore()
  audit('app:quit', {})
})

// 托盘常驻：关窗不退出
app.on('window-all-closed', () => {
  /* 保持在托盘运行 */
})

app.on('activate', () => showWindow())
