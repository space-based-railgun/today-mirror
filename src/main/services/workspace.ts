import {app,dialog,shell,type BrowserWindow} from 'electron'
import {randomUUID} from 'node:crypto'
import {spawn} from 'node:child_process'
import path from 'node:path'
import {mkdir,realpath,stat,writeFile} from 'node:fs/promises'
import {stepNames,type ActionStep,type Routine,type Prepared,type Receipt,type RequestKey,type Fact} from '../../../shared/workspace'
import {dateKey,shiftDate} from '../../../shared/usage'
import {setMemoAlarm,snoozeMemoAlarm,listMemos,listTasks,agendaTasks,records,putRecord,removeRecord} from './store'
import {startMemoModel} from './memoAI'
import {local} from './localReply'
import {remember,recall,privateText} from './memory'
import {manageCapture} from './memoAgent'

const docs=['pdf','docx','xlsx','pptx','txt','md','png','jpg','jpeg','webp']
const choices=new Map<string,{kind:'file'|'folder';file:string}>()
const exportsSet=new Set(['brief','meeting','answer'])
type Stored=Omit<Routine,'steps'>&{steps:(ActionStep&{file?:string})[]}
type Preview=Prepared & {steps:ActionStep[];until:number}
let pending:Preview|undefined
let running=false
const fixed=['notepad','calculator','documents','downloads','desktop']
export async function openFixed(target:unknown){
  if(target==='documents'||target==='downloads'||target==='desktop')return !(await shell.openPath(app.getPath(target)))
  if(target!=='calculator'&&target!=='notepad')return false
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32',target==='calculator'?'calc.exe':'notepad.exe')
  return new Promise<boolean>(resolve=>{
    const child=spawn(exe,[],{stdio:'ignore',detached:true})
    child.once('error',()=>resolve(false))
    child.once('spawn',()=>{child.unref();resolve(true)})
  })
}
function localPath(p:string){
  if(!/^[a-z]:[\\/]/i.test(p)||p.slice(2).includes(':')||/[\r\n\u202e]/.test(p))throw Error('请选择本机磁盘中的文件或文件夹')
}
async function checked(p:string,folder:boolean){
  localPath(p)
  const resolved=await realpath(p)
  localPath(resolved)
  if(path.normalize(p).toLowerCase()!==path.normalize(resolved).toLowerCase())throw Error('请选择原始路径')
  const info=await stat(resolved)
  if(folder?!info.isDirectory():!info.isFile()||!docs.includes(path.extname(resolved).slice(1).toLowerCase()))throw Error('类型或路径无效')
  return resolved
}
function register(kind:'file'|'folder',file:string):ActionStep{
  const known=[...choices].find(([,v])=>v.kind===kind&&v.file===file)
  const ref=known?.[0]??randomUUID()
  choices.set(ref,{kind,file})
  return {kind,ref,label:file}
}
function resolveSteps(steps:ActionStep[]):Stored['steps']{
  if(!Array.isArray(steps)||steps.length<1||steps.length>8)throw Error('每个流程可包含 1 到 8 步')
  const used=new Set<string>()
  return steps.map((s,i)=>{
    if(!s||typeof s.kind!=='string'||!Object.hasOwn(stepNames,s.kind))throw Error('不支持此操作')
    if(s.kind==='output'&&!exportsSet.has(steps[i-1]?.kind))throw Error('请把打开生成文件放在导出步骤之后')
    const chosen=s.kind==='file'||s.kind==='folder'
    const target=chosen&&s.ref?choices.get(s.ref):undefined
    if(chosen&&(!target||s.kind!==target.kind))throw Error('请重新选择文件')
    const key=target?.file??s.kind
    if(used.has(key))throw Error('同一步骤只能添加一次')
    used.add(key)
    return target?{kind:s.kind,file:target.file}:{kind:s.kind}
  })
}
function expose(r:Stored):Routine{
  return {id:r.id,title:r.title,steps:r.steps.map(s=>s.file&&(s.kind==='file'||s.kind==='folder')?register(s.kind,s.file):{kind:s.kind})}
}
function preset(r:Routine){
  if(typeof r?.title!=='string'||!r.title.trim()||r.title.length>40)throw Error('请填写流程名称')
  const all=records<Stored>('routine')
  if(r.id&&!all.some(a=>a.id===r.id))throw Error('找不到原流程')
  if(all.some(a=>a.id!==r.id&&a.title===r.title.trim()))throw Error('名称已存在')
  const entry={id:r.id||randomUUID(),title:r.title.trim(),steps:resolveSteps(r.steps)}
  if(entry.steps.some(s=>s.kind==='answer'))throw Error('单次答复只能临时导出')
  putRecord('routine',entry)
  return expose(entry)
}
function daily(day:string,meeting:boolean){
  const live=agendaTasks()
  const agenda=listTasks(day).filter(t=>t.status==='open').sort((a,b)=>(a.remindAt??'99').localeCompare(b.remindAt??'99'))
  const line=(t:typeof live[number])=>'- '+(t.remindAt??'未定时')+'  '+t.title
  const section=(title:string,rows:string[])=>'\n'+title+'\n'+(rows.join('\n')||'暂无')+'\n'
  if(meeting)return day+'  会议纪要\n\n会议主题：\n参会人：\n'+section('今日议程参考',agenda.filter(t=>/会|评审|讨论|面谈|复盘/.test(t.title)).map(line))+
    '\n讨论要点\n- \n\n已确认的决定\n- \n\n行动项 · 负责人 · 截止时间\n- \n\n待确认的问题\n- \n'
  return day+'  工作简报\n'+section('今日完成',live.filter(t=>t.doneAt&&dateKey(new Date(t.doneAt))===day).map(t=>'- '+t.title))+
    section('今日待办',agenda.map(line))+section('之前未完成',live.filter(t=>t.status==='open'&&t.day<day).map(t=>'- '+t.day+'  '+t.title))+
    section('明日安排',listTasks(shiftDate(day,1)).filter(t=>t.status==='open').map(line))
}
async function prepare(input:{steps:ActionStep[];answer?:string}):Promise<Prepared>{
  pending=undefined
  const steps=resolveSteps(input.steps)
  const entries:Prepared['entries']=[]
  const now=new Date(),day=dateKey(now)
  for(const s of steps){
    const label=stepNames[s.kind]
    if(s.file){
      entries.push({label,path:await checked(s.file,s.kind==='folder')})
    }else if(s.kind==='output'){
      const previous=entries.at(-1)
      if(!previous?.body||!previous.path)throw Error('请把打开生成文件放在导出步骤之后')
      entries.push({label,path:previous.path})
    }else if(exportsSet.has(s.kind)){
      const body=s.kind==='answer'?input.answer:daily(day,s.kind==='meeting')
      if(typeof body!=='string'||!body.trim()||body.length>60000)throw Error('导出内容为空或过长')
      const output=path.join(app.getPath('documents'),'今日镜',label.slice(2)+'-'+day+'-'+randomUUID().slice(0,6)+'.txt')
      localPath(output)
      entries.push({label,path:output,body})
    }else entries.push({label})
  }
  const token=randomUUID()
  pending={token,entries,steps,until:Date.now()+300000}
  return {token,entries}
}
async function execute(token:string){
  if(running||!pending||pending.token!==token||Date.now()>pending.until)throw Error('请重新预览')
  const {entries,steps}=pending
  pending=undefined
  running=true
  const result:Receipt=[]
  try{
    for(const [i,s] of steps.entries()){
      const {label,path:file,body}=entries[i]
      if(result.some(r=>!r.ok)){result.push({ok:false,label,message:'前一步失败，已跳过'});continue}
      try{
        let message='已向系统提交打开请求'
        if(fixed.includes(s.kind)){
          if(!await openFixed(s.kind))throw Error()
        }else if(file&&body){
          const dir=path.dirname(file)
          await mkdir(dir,{recursive:true})
          await checked(dir,true)
          await writeFile(file,'\ufeff'+body.replace(/\r?\n/g,'\r\n'),{encoding:'utf8',flag:'wx'})
          message='已新建 '+file
        }else if(file&&(s.kind==='file'||s.kind==='folder'||s.kind==='output')){
          if(await shell.openPath(await checked(file,s.kind==='folder')))throw Error()
        }else throw Error()
        result.push({label,ok:true,message})
      }catch{result.push({label,ok:false,message:'未能完成，请检查路径、权限和关联应用'})}
    }
    return result
  }finally{running=false}
}

async function digest(body:string){
  if(typeof body!=='string'||!body.trim()||body.length>6000)throw Error('请保留 1 到 6000 字的复盘内容')
  if(privateText(body)||/https?:\/\/|tmagent_/i.test(body))throw Error('请先移除敏感内容和链接')
  const done:string[]=[],open:string[]=[]
  let target:string[]|undefined
  for(const line of body.split(/\r?\n/).map(v=>v.trim())){
    if(line.startsWith('已完成（'))target=done
    else if(line.startsWith('截至现在待跟进（')||line.startsWith('明日安排（'))target=open
    else if(line.startsWith('• ')&&target)target.push(line.slice(2,180))
    else if(line==='')target=undefined
  }
  if(!done.length&&!open.length)throw Error('没有可提炼的事项，请保留复盘中的任务清单')
  if(!await startMemoModel())throw Error('请在设置中启用可用的本机模型')
  const result=await local('你是工作复盘编辑。done 为已完成，挑选至多三项重要成果编号写入 highlights。open 为未完成，从中挑一项最需跟进的编号写入 priority。优先考虑即将冲突的计划、过期事项、重要交付。advice 给这件事写一句具体的行动建议，不复述日期或任务标题，不杜撰人名或进度。每个数组编号从 1 开始，无待办时 priority 返回 0。',{
    done:done.map((text,i)=>({id:i+1,text})),open:open.map((text,i)=>({id:i+1,text}))
  },{
    type:'object',required:['highlights','priority','advice'],properties:{
      highlights:{type:'array',maxItems:3,items:{type:'integer'}},priority:{type:'integer'},advice:{type:'string'}
    }
  })
  if(!Array.isArray(result?.highlights)||!Number.isInteger(result?.priority))throw Error('未取得可靠摘要，原有草稿已保留。')
  const indices=Array.from(new Set<number>(result.highlights)).filter(i=>Number.isInteger(i)&&!!done[i-1]).slice(0,3)
  const highlights=indices.length?indices.map(i=>done[i-1]):done.slice(0,3)
  const progress=highlights.length?'已完成 '+done.length+' 项，重点为'+highlights.map(v=>'「'+v.replace(/^\d\d-\d\d\s+/,'')+'」').join('、'):'暂无完成记录'
  const choice=open[result.priority-1]
  const advice=result.advice
  const tip=choice&&typeof advice==='string'&&advice.length<=100&&!privateText(advice)&&!/\d|https?:\/\/|tmagent_/.test(advice)?'。'+advice.trim():''
  return '进展　'+progress+'\n建议　'+(choice||open[0]||'暂无待跟进事项')+tip
}

export async function workspace(win:BrowserWindow,key:RequestKey,input:any){
  switch(key){
    case 'digest':return digest(input)
    case 'alarm':return setMemoAlarm(input.id,input.reminder)
    case 'later':return snoozeMemoAlarm(input.id,input.minutes)
    case 'pending':return listMemos().filter(m=>!m.archived&&m.capture?.candidate)
    case 'capture':return manageCapture(input)
    case 'facts':return records<Fact>('fact')
    case 'remember':return remember(input)
    case 'forget':return removeRecord('fact',input)
    case 'recall':return recall(input)
    case 'routines':return records<Stored>('routine').map(expose)
    case 'preset':return preset(input)
    case 'remove':return removeRecord('routine',input)
    case 'prepare':return prepare(input)
    case 'execute':return execute(input)
    case 'pick':{
      if(input!=='file'&&input!=='folder')throw Error('类型不支持')
      const folder=input==='folder'
      const r=await dialog.showOpenDialog(win,{title:folder?'选择工作文件夹':'选择要打开的本机文档',properties:[folder?'openDirectory':'openFile'],
        filters:folder?undefined:[{name:'文档和图片',extensions:docs}]})
      if(r.canceled||!r.filePaths.length)return null
      return register(input,await checked(r.filePaths[0],folder))
    }
    default:throw Error('不支持此操作')
  }
}
