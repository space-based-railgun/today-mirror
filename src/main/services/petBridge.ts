// 桌宠桥：把今日镜的提醒/事件显示到鲸语桌宠旁边的随行气泡（petBubble.ts）
// 桌宠在线检测：读取桌宠状态文件的刷新时间；离线时静默跳过。按类型冷却、专注安静模式。
import { getConfig } from './config'
import { petAvailable, petShowBubble } from './petBubble'
import { audit } from './audit'

let lastCelebrate = 0
let focusMode = false

/** 专注安静模式：连续专注 ≥25 分钟时开启——气泡安静陪伴，只放行任务/休息/隐私类 */
export function setFocusMode(on: boolean): void {
  focusMode = on
}

const KIND_COOLDOWN_MS: Record<string, number> = {
  digest: 30 * 60_000,
  status: 30 * 60_000,
  backup: 4 * 60 * 60_000,
  privacy: 20 * 60_000,
  rest: 90 * 60_000,
  task: 2 * 60_000,
  celebrate: 10 * 60_000
}

const lastPushByKind = new Map<string, number>()

/** 提醒上气泡（供 reminders.push 调用）；桌宠不在线/联动关闭时静默跳过 */
export function petNotify(item: { kind: string; title: string; body: string }): void {
  const cfg = getConfig()
  if (!cfg.pet?.enabled) return
  if (!petAvailable()) return
  // 专注安静模式：只放行任务/休息/隐私
  if (focusMode && !['task', 'rest', 'privacy'].includes(item.kind)) return
  const now = Date.now()
  const last = lastPushByKind.get(item.kind) ?? 0
  const cd = KIND_COOLDOWN_MS[item.kind] ?? 5 * 60_000
  if (now - last < cd) return
  lastPushByKind.set(item.kind, now)
  petShowBubble(`${item.title}｜${item.body.slice(0, 90)}`, '今日镜 · 鲸语')
  audit('pet:notify', { kind: item.kind })
}

/** 任务完成庆祝（行动层闭环） */
export function petCelebrate(title: string): void {
  const cfg = getConfig()
  if (!cfg.pet?.enabled) return
  if (!petAvailable()) return
  const now = Date.now()
  if (now - lastCelebrate < KIND_COOLDOWN_MS.celebrate) return
  lastCelebrate = now
  petShowBubble(`搞定！「${title.slice(0, 40)}」完成～`, '今日镜 · 庆祝')
  audit('pet:celebrate', { title: title.slice(0, 30) })
}

/** 深夜催睡（调度器检测后调用） */
export function petSleepNudge(): void {
  if (!getConfig().pet?.enabled) return
  if (!petAvailable()) return
  petShowBubble('夜深了…做完手头这步就去休息吧，明天还要早起呢 🌙', '今日镜 · 深夜关怀')
  audit('pet:sleep-nudge', {})
}

/** 桌宠是否在线（设置页/调用方用） */
export function petAvailablePublic(): boolean {
  return petAvailable()
}
