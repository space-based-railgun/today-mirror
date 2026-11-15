// 数据目录重定向：把 %APPDATA%/今日镜 整体迁移到其它盘（如 E:\今日镜\data）
// 机制：迁移时复制数据文件到目标目录，并在【原始默认目录】写指针文件 data-dir.txt，
// 主进程启动时（app ready 前）读取指针并 app.setPath('userData', target)。
import * as fs from 'node:fs'
import * as path from 'node:path'

let pointerFile = ''
let currentDir = ''

/** 启动时注入：defaultDir = 未重定向的 %APPDATA%/今日镜 */
export function initDataDir(defaultDir: string): { redirected: boolean; dir: string } {
  pointerFile = path.join(defaultDir, 'data-dir.txt')
  let dir = defaultDir
  try {
    const target = fs.readFileSync(pointerFile, 'utf8').trim()
    if (target && fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      dir = target
    }
  } catch { /* 无指针，用默认 */ }
  currentDir = dir
  return { redirected: dir !== defaultDir, dir }
}

export function getCurrentDataDir(): string {
  return currentDir
}

/** 迁移：停止采集/关闭 DB 由调用方负责。复制数据文件 → 写指针 → 返回结果（调用方随后重启应用） */
export function migrateDataDir(target: string, defaultDir: string, closeDb: () => void): { ok: boolean; message: string } {
  const dest = target.trim()
  if (!/^[a-zA-Z]:[\\/]/.test(dest)) return { ok: false, message: '目标必须是绝对路径（如 E:\\今日镜\\data）' }
  if (path.resolve(dest).toLowerCase() === path.resolve(currentDir).toLowerCase()) {
    return { ok: false, message: '目标与当前数据目录相同' }
  }
  try {
    fs.mkdirSync(dest, { recursive: true })
    closeDb()
    const files = [
      'config.json',
      'today-mirror.db',
      'today-mirror.db-wal',
      'today-mirror.db-shm',
      'audit.log'
    ]
    let copied = 0
    for (const f of files) {
      const src = path.join(currentDir, f)
      if (fs.existsSync(src)) {
        fs.copyFileSync(src, path.join(dest, f))
        copied++
      }
    }
    // 审计归档
    for (const f of fs.readdirSync(currentDir)) {
      if (f.startsWith('audit.log.')) {
        try { fs.copyFileSync(path.join(currentDir, f), path.join(dest, f)) } catch { /* 忽略 */ }
      }
    }
    // 密钥目录整体复制
    const keysSrc = path.join(currentDir, 'keys')
    if (fs.existsSync(keysSrc)) {
      const keysDst = path.join(dest, 'keys')
      fs.mkdirSync(keysDst, { recursive: true })
      for (const f of fs.readdirSync(keysSrc)) {
        fs.copyFileSync(path.join(keysSrc, f), path.join(keysDst, f))
      }
      copied++
    }
    // 指针文件写在【原始默认目录】，重启后才能找到
    fs.writeFileSync(path.join(defaultDir, 'data-dir.txt'), dest, 'utf8')
    return { ok: true, message: `已复制 ${copied} 项到 ${dest}，重启后生效` }
  } catch (e) {
    return { ok: false, message: `迁移失败：${String((e as Error).message ?? e)}` }
  }
}
