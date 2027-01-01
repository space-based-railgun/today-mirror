import {app,BrowserWindow,powerMonitor} from 'electron'
import {spawn,execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {sessionKey,isCryptoFallback,initCrypto,encryptField,decryptField} from './crypto'
import {serviceIdle,serviceOrb} from './mini'
import {getConfig,isCategoryAllowed,isPaused,initConfig} from './config'
import {keepingAwake} from './care'
import {audit} from './audit'
import {ScreenOcrSensor} from './sensors/screenOcr'

function host(){
  return path.join(app.getAppPath(),'native','bin','mirror-service.exe')
}
function scope(){
  return createHash('sha256').update(app.getPath('userData').toLowerCase()).digest('hex').slice(0,24)
}
export function drainService(){
  if(!app.isPackaged||process.platform!=='win32'||!existsSync(host()))return
  execFileSync(host(),['--drain',scope()],{windowsHide:true,stdio:'ignore',timeout:8500})
}
let failed=false,launching=false
export async function handover(root:string,eligible:()=>boolean,auto:boolean){
  const cfg=getConfig()
  const safe=()=>!failed&&eligible()&&BrowserWindow.getAllWindows().length===0&&
    !keepingAwake()&&serviceIdle()&&cfg.wizardDone&&!cfg.pet?.enabled&&!isCryptoFallback()&&
    (!isCategoryAllowed('ocr')||isCategoryAllowed('appWindow'))
  if(!app.isPackaged||process.platform!=='win32'||launching||process.argv.includes('--mirror-compat')||
      !safe()||!existsSync(host())||!existsSync(path.join(__dirname,'background.cjs')))return false
  launching=true
  try{
    const info=JSON.stringify({root,dir:app.getPath('userData'),orb:serviceOrb(),auto})
    const child=spawn(host(),[String(process.pid),scope()],{windowsHide:true,detached:true,stdio:['pipe','pipe','ignore']})
    const key=sessionKey()
    const loaded=await new Promise<boolean>(resolve=>{
      const timeout=setTimeout(()=>resolve(false),10000)
      function finish(ok:boolean){clearTimeout(timeout);resolve(ok)}
      child.once('error',()=>finish(false))
      child.once('exit',()=>finish(false))
      child.stdin.on('error',()=>finish(false))
      child.stdout.setEncoding('utf8')
      let buffer=''
      child.stdout.on('data',s=>{
        buffer+=s
        if(buffer.includes('\n'))finish(buffer.trim()==='READY')
      })
      child.stdin.write(key,()=>key.fill(0))
      child.stdin.write(info+'\n')
    })
    if(!loaded||!safe()){
      if(!loaded){failed=true;audit('service:fallback',{stage:'preflight'})}
      child.stdin.end('CANCEL\n')
      if(!loaded)child.kill()
      return false
    }
    await new Promise<void>((resolve,reject)=>{
      child.stdin.once('error',reject)
      child.stdin.end('GO\n',resolve)
    })
    child.stdout.destroy()
    child.unref()
    audit('service:handover',{pid:child.pid,auto})
    app.quit()
    return true
  }catch{
    failed=true
    audit('service:fallback',{stage:'launch'})
    return false
  }finally{launching=false}
}

// Reuse the authorised desktopCapturer / WinRT path for a single scheduled
// sample. No web page is loaded and the worker receives only the filtered event.
export async function ocrOnce(dir:string){
  const config=initConfig(dir)
  const allowed=()=>config.wizardDone&&isCategoryAllowed('ocr')&&isCategoryAllowed('appWindow')&&
    !isPaused()&&powerMonitor.getSystemIdleState(300)!=='locked'
  if(!allowed())return
  const chunks:Buffer[]=[]
  let length=0
  for await(const chunk of process.stdin){
    length+=chunk.length
    if(length>65536)return
    chunks.push(chunk)
  }
  if(!existsSync(path.join(dir,'keys','master.key'))||initCrypto(dir).fallback)return
  const request=Buffer.concat(chunks).toString().trim()
  if(!request.startsWith('enc1:'))return
  const {purpose,fg}=JSON.parse(decryptField(request))
  if(purpose!=='scheduled-ocr')return
  if(typeof fg?.title!=='string'||!fg.proc||typeof fg.proc!=='string'||!Number.isFinite(fg.ts)||
      Math.abs(Date.now()-fg.ts)>15000||!allowed())return
  const sensor=new ScreenOcrSensor(e=>{
    if(allowed())process.stdout.write(encryptField(JSON.stringify(e)))
  },()=>fg)
  powerMonitor.once('lock-screen',()=>sensor.stop())
  powerMonitor.once('suspend',()=>sensor.stop())
  await sensor.single()
}
