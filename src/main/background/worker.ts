// Existing rules, encrypted SQLite and integrations run without a browser process.
import {createInterface} from 'node:readline'
import {readSync,writeFileSync} from 'node:fs'
import path from 'node:path'
import {spawn,type ChildProcess} from 'node:child_process'
import {send,clipResult} from './platform'
import {initAudit,audit} from '../services/audit'
import {resumeCrypto,encryptField,decryptField} from '../services/crypto'
import {initDataDir} from '../services/dataDir'
import {getConfig,initConfig,isDndNow,privacyState,setPause,setGeneral} from '../services/config'
import {openStore,closeStore,insertEnergySample,insertRawEvents} from '../services/store'
import {connectCapture,disconnectCapture,blockSession,invalidateCapture} from '../services/capture'
import {resumeAgent,stopAgent} from '../services/memoAgent'
import {stopMemoModel} from '../services/memoAI'
import {syncBridge,stopBridge} from '../services/bridge'
import {SensorManager} from '../services/sensors'
import {reminders} from '../services/reminders'
import {initClock,runTick,stopScheduler,maybeMorningBriefing} from '../services/scheduler'
import {flushOutbox} from '../services/taskBridge'
import {notificationSession,syncNotifications} from '../services/notifications'
import {Updater} from '../services/updater'
import type {UnifiedEvent} from '../../../shared/types'

delete process.env.ELECTRON_RUN_AS_NODE
let boot:{dir:string;root:string;orb:{x:number;y:number;size:number;hideUntil:number};auto:boolean}
let manager:SensorManager,updater:Updater,frame:(line:string)=>void
let active=false,locked=false,sleeping=false,ocr:ChildProcess|undefined
let last=''
function state(){
  if(!active)return
  const config=getConfig(), show=config.orb&&!isDndNow()&&Date.now()>=boot.orb.hideUntil
  const {x,y,size}=boot.orb
  const line=['STATE',privacyState(),Number(!!config.orb),Number(config.quickKey!==false),Number(show),x,y,size].join(' ')
  if(last!==line){send(line);last=line}
}
function session(){
  const change={locked,sleeping}
  if(locked||sleeping)ocr?.kill()
  notificationSession(change)
  blockSession(change)
  manager.setSessionState(change)
  state()
}
function once(fg:object):Promise<UnifiedEvent|undefined>{
  return new Promise(resolve=>{
    if(ocr||locked||sleeping)return resolve(undefined)
    const child=ocr=spawn(process.execPath,['--mirror-ocr-once'],{
      stdio:['pipe','pipe','ignore'],windowsHide:true,timeout:50000
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(encryptField(JSON.stringify({purpose:'scheduled-ocr',fg}))+'\n')
    let result=''
    child.stdout.setEncoding('utf8').on('data',s=>{if(result.length<4096)result+=s})
    child.once('error',()=>resolve(undefined))
    child.once('close',code=>{
      if(ocr===child)ocr=undefined
      if(code===0)try{
        const row=JSON.parse(decryptField(result.trim()))
        if(row.source==='screen'&&row.action==='ocr'&&typeof row.summary==='string')return resolve(row)
      }catch{}
      resolve(undefined)
    })
  })
}
function start(blocked:boolean){
  const dir=initDataDir(boot.root).dir
  if(dir!==boot.dir)throw Error('data directory changed')
  initAudit(dir)
  initConfig(dir)
  openStore(dir)
  active=true
  locked=blocked
  updater=new Updater(path.join(boot.root,'updates'),()=>getConfig().autoCheckUpdates!==false,()=>{},()=>{})
  updater.start()
  connectCapture(()=>{})
  void resumeAgent().catch(()=>audit('memo:agent-unavailable',{}))
  syncBridge(boot.root)
  manager=new SensorManager(events=>{
    insertRawEvents(events)
    reminders.observe(events)
  },state,s=>insertEnergySample(s))
  frame=manager.nativeForeground(on=>send(on?'FG ON':'FG OFF'))
  manager.backgroundOcr(once,boot.auto)
  session()
  manager.sync()
  initClock(dir)
  runTick(()=>manager.sync())
  void flushOutbox()
  syncNotifications()
  audit('service:start',{pid:process.pid,host:process.ppid})
  send('READY')
}
function stop(code=0):never{
  if(active){
    active=false
    ocr?.kill()
    updater.stop()
    disconnectCapture()
    stopAgent()
    stopMemoModel()
    manager.stopAll()
    stopScheduler()
    stopBridge()
    closeStore()
    audit('service:stop',{code})
  }
  process.exit(code)
}
function receive(line:string){
  if(line==='QUIT')stop()
  if(!boot){
    boot=JSON.parse(line)
    send('LOADED')
    return
  }
  if(!active){
    if(line==='GO 0'||line==='GO 1')start(line==='GO 1')
    return
  }
  if(line.startsWith('FRAME ')){frame(line.slice(6));return}
  if(line.startsWith('TEXT ')){clipResult(line.slice(5));return}
  if(line==='TICK')runTick(()=>manager.sync())
  if(line==='LOCK'){locked=true;session()}
  if(line==='SUSPEND'){sleeping=true;session()}
  if(line==='UNLOCK'||line.startsWith('RESUME ')){
    locked=line==='RESUME 1'
    if(line!=='UNLOCK')sleeping=false
    session()
    if(!locked&&!sleeping)void maybeMorningBriefing(line==='UNLOCK'?'unlock':'resume')
  }
  if(/^PAUSE (0|15|30|60)$/.test(line)){
    setPause(Number(line.slice(6)))
    invalidateCapture()
    ocr?.kill()
    manager.sync()
  }
  if(line==='ORB')setGeneral({orb:!getConfig().orb})
  if(/^MOVE -?\d{1,6} -?\d{1,6} \d{2,3}$/.test(line)){
    const [,x,y,size]=line.split(' ').map(Number)
    Object.assign(boot.orb,{x,y,size})
    try{writeFileSync(path.join(boot.dir,'orb-physical.json'),JSON.stringify({x,y}))}catch{}
  }
  state()
}
process.stdout.on('error',()=>stop(1))
const key=Buffer.alloc(32)
for(let filled=0;filled<key.length;){
  const n=readSync(0,key,filled,key.length-filled,null)
  if(!n)process.exit(1)
  filled+=n
}
resumeCrypto(key)
key.fill(0)
createInterface({input:process.stdin}).on('line',receive).once('close',()=>stop())
