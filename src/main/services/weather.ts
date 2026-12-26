// 天气服务（可选数据源）：Open-Meteo 免密钥接口；只把城市名/坐标发往天气服务，不含任何本机数据；内存缓存 30 分钟
import { getConfig } from './config'
import { audit } from './audit'
import { buildAdvice, findCityPreset, weatherText } from '../../../shared/weather'
import type { GeoResult, WeatherDay, WeatherNow } from '../../../shared/types'

const TTL_MS = 30 * 60_000
interface CacheEntry {
  key: string
  at: number
  data: WeatherNow
}
let cache: CacheEntry | null = null
const geoCache = new Map<string, GeoResult>()
let lastFailAudit = ''

async function fetchJson(url: string, timeoutMs = 8000): Promise<unknown> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'application/json' } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return (await res.json()) as unknown
  } finally {
    clearTimeout(timer)
  }
}

function errText(e: unknown): string {
  const err = e as { name?: string; message?: string }
  if (err?.name === 'AbortError') return '请求超时'
  return String(err?.message ?? e).slice(0, 80)
}

/** 城市名 → 坐标（预设优先，其次 Open-Meteo 地理编码；仅发送城市名） */
export async function geocodeCity(rawName: string): Promise<GeoResult> {
  const name = String(rawName ?? '').trim().replace(/市$/, '').slice(0, 30)
  if (!name) return { found: false, error: '城市名为空' }
  const preset = findCityPreset(name)
  if (preset) return { found: true, name: preset.name, lat: preset.lat, lon: preset.lon }
  const hit = geoCache.get(name)
  if (hit) return hit
  try {
    const j = (await fetchJson(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=zh&format=json`
    )) as { results?: Array<{ name?: string; latitude?: number; longitude?: number; admin1?: string }> }
    const r = j?.results?.[0]
    const out: GeoResult =
      r && Number.isFinite(r.latitude) && Number.isFinite(r.longitude)
        ? { found: true, name: String(r.name || name).slice(0, 24), lat: Number(r.latitude), lon: Number(r.longitude) }
        : { found: false, error: '没有找到这个城市' }
    geoCache.set(name, out)
    return out
  } catch (e) {
    return { found: false, error: `城市查询失败：${errText(e)}` }
  }
}

/** 读取天气（含当前 + 未来 3 天 + 穿衣建议）；未开启/未设置城市时返回 ok=false 与原因 */
const pending=new Map<string,Promise<WeatherNow>>()
export function weatherNow(force=false):Promise<WeatherNow>{
  const config=getConfig().weather
  const key=JSON.stringify(config)
  const existing=pending.get(key)
  if(existing)return existing
  const job=fetchWeather(force).finally(()=>pending.delete(key))
  pending.set(key,job)
  return job
}
async function fetchWeather(force:boolean):Promise<WeatherNow>{
  const cfg = getConfig()
  const w = cfg.weather ?? { enabled: false, city: '' }
  const city = String(w.city ?? '').trim()
  const base: WeatherNow = { ok: false, enabled: !!w.enabled, city, updatedAt: 0, days: [], advice: '' }
  if (!w.enabled) return { ...base, error: '天气未开启（设置 → 首页简报 · 可选数据源）' }
  if (!city) return { ...base, error: '尚未设置城市' }
  let lat = w.lat
  let lon = w.lon
  if (typeof lat !== 'number' || typeof lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    const p = findCityPreset(city)
    if (p) {
      lat = p.lat
      lon = p.lon
    } else {
      const g = await geocodeCity(city)
      if (!g.found || g.lat === undefined || g.lon === undefined) {
        return { ...base, error: g.error ?? '找不到这个城市，请到设置里重新保存城市' }
      }
      lat = g.lat
      lon = g.lon
    }
  }
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`
  if (!force && cache && cache.key === key && new Date(cache.at).toDateString()===new Date().toDateString() && Date.now() - cache.at < TTL_MS) {
    return { ...cache.data, city, enabled: true }
  }
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
    '&timezone=auto&forecast_days=3'
  try {
    const j = (await fetchJson(url)) as {
      current?: Record<string, unknown>
      daily?: Record<string, unknown[]>
    }
    const c = j?.current
    const d = j?.daily
    if (!c || !d || !Array.isArray(d.time)) throw new Error('天气数据格式异常')
    const days: WeatherDay[] = d.time.slice(0, 3).map((date, i) => {
      const code = Number(d.weather_code?.[i])
      const pop = Number(d.precipitation_probability_max?.[i])
      return {
        date: String(date),
        max: Number(d.temperature_2m_max?.[i]),
        min: Number(d.temperature_2m_min?.[i]),
        code,
        text: weatherText(code),
        pop: Number.isFinite(pop) ? Math.max(0, Math.min(100, Math.round(pop))) : 0
      }
    })
    if (!days.length||days.some((v,i)=>![d.temperature_2m_min?.[i],d.temperature_2m_max?.[i],d.weather_code?.[i]].every(Number.isFinite))) throw new Error('天气预报不完整')
    const cur = {
      temp: Number(c.temperature_2m),
      feels: Number(c.apparent_temperature),
      code: Number(c.weather_code),
      text: weatherText(Number(c.weather_code)),
      humidity: Number(c.relative_humidity_2m),
      wind: Number(c.wind_speed_10m)
    }
    if (![c.temperature_2m,c.apparent_temperature,c.weather_code,c.relative_humidity_2m,c.wind_speed_10m].every(Number.isFinite)) throw new Error('天气数据不完整')
    const advice = buildAdvice({ current: cur, today: days[0], tomorrow: days[1] })
    const data: WeatherNow = { ok: true, enabled: true, city, updatedAt: Date.now(), current: cur, days, advice }
    cache = { key, at: Date.now(), data }
    return data
  } catch (e) {
    const msg = errText(e)
    if (lastFailAudit !== msg) {
      lastFailAudit = msg
      audit('weather:fail', { error: msg })
    }
    if (cache && cache.key === key&&Date.now()-cache.at<24*3600000) {
      return { ...cache.data, city, enabled: true, stale: true, error: msg }
    }
    return { ...base, error: `天气获取失败：${msg}` }
  }
}
