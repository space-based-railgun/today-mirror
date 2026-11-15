// 端到端验证：真实屏幕 OCR 内容 → 上下文 → Ollama → 智能任务提炼
const { app, safeStorage } = require('electron')
const { createHash, createDecipheriv, randomBytes } = require('node:crypto')
const fs = require('node:fs')

app.whenReady().then(async () => {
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
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync('E:/今日镜/data/today-mirror.db', { readOnly: true })
    const day = '2026-11-15'
    const screens = db
      .prepare("SELECT summary_enc FROM events_raw WHERE day=? AND source='screen' ORDER BY ts DESC LIMIT 10")
      .all(day)
      .map((r) => dec(r.summary_enc).slice(0, 60))
    db.close()
    console.log('=== 真实屏幕内容（解密）===')
    screens.forEach((s) => console.log(' ·', s.slice(0, 56)))

    const screen = screens.join(' | ')
    const prompt = `你是「今日镜」的本地任务提炼助手。根据用户 ${day} 的电脑活动脱敏统计与屏幕内容摘要，提炼 3-5 条具体、可执行的任务建议。
要求：中文；每行以 - 开头；每条不超过 30 字；必须具体（指向文件、页面主题或问题）；屏幕内容摘要能反映用户正在做什么——据此提炼"继续/完成/整理"类的任务；不要空话套话；不要编造上下文里没有的文件名。
活动统计：
- 高频应用：electron(今日镜) 、ZCode、msedge
- 浏览主题：开发编程 18次、AI 情报 6次
- 屏幕内容摘要（OCR 识别，可能含识别误差）：${screen || '无'}
只输出任务列表，不要其他内容。`
    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'qwen2.5:7b', messages: [{ role: 'user', content: prompt }], stream: false, options: { temperature: 0.4, num_predict: 220 } }),
      signal: AbortSignal.timeout(180000)
    })
    const j = await res.json()
    console.log('=== AI 任务提炼（基于真实屏幕内容）===')
    console.log((j.message?.content ?? '').trim())
  } catch (e) {
    console.error('probe error:', e)
  }
  app.quit()
})
