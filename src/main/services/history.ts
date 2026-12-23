import type { ProfileDay, ReportData, UsageDay } from '../../../shared/types'
import { isSystemApp } from './activity'

type Head = Omit<ReportData,'md'>
type Apps = UsageDay['apps']

function parseMinutes(value = ''): number {
  const m = /^(?:(\d{1,2})小时)?(?:(\d{1,4})分(?:钟)?)?$/.exec(value.replace(/\s/g,''))
  if (!m || (m[1] && Number(m[2]) >= 60)) return 0
  return Number(m[1] ?? 0)*60 + Number(m[2] ?? 0)
}

function recognized(list: Apps): Apps {
  const seen = new Map<string,Apps[number]>()
  for (const a of list) {
    if (!a || typeof a.app !== 'string' || isSystemApp(a.app) ||
        !Number.isInteger(a.minutes) || a.minutes < 1 || a.minutes > 1440) continue
    const key = a.app.trim().toLowerCase().replace(/\.exe$/,'')
    if ((seen.get(key)?.minutes ?? 0) < a.minutes) seen.set(key, a)
  }
  return [...seen.values()].sort((a,b)=>b.minutes-a.minutes)
}

const sum = (apps: Apps) => apps.reduce((n,a)=>n+a.minutes,0)

// 只接受本地日报模板的具名应用和片段。旧版总数可能含屏保，不能直接继承。
export function archivedUsage(profile?: ProfileDay, doc?: Head | null): UsageDay | null {
  const snapshot = doc?.usageSnapshot
  if (snapshot?.version === 1 && snapshot.day.hours.length === 24 &&
      snapshot.day.apps.every(a=>!isSystemApp(a.app))) return snapshot.day
  if (profile?.activityVersion === 1 && profile.topApps.every(a=>!isSystemApp(a.app))) {
    return {active: profile.activeMinutes, focus: profile.focusMinutes, switches: profile.switchCount,
      apps: profile.topApps, hours: profile.activeHistogram?.map(s=>s ? Math.round(s/60) : null) ?? Array(24).fill(null)}
  }
  const named: Apps = []
  const focus = new Map<string,number>()
  const seen = new Set<string>()
  for (const section of doc?.sections ?? []) {
    if (section?.key !== 'usage' && section?.key !== 'top') continue
    for (const item of section.items ?? []) {
      if (typeof item?.value !== 'string') continue
      const m = /^(高频应用|时长榜首|深度专注)[：:]\s*(.+)$/.exec(item.label)
      if (!m || isSystemApp(m[2])) continue
      const minutes = parseMinutes(item.value)
      if (m[1] !== '深度专注') named.push({app:m[2],minutes})
      else if (minutes >= 25 && minutes <= 1440) {
        const key = m[2]+'|'+(item.sub ?? '')
        if (seen.has(key)) continue
        seen.add(key)
        focus.set(m[2],(focus.get(m[2]) ?? 0)+minutes)
      }
    }
  }
  // 同一日的排行、榜首和画像会重叠，只取可核实用时较多的一组。
  const apps = [recognized(named), recognized(profile?.topApps ?? [])]
    .filter(list=>list.length && sum(list)<=1440).sort((a,b)=>sum(b)-sum(a))[0] ?? []
  for (const [app, minutes] of focus) {
    if (!apps.some(a=>a.app.toLowerCase()===app.toLowerCase()) && sum(apps)+minutes<=1440) apps.push({app,minutes})
  }
  if (!apps.length) return null
  const known = apps.reduce((n,a)=>n+Math.min(a.minutes,focus.get(a.app) ?? 0),0)
  return {active:sum(apps), focus:known, switches:0, apps, hours:Array(24).fill(null), legacy:true}
}
