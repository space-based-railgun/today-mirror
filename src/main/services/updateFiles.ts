import * as fs from 'node:fs'
import * as path from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {folder,newer,validVersion,type Release} from './release'

// Use the Windows ZIP reader on an exclusive, verified stream. Never interpolate paths in the script.
const unzip=String.raw`
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression
$stream=[IO.File]::OpenRead($env:TM_ZIP)
try {
  $sha=[Security.Cryptography.SHA256]::Create()
  $digest=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')
  if($digest -ne $env:TM_SHA){ throw 'checksum' }
  $stream.Position=0
  $zip=[IO.Compression.ZipArchive]::new($stream,[IO.Compression.ZipArchiveMode]::Read)
  $prefix=$env:TM_FOLDER+'/'
  $base=[IO.Path]::GetFullPath($env:TM_STAGE)+'\'
  $total=0L
  if($zip.Entries.Count -gt 1500){ throw 'count' }
  foreach($entry in $zip.Entries){
    $n=$entry.FullName.Replace('\','/')
    $total+=$entry.Length
    if($total -gt 1073741824 -or !$n.StartsWith($prefix,[StringComparison]::Ordinal) -or
       $n -match '[\\:<>"|?*\x00-\x1f]|(^|/)\.{1,2}(/|$)|[ .](/|$)|//|(^|/)(con|prn|aux|nul|com\d|lpt\d)([./]|$)'){ throw 'invalid archive' }
    $file=[IO.Path]::GetFullPath([IO.Path]::Combine($base,$n))
    if(!$file.StartsWith($base,[StringComparison]::OrdinalIgnoreCase)){ throw 'path' }
    if($n.EndsWith('/')){continue}
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file))
    $inputFile=$entry.Open()
    $output=[IO.File]::Open($file,[IO.FileMode]::CreateNew)
    try {
      $buf=New-Object byte[] 131072
      while(($len=$inputFile.Read($buf,0,$buf.Length)) -gt 0){
        if($output.Position+$len -gt $entry.Length){ throw 'size' }
        $output.Write($buf,0,$len)
      }
      if($output.Position -ne $entry.Length){ throw 'truncated' }
    } finally { $output.Dispose(); $inputFile.Dispose() }
  }
  $zip.Dispose()
} finally { $stream.Dispose() }
`

export interface Slot { version:string; name:string }
export function readJson(file:string){
  try{return JSON.parse(fs.readFileSync(file,'utf8'))}catch{return null}
}
export function writeJson(file:string,value:unknown){
  fs.mkdirSync(path.dirname(file),{recursive:true})
  const tmp=file+'.'+randomUUID()+'.tmp'
  fs.writeFileSync(tmp,JSON.stringify(value),{flag:'wx'})
  fs.renameSync(tmp,file)
}
const validSlot=(s:Slot)=>validVersion(s?.version)&&typeof s?.name==='string'&&/^install-[a-zA-Z0-9]{6}$/.test(s.name)
export function executable(root:string,s:Slot){
  if(!validSlot(s))throw Error('无效的本机版本目录。')
  return path.join(root,s.name,folder(s.version),'今日镜.exe')
}
export function checkSlot(root:string,s:Slot){
  try{
    const dir=path.dirname(executable(root,s))
    const app=path.join(dir,'resources','app')
    const meta=readJson(path.join(app,'package.json'))
    return meta?.name==='today-mirror'&&meta.version===s.version&&meta.main==='out/main/index.js'&&
      [path.join(root,s.name),dir,app].every(p=>!fs.lstatSync(p).isSymbolicLink())&&
      ['今日镜.exe','resources/app/out/main/index.js','resources/app/out/preload/index.js',
        'resources/app/out/renderer/index.html','resources/app/native/bin/foreground.exe',
        'resources/app/native/bin/energy.exe'].every(p=>fs.lstatSync(path.join(dir,p)).isFile())
  }catch{return false}
}
export async function extract(root:string,s:Slot,release:Release){
  const stage=path.dirname(path.dirname(executable(root,s)))
  const zip=path.join(stage,'download.zip')
  const ps=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  try{
    await promisify(execFile)(ps,['-NoProfile','-NonInteractive','-Command',unzip],{
      windowsHide:true,timeout:180000,
      env:{...process.env,TM_ZIP:zip,TM_SHA:release.digest,TM_FOLDER:folder(s.version),TM_STAGE:stage}
    })
  }catch{throw Error('无法安全解压安装包。请检查可用空间或重新下载。')}
  if(!checkSlot(root,s))throw Error('安装包缺少必要文件或版本不匹配。')
  await fs.promises.unlink(zip)
  writeJson(path.join(stage,'installed.json'),s)
}

export function activeSlot(root:string,current:string){
  const record=readJson(path.join(root,'active.json'))
  for(const s of [record?.active,record?.previous]){
    if(!validSlot(s)||!checkSlot(root,s))continue
    return newer(s.version,current)?s:null
  }
  return null
}

// Only the verified new program can confirm its own path after React mounts.
export function confirmSlot(root:string,version:string,exe:string){
  const s:Slot=readJson(path.join(root,'pending.json'))
  if(!validSlot(s)||s.version!==version||executable(root,s)!==exe||!checkSlot(root,s))return false
  const active=path.join(root,'active.json')
  const old=readJson(active)
  const previous=[old?.active,old?.previous].find(p=>validSlot(p)&&p.name!==s.name&&checkSlot(root,p))
  if(previous&&newer(previous.version,version))return false
  writeJson(active,{active:s,previous})
  fs.unlinkSync(path.join(root,'pending.json'))
  const stale=old?.previous
  if(validSlot(stale)&&stale.name!==s.name&&stale.name!==previous?.name&&checkSlot(root,stale)){
    const dir=path.join(root,stale.name)
    const own=readJson(path.join(dir,'installed.json'))
    if(own?.name===stale.name&&own?.version===stale.version)
      void fs.promises.rm(dir,{recursive:true,force:true}).catch(()=>{})
  }
  return true
}
