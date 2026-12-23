// 端到端验证：真实当日数据 → 上下文 → Ollama → 回答（与应用内 chatAsk 同构）
const { app, safeStorage } = require('electron')
const { createHash, createDecipheriv } = require('node:crypto')
const fs = require('node:fs')

app.whenReady().then(async () => {
  try {
    const keyFile = 'C:/Users/lenovo/AppData/Roaming/今日镜/keys/master.key'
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
    const db = new DatabaseSync('C:/Users/lenovo/AppData/Roaming/今日镜/today-mirror.db', { readOnly: true })
    const rows = db
      .prepare("SELECT ts, app, summary_enc FROM events_raw WHERE day='2026-11-14' AND NOT (source='app' AND idle=1) ORDER BY ts DESC LIMIT 60")
      .all()
    const appCount = {}
    const recent = []
    for (const r of rows) {
      appCount[r.app] = (appCount[r.app] ?? 0) + 1
      if (recent.length < 16) recent.push(`${new Date(Number(r.ts)).toTimeString().slice(0, 5)} ${r.app} ${dec(r.summary_enc).slice(0, 36)}`)
    }
    const topApps = Object.entries(appCount).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([a, c]) => `${a} ${c}条`).join('、')
    db.close()

    const context = [
      `今日统计：事件 ${rows.length} 条`,
      `应用频次：${topApps}`,
      `最近动态：${recent.join(' ｜ ')}`
    ].join('\n')

    const question = '我今天主要在忙什么？顺便评价一下我的专注情况'
    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'qwen2.5:7b',
        messages: [
          { role: 'system', content: `你是「今日镜」的本地助理。只基于上下文回答用户关于自己电脑活动的问题；没有的信息就说不知道；简洁中文（≤150字）。上下文：\n${context}` },
          { role: 'user', content: question }
        ],
        stream: false,
        options: { temperature: 0.4, num_predict: 300 }
      }),
      signal: AbortSignal.timeout(180000)
    })
    const j = await res.json()
    console.log('=== 问 ===', question)
    console.log('=== 答 ===')
    console.log((j.message?.content ?? '').trim())
  } catch (e) {
    console.error('probe error:', e)
  }
  app.quit()
})
