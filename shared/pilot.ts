import type {AgendaDraft,Memo,TaskItem} from './types'
import {asDraft,at,hmOf,validate} from './agenda'
import {dateKey,shiftDate,weekStart} from './usage'

export type Pulse={
  trend:{date:string;focus:number|null;active:number|null}[]
  peak:number|null; samples:number; last:string; apps:[string,number][]
  planned:number; done:number; study:number; accepted:number; minutes:number
  subjects:string[]; streak:number
}
export function bucket(app:string){
  if(/知源|zhiyuan|anki|有道|词典|学堂|课程|慕课|mooc|duolingo|zotero|ankiapp|学习|背单词/i.test(app))return '学习'
  if(/^(code|vscode|cursor|codex|devenv|idea64|trae|pycharm64|windowsterminal|webstorm64|rider64|android studio|visual studio code|git|powershell)(\.exe)?$/i.test(app))return '开发'
  if(/微信|wechat|weixin|^qq(\.exe)?$|飞书|钉钉|teams|zoom|slack|discord|dingtalk|outlook|腾讯会议/i.test(app))return '沟通'
  if(/steam|网易云音乐|cloudmusic|qqmusic|bilibili|哔哩哔哩|spotify|爱奇艺|抖音|游戏|vlc|potplayer|minecraft/i.test(app))return '娱乐'
  return '其他'
}
export function proposals(tasks:TaskItem[],day:string,peak:number|null,now=new Date()){
  const open=tasks.filter(t=>t.status==='open')
  const today=dateKey(now)
  const weight=(t:TaskItem)=>(/紧急|务必|截止|尽快|优先|重要/.test(t.title)?10:0)+(t.dueAt?6:0)+(t.day<today?4:0)+(t.source==='zhiyuan'?3:0)
  const pool=open.filter(t=>t.day<=day&&(t.source!=='zhiyuan'||t.day===day)&&(!t.remindAt||
    at(t.day,t.remindAt)+(t.estMinutes??30)*60000<=now.getTime()))
    .sort((a,b)=>weight(b)-weight(a)||a.day.localeCompare(b.day)||(b.estMinutes??30)-(a.estMinutes??30))
  const occupied=open.filter(t=>t.remindAt).map(asDraft)
  const drafts:AgendaDraft[]=[]
  const step=300000
  for(const t of pool.slice(0,48)){
    if(drafts.length>=3)break
    const d={...asDraft(t),day,lead:0}
    const starts:number[]=[]
    const stop=Math.min(at(day,'21:30'),t.dueAt||Infinity)
    for(let x=Math.max(at(day,'08:30'),Math.ceil((+now+step)/step)*step);x+d.minutes*60000<=stop;x+=step){
      const y=x+d.minutes*60000
      if(x<at(day,'13:00')&&y>at(day,'12:00')||x<at(day,'19:00')&&y>at(day,'18:00'))continue
      if(occupied.some(b=>x<at(b.day,b.hm)+b.minutes*60000+step&&y>at(b.day,b.hm)-step))continue
      starts.push(x)
    }
    const prefer=peak!==null&&weight(t)<6&&(d.minutes>=25||t.source==='zhiyuan')
    const best=(prefer?starts.find(x=>new Date(x).getHours()===peak):null)??starts[0]
    if(!best)continue
    d.hm=hmOf(new Date(best))
    if(validate(d,now))continue
    const why=t.source==='zhiyuan'?'学伴复习':t.day<today?'此前未完成':weight(t)>=6?'优先处理':'待安排'
    const suggestion={...d,warning:why+(prefer&&new Date(best).getHours()===peak?' · 常用专注时段':' · 可用空档')}
    occupied.push(suggestion);drafts.push(suggestion)
  }
  return drafts.sort((a,b)=>a.hm.localeCompare(b.hm))
}

const clean=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu,'')
export function memoMatch(m:Memo,query:string,now=new Date()){
  const q=query.trim().toLowerCase()
  const body=(m.title+' '+m.body+' '+(m.capture?.category||'')).toLowerCase()
  const day=dateKey(new Date(m.capture?.ts??m.updatedAt)),today=dateKey(now),mon=weekStart(today)
  if(q.includes('上周')&&(day<shiftDate(mon,-7)||day>=mon))return false
  if(q.includes('本周')&&day<mon)return false
  if(q.includes('昨天')&&day!==shiftDate(today,-1)||q.includes('今天')&&day!==today)return false
  const term=clean(q.replace(/上周|本周|昨天|今天|我想|我给|想给|给|我|关于|什么|哪些|提到过|记下了|记了|记录了|计划为|加了?|功能|的|相关|查找|备忘录/g,''))
  return body.includes(q)||(!term&&/上周|本周|昨天|今天/.test(q))||!!term&&clean(body).includes(term)
}
function grams(s:string){
  const v=clean(s).slice(0,350)
  return new Set(Array.from({length:Math.max(0,v.length-2)},(_,i)=>v.slice(i,i+3)))
}
export function related(seed:Memo,notes:Memo[]){
  if(!seed.id||!notes.length)return []
  const a=grams(seed.title+' '+seed.body)
  if(!a.size)return []
  return notes.filter(n=>n.id!==seed.id&&!n.archived).map(n=>{
    const b=grams(n.title+' '+n.body)
    let nCommon=0
    for(const s of b)if(a.has(s))nCommon++
    return {note:n,common:nCommon,score:2*nCommon/(a.size+b.size)}
  }).filter(r=>r.common>=2||r.score>=0.75).sort((a,b)=>b.score-a.score).slice(0,3)
}
export interface StudyLink{
  profiles:{id:string;name:string}[]
  next?:{key:string;day:number;title:string;subject:string;minutes:number;linked?:number;done:boolean}
  weak:{name:string;score:number}[]
  message?:string
}
