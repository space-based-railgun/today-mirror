// 验证高分辨率 OCR 的识别质量（解密最新 3 条 screen 摘要）
const { app, safeStorage } = require('electron')
const { createHash, createDecipheriv } = require('node:crypto')
const fs = require('node:fs')

app.whenReady().then(() => {
  try {
    const plain = safeStorage.decryptString(fs.readFileSync('E:/今日镜/data/keys/master.key'))
    const key = createHash('sha256').update(plain, 'utf8').digest()
    const dec = (s) => {
      const buf = Buffer.from(s.slice(5), 'base64')
      const d = createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12))
      d.setAuthTag(buf.subarray(12, 28))
      return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8')
    }
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync('E:/今日镜/data/today-mirror.db', { readOnly: true })
    const rows = db.prepare("SELECT ts, summary_enc FROM events_raw WHERE source='screen' ORDER BY ts DESC LIMIT 3").all()
    for (const r of rows) {
      console.log(new Date(Number(r.ts)).toTimeString().slice(0, 8), '|', dec(r.summary_enc).slice(0, 80))
    }
    db.close()
  } catch (e) {
    console.error('ERR', e)
  }
  app.quit()
})
