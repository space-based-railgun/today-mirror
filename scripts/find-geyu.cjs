// 搜索「鸽语 1.5」：扫描桌面/下载/文档/E盘根目录等常见位置
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')

const KEYWORD = '鸽语'
const roots = [
  path.join(os.homedir(), 'Desktop'),
  path.join(os.homedir(), 'Downloads'),
  path.join(os.homedir(), 'Documents'),
  'E:\\',
  'D:\\',
  path.join(os.homedir(), '.ollama', 'models')
]

const hits = []
function walk(dir, depth) {
  if (depth > 3 || hits.length > 40) return
  let entries = []
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const e of entries) {
    const full = path.join(dir, e.name)
    if (e.name.includes(KEYWORD)) {
      let size = 0
      try {
        size = e.isDirectory() ? 0 : fs.statSync(full).size
      } catch { /* 忽略 */ }
      hits.push(`${e.isDirectory() ? '[目录]' : `[文件 ${Math.round(size / 1024)}KB]`} ${full}`)
    }
    if (e.isDirectory() && !e.name.startsWith('.')) walk(full, depth + 1)
  }
}

for (const r of roots) {
  if (fs.existsSync(r)) {
    walk(r, 0)
  }
}
console.log(hits.length ? hits.join('\n') : '（未找到包含「鸽语」的文件/目录）')
