// 浏览器历史传感器：Edge/Chrome History 只读副本增量查询（每 5 分钟）
// 不写原始库、不破解加密；库被锁定时复制读取，失败则本轮跳过。
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { UnifiedEvent } from '../../../../shared/types'
import { sanitizeText } from '../sanitize'
import { isDomainExcluded } from './exclusions'
import { isTitleExcluded } from './exclusions'

const CHROME_EPOCH_OFFSET_MS = 11644473600000

interface ProfileTarget {
  browser: string
  profile: string
  historyPath: string
  /** chrome 时间戳游标（µs since 1601）——超出 JS 安全整数，必须用 BigInt */
  cursorUs: bigint
}

function listProfiles(): ProfileTarget[] {
  const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local')
  const bases = [
    { browser: 'Edge', base: path.join(localAppData, 'Microsoft', 'Edge', 'User Data') },
    { browser: 'Chrome', base: path.join(localAppData, 'Google', 'Chrome', 'User Data') }
  ]
  const out: ProfileTarget[] = []
  const seedUs = BigInt(Date.now() + CHROME_EPOCH_OFFSET_MS - 15 * 60_000) * 1000n
  for (const b of bases) {
    if (!fs.existsSync(b.base)) continue
    const profiles = ['Default', ...fs.readdirSync(b.base).filter((d) => /^Profile \d+$/.test(d))]
    for (const p of profiles) {
      const historyPath = path.join(b.base, p, 'History')
      if (fs.existsSync(historyPath)) {
        out.push({ browser: b.browser, profile: p, historyPath, cursorUs: seedUs })
      }
    }
  }
  return out
}

export class BrowserHistorySensor {
  private timer: NodeJS.Timeout | null = null
  private _running = false
  private targets: ProfileTarget[] = []
  private seen = new Set<string>()
  private tmpDir = ''

  constructor(private emit: (e: UnifiedEvent) => void) {}

  get running(): boolean {
    return this._running
  }

  start(): void {
    if (this._running) return
    this._running = true
    this.targets = listProfiles()
    this.tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'today-mirror-hist-'))
    this.poll()
    this.timer = setInterval(() => this.poll(), 5 * 60_000)
  }

  stop(): void {
    this._running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    try {
      fs.rmSync(this.tmpDir, { recursive: true, force: true })
    } catch { /* 忽略 */ }
  }

  private poll(): void {
    if (!this._running) return
    for (const t of this.targets) {
      try {
        this.queryProfile(t)
      } catch { /* 单个 profile 失败不影响其它 */ }
    }
  }

  private queryProfile(t: ProfileTarget): void {
    const stamp = Date.now()
    const tmpDb = path.join(this.tmpDir, `${t.browser}-${t.profile.replace(/\s+/g, '_')}-${stamp}.db`)
    fs.copyFileSync(t.historyPath, tmpDb)
    const walPath = t.historyPath + '-wal'
    if (fs.existsSync(walPath)) {
      try { fs.copyFileSync(walPath, tmpDb + '-wal') } catch { /* 忽略 */ }
    }
    let db: DatabaseSync | null = null
    try {
      db = new DatabaseSync(tmpDb)
      const stmt = db.prepare(
        `SELECT u.url AS url, u.title AS title, v.visit_time AS vt, v.transition AS tr
         FROM visits v JOIN urls u ON u.id = v.url
         WHERE v.visit_time > ?
         ORDER BY v.visit_time ASC LIMIT 300`
      )
      // Chrome µs 时间戳（约 1.3e16）超出 JS 安全整数：
      // 绑定用 BigInt，读取必须开启 setReadBigInts，否则 node:sqlite 抛 "too large"
      ;(stmt as unknown as { setReadBigInts: (on: boolean) => void }).setReadBigInts(true)
      const rows = stmt.all(t.cursorUs) as unknown as Array<{ url: string; title: string; vt: bigint; tr: bigint }>
      let maxUs = t.cursorUs
      for (const r of rows) {
        const us = r.vt
        if (us > maxUs) maxUs = us
        const tsMs = Math.floor(Number(us / 1000n) - CHROME_EPOCH_OFFSET_MS)
        if (tsMs <= 0 || tsMs > Date.now() + 5000) continue
        const url = String(r.url ?? '')
        if (!/^https?:\/\//i.test(url)) continue
        let domain = ''
        try {
          domain = new URL(url).hostname
        } catch {
          continue
        }
        const key = `${tsMs}|${url}`
        if (this.seen.has(key)) continue
        this.seen.add(key)
        if (this.seen.size > 5000) this.seen.clear()
        if (isDomainExcluded(domain)) continue
        const title = sanitizeText(String(r.title ?? domain), 120)
        if (isTitleExcluded(title.text)) continue
        this.emit({
          ts: tsMs,
          source: 'browser',
          app: t.browser,
          object: domain,
          action: 'visit',
          summary: title.text || domain,
          sensitive: false,
          meta: { profile: t.profile, url }
        })
      }
      t.cursorUs = maxUs
    } finally {
      try { db?.close() } catch { /* 忽略 */ }
      try { fs.rmSync(tmpDb, { force: true }) } catch { /* 忽略 */ }
      try { fs.rmSync(tmpDb + '-wal', { force: true }) } catch { /* 忽略 */ }
    }
  }
}
