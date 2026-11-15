// 文件事件传感器：监听 桌面/文档/下载 的创建与修改（chokidar，纯 JS）
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { watch, type FSWatcher } from 'chokidar'
import type { UnifiedEvent } from '../../../../shared/types'
import { sanitizeText, filePathSummary } from '../sanitize'
import { isFolderExcluded } from './exclusions'
import { getConfig } from '../config'

// 默认降噪：应用内部数据库/缓存/临时文件不记录（微信 xwechat_files 的消息库写入曾经刷屏）
import { FILE_NOISE_RE } from '../noise'

const NOISE_RE = FILE_NOISE_RE

export class FileSensor {
  private watcher: FSWatcher | null = null
  private _running = false

  constructor(private emit: (e: UnifiedEvent) => void) {}

  get running(): boolean {
    return this._running
  }

  start(): void {
    if (this._running) return
    this._running = true
    const home = os.homedir()
    const dirs = ['Desktop', 'Documents', 'Downloads']
      .map((d) => path.join(home, d))
      .filter((d) => fs.existsSync(d))
    if (dirs.length === 0) return

    this.watcher = watch(dirs, {
      ignoreInitial: true,
      depth: 4,
      awaitWriteFinish: { stabilityThreshold: 700, pollInterval: 120 },
      ignored: (p: string) => NOISE_RE.test(p)
    })

    const handle = (action: 'create' | 'modify') => (p: string) => {
      if (!this._running) return
      if (isFolderExcluded(p)) return
      let size = 0
      try {
        const st = fs.statSync(p)
        if (st.isDirectory()) return
        size = st.size
      } catch {
        /* 文件可能已被移走 */
      }
      const cfg = getConfig()
      const display = filePathSummary(p, home, cfg.fileShowNames)
      const s = sanitizeText(display, 160)
      this.emit({
        ts: Date.now(),
        source: 'file',
        app: '文件系统',
        object: display,
        action,
        summary: `${action === 'create' ? '新建' : '修改'} ${s.text}${size ? `（${Math.max(1, Math.round(size / 1024))} KB）` : ''}`,
        sensitive: false,
        meta: { size }
      })
    }

    this.watcher.on('add', handle('create'))
    this.watcher.on('change', handle('modify'))
  }

  stop(): void {
    this._running = false
    if (this.watcher) {
      this.watcher.close().catch(() => { /* 忽略 */ })
      this.watcher = null
    }
  }
}
