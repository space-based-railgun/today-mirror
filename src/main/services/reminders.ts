// 关键事件主动提醒：每条附带具体解决办法；部分支持一键动作（清空剪贴板/暂停采集）
// DND 时段抑制系统通知（应用内卡片仍显示）
import { Notification } from 'electron'
import { randomUUID } from 'node:crypto'
import type { ReminderItem, ReminderLevel, UnifiedEvent } from '../../../shared/types'
import { insertReminder, listReminders, dismissReminder, hasReminderToday } from './store'
import { isDndNow, getConfig, todayStr } from './config'
import { dayBounds } from './time'
import { petNotify } from './petBridge'
import { audit } from './audit'

const COOLDOWN_MIN: Record<ReminderItem['kind'], number> = {
  rest: 90,
  focus: 90,
  error: 30,
  privacy: 20,
  status: 60,
  digest: 24 * 60,
  task: 0,
  backup: 24 * 60,
  memo: 0
}

/** 默认提示力度：任务到点、隐私、异常用醒目档；休息/状态/简报保持轻量 */
const DEFAULT_LEVEL: Record<ReminderItem['kind'], ReminderLevel> = {
  rest: 'normal',
  focus: 'normal',
  error: 'important',
  privacy: 'urgent',
  status: 'normal',
  digest: 'normal',
  task: 'urgent',
  backup: 'important',
  memo: 'important'
}

/** 常见 Windows 错误来源 → 对应解决办法 */
const ERROR_SOLUTIONS: Array<{ match: RegExp; solution: string }> = [
  { match: /DistributedCOM|10016/i, solution: 'DCOM 10016 是权限提示，一般无实际影响；介意的话可在「组件服务 (dcomcnfg)」为对应 CLSID 授权，或直接忽略' },
  { match: /nvlddmkm|nvidia/i, solution: 'NVIDIA 驱动恢复所致：更新到最新驱动，或多屏高刷场景降低刷新率；频繁出现再考虑回退版本' },
  { match: /WHEA/i, solution: '硬件报错（WHEA）：如伴随死机蓝屏，检查超频/温度并更新 BIOS 与芯片组驱动' },
  { match: /\bDisk\b|ntfs|Ntfs|chkdsk/i, solution: '磁盘相关错误：先备份重要数据，再以管理员运行 chkdsk 检查坏道' },
  { match: /Kernel-Power|41$/i, solution: '异常断电/强制重启：检查电源计划与休眠设置，笔记本留意电池/过热' },
  { match: /Application Error|\.NET|Error Reporting|Application Hang/i, solution: '应用崩溃/挂起：更新或重装报错的应用；若最近才出现，回退到之前版本' },
  { match: /DnsClient|Network|Tcpip/i, solution: '网络解析问题：管理员运行 ipconfig /flushdns，必要时更换 DNS' },
  { match: /WinDefend|Security-Malware/i, solution: 'Defender 提示：确认实时保护开启，并把开发目录加入排除名单减少误报' }
]

function solutionsForError(provider: string, eventId: number): string[] {
  const hit = ERROR_SOLUTIONS.find((m) => m.match.test(provider))
  const out: string[] = []
  if (hit) out.push(hit.solution)
  out.push(`在事件查看器筛选来源「${provider}」、事件 ID ${eventId} 查看完整详情`)
  return out.slice(0, 2)
}

type Notifier = (r: ReminderItem, source?: 'click' | 'push') => void

class ReminderService {
  private cooldownUntil: Record<string, number> = {}
  private errorWindow: number[] = []
  private errorProviders: Array<{ ts: number; provider: string; id: number }> = []
  private appVisits: Array<{ ts: number; app: string }> = []
  private startedAt = Date.now()
  private notifier: Notifier = () => { /* main 注入 */ }

  setNotifier(n: Notifier): void {
    this.notifier = n
  }

  /** 每条新事件流过时做即时检测，并维护打断源/错误源追踪 */
  observe(events: UnifiedEvent[]): void {
    const now = Date.now()
    for (const e of events) {
      if (e.source === 'app' && !e.idle) {
        this.appVisits.push({ ts: e.ts, app: e.app })
        if (this.appVisits.length > 500) this.appVisits.splice(0, this.appVisits.length - 500)
      }
      if (e.sensitive && (e.source === 'clipboard' || e.source === 'screen')) {
        this.push({
          kind: 'privacy',
          title: '隐私提示',
          body: '检测到疑似敏感内容进入剪贴板/屏幕（已自动脱敏，原文未保存）。',
          solutions: [
            '点击下方「清空剪贴板」按钮，立即清掉剪贴板里的敏感内容',
            '若是密码/令牌类：建议轮换该凭据；截图类敏感内容原图本就不落盘'
          ],
          actions: ['clear-clipboard']
        })
      }
      if (e.source === 'system' && e.action === 'error') {
        this.errorWindow.push(e.ts)
        this.errorProviders.push({ ts: e.ts, provider: e.app, id: Number(e.object?.match(/EventID (\d+)/)?.[1] ?? 0) })
        this.errorWindow = this.errorWindow.filter((t) => now - t < 10 * 60_000)
        this.errorProviders = this.errorProviders.filter((x) => now - x.ts < 10 * 60_000)
        if (this.errorWindow.length >= 4) {
          // 取窗口内出现最多的来源给针对性修法
          const freq = new Map<string, { n: number; id: number }>()
          for (const p of this.errorProviders) {
            const cur = freq.get(p.provider) ?? { n: 0, id: p.id }
            freq.set(p.provider, { n: cur.n + 1, id: p.id })
          }
          const top = [...freq.entries()].sort((a, b) => b[1].n - a[1].n)[0]
          this.push({
            kind: 'error',
            title: '技术提示',
            body: `近 10 分钟出现 ${this.errorWindow.length} 条系统错误，主要来自「${top[0]}」。`,
            solutions: solutionsForError(top[0], top[1].id)
          })
        }
      }
    }
  }

  /** 过去一小时把你切走最多的「打断源」应用 */
  private disruptor(): { app: string; n: number } | null {
    const now = Date.now()
    const recent = this.appVisits.filter((v) => now - v.ts < 60 * 60_000)
    if (recent.length < 6) return null
    const freq = new Map<string, number>()
    for (const v of recent) freq.set(v.app, (freq.get(v.app) ?? 0) + 1)
    const sorted = [...freq.entries()].sort((a, b) => b[1] - a[1])
    if (sorted.length < 2) return null
    const [dominant, second] = sorted
    if (second[1] < 3) return null
    return { app: second[0], n: second[1] }
  }

  /** 周期检测：久坐 / 频繁切换 / 无事件 */
  checkPeriodic(ctx: { continuousFocusMin: number; switchesLastHour: number; hasEventsToday: boolean }): void {
    if (ctx.continuousFocusMin >= 90) {
      this.push({
        kind: 'rest',
        title: '休息提示',
        body: `你已连续使用 ${ctx.continuousFocusMin} 分钟。`,
        solutions: ['站起来走动 2 分钟，看看窗外远处，放松一下眼睛', '接杯水，顺便让眼睛休息', '可以点下方按钮暂停采集 15 分钟，安心休息'],
        actions: ['pause-15']
      })
    }
    if (ctx.switchesLastHour >= 20) {
      const d = this.disruptor()
      this.push({
        kind: 'focus',
        title: '专注提示',
        body: `过去一小时切换应用 ${ctx.switchesLastHour} 次。`,
        solutions: d
          ? [`「${d.app}」一小时内把你切过去 ${d.n} 次——关闭它的通知或暂时退出试试`, `把主工作应用设为全屏/置顶，减少注意力切换`]
          : ['关闭无关窗口和通知，把当前工作设为全屏', '试试 25 分钟番茄钟，期间只开一个窗口']
      })
    }
    // 启动宽限 30 分钟：刚启动没数据属正常，别误报
    if (!ctx.hasEventsToday && Date.now() - this.startedAt > 30 * 60_000) {
      const cfg = getConfig()
      const offCats = (Object.entries(cfg.categories) as Array<[string, { enabled: boolean; auth: string; authDate?: string }]>)
        .filter(([k, c]) => !c.enabled || c.auth === 'none')
        .map(([k]) => ({ appWindow: '应用窗口', files: '文件', browser: '浏览器历史', syslog: '系统日志', clipboard: '剪贴板', ocr: '屏幕OCR', chat: '聊天' }[k] ?? k))
      this.push({
        kind: 'status',
        title: '状态提示',
        body: '今天还没有采集到活动数据。',
        solutions: [
          !cfg.master ? '左栏总开关是关闭的——打开总开关才会采集' : '',
          offCats.length ? `以下分类未启用：${offCats.join('、')}——去设置页逐项授权` : '分类开关已开启，若仍无数据请检查托盘是否处于暂停状态'
        ].filter(Boolean)
      })
    }
  }

  push(r: Omit<ReminderItem, 'id' | 'ts'>): boolean {
    const now = Date.now()
    const level: ReminderLevel = r.level ?? DEFAULT_LEVEL[r.kind] ?? 'normal'
    const cKey = r.memoId ? `memo:${r.memoId}` : r.taskId ? `task:${r.taskId}` : r.kind==='digest'?'digest:'+r.title:r.kind
    if ((this.cooldownUntil[cKey] ?? 0) > now) return false
    // 当日同类同标题去重（跨重启也生效）；周期备忘录与任务提醒按各自 id 放行
    const [dayStart] = dayBounds(todayStr())
    if (!r.taskId && !r.memoId && hasReminderToday(r.kind, r.title, dayStart)) {
      this.cooldownUntil[cKey] = now + COOLDOWN_MIN[r.kind] * 60_000
      return false
    }
    this.cooldownUntil[cKey] = now + COOLDOWN_MIN[r.kind] * 60_000
    const item: ReminderItem = { id: randomUUID(), ts: now, level, ...r }
    insertReminder(item)
    audit('reminder:push', { kind: item.kind, level: item.level, title: item.memoId?'备忘录提醒':item.title })
    if(!isDndNow()){
      if(item.taskId||item.memoId){
        this.batch.set(item.memoId?'m'+item.memoId:'t'+item.taskId,item)
        if(!this.batchTimer)this.batchTimer=setTimeout(()=>{
          this.batchTimer=undefined
          const rows=[...this.batch.values()]
          this.batch.clear()
          if(rows.length&&!isDndNow())this.deliver(rows)
        },1200)
      }else this.deliver([item])
    }
    this.notifier(item, 'push')
    return true
  }

  private batch=new Map<string,ReminderItem>()
  private batchTimer?:ReturnType<typeof setTimeout>
  private deliver(rows:ReminderItem[]){
    const item=rows.find(x=>x.level==='urgent')??rows[0]
    const level=item.level
    const title=rows.length>1?rows.length+' 项提醒同时到期':item.memoId?'备忘录提醒':item.title
    const body=rows.length>1?'打开提醒中心逐项查看。':item.memoId?'有一条备忘录到达提醒时间，打开今日镜查看。':
      item.taskId?item.body:item.solutions?.[0]??item.body
    if(!item.memoId)petNotify({kind:item.kind,title,body})
    try{
      if(!Notification.isSupported())return
      const n=new Notification({title:'今日镜 · '+title,body,silent:level==='normal',urgency:level==='urgent'?'critical':'normal'})
      n.on('click',()=>this.notifier({...item},'click'))
      n.show()
    }catch{/* 应用内卡片已经保存 */}
  }

  list(): ReminderItem[] {
    return listReminders(30)
  }

  dismiss(id: string): void {
    for(const [key,r] of this.batch)if(r.id===id)this.batch.delete(key)
    dismissReminder(id)
  }
}

export const reminders = new ReminderService()
