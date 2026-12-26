import type { UsageDay, UsagePeriod, UsageReport, UsageTotals } from '../../../shared/types'
import { change, coverage, compareText, dateKey, duration, shiftDate, weekStart, usageAppName } from '../../../shared/usage'
import { aggregateEnergy, getProfile, getUsageSamples, listReportDays, reportHead, usageTasks } from './store'
import { archivedUsage } from './history'

import { measureUsage } from './activity'
export { measureUsage } from './activity'
const rank = (apps: Map<string, number>) => [...apps].map(([app, minutes]) => ({app, minutes}))
  .sort((a,b) => b.minutes - a.minutes || a.app.localeCompare(b.app))

function sum(days: UsageDay[]): UsageTotals {
  const apps = new Map<string, number>()
  let active = 0, focus = 0, switches = 0
  for (const d of days) {
    active += d.active
    focus += d.focus
    switches += d.switches
    for (const a of d.apps) apps.set(a.app, (apps.get(a.app) ?? 0) + a.minutes)
  }
  return { active, focus, switches, apps: rank(apps), legacy: days.some(d => d.legacy) }
}

export function usageReport(day: string, mode: UsagePeriod, now = new Date()): UsageReport {
  const today = dateKey(now)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || shiftDate(day, 0) !== day || day > today || day < '1900-01-01' ||
      (mode !== 'day' && mode !== 'week')) throw new Error('报告日期或周期无效')
  const week = mode === 'week'
  const start = week ? weekStart(day) : day
  const end = week ? shiftDate(start, 6) : day
  const until = end < today ? end : today
  const asOf = until === today ? now.toTimeString().slice(0, 5) : ''
  const old = getProfile()?.days ?? []
  const profiles = new Map(old.map(p=>[p.date,p]))
  const archiveDates = [...new Set([...listReportDays(), ...profiles.keys()])]
    .filter(d=>d < today && d >= '1900-01-01' && shiftDate(d,0) === d).sort().reverse()
  const archive = new Set(archiveDates)
  const savedTasks = new Map<string, UsageReport['tasks']>()
  const docs = new Map<string,ReturnType<typeof reportHead>>()
  function saved(date:string) {
    if (!docs.has(date)) docs.set(date,reportHead(date))
    return docs.get(date)
  }
  function read(date: string, partial: boolean): UsageDay | null {
    const cutoff = partial
      ? new Date(date + 'T' + now.toTimeString().slice(0,8)).getTime() + now.getMilliseconds()
      : new Date(shiftDate(date, 1) + 'T00:00:00').getTime()
    const samples = getUsageSamples(date, cutoff)
    if (samples.length && samples.every(s => s.idle != null)) return measureUsage(samples, cutoff)
    // 无法用整日归档推算截至此刻的数据。
    if (partial || !archive.has(date)) return null
    const doc = saved(date)
    if (doc?.usageSnapshot?.tasks) savedTasks.set(date,doc.usageSnapshot.tasks)
    return archivedUsage(profiles.get(date),doc)
  }
  const slots = Array.from({length: week ? 7 : 1}, (_,i) => {
    const date = shiftDate(start, i)
    const previous = shiftDate(date, week ? -7 : -1)
    const current = date <= until ? read(date, date === today) : null
    const prior = date <= until ? read(previous, date === today) : null
    return {date, previous, current, prior}
  })
  const all = slots.flatMap(s => s.current ? [s.current] : [])
  const pairs = slots.filter(s => s.current && s.prior && !!s.current.legacy === !!s.prior.legacy)
  const paired = pairs.length ? {
    current: sum(pairs.map(s => s.current!)), prior: sum(pairs.map(s => s.prior!)), count: pairs.length
  } : null
  const total = sum(all)
  const legacy = !!total.legacy || slots.some(s=>s.prior?.legacy)
  const tasks = {done:0, total:0}
  for (const {date} of slots) {
    if (date > until) continue
    const live = usageTasks(date,date)
    const p = profiles.get(date)
    const source = live.total || date === today ? live :
      savedTasks.get(date) ?? {done:p?.taskDone ?? 0,total:p?.taskTotal ?? 0}
    tasks.done += source.done
    tasks.total += source.total
  }
  const insights: string[] = []
  // 仅本日读取实时账本，旧日报只认模板内有非零功率的能耗段。避免把未接入的 0 W 当实测。
  const energy = {days:0,wh:0,peakW:0}
  if (week) for (const {date} of slots) {
    if (date > until) continue
    const live = date===today ? aggregateEnergy(date,null) : null
    const items = !live && archive.has(date) ? saved(date)?.sections.find(s=>s.key==='energy')?.items : null
    const wh = live?.whTotal ?? Number(/^([\d.]+) Wh$/.exec(items?.find(i=>i.label==='今日累计耗电')?.value??'')?.[1])
    const peak = live?.peakW ?? Number(/\/\s*([\d.]+) W$/.exec(items?.find(i=>i.label==='平均 / 峰值功率')?.value??'')?.[1])
    if (!(peak>0 && wh>0 && Number.isFinite(wh) && Number.isFinite(peak))) continue
    energy.days++
    energy.wh+=wh
    energy.peakW=Math.max(energy.peakW,peak)
  }
  if (energy.days) insights.push('轻能管家记录了 '+energy.days+' 天的耗电量，累计 '+energy.wh.toFixed(2)+
    ' Wh，峰值 '+energy.peakW.toFixed(1)+' W。仅汇总有读数的时段，可能含估算。')
  if (paired) {
    const target = week ? '上周同期' : '前一天同期'
    const prefix = week && pairs.length < all.length ? '在可比的 ' + pairs.length + ' 天里，' : ''
    insights.push(prefix + '与' + target + '相比，' + (paired.current.legacy ? '已知应用用时' : '活跃时间') +
      change(paired.current.active, paired.prior.active) + (paired.current.legacy ? '' :
      '，专注时间' + change(paired.current.focus, paired.prior.focus)) + '。')
    if (!legacy) {
      const diffs = new Map(paired.current.apps.map(a => [a.app,a.minutes]))
      for (const a of paired.prior.apps) diffs.set(a.app,(diffs.get(a.app) ?? 0)-a.minutes)
      const largest = [...diffs].sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]))[0]
      if (largest && Math.abs(largest[1]) >= 5) {
        insights.push(usageAppName(largest[0]) + ' 的用时变化最大，' + (largest[1]>0 ? '增加了 ' : '减少了 ') + duration(Math.abs(largest[1])) + '。')
      }
    }
  }
  const best = slots.filter(s => s.current?.focus).sort((a,b) => b.current!.focus - a.current!.focus)[0]
  if (week && best && !total.legacy) insights.push(best.date.slice(5).replace('-', ' 月 ') + ' 日专注最久，累计 ' + duration(best.current!.focus) + '。')
  const bins = Array.from({length: 24}, (_,h) => all.reduce((v,d) => v + (d.hours[h] ?? 0), 0))
  const peak = bins.indexOf(Math.max(...bins))
  if (bins[peak] > 0 && !total.legacy) insights.push('最常用电脑的时段是 ' + peak + ':00–' + (peak+1) + ':00，累计活跃 ' + duration(bins[peak]) + '。')
  const recovered = all.filter(d=>d.legacy)
  if (recovered.length) insights.push('从 ' + recovered.length + ' 天旧档案中找回约 ' +
    duration(sum(recovered).active) + ' 的应用用时。旧排行可能只保留前五名，无法逐分钟核实空闲或锁屏。')
  if (total.apps[0] && insights.length < 4) insights.push(usageAppName(total.apps[0].app) + ' 用时最多，共 ' + duration(total.apps[0].minutes) + '。')
  let priorHours:(number|null)[]|undefined
  if(!week&&asOf&&!slots[0].prior&&archive.has(slots[0].previous)&&!total.legacy){
    const previous=slots[0].previous
    const prior=archivedUsage(profiles.get(previous),saved(previous))
    if(prior&&!prior.legacy){
      const hours=prior.hours.map((m,i)=>i<now.getHours()?m:null)
      if(hours.some(n=>n!==null))priorHours=hours
    }
  }
  return {mode,start,end,until,asOf,slots,total,paired,recorded:all.length,tasks,legacy,insights,archiveDates,priorHours,
    energy:energy.days ? energy : undefined}
}

export function comparisonLines(r: UsageReport): string[] {
  const t = r.total
  const lines = [r.start + (r.mode === 'week' ? ' 至 ' + r.until : '') + (r.asOf ? ' 截至 ' + r.asOf : '') + ' · ' + coverage(r)]
  if (r.recorded) {
    lines.push((t.legacy ? '估算活跃 ' : '活跃 ') + duration(t.active) + ' · ' + compareText(r, 'active'))
    if (!t.legacy) lines.push('专注 ' + duration(t.focus) + ' · ' + compareText(r, 'focus'),
      '应用切换 ' + t.switches + ' 次 · ' + compareText(r, 'switches'))
    else if (t.focus) lines.push('已知专注片段 ' + duration(t.focus))
    if (r.mode === 'week') lines.push('日均活跃 ' + duration(Math.round(t.active / r.recorded)) + '（仅统计有记录的日期）')
  }
  if (r.tasks.total) lines.push('任务完成 ' + r.tasks.done + '/' + r.tasks.total)
  if (r.legacy) lines.push('旧档案仅汇总可识别的非系统应用，可能不完整。差值仅比较同口径的日期。')
  return lines
}
