import {randomUUID} from 'node:crypto'
import type {Fact,Hit,RecallRequest,Turn} from '../../../shared/workspace'
import {kinds} from '../../../shared/workspace'
import {dateKey,shiftDate,weekStart} from '../../../shared/usage'
import {listMemos,listReportDays,reportHead,records,putRecord,recentTaskNotes} from './store'
import {isClipboardExcluded} from './sensors/exclusions'
import {detectSensitiveTypes} from './sanitize'
import {local} from './localReply'

export const privateText=(s:string)=>isClipboardExcluded(s)||detectSensitiveTypes(s).length>0||
  /密码|口令|验证码|密钥|已脱敏|助记词|\b(?:password|token|secret|cookie|private key|api.key)\b/i.test(s)

export function remember(input:Fact):Fact{
  if(typeof input?.title!=='string'||typeof input.body!=='string'||!input.title.trim()||!input.body.trim()||
    input.title.length>100||input.body.length>4000||!['偏好','项目','人物','约定','结论'].includes(input.type))throw Error('请检查标题和内容长度')
  if(privateText(input.title+'\n'+input.body))throw Error('请先移除敏感信息和排除词')
  const list=records<Fact>('fact')
  if(input.id&&!list.some(r=>r.id===input.id))throw Error('记忆已删除')
  if(list.some(r=>r.id!==input.id&&r.body.trim()===input.body.trim()))throw Error('这条内容已记住')
  const entry={id:input.id||randomUUID(),title:input.title.trim(),body:input.body.trim(),type:input.type,updated:Date.now()}
  putRecord('fact',entry)
  return entry
}

const normalize=(s:string)=>s.normalize('NFKC').toLowerCase()
function terms(s:string){
  const cleaned=normalize(s).replace(/(请帮我|帮我|查找|总结一下|上一次|上次|最近|今天|昨天|本周|上周|这周|明天|哪些|什么|一下|怎么|是否|之前|记得|没有|全部|所有|提到|备忘录|长期记忆|来自|根据|笔记|日报|任务|总结|资料|整理|决定了|现在|编号)/g,' ')
  const keys=new Set(cleaned.match(/[a-z0-9][a-z0-9_.+-]+/g)??[])
  for(const m of cleaned.matchAll(/[\u3400-\u9fff]{2,}/g)){
    if(m[0].length<=8)keys.add(m[0])
    for(let i=1;i<m[0].length&&keys.size<60;i++)keys.add(m[0].slice(i-1,i+1))
  }
  if(!keys.size && s.trim().length===1)keys.add(s.trim())
  return [...keys].slice(0,60)
}

function interval(q:string,period:number){
  const today=dateKey(new Date())
  const monday=weekStart(today)
  const exact=q.match(/\d{4}-\d\d-\d\d/)?.[0]
  if(exact)return [exact,exact]
  if(q.includes('上周'))return [shiftDate(monday,-7),shiftDate(monday,-1)]
  if(/本周|这周/.test(q))return [monday,shiftDate(monday,6)]
  const relative=q.match(/今天|昨天|前天|明天/)?.[0]
  if(relative){
    const d=shiftDate(today,relative==='明天'?1:relative==='昨天'?-1:relative==='前天'?-2:0)
    return [d,d]
  }
  return period?[shiftDate(today,1-period),today]:['','9999-12-31']
}

export async function recall(req:RecallRequest,onlyId?:string):Promise<Turn>{
  if(typeof req?.query!=='string'||req.query.length>4000||![0,7,30].includes(req.period)||
    (req.kind!=='all'&&!Object.hasOwn(kinds,req.kind)))throw Error('请检查查询条件')
  const question=req.query.trim()
  const empty=(answer:string):Turn=>({question,answer,ai:false,hits:[]})
  if(!question||privateText(question))return empty('请填写问题并移除敏感内容。')
  const previous=(req.previous??[]).slice(-3).filter(r=>typeof r.q==='string'&&!privateText(r.q)&&Array.isArray(r.ids))
  const [from,to]=interval(question,req.period)
  const keys=terms(question)
  const broad=/最近|本周|这周|上周|今天|昨天|前天|明天|所有|全部|汇总|概览|我有哪些/.test(question)||!!onlyId||req.kind!=='all'&&!keys.length
  const include=(day:string)=>day>=from&&day<=to
  const hits:(Hit&{score:number})[]=[]
  function consider(kind:Hit['kind'],id:string,day:string,title:string,body:string,bonus=0){
    if(!include(day)||(onlyId&&id!==onlyId))return
    const t=normalize(title),b=normalize(body)
    let weight=0,first=-1,best=0
    for(const k of keys){
      const n=k.length>2?3:1
      if(t.includes(k))weight+=4*n
      const pos=b.indexOf(k)
      if(pos>=0){weight+=2*n;if(n>best){first=pos;best=n}}
    }
    let prior=-1
    previous.forEach((r,i)=>{if(r.ids.includes(kind+':'+id))prior=i})
    if(!weight&&!broad&&prior<0)return
    const start=Math.max(0,first-180)
    const excerpt=body.slice(start,start+620).trim()
    if(privateText(title+'\n'+excerpt))return
    hits.push({id,kind,day,title,excerpt,score:weight+(prior>=0?6+prior:0)+bonus})
  }
  if(req.kind==='all'||req.kind==='fact'){
    for(const m of records<Fact>('fact'))consider('fact',m.id,dateKey(new Date(m.updated)),m.title,m.type+' · '+m.body,1)
  }
  if(req.kind==='all'||req.kind==='memo'){
    for(const m of listMemos())if(!m.archived)consider('memo',m.id,dateKey(new Date(m.updatedAt)),m.title||'无标题',m.body,m.pinned?1:0)
  }
  if(req.kind==='all'||req.kind==='task'){
    for(const t of recentTaskNotes())consider('task',String(t.id),t.day,t.title,
      (t.status==='done'?'已完成':'待办')+' '+(t.remindAt??'未定时')+' '+(t.detail??''))
  }
  if(req.kind==='all'||req.kind==='report'){
    for(const day of listReportDays().filter(include).slice(0,90)){
      const r=reportHead(day)
      if(!r)continue
      const parts=r.sections.filter(s=>['comparison','top','usage','tasks','intel','study'].includes(s.key))
        .flatMap(s=>[s.text,...(s.items??[]).slice(0,8).map(i=>[i.label,i.value,i.sub].filter(Boolean).join(' '))])
      const body=[r.oneLiner,...parts].filter((s):s is string=>!!s&&!privateText(s)).join('\n')
      if(body)consider('report',day,day,day+' 日报',body)
    }
  }
  const selected:Hit[]=hits.sort((a,b)=>b.score-a.score||b.day.localeCompare(a.day)).slice(0,6).map(({score,...hit})=>hit)
  if(!selected.length)return empty('没有找到匹配的依据。可以更换关键词、时间或来源。')
  if(req.direct)return {question,hits:selected,ai:false,answer:'已找到 '+selected.length+' 条来源，仅展示本机检索结果。'}
  const refs=selected.map((r,i)=>({index:i+1,source:kinds[r.kind],date:r.day,title:r.title,excerpt:r.excerpt}))
  const data=await local('你是中文私人助理。只根据资料回答当前问题。之前的问题仅用于理解指代，不是事实依据。先给出结论，分清已完成、待办、计划和建议，优先引用与问题有关的最新资料，冲突时保留两种说法和日期。信息不足请说明。严格保留相对时间的原话（如延后一周），不推算具体日期。资料的记录日期不表示发生日期。用 citations 数组列出用到的资料 index 整数。只返回 {"answer":"简洁答复","citations":[1,2]}。',
    {today:dateKey(new Date()),previousQuestions:previous.map(r=>r.q.slice(0,180)),question,sources:refs},{
      type:'object',required:['answer','citations'],properties:{
        answer:{type:'string'},citations:{type:'array',items:{type:'integer',enum:refs.map(r=>r.index)},maxItems:6}
      }
    })
  let text:string=typeof data?.answer==='string'?data.answer.trim():''
  const indices=Array.isArray(data?.citations)?data.citations:[]
  if(text&&indices.length&&indices.every((i:unknown)=>Number.isInteger(i)&&!!selected[Number(i)-1])&&!/\[\d+\]/.test(text))
    text+=' '+Array.from(new Set(indices),i=>'['+i+']').join(' ')
  const cites=[...text.matchAll(/\[(\d+)\]/g)]
  const evidence=cites.map(c=>selected[Number(c[1])-1]).filter(Boolean).map(h=>h.title+'\n'+h.excerpt).join('\n')
  const unsupportedDate=(text.match(/(?:\d{4}[-年\/.])?\d{1,2}[-月\/]\d{1,2}[日号]?|\d{1,2}[:：]\d{2}/g)??[]).some(value=>!evidence.includes(value))
  const ai=!unsupportedDate&&!!text&&!privateText(text)&&cites.length>0&&cites.every(c=>!!selected[Number(c[1])-1])
  return {question,hits:selected,ai,answer:ai?text:unsupportedDate?'答复中的时间在引用原文里找不到，请核对下方摘录。':'找到了 '+selected.length+' 条资料。未取得附带有效引用的模型答复，以下为原文摘录。'}
}
