// 端到端验证探针：在 Electron 上下文中用 DPAPI 还原主密钥，解密 DB 字段核对脱敏与加密往返
const { app, safeStorage } = require('electron')
const { createHash, createDecipheriv } = require('node:crypto')
const fs = require('node:fs')

app.whenReady().then(() => {
  try {
    const keyFile = 'C:/Users/lenovo/AppData/Roaming/今日镜/keys/master.key'
    const plain = safeStorage.decryptString(fs.readFileSync(keyFile))
    const key = createHash('sha256').update(plain, 'utf8').digest()
    const dec = (stored) => {
      if (!stored || !stored.startsWith('enc1:')) return stored ?? ''
      const buf = Buffer.from(stored.slice(5), 'base64')
      const iv = buf.subarray(0, 12)
      const tag = buf.subarray(12, 28)
      const ct = buf.subarray(28)
      const d = createDecipheriv('aes-256-gcm', key, iv)
      d.setAuthTag(tag)
      return Buffer.concat([d.update(ct), d.final()]).toString('utf8')
    }
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync('C:/Users/lenovo/AppData/Roaming/今日镜/today-mirror.db', { readOnly: true })

    console.log('=== 剪贴板事件（解密后）===')
    for (const r of db.prepare("SELECT ts, sensitive, summary_enc FROM events_raw WHERE source='clipboard' ORDER BY ts DESC LIMIT 6").all()) {
      console.log('sens=' + r.sensitive, '|', dec(r.summary_enc).slice(0, 100))
    }
    console.log('=== 文件事件对象（object 列存明文摘要）===')
    for (const r of db.prepare("SELECT object, action FROM events_raw WHERE source='file' ORDER BY ts DESC LIMIT 8").all()) {
      console.log(r.action, '|', r.object)
    }
    console.log('=== 应用事件（解密后含窗口标题）===')
    for (const r of db.prepare("SELECT app, title_enc, summary_enc FROM events_raw WHERE source='app' ORDER BY ts DESC LIMIT 5").all()) {
      console.log(r.app, '| title:', dec(r.title_enc).slice(0, 50), '| summary:', dec(r.summary_enc).slice(0, 50))
    }
    console.log('browser events:', db.prepare("SELECT COUNT(*) c FROM events_raw WHERE source='browser'").get().c)
    console.log('system events:', db.prepare("SELECT COUNT(*) c FROM events_raw WHERE source='system'").get().c)
    const hsRow = db.prepare("SELECT day, json_enc FROM hotspots WHERE kind='external' ORDER BY day DESC LIMIT 1").get()
    const hs = JSON.parse(dec(hsRow.json_enc))
    console.log('=== 外部热点（' + hsRow.day + ' 抓取 ' + new Date(hs.fetchedAt).toLocaleTimeString('zh-CN') + '）===')
    const byKind = {}
    for (const it of hs.items) byKind[it.sourceKind] = (byKind[it.sourceKind] ?? 0) + 1
    console.log('分类统计:', JSON.stringify(byKind))
    for (const it of hs.items.slice(0, 5)) console.log(it.rank, '[' + it.sourceKind + ']', it.source, '|', it.title.slice(0, 40), '|', (it.heat ?? '-'))
    const politics = hs.items.filter((i) => i.sourceKind === 'politics').slice(0, 3)
    console.log('=== 时政条目示例 ===')
    for (const it of politics) console.log(' -', it.source, '|', it.title.slice(0, 36), '|', it.summary.slice(0, 30))
    console.log('failed sources:', hs.failedSources.map((f) => f.source).join(', ') || '（无）')
    const rep = JSON.parse(dec(db.prepare('SELECT json_enc FROM reports').get().json_enc))
    console.log('=== 日报 oneLiner ===', rep.oneLiner)
    
  console.log('=== 最新 app 事件（库内解密）===')
  for (const r of db.prepare("SELECT ts, summary_enc FROM events_raw WHERE source='app' ORDER BY ts DESC LIMIT 6").all()) {
    console.log(new Date(Number(r.ts)).toTimeString().slice(0,8), '|', dec(r.summary_enc).slice(0, 60))
  }
  db.close()
  } catch (e) {
    console.error('probe error:', e)
  }
  app.quit()
})
