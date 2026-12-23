// 仅运行配置的本地 Python 工具。探测和单次查询均不阻塞 Electron 主线程。
import { execFile } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { app } from 'electron'

export function runPython(exe: string, args: string[], timeout: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(exe, args, {
      timeout, signal, windowsHide: true, encoding: 'utf8',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' }
    }, (error, stdout) => {
      if (error) reject(error)
      else resolve(stdout.trim())
    })
  })
}

const PROBE_CODE = 'import psutil,sys;print(sys.executable)'
let cache: { preferred?: string; exe: string; until: number } | undefined

export async function resolvePython(preferred?: string, signal?: AbortSignal): Promise<string | null> {
  if (signal?.aborted) return null
  if (cache && cache.preferred === preferred && cache.until > Date.now() && fs.existsSync(cache.exe)) {
    return cache.exe
  }
  const candidates = new Set<string>()
  if (preferred && fs.existsSync(preferred)) candidates.add(preferred)
  candidates.add('py')
  candidates.add('python')
  candidates.add('python3')
  const local = process.env['LOCALAPPDATA']
  if (local) {
    const dir = path.join(local, 'Programs', 'Python')
    try {
      for (const name of (await fs.promises.readdir(dir)).sort().reverse()) {
        candidates.add(path.join(dir, name, 'python.exe'))
      }
    } catch { /* 无本地安装目录 */ }
  }
  for (const exe of candidates) {
    if (signal?.aborted) return null
    const args = ['-c', PROBE_CODE]
    if (/^py(\.exe)?$/i.test(path.basename(exe))) args.unshift('-3')
    try {
      const out = await runPython(exe, args, exe === preferred ? 6000 : 8000, signal)
      if (signal?.aborted) return null
      if (out && fs.existsSync(out)) {
        cache = { preferred, exe: out, until: Date.now() + 600_000 }
        return out
      }
    } catch { /* 未安装 psutil 或无法运行，继续尝试 */ }
  }
  return null
}

/** core.py 位置：配置 > 桌面「轻能管家-Windows桌面版」> 应用内 resources 副本 */
export function resolveCoreScript(preferred?: string): string | null {
  const candidates: string[] = []
  if (preferred) candidates.push(preferred)
  candidates.push(path.join(os.homedir(), 'Desktop', '轻能管家-Windows桌面版', 'core.py'))
  try {
    candidates.push(path.join(app.getAppPath(), 'resources', 'guardian-core.py'))
  } catch { /* app 未就绪 */ }
  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) return file
    } catch { /* 忽略 */ }
  }
  return null
}
