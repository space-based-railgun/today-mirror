// 本地模型（Ollama）可选增强：日报总结 + 驾驶舱「问今日镜」对话。
// 边界：提示词只包含脱敏统计聚合（应用/分钟/主题计数），不含任何原始内容；全程本机 127.0.0.1。
import type { ChatTurn } from '../../../shared/types'
import { getConfig, todayStr } from './config'
import { dayBounds, } from './time'
import { getRawEventsRange, getPlan, openTaskTitles, saveChat, listTasks } from './store'
import { computeHighlights } from './highlights'
import { usageReport } from './usage'
import { inactive } from './activity'
import { currentProfile } from './profile'
import { audit } from './audit'

const OLLAMA = 'http://127.0.0.1:11434'

function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export interface Range {
  kind: 'day' | 'week'
  day: string
}

/** 从问题解析时间范围：昨天/本周等；默认今天 */
export function parseRange(query: string, today = todayStr()): Range {
  if (/昨天|昨日/.test(query)) {
    const d = new Date(today + 'T12:00:00')
    d.setDate(d.getDate() - 1)
    return { kind: 'day', day: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
  }
  if (/本周|这周|这一周|上周|最近一周|近一周|最近7|近7/.test(query)) return { kind: 'week', day: today }
  return { kind: 'day', day: today }
}

function dayStrOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 组装脱敏上下文（支持单日 / 近一周两种范围） */
export function buildContextBlock(range: Range): string {
  if (range.kind === 'week') {
    const parts: string[] = []
    const profile = currentProfile()
    const days = (profile?.days ?? []).filter(d=>d.activityVersion === 1).slice(-7)
    const totalActive = days.reduce((s, d) => s + d.activeMinutes, 0)
    const totalFocus = days.reduce((s, d) => s + d.focusMinutes, 0)
    const totalSwitch = days.reduce((s, d) => s + d.switchCount, 0)
    parts.push(`本周（近 ${days.length} 天）统计：活跃合计 ${totalActive} 分钟，专注合计 ${totalFocus} 分钟，应用切换 ${totalSwitch} 次`)
    parts.push(`每日节奏：${days.map((d) => `${d.date.slice(5)} 活跃${d.activeMinutes}分/专注${d.focusMinutes}分`).join('；') || '无'}`)
    const appAgg = new Map<string, number>()
    const topicAgg = new Map<string, number>()
    for (const d of days) {
      for (const a of d.topApps) appAgg.set(a.app, (appAgg.get(a.app) ?? 0) + a.minutes)
      for (const t of d.topTopics) topicAgg.set(t.topic, (topicAgg.get(t.topic) ?? 0) + t.count)
    }
    parts.push(`应用合计：${[...appAgg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([a, m]) => `${a} ${m}分钟`).join('、') || '无'}`)
    parts.push(`主题合计：${[...topicAgg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, c]) => `${t} ${c}次`).join('、') || '无'}`)
    let done = 0
    let totalTasks = 0
    for (const d of days) {
      for (const t of listTasks(d.date, true)) {
        if (t.status === 'dismissed') continue
        totalTasks++
        if (t.status === 'done') done++
      }
    }
    parts.push(`本周任务：完成 ${done}/${totalTasks}`)
    const plan = getPlan(range.day)
    if (plan?.slots?.length) parts.push(`今日计划：${plan.slots.map((s) => `${s.start} ${s.title}`).join('；')}`)
    parts.push(currentProfile()?.insights?.length ? `画像洞察：${currentProfile()!.insights.slice(0, 3).join('；')}` : '')
    return parts.filter(Boolean).join('\n')
  }
  const [from, to] = dayBounds(range.day)
  const all = getRawEventsRange(range.day, from, to)
  const h = computeHighlights(all)
  const usage = usageReport(range.day, 'day')
  const rows = all.filter(r => r.source !== 'app' || !inactive(r))
  const recent = rows
    .slice(-16)
    .reverse()
    .map((r) => `${hhmm(r.ts)} ${r.app} ${r.summary.slice(0, 36)}`)
  const screenRecent = rows
    .filter((r) => r.source === 'screen')
    .slice(-6)
    .map((r) => r.summary.slice(0, 50))
  const parts: string[] = [
    `${range.day} 统计：${!usage.recorded ? "缺少用时记录" : usage.total.legacy ? "旧档案估算活跃 " + usage.total.active + " 分钟" : "活跃约 " + usage.total.active + " 分钟，应用切换 " + usage.total.switches + " 次"}，系统错误 ${h.errorCount} 条`,
    `应用时长：${usage.total.apps.slice(0, 5).map((a) => `${a.app} ${a.minutes}分钟`).join('、') || '无'}`,
    `浏览主题：${h.topics.filter((t) => t.topic !== '其他').slice(0, 4).map((t) => `${t.topic} ${t.count}次`).join('、') || '无'}`,
    `专注段：${h.focusSegments.slice(0, 2).map((f) => `${f.app} ${f.minutes}分钟`).join('、') || '无'}`,
    `屏幕要点：${screenRecent.join(' ｜ ') || '无'}`,
    `未完成任务：${openTaskTitles(range.day).join('；') || '无'}`,
    getPlan(range.day) ? `今日计划：${(getPlan(range.day) as { slots: Array<{ start: string; title: string }> }).slots.map((s) => `${s.start} ${s.title}`).join('；')}` : '今日计划：未生成',
    `最近动态：${recent.join(' ｜ ') || '无'}`,
    currentProfile()?.insights?.length ? `画像洞察：${(currentProfile() as { insights: string[] }).insights.slice(0, 3).join('；')}` : ''
  ]
  return parts.filter(Boolean).join('\n')
}

const chatControllers = new Map<string, AbortController>()

export function abortChat(requestId: string): void {
  chatControllers.get(requestId)?.abort()
}

export interface StreamSend {
  (payload: { delta?: string; answer?: string; ok?: boolean }): void
}

/** 主人身份卡（用户在设置中主动自述）：拼装进提示词；空卡返回空串 */
function identityBlock(): string {
  const id = getConfig().identity
  if (!id) return ''
  const parts: string[] = []
  if (id.role?.trim()) parts.push(`身份：${id.role.trim().slice(0, 40)}`)
  if (id.goals?.length) parts.push(`当前目标：${id.goals.slice(0, 6).join('、').slice(0, 80)}`)
  if (id.schedule?.trim()) parts.push(`作息偏好：${id.schedule.trim().slice(0, 60)}`)
  if (id.notes?.trim()) parts.push(`其它背景：${id.notes.trim().slice(0, 100)}`)
  if (parts.length === 0) return ''
  return `\n【主人自述身份（用户在设置中主动填写，可放心引用）】\n- ${parts.join('\n- ')}\n`
}

/** 称呼规则：身份卡填了昵称就称主人，否则保持第二人称「你」 */
function addressRule(): string {
  const nick = getConfig().identity?.nickname?.trim()
  return nick ? `称呼主人「${nick.slice(0, 20)}」（开头或自然称呼处）` : '用第二人称"你"称呼主人'
}

/** 问答（流式）：本地模型 + 范围感知上下文；增量经 send 推送，结束后保存到 chats 表 */
export async function chatAskStream(opts: { requestId: string; query: string; history: ChatTurn[]; send: StreamSend }): Promise<void> {
  const q = opts.query.trim().slice(0, 200)
  if (!q) {
    opts.send({ answer: '请输入问题。', ok: false })
    return
  }
  const cfg = getConfig()
  if (!cfg.ai?.enabled || !cfg.ai.model) {
    opts.send({ answer: '未启用本地模型：去「设置 → 常规 → Ollama 本地模型」打开开关并填模型名后重试。', ok: false })
    return
  }
  const range = parseRange(q)
  const context = buildContextBlock(range)
  const scopeLabel = range.kind === 'week' ? '近一周' : range.day
  const messages: Array<{ role: string; content: string }> = [
    {
      role: 'system',
      content: `你是「今日镜」的本地助理，像一位友好的教练，${addressRule()}，回答时给予肯定和鼓励。用户的问题是关于「${scopeLabel}」的活动，只基于下方上下文回答；上下文没有的信息就明确说不知道，不要编造；回答用简洁大白话（不超过 150 字），避免技术术语。${identityBlock()}上下文：\n${context}`
    },
    ...opts.history.slice(-6).map((h) => ({ role: h.role as string, content: h.content })),
    { role: 'user', content: q }
  ]
  const controller = new AbortController()
  chatControllers.set(opts.requestId, controller)
  audit('chat:ask', { q: q.slice(0, 40), range: range.kind })
  let acc = ''
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: cfg.ai.model, messages, stream: true, options: { temperature: 0.4, num_predict: 300 } }),
      signal: controller.signal
    })
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`)
    const decoder = new TextDecoder()
    let buf = ''
    for await (const chunk of res.body) {
      buf += decoder.decode(chunk, { stream: true })
      const lines = buf.split('\n')
      buf = lines.pop() ?? ''
      for (const line of lines) {
        const t = line.trim()
        if (!t) continue
        try {
          const j = JSON.parse(t) as { message?: { content?: string } }
          const delta = j.message?.content ?? ''
          if (delta) {
            acc += delta
            opts.send({ delta })
          }
        } catch { /* 跳过半行 */ }
      }
    }
    if (!acc.trim()) throw new Error('empty response')
    saveChat(q, acc)
    opts.send({ answer: acc, ok: true })
  } catch (e) {
    const aborted = controller.signal.aborted
    if (aborted) {
      if (acc.trim()) saveChat(q, acc)
      opts.send({ answer: acc ? `${acc}\n（已停止）` : '已停止。', ok: true })
    } else {
      const cause = (e as Error).cause as { code?: string } | undefined
      const msg = String(cause?.code ?? (e as Error).message ?? e).slice(0, 100)
      audit('chat:fail', { q: q.slice(0, 40), error: msg })
      opts.send({ answer: `本地模型无响应：${msg}。请确认 Ollama 正在运行。`, ok: false })
    }
  } finally {
    chatControllers.delete(opts.requestId)
  }
}

export interface OllamaStatus {
  ok: boolean
  models: string[]
  error?: string
}

export async function ollamaStatus(): Promise<OllamaStatus> {
  try {
    const res = await fetch(`${OLLAMA}/api/tags`, { signal: AbortSignal.timeout(3000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as { models?: Array<{ name: string }> }
    return { ok: true, models: (json.models ?? []).map((m) => m.name) }
  } catch (e) {
    const cause = (e as Error).cause as { code?: string } | undefined
    return { ok: false, models: [], error: String(cause?.code ?? (e as Error).message ?? e).slice(0, 80) }
  }
}

/** 进程名 → 友好显示名（与渲染端 stats.ts 保持一致） */
const APP_NAMES: Record<string, string> = {
  msedge: 'Edge 浏览器',
  chrome: 'Chrome 浏览器',
  explorer: '资源管理器',
  electron: 'Electron',
  weixin: '微信',
  wechat: '微信',
  wps: 'WPS',
  qq: 'QQ',
  code: 'VS Code',
  baidunetdiskimageviewer: '百度网盘'
}

function prettyAppName(app: string): string {
  return APP_NAMES[app.toLowerCase()] ?? app
}

export { prettyAppName }

/** 生成日报增强文本（三段式：总结/观察/建议）；失败返回 null（调用方回退规则版） */
export async function aiDailyInsight(facts: {
  day: string
  oneLinerRule: string
  knowRule: string
  topApps: string
  topics: string
  focusMin: number
  activeMin: number
  switchCount: number
  errorCount: number
  hotFiles?: string
  domains?: string
  planToday?: string
  screen?: string
  doneTasks?: string
  taskDone?: number
}): Promise<string | null> {
  const cfg = getConfig()
  if (!cfg.ai?.enabled || !cfg.ai.model) return null
  const prompt = `你是「今日镜」的本地助理，像一位为用户加油的教练兼好友。${addressRule()}。以下是你观察到的主人 ${facts.day} 的电脑活动脱敏统计（不含任何原文内容）：
- 活跃约 ${facts.activeMin} 分钟，应用切换 ${facts.switchCount} 次
- 应用使用时长：${facts.topApps}
- 反复修改的文件：${facts.hotFiles || '无'}
- 常去的网站：${facts.domains || '无'}
- 主题分布：${facts.topics || '（无浏览数据）'}
- 专注合计 ${facts.focusMin} 分钟，系统错误 ${facts.errorCount} 条
- 今日完成的任务：${facts.doneTasks || '无'}
- 今日计划：${facts.planToday || '无'}
- 屏幕内容摘要（OCR 识别，可能含识别误差）：${facts.screen || '无'}
${identityBlock()}
请严格输出三段，第一段和第二段之间用一行 "===观察===" 分隔，第二段和第三段之间用一行 "===建议===" 分隔：
第一段「今日战绩」：2-3 句话（总共不超过 90 字）。开头 ${addressRule()}，像教练复盘一样，点名具体的文件名/应用名/主题，把重点放在"完成了什么、推进了什么、坚持了什么"上——哪怕是小进展也要给出真诚的肯定；绝对不要出现"用户"两个字，不要流水账式罗列。
第二段「观察」：2-3 条，每条一行、以 - 开头（每条不超过 40 字）：今天值得注意的模式，先说做得好的，再温和指出可以更好的（如被打断、深夜活跃）；不用专业术语；身份卡里有目标/作息时，观察要贴合这些背景。
第三段「建议」：2-3 条，每条一行、以 - 开头（每条不超过 40 字）：明天可以具体做的事，指向具体的文件名/应用名/时间段；如果某个文件反复修改，就建议收尾或提交它；建议要照顾身份卡里的目标与作息。
只输出这三段内容，不要其他说明。`

  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.ai.model,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        options: { temperature: 0.4, num_predict: 380 }
      }),
      signal: AbortSignal.timeout(120000)
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as { message?: { content?: string } }
    const text = (json.message?.content ?? '').trim()
    if (!text) throw new Error('empty response')
    audit('ai:insight', { model: cfg.ai.model, len: text.length })
    return text
  } catch (e) {
    audit('ai:fail', { model: cfg.ai.model, error: String((e as Error).message ?? e).slice(0, 100) })
    return null
  }
}

/** 懒人智能：从任务池里挑出今天最值得做的 3 件（AI 排序；失败回退前 3 条） */
export async function aiPickTop3(
  day: string,
  openTasks: Array<{ id: number; title: string; source: string }>,
  facts: { hotFiles: string; topics: string; recent: string }
): Promise<Array<{ id: number; title: string; source: string }>> {
  if (openTasks.length <= 3) return openTasks
  const cfg = getConfig()
  if (!cfg.ai?.enabled || !cfg.ai.model) return openTasks.slice(0, 3)
  const listText = openTasks.map((t, i) => `${i + 1}. ${t.title}（${t.source === 'auto' ? '从活动提炼' : t.source === 'zhiyuan' ? '学伴下发' : '手动添加'}）`).join('\n')
  const goals = (getConfig().identity?.goals ?? []).filter(Boolean)
  const prompt = `你是「今日镜」的本地助理。主人是个不想整理任务的人，任务池里堆了一堆，请从下面 ${openTasks.length} 条任务中挑出今天最值得做的 3 条。
挑选标准：反复修改中的文件相关任务优先；${goals.length ? `与主人目标（${goals.slice(0, 4).join('、')}）相关的优先；` : ''}具体可完成的优先；与近期活动相关的优先；明显过时的靠后。
任务列表：
${listText}
近期活动参考：${facts.recent || '无'}；热点文件：${facts.hotFiles || '无'}
只输出 3 条任务的原文（每行一条，以 - 开头），不要改动文字，不要其他内容。`
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.ai.model,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        options: { temperature: 0.3, num_predict: 160 }
      }),
      signal: AbortSignal.timeout(60000)
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as { message?: { content?: string } }
    const pickedTitles = (json.message?.content ?? '')
      .split('\n')
      .map((l) => l.trim().replace(/^[-·•\d+.、\s]+/, '').trim())
    const picked: Array<{ id: number; title: string; source: string }> = []
    for (const pt of pickedTitles) {
      const match = openTasks.find((t) => t.title === pt || t.title.toLowerCase().includes(pt.toLowerCase()))
      if (match && !picked.some((p) => p.id === match.id)) picked.push({ id: match.id, title: match.title, source: match.source })
      if (picked.length >= 3) break
    }
    audit('ai:top3', { day, picked: picked.length })
    if (picked.length === 3) return picked
    // AI 没挑满就用原有顺序补齐
    const rest = openTasks.filter((t) => !picked.some((p) => p.id === t.id))
    return [...picked, ...rest].slice(0, 3)
  } catch (e) {
    audit('ai:top3-fail', { error: String((e as Error).message ?? e).slice(0, 80) })
    return openTasks.slice(0, 3)
  }
}

export interface ExtractedTask {
  title: string
  /** 细化说明：为什么现在做 / 具体怎么做（可空） */
  detail?: string
}

/** 从当日活动统计提炼任务建议（AI 优先，产出标题+细化说明；失败返回空数组走规则兜底） */
export async function aiExtractTasks(facts: {
  day: string
  topApps: string
  hotFiles: string
  topics: string
  errorCount: number
  screen?: string
}): Promise<ExtractedTask[]> {
  const cfg = getConfig()
  if (!cfg.ai?.enabled || !cfg.ai.model) return []
  const prompt = `你是「今日镜」的本地任务提炼助手。根据主人 ${facts.day} 的电脑活动脱敏统计与屏幕内容摘要，提炼 3-5 条具体、可执行的任务建议。每条任务包含两个字段：title（不超过 30 字，具体可执行）和 detail（不超过 60 字，说明为什么现在做、具体从哪一步开始；没有实质补充就留空字符串）。
要求：中文；严格输出 JSON 数组，格式为 [{"title":"...","detail":"..."}]，不要 markdown 代码块、不要其他说明文字；必须具体（指向文件、页面主题或问题）；屏幕内容摘要来自 OCR 识别——常有错字、缺字和多余空格（如"监手"实为"监控"），请结合上下文先理解真实含义再提炼"继续/完成/整理"类的任务；不要空话套话；不要编造上下文里没有的文件名；系统错误少于 3 条时不要生成排查类任务。
活动统计：
- 高频应用：${facts.topApps || '无'}
- 反复修改的文件：${facts.hotFiles || '无'}
- 浏览主题：${facts.topics || '无'}
- 系统错误：${facts.errorCount} 条
- 屏幕内容摘要（OCR 识别，可能含识别误差）：${facts.screen || '无'}
${identityBlock()}只输出 JSON 数组。`
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.ai.model,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        options: { temperature: 0.4, num_predict: 420 }
      }),
      signal: AbortSignal.timeout(60000)
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as { message?: { content?: string } }
    const text = (json.message?.content ?? '').trim()
    let list: ExtractedTask[] = []
    // 优先按 JSON 解析（容忍 ```json 包裹与前后杂文字）
    const m = text.match(/\[[\s\S]*\]/)
    if (m) {
      try {
        const arr = JSON.parse(m[0]) as Array<{ title?: unknown; detail?: unknown }>
        list = (Array.isArray(arr) ? arr : [])
          .map((x) => ({
            title: String(x?.title ?? '').trim(),
            detail: String(x?.detail ?? '').trim().slice(0, 80)
          }))
          .filter((x) => x.title.length >= 4 && x.title.length <= 40)
          .slice(0, 5)
      } catch { /* 落到行格式兜底 */ }
    }
    // 兜底：模型没按 JSON 输出，按旧「- 开头每行一条」格式降级（无 detail）
    if (list.length === 0) {
      list = text
        .split('\n')
        .map((l) => l.trim().replace(/^[-·•]\s*/, '').replace(/^\d+[.、]\s*/, ''))
        .filter((l) => l.length >= 4 && l.length <= 40)
        .slice(0, 5)
        .map((t) => ({ title: t }))
    }
    audit('ai:extract', { n: list.length, json: m ? 1 : 0 })
    return list
  } catch (e) {
    audit('ai:extract-fail', { error: String((e as Error).message ?? e).slice(0, 80) })
    return []
  }
}

export interface InsightResult {
  oneLiner: string
  knowText: string
  tips: string[]
}

/** 批量生成任务的执行步骤（一次调用产出全部；失败返回 null 由调用方用规则模板兜底） */
export async function aiTaskSteps(
  tasks: Array<{ id: number; title: string; estMinutes?: number; source: string; subject?: string }>
): Promise<Record<string, string[]> | null> {
  const cfg = getConfig()
  if (!cfg.ai?.enabled || !cfg.ai.model || tasks.length === 0) return null
  const listText = tasks
    .map((t) => `- id=${t.id}｜${t.source === 'zhiyuan' ? '学伴学习任务' : t.source === 'auto' ? '活动提炼任务' : '手动任务'}｜${t.title}${t.subject ? `｜科目 ${t.subject}` : ''}｜预估 ${t.estMinutes ?? 45} 分钟`)
    .join('\n')
  const prompt = `你是「今日镜」的本地任务教练。为下面每条任务生成 2-3 条执行步骤，每条步骤带分钟分配（各步分钟之和≈预估分钟）。
要求：中文；步骤要具体可动手（学习类：概念回顾/例题精做/变式自测；编码/文档类：回到现场/推进改动/保存收尾）；严格输出 JSON 对象，键是任务 id（字符串），值是步骤字符串数组，格式 {"78":["概念回顾 15分钟","例题精做 25分钟","变式自测 20分钟"]}；不要 markdown 代码块、不要其他说明。
任务列表：
${listText}
只输出 JSON 对象。`
  try {
    const res = await fetch(`${OLLAMA}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.ai.model,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        options: { temperature: 0.4, num_predict: 700 }
      }),
      signal: AbortSignal.timeout(90000)
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const json = (await res.json()) as { message?: { content?: string } }
    const text = (json.message?.content ?? '').trim()
    const m = text.match(/\{[\s\S]*\}/)
    if (!m) return null
    const parsed = JSON.parse(m[0]) as Record<string, unknown>
    const out: Record<string, string[]> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) {
        const steps = v.map((x) => String(x).trim()).filter((x) => x.length > 0 && x.length <= 60).slice(0, 3)
        if (steps.length >= 2) out[k] = steps
      }
    }
    audit('ai:task-steps', { n: Object.keys(out).length })
    return Object.keys(out).length > 0 ? out : null
  } catch (e) {
    audit('ai:task-steps-fail', { error: String((e as Error).message ?? e).slice(0, 80) })
    return null
  }
}

/** 解析模型输出为 { oneLiner, knowText, tips }。
 *  兼容：标准三段（===观察===/===建议===）；缺失分隔符时按行前缀（总结/观察/建议）容错解析 */
export function parseInsight(raw: string): InsightResult | null {
  const bullets = (s: string): string[] =>
    s
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => /^[-·•]/.test(l))
      .map((l) => '· ' + l.replace(/^[-·•]\s*/, ''))
  let oneLiner = ''
  let obs: string[] = []
  let tips: string[] = []

  const obsIdx = raw.indexOf('===观察===')
  const tipIdx = raw.indexOf('===建议===')
  if (obsIdx >= 0) {
    oneLiner = raw
      .slice(0, obsIdx)
      .trim()
      .replace(/^(一句话总结|今日总结|今日战绩|总结)[:：]\s*/, '')
      .replace(/^["']|["']$/g, '')
    const obsPart = tipIdx > obsIdx ? raw.slice(obsIdx + 9, tipIdx) : raw.slice(obsIdx + 9)
    obs = bullets(obsPart)
    if (tipIdx > obsIdx) tips = bullets(raw.slice(tipIdx + 9))
  } else {
    // 容错：按行前缀归类
    for (const l of raw.split('\n')) {
      const t = l.trim()
      if (!t) continue
      const o = t.match(/^(?:一句话总结|今日总结|总结)[:：]\s*(.*)$/)
      if (o && !oneLiner) {
        oneLiner = o[1].trim()
        continue
      }
      if (/^[-·•]/.test(t)) {
        obs.push(t.replace(/^[-·•]\s*/, '· '))
        continue
      }
      if (!oneLiner) oneLiner = t.replace(/^["']|["']$/g, '').trim()
    }
  }
  if (!oneLiner && obs.length > 0) oneLiner = obs[0].replace(/^· /, '')
  if (obs.length === 0 && tips.length > 0) {
    obs = tips
    tips = []
  }
  if (!oneLiner || obs.length === 0) return null
  return {
    oneLiner: oneLiner.slice(0, 90),
    knowText: `${obs.join('\n')}\n（由本地模型生成·基于脱敏摘要推断）`,
    tips: tips.slice(0, 3)
  }
}
