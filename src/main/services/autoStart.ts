// 开机自启：通过 Windows 启动项（HKCU\...\Run，值名「今日镜」）在登录后自动启动今日镜
// 以系统实际登记状态为准：界面开关只调用 applyAutoStart，读状态走 getAutoStart
import { app } from 'electron'
import * as path from 'node:path'
import type { AutoStartState } from '../../../shared/types'
import { getConfig, setGeneral } from './config'

/** 登录自启时附加的参数：主进程据此静默启动（不弹主窗口，只常驻托盘） */
export const AUTO_START_FLAG = '--autostart'
const REG_NAME = '今日镜'

/** Electron 在 Windows 上原样拼接 args，路径含空格时必须自行加引号 */
function quoteIfNeeded(arg: string): string {
  return /\s/.test(arg) && !/^".*"$/.test(arg) ? `"${arg}"` : arg
}

/** 当前运行方式对应的启动命令：打包版直接启动 exe；开发版用 electron.exe 拉起应用目录 */
function launchTarget(): { path: string; args: string[] } {
  if (app.isPackaged) return { path: process.execPath, args: [AUTO_START_FLAG] }
  return { path: process.execPath, args: [quoteIfNeeded(app.getAppPath()), AUTO_START_FLAG] }
}

function commandLine(): string {
  const t = launchTarget()
  return [t.path, ...t.args].map(quoteIfNeeded).join(' ')
}

function samePath(a: string, b: string): boolean {
  const norm = (p: string) => path.normalize(p).replace(/[\\/]+$/, '').toLowerCase()
  return norm(a) === norm(b)
}

/**
 * 读取本应用登记的那一条启动项：
 * getLoginItemSettings().openAtLogin 只按默认 AppUserModelId 查找，识别不了自定义名称「今日镜」，
 * 因此改查 launchItems（含用户在任务管理器里禁用后的 enabled 状态）。
 */
function readOpenAtLogin(): boolean {
  const t = launchTarget()
  const s = app.getLoginItemSettings({ path: t.path, args: t.args })
  const mine = (s.launchItems ?? []).find((i) => i.name === REG_NAME && samePath(i.path, t.path))
  return !!mine?.enabled
}

export function getAutoStart(): AutoStartState {
  try {
    return { enabled: readOpenAtLogin(), supported: true, command: commandLine() }
  } catch (e) {
    return { enabled: false, supported: false, error: String((e as Error).message ?? e), command: commandLine() }
  }
}

/** 写入/移除系统启动项，并把结果回写到配置（配置仅作显示与审计，不参与判断） */
export function applyAutoStart(enabled: boolean): AutoStartState {
  try {
    const t = launchTarget()
    app.setLoginItemSettings({ openAtLogin: enabled, path: t.path, args: t.args, name: REG_NAME, enabled })
    const actual = readOpenAtLogin()
    if (getConfig().autoStart !== actual) setGeneral({ autoStart: actual })
    if (actual !== enabled) {
      return {
        enabled: actual,
        supported: true,
        error: enabled ? '系统未接受启动项注册（可能被安全软件拦截）' : '启动项未能移除，请检查任务管理器 → 启动应用',
        command: commandLine()
      }
    }
    return { enabled: actual, supported: true, command: commandLine() }
  } catch (e) {
    return { enabled: false, supported: false, error: String((e as Error).message ?? e), command: commandLine() }
  }
}

/** 启动时对齐配置：用户可能已在任务管理器里禁用/删除了启动项，以系统实际状态为准 */
export function syncAutoStartState(): boolean {
  const state=getAutoStart()
  if(!state.supported)return false
  const enabled = state.enabled
  if (getConfig().autoStart !== enabled) setGeneral({ autoStart: enabled })
  return enabled
}
