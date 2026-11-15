// PowerShell 执行工具：单次执行 + 常驻流式执行（零原生依赖的 Win32 传感器通道）
import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable } from 'node:stream'
import { createInterface } from 'node:readline'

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

export interface PersistentPs {
  child: ChildProcessByStdio<null, Readable, Readable>
  stop(): void
}

/** 常驻 PowerShell：逐行回调 stdout（JSONL 传感器） */
export function spawnPersistentPowerShell(
  script: string,
  onLine: (line: string) => void,
  onExit?: () => void
): PersistentPs {
  const child = spawn(
    POWERSHELL,
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encodePsCommand(script)],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  const rl = createInterface({ input: child.stdout })
  rl.on('line', (line) => {
    const t = line.trim()
    if (t) onLine(t)
  })
  // 吞掉 stderr 防止管道阻塞
  child.stderr.on('data', () => { /* 忽略 */ })
  child.on('close', () => onExit?.())
  child.on('error', () => onExit?.())
  return {
    child,
    stop() {
      try { child.kill() } catch { /* 忽略 */ }
    }
  }
}
