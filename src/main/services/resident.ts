import {app,screen} from 'electron'
import {spawn,type ChildProcessWithoutNullStreams} from 'node:child_process'
import {createInterface} from 'node:readline'
import {existsSync} from 'node:fs'
import path from 'node:path'
import {orbSize,type Point} from '../../../shared/mini'

type Hooks={
  move:(p:Point)=>void
  action:(toggle:boolean)=>void
  changed:()=>void
}

// Only physical screen coordinates, visibility and shortcut state cross these pipes.
export class Resident {
  private child?:ChildProcessWithoutNullStreams
  private failed=false
  private closing=false
  private ready=false
  private position=''
  private wantedKey?:boolean
  private key=false
  constructor(private hooks:Hooks){}
  get running(){return !!this.child&&!this.closing}
  get shortcut(){return this.running&&this.key}

  enable(on:boolean){
    if(!on){this.stop();return}
    if(this.child||this.failed||process.platform!=='win32')return
    const file=path.join(app.getAppPath(),'native','bin','resident.exe')
    if(!existsSync(file))return
    let proc:ChildProcessWithoutNullStreams
    try{proc=spawn(file,[String(process.pid)],{stdio:'pipe',windowsHide:true})}
    catch{this.failed=true;return}
    this.child=proc
    const watchdog=setTimeout(()=>{if(!this.ready&&proc===this.child)proc.kill()},5000)
    const exited=()=>{
      if(proc!==this.child)return
      clearTimeout(watchdog)
      this.failed=!this.closing
      this.child=undefined
      this.closing=this.ready=this.key=false
      this.position=''
      this.wantedKey=undefined
      this.hooks.changed()
    }
    proc.once('error',exited)
    proc.once('exit',exited)
    proc.stdin.on('error',()=>{if(proc===this.child&&!this.closing)proc.kill()})
    proc.stderr.resume()
    createInterface({input:proc.stdout}).on('line',line=>{
      if(proc!==this.child||this.closing)return
      if(line==='READY'){
        this.ready=true
        clearTimeout(watchdog)
      }else if(line==='KEY 1'||line==='KEY 0'){
        this.key=line==='KEY 1'
        this.hooks.changed()
      }else if(line==='OPEN'||line==='TOGGLE'){
        this.hooks.action(line==='TOGGLE')
      }else if(/^MOVE -?\d{1,6} -?\d{1,6}$/.test(line)){
        const [,x,y]=line.split(' ').map(Number)
        this.position=''
        this.hooks.move(screen.screenToDipPoint({x,y}))
      }
    })
  }
  sync(p:Point|null,enabled:boolean){
    if(!this.running)return
    if(enabled!==this.wantedKey){
      this.wantedKey=enabled
      this.child!.stdin.write(enabled?'KEY 1\n':'KEY 0\n')
    }
    let next='HIDE'
    if(p){
      const {x,y}=screen.dipToScreenPoint(p)
      const scale=screen.getDisplayNearestPoint(p).scaleFactor
      next='SHOW '+x+' '+y+' '+Math.round(orbSize*scale)
    }
    if(this.position!==next){
      this.position=next
      this.child!.stdin.write(next+'\n')
    }
  }
  stop(){
    if(!this.running)return
    this.closing=true
    this.child!.stdin.end('QUIT\n')
  }
}
