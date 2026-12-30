import type {BrowserWindow} from 'electron'
import {IPC} from '../../../shared/types'

// Only discard a hidden, idle page after the renderer explicitly confirms it.
// A stale reply must not close a window that was reopened and hidden again.
export function idleWindow(window:BrowserWindow, eligible:()=>boolean, release:()=>void) {
  let generation=0
  let timer:ReturnType<typeof setTimeout>|undefined
  let pending:number|undefined
  function cancel(){
    generation++
    pending=undefined
    clearTimeout(timer)
  }
  const hidden=()=>!window.isDestroyed()&&!window.webContents.isDestroyed()&&!window.isVisible()&&eligible()
  window.on('hide',()=>{
    cancel()
    timer=setTimeout(()=>{
      if(!hidden())return
      pending=generation
      window.webContents.send(IPC.idleWindow,generation)
    },15000)
  })
  window.on('show',cancel)
  window.on('closed',cancel)
  window.webContents.on('ipc-message',(event,channel,token)=>{
    if(channel!==IPC.idleWindow||pending===undefined||token!==pending||!hidden()||
      event.senderFrame!==window.webContents.mainFrame)return
    cancel()
    release()
  })
}
