import {app,shell} from 'electron'
import {randomUUID} from 'node:crypto'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import path from 'node:path'
import {readdir,realpath,stat} from 'node:fs/promises'
import {setImmediate as yieldTurn} from 'node:timers/promises'
import type {DesktopEntry,DesktopList,DesktopRequest} from '../../../shared/desktop'
import {dateKey,shiftDate,usageAppName} from '../../../shared/usage'
import {getConfig,isCategoryAllowed} from './config'
import {getUsageSamples} from './store'
import {inactive} from './activity'
import {isAppExcluded,isFolderExcluded,isTitleExcluded} from './sensors/exclusions'

type Entry=DesktopEntry & {target:string;packaged:boolean}
type Group='files'|'apps'
const catalogs:Record<Group,Map<string,Entry>>={files:new Map(),apps:new Map()}
const pending:Partial<Record<Group,Promise<DesktopList>>>={}
const recentOpens=new Map<string,number>()
const docs=/\.(pdf|docx|xlsx|pptx|doc|xls|ppt|txt|md|csv|rtf|odt|ods|odp|png|jpe?g|webp|bmp|gif|heic|mp3|wav|flac|m4a|mp4|mkv|avi|mov|webm)$/i
const skip=/\.(lnk|url|scf|website|exe|msi|dll|com|bat|cmd|scr|ps1|vbs|hta|reg|pif|tmp|part|crdownload|download|sys|ini|dat)$/i
const packageId=/^[a-z\d.-]+_[a-z\d]{13}![a-z\d.-]+$/i
const knownNames=new Map([
  ['weixin','微信 wechat wx'],['wechat','微信 weixin wx'],['chrome','谷歌浏览器 谷歌'],
  ['msedge','微软浏览器 Edge'],['code','VS Code vscode'],['notepad','记事本 jsb'],
  ['windowsnotepad','记事本 jsb notepad'],['windowscalculator','计算器 jsq calc'],
  ['winword','Word 文档'],['powerpnt','PowerPoint ppt'],['excel','表格 xls']
])
const bad=/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/
const key=(p:string)=>path.normalize(p).toLowerCase()
function local(p:string){
  return /^[a-z]:\\/i.test(p)&&!p.slice(2).includes(':')&&!bad.test(p)&&!isFolderExcluded(p)&&!isTitleExcluded(p)
}
async function valid(p:string){
  try{return local(p)&&key(await realpath(p))===key(p)&&(await stat(p)).isFile()}catch{return false}
}
function permitted(e:Entry){
  if(e.kind==='file')return getConfig().fileShowNames&&local(e.target)
  return !isAppExcluded(e.name)&&!isAppExcluded(e.target.split(/[\\/]/).pop()!)&&!isTitleExcluded(e.name)&&
    (e.packaged?packageId.test(e.target):local(e.target)&&/\.exe$/i.test(e.target))
}
function publish(group:Group,rows:Entry[],notice?:string):DesktopList{
  const items:DesktopEntry[]=[]
  const refs=catalogs[group]
  refs.clear()
  for(const row of rows){
    if(!permitted(row))continue
    row.used=Math.max(recentOpens.get(key(row.target))||0,row.used)
    refs.set(row.id,row)
    const {target,packaged,...item}=row
    items.push(item)
  }
  return {items,notice}
}

async function files(){
  if(!getConfig().fileShowNames)return publish('files',[],'文件名已隐藏，可在设置中开启显示。')
  const found=new Map<string,Entry>()
  function add(p:string,used=0){
    const name=path.basename(p)
    if(!local(p)||!name||/^(~\$|\.)/.test(name)||skip.test(name))return
    const k=key(p)
    if(found.has(k)&&found.get(k)!.used>=used)return
    found.set(k,{id:randomUUID(),kind:'file',name,target:p,location:path.dirname(p),used,
      aliases:'',open:docs.test(name),reveal:true,packaged:false})
  }
  const recent=path.join(app.getPath('appData'),'Microsoft','Windows','Recent')
  let notice=''
  // Only resolve the target of a local Windows Recent link. Never launch the link or use its arguments.
  if(local(recent))try{
    const links=(await readdir(recent,{withFileTypes:true})).filter(x=>x.isFile()&&/\.lnk$/i.test(x.name))
    const times:{p:string;used:number}[]=[]
    for(let i=0;i<links.length;i+=40){
      await Promise.all(links.slice(i,i+40).map(async link=>{
        const p=path.join(recent,link.name)
        try{times.push({p,used:(await stat(p)).mtimeMs})}catch{}
      }))
    }
    const last=times.sort((a,b)=>b.used-a.used).slice(0,300)
    for(let i=0;i<last.length;i+=8){
      await yieldTurn()
      await Promise.all(last.slice(i,i+8).map(async ({p,used})=>{
        try{
          const {target}=shell.readShortcutLink(p)
          if(target&&!skip.test(target)&&await valid(target))add(target,used)
        }catch{}
      }))
    }
  }catch{notice='未能读取 Windows 最近记录，可按文件名查找。'}
  // Direct children only. A file merely present here must never be labelled as recently used.
  await Promise.all((['documents','downloads','desktop'] as const).map(async dir=>{
    try{
      const root=app.getPath(dir)
      if(!local(root))return
      for(const x of (await readdir(root,{withFileTypes:true})).slice(0,2000)){
        if(x.isFile())add(path.join(root,x.name))
      }
    }catch{}
  }))
  return publish('files',Array.from(found.values()),notice)
}

let menu:{until:number;data:string} | undefined
async function apps(){
  if(!menu||menu.until<Date.now()){
    const exe=path.join(app.getAppPath(),'native','bin','applications.exe')
    const {stdout}=await promisify(execFile)(exe,[],{encoding:'utf8',windowsHide:true,timeout:8000,maxBuffer:2097152})
    menu={until:Date.now()+120000,data:stdout}
  }
  const used=new Map<string,number>()
  const now=Date.now(),today=dateKey(new Date(now))
  if(isCategoryAllowed('appWindow')){
    for(const day of [shiftDate(today,-1),today]){
      for(const row of getUsageSamples(day,now)){
        if(!inactive(row)&&!isAppExcluded(row.app))used.set(row.app.replace(/\.exe$/i,'').toLowerCase(),row.ts)
      }
    }
  }
  const found=new Map<string,Entry>()
  for(const line of menu.data.split(/\r?\n/)){
    const [name,id,file]=line.split('\t')
    if(!name||!id||bad.test(name)||/卸载|uninstall|remove software|^今日镜$/i.test(name))continue
    const packaged=packageId.test(id)
    const target=packaged?id:file
    if(!target||!packaged&&(!local(target)||!/.+\.exe$/i.test(target)))continue
    const stem=packaged?id.split('_')[0].split('.').pop()!:path.parse(target).name
    if(/^(?:unins\d*|uninstall.*|update|electron|rundll32|msiexec|wscript|cscript|mshta|regsvr32|setup)$/i.test(stem))continue
    const k=key(target)
    const aliases=[stem,usageAppName(stem),knownNames.get(stem.toLowerCase())].join(' ')
    const appKey=stem.toLowerCase().replace(/^windows(notepad|calculator)$/,'$1')
    const entry:Entry={id:randomUUID(),kind:'app',name,target,packaged,open:true,reveal:!packaged,
      aliases,location:packaged?'Windows 应用':path.dirname(target),
      used:Math.max(used.get(stem.toLowerCase())||0,used.get(appKey)||0,used.get(name.toLowerCase())||0)}
    if(permitted(entry)&&(!found.has(k)||name.length<found.get(k)!.name.length))found.set(k,entry)
  }
  return publish('apps',Array.from(found.values()))
}
async function activatePackage(id:string){
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','explorer.exe')
  await new Promise<void>((resolve,reject)=>{
    const child=spawn(exe,['shell:AppsFolder\\'+id],{windowsHide:true,stdio:'ignore',detached:true})
    child.once('error',reject)
    child.once('spawn',()=>{child.unref();resolve()})
  })
}
export async function desktopFind(command:DesktopRequest,id:unknown,active:()=>boolean){
  if(command==='apps'||command==='files'){
    if(!pending[command])pending[command]=(command==='apps'?apps():files()).finally(()=>{delete pending[command]})
    return pending[command]
  }
  const e=typeof id==='string'&&(catalogs.files.get(id)||catalogs.apps.get(id))
  if(!e||!permitted(e)||(!e.packaged&&!await valid(e.target)))return false
  if(command==='icon'&&e.kind==='app'&&!e.packaged)return (await app.getFileIcon(e.target,{size:'normal'})).toDataURL()
  if(!active())return false
  if(command==='reveal'&&e.reveal){shell.showItemInFolder(e.target);return true}
  if(command!=='open'||!e.open)return false
  if(e.packaged)await activatePackage(e.target)
  else if(await shell.openPath(e.target))return false
  if(recentOpens.size>=80)recentOpens.delete(recentOpens.keys().next().value!)
  recentOpens.set(key(e.target),Date.now())
  return true
}
