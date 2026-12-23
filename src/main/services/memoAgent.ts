import http from 'node:http'
import {randomBytes,createHash,timingSafeEqual} from 'node:crypto'
import {putRecord,records,removeRecord} from './store'
import {captureState,incoming,scanActivity} from './capture'
import {unsafe} from './memoAI'
import {isClipboardExcluded} from './sensors/exclusions'
import type {WorkspaceCommands} from '../../../shared/workspace'

const host='127.0.0.1'
const port=17864
const endpoint='/v1/memos'
const url='http://'+host+':'+port+endpoint
const digest=(key:string)=>createHash('sha256').update(key).digest()
let auth:Buffer|undefined
let server:http.Server|undefined
let error=''
let requests:number[]=[]
function send(res:http.ServerResponse,code:number,reason:string){
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Connection':'close'})
  res.end(JSON.stringify({ok:code===202,status:reason}))
}
async function receive(req:http.IncomingMessage,res:http.ServerResponse){
  try{
    if(req.headers.host!==host+':'+port||req.headers.origin||req.headers['sec-fetch-site'])return send(res,403,'local_clients_only')
    if(req.method!=='POST'||req.url!==endpoint)return send(res,404,'no_route')
    const start=auth
    const bearer=req.headers.authorization?.match(/^Bearer (tmagent_[A-Za-z0-9_-]{43})$/)
    if(!start||!bearer||!timingSafeEqual(start,digest(bearer[1])))return send(res,401,'unauthorized')
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']??''))return send(res,415,'json_only')
    const now=Date.now()
    requests=requests.filter(t=>now-t<60000)
    if(requests.length>=20)return send(res,429,'slow_down')
    requests.push(now)
    const chunks:Buffer[]=[]
    let total=0
    for await(const chunk of req){
      total+=chunk.length
      if(total>24576)return send(res,413,'too_large')
      chunks.push(chunk)
    }
    let data
    try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{return send(res,400,'invalid_json')}
    if(!data||typeof data.text!=='string'||data.text.length>4000||!data.text.trim()||
      (data.kind!==undefined&&!['task','memo'].includes(data.kind))||
      (data.title!==undefined&&(typeof data.title!=='string'||data.title.length>100))||
      Object.keys(data).some(k=>!['kind','title','text'].includes(k)))return send(res,400,'invalid_fields')
    const text=data.text.trim(),title=(data.title?.trim()||text.split('\n')[0].slice(0,60)).replace(/\s+/g,' ')
    if(auth!==start)return send(res,401,'revoked')
    if(unsafe(text)||unsafe(title)||isClipboardExcluded(text)||isClipboardExcluded(title))return send(res,422,'filtered')
    // 不返回笔记 ID、内容或重复状态。
    await incoming(text,title,data.kind!=='memo','agent',Date.now(),false)
    send(res,202,'accepted')
  }catch{if(!res.headersSent)send(res,500,'unavailable')}
}

export function stopAgent(){
  auth=undefined
  const old=server
  server=undefined
  old?.close()
  old?.closeAllConnections()
}
async function bind(){
  if(server?.listening)return
  const s=http.createServer({requestTimeout:10000,headersTimeout:8000},receive)
  s.maxConnections=8
  server=s
  await new Promise<void>(resolve=>{
    s.on('error',()=>{if(server===s){error='端口不可用，请检查 17864 是否被占用';stopAgent()}resolve()})
    s.listen(port,host,()=>{error='';resolve()})
  })
}
export async function resumeAgent(){
  const entry=records<{id:string;hash:string}>('agent')[0]
  if(entry&&/^[a-f0-9]{64}$/.test(entry.hash)){
    auth=Buffer.from(entry.hash,'hex')
    await bind()
  }
}
export async function manageCapture(op:WorkspaceCommands['capture'][0]):Promise<WorkspaceCommands['capture'][1]>{
  let key:string|undefined
  if(op==='disable'){
    stopAgent();removeRecord('agent','memo-agent');error=''
  }else if(op==='rotate'||op==='enable'){
    if(op==='enable'&&server?.listening)throw Error('接口已开启')
    key='tmagent_'+randomBytes(32).toString('base64url')
    const hash=digest(key)
    await bind()
    if(!server?.listening)key=undefined
    else{
      try{putRecord('agent',{id:'memo-agent',...{hash:hash.toString('hex')}})}
      catch(e){stopAgent();throw e}
      auth=hash;requests=[]
    }
  }else if(op==='scan')await scanActivity()
  return {...captureState(),url,enabled:!!server?.listening&&!!auth,error,key}
}
