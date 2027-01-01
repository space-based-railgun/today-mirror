// Vite resolves 'electron' to this module only in the Node-only worker.
import path from 'node:path'
import {EventEmitter} from 'node:events'

export const send=(s:string)=>process.stdout.write(s+'\n')
export const app={getAppPath:()=>path.resolve(__dirname,'../..')}
export class Notification extends EventEmitter {
  static isSupported(){return true}
  constructor(private info:{title:string;body:string;silent?:boolean}){super()}
  show(){
    const clean=(s:string)=>s.replace(/[\0\r\n\t]/g,' ').slice(0,255)
    send('NOTICE '+(this.info.silent?'0':'1')+'\t'+clean(this.info.title)+'\t'+clean(this.info.body))
  }
}

let read:((s:string)=>void)|undefined
export const clipboard={
  readText:()=>new Promise<string>(resolve=>{
    if(read)return resolve('')
    read=resolve
    send('CLIP')
    setTimeout(()=>{if(read===resolve){read=undefined;resolve('')}},1800).unref()
  })
}
export function clipResult(s:string){
  const resolve=read
  read=undefined
  if(resolve)resolve(JSON.parse(s))
}
export const powerMonitor={isOnBatteryPower:()=>{throw Error('未接入电源采样器')}}
// Unreachable in worker mode. Desktop functions must be delegated explicitly.
export const safeStorage={}, screen={}, desktopCapturer={},BrowserWindow=class{
  constructor(){throw Error('需要今日镜主窗口')}
}
