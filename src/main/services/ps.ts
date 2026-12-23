// PowerShell 执行工具：单次执行
import { spawn } from 'node:child_process'

const POWERSHELL = 'powershell.exe' // Windows PowerShell 5.1，系统自带

/** 脚本 → base64(UTF-16LE)，避免引号转义地狱 */
export function encodePsCommand(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64')
}

export function runPowerShell(script: string, timeoutMs = 20000): Promise<string> {
  return new Promise((resolve, reject) => {
    let settled = false
    const child = spawn(
      POWERSHELL,
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePsCommand(script)],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    let out = ''
    let err = ''
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      try { child.kill() } catch { /* 忽略 */ }
      reject(new Error('powershell timeout'))
    }, timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d: string) => { out += d })
    child.stderr.on('data', (d: string) => { err += d })
    child.on('close', (code) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (out.trim()) resolve(out)
      else if (code === 0) resolve('')
      else reject(new Error(err.trim() || `powershell exit ${code}`))
    })
    child.on('error', (e) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(e)
    })
  })
}
