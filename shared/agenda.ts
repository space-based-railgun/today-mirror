import { dateKey,shiftDate,weekStart } from './usage'
import type { AgendaDraft, TaskItem } from './types'

export const desktopTargets={
  calculator:'计算器',notepad:'记事本',documents:'文档文件夹',downloads:'下载文件夹',desktop:'桌面文件夹'
}
export type DesktopTarget=keyof typeof desktopTargets
const number=(s:string)=>{
  if(/^\d+$/.test(s))return Number(s)
  const digit=(v:string)=>'零一二三四五六七八九'.indexOf(v.replace('两','二'))
  if(!s.includes('十'))return digit(s)
  const [a,b]=s.split('十')
  return (a?digit(a):1)*10+(b?digit(b):0)
}
const pad=(n:number)=>String(n).padStart(2,'0')
export const hmOf=(d:Date)=>pad(d.getHours())+':'+pad(d.getMinutes())
export const at=(day:string,hm:string)=>new Date(day+'T'+(hm||'00:00')+':00').getTime()
export const sameTitle=(s:string)=>s.normalize('NFKC').replace(/\s+/g,'').toLowerCase()
export const asDraft=(t:TaskItem):AgendaDraft=>({title:t.title,day:t.day,hm:t.remindAt??'',id:t.id,minutes:t.estMinutes??30,lead:t.advance??0,memoId:t.memoId})
export function overlaps(a:AgendaDraft,b:AgendaDraft){
  if(!a.hm||!b.hm||!a.day||!b.day)return false
  const x=at(a.day,a.hm),y=at(b.day,b.hm)
  return x<y+b.minutes*60000 && y<x+a.minutes*60000
}
export function validate(d:AgendaDraft,now=new Date()){
  if(!d||typeof d.title!=='string'||!d.title.trim()||d.title.length>120)return '请填写任务标题'
  if(!/^\d{4}-\d{2}-\d{2}$/.test(d.day)||dateKey(new Date(at(d.day,'')))!==d.day)return '请确认日期'
  if(d.day<dateKey(now))return '日期已过，请改期'
  if(!Number.isInteger(d.minutes)||d.minutes<1||d.minutes>1440)return '时长应为 1 到 1440 分钟'
  if(!Number.isInteger(d.lead)||d.lead<0||d.lead>1440||(!d.hm&&d.lead))return '请检查提前提醒时间'
  if(d.hm!==''&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.hm))return '请确认时间'
  if(d.hm && at(d.day,d.hm)-d.lead*60000<=now.getTime())return '提醒时间已过，请调整'
  return ''
}

// 仅生成建议，不移动已经定时的事项。保留午休和会间缓冲。
export function arrangeDay(tasks:TaskItem[],day:string,now=new Date()){
  const open=tasks.filter(t=>t.status==='open')
  const pool=open.filter(t=>t.source!=='zhiyuan'&&!t.remindAt&&t.day<=day)
    .sort((a,b)=>a.day.localeCompare(b.day)||Number(a.source==='auto')-Number(b.source==='auto')||a.createdAt-b.createdAt)
  const blocks=open.filter(t=>t.remindAt).map(t=>[at(t.day,t.remindAt!)-5*60000,at(t.day,t.remindAt!)+(t.estMinutes??30)*60000+5*60000])
  blocks.push([at(day,'12:00'),at(day,'13:00')])
  const drafts:AgendaDraft[]=[]
  const step=5*60000
  const start=Math.max(at(day,'09:00'),Math.ceil((now.getTime()+step)/step)*step)
  for(const t of pool){
    if(drafts.length>=6)break
    const d=asDraft(t)
    for(let slot=start;slot+d.minutes*60000<=at(day,'18:00');slot+=step){
      const end=slot+d.minutes*60000
      if(blocks.some(([a,b])=>slot<b&&end>a))continue
      blocks.push([slot-step,end+step])
      drafts.push({...d,day,hm:hmOf(new Date(slot)),lead:0,quote:t.day===day?'未定时待办':'从 '+t.day+' 移到 '+day})
      break
    }
  }
  return {drafts,remaining:pool.length-drafts.length}
}

const relative=/今天|今日|今晚|明天|明早|明晚|大后天|后天/
const weekday=/(下下|下|本|这)?(?:周|星期|礼拜)([一二三四五六日天])/
const specific=/(?:(\d{4})[-年/])?(\d{1,2})[-月/](\d{1,2})[日号]?/
const point=/(凌晨|早上|上午|中午|下午|晚上|傍晚|今晚|明晚|明早)?\s*(\d{1,2}|[一二两三四五六七八九十零]{1,3})\s*(?:[:：](\d{2})|[点时](半|一刻|三刻|\d{1,2}|[一二三四五六七八九十零]{1,3})?分?)/
const after=/(半|\d+|[一二两三四五六七八九十]+)\s*(分钟|小时|天|日|周|星期|个?月)\s*(?:以)?后/
const leadRe=/提前\s*(半|\d+|[一二两三四五六七八九十]+)\s*(分钟|小时)/
const lengthRe=/(?:预计|耗时|时长|持续|用时|安排)\s*(半|\d+|[一二两三四五六七八九十]+)\s*(分钟|小时)/
const duration=(m:RegExpMatchArray)=>m[1]==='半'?30:number(m[1])*(m[2]==='小时'?60:1)
/** 相对偏移（分钟后 / 小时后 / 天后 / 周后 / 个月后）→ 毫秒 */
const offsetOf=(m:RegExpMatchArray)=>{
  const n=m[1]==='半'?0.5:number(m[1])
  const unit=m[2]
  const minutes=unit==='分钟'?1:unit==='小时'?60:unit==='天'||unit==='日'?1440:unit==='周'||unit==='星期'?7*1440:30*1440
  return n*minutes*60000
}
const longOffset=(m:RegExpMatchArray)=>/天|日|周|星期|月/.test(m[2])
export function parseWhen(raw:string,base=new Date()):AgendaDraft{
  const s=raw.normalize('NFKC')
  const today=dateKey(base), rel=s.match(relative), wd=s.match(weekday), fixed=s.match(specific)
  const shift=s.match(after), lead=s.match(leadRe), length=s.match(lengthRe)
  const time=s.replace(leadRe,'').replace(lengthRe,'').match(point)
  let day=today,hm='',warning=''
  if(fixed){
    day=(fixed[1]||today.slice(0,4))+'-'+pad(+fixed[2])+'-'+pad(+fixed[3])
    if(!fixed[1]&&day<today)day=(base.getFullYear()+1)+day.slice(4)
  }else if(rel)day=shiftDate(today,rel[0]==='大后天'?3:rel[0]==='后天'?2:rel[0].startsWith('明')?1:0)
  else if(wd){
    day=shiftDate(weekStart(today),'一二三四五六日'.indexOf(wd[2].replace('天','日'))+(wd[1]==='下下'?14:wd[1]==='下'?7:0))
    if(!wd[1]&&day<today)day=shiftDate(day,7)
  }
  let timeHm=''
  if(time){
    let h=number(time[2])
    const part=time[1]??rel?.[0]??''
    if(/下午|晚上|傍晚|今晚|明晚/.test(part)&&h<12)h+=12
    if(part==='中午'&&h<6)h+=12
    if(part==='凌晨'&&h===12)h=0
    const m=time[3]??time[4]??'0'
    timeHm=pad(h)+':'+pad(m==='半'?30:m==='一刻'?15:m==='三刻'?45:number(m))
  }
  if(shift){
    const d=new Date(base.getTime()+offsetOf(shift))
    if(/月/.test(shift[2])&&shift[1]!=='半'){
      const months=number(shift[1])
      d.setTime(base.getTime());d.setDate(1);d.setMonth(d.getMonth()+months)
      d.setDate(Math.min(base.getDate(),new Date(d.getFullYear(),d.getMonth()+1,0).getDate()))
    }
    day=dateKey(d)
    if(longOffset(shift)){
      // 「10 天后 / 两周后 / 一个月后」：写了时刻就用它；没写默认 09:00，避免静默不提醒
      if(timeHm) hm=timeHm
      else { hm='09:00'; warning='未写明具体时间，已默认 09:00 提醒，可在确认前修改' }
    }else hm=hmOf(d)
  }else if(timeHm)hm=timeHm
  if(!hm && /提醒|上午|中午|下午|晚上|明早|今晚|明晚/.test(s))warning='未写明具体时间，请补充后再设提醒'
  if(/每[天周月年]|工作日/.test(s))warning='本次只安排一次，请确认日期'
  const title=s.replace(/每(?=周[一二三四五六日天])/,'').replace(/每(?:个)?工作日|每天|每日|每周/,'').replace(leadRe,'').replace(lengthRe,'').replace(after,'').replace(specific,'').replace(weekday,'')
    .replace(point,'').replace(relative,'').replace(/^(?:请|帮我|给我|记得|记一下|安排|提醒我|需要|我要|[，,、。:：\s·-])+/g,'')
    .replace(/[,， ]*(?:提醒我|提醒)?[。！,，\s]*$/,'').trim()
  return {title:(title||s).slice(0,120),day,hm,minutes:length?duration(length):30,lead:lead?duration(lead):0,quote:raw,warning}
}
