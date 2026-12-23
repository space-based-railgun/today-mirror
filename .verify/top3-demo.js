// 端到端验证：真实任务池 → AI 今日三件事
const { app, safeStorage } = require('electron')
const { createHash, createDecipheriv } = require('node:crypto')
const fs = require('node:fs')

app.whenReady().then(async () => {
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
    const open = db
      .prepare("SELECT id, title_enc, source FROM tasks WHERE status='open' ORDER BY created_at ASC")
      .all()
      .map((r) => ({ id: Number(r.id), title: dec(r.title_enc), source: r.source }))
    db.close()
    console.log('=== 当前未完成任务池 ===')
    open.forEach((t) => console.log(' ·', t.title.slice(0, 50)))

    if (open.length <= 3) {
      console.log('任务池 ≤ 3 条，无需挑选')
      app.quit()
      return
    }
    const listText = open.map((t, i) => `${i + 1}. ${t.title}（${t.source === 'auto' ? '从活动提炼' : '手动添加'}）`).join('\n')
    const prompt = `你是「今日镜」的本地助理。用户是个不想整理任务的人，任务池里堆了一堆，请从下面 ${open.length} 条任务中挑出今天最值得做的 3 条。
挑选标准：反复修改中的文件相关任务优先；具体可完成的优先；与近期活动相关的优先；明显过时的靠后。
任务列表：
${listText}
近期活动参考：electron(今日镜) 开发、ZCode 开发
只输出 3 条任务的原文（每行一条，以 - 开头），不要改动文字，不要其他内容。`
    const res = await fetch('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'qwen2.5:7b', messages: [{ role: 'user', content: prompt }], stream: false, options: { temperature: 0.3, num_predict: 160 } }),
      signal: AbortSignal.timeout(120000)
    })
    const j = await res.json()
    console.log('=== AI 挑选的今日三件事 ===')
    console.log((j.message?.content ?? '').trim())
  } catch (e) {
    console.error('probe error:', e)
  }
  app.quit()
})
