import {dialog,type BrowserWindow} from 'electron'
import {createHash} from 'node:crypto'
import {getLinkedStudy,getTaskById,markTaskEvidence} from './store'
import type {StudyLink} from '../../../shared/pilot'

type PlanDay={day:number;title:string;minutes:number;status?:string}
const syncing=new Set<number>()
export async function studyLink(win:BrowserWindow,port:number,sid='',send?:number):Promise<StudyLink>{
  if(!Number.isInteger(port)||port<8765||port>8794||typeof sid!=='string'||sid.length>128)throw Error('请确认学伴端口')
  async function request(path:string,body?:object){
    const url='http://127.0.0.1:'+port+'/api/'+path+(sid&&!body?'?sid='+encodeURIComponent(sid):'')
    const res=await fetch(url,{signal:AbortSignal.timeout(7000),redirect:'error',credentials:'omit',
      method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,headers:{'Content-Type':'application/json'}})
    if(!res.ok||!res.headers.get('content-type')?.includes('application/json'))throw Error('请确认本机学伴已启动并使用本地模式')
    return res.json()
  }
  const profiles=(await request('students')).students as {id:string;name:string}[]
  const result:StudyLink={profiles:profiles.filter(p=>typeof p.id==='string'&&typeof p.name==='string').map(p=>({id:p.id,name:p.name.slice(0,60)})),weak:[]}
  if(!sid)return result
  const profile=result.profiles.find(p=>p.id===sid)
  if(!profile)throw Error('学习档案已变化')
  async function getPlan(){
    const data=await request('plan')
    const plan=data.plan as {created:number;days:PlanDay[];subject:string}|null
    if(!plan||!Number.isFinite(plan.created)||!Array.isArray(plan.days))return
    const key=(day:PlanDay)=>'v2:'+createHash('sha256').update(JSON.stringify([sid,plan!.created,day.day,day.title])).digest('hex')
    if(send!==undefined){
      const t=getTaskById(send)
      const row=plan.days.find(d=>key(d)===t?.externalId)
      if(!t||t.source!=='zhiyuan'||t.status!=='done'||!row||t.evidenceSentAt)throw Error('任务或学伴计划发生变化，请重新读取')
      return {plan,row,key}
    }
    const row=plan.days.find(d=>!d.status)
    if(row)return {plan,row,key}
  }
  if(send!==undefined){
    if(!Number.isSafeInteger(send)||syncing.has(send))throw Error('正在确认')
    syncing.add(send)
    try{
      const old=await getPlan()
      if(!old)throw Error('学习计划已变更')
      const {row}=old
      if(row.status!=='done'){
        const answer=await dialog.showMessageBox(win,{type:'question',buttons:['取消','确认同步'],cancelId:0,defaultId:0,
          message:'同步到「'+profile.name+'」的第 '+row.day+' 天？',
          detail:row.title+'\n学伴会把该天标记为完成，并可能发放积分。仅发送档案编号和计划天数。同步后今日镜无法撤回。'})
        if(!answer.response)return {...result,message:'已取消，学伴没有变化。'}
        const fresh=await getPlan()
        if(!fresh||fresh.key(fresh.row)!==old.key(row))throw Error('学习计划已变化')
        if(fresh.row.status!=='done'){
          const saved=await request('plan/done',{sid,day:row.day})
          if(!saved.plan?.days?.some((d:PlanDay)=>d.day===row.day&&d.status==='done'))throw Error('请在学伴核对进度')
        }
      }
      markTaskEvidence(send,0)
      return {...result,message:'学伴已确认第 '+row.day+' 天完成。'}
    }finally{syncing.delete(send)}
  }
  const current=await getPlan()
  if(current){
    const {plan,row,key}=current
    const id=key(row)
    const linked=getLinkedStudy(id)
    result.next={key:id,title:String(row.title).slice(0,88),day:row.day,minutes:Math.min(180,Math.max(5,Math.round(Number(row.minutes)||25))),
      subject:String(plan.subject||'学习').slice(0,40),linked:linked?.id,done:linked?.status==='done'}
  }
  const dashboard=await request('dashboard')
  result.weak=(Array.isArray(dashboard.weak)?dashboard.weak:[]).filter((v:{name:string;score:number})=>
    typeof v.name==='string'&&Number.isFinite(v.score)&&v.score<70).slice(0,3).map((v:{name:string;score:number})=>({name:v.name.slice(0,80),score:Math.round(v.score)}))
  return result
}
