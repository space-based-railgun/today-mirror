import type { AssistantReply } from '../../../shared/types'
import { local } from './localReply'
import { privateText, recall } from './memory'
import { parseWhen } from '../../../shared/agenda'
import { dateKey } from '../../../shared/usage'
import { listMemos } from './store'

export async function consult(mode:'plan'|'recall',query:string,memoId?:string):Promise<AssistantReply>{
  const empty=(text:string):AssistantReply=>({text,ai:false,drafts:[],sources:[]})
  if(typeof query!=='string'||query.length>4000||!['plan','recall'].includes(mode))throw Error('请求无效')
  const memo=memoId?listMemos().find(m=>m.id===memoId):null
  if(memoId&&!memo)return empty('原备忘录不存在。')
  if(privateText(query))return empty('检测到敏感内容，请先移除再试。')
  if(mode==='recall'){
    const result=await recall({query,kind:'memo',period:0},memoId)
    return {sources:result.hits,drafts:[],ai:result.ai,text:result.answer}
  }
  const raw=memo?(memo.body.trim()||memo.title):query
  if(raw.length>10000)return empty('这条笔记较长，请选取要安排的段落。')
  const rows=raw.split(/[\n。；;]+|[，,](?=(?:然后|再|今天|明天|后天|下周|周[一二三四五六日]|上午|下午|晚上|\d{1,2}[:点]))/)
    .map(s=>s.trim().replace(/^[·•\-*]\s*/,'' )).filter(s=>s.length>=2&&!privateText(s)).slice(0,32)
  if(!rows.length)return empty('没有可以安全整理的内容。')
  const base=memo?new Date(memo.capture?.ts??memo.updatedAt):new Date()
  const date=dateKey(base)
  const source=memo?[{id:memo.id,title:memo.title||'原笔记',excerpt:rows.slice(0,3).join('\n')}]:[]
  const input=rows.map((text,i)=>({id:i+1,text}))
  const data=rows.length>1||memo?await local(
    '从输入句子中选出本人要完成、跟进、参加的事项，跳过标题、闲聊、已完成、已取消和仅供参考的内容。每个事项保留原句整数 id，简明中文标题写清对象和动作，省略日期时间，不可改变含义。最多 12 项。只输出 {"actions":[{"id":1,"title":"提交报价单"}]}，没有则 actions 为空数组。',
    {date,sentences:input}):null
  const selected=new Map<number,string>()
  if(Array.isArray(data?.actions))for(const a of data.actions){
    if(Number.isInteger(a?.id)&&rows[a.id-1]&&typeof a.title==='string'&&a.title.trim()&&!privateText(a.title))selected.set(a.id,a.title.trim().slice(0,120))
  }
  const ai=selected.size>0||Array.isArray(data?.actions)&&data.actions.length===0
  const drafts=input.flatMap(({id,text})=>{
    if(/已完成|已经完成|取消了|已取消|无需|不用提醒|不再需要/.test(text))return []
    if(ai&&!selected.has(id))return []
    if(!ai&&(memo||rows.length>1)&&!/(提醒|跟进|核对|提交|整理|发给|安排|参加|准备|联系|确认|更新|复核|讨论|汇报|会议|评审|采购|检查|完成|明天|明早|周[一二三四五六日]|\d{1,2}[:点]|\d+\s*(?:分钟|小时|天|日|周|个?月)(?:以)?后|两周后|半个月后)/.test(text))return []
    const draft=parseWhen(text,base)
    if(selected.has(id))draft.title=selected.get(id)!
    if(memo && draft.day===date&&!/今|今天|周|明|后天|星期|月|分钟后|小时后/.test(text))draft.day=dateKey(new Date())
    return [{...draft,memoId:memo?.id}]
  }).slice(0,12)
  return {sources:source,drafts,ai,text:!drafts.length?'未找到明确的待办。可以直接写一句要安排的事。':
    (ai?'本机 AI 提炼':'本机规则识别')+' · '+drafts.length+' 项'+(memo?' · 相对日期按 '+date+' 解析':'')+'。请核对日期和提醒时间。'}
}
