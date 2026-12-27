import * as fs from 'node:fs'
import * as path from 'node:path'
import {APP_VERSION,type UpdateState,type UpdateAction} from '../../../shared/types'
import {download,lookup,newer,partialSize,validVersion,type Release} from './release'
import {activeSlot,confirmSlot,executable,extract,readJson,writeJson} from './updateFiles'

const interval=12*60*60*1000
const active=['checking','downloading','verifying','extracting','restarting']

export class Updater{
  state:UpdateState={phase:'idle'}
  private controller?:AbortController
  private timer?:NodeJS.Timeout
  private readonly cache:string
  private readonly part:string
  private readonly identity:string
  private ready=false
  private lastAttempt=0
  private stopped=false

  constructor(private root:string,private enabled:()=>boolean,private publish:()=>void,
              private restart:(exe:string)=>void){
    this.cache=path.join(root,'check.json')
    this.part=path.join(root,'download.part')
    this.identity=path.join(root,'download.json')
  }
  private saved(version:string,size:number,digest?:string){
    const id=readJson(this.identity)
    if(id?.version!==version||id?.size!==size||(digest&&digest!==id?.digest))return 0
    try{const n=partialSize(this.part);return n<=size?n:0}catch{return 0}
  }
  redirect(){
    const s=activeSlot(this.root,APP_VERSION)
    return s?executable(this.root,s):null
  }
  start(){
    const c=readJson(this.cache)
    const age=Date.now()-c?.checked
    if(c?.current===APP_VERSION&&Number.isFinite(c.checked)&&age>=0&&age<interval&&validVersion(c.latest)&&
        typeof c.notes==='string'&&Number.isSafeInteger(c.total)){
      this.state={phase:newer(c.latest,APP_VERSION)?'available':'latest',
        latest:c.latest,checked:c.checked,total:c.total,notes:c.notes.slice(0,4000),bytes:this.saved(c.latest,c.total)}
    }
    this.schedule(15000)
  }
  private schedule(ms:number){
    clearTimeout(this.timer)
    this.timer=setTimeout(()=>{
      if(this.stopped)return
      const now=Date.now()
      if(this.enabled()&&now-this.lastAttempt>=interval&&now-(this.state.checked||0)>=interval&&!active.includes(this.state.phase)){
        void this.run(false)
      }
      this.schedule(15*60*1000)
    },ms)
    this.timer.unref()
  }
  stop(){
    this.stopped=true
    clearTimeout(this.timer)
    this.controller?.abort()
  }
  private set(state:UpdateState){this.state=state;this.publish()}
  action(action:UpdateAction){
    if(action==='ready'){
      if(this.ready)return
      this.ready=true
      try{
        if(!confirmSlot(this.root,APP_VERSION,process.execPath)&&fs.existsSync(path.join(this.root,'pending.json'))){
          this.set({phase:'error',error:'上次升级未完成，已保留当前版本。可重新检查更新。'})
          this.lastAttempt=Date.now()
          fs.unlinkSync(path.join(this.root,'pending.json'))
        }
      }catch{this.set({phase:'error',error:'无法记录升级结果，原版本仍可使用。'})}
      return
    }
    if(action==='cancel'){
      if(['checking','downloading'].includes(this.state.phase))this.controller?.abort()
      return
    }
    if(this.stopped||active.includes(this.state.phase))return
    if(action==='check')void this.run(false)
    if(action==='install'&&this.state.phase==='available')void this.run(true)
  }
  private result(r:Release):UpdateState{
    const result:UpdateState={phase:newer(r.version,APP_VERSION)?'available':'latest',
      checked:Date.now(),latest:r.version,total:r.size,notes:r.notes,bytes:this.saved(r.version,r.size,r.digest)}
    try{writeJson(this.cache,{...result,current:APP_VERSION})}catch{/* read-only cache */}
    return result
  }
  private async run(install:boolean){
    const before=this.state
    const controller=this.controller=new AbortController()
    const signal=controller.signal
    this.lastAttempt=Date.now()
    this.set({...before,phase:'checking',error:undefined})
    let stage=''
    let fallback=before
    try{
      // Never install directly from cached metadata. Resolve the official release again.
      const r=await lookup(signal)
      signal.throwIfAborted()
      const next=this.result(r)
      fallback=next
      if(!install||next.phase!=='available'||before.latest!==r.version||before.total!==r.size){this.set(next);return}
      if(process.platform!=='win32'||process.arch!=='x64')throw Error('仅支持 Windows x64。')
      await fs.promises.mkdir(this.root,{recursive:true})
      const space=await fs.promises.statfs(this.root)
      if(space.bavail*space.bsize<r.size-(next.bytes||0)+600*1024*1024)throw Error('磁盘空间不足，请预留至少 1 GB。')
      if(!next.bytes)await fs.promises.rm(this.part,{force:true})
      writeJson(this.identity,{version:r.version,size:r.size,digest:r.digest})
      signal.throwIfAborted()
      this.set({...next,phase:'downloading'})
      await download(r,this.part,signal,bytes=>{
        this.set({...next,phase:bytes===r.size?'verifying':'downloading',bytes})
      })
      signal.throwIfAborted()
      this.set({...next,phase:'extracting',bytes:r.size})
      stage=await fs.promises.mkdtemp(path.join(this.root,'install-'))
      const slot={name:path.basename(stage),version:r.version}
      await fs.promises.rename(this.part,path.join(stage,'download.zip'))
      await extract(this.root,slot,r)
      signal.throwIfAborted()
      writeJson(path.join(this.root,'pending.json'),slot)
      this.set({...next,phase:'restarting'})
      this.restart(executable(this.root,slot))
      stage=''
    }catch(e){
      const bytes=fallback.latest&&fallback.total?this.saved(fallback.latest,fallback.total):0
      if(signal.aborted)this.set({...fallback,bytes})
      else{
        const message=e instanceof Error?e.message:''
        const error=message==='fetch failed'||!/[一-龥]/.test(message)
          ?'更新未完成，请检查 GitHub 连接和磁盘空间后重试。':message
        if(bytes&&fallback.phase==='available')this.set({...fallback,error,bytes})
        else this.set({phase:'error',error,checked:fallback.checked})
      }
    }finally{
      if(stage)await fs.promises.rm(stage,{recursive:true,force:true}).catch(()=>{})
    }
  }
}
