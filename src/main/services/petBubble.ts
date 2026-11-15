// 随行气泡：一个透明的置顶小窗，钉在鲸语桌宠旁边显示今日镜的消息。
// 定位数据来自桌宠自己的状态文件（每 2 秒刷新 bounds），完全不改桌宠仓库。
import { BrowserWindow, screen } from 'electron'
import { getConfig, setPetDock } from './config'
import * as fs from 'node:fs'
import * as path from 'node:path'

const PET_STATE_DIR = 'E:/dsh/jingyu-live2d-agent/.local/web-pet'
const STALE_MS = 12_000
const BUBBLE_MS = 8000
const BUBBLE_W = 320
const BUBBLE_H = 132

let win: BrowserWindow | null = null
let hideTimer: NodeJS.Timeout | null = null
let lastAutoPlace = 0 // 程序化 setBounds 的时间戳：用于区分自动定位与用户拖动
let dockSaveTimer: NodeJS.Timeout | null = null

interface PetBounds {
  x: number
  y: number
  width: number
  height: number
}

/** 桌宠是否在线：扫描状态目录，取最新刷新的状态文件（12 秒内），返回窗口位置 */
function petBounds(): PetBounds | null {
  try {
    let newest: { file: string; mtime: number } | null = null
    for (const f of fs.readdirSync(PET_STATE_DIR)) {
      if (!f.endsWith('.json')) continue
      const full = path.join(PET_STATE_DIR, f)
      const mtime = fs.statSync(full).mtimeMs
      if (!newest || mtime > newest.mtime) newest = { file: full, mtime }
    }
    if (!newest || Date.now() - newest.mtime > STALE_MS) return null
    const raw = JSON.parse(fs.readFileSync(newest.file, 'utf8')) as {
      bounds?: PetBounds
      updatedAt?: number
    }
    if (!raw?.bounds || Date.now() - (raw.updatedAt ?? 0) > STALE_MS) return null
    return raw.bounds
  } catch {
    return null
  }
}

export function petAvailable(): boolean {
  return petBounds() !== null
}

function ensureWindow(): void {
  if (win && !win.isDestroyed()) return
  win = new BrowserWindow({
    width: BUBBLE_W,
    height: BUBBLE_H,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    focusable: false,
    webPreferences: {}
  })
  win.setAlwaysOnTop(true, 'screen-saver')
  // 用户拖动气泡（-webkit-app-region: drag）→ 防抖记住位置为气泡坞（程序化定位在 400ms 内不算）
  win.on('moved', () => {
    if (Date.now() - lastAutoPlace < 400) return
    if (!win || !win.isVisible()) return
    if (dockSaveTimer) clearTimeout(dockSaveTimer)
    dockSaveTimer = setTimeout(() => {
      const b = win && !win.isDestroyed() ? win.getBounds() : null
      if (b) void setPetDock({ x: b.x, y: b.y })
    }, 500)
  })
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    html,body{margin:0;background:transparent;overflow:hidden}
    .bubble{position:relative;margin:12px 14px 20px;padding:12px 16px;background:rgba(10,16,32,0.93);
      border:1px solid rgba(103,232,249,0.5);border-radius:14px;color:#d7e2ff;font-size:12.5px;
      line-height:1.65;box-shadow:0 10px 34px rgba(34,211,238,0.3);font-family:'Segoe UI','Microsoft YaHei',sans-serif;
      word-break:break-word;-webkit-app-region:drag;cursor:move}
    .bubble::after{content:'';position:absolute;bottom:-10px;left:34px;border:10px solid transparent;
      border-top-color:rgba(10,16,32,0.93);border-bottom:none}
    .bubble.side-left::after{left:auto;right:34px}
    .who{font-size:10px;color:#7dd3fc;letter-spacing:2px;margin-bottom:5px;padding-right:18px}
    .reset{-webkit-app-region:no-drag;position:absolute;top:8px;right:9px;border:none;background:none;
      color:#7dd3fc;font-size:12px;opacity:0.65;cursor:pointer;padding:0 2px;line-height:1}
    .reset:hover{opacity:1}
  </style></head><body><div class="bubble"><div class="who" id="who"></div><div id="txt"></div><button class="reset" id="reset" title="拖动气泡到任意位置（会记住）；点此恢复自动避让">↺</button></div></body></html>`
  void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
}

/** 气泡定位：右侧优先（贴桌宠右缘+10），右侧放不下→左侧，再放不下才钳制兜底（可能压到桌宠） */
function placeBubble(bounds: PetBounds): { x: number; y: number; side: 'right' | 'left' | 'overlap' } {
  const wa = screen.getPrimaryDisplay().workArea
  const y = Math.max(wa.y + 10, Math.min(bounds.y + 40, wa.y + wa.height - BUBBLE_H - 4))
  const xr = bounds.x + bounds.width + 10
  if (xr + BUBBLE_W <= wa.x + wa.width) return { x: xr, y, side: 'right' }
  const xl = bounds.x - BUBBLE_W - 10
  if (xl >= wa.x) return { x: xl, y, side: 'left' }
  return { x: Math.max(wa.x, Math.min(xr, wa.x + wa.width - BUBBLE_W - 4)), y, side: 'overlap' }
}

/** 在桌宠旁边显示一条气泡（默认 8 秒后自动隐藏，可传 ms 覆盖；桌宠不在线时不显示） */
export function petShowBubble(text: string, who = '今日镜 · 鲸语', ms = BUBBLE_MS): void {
  const cfg = getConfig()
  if (!cfg.pet?.enabled) return
  const bounds = petBounds()
  if (!bounds) return
  ensureWindow()
  if (!win || win.isDestroyed()) return
  const wa = screen.getPrimaryDisplay().workArea
  const dock = getConfig().pet?.dock
  let sideLeft = false
  if (dock) {
    // 用户拖放过：固定在气泡坞位置，仅钳制回工作区内
    const x = Math.min(Math.max(dock.x, wa.x), wa.x + wa.width - BUBBLE_W - 4)
    const y = Math.min(Math.max(dock.y, wa.y + 10), wa.y + wa.height - BUBBLE_H - 4)
    win.setBounds({ x, y, width: BUBBLE_W, height: BUBBLE_H })
  } else {
    const placed = placeBubble(bounds)
    sideLeft = placed.side === 'left'
    win.setBounds({ x: placed.x, y: placed.y, width: BUBBLE_W, height: BUBBLE_H })
  }
  lastAutoPlace = Date.now()
  void win.webContents.executeJavaScript(
    `document.querySelector('.bubble').classList.toggle('side-left', ${sideLeft});` +
      `document.getElementById('who').textContent=${JSON.stringify(who.slice(0, 30))};` +
      `document.getElementById('txt').textContent=${JSON.stringify(text.slice(0, 200))};`
  ).catch(() => { /* 忽略 */ })
  // ↺ 复位监听：点按钮清掉气泡坞（回到自动避让）并立即隐藏；超时自动解除，无泄漏
  void win.webContents.executeJavaScript(
    `new Promise(res => { document.getElementById('reset').onclick = () => res('reset'); setTimeout(() => res('gone'), ${ms}) })`
  ).then((r) => {
    if (r === 'reset') {
      void setPetDock(null)
      try { win?.hide() } catch { /* 忽略 */ }
    }
  }).catch(() => { /* 忽略 */ })
  win.showInactive()
  if (hideTimer) clearTimeout(hideTimer)
  hideTimer = setTimeout(() => {
    try { win?.hide() } catch { /* 忽略 */ }
  }, ms)
}
