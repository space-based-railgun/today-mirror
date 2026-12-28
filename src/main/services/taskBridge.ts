// L1 任务互通：学伴下发任务 → 今日镜排期/提醒 → 完成时回写脱敏证据。
// 边界：任务标题与考点只在本机加密存储；回写只走 127.0.0.1；失败进入重试队列。
import http from 'node:http'
import type { IncomingMessage } from 'node:http'
import type {
  BridgeTaskCompleteRequest,
  BridgeTaskPushRequest,
  BridgeTaskPushResponse,
  TaskItem
} from '../../../shared/types'
import {
  addZhiyuanTask,
  dueOutbox,
  enqueueOutbox,
  failOutbox,
  finishOutbox,
  getTaskById,
  getTaskCallback,
  markTaskEvidence,
  setTaskStatus
} from './store'
import {getConfig} from './config'
import { buildPlan } from './plan'
import { invalidateTop3 } from './tasks'
import { reminders } from './reminders'
import { audit } from './audit'
import { buildSegments } from './studySegments'

const MAX_TASKS = 10
const MAX_TITLE = 40
const BODY_LIMIT = 64 * 1024
const POST_TIMEOUT = 4_000

interface PostResult {
  status: number
  body: Record<string, unknown>
}

interface OutboxPayload extends BridgeTaskCompleteRequest {
  /** 仅用于本机队列回填，学伴侧会忽略 */
  taskId: number
}

function isLoopbackHost(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]'
}

/** 回写地址只允许本机回环，避免任务数据被带到外部主机 */
function safeCallback(raw: unknown): { url: string; token: string; sid: string } | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>
  const token = String(obj.token ?? '').trim()
  if (token.length < 16 || token.length > 200) return null
  let url: URL
  try {
    url = new URL(String(obj.url ?? ''))
  } catch {
    return null
  }
  if (url.protocol !== 'http:' || !isLoopbackHost(url.hostname) || !url.port) return null
  if (!url.pathname.startsWith('/')) return null
  return { url: url.toString(), token, sid: String(obj.sid ?? '').slice(0, 40) }
}

function validDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day)
}

function validTaskDay(day: string): boolean {
  if (!validDay(day)) return false
  const d = new Date(day + 'T12:00:00')
  if (Number.isNaN(d.getTime())) return false
  const today = new Date()
  today.setHours(12, 0, 0, 0)
  const diff = Math.round((d.getTime() - today.getTime()) / 86_400_000)
  return diff >= -1 && diff <= 1
}

function clampMinutes(v: unknown): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 35
  return Math.max(5, Math.min(480, Math.round(n)))
}

/** 期望完成时间倒推开始时间，只在今天且尚未来临时设置提醒 */
function remindAtFrom(dueAt: number | undefined, estMinutes: number): string | null {
  if (!dueAt || !Number.isFinite(dueAt)) return null
  const start = dueAt - estMinutes * 60_000
  if (start <= Date.now() + 60_000) return null
  const d = new Date(start)
  const now = new Date()
  if (d.getFullYear() !== now.getFullYear() || d.getMonth() !== now.getMonth() || d.getDate() !== now.getDate()) {
    return null
  }
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 学伴下发任务：按 (day, externalId) 幂等，已删除的任务不会被重新创建 */
export function receiveTasks(raw: unknown): BridgeTaskPushResponse {
  if (!raw || typeof raw !== 'object') throw new Error('请求体必须是 JSON 对象')
  const body = raw as BridgeTaskPushRequest
  const day = String(body.day ?? '')
  if (!validTaskDay(day)) throw new Error('day 仅支持昨天、今天或明天')
  if (!Array.isArray(body.tasks) || body.tasks.length === 0) throw new Error('tasks 不能为空')
  if (body.tasks.length > MAX_TASKS) throw new Error(`tasks 最多 ${MAX_TASKS} 条`)
  const callback = safeCallback(body.callback)
  // 契约：callback 一旦给出就必须合法，否则任务建成后证据永远发不出——直接拒收
  if (body.callback && !callback) {
    throw new Error('callback 不合法：仅允许本机回环 http 地址与 16–200 字符 token')
  }

  const ids: number[] = []
  let created = 0
  let skipped = 0

  for (const item of body.tasks) {
    if (!item || typeof item !== 'object') {
      skipped++
      continue
    }
    const externalId = String(item.externalId ?? '').trim().slice(0, 120)
    const title = String(item.title ?? '').trim().slice(0, MAX_TITLE)
    if (!externalId || !title) {
      skipped++
      continue
    }
    const estMinutes = clampMinutes(item.estMinutes)
    const dueAt = Number.isFinite(Number(item.dueAt)) ? Number(item.dueAt) : undefined
    const res = addZhiyuanTask({
      day,
      externalId,
      title,
      kpId: item.kpId ? String(item.kpId) : undefined,
      subject: item.subject ? String(item.subject) : undefined,
      estMinutes,
      dueAt,
      remindAt: remindAtFrom(dueAt, estMinutes),
      callbackUrl: callback?.url,
      callbackToken: callback?.token,
      callbackSid: callback?.sid
    })
    if (res.created) {
      created++
      ids.push(res.id)
    } else {
      skipped++
    }
  }

  if (created > 0) {
    invalidateTop3()
    // 任务进入当天计划；计划本身是建议，重建成本低，保证新任务有专注块
    try { buildPlan(day) } catch { /* 画像缺失时忽略 */ }
    audit('bridge:tasks', { day, created, skipped })
  } else {
    audit('bridge:tasks', { day, created: 0, skipped })
  }
  return { created, skipped, ids }
}

/** 选出可能支撑该任务的片段：科目一致，且考点提示或置信度达标 */
function pickEvidence(task: TaskItem): { ids: string[]; minutes: number } {
  const subject = task.subject || ''
  const segments = buildSegments(task.day, 1).segments
  const picked = segments.filter((s) => {
    if (subject) {
      if (s.subjectHint && s.subjectHint !== subject) return false
      return s.subjectHint === subject || s.confidence >= 0.8
    }
    return s.confidence >= 0.8
  }).slice(0, 500)
  return {
    ids: picked.map((s) => s.id),
    minutes: picked.reduce((sum, s) => sum + s.minutes, 0)
  }
}

function postJson(url: string, token: string, body: unknown): Promise<PostResult> {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(body), 'utf8')
    const req = http.request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': String(payload.length),
        Authorization: 'Bearer ' + token
      },
      timeout: POST_TIMEOUT
    }, (res: IncomingMessage) => {
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (c: Buffer) => {
        size += c.length
        if (size > BODY_LIMIT) {
          req.destroy()
          reject(new Error('回写响应过大'))
          return
        }
        chunks.push(c)
      })
      res.on('end', () => {
        let parsed: Record<string, unknown> = {}
        try {
          parsed = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>
        } catch {
          parsed = {}
        }
        resolve({ status: res.statusCode ?? 0, body: parsed })
      })
    })
    req.on('timeout', () => req.destroy(new Error('回写超时')))
    req.on('error', reject)
    req.end(payload)
  })
}

function rejectLocally(task: TaskItem, reason: string): void {
  setTaskStatus(task.id, 'open')
  invalidateTop3()
  reminders.push({
    kind: 'status',
    title: '学习任务证据不足',
    body: `「${task.title.slice(0, 32)}」未通过学伴验收：${reason.slice(0, 80)}`,
    solutions: [
      '继续学习并在今日镜中积累对应科目的活动，再勾选完成',
      '学伴侧任务仍保持进行中，不会扣除或增加积分'
    ]
  })
  audit('bridge:task-rejected', { id: task.id, reason: reason.slice(0, 80) })
}

/** 任务勾选完成：回写证据；网络失败进入重试队列 */
export async function onTaskDone(task: TaskItem): Promise<void> {
  if (task.source !== 'zhiyuan' || !task.externalId || task.evidenceSentAt) return
  const cb = getTaskCallback(task.id)
  if (!cb) {
    audit('bridge:task-no-callback', { id: task.id })
    return
  }
  const ev = pickEvidence(task)
  const payload: BridgeTaskCompleteRequest = {
    sid: cb.sid,
    externalId: task.externalId,
    day: task.day,
    kpId: task.kpId,
    segmentIds: ev.ids,
    evidenceMinutes: ev.minutes
  }
  const dedupeKey = `task:${task.id}:${task.doneAt ?? task.createdAt}`
  const outbound: OutboxPayload = { ...payload, taskId: task.id }
  try {
    const r = await postJson(cb.url, cb.token, payload)
    if (r.status === 200 && (r.body.ok === true || r.body.status === 'already-done')) {
      const accepted = Number(r.body.acceptedMinutes)
      markTaskEvidence(task.id, Number.isFinite(accepted) ? accepted : ev.minutes)
      audit('bridge:task-accepted', { id: task.id, minutes: ev.minutes })
      return
    }
    if (r.status === 200 && r.body.status === 'insufficient-evidence') {
      rejectLocally(task, String(r.body.reason ?? '有效证据时长不足'))
      return
    }
    if (r.status >= 400 && r.status < 500 && r.status !== 429) {
      rejectLocally(task, String(r.body.error ?? `学伴返回 ${r.status}`))
      return
    }
    enqueueOutbox(dedupeKey, cb.url, cb.token, outbound)
    audit('bridge:task-queued', { id: task.id, status: r.status })
  } catch (e) {
    enqueueOutbox(dedupeKey, cb.url, cb.token, outbound)
    audit('bridge:task-queued', { id: task.id, error: String((e as Error)?.message ?? e).slice(0, 80) })
  }
}

let flushing = false
let lastFlushAt = 0
/** 重试上限：超过后放弃投递（任务保持完成态，学伴侧保持进行中，可重新下发刷新回调） */
const DEAD_ATTEMPTS = 8

/** 重试队列：学伴离线/端口变化时，恢复后自动补交 */
export async function flushOutbox(): Promise<void> {
  if (flushing || !getConfig().bridge?.enabled) return
  if (Date.now() - lastFlushAt < 30_000) return
  lastFlushAt = Date.now()
  flushing = true
  try {
    for (const row of dueOutbox(5)) {
      let payload: OutboxPayload
      try {
        payload = JSON.parse(row.payload) as OutboxPayload
      } catch {
        finishOutbox(row.id)
        continue
      }
      const task = payload.taskId ? getTaskById(payload.taskId) : null
      if(!task||task.status!=='done'||task.evidenceSentAt){finishOutbox(row.id);continue}
      const dead = row.attempts + 1 >= DEAD_ATTEMPTS
      try {
        const r = await postJson(row.url, row.token, payload)
        if (r.status === 200 && (r.body.ok === true || r.body.status === 'already-done')) {
          if (task) {
            const accepted = Number(r.body.acceptedMinutes)
            markTaskEvidence(task.id, Number.isFinite(accepted) ? accepted : payload.evidenceMinutes)
          }
          finishOutbox(row.id)
          audit('bridge:outbox-delivered', { id: row.id })
          continue
        }
        if (r.status === 200 && r.body.status === 'insufficient-evidence') {
          if (task) rejectLocally(task, String(r.body.reason ?? '有效证据时长不足'))
          finishOutbox(row.id)
          continue
        }
        if ((r.status === 401 || r.status === 403) && row.attempts >= 2) {
          if (task) rejectLocally(task, '学伴回写凭据已失效，请刷新学伴页面后重试')
          finishOutbox(row.id)
          continue
        }
        if (dead) {
          finishOutbox(row.id)
          audit('bridge:outbox-dead', { id: row.id, taskId: payload.taskId, lastStatus: r.status })
          continue
        }
        const delay = Math.min(30 * 60_000, 60_000 * Math.pow(2, Math.min(4, row.attempts)))
        failOutbox(row.id, `HTTP ${r.status}`, delay)
      } catch (e) {
        if (dead) {
          finishOutbox(row.id)
          audit('bridge:outbox-dead', { id: row.id, taskId: payload.taskId, error: String((e as Error)?.message ?? e).slice(0, 80) })
          continue
        }
        const delay = Math.min(30 * 60_000, 60_000 * Math.pow(2, Math.min(4, row.attempts)))
        failOutbox(row.id, String((e as Error)?.message ?? e), delay)
      }
    }
  } finally {
    flushing = false
  }
}
