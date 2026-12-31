// Win32 目录变更通知。原生服务不可用或缓冲溢出时回到原有监听器。
import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import type { UnifiedEvent } from '../../../../shared/types'
import { sanitizeText, filePathSummary } from '../sanitize'
import { isFolderExcluded } from './exclusions'
import { getConfig } from '../config'

// 默认降噪：应用内部数据库/缓存/临时文件不记录（微信 xwechat_files 的消息库写入曾经刷屏）
import { FILE_NOISE_RE } from '../noise'

const NOISE_RE = FILE_NOISE_RE

export class FileSensor {
  private watcher: FSWatcher | null = null
  private child: ChildProcess | null = null
  private startup?: ReturnType<typeof setTimeout>
  private _running = false

  constructor(private emit: (e: UnifiedEvent) => void) {}

  get running(): boolean {
    return this._running
  }

  start(): void {
    if (this._running) return
    this._running = true
    const home = os.homedir()
    const dirs = ['Desktop', 'Documents', 'Downloads']
      .map((d) => path.join(home, d))
      .filter((d) => fs.existsSync(d))
    if (dirs.length === 0) return

    const handle = (action: 'create' | 'modify') => (p: string) => {
      if (!this._running) return
      if (NOISE_RE.test(p) || isFolderExcluded(p)) return
      let size = 0
      try {
        const st = fs.statSync(p)
        if (st.isDirectory()) return
        size = st.size
      } catch { return }
      const cfg = getConfig()
      const display = filePathSummary(p, home, cfg.fileShowNames)
      const s = sanitizeText(display, 160)
      this.emit({
        ts: Date.now(),
        source: 'file',
        app: '文件系统',
        object: display,
        action,
        summary: `${action === 'create' ? '新建' : '修改'} ${s.text}${size ? `（${Math.max(1, Math.round(size / 1024))} KB）` : ''}`,
        sensitive: false,
        meta: { size }
      })
    }

    const added=handle('create'), modified=handle('modify')
    const fallback=()=>{
      if(!this._running||this.watcher)return
      this.watcher=watch(dirs,{
        ignoreInitial:true,depth:4,followSymlinks:false,
        awaitWriteFinish:{stabilityThreshold:700,pollInterval:120},
        ignored:(p:string)=>NOISE_RE.test(p)
      })
      this.watcher.on('add',added)
      this.watcher.on('change',modified)
    }
    const exe=path.join(app.getAppPath(),'native','bin','files.exe')
    if(process.platform!=='win32'||!fs.existsSync(exe)){fallback();return}
    let child:ChildProcess
    try {
      child=spawn(exe,[String(process.pid),...dirs],{windowsHide:true,stdio:['ignore','pipe','ignore']})
    }catch{fallback();return}
    this.child=child
    const fail=()=>{
      if(this.child!==child)return
      clearTimeout(this.startup)
      this.child=null
      if(child.pid&&child.exitCode===null&&!child.killed)child.kill()
      fallback()
    }
    child.once('error',fail)
    child.once('exit',fail)
    this.startup=setTimeout(fail,6000)
    createInterface({input:child.stdout!}).on('line',line=>{
      if(this.child!==child||!this._running)return
      if(line==='READY'){clearTimeout(this.startup);return}
      const fields=line.split('\t')
      if(fields.length!==3||!/^\d$/.test(fields[0])||!/^([AM])$/.test(fields[1]))return
      const base=dirs[Number(fields[0])]
      const parts=fields[2].split(/[\\/]/)
      if(!base||parts.length>5||parts.some(s=>!s||s==='.'||s==='..'||s.includes(':')))return
      const file=path.join(base,...parts)
      if(NOISE_RE.test(file)||isFolderExcluded(file))return
      try{
        const real=fs.realpathSync.native(file)
        if(path.relative(base,real).toLowerCase()!==parts.join(path.sep).toLowerCase())return
      }catch{return}
      if(fields[1]==='A')added(file)
      else modified(file)
    })
  }

  stop(): void {
    this._running = false
    clearTimeout(this.startup)
    const child=this.child
    this.child=null
    if(child&&!child.killed)child.kill()
    if (this.watcher) {
      this.watcher.close().catch(() => { /* 忽略 */ })
      this.watcher = null
    }
  }
}
