// 存量清理：删今天的噪音任务（nt_msg/db-wal 等）与「同名既有完成版」的重复 open 任务
const { app, safeStorage } = require('electron')
const { createHash, createDecipheriv } = require('node:crypto')
const fs = require('node:fs')

app.whenReady().then(() => {
  try {
    const keyFile = 'E:/今日镜/data/keys/master.key'
    const plain = safeStorage.decryptString(fs.readFileSync(keyFile))
    const key = createHash('sha256').update(plain, 'utf8').digest()
    const dec = (s) => {
      if (!s || !s.startsWith('enc1:')) return s ?? ''
      const buf = Buffer.from(s.slice(5), 'base64')
      const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12))
      d.setAuthTag(buf.subarray(12, 28))
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8')
    }
    const NOISE = /db-wal|db-shm|db-journal|nt_msg|xwechat|\.db\b|\.db$/i
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync('E:/今日镜/data/today-mirror.db')
    const rows = db.prepare('SELECT id, title_enc, status FROM tasks ORDER BY id').all()
    const decRows = rows.map((r) => ({ id: Number(r.id), title: dec(r.title_enc), status: r.status }))
    const doneTitles = new Set(decRows.filter((r) => r.status === 'done').map((r) => r.title.toLowerCase()))
    let deleted = 0
    const del = db.prepare('DELETE FROM tasks WHERE id = ?')
    for (const r of decRows) {
      const isNoise = NOISE.test(r.title)
      const dupOfDone = r.status === 'open' && doneTitles.has(r.title.toLowerCase())
      if (isNoise || dupOfDone) {
        del.run(r.id)
        deleted++
        console.log('deleted:', r.status, '|', r.title.slice(0, 50), isNoise ? '(噪音)' : '(已完成同名)')
      }
    }
    console.log('deleted total:', deleted, '| remaining:', decRows.length - deleted)
    db.close()
  } catch (e) {
    console.error('probe error:', e)
  }
  app.quit()
})
