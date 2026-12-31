// 存储服务：SQLite（node:sqlite 内置模块，优先）+ 敏感列 AES-GCM 加密
// schema：events_raw（当天原始，次日清理）/ events_summary / reports / profile / hotspots / reminders
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import { computeHighlights, type HighlightRow } from './highlights'
import { dayBounds } from './time'
import { EnergyAccumulator } from './energy'
import { UsageAccumulator, type Sample } from './activity'
import path from 'node:path'
import { encryptField, decryptField } from './crypto'
import { sanitizeText } from './sanitize'
import type { Memo, MemoReminder } from '../../../shared/types'
import type { AgendaDraft, TaskItem } from '../../../shared/types'
import {firstOccurrence} from '../../../shared/recurrence'
import { at, sameTitle, validate } from '../../../shared/agenda'
import { dateKey, shiftDate } from '../../../shared/usage'
import type { UnifiedEvent, ReportData, ProfileData, HotspotSnapshot, ReminderItem, SourceType, PowerSample, EnergyToday, NotifItem } from '../../../shared/types'

let db: DatabaseSync | null = null
let dbFile = ''
let eventInsert: StatementSync | undefined
let highlights: { day: string; result: ReturnType<typeof computeHighlights> } | undefined
let energy: EnergyAccumulator | undefined
// Only one raw day's counters and its unfinished sample stay live.
let liveUsage: {day:string; until:number; acc:UsageAccumulator} | undefined

function resetDerivedState(): void {
  highlights = undefined
  energy = undefined
  liveUsage = undefined
  eventInsert = undefined
}

export function openStore(userDataDir: string): void {
  resetDerivedState()
  dbFile = path.join(userDataDir, 'today-mirror.db')
  db = new DatabaseSync(dbFile)
  db.exec('PRAGMA journal_mode=WAL;')
  db.exec(`
    CREATE TABLE IF NOT EXISTS assistant_records (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      payload_enc TEXT NOT NULL,
      modified INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memos (
      id TEXT PRIMARY KEY,
      content_enc TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      pinned INTEGER NOT NULL,
      archived INTEGER NOT NULL
    );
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
    CREATE TABLE IF NOT EXISTS energy_samples (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      day TEXT NOT NULL,
      source TEXT NOT NULL,
      cpu_pct REAL,
      mem_pct REAL,
      power_w REAL,
      power_scope TEXT,
      battery_pct REAL,
      plugged INTEGER,
      apps TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_energy_day ON energy_samples(day, ts);
    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      ts INTEGER NOT NULL,
      day TEXT NOT NULL,
      app TEXT NOT NULL,
      title_enc TEXT NOT NULL,
      body_enc TEXT NOT NULL,
      important INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_notif_ts ON notifications(ts);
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
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(r=>r.name==='memo_id')) db.exec('ALTER TABLE tasks ADD COLUMN memo_id TEXT')
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(r=>r.name==='advance')) db.exec('ALTER TABLE tasks ADD COLUMN advance INTEGER NOT NULL DEFAULT 0')
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(r=>r.name==='snooze_at')) db.exec('ALTER TABLE tasks ADD COLUMN snooze_at INTEGER')
  if (!db.prepare('PRAGMA table_info(reminders)').all().some(r=>r.name==='task_id')) db.exec('ALTER TABLE reminders ADD COLUMN task_id INTEGER')
  if (!db.prepare('PRAGMA table_info(reminders)').all().some(r=>r.name==='level')) db.exec("ALTER TABLE reminders ADD COLUMN level TEXT NOT NULL DEFAULT 'normal'")
  if (!db.prepare('PRAGMA table_info(reminders)').all().some(r=>r.name==='memo_id')) db.exec('ALTER TABLE reminders ADD COLUMN memo_id TEXT')
  if (!db.prepare('PRAGMA table_info(memos)').all().some(r=>r.name==='reminder_json')) db.exec('ALTER TABLE memos ADD COLUMN reminder_json TEXT')
  db.exec('CREATE INDEX IF NOT EXISTS idx_active_memo_alarm ON memos(archived) WHERE reminder_json IS NOT NULL')
  db.exec('CREATE INDEX IF NOT EXISTS idx_rem_task ON reminders(task_id) WHERE task_id IS NOT NULL')
  try {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_external
      ON tasks(day, external_id) WHERE external_id IS NOT NULL`)
  } catch { /* 旧库存在重复时跳过，插入前仍会查重 */ }
}

export function closeStore(): void {
  flushMemos()
  resetDerivedState()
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
  const stmt = eventInsert ??= db.prepare(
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
  highlights = undefined
  if (liveUsage && e.source==='app' && e.action==='focus' && e.ts < liveUsage.until) liveUsage=undefined
  return Number(res.lastInsertRowid)
}

/** 传感器已按秒合并；一批只提交一次，失败则回滚整批。 */
export function insertRawEvents(events: UnifiedEvent[]): void {
  if (!db || !events.length) return
  if (events.length === 1) {
    insertRawEvent(events[0])
    return
  }
  db.exec('BEGIN')
  try {
    for (const event of events) insertRawEvent(event)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

/** 驾驶舱只缓存汇总；标题、剪贴板和屏幕摘要无需解密。 */
export function getDayHighlights(day: string) {
  if (!db) return computeHighlights([])
  if (highlights?.day === day) return highlights.result
  const [from, to] = dayBounds(day)
  const rows = db.prepare(`
    SELECT ts, source, app, action, idle, sensitive, object,
      CASE WHEN source = 'browser' AND action = 'visit' THEN summary_enc END AS summary
    FROM events_raw WHERE day = ? AND ts >= ? AND ts < ? ORDER BY ts ASC
  `).iterate(day, from, to)
  function* input(): Generator<HighlightRow> {
    for (const r of rows) yield {
      ts: Number(r.ts), source: r.source as SourceType, app: String(r.app), action: String(r.action),
      idle: r.idle === 1, sensitive: r.sensitive === 1, object: String(r.object ?? ''),
      summary: r.summary ? decryptField(String(r.summary)) : ''
    }
  }
  const result = computeHighlights(input())
  highlights = { day, result }
  return result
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
export function getRawEvents(day: string, limit = 300, hour?: number): RawRow[] {
  if (!db) return []
  const start = new Date(day+'T00:00:00')
  const from = start.setHours(hour ?? 0)
  const to = start.setHours(hour===undefined?24:hour+1)
  const rows = db.prepare('SELECT * FROM events_raw WHERE day = ? AND ts >= ? AND ts < ? ORDER BY ts DESC, id DESC LIMIT ?')
    .all(day, from, to, limit) as unknown as Array<Parameters<typeof rowToEvent>[0]>
  return rows.map(rowToEvent)
}

export function getRawEventsRange(day: string, fromTs: number, toTs: number): RawRow[] {
  return [...rawEvents(day, fromTs, toTs)]
}

export function* rawEvents(day:string, fromTs:number, toTs:number, titles=true):Generator<RawRow> {
  if (!db) return
  const columns=titles?'*':'id,ts,source,app,NULL AS title_enc,object,action,summary_enc,sensitive,idle,meta'
  const query=db.prepare('SELECT '+columns+' FROM events_raw WHERE day = ? AND ts >= ? AND ts < ? ORDER BY ts, id')
  for (const row of query.iterate(day,fromTs,toTs)) yield rowToEvent(row as Parameters<typeof rowToEvent>[0])
}

export function* rankedFiles(day:string,until:number){
  if(!db)return
  const q=db.prepare(`SELECT COALESCE(NULLIF(object,''),'(未知)') AS name, COUNT(*) AS n
    FROM events_raw WHERE day=? AND ts>=0 AND ts<? AND source='file'
    GROUP BY 1 HAVING COUNT(*)>=5 ORDER BY n DESC, MIN(ts), MIN(id)`)
  for(const row of q.iterate(day,until))yield {name:String(row.name),count:Number(row.n)}
}

export function recentScreenText(day:string) {
  if(!db)return ''
  const rows=db.prepare("SELECT summary_enc FROM events_raw WHERE day=? AND source='screen' ORDER BY ts DESC,id DESC LIMIT 10").all(day)
  return rows.reverse().map(row=>decryptField(String(row.summary_enc)).slice(0,60)).join(' | ')
}

export function countRawEvents(day: string): number {
  if (!db) return 0
  const r = db.prepare('SELECT COUNT(*) AS c FROM events_raw WHERE day = ?').get(day) as { c: number | bigint }
  return Number(r.c)
}

/** 报告只读取前台采样，不读取窗口标题、正文或任务内容。 */
export function* getUsageSamples(day:string, until:number, from=-8640000000000000, raw=hasRawFocus(day)):Generator<Sample> {
  if (!db) return
  const query = raw ? 'SELECT ts, app, idle FROM events_raw' :
    "SELECT ts, app, CASE WHEN json_valid(meta) THEN json_extract(meta, '$.focusIdle') END AS idle FROM events_summary"
  const rows=db.prepare(query+" WHERE day=? AND source='app' AND action='focus' AND ts>=? AND ts<? ORDER BY ts,id")
  for(const row of rows.iterate(day,from,until)) yield row as Sample
}

function hasRawFocus(day:string) {
  return !!db?.prepare("SELECT 1 FROM events_raw WHERE day=? AND source='app' AND action='focus' LIMIT 1").get(day)
}

export function readUsage(day:string, until:number) {
  if(!db)return null
  const raw=hasRawFocus(day)
  const cached=raw && liveUsage?.day===day && liveUsage.until<=until ? liveUsage : undefined
  let acc=cached?.acc
  // Never reuse a partly advanced cursor if iteration fails.
  if(cached)liveUsage=undefined
  for(const sample of getUsageSamples(day,until,cached?.until,raw)){
    if(sample.idle==null)return null
    acc ??= new UsageAccumulator()
    acc.add(sample)
  }
  if(!acc)return null
  if(raw && (!liveUsage||day>=liveUsage.day)) liveUsage={day,until,acc}
  return acc.snapshot(until)
}

export function usageTasks(start: string, until: string): { done: number; total: number } {
  if (!db) return { done: 0, total: 0 }
  const r = db.prepare(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status='done') AS done
    FROM tasks WHERE day BETWEEN ? AND ? AND status != 'dismissed'`).get(start, until)!
  return { done: Number(r.done), total: Number(r.total) }
}

export function pendingRawDays(before: string): string[] {
  if (!db) return []
  return db.prepare('SELECT DISTINCT day FROM events_raw WHERE day < ? ORDER BY day')
    .all(before).map(r => String(r.day))
}

/** 把当天 raw 转存为摘要（幂等：按 ts+source+app 去重） */
export function summarizeDay(day: string): number {
  if (!db) return 0
  // Only matching timestamps can collide. Merge ordered cursors instead of retaining two days of rows.
  const raws = rawEvents(day,-8640000000000000,8640000000000001,false)
  const lastId = db.prepare('SELECT MAX(id) AS id FROM events_summary').get()?.id ?? 0
  const seen = db.prepare('SELECT ts,source,app,action,summary_enc FROM events_summary WHERE day=? AND id<=? ORDER BY ts,id').iterate(day,lastId)
  const existing=new Set<string>()
  let stamp:number|undefined
  let saved=seen.next()
  const ins = db.prepare(
    `INSERT INTO events_summary (day, ts, source, app, action, summary_enc, sensitive, meta)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
  let added = 0
  try {
    for (const e of raws) {
      if(stamp!==e.ts){
        existing.clear()
        stamp=e.ts
        while(!saved.done && Number(saved.value.ts)<=stamp){
          const r=saved.value
          if(Number(r.ts)===stamp)existing.add(`${r.ts}|${r.source}|${r.app}|${r.action}|${decryptField(String(r.summary_enc)).slice(0,40)}`)
          saved=seen.next()
        }
      }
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
        e.source === 'app' ? JSON.stringify({ ...e.meta, focusIdle: e.idle ? 1 : 0 }) : e.meta ? JSON.stringify(e.meta) : null
      )
      existing.add(key)
      added++
    }
  } finally { seen.return?.() }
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
  return [...summaryRows(day)]
}

export function hasSummary(day:string) {
  return !!db?.prepare('SELECT 1 FROM events_summary WHERE day=? LIMIT 1').get(day)
}

export function* summaryRows(day:string):Generator<SummaryRow> {
  if (!db) return
  const rows = db
    .prepare('SELECT * FROM events_summary WHERE day = ? ORDER BY ts ASC')
    .iterate(day) as unknown as Iterable<{
    id: number | bigint
    ts: number | bigint
    source: string
    app: string
    action: string
    summary_enc: string
    sensitive: number | bigint
    meta: string | null
  }>
  for (const r of rows) yield {
    id: Number(r.id),
    ts: Number(r.ts),
    source: r.source,
    app: r.app,
    action: r.action,
    summary: decryptField(r.summary_enc),
    sensitive: Number(r.sensitive) === 1,
    meta: r.meta ? (JSON.parse(r.meta) as Record<string, string | number | boolean>) : undefined
  }
}

// ---------- 每日清理 / 删除 ----------

/** 清理：删除 day 之前的 raw 与 summary 之外的一切原始缓冲（summary 按策略保留 30 天） */
export function runDailyCleanup(todayDay: string, keepSummaryDays = 30): { rawDeleted: number; summaryDeleted: number } {
  resetDerivedState()
  if (!db) return { rawDeleted: 0, summaryDeleted: 0 }
  const r1 = db.prepare('DELETE FROM events_raw WHERE day < ?').run(todayDay)
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - keepSummaryDays)
  const cutoffDay = localDay(cutoff.getTime())
  const r2 = db.prepare('DELETE FROM events_summary WHERE day < ?').run(cutoffDay)
  // 能耗是高频采样（5 秒一帧），与原始事件同口径：只留当天
  db.prepare('DELETE FROM energy_samples WHERE day < ?').run(todayDay)
  return { rawDeleted: Number(r1.changes), summaryDeleted: Number(r2.changes) }
}

export function deleteDayData(day: string): void {
  resetDerivedState()
  if (!db) return
  db.prepare('DELETE FROM events_raw WHERE day = ?').run(day)
  db.prepare('DELETE FROM events_summary WHERE day = ?').run(day)
  db.prepare('DELETE FROM hotspots WHERE day = ?').run(day)
  db.prepare('DELETE FROM energy_samples WHERE day = ?').run(day)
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
  resetDerivedState()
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

export function listReportDays(): string[] {
  return db?.prepare('SELECT day FROM reports ORDER BY day DESC').all().map(r => String(r.day)) ?? []
}

type RecordKind='fact'|'routine'|'agent'
export function records<T>(kind:RecordKind):T[]{
  if(!db)throw Error('存储未就绪')
  const rows=db.prepare('SELECT payload_enc FROM assistant_records WHERE kind=? ORDER BY modified DESC').all(kind)
  return rows.map(r=>JSON.parse(decryptField(String(r.payload_enc))) as T)
}
export function putRecord(kind:RecordKind,item:{id:string}){
  if(!db)throw Error('存储未就绪')
  const result=db.prepare(`INSERT INTO assistant_records(id,kind,payload_enc,modified) VALUES (?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET payload_enc=excluded.payload_enc,modified=excluded.modified WHERE kind=excluded.kind`)
    .run(item.id,kind,encryptField(JSON.stringify(item)),Date.now())
  if(!result.changes)throw Error('无法更新记录')
}
export function removeRecord(kind:RecordKind,id:string){
  if(!db)throw Error('存储未就绪')
  return db.prepare('DELETE FROM assistant_records WHERE kind=? AND id=?').run(kind,id).changes===1
}
export function recentTaskNotes(){
  if(!db)return []
  const rows=db.prepare("SELECT * FROM tasks WHERE status!='dismissed' ORDER BY day DESC,id DESC LIMIT 800").all()
  return (rows as unknown as Parameters<typeof taskRow>[0][]).map(taskRow)
}

export function reportHead(day: string): Omit<ReportData, 'md'> | null {
  const row = db?.prepare('SELECT json_enc FROM reports WHERE day = ?').get(day)
  if (!row) return null
  try {
    const doc = JSON.parse(decryptField(String(row.json_enc)))
    return doc?.day === day && Array.isArray(doc.sections) ? doc : null
  } catch { return null }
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
    'INSERT OR IGNORE INTO reminders (id, ts, kind, title, body, solutions, task_id, level, memo_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(r.id, r.ts, r.kind, r.memoId?encryptField(r.title):r.title, r.taskId||r.memoId||r.title==='晨间简报' ? encryptField(r.body) : r.body,
    r.solutions ? JSON.stringify(r.solutions) : null, r.taskId ?? null, r.level ?? 'normal', r.memoId ?? null)
}

export function listReminders(limit = 30): ReminderItem[] {
  if (!db) return []
  const rows = db
    .prepare('SELECT * FROM reminders WHERE dismissed = 0 ORDER BY ts DESC LIMIT ?')
    .all(limit) as unknown as Array<{ id: string; ts: number | bigint; kind: string; title: string; body: string; solutions: string | null; task_id:number|null; level?:string; memo_id?:string|null }>
  return rows.map((r) => ({
    id: r.id,
    ts: Number(r.ts),
    kind: r.kind as ReminderItem['kind'],
    level: (r.level ?? 'normal') as ReminderItem['level'],
    title: r.memo_id?decryptField(r.title):r.title,
    taskId:r.task_id ?? undefined,
    memoId:r.memo_id ?? undefined,
    body: r.task_id||r.memo_id||r.title==='晨间简报' ? decryptField(r.body) : r.body,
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

// 只取所选来源的摘要，不读取原始 URL、窗口标题或其他元数据。
export function memoSources(day: string, source: 'browser'|'clipboard') {
  if (!db) throw Error('存储未就绪')
  return db.prepare(`SELECT ts, app, object, summary_enc FROM events_raw
    WHERE day=? AND source=? AND action=? AND sensitive=0 AND idle=0
    ORDER BY ts DESC, id DESC LIMIT 100`).all(day, source, source==='browser'?'visit':'copy')
    .map(r=>({ts:Number(r.ts),app:String(r.app),domain:String(r.object??''),text:decryptField(String(r.summary_enc))}))
}

export function candidateRows(day:string,source:SourceType,after:number){
  if(!db)return []
  return db.prepare(`SELECT id,ts,app,object,action,summary_enc FROM events_raw
    WHERE day=? AND source=? AND id>? AND sensitive=0 AND idle=0
    ORDER BY id ASC LIMIT 500`).all(day,source,after)
    .map(r=>({source,id:Number(r.id),ts:Number(r.ts),app:String(r.app),object:String(r.object??''),
        action:String(r.action),text:decryptField(String(r.summary_enc))}))
}

// 备忘录独立于采集日志。只合并同一条笔记的连续修改，退出或迁移前落盘。
type MemoWrite = {
  value: Memo
  timer: ReturnType<typeof setTimeout>
  done: Promise<void>
  resolve: () => void
  reject: (error: unknown) => void
}
const edits = new Map<string, MemoWrite>()

function commitMemo(id: string): void {
  const work = edits.get(id)
  if (!work) return
  clearTimeout(work.timer)
  edits.delete(id)
  try {
    if (!db) throw Error('存储未就绪')
    const { title, body, pinned, archived, updatedAt, reminder } = work.value
    const content = encryptField(JSON.stringify({ title, body, capture:work.value.capture }))
    const reminderJson = reminder ? JSON.stringify(reminder) : null
    db.prepare(`INSERT INTO memos (id, content_enc, updated_at, pinned, archived, reminder_json)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      content_enc=excluded.content_enc, updated_at=excluded.updated_at,
      pinned=excluded.pinned, archived=excluded.archived`)
      .run(id, content, updatedAt, Number(pinned), Number(archived), reminderJson)
    if(archived)db.prepare('UPDATE reminders SET dismissed=1 WHERE memo_id=?').run(id)
    work.resolve()
  } catch (e) {
    work.reject(e)
  }
}

function flushMemos(): void {
  for (const id of edits.keys()) commitMemo(id)
}

export function saveMemo(value: Memo, immediate = false): Promise<void> {
  if (!db || typeof value?.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(value.id) ||
    typeof value.title !== 'string' || value.title.length > 160 ||
    typeof value.body !== 'string' || value.body.length > 100000 ||
    typeof value.pinned !== 'boolean' || typeof value.archived !== 'boolean') {
    throw Error('备忘录内容无效')
  }
  const id = value.id
  const next = { ...value, updatedAt: Date.now() }
  let pending = edits.get(id)
  if (pending) {
    pending.value = next
  } else {
    let resolve!: () => void, reject!: (reason: unknown) => void
    const done = new Promise<void>((ok, fail) => { resolve = ok; reject = fail })
    pending = { value: next, timer: setTimeout(() => commitMemo(id), 400), done, resolve, reject }
    edits.set(id, pending)
  }
  if (immediate) commitMemo(id)
  return pending.done
}

export function listMemos(): Memo[] {
  if (!db) throw Error('存储未就绪')
  flushMemos()
  const rows = db.prepare('SELECT * FROM memos ORDER BY pinned DESC, updated_at DESC').all()
  const linked = new Set(db.prepare("SELECT DISTINCT memo_id FROM tasks WHERE memo_id IS NOT NULL AND status!='dismissed'").all().map(r=>r.memo_id))
  return rows.map(r => {
    const { title, body, capture } = JSON.parse(decryptField(String(r.content_enc)))
    if (capture?.candidate && linked.has(r.id)) capture.candidate = false
    if (typeof title !== 'string' || typeof body !== 'string') throw Error('备忘录读取失败')
    let reminder: MemoReminder | undefined
    if (r.reminder_json) {
      try {
        const parsed = JSON.parse(String(r.reminder_json)) as MemoReminder
        if (parsed && typeof parsed.hm === 'string' && typeof parsed.nextAt === 'number' && parsed.repeat) reminder = parsed
      } catch { /* 忽略损坏的提醒配置 */ }
    }
    return { id: String(r.id), title, body, updatedAt: Number(r.updated_at),
      pinned: !!r.pinned, archived: !!r.archived, reminder, capture }
  })
}

/** 调度器推进周期提醒的下次触发时间，不改变备忘录内容与更新时间 */
export function updateMemoReminder(id: string, reminder: MemoReminder | null): boolean {
  if (!db || typeof id !== 'string') return false
  commitMemo(id)
  return db.prepare('UPDATE memos SET reminder_json = ? WHERE id = ?').run(
    reminder ? JSON.stringify(reminder) : null, id
  ).changes === 1
}

// Only decrypt notes whose alarm is due. Editing note text never rewinds the scheduler.
export function dueMemoAlarms(now:number){
  if(!db)return []
  const rows=db.prepare(`SELECT id,reminder_json,content_enc FROM memos
    WHERE archived=0 AND reminder_json IS NOT NULL AND
    CASE WHEN json_valid(reminder_json) THEN
      coalesce(json_extract(reminder_json,'$.snoozeUntil'),json_extract(reminder_json,'$.nextAt'))<=? ELSE 0 END`).all(now)
  return rows.flatMap(r=>{
    try{
      const reminder=JSON.parse(String(r.reminder_json)) as MemoReminder
      const {title,body}=JSON.parse(decryptField(String(r.content_enc)))
      if(!reminder.repeat||typeof title!=='string'||typeof body!=='string')return []
      return [{id:String(r.id),reminder,title,body}]
    }catch{return []}
  })
}

export function setMemoAlarm(id:string,r:MemoReminder|null){
  if(!db||typeof id!=='string')throw Error('备忘录不存在')
  commitMemo(id)
  if(!db.prepare('SELECT 1 FROM memos WHERE id=? AND archived=0').get(id))throw Error('备忘录已归档或删除')
  let next:MemoReminder|null=null
  if(r){
    const nextAt=firstOccurrence(r.repeat,r.hm)
    if(!nextAt||nextAt!==r.nextAt||!['normal','important','urgent'].includes(r.level??'important'))throw Error('请检查下次提醒时间')
    next={hm:r.hm,repeat:r.repeat,level:r.level,nextAt}
  }
  updateMemoReminder(id,next)
  db.prepare('UPDATE reminders SET dismissed=1 WHERE memo_id=?').run(id)
  return next
}

export function snoozeMemoAlarm(alert:string,minutes:number,now=Date.now()){
  if(!db||typeof alert!=='string'||!Number.isInteger(minutes)||minutes<1||minutes>2880)return false
  const row=db.prepare(`SELECT m.id,m.reminder_json,r.level FROM reminders r JOIN memos m ON m.id=r.memo_id
    WHERE r.id=? AND r.dismissed=0 AND m.archived=0 AND r.kind='memo'`).get(alert)
  if(!row)return false
  const when=now+minutes*60000, day=new Date(when)
  const r:MemoReminder=row.reminder_json?JSON.parse(String(row.reminder_json)):{
    hm:day.toTimeString().slice(0,5),repeat:{kind:'none',date:dateKey(day)},level:row.level,nextAt:when
  }
  if(r.nextAt<when&&r.repeat.kind!=='none')return false
  if(!updateMemoReminder(String(row.id),{...r,snoozeUntil:when}))return false
  dismissReminder(alert)
  return true
}

export function deleteMemo(id: string): boolean {
  if (!db || typeof id !== 'string') return false
  commitMemo(id)
  return db.prepare('DELETE FROM memos WHERE id = ? AND archived = 1').run(id).changes === 1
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

export function getLinkedStudy(key:string){
  const row=db?.prepare("SELECT id FROM tasks WHERE external_id=? AND source='zhiyuan' AND status!='dismissed' LIMIT 1").get(key)
  return row?getTaskById(Number(row.id)):null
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
  if(status!=='open')db.prepare('UPDATE reminders SET dismissed=1 WHERE task_id=?').run(id)
  db.prepare('UPDATE tasks SET status = ?, done_at = ? WHERE id = ?').run(status, status === 'done' ? Date.now() : null, id)
}

export function setTaskRemind(id: number, hm: string | null): void {
  if (!db) return
  db.prepare('UPDATE reminders SET dismissed=1 WHERE task_id=?').run(id)
  db.prepare('UPDATE tasks SET remind_at = ?, notified_day = NULL, advance=CASE WHEN ? IS NULL THEN 0 ELSE advance END, snooze_at=NULL WHERE id = ?').run(hm,hm,id)
}

export function markTaskNotified(id: number, day: string): void {
  if (!db) return
  db.prepare('UPDATE tasks SET notified_day = ? WHERE id = ?').run(day, id)
}

export function pendingAlerts(now=new Date()){
  if(!db)return []
  const today=dateKey(now)
  // 补发窗口 7 天：远期任务当天没开机（关机/出差）再开机时仍会提示一次，不静默丢失
  const rows=db.prepare(`SELECT * FROM tasks WHERE status='open' AND remind_at IS NOT NULL
    AND (notified_day IS NULL OR notified_day!=day)
    AND (day BETWEEN ? AND ? OR snooze_at IS NOT NULL)
    ORDER BY day,remind_at,id`).all(shiftDate(today,-7),shiftDate(today,1)) as unknown as Parameters<typeof taskRow>[0][]
  return rows.filter(r=>{
    const delta=now.getTime()-(r.snooze_at??(at(r.day,r.remind_at!)-Number(r.advance??0)*60000))
    return delta>=0 && delta<7*86400000
  }).map(taskRow)
}

/** 未来一段时间内的定时任务（不含 fromDay 当天），用于晨间简报预告与提前一天提醒 */
export function futureTasks(fromDay: string, toDay: string): TaskItem[] {
  if (!db) return []
  const rows = db.prepare(`SELECT * FROM tasks WHERE status='open' AND remind_at IS NOT NULL
    AND day > ? AND day <= ? ORDER BY day, remind_at, id`).all(fromDay, toDay) as unknown as Array<Parameters<typeof taskRow>[0]>
  return rows.map(taskRow)
}

export function snoozeTask(id:number, minutes=15){
  if(!db)return false
  const delay=Math.max(1,Math.min(2880,Math.round(Number(minutes)||15)))*60000
  const changed=db.prepare("UPDATE tasks SET snooze_at=?,notified_day=NULL WHERE id=? AND status='open' AND notified_day=day").run(Date.now()+delay,id)
  if(changed.changes)db.prepare('UPDATE reminders SET dismissed=1 WHERE task_id=?').run(id)
  return changed.changes===1
}

export function agendaTasks():TaskItem[]{
  if(!db)return []
  const rows=db.prepare(`SELECT * FROM tasks WHERE status='open' OR (status='done' AND done_at>=?)
    ORDER BY day ASC,remind_at IS NULL,remind_at,id`).all(Date.now()-7*86400000)
  return (rows as unknown as Parameters<typeof taskRow>[0][]).map(taskRow)
}

let undoState:{ids:number[];before:(TaskItem|null)[];after:string;expires:number}|undefined
export function undoPlan(ids:number[]){
  const u=undoState
  if(!db||!u||u.expires<Date.now()||JSON.stringify(ids)!==JSON.stringify(u.ids)||
    u.after!==JSON.stringify(u.ids.map(getTaskById)))return false
  db.exec('BEGIN IMMEDIATE')
  try{
    for(const [i,id] of u.ids.entries()){
      const old=u.before[i]
      if(!old)db.prepare("DELETE FROM tasks WHERE id=? AND status='open'").run(id)
      else db.prepare('UPDATE tasks SET day=?,title_enc=?,remind_at=?,advance=?,est_minutes=?,memo_id=?,source=?,notified_day=?,snooze_at=? WHERE id=?')
        .run(old.day,encryptField(old.title),old.remindAt??null,old.advance??0,old.estMinutes??null,old.memoId??null,old.source,old.notifiedDay??null,old.snoozeAt??null,id)
    }
    db.exec('COMMIT')
    undoState=undefined
    return true
  }catch(e){db.exec('ROLLBACK');throw e}
}

export function scheduleTasks(drafts:AgendaDraft[]){
  if(!db||!Array.isArray(drafts)||!drafts.length||drafts.length>12)throw Error('安排数量无效')
  const ids:number[]=[]
  const before:(TaskItem|null)[]=[]
  db.exec('BEGIN IMMEDIATE')
  try{
    for(const d of drafts){
      const issue=validate(d)
      if(issue)throw Error(issue)
      if(d.memoId && (typeof d.memoId!=='string'||!db.prepare('SELECT 1 FROM memos WHERE id=?').get(d.memoId)))throw Error('关联的备忘录已删除')
      const title=sanitizeText(d.title.trim(),120).text
      const existing=d.id===undefined?null:getTaskById(d.id)
      if(d.id!==undefined && (!existing||existing.status!=='open'||ids.includes(d.id)))throw Error('任务已变化，请刷新')
      before.push(existing)
      if(existing?.source==='zhiyuan'){
        if(d.day!==existing.day||d.title!==existing.title||d.minutes!==(existing.estMinutes??30)||!d.hm||
          (existing.dueAt&&+new Date(d.day+'T'+d.hm)+d.minutes*60000>existing.dueAt))throw Error('学伴只允许调整截止前的本地提醒')
        db.prepare('UPDATE tasks SET remind_at=?, advance=?, notified_day=NULL,snooze_at=NULL WHERE id=?').run(d.hm,d.lead,existing.id)
        ids.push(existing.id)
        continue
      }
      if(listTasks(d.day).some(t=>t.id!==d.id&&sameTitle(t.title)===sameTitle(title)&& (t.remindAt??'')===d.hm))throw Error('同一时刻已有同名安排，请检查')
      if(d.studyKey!==undefined&&(existing||!/^v2:[a-f0-9]{64}$/.test(d.studyKey)||typeof d.subject!=='string'||
          db.prepare("SELECT id FROM tasks WHERE external_id=? AND status!='dismissed'").get(d.studyKey)))throw Error('学伴计划已安排或无效')
      const id=existing?.id??addTask(d.day,title,'manual',d.hm||undefined)
      db.prepare(`UPDATE tasks SET day=?, title_enc=?, remind_at=?, advance=?, est_minutes=?, memo_id=?,
        source='manual', notified_day=NULL,snooze_at=NULL WHERE id=?`)
        .run(d.day,encryptField(title),d.hm||null,d.lead,d.minutes,d.memoId??null,id)
      if(d.studyKey)db.prepare("UPDATE tasks SET source='zhiyuan',external_id=?,subject=? WHERE id=?").run(d.studyKey,d.subject!.slice(0,40),id)
      db.prepare('UPDATE reminders SET dismissed=1 WHERE task_id=?').run(id)
      ids.push(id)
    }
    const after=JSON.stringify(ids.map(getTaskById))
    db.exec('COMMIT')
    undoState={ids,before,after,expires:Date.now()+120000}
    return ids
  }catch(e){db.exec('ROLLBACK');throw e}
}

function taskRow(r: {
  advance?:number
  snooze_at?:number|null
  memo_id?: string | null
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
    memoId:r.memo_id ?? undefined,
    advance:Number(r.advance??0),
    snoozeAt:r.snooze_at??undefined,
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

// ---------- 能耗采样（轻能管家 core.py 送入） ----------

export interface EnergyRow {
  ts: number
  source: string
  cpuPct: number | null
  memPct: number | null
  powerW: number | null
  powerScope: string
  batteryPct: number | null
  plugged: number | null
  apps: Array<{ name: string; powerW: number }>
}

/** 写入一帧；失败静默（采样器不能因为落库问题崩掉） */
export function insertEnergySample(s: PowerSample): void {
  if (!db) return
  try {
    // 只留 Top 8，避免每行几十 KB
    const apps = [...s.apps]
      .sort((a, b) => b.powerW - a.powerW)
      .slice(0, 8)
      .map((a) => ({ name: a.name, powerW: Math.round(a.powerW * 100) / 100 }))
    const day = localDay(s.ts)
    db.prepare(
      `INSERT INTO energy_samples (ts, day, source, cpu_pct, mem_pct, power_w, power_scope, battery_pct, plugged, apps)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      s.ts,
      day,
      s.source,
      s.cpuPct,
      s.memPct ?? null,
      s.powerW,
      s.powerScope,
      s.batteryPct ?? null,
      s.plugged === null || s.plugged === undefined ? null : (s.plugged ? 1 : 0),
      JSON.stringify(apps)
    )
    if (energy?.day === day) {
      if (s.ts < energy.lastTs) energy = undefined
      else energy.add(s.ts, s.powerW, apps)
    }
  } catch { /* 落库失败不影响采样 */ }
}

/** 当天全部能耗行（时间正序；按需限制条数用于曲线） */
export function getEnergyRows(day: string, limit = 20000): EnergyRow[] {
  if (!db) return []
  const rows = db
    .prepare(
      `SELECT ts, source, cpu_pct, mem_pct, power_w, power_scope, battery_pct, plugged, apps
       FROM energy_samples WHERE day = ? ORDER BY ts ASC LIMIT ?`
    )
    .all(day, limit) as unknown as Array<Record<string, unknown>>
  return rows.map((r) => {
    let apps: Array<{ name: string; powerW: number }> = []
    try {
      apps = r.apps ? (JSON.parse(String(r.apps)) as Array<{ name: string; powerW: number }>) : []
    } catch { /* 坏行忽略 */ }
    return {
      ts: Number(r.ts),
      source: String(r.source),
      cpuPct: r.cpu_pct === null ? null : Number(r.cpu_pct),
      memPct: r.mem_pct === null ? null : Number(r.mem_pct),
      powerW: r.power_w === null ? null : Number(r.power_w),
      powerScope: String(r.power_scope ?? 'none'),
      batteryPct: r.battery_pct === null ? null : Number(r.battery_pct),
      plugged: r.plugged === null ? null : Number(r.plugged),
      apps
    }
  })
}

/** 今日能耗聚合：Wh 积分 + 峰值 + 应用排行 + 近 2 小时曲线 */
export function aggregateEnergy(
  day: string,
  capacityWh: number | null,
  windowMs = 2 * 3600_000
): Omit<EnergyToday, 'latest' | 'running' | 'message'> {
  if (!energy || energy.day !== day) {
    const acc = new EnergyAccumulator(day)
    if (db) {
      // 不使用曲线查询的条数上限：2 秒间隔下每天可达 43200 帧。
      const query = db.prepare(
        'SELECT ts, power_w, apps FROM energy_samples WHERE day = ? ORDER BY ts, id'
      )
      for (const row of query.iterate(day)) {
        let apps: EnergyRow['apps'] = []
        try {
          const parsed = JSON.parse(String(row.apps))
          if (Array.isArray(parsed)) apps = parsed
        } catch { /* 坏行仍可统计整机功率 */ }
        acc.add(Number(row.ts), row.power_w === null ? null : Number(row.power_w), apps)
      }
      energy = acc
    }
    return acc.snapshot(capacityWh, windowMs)
  }
  return energy.snapshot(capacityWh, windowMs)
}

// ---------- 系统通知摘要（可选数据源，标题/正文加密存储，保留 7 天） ----------

export interface NotifRowInput {
  id: string
  ts: number
  day: string
  app: string
  title: string
  body: string
  important: boolean
}

export function insertNotifications(rows: NotifRowInput[]): number {
  if (!db || !rows.length) return 0
  const stmt = db.prepare(
    'INSERT OR IGNORE INTO notifications (id, ts, day, app, title_enc, body_enc, important) VALUES (?, ?, ?, ?, ?, ?, ?)'
  )
  let added = 0
  db.exec('BEGIN')
  try {
    for (const r of rows) {
      const res = stmt.run(r.id, r.ts, r.day, r.app, encryptField(r.title), encryptField(r.body), r.important ? 1 : 0)
      if (Number(res.changes) > 0) added++
    }
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
  return added
}

export function listNotifications(limit = 80): NotifItem[] {
  if (!db) return []
  const n = Math.max(1, Math.min(500, Math.round(limit)))
  const rows = db.prepare('SELECT * FROM notifications ORDER BY ts DESC LIMIT ?').all(n) as unknown as Array<{
    id: string
    ts: number
    app: string
    title_enc: string
    body_enc: string
    important: number
  }>
  return rows.map((r) => ({
    id: r.id,
    ts: Number(r.ts),
    app: r.app,
    title: decryptField(r.title_enc),
    body: decryptField(r.body_enc),
    important: !!r.important
  }))
}

export function countNotificationsSince(fromTs: number, toTs: number): number {
  if (!db) return 0
  const r = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE ts >= ? AND ts < ?').get(fromTs, toTs) as
    | { c: number }
    | undefined
  return Number(r?.c ?? 0)
}

export function pruneNotifications(beforeTs: number): number {
  if (!db) return 0
  const res = db.prepare('DELETE FROM notifications WHERE ts < ?').run(beforeTs)
  return Number(res.changes)
}
