import {createHash} from 'node:crypto'
import {createReadStream,createWriteStream,lstatSync,promises as fs} from 'node:fs'
import {pipeline} from 'node:stream/promises'
import {Transform} from 'node:stream'

const repo='space-based-railgun/today-mirror'
const endpoint='https://api.github.com/repos/'+repo+'/releases/latest'
const downloads='https://github.com/'+repo+'/releases/download/'
const cdns=new Set(['release-assets.githubusercontent.com','objects.githubusercontent.com','github.com'])
const maxSize=512*1024*1024
export const validVersion=(s:unknown):s is string=>typeof s==='string'&&/^(?:0|[1-9]\d{0,6})(?:\.(?:0|[1-9]\d{0,6})){2}$/.test(s)
export function newer(a:string,b:string){
  if(!validVersion(a)||!validVersion(b))return false
  const x=a.split('.').map(Number), y=b.split('.').map(Number)
  return (x[0]-y[0]||x[1]-y[1]||x[2]-y[2])>0
}
export const folder=(version:string)=>'TodayMirror-'+version+'-win-x64'
export interface Release { version:string; notes:string; size:number; digest:string }
function downloadUrl(version:string){return downloads+'v'+version+'/'+folder(version)+'.zip'}

export function parseRelease(data:unknown):Release{
  const r=data as {tag_name?:string;draft?:boolean;prerelease?:boolean;body?:string;assets?:Array<{
    name:string;browser_download_url:string;size:number;digest:string;state:string
  }>}
  const v=typeof r?.tag_name==='string'&&r.tag_name.startsWith('v')?r.tag_name.slice(1):''
  if(!validVersion(v)||r.draft!==false||r.prerelease!==false)throw Error('未找到有效的正式版。')
  const matches=Array.isArray(r.assets)?r.assets.filter(a=>a?.name===folder(v)+'.zip'):[]
  const a=matches[0]
  if(matches.length!==1||a.state!=='uploaded'||a.browser_download_url!==downloadUrl(v))
    throw Error('该版本的 Windows x64 安装包尚未就绪。')
  if(!Number.isSafeInteger(a.size)||a.size<=0||a.size>maxSize||!/^sha256:[0-9a-f]{64}$/.test(a.digest))
    throw Error('GitHub 未提供有效的大小或 SHA-256 校验值。')
  const notes=typeof r.body==='string'?r.body.slice(0,4000):''
  return {version:v,notes,size:a.size,digest:a.digest.slice(7)}
}

async function request(url:string,signal:AbortSignal,asset=false,offset=0):Promise<Response>{
  for(let i=0;i<5;i++){
    const res=await fetch(url,{signal,redirect:'manual',credentials:'omit',headers:{
      ...(offset?{Range:'bytes='+offset+'-'}:{}),'User-Agent':'TodayMirror-Updater','Accept':asset?'application/octet-stream':'application/vnd.github+json'
    }})
    if(res.status===200||(offset>0&&res.status===206))return res
    await res.body?.cancel()
    if(asset&&[301,302,303,307,308].includes(res.status)&&res.headers.get('location')){
      const next=new URL(res.headers.get('location')!,url)
      if(next.protocol!=='https:'||next.username||next.password||next.port||!cdns.has(next.hostname))
        throw Error('下载地址不属于 GitHub，已停止更新。')
      url=next.href
      continue
    }
    if(res.status===403||res.status===429)throw Error('GitHub 暂时限制访问，请稍后重试。')
    throw Error('GitHub 暂时不可用（HTTP '+res.status+'）。')
  }
  throw Error('GitHub 下载跳转过多。')
}

export async function lookup(signal:AbortSignal){
  const res=await request(endpoint,AbortSignal.any([signal,AbortSignal.timeout(20000)]))
  const reader=res.body?.getReader()
  if(!reader)throw Error('未收到版本信息。')
  const chunks:Uint8Array[]=[]
  let count=0
  for(;;){
    const {done,value}=await reader.read()
    if(done)break
    count+=value.length
    if(count>1024*1024){await reader.cancel();throw Error('版本信息过大。')}
    chunks.push(value)
  }
  return parseRelease(JSON.parse(Buffer.concat(chunks).toString('utf8')))
}

// Count only regular files with one link in the updater's private download directory.
export function partialSize(file:string){
  try{
    const stat=lstatSync(file)
    if(!stat.isFile()||stat.nlink!==1)throw Error('下载缓存不可用。')
    return stat.size
  }catch(e){
    if((e as NodeJS.ErrnoException).code==='ENOENT')return 0
    throw e
  }
}
export async function download(release:Release,file:string,signal:AbortSignal,progress:(bytes:number)=>void){
  if(!validVersion(release.version)||release.size>maxSize)throw Error('版本或文件大小无效。')
  const abort=AbortSignal.any([signal,AbortSignal.timeout(20*60*1000)])
  let bytes=partialSize(file),last=0
  if(bytes>release.size){await fs.unlink(file);bytes=0}
  if(bytes<release.size){
    const res=await request(downloadUrl(release.version),abort,true,bytes)
    if(!res.body)throw Error('未收到下载内容。')
    if(res.status===206){
      const expected='bytes '+bytes+'-'+(release.size-1)+'/'+release.size
      if(res.headers.get('content-range')!==expected){
        await res.body.cancel()
        await fs.unlink(file)
        throw Error('服务器返回的下载区间不匹配，已清除缓存，请重试。')
      }
    }else{
      // A server may ignore Range and send a complete response.
      await fs.unlink(file).catch(e=>{if(e.code!=='ENOENT')throw e})
      bytes=0
    }
    const meter=new Transform({transform(chunk,_encoding,done){
      bytes+=chunk.length
      if(bytes>release.size)return done(Error('安装包大小超出预期。'))
      if(Date.now()-last>=300&&bytes<release.size){last=Date.now();progress(bytes)}
      done(null,chunk)
    }})
    const out=createWriteStream(file,{flags:bytes?'r+':'wx',start:bytes})
    await pipeline(res.body,meter,out,{signal:abort})
  }
  if(bytes!==release.size)throw Error('连接中断，已保留进度。')
  progress(bytes)
  // The digest always covers the entire file, including any resumed prefix.
  const hash=createHash('sha256')
  for await(const chunk of createReadStream(file,{signal:abort}))hash.update(chunk)
  if(hash.digest('hex')!==release.digest){
    await fs.unlink(file)
    throw Error('安装包 SHA-256 不匹配，已清除缓存，请重新下载。')
  }
}
