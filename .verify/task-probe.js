// 端到端验证：插入一条 remind_at = 1 分钟后的任务，等调度器命中到点提醒
const { app, safeStorage } = require('electron')
const { createHash, createDecipheriv } = require('node:crypto')
const fs = require('node:fs')

app.whenReady().then(async () => {
  try {
    const keyFile = 'C:/Users/lenovo/AppData/Roaming/今日镜/keys/master.key'
    const plain = safeStorage.decryptString(fs.readFileSync(keyFile))
    const key = createHash('sha256').update(plain, 'utf8').digest()
    const enc = (text) => {
      const iv = require('node:crypto').randomBytes(12)
      const c = require('node:crypto').createCipheriv('aes-256-gcm', key, iv)
      const ct = Buffer.concat([c.update(text, 'utf8'), c.final()])
      return 'enc1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64')
    }
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync('C:/Users/lenovo/AppData/Roaming/今日镜/today-mirror.db')
    const d = new Date(Date.now() + 60_000)
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    db.prepare(
      'INSERT INTO tasks (day, title_enc, status, source, remind_at, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(day, enc('【自检】任务到点提醒测试'), 'open', 'manual', hm, Date.now())
    console.log('inserted task, remind_at =', hm, 'day =', day)
    db.close()
  } catch (e) {
    console.error('probe error:', e)
  }
  app.quit()
})
