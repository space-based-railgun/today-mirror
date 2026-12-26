// 系统通知摘要（可选数据源）：只读 Windows 通知数据库副本 → 解析 toast → 脱敏入库 → 首页摘要与历史
// 说明：只读取副本，不修改系统文件；不联网；只保留最近 7 天；命中的敏感内容（验证码/卡号/令牌等）整条跳过不入库。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { getConfig, privacyState, todayStr } from './config'
import { audit } from './audit'
import {isAppExcluded,isClipboardExcluded,isTitleExcluded} from './sensors/exclusions'
import { maskSensitive } from './sanitize'
import { dayBounds } from './time'
import {
  insertNotifications,
  listNotifications,
  pruneNotifications,
  type NotifRowInput
} from './store'
import type { NotifDigest } from '../../../shared/types'

const RETENTION_MS = 7 * 86400_000
const SELF_APP = /todaymirror/i
const FILETIME_OFFSET_MS = 11644473600000

const IMPORTANT_RE =
  /验证码|订单|快递|物流|发货|到货|到站|签收|取件|派送|配送|预约|会议|邀请|提醒|截止|到期|还款|账单|缴费|支付|退款|改签|航班|列车|值机|挂号|报告|审批|待办|审核|面试|行程|上课|考试|打车|接机|送机/
const PROMO_RE = /红包|优惠券|限时|抢购|秒杀|特价|满减|抽奖|福利|直播|上新|推荐/

const APP_MAP: Record<string, string> = {
  'WorkBuddy.WorkBuddy': 'WorkBuddy',
  'com.todaymirror.prototype': '今日镜',
  'Microsoft.ScreenSketch': '截图工具',
  'OpenAI.Codex': 'Codex',
  'Windows.Defender': 'Windows 安全',
  'Microsoft.SkyDrive': 'OneDrive',
  'Microsoft.GamingApp': 'Xbox',
  'MicrosoftWindows.Client.WebExperience': '小组件',
  'Microsoft.Windows.Explorer': '文件资源管理器',
  'Microsoft.WindowsStore': 'Microsoft Store',
  'Microsoft.YourPhone': '手机连接',
  'Microsoft.ZuneMusic': '媒体播放器',
  'Microsoft.Todos': 'Microsoft To Do',
  'Microsoft.WindowsCamera': '相机',
  'Microsoft.WindowsCalculator': '计算器',
  'Microsoft.WindowsAlarms': '闹钟',
  'Microsoft.People': '人脉',
  'Microsoft.OutlookForWindows': 'Outlook',
  'MicrosoftTeams': 'Teams',
  'MSTeams': 'Teams',
  'Microsoft.WindowsNotepad': '记事本',
  'Microsoft.Paint': '画图',
  'Microsoft.WindowsMaps': '地图',
  'Microsoft.BingWeather': '天气',
  'Microsoft.GetHelp': '获取帮助',
  'Microsoft.WindowsFeedbackHub': '反馈中心',
  'Microsoft.CmdPal': '命令面板'
}

const APP_HINTS: Array<[RegExp, string]> = [
  [/wechat|weixin|wechatapp/i, '微信'],
  [/dingtalk/i, '钉钉'],
  [/feishu|lark/i, '飞书'],
  [/^qq|tim\./i, 'QQ'],
  [/chrome/i, 'Chrome'],
  [/msedge|edge\./i, 'Edge'],
  [/firefox/i, 'Firefox'],
  [/pdd|pinduoduo/i, '拼多多'],
  [/taobao|tmall/i, '淘宝'],
  [/weibo/i, '微博'],
  [/bilibili/i, '哔哩哔哩'],
  [/douyin/i, '抖音'],
  [/cloudmusic|netease/i, '网易云音乐'],
  [/code\.exe|vscode/i, 'VS Code']
]

/** 包标识 / Handler 名 → 可读应用名 */
export function friendlyApp(primary: string): string {
  const raw = (primary || '').split('!')[0] || ''
  if (!raw) return '系统'
  const seg = raw.split('_')[0] || raw
  if (APP_MAP[seg]) return APP_MAP[seg]
  for (const [re, name] of APP_HINTS) if (re.test(raw)) return name
  const tail = seg.split(/[.\\/]/).filter(Boolean).pop() || seg
  return tail.slice(0, 24)
}

/** 判断通知是否值得在首页突出 */
export function isImportant(text: string): boolean {
  if (!IMPORTANT_RE.test(text)) return false
  if (PROMO_RE.test(text) && !/(订单|快递|物流|发货|到货|派送|签收|取件|预约|会议|提醒|截止|还款|账单)/.test(text)) return false
  return true
}

function decodeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** 从 toast XML 中提取所有 <text> 文本（首条作标题，其余拼接为正文） */
export function parseToast(xml: string): string[] | null {
  if (!/<toast[\s>]/i.test(xml)) return null
  const texts: string[] = []
  const re = /<text\b[^>]*>([\s\S]*?)<\/text>/gi
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) && texts.length < 6) {
    const t = decodeXml(m[1].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim()
    if (t) texts.push(t)
  }
  return texts.length ? texts : null
}

interface NotifyState {
  lastSync: number
  lastAdded: number
  lastError: string
  available: boolean
  lastErrorAudited: string
}

const state: NotifyState = { lastSync: 0, lastAdded: 0, lastError: '', available: false, lastErrorAudited: '' }
let busy = false
let suspended=false,locked=false
export function notificationSession(change:{locked?:boolean;sleeping?:boolean}){
  locked=change.locked??locked
  suspended=change.sleeping??suspended
}
export function filteredNotice(app:string,title:string,body:string){
  const text=title+'\n'+body
  return isAppExcluded(app)||isTitleExcluded(text)||isClipboardExcluded(text)||maskSensitive(text)!==text||
    /验证码|校验码|动态码|一次性密码|取款码|授权码|口令|密钥|\b(?:otp|verification code|security code|one.time code|login code|passcode|password|token)\b/i.test(text)
}

/**
 * 扫描 Windows 通知数据库副本，提取最近 7 天通知。
 * force=true 时用于设置页「立即扫描」（仍要求总开关处于采集运行中）。
 */
export function syncNotifications(force = false): { added: number; scanned: number; error?: string } {
  pruneNotifications(Date.now()-RETENTION_MS)
  const cfg = getConfig()
  if (!cfg.notifyWatch?.enabled) {
    if (force) {
      state.lastError = '未开启系统通知摘要（设置 → 首页简报 · 可选数据源）'
      return { added: 0, scanned: 0, error: state.lastError }
    }
    return { added: 0, scanned: 0 }
  }
  if (privacyState() !== 'on'||locked||suspended) {
    const msg = '当前处于锁屏、暂停或关闭状态，未读取通知'
    if (force) {
      state.lastError = msg
      return { added: 0, scanned: 0, error: msg }
    }
    return { added: 0, scanned: 0 }
  }
  if (busy) return { added: 0, scanned: 0 }
  busy = true
  try {
    if (process.platform !== 'win32') throw new Error('仅支持 Windows')
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')
    const srcDb = path.join(base, 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db')
    if (!fs.existsSync(srcDb)) {
      state.available = false
      throw new Error('未找到 Windows 通知数据库（系统可能未启用通知中心）')
    }
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-wpn-'))
    let scanned = 0
    let added = 0
    let skippedSensitive = 0
    try {
      for (const ext of ['', '-wal', '-shm']) {
        const src = srcDb + ext
        if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, 'wpndatabase.db' + ext))
      }
      const ndb = new DatabaseSync(path.join(dir, 'wpndatabase.db'), { readOnly: true })
      try {
        const qh = ndb.prepare('SELECT RecordId, PrimaryId FROM NotificationHandler')
        qh.setReadBigInts(true)
        const handlers = new Map<string, string>()
        for (const h of qh.all() as Array<{ RecordId: bigint | number; PrimaryId: string | null }>) {
          handlers.set(String(h.RecordId), String(h.PrimaryId ?? ''))
        }
        const cutoff = BigInt(Date.now() - RETENTION_MS + FILETIME_OFFSET_MS) * 10000n
        const qn = ndb.prepare(
          'SELECT "Order" AS ord, HandlerId AS hid, Type AS type, Payload AS payload, PayloadType AS pt, ArrivalTime AS arr FROM Notification ORDER BY "Order" DESC LIMIT 500'
        )
        qn.setReadBigInts(true)
        const rows: NotifRowInput[] = []
        const seen = new Set<string>()
        for (const r of qn.all() as Array<{
          ord: bigint
          hid: bigint | number
          type: string
          payload: Uint8Array | null
          pt: string
          arr: bigint
        }>) {
          if (String(r.type) !== 'toast' || r.payload == null || String(r.pt) !== 'Xml') continue
          if (r.arr < cutoff) continue
          const ms = Number(r.arr / 10000n) - FILETIME_OFFSET_MS
          if (!Number.isFinite(ms) || ms > Date.now() + 300_000) continue
          const handler = handlers.get(String(r.hid)) ?? ''
          if (SELF_APP.test(handler)) continue
          scanned++
          const xml = Buffer.from(r.payload.buffer, r.payload.byteOffset, r.payload.byteLength).toString('utf8')
          const texts = parseToast(xml)
          if (!texts) continue
          const rawTitle = texts[0].slice(0, 120)
          const rawBody = texts.slice(1).join(' · ').slice(0, 400)
          if (!rawTitle && !rawBody) continue
          // 命中敏感模式整条跳过：通知里常见的验证码/卡号/令牌不留存
          if (isAppExcluded(handler)||filteredNotice(friendlyApp(handler),texts[0],texts.slice(1).join(' '))) {
            skippedSensitive++
            continue
          }
          const id = createHash('sha1').update(`${handler}|${ms}|${rawTitle}|${rawBody}`).digest('hex').slice(0, 20)
          if (seen.has(id)) continue
          seen.add(id)
          rows.push({
            id,
            ts: ms,
            day: todayStr(new Date(ms)),
            app: friendlyApp(handler),
            title: rawTitle || friendlyApp(handler),
            body: rawBody,
            important: isImportant(`${rawTitle}\n${rawBody}`)
          })
          if (rows.length >= 300) break
        }
        added = insertNotifications(rows)

      } finally {
        ndb.close()
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    state.available = true
    state.lastSync = Date.now()
    state.lastAdded = added
    state.lastError = ''
    if (added > 0) audit('notify:sync', { scanned, added, skippedSensitive })
    return { added, scanned }
  } catch (e) {
    const msg = String((e as Error)?.message ?? e).slice(0, 160)
    state.lastError = msg
    if (state.lastErrorAudited !== msg) {
      state.lastErrorAudited = msg
      audit('notify:sync-fail', { error: msg })
    }
    return { added: 0, scanned: 0, error: msg }
  } finally {
    busy = false
  }
}

/** 首页与「历史」所需的摘要数据 */
export function getNotifyDigest(): NotifDigest {
  pruneNotifications(Date.now()-RETENTION_MS)
  const cfg = getConfig()
  const enabled = !!cfg.notifyWatch?.enabled
  if (!enabled) {
    return {
      enabled: false,
      available: state.available,
      lastSync: state.lastSync,
      todayCount: 0,
      total: 0,
      highlights: [],
      items: []
    }
  }
  const [start, end] = dayBounds(todayStr())
  const items = listNotifications(300).filter(n=>n.ts>=Date.now()-RETENTION_MS&&!filteredNotice(n.app,n.title,n.body))
  const todayCount = items.filter(n=>n.ts>=start&&n.ts<end).length
  const total = items.length
  const todays = items.filter((n) => n.ts >= start && n.ts < end)
  const ordered = [
    ...todays.filter((n) => n.important).sort((a, b) => b.ts - a.ts),
    ...todays.filter((n) => !n.important).sort((a, b) => b.ts - a.ts)
  ]
  // 首页只展示 2~3 条：同应用同标题同正文的重复通知只留最新一条
  const seen = new Set<string>()
  const uniq = ordered.filter((n) => {
    const k = `${n.app}|${n.title}|${n.body.slice(0, 40)}`
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  return {
    enabled,
    available: state.available,
    lastSync: state.lastSync,
    error: state.lastError || undefined,
    todayCount,
    total,
    highlights: uniq.slice(0, 5),
    items
  }
}
