// 排除名单过滤：应用 / 窗口标题 / 域名 / 文件夹 / 剪贴板关键词
import { getConfig } from '../config'

function norm(s: string): string {
  return (s ?? '').toLowerCase().trim()
}

export function isAppExcluded(app: string): boolean {
  const a = norm(app)
  if (!a) return false
  return getConfig().exclusions.apps.some((x) => norm(x) && a.includes(norm(x)))
}

export function isTitleExcluded(title: string): boolean {
  const t = norm(title)
  if (!t) return false
  return getConfig().exclusions.titles.some((x) => norm(x) && t.includes(norm(x)))
}

export function isDomainExcluded(domain: string): boolean {
  const d = norm(domain)
  if (!d) return false
  return getConfig().exclusions.domains.some((x) => {
    const n = norm(x)
    if (!n) return false
    return d === n || d.endsWith('.' + n) || d.includes(n)
  })
}

export function isFolderExcluded(fullPath: string): boolean {
  const p = norm(fullPath).replace(/\\/g, '/')
  if (!p) return false
  return getConfig().exclusions.folders.some((x) => {
    const n = norm(x).replace(/\\/g, '/')
    if (!n) return false
    return p.startsWith(n) || p.includes(n)
  })
}

export function isClipboardExcluded(text: string): boolean {
  const t = norm(text)
  if (!t) return false
  return getConfig().exclusions.clipboardKeywords.some((x) => norm(x) && t.includes(norm(x)))
}
