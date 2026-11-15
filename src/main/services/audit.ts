// 本地审计日志：开关变更 / 日报生成 / 清理任务 / 热点抓取，全部记录（JSONL，>1MB 轮转保留 3 份）
import fs from 'node:fs'
import path from 'node:path'

let auditFile = ''

export function initAudit(userDataDir: string): void {
  auditFile = path.join(userDataDir, 'audit.log')
}

const MAX_AUDIT_BYTES = 1_000_000

function rotateIfNeeded(): void {
  try {
    const st = fs.statSync(auditFile)
    if (st.size < MAX_AUDIT_BYTES) return
    const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
    fs.renameSync(auditFile, `${auditFile}.${stamp}.log`)
    const dir = path.dirname(auditFile)
    const olds = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith('audit.log.'))
      .sort()
      .reverse()
    for (const f of olds.slice(3)) {
      try { fs.rmSync(path.join(dir, f), { force: true }) } catch { /* 忽略 */ }
    }
    audit('audit:rotate', { stamp })
  } catch { /* 忽略 */ }
}

export function audit(action: string, detail?: Record<string, unknown>): void {
  if (!auditFile) return
  const line = JSON.stringify({ ts: Date.now(), action, detail: detail ?? {} })
  try {
    rotateIfNeeded()
    fs.appendFileSync(auditFile, line + '\n', 'utf8')
  } catch { /* 审计失败不阻断主流程 */ }
}

export function tailAudit(n = 100): { ts: number; action: string; detail: Record<string, unknown> }[] {
  if (!auditFile || !fs.existsSync(auditFile)) return []
  try {
    const raw = fs.readFileSync(auditFile, 'utf8')
    const lines = raw.split('\n').filter((l) => l.trim())
    return lines.slice(-n).map((l) => {
      try {
        return JSON.parse(l)
      } catch {
        return { ts: 0, action: 'corrupt', detail: { line: l } }
      }
    })
  } catch {
    return []
  }
}
