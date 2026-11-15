// 一次性迁移：把今日镜数据迁到 E:\今日镜\data，导出目录设为 E:\今日镜\导出，写指针文件
// 必须在应用已停止时执行
const fs = require('node:fs')
const path = require('node:path')

const SRC = 'C:/Users/lenovo/AppData/Roaming/今日镜'
const DATA_DST = 'E:/今日镜/data'
const EXPORT_DST = 'E:/今日镜/导出'

function copyIfExist(src, dst) {
  if (!fs.existsSync(src)) return 0
  fs.copyFileSync(src, dst)
  return 1
}

function copyDir(src, dst) {
  if (!fs.existsSync(src)) return 0
  fs.mkdirSync(dst, { recursive: true })
  let n = 0
  for (const f of fs.readdirSync(src)) {
    fs.copyFileSync(path.join(src, f), path.join(dst, f))
    n++
  }
  return n
}

// 1. 目标目录
fs.mkdirSync(DATA_DST, { recursive: true })
fs.mkdirSync(EXPORT_DST, { recursive: true })

// 2. 复制数据文件（应用已停止，db/wal 一致；Local State 含 os_crypt 密钥，safeStorage 解密必需）
let copied = 0
for (const f of ['config.json', 'today-mirror.db', 'today-mirror.db-wal', 'today-mirror.db-shm', 'audit.log', 'Local State']) {
  copied += copyIfExist(path.join(SRC, f), path.join(DATA_DST, f))
}
for (const f of fs.readdirSync(SRC)) {
  if (f.startsWith('audit.log.')) copied += copyIfExist(path.join(SRC, f), path.join(DATA_DST, f))
}
copied += copyDir(path.join(SRC, 'keys'), path.join(DATA_DST, 'keys'))

// 3. 目标 config 设导出目录
const cfgPath = path.join(DATA_DST, 'config.json')
const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'))
cfg.exportDir = EXPORT_DST.replace(/\//g, '\\')
fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8')

// 4. 指针文件写在原始默认目录（启动时读取）
fs.writeFileSync(path.join(SRC, 'data-dir.txt'), DATA_DST, 'utf8')

console.log(`迁移完成：复制 ${copied} 项 → ${DATA_DST}`)
console.log(`导出目录：${cfg.exportDir}`)
console.log(`指针文件：${path.join(SRC, 'data-dir.txt')}`)
