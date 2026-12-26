// 周期提醒规则：对标滴答清单 / Things 3 / Apple 提醒事项的重复频率
// 纯本地计算，全部使用系统本地时区；不依赖外部库
import type { RepeatRule } from './types'

const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

function parseHm(hm: string): [number, number] {
  const [h, m] = String(hm || '09:00').split(':').map((v) => Number(v))
  return [Number.isFinite(h) ? Math.min(23, Math.max(0, h)) : 9, Number.isFinite(m) ? Math.min(59, Math.max(0, m)) : 0]
}

function atHm(d: Date, hm: string): number {
  const [h, m] = parseHm(hm)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m, 0, 0).getTime()
}

function daysInMonth(year: number, month0: number): number {
  return new Date(year, month0 + 1, 0).getDate()
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function matches(rule: RepeatRule, d: Date, anchor?: string): boolean {
  switch (rule.kind) {
    case 'none':
      return false
    case 'daily': {
      const step = Math.max(1, Math.min(365, Math.round(rule.interval || 1)))
      if (step === 1 && !rule.anchor && !anchor) return true
      const start=anchor||rule.anchor
      if(start&&dateKey(d)<start)return false
      const parsed = start ? new Date(start + 'T12:00:00') : null
      const a = parsed && !Number.isNaN(parsed.getTime()) ? parsed : new Date(2020, 0, 1)
      const diff = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(a.getFullYear(), a.getMonth(), a.getDate()).getTime()) / 86400000)
      return ((diff % step) + step) % step === 0
    }
    case 'weekdays':
      return d.getDay() >= 1 && d.getDay() <= 5
    case 'weekly':
      return Array.isArray(rule.days) && rule.days.length > 0 && rule.days.includes(d.getDay())
    case 'monthly': {
      const last = daysInMonth(d.getFullYear(), d.getMonth())
      return rule.day === 'last' ? d.getDate() === last : d.getDate() === Math.min(Math.max(1, Math.round(Number(rule.day) || 1)), last)
    }
    case 'yearly': {
      const m = Math.min(12, Math.max(1, Math.round(Number(rule.month) || 1)))
      const day = Math.min(daysInMonth(d.getFullYear(),m-1), Math.max(1, Math.round(Number(rule.day) || 1)))
      // 2 月 29 日在非闰年顺延到 2 月 28 日
      if (m === 2 && Number(rule.day) === 29) return d.getMonth() === 1 && d.getDate() === Math.min(29, daysInMonth(d.getFullYear(), 1))
      return d.getMonth() === m - 1 && d.getDate() === day
    }
  }
}

/** 计算严格晚于 from 的第一次触发，重复提醒不能早于起始日。 */
export function nextOccurrence(rule: RepeatRule, from: Date, hm: string, anchor?: string): number | null {
  if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(hm)||!Number.isFinite(from.getTime()))return null
  if(rule.kind==='none'){
    if(!rule.date)return null
    const when=new Date(rule.date+'T'+hm+':00')
    return dateKey(when)===rule.date&&when>from?when.getTime():null
  }
  if(rule.kind==='weekly'&&!rule.days?.length)return null
  const start=anchor??rule.anchor
  if(start!==undefined){
    const first=new Date(start+'T00:00:00')
    if(!Number.isFinite(+first)||dateKey(first)!==start)return null
    if(first>from)from=new Date(+first-1)
  }
  const now = from.getTime()
  const today = atHm(from, hm)
  if (today > now && matches(rule, from, anchor)) return today
  const cursor = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 12, 0, 0, 0)
  for (let i = 0; i < 366 * 4; i++) {
    cursor.setDate(cursor.getDate() + 1)
    if (matches(rule, cursor, anchor)) return atHm(cursor, hm)
  }
  return null
}

/** 保存提醒时立即计算下一次触发（包含今天尚未到点的时刻） */
export function firstOccurrence(rule: RepeatRule, hm: string, now = new Date(), anchor?: string): number | null {
  return nextOccurrence(rule, now, hm, anchor)
}

export function describeRepeat(rule: RepeatRule, hm?: string): string {
  const at = hm ? ` ${hm}` : ''
  switch (rule.kind) {
    case 'none':
      return `单次${at}`
    case 'daily': {
      const step = Math.max(1, Math.round(rule.interval || 1))
      return step === 1 ? `每天${at}` : `每 ${step} 天${at}`
    }
    case 'weekdays':
      return `每个工作日${at}`
    case 'weekly': {
      const days = (rule.days ?? []).slice().sort((a, b) => a - b)
      if (!days.length) return `每周${at}`
      return `每${days.map((d) => WEEK[d] ?? '').join('、')}${at}`
    }
    case 'monthly':
      return rule.day === 'last' ? `每月最后一天${at}` : `每月 ${rule.day} 号${at}`
    case 'yearly':
      return `每年 ${rule.month} 月 ${rule.day} 日${at}`
  }
}

export function describeNextAt(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const sameDay = dateKey(d) === dateKey(now)
  if (sameDay) return `今天 ${hm}`
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  if (dateKey(d) === dateKey(tomorrow)) return `明天 ${hm}`
  return (d.getFullYear()===now.getFullYear()?'':d.getFullYear()+' 年 ')+`${d.getMonth() + 1} 月 ${d.getDate()} 日 ${hm}`
}

export { dateKey }
