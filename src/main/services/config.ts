// 配置服务：总开关 + 分类开关 + 授权级别 + 排除名单 + 免打扰，持久化于 userData/config.json
import fs from 'node:fs'
import path from 'node:path'
import { audit } from './audit'
import {
  defaultConfig,
  type AppConfig,
  type AuthLevel,
  type CategoryKey,
  type CategoryConfig
} from '../../../shared/types'

let cfgFile = ''
let data: AppConfig = defaultConfig()

export function todayStr(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function initConfig(userDataDir: string): AppConfig {
  cfgFile = path.join(userDataDir, 'config.json')
  try {
    if (fs.existsSync(cfgFile)) {
      const loaded = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) as Partial<AppConfig>
      data = mergeDefaults(defaultConfig(), loaded)
    } else {
      data = defaultConfig()
      saveFile()
    }
  } catch {
    data = defaultConfig()
    saveFile()
  }
  return data
}

function mergeDefaults(base: AppConfig, patch: Partial<AppConfig>): AppConfig {
  const out: AppConfig = { ...base, ...patch }
  out.categories = { ...base.categories }
  if (patch.categories) {
    for (const k of Object.keys(patch.categories) as CategoryKey[]) {
      out.categories[k] = { ...base.categories[k], ...patch.categories[k] }
    }
  }
  out.exclusions = { ...base.exclusions, ...(patch.exclusions ?? {}) }
  out.dnd = { ...base.dnd, ...(patch.dnd ?? {}) }
  const baseAi = base.ai ?? { enabled: false, model: '' }
  out.ai = { enabled: patch.ai?.enabled ?? baseAi.enabled, model: patch.ai?.model ?? baseAi.model }
  const basePet = base.pet ?? { enabled: true }
  out.pet = {
    enabled: patch.pet?.enabled ?? basePet.enabled,
    dock: patch.pet?.dock !== undefined ? patch.pet.dock : (basePet.dock ?? null)
  }
  const baseBridge = base.bridge ?? { enabled: false }
  out.bridge = { enabled: patch.bridge?.enabled ?? baseBridge.enabled }
  const baseEnergy = base.energy ?? { enabled: false, intervalSec: 5 }
  out.energy = {
    enabled: patch.energy?.enabled ?? baseEnergy.enabled,
    intervalSec: patch.energy?.intervalSec ?? baseEnergy.intervalSec,
    scriptPath: patch.energy?.scriptPath ?? baseEnergy.scriptPath,
    pythonPath: patch.energy?.pythonPath ?? baseEnergy.pythonPath
  }
  out.identity = { ...(base.identity ?? {}), ...(patch.identity ?? {}) }
  const baseNotify = base.notifyWatch ?? { enabled: false }
  out.notifyWatch = { enabled: patch.notifyWatch?.enabled ?? baseNotify.enabled }
  const baseWeather = base.weather ?? { enabled: false, city: '' }
  const city = patch.weather?.city ?? baseWeather.city
  const changedCity = patch.weather?.city !== undefined && patch.weather.city !== baseWeather.city
  out.weather = {
    enabled: patch.weather?.enabled ?? baseWeather.enabled,
    city,
    lat: patch.weather?.lat ?? (changedCity ? undefined : baseWeather.lat),
    lon: patch.weather?.lon ?? (changedCity ? undefined : baseWeather.lon)
  }
  return out
}

function saveFile(): void {
  const tmp = cfgFile + '.tmp'
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8')
  fs.renameSync(tmp, cfgFile)
}

export function getConfig(): AppConfig {
  return data
}

export function isAuthValid(cat: CategoryConfig): boolean {
  if (cat.auth === 'permanent') return true
  if (cat.auth === 'today') return cat.authDate === todayStr()
  return false
}

/** 分类是否处于可采集状态（不含暂停判断） */
export function isCategoryAllowed(key: CategoryKey): boolean {
  if (!data.master) return false
  const cat = data.categories[key]
  if (!cat) return false
  return cat.enabled && isAuthValid(cat)
}

export function isPaused(now = Date.now()): boolean {
  return data.pauseUntil > now
}

let quietUntil=0
export function updateQuiet(active:boolean){quietUntil=active?Date.now()+40000:0}
export function isDndNow(now = new Date()): boolean {
  if(data.autoQuiet!==false&&isCategoryAllowed('appWindow')&&privacyState()==='on'&&+now<quietUntil)return true
  if (!data.dnd.enabled) return false
  const cur = now.getHours() * 60 + now.getMinutes()
  const [sh, sm] = data.dnd.start.split(':').map(Number)
  const [eh, em] = data.dnd.end.split(':').map(Number)
  const s = sh * 60 + sm
  const e = eh * 60 + em
  if (s <= e) return cur >= s && cur < e
  return cur >= s || cur < e // 跨午夜
}

// ---------- 修改 API（全部落审计） ----------

export function setMaster(on: boolean): void {
  data.master = on
  saveFile()
  audit('switch:master', { on })
}

export function setCategory(key: CategoryKey, patch: Partial<CategoryConfig>): void {
  const prev = data.categories[key]
  const next: CategoryConfig = { ...prev, ...patch }
  if (patch.auth === 'today') next.authDate = todayStr()
  data.categories[key] = next
  saveFile()
  audit('switch:category', { key, from: prev, to: next })
}

export function setPause(minutes: number | 0): void {
  data.pauseUntil = minutes > 0 ? Date.now() + minutes * 60_000 : 0
  saveFile()
  audit('switch:pause', { minutes })
}

export function setExclusions(patch: Partial<AppConfig['exclusions']>): void {
  data.exclusions = { ...data.exclusions, ...patch }
  saveFile()
  audit('switch:exclusions', { counts: Object.fromEntries(Object.entries(data.exclusions).map(([k, v]) => [k, v.length])) })
}

export function setDnd(patch: Partial<AppConfig['dnd']>): void {
  data.dnd = { ...data.dnd, ...patch }
  saveFile()
  audit('switch:dnd', { to: data.dnd })
}

export function setGeneral(
  patch: Partial<
    Pick<AppConfig, 'reportTime' | 'cleanupTime' | 'fileShowNames' | 'ocrIntervalMin' | 'chatExportPath' | 'highContrast' | 'wizardDone' | 'exportDir' | 'ai' | 'pet' | 'bridge' | 'energy' | 'identity' | 'memoAutoBrowser' | 'memoAutoTasks' | 'notifyWatch' | 'weather' | 'autoStart' | 'autoCheckUpdates' | 'lastBriefDay'|'quickKey'|'theme'|'orb'|'autoQuiet'|'hiddenFeeds'|'captureIdeas'>
  >
): void {
  // pet/ai/bridge/energy/identity/notifyWatch/weather 是嵌套对象，浅 Object.assign 会整块覆盖（toggle enabled 会冲掉路径），先深合并
  if (patch.pet) patch = { ...patch, pet: { ...data.pet, ...patch.pet } }
  if (patch.ai) patch = { ...patch, ai: { ...data.ai, ...patch.ai } }
  if (patch.bridge) patch = { ...patch, bridge: { ...data.bridge, ...patch.bridge } }
  if (patch.energy) patch = { ...patch, energy: { ...(data.energy ?? { enabled: false }), ...patch.energy } }
  if (patch.identity) patch = { ...patch, identity: { ...data.identity, ...patch.identity } }
  if (patch.notifyWatch) patch = { ...patch, notifyWatch: { ...(data.notifyWatch ?? { enabled: false }), ...patch.notifyWatch } }
  if (patch.weather) patch = { ...patch, weather: { ...(data.weather ?? { enabled: false, city: '' }), ...patch.weather } }
  Object.assign(data, patch)
  saveFile()
  audit('switch:general', { keys: Object.keys(patch) })
}

/** 气泡坞位置：记住用户拖放点（null=恢复自动避让）。主进程静默写盘，不广播不刷屏 */
export function setPetDock(dock: { x: number; y: number } | null): void {
  if (!data.pet) data.pet = { enabled: true }
  data.pet = { ...data.pet, dock }
  saveFile()
}

/** 跨天：把「仅今天」授权过期清空，返回是否有变更 */
export function expireTodayAuths(): CategoryKey[] {
  const expired: CategoryKey[] = []
  const t = todayStr()
  for (const k of Object.keys(data.categories) as CategoryKey[]) {
    const c = data.categories[k]
    if (c.auth === 'today' && c.authDate !== t) {
      c.auth = 'none'
      c.enabled = false
      delete c.authDate
      expired.push(k)
    }
  }
  if (expired.length) {
    saveFile()
    audit('auth:expire-today', { expired })
  }
  return expired
}

/** 隐私状态：off / paused / on */
export function privacyState(now = Date.now()): 'off' | 'paused' | 'on' {
  if (!data.master) return 'off'
  if (isPaused(now)) return 'paused'
  return 'on'
}
