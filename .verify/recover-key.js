// 密钥恢复工具（纯 JS，无 TS 语法——.js 文件会被 Electron 当 CommonJS 加载）：
// 阶段1(decrypt) 用旧数据目录上下文解开主密钥 → 输出 base64
// 阶段2(encrypt) 用新数据目录上下文重加密 → 写回 keys/master.key
// 用法：electron recover-key.js decrypt <keyFile> ；KEY_B64=<b64> electron recover-key.js encrypt <keyFile>
const { app, safeStorage } = require('electron')
const fs = require('node:fs')

const mode = process.argv[2]
const keyFile = process.argv[3]

app.whenReady().then(() => {
  try {
    if (mode === 'decrypt') {
      const blob = fs.readFileSync(keyFile)
      const raw = safeStorage.decryptString(blob) // base64(32B)
      console.log('KEY_B64=' + raw)
    } else if (mode === 'encrypt') {
      const raw = Buffer.from(process.env.KEY_B64 ?? '', 'base64').toString('base64') // 归一
      const blob = safeStorage.encryptString(raw)
      fs.writeFileSync(keyFile, blob)
      const check = safeStorage.decryptString(fs.readFileSync(keyFile))
      console.log('re-encrypted ok, roundtrip:', check === raw ? 'PASS' : 'FAIL')
    } else {
      console.log('unknown mode')
    }
  } catch (e) {
    console.error('recover error:', String(e && e.message ? e.message : e))
  }
  app.quit()
})
