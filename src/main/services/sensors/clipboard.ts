// 剪贴板传感器：2 秒轮询文本变化；敏感模式检测；用户排除关键词整条跳过
import { clipboard } from 'electron'
import type { UnifiedEvent } from '../../../../shared/types'
import { sanitizeText, detectSensitiveTypes } from '../sanitize'
import { isClipboardExcluded } from './exclusions'

export class ClipboardSensor {
  private timer: NodeJS.Timeout | null = null
  private _running = false
  private lastText = ''

  constructor(private emit: (e: UnifiedEvent) => void) {}

  get running(): boolean {
    return this._running
  }

  start(): void {
    if (this._running) return
    this._running = true
    this.lastText = ''
    this.timer = setInterval(() => this.poll(), 2000)
  }

  stop(): void {
    this._running = false
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private poll(): void {
    if (!this._running) return
    // Electron 新版类型中 readText 可为 Promise；统一按 Promise 处理
    void Promise.resolve(clipboard.readText())
      .then((text) => this.handleText(text))
      .catch(() => { /* 忽略本轮 */ })
  }

  private handleText(text: string): void {
    if (!this._running) return
    try {
      if (!text || text === this.lastText) return
      this.lastText = text
      if (isClipboardExcluded(text)) return

      const types = detectSensitiveTypes(text)
      if (types.length > 0) {
        // 敏感内容：绝不保留原文
        this.emit({
          ts: Date.now(),
          source: 'clipboard',
          app: '剪贴板',
          object: 'text',
          action: 'copy',
          summary: `[敏感剪贴板] 检测到 ${types.join('、')}`,
          sensitive: true,
          meta: { types: types.join(','), length: text.length }
        })
        return
      }
      const len = text.length
      const snippet = len > 4000 ? `长文本复制（${len} 字符）：${text.slice(0, 80)}` : text.slice(0, 120)
      const s = sanitizeText(snippet, 140)
      this.emit({
        ts: Date.now(),
        source: 'clipboard',
        app: '剪贴板',
        object: 'text',
        action: 'copy',
        summary: s.text,
        sensitive: s.sensitive,
        meta: { length: len }
      })
    } catch { /* 忽略本轮 */ }
  }
}
