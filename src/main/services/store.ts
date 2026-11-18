// 存储服务：SQLite（node:sqlite 内置模块，优先）+ 敏感列 AES-GCM 加密
// schema：events_raw（当天原始，次日清理）/ events_summary / reports / profile / hotspots / reminders
import { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { encryptField, decryptField } from './crypto'
import { sanitizeText } from './sanitize'
import type { UnifiedEvent, ReportData, ProfileData, HotspotSnapshot, ReminderItem, SourceType } from '../../../shared/types'

let db: DatabaseSync | null = null
let dbFile = ''

export function openStore(userDataDir: string): void {
  dbFile = path.join(userDataDir, 'today-mirror.db')
  db = new DatabaseSync(dbFile)
  db.exec('PRAGMA journal_mode=WAL;')
  db.exec(`
    CREATE TABLE IF NOT EXISTS events_raw (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      day TEXT NOT NULL,
      source TEXT NOT NULL,
      app TEXT NOT NULL,
      title_enc TEXT,
      object TEXT,
      action TEXT NOT NULL,
      summary_enc TEXT NOT NULL,
      sensitive INTEGER NOT NULL DEFAULT 0,
      idle INTEGER NOT NULL DEFAULT 0,
      meta TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_raw_day ON events_raw(day, ts);
    CREATE TABLE IF NOT EXISTS events_summary (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      ts INTEGER NOT NULL,
      source TEXT NOT NULL,
      app TEXT NOT NULL,
      action TEXT NOT NULL,
      summary_enc TEXT NOT NULL,
      sensitive INTEGER NOT NULL DEFAULT 0,
      meta TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_sum_day ON events_summary(day, ts);
    CREATE TABLE IF NOT EXISTS reports (
      day TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      md_enc TEXT NOT NULL,
      json_enc TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      updated_at INTEGER NOT NULL,
      json_enc TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS hotspots (
      day TEXT NOT NULL,
      kind TEXT NOT NULL,
      json_enc TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      PRIMARY KEY (day, kind)
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      ts INTEGER NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      solutions TEXT,
      dismissed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      title_enc TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      source TEXT NOT NULL,
      remind_at TEXT,
      notified_day TEXT,
      created_at INTEGER NOT NULL,
      done_at INTEGER,
      external_id TEXT,
      kp_id TEXT,
      subject TEXT,
      est_minutes INTEGER,
      due_at INTEGER,
      evidence_minutes INTEGER,
      evidence_sent_at INTEGER,
      callback_url_enc TEXT,
      callback_token_enc TEXT,
      callback_sid TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_tasks_day ON tasks(day, status);
    CREATE TABLE IF NOT EXISTS bridge_outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dedupe_key TEXT NOT NULL UNIQUE,
      url_enc TEXT NOT NULL,
      token_enc TEXT NOT NULL,
      payload_enc TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER NOT NULL,
      last_error TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_outbox_next ON bridge_outbox(next_at);
    CREATE TABLE IF NOT EXISTS plans (
      day TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      json_enc TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      query_enc TEXT NOT NULL,
      results_enc TEXT NOT NULL,
      fetched_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      q_enc TEXT NOT NULL,
      a_enc TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
  `)
  // 旧库迁移：已存在的库补列（已存在则忽略）
  try {
    db.exec('ALTER TABLE reminders ADD COLUMN solutions TEXT')
  } catch { /* 列已存在 */ }
  try {
    db.exec('ALTER TABLE events_raw ADD COLUMN idle INTEGER NOT NULL DEFAULT 0')
  } catch { /* 列已存在 */ }
  try {
    db.exec('ALTER TABLE tasks ADD COLUMN remind_at TEXT')
  } catch { /* 列已存在 */ }
  try {
    db.exec('ALTER TABLE tasks ADD COLUMN notified_day TEXT')
  } catch { /* 列已存在 */ }
  // L1：学伴任务与证据回写字段
  for (const sql of [
    'ALTER TABLE tasks ADD COLUMN external_id TEXT',
    'ALTER TABLE tasks ADD COLUMN kp_id TEXT',
    'ALTER TABLE tasks ADD COLUMN subject TEXT',
    'ALTER TABLE tasks ADD COLUMN est_minutes INTEGER',
    'ALTER TABLE tasks ADD COLUMN due_at INTEGER',
    'ALTER TABLE tasks ADD COLUMN evidence_minutes INTEGER',
    'ALTER TABLE tasks ADD COLUMN evidence_sent_at INTEGER',
    'ALTER TABLE tasks ADD COLUMN callback_url_enc TEXT',
    'ALTER TABLE tasks ADD COLUMN callback_token_enc TEXT',
    'ALTER TABLE tasks ADD COLUMN callback_sid TEXT'
  ]) {
    try { db.exec(sql) } catch { /* 列已存在 */ }
  }
  try { db.exec('ALTER TABLE tasks ADD COLUMN detail_enc TEXT') } catch { /* 列已存在 */ }
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_external
      ON tasks(day, external_id) WHERE external_id IS NOT NULL`)
  } catch { /* 旧库存在重复时跳过，插入前仍会查重 */ }
}

export function closeStore(): void {
  try { db?.close() } catch { /* 忽略 */ }
  db = null
}

function localDay(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${dd}`
}

// ---------- 事件 ----------

export function insertRawEvent(e: UnifiedEvent): number {
  if (!db) return -1
  const summary = sanitizeText(e.summary, 300)
  const title = e.windowTitle ? sanitizeText(e.windowTitle, 160) : null
  const stmt = db.prepare(
    `INSERT INTO events_raw (ts, day, source, app, title_enc, object, action, summary_enc, sensitive, idle, meta)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
  const res = stmt.run(
    e.ts,
    localDay(e.ts),
    e.source,
    e.app.slice(0, 60),
    title ? encryptField(title.text) : null,
    e.object ?? '',
    e.action,
    encryptField(summary.text),
    e.sensitive || summary.sensitive ? 1 : 0,
    e.idle ? 1 : 0,
    e.meta ? JSON.stringify(e.meta) : null
  )
  return Number(res.lastInsertRowid)
}

export interface RawRow extends UnifiedEvent {
  day: string
}

function rowToEvent(r: {
  id: number | bigint
  ts: number | bigint
  source: string
  app: string
  title_enc: string | null
  object: string | null
  action: string
  summary_enc: string
  sensitive: number | bigint
  idle: number | bigint | null
  meta: string | null
}): RawRow {
  return {
    id: Number(r.id),
    ts: Number(r.ts),
    day: '',
    source: r.source as SourceType,
    app: r.app,
    windowTitle: r.title_enc ? decryptField(r.title_enc) : '',
    object: r.object ?? '',
    action: r.action,
    summary: decryptField(r.summary_enc),
    sensitive: Number(r.sensitive) === 1,
    idle: Number(r.idle ?? 0) === 1,
    meta: r.meta ? (JSON.parse(r.meta) as Record<string, string | number | boolean>) : undefined
  }
}

/** 今日时间线（给 UI，降序） */
export function getRawEvents(day: string, limit = 300): RawRow[] {
  if (!db) return []
  const rows = db
    .prepare('SELECT * FROM events_raw WHERE day = ? ORDER BY ts DESC LIMIT ?')
    .all(day, limit) as unknown as Array<Parameters<typeof rowToEvent>[0]>
  return rows.map(rowToEvent)
}

export function getRawEventsRange(day: string, fromTs: number, toTs: number): RawRow[] {
  if (!db) return []
  const rows = db
    .prepare('SELECT * FROM events_raw WHERE day = ? AND ts >= ? AND ts < ? ORDER BY ts ASC')
    .all(day, fromTs, toTs) as unknown as Array<Parameters<typeof rowToEvent>[0]>
  return rows.map(rowToEvent)
}

export function countRawEvents(day: string): number {
  if (!db) return 0
  const r = db.prepare('SELECT COUNT(*) AS c FROM events_raw WHERE day = ?').get(day) as { c: number | bigint }
  return Number(r.c)
}

/** 把当天 raw 转存为摘要（幂等：按 ts+source+app 去重） */
export function summarizeDay(day: string): number {
  if (!db) return 0
  const raws = db
    .prepare('SELECT * FROM events_raw WHERE day = ? ORDER BY ts ASC')
    .all(day) as unknown as Array<Parameters<typeof rowToEvent>[0]>
  const existing = new Set(
    (
      db
        .prepare('SELECT ts, source, app, action, summary_enc FROM events_summary WHERE day = ?')
        .all(day) as Array<{ ts: number | bigint; source: string; app: string; action: string; summary_enc: string }>
    ).map((r) => `${r.ts}|${r.source}|${r.app}|${r.action}|${decryptField(r.summary_enc).slice(0, 40)}`)
  )
  const ins = db.prepare(
    `INSERT INTO events_summary (day, ts, source, app, action, summary_enc, sensitive, meta)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
  let added = 0
  for (const r of raws) {
    const e = rowToEvent(r)
    const key = `${e.ts}|${e.source}|${e.app}|${e.action}|${e.summary.slice(0, 40)}`
    if (existing.has(key)) continue
    ins.run(
      day,
      e.ts,
      e.source,
      e.app,
      e.action,
      encryptField(e.summary),
      e.sensitive ? 1 : 0,
      e.meta ? JSON.stringify(e.meta) : null
    )
    added++
  }
  return added
}

export interface SummaryRow {
  id: number
  ts: number
  source: string
  app: string
  action: string
  summary: string
  sensitive: boolean
  meta?: Record<string, string | number | boolean>
}

export function getSummaryRows(day: string): SummaryRow[] {
  if (!db) return []
  const rows = db
    .prepare('SELECT * FROM events_summary WHERE day = ? ORDER BY ts ASC')
    .all(day) as unknown as Array<{
    id: number | bigint
    ts: number | bigint
    source: string
    app: string
    action: string
    summary_enc: string
    sensitive: number | bigint
    meta: string | null
  }>
  return rows.map((r) => ({
    id: Number(r.id),
    ts: Number(r.ts),
    source: r.source,
    app: r.app,
    action: r.action,
    summary: decryptField(r.summary_enc),
    sensitive: Number(r.sensitive) === 1,
    meta: r.meta ? (JSON.parse(r.meta) as Record<string, string | number | boolean>) : undefined
  }))
}

// ---------- 每日清理 / 删除 ----------

/** 清理：删除 day 之前的 raw 与 summary 之外的一切原始缓冲（summary 按策略保留 30 天） */
export function runDailyCleanup(todayDay: string, keepSummaryDays = 30): { rawDeleted: number; summaryDeleted: number } {
  if (!db) return { rawDeleted: 0, summaryDeleted: 0 }
  const r1 = db.prepare('DELETE FROM events_raw WHERE day < ?').run(todayDay)
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - keepSummaryDays)
  const cutoffDay = localDay(cutoff.getTime())
  const r2 = db.prepare('DELETE FROM events_summary WHERE day < ?').run(cutoffDay)
  return { rawDeleted: Number(r1.changes), summaryDeleted: Number(r2.changes) }
}

export function deleteDayData(day: string): void {
  if (!db) return
  db.prepare('DELETE FROM events_raw WHERE day = ?').run(day)
  db.prepare('DELETE FROM events_summary WHERE day = ?').run(day)
  db.prepare('DELETE FROM hotspots WHERE day = ?').run(day)
  // 当天的提醒一并删除
  const [fromTs] = dayBoundsLocal(day)
  db.prepare('DELETE FROM reminders WHERE ts >= ?').run(fromTs)
}

function dayBoundsLocal(day: string): [number, number] {
  const [y, m, d] = day.split('-').map(Number)
  const from = new Date(y, m - 1, d, 0, 0, 0, 0).getTime()
  return [from, from + 24 * 3600_000]
}

export function clearAllSummaries(): void {
  if (!db) return
  db.exec('DELETE FROM events_summary;')
  db.exec('DELETE FROM events_raw;')
  db.exec('DELETE FROM hotspots;')
}

// ---------- 日报 ----------

export function saveReport(r: ReportData): void {
  if (!db) return
  db.prepare(
    `INSERT INTO reports (day, created_at, md_enc, json_enc) VALUES (?, ?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET created_at = excluded.created_at, md_enc = excluded.md_enc, json_enc = excluded.json_enc`
  ).run(r.day, r.createdAt, encryptField(r.md), encryptField(JSON.stringify({ ...r, md: undefined })))
}

export function getReport(day: string): ReportData | null {
  if (!db) return null
  const r = db.prepare('SELECT * FROM reports WHERE day = ?').get(day) as
    | { day: string; created_at: number | bigint; md_enc: string; json_enc: string }
    | undefined
  if (!r) return null
  const head = JSON.parse(decryptField(r.json_enc)) as Omit<ReportData, 'md'>
  return { ...head, md: decryptField(r.md_enc) }
}

export function hasReport(day: string): boolean {
  if (!db) return false
  const r = db.prepare('SELECT 1 FROM reports WHERE day = ?').get(day)
  return !!r
}

// ---------- 画像 ----------

export function saveProfile(p: ProfileData): void {
  if (!db) return
  db.prepare(
    `INSERT INTO profile (id, updated_at, json_enc) VALUES (1, ?, ?)
     ON CONFLICT(id) DO UPDATE SET updated_at = excluded.updated_at, json_enc = excluded.json_enc`
  ).run(p.updatedAt, encryptField(JSON.stringify(p)))
}

export function getProfile(): ProfileData | null {
  if (!db) return null
  const r = db.prepare('SELECT json_enc FROM profile WHERE id = 1').get() as { json_enc: string } | undefined
  if (!r) return null
  try {
    return JSON.parse(decryptField(r.json_enc)) as ProfileData
  } catch {
    return null
  }
}

export function resetProfile(): void {
  if (!db) return
  db.exec('DELETE FROM profile;')
}

// ---------- 热点 ----------

export function saveHotspots(day: string, kind: string, snap: HotspotSnapshot): void {
  if (!db) return
  db.prepare(
    `INSERT INTO hotspots (day, kind, json_enc, fetched_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(day, kind) DO UPDATE SET json_enc = excluded.json_enc, fetched_at = excluded.fetched_at`
  ).run(day, kind, encryptField(JSON.stringify(snap)), snap.fetchedAt)
}

export function getHotspots(day: string, kind: string): HotspotSnapshot | null {
  if (!db) return null
  const r = db.prepare('SELECT json_enc FROM hotspots WHERE day = ? AND kind = ?').get(day, kind) as
    | { json_enc: string }
    | undefined
  if (!r) return null
  try {
    return JSON.parse(decryptField(r.json_enc)) as HotspotSnapshot
  } catch {
    return null
  }
}

// ---------- 提醒 ----------

export function insertReminder(r: ReminderItem): void {
  if (!db) return
  db.prepare(
    'INSERT OR IGNORE INTO reminders (id, ts, kind, title, body, solutions) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(r.id, r.ts, r.kind, r.title, r.body, r.solutions ? JSON.stringify(r.solutions) : null)
}

export function listReminders(limit = 30): ReminderItem[] {
  if (!db) return []
  const rows = db
    .prepare('SELECT * FROM reminders WHERE dismissed = 0 ORDER BY ts DESC LIMIT ?')
    .all(limit) as unknown as Array<{ id: string; ts: number | bigint; kind: string; title: string; body: string; solutions: string | null }>
  return rows.map((r) => ({
    id: r.id,
    ts: Number(r.ts),
    kind: r.kind as ReminderItem['kind'],
    title: r.title,
    body: r.body,
    solutions: r.solutions ? (JSON.parse(r.solutions) as string[]) : undefined
  }))
}

export function dismissReminder(id: string): void {
  if (!db) return
  db.prepare('UPDATE reminders SET dismissed = 1 WHERE id = ?').run(id)
}

/** 当日同类提醒去重（应用重启后冷却态丢失，避免重复刷卡） */
export function hasReminderToday(kind: string, title: string, dayStartTs: number): boolean {
  if (!db) return false
  const r = db
    .prepare('SELECT 1 FROM reminders WHERE kind = ? AND title = ? AND ts >= ? LIMIT 1')
    .get(kind, title, dayStartTs)
  return !!r
}

// ---------- 任务 ----------

export function addTask(day: string, title: string, source: 'auto' | 'manual', remindAt?: string, detail?: string): number {
  if (!db) return -1
  const res = db
    .prepare('INSERT INTO tasks (day, title_enc, status, source, remind_at, created_at, detail_enc) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(
      day,
      encryptField(sanitizeText(title, 120).text),
      'open',
      source,
      remindAt ?? null,
      Date.now(),
      detail ? encryptField(sanitizeText(detail, 160).text) : null
    )
  return Number(res.lastInsertRowid)
}

export interface ZhiyuanTaskInput {
  day: string
  externalId: string
  title: string
  kpId?: string
  subject?: string
  estMinutes?: number
  dueAt?: number
  remindAt?: string | null
  callbackUrl?: string
  callbackToken?: string
  callbackSid?: string
}

/** 学伴任务落库：同一天 externalId 幂等；已存在时只刷新回调地址与预估，不复活已删除任务 */
export function addZhiyuanTask(input: ZhiyuanTaskInput): { id: number; created: boolean; duplicateTitle: boolean } {
  if (!db) return { id: -1, created: false, duplicateTitle: false }
  const existing = db
    .prepare('SELECT id FROM tasks WHERE day = ? AND external_id = ? LIMIT 1')
    .get(input.day, input.externalId) as { id: number | bigint } | undefined
  if (existing) {
    if (input.callbackUrl && input.callbackToken) {
      db.prepare(
        'UPDATE tasks SET callback_url_enc = ?, callback_token_enc = ?, callback_sid = ? WHERE id = ?'
      ).run(encryptField(input.callbackUrl), encryptField(input.callbackToken), input.callbackSid ?? null, existing.id)
    }
    return { id: Number(existing.id), created: false, duplicateTitle: false }
  }
  const title = sanitizeText(input.title, 120).text
  const dup = listTasks(input.day, true).find((t) => t.title.toLowerCase() === title.toLowerCase())
  if (dup) return { id: dup.id, created: false, duplicateTitle: true }

  const res = db.prepare(
    `INSERT INTO tasks
      (day, title_enc, status, source, remind_at, created_at, external_id, kp_id, subject,
       est_minutes, due_at, callback_url_enc, callback_token_enc, callback_sid)
     VALUES (?, ?, 'open', 'zhiyuan', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.day,
    encryptField(title),
    input.remindAt ?? null,
    Date.now(),
    input.externalId,
    input.kpId ? input.kpId.slice(0, 80) : null,
    input.subject ? input.subject.slice(0, 40) : null,
    input.estMinutes ?? null,
    input.dueAt ?? null,
    input.callbackUrl ? encryptField(input.callbackUrl) : null,
    input.callbackToken ? encryptField(input.callbackToken) : null,
    input.callbackSid ? input.callbackSid.slice(0, 40) : null
  )
  return { id: Number(res.lastInsertRowid), created: true, duplicateTitle: false }
}

export function getTaskById(id: number): import('../../../shared/types').TaskItem | null {
  if (!db) return null
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as
    Parameters<typeof taskRow>[0] | undefined
  return row ? taskRow(row) : null
}

/** 读取回写目标（解密后仅在主进程内使用） */
export function getTaskCallback(id: number): { url: string; token: string; sid: string } | null {
  if (!db) return null
  const row = db.prepare(
    'SELECT callback_url_enc, callback_token_enc, callback_sid FROM tasks WHERE id = ?'
  ).get(id) as { callback_url_enc: string | null; callback_token_enc: string | null; callback_sid: string | null } | undefined
  if (!row?.callback_url_enc || !row.callback_token_enc) return null
  return {
    url: decryptField(row.callback_url_enc),
    token: decryptField(row.callback_token_enc),
    sid: row.callback_sid ?? ''
  }
}

export function markTaskEvidence(id: number, minutes: number): void {
  if (!db) return
  db.prepare('UPDATE tasks SET evidence_minutes = ?, evidence_sent_at = ? WHERE id = ?')
    .run(Math.max(0, Math.round(minutes)), Date.now(), id)
}

export function enqueueOutbox(
  dedupeKey: string,
  url: string,
  token: string,
  payload: unknown,
  delayMs = 60_000
): void {
  if (!db) return
  const now = Date.now()
  db.prepare(
    `INSERT INTO bridge_outbox (dedupe_key, url_enc, token_enc, payload_enc, attempts, next_at, created_at)
     VALUES (?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(dedupe_key) DO UPDATE SET
       url_enc = excluded.url_enc,
       token_enc = excluded.token_enc,
       payload_enc = excluded.payload_enc,
       next_at = excluded.next_at`
  ).run(
    dedupeKey,
    encryptField(url),
    encryptField(token),
    encryptField(JSON.stringify(payload)),
    now + Math.max(0, delayMs),
    now
  )
}

export interface OutboxRow {
  id: number
  dedupeKey: string
  url: string
  token: string
  payload: string
  attempts: number
}

export function dueOutbox(limit = 10): OutboxRow[] {
  if (!db) return []
  const rows = db.prepare(
    'SELECT id, dedupe_key, url_enc, token_enc, payload_enc, attempts FROM bridge_outbox WHERE next_at <= ? ORDER BY next_at ASC LIMIT ?'
  ).all(Date.now(), limit) as Array<{
    id: number | bigint
    dedupe_key: string
    url_enc: string
    token_enc: string
    payload_enc: string
    attempts: number | bigint
  }>
  return rows.map((r) => ({
    id: Number(r.id),
    dedupeKey: r.dedupe_key,
    url: decryptField(r.url_enc),
    token: decryptField(r.token_enc),
    payload: decryptField(r.payload_enc),
    attempts: Number(r.attempts)
  }))
}

export function finishOutbox(id: number): void {
  if (!db) return
  db.prepare('DELETE FROM bridge_outbox WHERE id = ?').run(id)
}

export function failOutbox(id: number, error: string, delayMs: number): void {
  if (!db) return
  db.prepare('UPDATE bridge_outbox SET attempts = attempts + 1, next_at = ?, last_error = ? WHERE id = ?')
    .run(Date.now() + Math.max(10_000, delayMs), error.slice(0, 200), id)
}

export function outboxCount(): number {
  if (!db) return 0
  const r = db.prepare('SELECT COUNT(*) AS n FROM bridge_outbox').get() as { n: number | bigint } | undefined
  return r ? Number(r.n) : 0
}

export function setTaskStatus(id: number, status: 'open' | 'done' | 'dismissed'): void {
  if (!db) return
  db.prepare('UPDATE tasks SET status = ?, done_at = ? WHERE id = ?').run(status, status === 'done' ? Date.now() : null, id)
}

export function setTaskRemind(id: number, hm: string | null): void {
  if (!db) return
  db.prepare('UPDATE tasks SET remind_at = ?, notified_day = NULL WHERE id = ?').run(hm, id)
}

export function markTaskNotified(id: number, day: string): void {
  if (!db) return
  db.prepare('UPDATE tasks SET notified_day = ? WHERE id = ?').run(day, id)
}

function taskRow(r: {
  id: number | bigint
  day: string
  title_enc: string
  status: string
  source: string
  remind_at: string | null
  notified_day: string | null
  created_at: number | bigint
  done_at: number | bigint | null
  external_id?: string | null
  kp_id?: string | null
  subject?: string | null
  est_minutes?: number | bigint | null
  due_at?: number | bigint | null
  evidence_minutes?: number | bigint | null
  evidence_sent_at?: number | bigint | null
  detail_enc?: string | null
}): import('../../../shared/types').TaskItem {
  return {
    id: Number(r.id),
    day: r.day,
    title: decryptField(r.title_enc),
    status: r.status as 'open' | 'done' | 'dismissed',
    source: r.source as 'auto' | 'manual' | 'zhiyuan',
    createdAt: Number(r.created_at),
    doneAt: r.done_at ? Number(r.done_at) : undefined,
    remindAt: r.remind_at ?? undefined,
    notifiedDay: r.notified_day ?? undefined,
    externalId: r.external_id ?? undefined,
    kpId: r.kp_id ?? undefined,
    subject: r.subject ?? undefined,
    estMinutes: r.est_minutes == null ? undefined : Number(r.est_minutes),
    dueAt: r.due_at == null ? undefined : Number(r.due_at),
    evidenceMinutes: r.evidence_minutes == null ? undefined : Number(r.evidence_minutes),
    evidenceSentAt: r.evidence_sent_at == null ? undefined : Number(r.evidence_sent_at),
    detail: r.detail_enc ? decryptField(r.detail_enc) : undefined
  }
}

export function listTasks(day: string, includeDismissed = false): import('../../../shared/types').TaskItem[] {
  if (!db) return []
  const sql = includeDismissed
    ? 'SELECT * FROM tasks WHERE day = ? ORDER BY status DESC, created_at ASC'
    : "SELECT * FROM tasks WHERE day = ? AND status != 'dismissed' ORDER BY status DESC, created_at ASC"
  const rows = db.prepare(sql).all(day) as unknown as Array<Parameters<typeof taskRow>[0]>
  return rows.map(taskRow)
}

/** 跨天的未完成任务（自动托管 sweep 用） */
export function listOpenTasksBefore(cutoffDay: string): import('../../../shared/types').TaskItem[] {
  if (!db) return []
  const rows = db
    .prepare("SELECT * FROM tasks WHERE status = 'open' AND day < ? ORDER BY created_at ASC")
    .all(cutoffDay) as unknown as Array<Parameters<typeof taskRow>[0]>
  return rows.map(taskRow)
}

export function openTaskTitles(day: string): string[] {
  return listTasks(day, true)
    .filter((t) => t.status === 'open')
    .map((t) => t.title)
}

// ---------- 计划 ----------

export function savePlan(p: import('../../../shared/types').PlanData): void {
  if (!db) return
  db.prepare(
    `INSERT INTO plans (day, created_at, json_enc) VALUES (?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET created_at = excluded.created_at, json_enc = excluded.json_enc`
  ).run(p.day, p.createdAt, encryptField(JSON.stringify(p)))
}

export function getPlan(day: string): import('../../../shared/types').PlanData | null {
  if (!db) return null
  const r = db.prepare('SELECT json_enc FROM plans WHERE day = ?').get(day) as { json_enc: string } | undefined
  if (!r) return null
  try {
    return JSON.parse(decryptField(r.json_enc)) as import('../../../shared/types').PlanData
  } catch {
    return null
  }
}

// ---------- 搜索 ----------

export function saveSearch(s: import('../../../shared/types').SearchSnapshot): void {
  if (!db) return
  db.prepare('INSERT INTO searches (day, query_enc, results_enc, fetched_at) VALUES (?, ?, ?, ?)').run(
    localDay(s.fetchedAt),
    encryptField(s.query),
    encryptField(JSON.stringify(s)),
    s.fetchedAt
  )
}

export function saveChat(q: string, a: string): void {
  if (!db) return
  db.prepare('INSERT INTO chats (day, q_enc, a_enc, ts) VALUES (?, ?, ?, ?)').run(
    localDay(Date.now()),
    encryptField(q.slice(0, 200)),
    encryptField(a.slice(0, 1000)),
    Date.now()
  )
}

/** 当日问答历史（恢复对话用，时间正序） */
export function getChats(day: string, limit = 20): Array<{ role: 'user' | 'assistant'; content: string; ts: number }> {
  if (!db) return []
  const rows = db
    .prepare('SELECT q_enc, a_enc, ts FROM chats WHERE day = ? ORDER BY ts DESC LIMIT ?')
    .all(day, limit) as unknown as Array<{ q_enc: string; a_enc: string; ts: number | bigint }>
  const turns: Array<{ role: 'user' | 'assistant'; content: string; ts: number }> = []
  for (const r of rows.reverse()) {
    turns.push({ role: 'user', content: decryptField(r.q_enc), ts: Number(r.ts) })
    turns.push({ role: 'assistant', content: decryptField(r.a_enc), ts: Number(r.ts) })
  }
  return turns
}

export function getDbPath(): string {
  return dbFile
}
