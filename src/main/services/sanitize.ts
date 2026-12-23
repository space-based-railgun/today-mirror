// 脱敏服务：密码/令牌/身份证/银行卡/手机号等敏感模式清洗
// 所有写入存储的 summary/windowTitle 都必须先经过这里。

interface Pattern {
  re: RegExp
  label: string
}

const PATTERNS: Pattern[] = [
  { re: /tmagent_[A-Za-z0-9_-]{36,}/g, label: '令牌' },
  { re: /(?<!\d)1[3-9]\d{9}(?!\d)/g, label: '手机号' },
  { re: /(?<!\d)\d{17}[\dXx](?!\d)/g, label: '身份证' },
  // 连续 16-19 位数字（银行卡常用长度），或 4 位分组形式
  { re: /(?<!\d)\d{16,19}(?!\d)/g, label: '银行卡' },
  { re: /(?<!\d)(?:\d{4}[ -]){3,5}\d{3,4}(?!\d)/g, label: '银行卡' },
  { re: /\b(?:sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|ghu_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|ghs_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})\b/g, label: '令牌' },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g, label: '令牌' },
  { re: /\b(?:Bearer|bearer)\s+[A-Za-z0-9._-]{16,}/g, label: '令牌' },
  { re: /(?:密码|口令|授权码|pwd|password|passwd|secret|api[ _-]?key|token)\s*[:=：]\s*["']?[^"'\s]{4,}/gi, label: '凭据' }
]

const SENSITIVE_LABEL = '[已脱敏:%s]'

/** 文本脱敏：把命中的敏感片段替换为 [已脱敏:类型] */
export function maskSensitive(text: string): string {
  let out = text
  for (const p of PATTERNS) out = out.replace(p.re, SENSITIVE_LABEL.replace('%s', p.label))
  return out
}

/** 敏感性检测：返回命中的敏感类型列表 */
export function detectSensitiveTypes(text: string): string[] {
  const hits: string[] = []
  for (const p of PATTERNS) {
    p.re.lastIndex = 0
    if (p.re.test(text)) hits.push(p.label)
  }
  return hits
}

export interface SanitizeResult {
  text: string
  sensitive: boolean
  types: string[]
}

/** 一步到位：脱敏 + 标记 */
export function sanitizeText(text: string, maxLen = 200): SanitizeResult {
  const clipped = (text ?? '').slice(0, maxLen * 3)
  const types = detectSensitiveTypes(clipped)
  const masked = maskSensitive(clipped)
  const clean = masked
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .slice(0, maxLen)
  return { text: clean, sensitive: types.length > 0, types }
}

const HOME_HINT = '~'

/** 文件路径 → 摘要。showNames=false 时隐藏具体文件名，仅保留目录与扩展名 */
export function filePathSummary(fullPath: string, homeDir: string, showNames: boolean): string {
  try {
    const norm = fullPath.replace(/\\/g, '/')
    let rel = norm
    const homeNorm = homeDir.replace(/\\/g, '/')
    if (norm.toLowerCase().startsWith(homeNorm.toLowerCase())) {
      rel = HOME_HINT + norm.slice(homeNorm.length)
    }
    const m = rel.match(/^(.*[/])([^/]+)$/)
    const dir = m ? m[1] : ''
    const name = m ? m[2] : rel
    if (!showNames) {
      const ext = name.includes('.') ? name.split('.').pop() : ''
      return `${dir}*${ext ? '.' + ext : ''}`
    }
    return rel
  } catch {
    return '(未知路径)'
  }
}
