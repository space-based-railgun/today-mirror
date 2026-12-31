// 每日日报：9 段结构生成 + Markdown 导出 + PDF 导出（printToPDF）
import * as fs from 'node:fs'
import * as path from 'node:path'
import { app, BrowserWindow } from 'electron'
import type { HighlightSet, HotspotItem, ReportData, ReportSection, SourceType } from '../../../shared/types'
import { CATEGORY_META, CATEGORY_ORDER, type CategoryKey } from '../../../shared/types'
import { computeHighlights } from './highlights'
import { rawEvents, summaryRows, saveReport, hasReport, getReport, getPlan, aggregateEnergy } from './store'
import { getExternalSnapshot } from './hotspots'
import { updateProfileDay, currentProfile } from './profile'
import { tasksFor, seedNextDayTasks } from './tasks'
import { buildPlan } from './plan'
import { aiDailyInsight, parseInsight, prettyAppName } from './ai'
import { getConfig, todayStr } from './config'
import { readIntelBrief, type IntelBrief } from './intel'
import { dayBounds } from './time'
import { comparisonLines, usageReport } from './usage'
import {guidanceLines} from '../../../shared/guidance'
import { appDiff, change, duration, usageAppName } from '../../../shared/usage'
import { audit } from './audit'

function fmtMin(min: number): string {
  if (min >= 60) return `${Math.floor(min / 60)}小时${min % 60}分`
  return `${min}分钟`
}

function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function shortNameOf(display: string): string {
  const m = display.match(/[^/\\]+$/)
  return m ? m[0] : display
}

const SOURCE_LABEL: Record<string, string> = {
  app: '应用与窗口',
  file: '文件活动',
  browser: '浏览器',
  system: '系统日志',
  clipboard: '剪贴板',
  screen: '屏幕 OCR',
  chat: '聊天记录'
}

export async function generateReport(day = todayStr()): Promise<ReportData> {
  const [from, to] = dayBounds(day)
  // 优先用当天原始事件；原始已被每日清理的补报场景回退到摘要行
  const hourBuckets = new Map<number, { count: number; apps: Map<string, number>; last: string }>()
  const recent = new Map<SourceType,{ts:number; summaries:string[]}>()
  const screens:string[]=[]
  let missingIdle=false
  function* sourceRows(){
    let hasRaw=false
    for(const r of rawEvents(day,from,to,false)){
      hasRaw=true
      yield r
    }
    if(hasRaw)return
    for(const s of summaryRows(day)){
      if(s.source==='app'&&s.action==='focus'&&s.meta?.focusIdle==null)missingIdle=true
      yield {...s,source:s.source as SourceType,object:(s.meta?.url as string)??'',idle:s.meta?.focusIdle===1}
    }
  }
  // One cursor feeds all sections. Retain only the snippets the report will display.
  function* collect(){
    for(const r of sourceRows()){
      const hour = new Date(r.ts).getHours()
      let b = hourBuckets.get(hour)
      if(!b){b={count:0,apps:new Map(),last:''};hourBuckets.set(hour,b)}
      b.count++
      b.apps.set(r.app,(b.apps.get(r.app)??0)+1)
      b.last=r.summary
      const tail=recent.get(r.source)??{ts:r.ts,summaries:[] as string[]}
      tail.ts=r.ts
      tail.summaries.push(r.summary)
      if(tail.summaries.length>2)tail.summaries.shift()
      recent.set(r.source,tail)
      if(r.source==='screen'){
        screens.push(r.summary.slice(0,60))
        if(screens.length>10)screens.shift()
      }
      yield r
    }
  }
  const h=computeHighlights(collect())
  if((!h.eventCount||missingIdle)&&hasReport(day))throw new Error('完整记录已清理，已保留原日报')
  const usage = usageReport(day, 'day')
  h.topApps = usage.total.apps.slice(0,8)
  h.focusSegments = usage.slots[0].current?.segments ?? []
  updateProfileDay(day)
  const profile = currentProfile()
  const hotspots = getExternalSnapshot(day)

  // ---- 一句话总结 ----
  const parts: string[] = []
  const topApp = h.topApps[0]
  const doneList = tasksFor(day).filter((t) => t.status === 'done')
  if (topApp) parts.push(`你把最多的时间给了 ${usageAppName(topApp.app)}（${fmtMin(topApp.minutes)}）`)
  const focus = h.focusSegments[0]
  if (focus) parts.push(`最长一次连续专注 ${focus.minutes} 分钟（${hhmm(focus.start)}–${hhmm(focus.end)}），这份投入很扎实`)
  const topic = h.topics[0]
  if (topic) parts.push(`你在「${topic.topic}」上花了不少心思`)
  if (doneList.length > 0) parts.push(`还完成了 ${doneList.length} 项任务`)
  if (parts.length === 0) parts.push('今天还没有记录到明显活动——明天从一件小事开始，让它变得值得回顾')
  let oneLiner = parts.join('，') + '。'

  // ---- 重点 Top 5 ----
  const topItems: ReportSection['items'] = []
  if (focus) topItems.push({ label: `深度专注：${focus.app}`, value: `${focus.minutes} 分钟`, sub: `${hhmm(focus.start)}–${hhmm(focus.end)}`, ts: focus.start })
  if (h.hotFiles[0]) topItems.push({ label: `反复打磨：${h.hotFiles[0].name}`, value: `修改 ${h.hotFiles[0].count} 次`, ts: 0 })
  if (h.topDomains[0]) topItems.push({ label: `查阅最频：${h.topDomains[0].domain}`, value: `${h.topDomains[0].count} 次`, ts: 0 })
  if (h.topApps[0]) topItems.push({ label: `时长榜首：${h.topApps[0].app}`, value: fmtMin(h.topApps[0].minutes), ts: 0 })
  if (h.errorCount > 0) topItems.push({ label: `系统异常`, value: `${h.errorCount} 条错误/警告`, sub: '详见系统日志摘要', ts: 0 })
  if (h.sensitiveCount > 0) topItems.push({ label: `隐私提醒`, value: `敏感内容 ${h.sensitiveCount} 次`, sub: '剪贴板/屏幕出现敏感模式，已脱敏', ts: 0 })
  const top5 = topItems.slice(0, 5)

  // ---- 时间线（按小时聚合）----
  const timelineItems: ReportSection['items'] = (() => {
    const sorted = [...hourBuckets.entries()].sort((a, b) => a[0] - b[0])
    if (sorted.length === 0) return []
    const out: NonNullable<ReportSection['items']> = []
    let gaps = 0
    let cursor = sorted[0][0]
    const gapItem = (hour: number) => ({
      label: `${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59`,
      value: '· · ·',
      sub: '该时段无记录（应用未运行或空闲）',
      ts: from + hour * 3600_000
    })
    const normalItem = (hour: number, b: { count: number; apps: Map<string, number>; last: string }) => {
      const top = [...b.apps.entries()].sort((x, y) => y[1] - x[1])[0]
      return {
        label: `${String(hour).padStart(2, '0')}:00–${String(hour).padStart(2, '0')}:59`,
        value: `${top[0]}（${b.count} 条）`,
        sub: b.last,
        ts: from + hour * 3600_000
      }
    }
    for (const [hour, b] of sorted) {
      for (let h = cursor; h < hour && gaps < 6; h++) {
        out.push(gapItem(h))
        gaps++
      }
      out.push(normalItem(hour, b))
      cursor = hour + 1
    }
    return out
  })()

  // ---- 分来源摘要 ----
  const kvItems: ReportSection['items'] = []
  for (const src of ['app', 'file', 'browser', 'system', 'clipboard', 'screen', 'chat'] as const) {
    const tail=recent.get(src)
    if (!tail) continue
    kvItems.push({
      label: SOURCE_LABEL[src],
      value: `${h.sourceCounts[src]} 条`,
      sub: tail.summaries.join(' ｜ ').slice(0, 120),
      ts: tail.ts
    })
  }

  // ---- 对主人的认识 ----
  let knowText = '画像积累中：需要更多天的摘要数据。'
  if (profile) {
    const pd = profile.days.find((d) => d.date === day)
    const prevDays = profile.days.filter((d) => d.date < day && d.activityVersion === 1)
    const lines: string[] = []
    if (pd) {
      const avgActive = prevDays.length ? Math.round(prevDays.reduce((s, d) => s + d.activeMinutes, 0) / prevDays.length) : null
      lines.push(
        `当日活跃约 ${fmtMin(usage.recorded ? usage.total.active : pd.activeMinutes)}${avgActive ? `（此前 ${prevDays.length} 天平均 ${fmtMin(avgActive)}）` : ''}，高峰时段 ${pd.peakHour}:00 前后。`
      )
      if (h.focusSegments.length) {
        lines.push(`专注时段集中在 ${h.focusSegments.map((f) => `${hhmm(f.start)}–${hhmm(f.end)} ${f.app}`).join('；')}。`)
      }
      if (pd.topTopics.length) {
        lines.push(`今日兴趣：${pd.topTopics.map((t) => `${t.topic}(${t.count})`).join('、')}。`)
      }
      if (pd.switchCount > 40) lines.push('今天应用切换比较频繁，注意力有点碎片化——明天试着一次只开一个窗口。')
      else if (pd.switchCount > 0) lines.push('今天节奏平稳，切换较少。')
    }
    if (profile.insights.length) lines.push(...profile.insights.map((i) => `· ${i}`))
    // 主人身份卡自述：用户主动填写的背景，优先于行为推断展示
    const id = getConfig().identity
    if (id?.role?.trim() || id?.goals?.length) {
      const parts: string[] = []
      if (id?.role?.trim()) parts.push(id.role.trim())
      if (id?.goals?.length) parts.push(`目标：${id.goals.join('、')}`)
      lines.push(`· 主人自述：${parts.join('；')}（来自设置中的身份卡）`)
    }
    knowText = lines.join('\n') || '画像积累中。'
    knowText += '\n（以上结论基于本机脱敏摘要推断，不代表精确事实，可在设置中重置画像。）'
  }

  // ---- 提示与建议 ----
  const tipItems: ReportSection['items'] = []
  const lastHour = h.eventCount ? new Date(h.lastTs).getHours() : -1
  if (h.focusSegments.some((f) => f.minutes >= 90)) tipItems.push({ label: '健康', value: '出现超过 90 分钟的连续专注段，建议设置定时休息' })
  if (lastHour >= 23) tipItems.push({ label: '作息', value: '今天活跃到深夜（23 点后仍有记录），注意休息' })
  if (h.sensitiveCount > 0) tipItems.push({ label: '隐私', value: `今天检测到 ${h.sensitiveCount} 次敏感内容（已脱敏），建议清理剪贴板历史` })
  if (h.errorCount >= 3) tipItems.push({ label: '技术', value: `系统日志出现 ${h.errorCount} 条错误/警告，建议在事件查看器中确认来源` })
  if (h.eventCount === 0) tipItems.push({ label: '状态', value: '今天未采集到事件：可能处于关闭、暂停或刚启用状态' })
  if (tipItems.length === 0) tipItems.push({ label: '状态', value: '一切正常，无特别提示' })

  // ---- 本地模型增强（可选）：只发送脱敏统计聚合，失败静默回退规则版 ----
  try {
    const raw = await aiDailyInsight({
      day,
      oneLinerRule: oneLiner,
      knowRule: knowText.slice(0, 200),
      topApps: h.topApps.slice(0, 4).map((a) => `${prettyAppName(a.app)} ${fmtMin(a.minutes)}`).join('、'),
      topics: h.topics.slice(0, 4).map((t) => `${t.topic}×${t.count}`).join('、'),
      focusMin: usage.total.focus,
      activeMin: usage.total.active,
      switchCount: usage.total.switches,
      errorCount: h.errorCount,
      hotFiles: h.hotFiles.slice(0, 3).map((f) => `${shortNameOf(f.name)} 改${f.count}次`).join('、'),
      domains: h.topDomains.slice(0, 3).map((d) => `${d.domain} ${d.count}次`).join('、'),
      planToday: (getPlan(day)?.slots ?? []).map((s) => `${s.start} ${s.title}`).join('；'),
      screen: screens.join(' | '),
      doneTasks: doneList.slice(0, 3).map((t) => t.title).join('、'),
      taskDone: doneList.length
    })
    const parsed = raw ? parseInsight(raw) : null
    if (parsed) {
      oneLiner = parsed.oneLiner
      knowText = parsed.knowText
      // AI 建议前置合入「提示与建议」段
      for (const t of parsed.tips) tipItems.unshift({ label: t, value: '✦ AI 建议' })
      audit('ai:applied', { day })
    }
  } catch { /* AI 增强失败不影响报告 */ }

  // ---- 外部热点 ----
  const hotspotSection: ReportSection = {
    key: 'hotspots',
    title: '外部时政+科技热点概述',
    type: 'hotspots',
    items: (hotspots?.items ?? []).slice(0, 10).map((it) => ({
      label: it.title,
      value: `${it.source} · ${it.sourceKind === 'politics' ? '时政' : it.sourceKind === 'tech' ? '科技' : '综合'}`,
      sub: `${it.summary}${it.heat ? `（热度 ${formatHeat(it.heat)}）` : ''}`,
      ts: it.fetchedAt
    })),
    text: hotspots ? undefined : '今日外部热点尚未抓取（可在「资讯与搜索」手动刷新）。'
  }

  // ---- 数据来源与隐私说明 ----
  const enabledCats = (CATEGORY_ORDER.filter((k) => getConfig().categories[k].enabled) as CategoryKey[])
    .map((k) => CATEGORY_META[k].name)
  const privacyText = [
    `数据来源：${enabledCats.length ? enabledCats.join('、') : '（未启用任何采集）'}`,
    '全部采集与处理在本机完成，不上传云端；外部热点仅抓取公开接口的标题/链接。',
    `原始日志将于次日 ${getConfig().cleanupTime} 清理，本报告仅保留脱敏摘要。`,
    '敏感模式（密码/令牌/身份证/银行卡/手机号）已自动脱敏；可在设置中查看审计日志。'
  ].join('\n')

  // ---- 工作任务 + 明日计划（规则建议）----
  const openTasks = tasksFor(day).filter((t) => t.status === 'open')
  const taskItems: ReportSection['items'] = openTasks.map((t) => ({
    label: t.title,
    value: t.source === 'auto' ? '提炼' : t.source === 'zhiyuan' ? '学伴' : '手动',
    sub: t.status === 'open' ? '' : '已完成'
  }))
  const nextDate = new Date(day + 'T12:00:00')
  nextDate.setDate(nextDate.getDate() + 1)
  const nextDay = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-${String(nextDate.getDate()).padStart(2, '0')}`
  const nextPlan = buildPlan(nextDay)
  await seedNextDayTasks(day)
  const planItems: ReportSection['items'] = nextPlan.slots.map((s) => ({
    label: `${s.start}–${s.end}`,
    value: '',
    sub: [s.title, s.detail, s.steps?.length ? `步骤：${s.steps.join(' → ')}` : ''].filter(Boolean).join(' · ')
  }))

  // ---- 学习任务（L1：知源学伴下发）----
  const zyTasks = tasksFor(day).filter((t) => t.source === 'zhiyuan')
  const zyDone = zyTasks.filter((t) => t.status === 'done')
  const zyMinutes = zyDone.reduce((sum, t) => sum + (t.evidenceMinutes ?? 0), 0)
  const studyItems: ReportSection['items'] = zyTasks.map((t) => ({
    label: t.title,
    value: t.status === 'done'
      ? `已完成${t.evidenceMinutes ? ` · 证据 ${t.evidenceMinutes} 分钟` : ''}`
      : t.status === 'dismissed' ? '已忽略' : '进行中',
    sub: t.subject ? `知源学伴 · ${t.subject}` : '知源学伴'
  }))
  const studySection: ReportSection = {
    key: 'study',
    title: '学习任务（知源学伴）',
    type: 'list',
    items: studyItems,
    text: zyTasks.length === 0
      ? '今天没有学伴任务。可在私人助理中连接知源学伴，选择要安排的学习计划。'
      : `完成 ${zyDone.length}/${zyTasks.length} 项${zyMinutes > 0 ? `，有效证据合计 ${zyMinutes} 分钟` : ''}。学习证据与手动确认的计划进度分开统计。`
  }

  // ---- 能耗（轻能管家内核）----
  // 只有当天真有采样时才出这一段，缺采样不留空标题
  const energySection = (d: string): ReportSection[] => {
    let agg: ReturnType<typeof aggregateEnergy>
    try {
      agg = aggregateEnergy(d, null)
    } catch {
      return []
    }
    if (!agg.samples || !agg.peakW) return []
    const items: ReportSection['items'] = [
      { label: '今日累计耗电', value: `${agg.whTotal.toFixed(2)} Wh` },
      { label: '平均 / 峰值功率', value: `${agg.avgW.toFixed(1)} / ${agg.peakW.toFixed(1)} W` },
      ...agg.topApps.map((a) => ({ label: `耗电应用：${a.name}`, value: `${a.wh.toFixed(2)} Wh` }))
    ]
    return [
      {
        key: 'energy',
        title: '能耗与功率',
        type: 'list',
        items,
        text: '轻能管家优先使用电池放电实测，其他时段可能含估算。应用能耗按 CPU 用量分摊。无有效读数的时段不累计。'
      }
    ]
  }

  // ---- 电脑状态（系统情报站）----
  // 和能耗共用「系统观测」开关：关着就不拉 Python、不留空标题
  const intelSection = async (): Promise<ReportSection[]> => {
    if (!getConfig().energy?.enabled) return []
    let brief: IntelBrief | null = null
    try {
      brief = await readIntelBrief({ days: 7 })
    } catch {
      return []
    }
    if (!brief) return []
    const items: NonNullable<ReportSection['items']> = []
    items.push({
      label: '上次系统体检',
      value: brief.collectedAt ? brief.collectedAt.replace('T', ' ') : '还没采集过'
    })
    const bad = brief.findings.filter((f) => f.severity === 'danger' || f.severity === 'warn')
    for (const f of (bad.length ? bad : brief.findings).slice(0, 5)) {
      items.push({
        label: f.title,
        value: f.severity === 'danger' ? '需处理' : f.severity === 'warn' ? '注意' : '说明'
      })
    }
    if (brief.battery?.healthPct !== undefined) {
      items.push({
        label: '电池',
        value: `${brief.battery.healthPct}% 健康${brief.battery.cycles !== undefined ? ` · 循环 ${brief.battery.cycles} 次` : ''}`
      })
    }
    const tight = brief.volumes
      .filter((v) => v.freePct !== undefined)
      .sort((a, b) => (a.freePct ?? 0) - (b.freePct ?? 0))[0]
    if (tight) {
      items.push({
        label: `${tight.letter ?? '?'}: 剩余空间`,
        value: `${tight.freeGb ?? '?'} GB（${tight.freePct ?? '?'}% 空）`
      })
    }
    if (brief.counts.wardenFired > 0) {
      items.push({ label: '守夜提醒（近 7 天）', value: `${brief.counts.wardenFired} 次越界` })
    }
    return [
      {
        key: 'intel',
        title: '电脑状态',
        type: 'list',
        items,
        text: `系统情报站只读采集：${brief.counts.danger} 项需处理、${brief.counts.warn} 项注意。`
          + '蓝屏、磁盘错误、电池衰减、守夜越界都来自 Windows 自己的记录，不含任何个人文件内容，也不外传。'
      }
    ]
  }

  const sections: ReportSection[] = [
    {key:'guidance',title:'当日观察与下一步',type:'list',items:guidanceLines(usage).map(label=>({label}))},
    { key: 'comparison', title: '与前一天对比', type: 'list', items: comparisonLines(usage).map(label => ({ label })) },
    { key: 'top', title: '重点事项 Top 5', type: 'list', items: top5 },    { key: 'timeline', title: '活动时间线', type: 'timeline', items: timelineItems },
    { key: 'sources', title: '分来源摘要', type: 'kv', items: kvItems },
    {
      key: 'usage',
      title: '电脑使用热点',
      type: 'list',
      items: [
        ...usage.total.apps.slice(0, 5).map((a) => ({ label: `高频应用：${a.app}`, value: fmtMin(a.minutes), sub: appDiff(usage, a.app) })),
        ...h.hotFiles.slice(0, 3).map((f) => ({ label: `反复修改：${f.name}`, value: `${f.count} 次` })),
        { label: '应用切换', value: usage.recorded ? `${usage.total.switches} 次` : '暂无记录' },
        { label: '系统异常', value: `${h.errorCount} 条` }
      ]
    },
    ...energySection(day),
    ...(await intelSection()),
    { key: 'know', title: '对主人的认识', type: 'text', text: knowText },
    { key: 'tips', title: '提示与建议', type: 'list', items: tipItems },
    { key: 'tasks', title: '工作任务', type: 'list', items: taskItems, text: taskItems.length === 0 ? '今天没有未完成的任务记录（可在今日概览的「任务」页签手动添加或从活动提炼）。' : undefined },
    studySection,
    { key: 'plan', title: `明日计划（${nextDay}）`, type: 'list', items: planItems, text: '按你的活跃节奏推断分配，非强制日程；可在今日概览的「计划」页签重新生成。' },
    hotspotSection,
    { key: 'privacy', title: '数据来源与隐私说明', type: 'text', text: privacyText }
  ]

  const report: ReportData = { day, createdAt: Date.now(), oneLiner, sections, md: '' }
  const measured = usage.slots[0].current
  if (measured && !measured.legacy) {
    const {active,focus,switches,hours,apps} = measured
    report.usageSnapshot = {version:1, day:{active,focus,switches,hours,apps,segments:measured.segments}, tasks:usage.tasks}
  }
  report.md = renderMd(report)
  saveReport(report)
  audit('report:generate', { day, events: h.eventCount })
  return report
}

function formatHeat(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`
  return String(n)
}

export function renderMd(r: ReportData): string {
  const out: string[] = []
  out.push(`# 今日镜日报 · ${r.day}`)
  out.push('')
  out.push(`> ${r.oneLiner}`)
  out.push('')
  for (const s of r.sections) {
    out.push(`## ${s.title}`)
    out.push('')
    if (s.type === 'text') {
      out.push(s.text ?? '')
    } else if (s.items) {
      for (const it of s.items) {
        const bits = [it.label, it.value, it.sub].filter(Boolean).join(' — ')
        out.push(`- ${bits}`)
      }
    }
    out.push('')
  }
  out.push(`---`)
  out.push(`生成时间：${new Date(r.createdAt).toLocaleString('zh-CN')} · 今日镜（本机处理，不上传云端）`)
  return out.join('\n')
}

// ---------- 极简 Markdown → HTML（导出 PDF 用） ----------
function mdToHtml(md: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const bold = (s: string) => s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  const lines = md.split('\n')
  const out: string[] = []
  let inList = false
  const closeList = () => {
    if (inList) {
      out.push('</ul>')
      inList = false
    }
  }
  for (const line of lines) {
    const l = bold(esc(line))
    if (/^#\s/.test(line)) {
      closeList()
      out.push(`<h1>${esc(line.slice(2))}</h1>`)
    } else if (/^##\s/.test(line)) {
      closeList()
      out.push(`<h2>${esc(line.slice(3))}</h2>`)
    } else if (/^>\s?/.test(line)) {
      closeList()
      out.push(`<blockquote>${l.replace(/^&gt;\s?/, '')}</blockquote>`)
    } else if (/^-\s/.test(line)) {
      if (!inList) {
        out.push('<ul>')
        inList = true
      }
      out.push(`<li>${l.slice(2)}</li>`)
    } else if (!line.trim()) {
      closeList()
    } else if (/^---$/.test(line.trim())) {
      closeList()
      out.push('<hr/>')
    } else {
      closeList()
      out.push(`<p>${l}</p>`)
    }
  }
  closeList()
  return out.join('\n')
}

// ---------- 导出 ----------

function exportDir(): string {
  const cfg = getConfig()
  const dir = cfg.exportDir && cfg.exportDir.trim()
    ? cfg.exportDir.trim()
    : path.join(app.getPath('userData'), 'exports')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export async function exportReportMd(day: string, md: string): Promise<string> {
  const file = path.join(exportDir(), `今日镜日报-${day}.md`)
  fs.writeFileSync(file, md, 'utf8')
  audit('report:export', { day, format: 'md', file })
  return file
}

function dailyChart(t?:import('../../../shared/types').UsageDay){
  if(!t?.active||t.legacy||t.hours.length!==24)return ''
  const bars=t.hours.map((v,h)=>{
    const n=Number.isFinite(v)?Math.min(60,Math.max(0,Math.round(v!))):0
    return '<div style="flex:1;text-align:center"><div style="height:102px;display:flex;flex-direction:column;justify-content:end;align-items:center">'+
      (n?n:'')+'<i style="display:block;background:#208274;width:65%;height:'+n*1.3+'px"></i></div>'+
      '<div style="border-top:1px solid #abc">'+(h%3===0?h+'时':'')+'</div></div>'
  }).join('')
  const focus=Math.round(100*t.focus/t.active)
  return '<div style="break-inside:avoid"><h2>分时活跃（分钟） · 专注占比 '+focus+'%</h2>'+
    '<div style="display:flex;font-size:10px">'+bars+'</div></div>'
}

export async function exportReportPdf(day: string, md: string, weekly = false, snapshot?:import('../../../shared/types').UsageDay): Promise<string> {
  const body=mdToHtml(md)
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    body{font-family:"Microsoft YaHei","Segoe UI",sans-serif;padding:42px;color:#1a2233;line-height:1.7}
    h1{font-size:22px;color:#0f2b4d}h2{font-size:16px;color:#12406b;border-bottom:1px solid #d9e2ef;padding-bottom:4px;margin-top:22px}
    blockquote{margin:0;padding:8px 14px;background:#f2f6fb;border-left:3px solid #5b8dd9;color:#33506e}
    li{margin:3px 0}hr{border:none;border-top:1px solid #e3e9f2;margin:18px 0}
  </style></head><body>${body.replace('</h1>',()=>'</h1>'+dailyChart(snapshot))}</body></html>`
  const win = new BrowserWindow({ show: false })
  try {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    const pdf = await win.webContents.printToPDF({ printBackground: true, pageSize: 'A4' })
    const file = path.join(exportDir(), `今日镜${weekly ? '周报' : '日报'}-${day}.pdf`)
    fs.writeFileSync(file, pdf)
    audit('report:export', { day, format: 'pdf', file })
    return file
  } finally {
    try { win.destroy() } catch { /* 忽略 */ }
  }
}

export function reportExists(day: string): boolean {
  return hasReport(day)
}

// 周一至周日，未结束的周只比较截至当前时刻的对应日期。
export async function generateWeeklyReport(day = todayStr(), format: 'md' | 'pdf' = 'md'): Promise<{ file: string; lines: string[] }> {
  const r = usageReport(day, 'week')
  if (!r.recorded && !r.tasks.total && !r.energy) throw new Error('该周还没有活动、任务或能耗记录')
  const weekStart = r.start
  const { active: totalActive, focus: totalFocus, switches: totalSwitch } = r.total
  const topApps = r.total.apps.slice(0, 5).map(a => [usageAppName(a.app), a.minutes] as const)
  const topicAgg = new Map<string, number>()
  for (const d of currentProfile()?.days ?? []) {
    if (d.date < r.start || d.date > r.until) continue
    for (const t of d.topTopics) topicAgg.set(t.topic, (topicAgg.get(t.topic) ?? 0) + t.count)
  }
  const topTopics = [...topicAgg].sort((a,b) => b[1] - a[1]).slice(0,5)
  // 本周观察（可选本地模型；失败静默回退）
  let aiObs = ''
  if (!r.total.legacy) try {
    const raw = await aiDailyInsight({
      day: `本周（${weekStart} 起）`,
      oneLinerRule: `活跃 ${fmtMin(totalActive)}、专注 ${fmtMin(totalFocus)}、切换 ${totalSwitch} 次`,
      knowRule: '',
      topApps: topApps.map(([a, m]) => `${a} ${fmtMin(m)}`).join('、'),
      topics: topTopics.map(([t, c]) => `${t} ${c}次`).join('、'),
      focusMin: totalFocus,
      activeMin: totalActive,
      switchCount: totalSwitch,
      errorCount: 0
    })
    const parsed = raw ? parseInsight(raw) : null
    if (parsed) aiObs = parsed.knowText.replace('（由本地模型生成·基于脱敏摘要推断）', '（本地模型·基于脱敏摘要推断）').trim()
  } catch { /* 回退 */ }


  const lines = comparisonLines(r)
  const study=r.slots.filter(s=>s.date<=r.until).flatMap(s=>tasksFor(s.date)).filter(t=>t.source==='zhiyuan'&&t.status!=='dismissed')
  const confirmed=study.filter(t=>t.evidenceSentAt).length
  const studyDone=study.filter(t=>t.status==='done').length
  const md = [
    '# 今日镜周报 · ' + r.start + ' 至 ' + r.end,
    '', '> ' + lines[0], '', '## 与上周同期对比', '',
    ...lines.slice(1).map(line => '- ' + line),
    '', '## 下一步建议', '', ...guidanceLines(r).map(line=>'- '+line),
    ...(r.insights.length ? ['', '## 本周回顾', '', ...r.insights.map(line => '- ' + line)] : []),
    ...(study.length?['','## 知源学伴 · 本周学习','',
      '本机完成 '+studyDone+' / '+study.length+' 项，学伴已确认 '+confirmed+' 项。',
      ...study.map(t=>'- '+t.day+' · '+t.title+' · '+(t.evidenceSentAt?'已同步':t.status==='done'?'本机已完成':'待复习'))]:[]),
    '', '## 每日节奏', '',
    ...r.slots.map(({date, current, prior}) => {
      const prefix = '- ' + date + '  '
      if (!current) return prefix + (date > r.until ? '尚未到来' : '无记录')
      const diff = prior && !!current.legacy === !!prior.legacy ? ' · 比上周同日' + change(current.active, prior.active) : ''
      if (current.legacy) return prefix + '旧档案估算活跃 ' + duration(current.active) +
        (current.focus ? ' · 已知专注 ' + duration(current.focus) : '') + diff
      return prefix + '活跃 ' + duration(current.active) + ' · 专注 ' + duration(current.focus) + diff
    }),
    '', '## 常用应用', '',
    ...r.total.apps.slice(0, 5).map(a => '- ' + usageAppName(a.app) + ' · ' + duration(a.minutes) + ' · ' + appDiff(r, a.app)),
    ...(!topApps.length ? ['无应用用时记录'] : []),
    ...(topTopics.length ? ['', '## 浏览主题', '', ...topTopics.map(([topic,n]) => '- ' + topic + ' · ' + n + ' 次')] : []),
    ...(aiObs ? ['', '## 本周观察（本地模型）', '', aiObs] : []),
    '', '---', '专注按同一应用连续使用至少 25 分钟统计。缺少记录的日期不计入均值和差值。',
    '生成于 ' + new Date().toLocaleString('zh-CN') + ' · 今日镜'
  ].join('\n')
  const file = format === 'pdf' ? await exportReportPdf(weekStart, md, true) : path.join(exportDir(), '今日镜周报-' + weekStart + '.md')
  if (format === 'md') fs.writeFileSync(file, md, 'utf8')
  audit('weekly:generate', {file, days: r.recorded})
  return { file, lines: lines.slice(0,4) }
}
