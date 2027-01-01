// ===== 今日镜 · 共享类型与 IPC 契约 =====
// 主进程与渲染进程共用；渲染进程不得直接访问任何本地存储，一律走 IPC。

/** 事件来源（7 类数据源） */
export type SourceType = 'app' | 'file' | 'browser' | 'system' | 'clipboard' | 'screen' | 'chat'

/** 统一事件：所有采集器输出此结构，summary 一律为已脱敏文本 */
export interface UnifiedEvent {
  id?: number
  /** epoch ms */
  ts: number
  source: SourceType
  /** 应用名 / 进程名 / 来源标签 */
  app: string
  windowTitle?: string
  /** 对象：文件路径摘要、域名、事件 ID 等 */
  object?: string
  /** focus / modify / create / visit / error / warn / copy / ocr / chat */
  action: string
  summary: string
  sensitive?: boolean
  /** 用户空闲 ≥5 分钟（键盘鼠标无输入），不计入专注/时长统计 */
  idle?: boolean
  meta?: Record<string, string | number | boolean>
}

export type CategoryKey = 'appWindow' | 'files' | 'browser' | 'syslog' | 'clipboard' | 'ocr' | 'chat'

/** 授权级别：未授权 / 仅今天 / 长期 */
export type AuthLevel = 'none' | 'today' | 'permanent'

export interface CategoryConfig {
  enabled: boolean
  auth: AuthLevel
  /** 仅今天授权时的生效日期 YYYY-MM-DD */
  authDate?: string
}

export type CategoryMap = Record<CategoryKey, CategoryConfig>

export interface Exclusions {
  apps: string[]
  titles: string[]
  domains: string[]
  folders: string[]
  clipboardKeywords: string[]
}

export interface AppConfig {
  wizardDone: boolean
  lastBriefDay?: string
  theme?: 'dark'|'light'|'system'
  quickKey?: boolean
  orb?: boolean
  autoQuiet?: boolean
  hiddenFeeds?: string[]
  captureIdeas?: boolean
  master: boolean
  categories: CategoryMap
  exclusions: Exclusions
  /** 隐私时刻：epoch ms，0 表示未暂停 */
  pauseUntil: number
  dnd: { enabled: boolean; start: string; end: string }
  /** 日报生成时间 HH:mm */
  reportTime: string
  /** 清理时间 HH:mm（次日） */
  cleanupTime: string
  /** 文件事件是否记录具体文件名（false 则只记 目录/*扩展名） */
  fileShowNames: boolean
  /** OCR 采样间隔（分钟） */
  ocrIntervalMin: number
  /** 日报导出目录（空 = 默认 userData/exports；可指向 E 盘等） */
  exportDir?: string
  chatExportPath?: string
  highContrast: boolean
  /** 可选本地模型（Ollama） */
  ai?: { enabled: boolean; model: string }
  memoAutoBrowser?: boolean
  memoAutoTasks?: boolean
  /** 桌宠联动（鲸语 Live2D 桥接）：提醒上气泡、状态驱动行为；dock=用户拖放的气泡位置（null=自动避让） */
  pet?: { enabled: boolean; dock?: { x: number; y: number } | null }
  /** 学习联动桥：仅向 127.0.0.1 的本机客户端提供已脱敏的活动片段 */
  bridge?: { enabled: boolean }
  /** 内置轻能管家，只读采集功率和资源用量，默认关闭 */
  energy?: {
    enabled: boolean
    /** 采样间隔秒，默认 5 */
    intervalSec?: number
    /** core.py 的绝对路径；空=自动发现 */
    scriptPath?: string
    /** python.exe 绝对路径；空=自动探测 */
    pythonPath?: string
  }
  /** 主人身份卡（用户自述）：注入 AI 提示词与计划生成的个性化上下文 */
  identity?: {
    nickname?: string
    role?: string
    goals?: string[]
    schedule?: string
    notes?: string
  }
  /** 系统通知摘要（可选）：只读 Windows 通知数据库的副本，生成摘要与历史；默认关闭 */
  notifyWatch?: { enabled: boolean }
  /** 首页天气卡（可选）：手动城市，Open-Meteo 免密钥；只发送城市坐标 */
  weather?: { enabled: boolean; city: string; lat?: number; lon?: number }
  /** 开机自启（登录 Windows 后自动启动，最小化到托盘）；以系统启动项实际状态为准 */
  autoStart?: boolean
  autoCheckUpdates?: boolean
}

// ---------- 系统通知摘要 / 天气 / 首页简报 ----------
export interface NotifItem {
  id: string
  /** 到达时间 epoch ms */
  ts: number
  app: string
  title: string
  body: string
  important: boolean
}

export interface NotifDigest {
  enabled: boolean
  available: boolean
  lastSync: number
  error?: string
  todayCount: number
  total: number
  highlights: NotifItem[]
  items: NotifItem[]
}

export interface WeatherCurrent {
  temp: number
  feels: number
  code: number
  text: string
  humidity: number
  wind: number
}

export interface WeatherDay {
  date: string
  max: number
  min: number
  code: number
  text: string
  pop: number
}

export interface WeatherNow {
  ok: boolean
  enabled: boolean
  city: string
  updatedAt: number
  stale?: boolean
  error?: string
  current?: WeatherCurrent
  days: WeatherDay[]
  advice: string
}

export interface GeoResult {
  found: boolean
  name?: string
  lat?: number
  lon?: number
  error?: string
}

/** 开机自启状态与设置结果 */
export interface AutoStartState {
  enabled: boolean
  supported: boolean
  /** 设置失败或系统未接受注册时的原因 */
  error?: string
  /** 写入 Windows 启动项的实际命令（便于排查） */
  command?: string
}

/** 同名进程组的资源统计 */
export interface PowerAppRow {
  instances?: number
  pid: number
  name: string
  title?: string
  cpuPct: number
  memGb: number
  powerW: number
}

/** 功率口径：整机实测 / CPU 封装实测 / 估算 */
export type PowerScope = 'system' | 'cpu' | 'estimate' | 'none'

/** 一帧能耗采样（5 秒一帧，落库前会精简） */
export interface PowerSample {
  ts: number
  source: 'python' | 'native' | 'win32'
  packageW?: number
  sampleMs?: number
  uptimeSec?: number
  warnings?: string[]
  cpuPct: number | null
  cpuModel?: string
  cores?: number
  memUsedGb?: number
  memTotalGb?: number
  memPct?: number
  powerW: number | null
  powerScope: PowerScope
  /** 人话口径，UI 直接展示 */
  powerLabel: string
  batteryPct?: number | null
  plugged?: boolean | null
  apps: PowerAppRow[]
  /** 内核启动时的错误（如 EMI 不可用），供界面提示 */
  notes?: string[]
}

/** 今日能耗聚合（驾驶舱卡片用） */
export interface EnergyToday {
  day: string
  samples: number
  /** 今日累计耗电 Wh（按功率对时间积分，超过 60 秒的空档不计） */
  whTotal: number
  avgW: number
  peakW: number
  /** 电池容量 Wh，未读到时为 null */
  capacityWh: number | null
  /** 今日累计 Wh 折合电池百分比 */
  pctOfBattery: number | null
  topApps: { name: string; wh: number; samples: number }[]
  /** 近 2 小时功率曲线（每分钟一点） */
  series: { ts: number; w: number }[]
  latest: PowerSample | null
  running: boolean
  /** 未就绪原因（找不到 python / 未开启 / 内核报错） */
  message?: string
}

export type PrivacyState = 'on' | 'paused' | 'off'
export type CollectorState = 'on' | 'off' | 'blocked'

export interface AppSnapshot {
  quickReady: boolean
  feeds:string[]
  update: UpdateState
  config: AppConfig
  privacy: {
    state: PrivacyState
    pauseRemainMin?: number
    dnd: boolean
    collectorStates: Record<CategoryKey, CollectorState>
  }
  eventCountToday: number
  hasReportToday: boolean
  /** 当前数据目录（可能已重定向到其它盘） */
  dataDir: string
  version: string
  /** 学习联动桥运行状态 */
  bridge: BridgeStatus
}

export interface BridgeStatus {
  enabled: boolean
  running: boolean
  /** 仅监听 127.0.0.1；未运行为 0 */
  port: number
  startedAt: number
  lastQueryAt: number
  apiVersion: string
}

/** 桥片段：已脱敏，不含窗口标题、完整路径、页面正文 */
export interface BridgeSegment {
  id: string
  start: number
  end: number
  minutes: number
  source: 'app' | 'file' | 'browser'
  app: string
  /** app=应用类别；file=扩展名；browser=域名主机名 */
  target: string
  /** 仅限内置学术词表命中的词，不是原文 */
  tags: string[]
  subjectHint?: string
  /** 今日镜侧弱提示，0–1，仅作参考 */
  confidence: number
  idle: boolean
}

export interface BridgeHint {
  source: 'file' | 'browser'
  target: string
  tags: string[]
  subjectHint?: string
  count: number
}

export interface BridgeSegmentsResponse {
  apiVersion: string
  date: string
  generatedAt: number
  truncated: boolean
  segments: BridgeSegment[]
  hints: BridgeHint[]
}

export interface BridgeDailyResponse {
  apiVersion: string
  date: string
  activeMinutes: number
  focusMinutes: number
  switchCount: number
  byApp: { app: string; minutes: number }[]
  byHour: number[]
}

/** 知源学伴 → 今日镜：下发当天学习任务 */
export interface BridgeTaskInput {
  externalId: string
  title: string
  kpId?: string
  subject?: string
  estMinutes?: number
  dueAt?: number
}

export interface BridgeTaskPushRequest {
  day: string
  tasks: BridgeTaskInput[]
  /** 完成回写地址，仅允许 127.0.0.1/localhost */
  callback?: { url: string; token: string; sid?: string }
}

export interface BridgeTaskPushResponse {
  created: number
  skipped: number
  ids: number[]
}

/** 今日镜 → 知源学伴：任务完成证据 */
export interface BridgeTaskCompleteRequest {
  sid?: string
  externalId: string
  day: string
  kpId?: string
  segmentIds: string[]
  evidenceMinutes: number
}

export type ReminderLevel = 'normal' | 'important' | 'urgent'

export interface ReminderItem {
  taskId?: number
  memoId?: string
  id: string
  ts: number
  kind: 'rest' | 'focus' | 'error' | 'privacy' | 'status' | 'digest' | 'task' | 'backup' | 'memo'
  /** 提示力度：normal=静默卡片；important=有声通知+醒目卡片；urgent=持续提醒+窗口闪烁 */
  level?: ReminderLevel
  title: string
  body: string
  /** 具体解决办法（1–3 条） */
  solutions?: string[]
  /** 可执行动作：clear-clipboard / pause-15 */
  actions?: string[]
}

export interface HighlightSet {
  topApps: { app: string; minutes: number }[]
  hotFiles: { name: string; count: number }[]
  focusSegments: { app: string; start: number; end: number; minutes: number }[]
  switchCount: number
  errorCount: number
  sensitiveCount: number
  topDomains: { domain: string; count: number }[]
  topics: { topic: string; count: number }[]
  eventCount: number
  firstTs: number
  lastTs: number
  activeHistogram: number[] // 24 桶，每桶活跃秒数
  /** 各来源事件数（统计图表用） */
  sourceCounts: Record<SourceType, number>
}

export interface ProfileDay {
  activityVersion?: 1
  date: string
  activeMinutes: number
  topApps: { app: string; minutes: number }[]
  topTopics: { topic: string; count: number }[]
  focusMinutes: number
  switchCount: number
  peakHour: number
  /** 24 桶活跃秒数（周热力图用） */
  activeHistogram?: number[]
  /** 当天任务完成情况（行动层反馈） */
  taskDone?: number
  taskTotal?: number
  commCount?: number
}

export interface ProfileData {
  updatedAt: number
  days: ProfileDay[]
  insights: string[]
  totals: { daysTracked: number; activeHours: number; topAppsOverall: { app: string; minutes: number }[] }
}

export interface HotspotItem {
  title: string
  url: string
  source: string
  sourceKind: 'politics' | 'tech' | 'general'
  /** 原始热度（如浏览量），无则按排名 */
  heat?: number
  rank: number
  /** 一句话概述（抽取式） */
  summary: string
  fetchedAt: number
}

export interface HotspotSnapshot {
  fetchedAt: number
  items: HotspotItem[]
  failedSources: { source: string; error: string }[]
  /** 每源健康状态（本次抓取） */
  sourceStats?: Array<{ name: string; kind: string; ok: boolean; count: number; error?: string }>
}

export interface ReportSection {
  key: string
  title: string
  type: 'text' | 'list' | 'timeline' | 'kv' | 'hotspots'
  text?: string
  items?: { label: string; value?: string; sub?: string; ts?: number }[]
}

export type UsagePeriod = 'day' | 'week'
export interface UsageTotals {
  legacy?: boolean
  active: number
  focus: number
  switches: number
  apps: { app: string; minutes: number }[]
}
export interface UsageDay extends UsageTotals {
  hours: (number | null)[]
  segments?: {app: string; start: number; end: number; minutes: number}[]
}
export interface UsageReport {
  priorHours?: (number|null)[]
  energy?: {days:number; wh:number; peakW:number}
  archiveDates: string[]
  mode: UsagePeriod
  start: string
  end: string
  until: string
  asOf: string
  slots: { date: string; previous: string; current: UsageDay | null; prior: UsageDay | null }[]
  total: UsageTotals
  paired: { current: UsageTotals; prior: UsageTotals; count: number } | null
  recorded: number
  tasks: { done: number; total: number }
  legacy: boolean
  insights: string[]
}

export interface ReportData {
  usageSnapshot?: {version: 1; day: UsageDay; tasks: {done: number; total: number}}
  day: string
  createdAt: number
  oneLiner: string
  sections: ReportSection[]
  /** 导出用 Markdown 全文 */
  md: string
}

/** 聊天导出解析结果（不保留原文，仅统计） */
export interface ChatParseResult {
  total: number
  activeDays: number
  byDayTop: { date: string; count: number }[]
  hours: number[]
  peakHour: number
  topWords: string[]
  sample: string[]
}

// ---------- 任务 / 计划 / 搜索 ----------

export type TaskStatus = 'open' | 'done' | 'dismissed'
export type TaskSource = 'auto' | 'manual' | 'zhiyuan'
export type AgendaDraft = {
  title:string; day:string; hm:string; minutes:number; lead:number
  memoId?:string; id?:number; quote?:string; warning?:string; studyKey?:string; subject?:string
}
export type AssistantReply = {
  text:string; ai:boolean; drafts:AgendaDraft[]
  sources:{id:string;title:string;excerpt:string}[]
}

/** 重复规则：对标滴答清单 / Things 3 的周期提醒 */
export type RepeatRule =
  | { kind: 'none'; date?: string }
  | { kind: 'daily'; interval: number; anchor?: string } // 每 N 天（anchor=起始日 YYYY-MM-DD）
  | { kind: 'weekdays'; anchor?: string }
  | { kind: 'weekly'; days: number[]; anchor?: string }
  | { kind: 'monthly'; day: number | 'last'; anchor?: string }
  | { kind: 'yearly'; month: number; day: number; anchor?: string }

export interface MemoReminder {
  /** 提醒时刻 HH:mm（本地时间） */
  hm: string
  repeat: RepeatRule
  /** 下次触发的 epoch ms */
  nextAt: number
  /** 提示力度，默认 important */
  level?: ReminderLevel
  /** 稍后提醒时间（epoch ms），优先于 nextAt */
  snoozeUntil?: number
}

export interface Memo {
  id: string
  title: string
  body: string
  updatedAt: number
  pinned: boolean
  archived: boolean
  reminder?: MemoReminder
  capture?: { repeats?:number; lastSeen?:number; key: string; source: MemoSource|SourceType|'agent'; ts: number; category: string; ai: boolean; candidate?:boolean }
}

export type MemoSource = 'text' | 'browser' | 'clipboard'
export interface MemoScan {
  items: Memo[]
  message: string
  offline?: boolean
}

export interface TaskItem {
  memoId?: string
  advance?: number
  snoozeAt?: number
  id: number
  day: string
  title: string
  status: TaskStatus
  source: TaskSource
  createdAt: number
  doneAt?: number
  /** 到点提醒时间 HH:mm（当天） */
  remindAt?: string
  /** 已提醒的日期（防重复） */
  notifiedDay?: string
  /** 知源学伴下发的任务标识（同一天内幂等） */
  externalId?: string
  /** 考点 ID（知源知识图谱） */
  kpId?: string
  /** 科目键，例如 linear_algebra */
  subject?: string
  /** 预估学习分钟 */
  estMinutes?: number
  /** 期望完成时间，epoch ms */
  dueAt?: number
  /** 已回传并被学伴接受的证据分钟 */
  evidenceMinutes?: number
  /** 证据回传成功时间，epoch ms */
  evidenceSentAt?: number
  /** 任务细化说明（AI 提炼的「为什么/怎么做」，加密存储） */
  detail?: string
}

export interface PlanSlot {
  /** HH:mm */
  start: string
  end: string
  title: string
  taskId?: number
  /** 排期依据说明（预估时长/时段来源等） */
  detail?: string
  /** 执行步骤（带分钟分配，规则模板或 AI 生成） */
  steps?: string[]
}

export interface PlanData {
  day: string
  createdAt: number
  slots: PlanSlot[]
}

export interface SearchResultItem {
  title: string
  url: string
  snippet: string
}

export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface SearchSnapshot {
  query: string
  fetchedAt: number
  engine: string
  items: SearchResultItem[]
  error?: string
}

// ---------- 分类元信息（向导 / 开关卡片共用文案） ----------
export interface CategoryMeta {
  name: string
  icon: string
  reads: string
  why: string
  stores: string
  retention: string
  frequency: string
  /** 高危类：向导需二次确认 + 醒目提示 */
  risk?: boolean
}

export const CATEGORY_META: Record<CategoryKey, CategoryMeta> = {
  appWindow: {
    name: '应用使用与窗口切换',
    icon: '🪟',
    reads: '当前前台应用名称、窗口标题（每 2.5 秒轮询）',
    why: '统计你把时间花在哪些应用、专注与切换节奏',
    stores: '应用名、窗口标题（脱敏后）与时间段',
    retention: '原始记录次日清理，仅保留脱敏摘要',
    frequency: '2.5 秒一次（仅变化时记录）'
  },
  files: {
    name: '文件新建/修改',
    icon: '📁',
    reads: '桌面/文档/下载目录中文件的创建与修改事件',
    why: '发现反复打磨的文档与工作产出',
    stores: '路径摘要与扩展名（可隐藏具体文件名）',
    retention: '原始记录次日清理，仅保留脱敏摘要',
    frequency: '实时监听（写入稳定后记录）'
  },
  browser: {
    name: '浏览器历史',
    icon: '🌐',
    reads: 'Edge/Chrome 历史库的只读副本（新增访问）',
    why: '总结信息兴趣主题与查阅习惯',
    stores: '标题、域名、时间；不保存页面内容',
    retention: '原始记录次日清理，仅保留脱敏摘要',
    frequency: '每 5 分钟增量查询'
  },
  syslog: {
    name: 'Windows 系统日志',
    icon: '🛠️',
    reads: '系统/应用程序日志中的错误与警告事件',
    why: '发现卡顿、崩溃、磁盘异常等技术问题',
    stores: '事件来源、ID、级别与消息首行（脱敏后）',
    retention: '原始记录次日清理，仅保留脱敏摘要',
    frequency: '每 60 秒增量查询'
  },
  clipboard: {
    name: '剪贴板',
    icon: '📋',
    reads: '复制文本的内容（检测敏感模式）',
    why: '提醒你敏感信息（密码/卡号）进入剪贴板',
    stores: '仅保留脱敏片段或「检测到敏感类型」，不留原文',
    retention: '原始记录次日清理，仅保留脱敏摘要',
    frequency: '每 2 秒轮询（变化时记录）'
  },
  ocr: {
    name: '屏幕截图/OCR',
    icon: '🖥️',
    reads: '低频截取屏幕后本地 OCR，识别文字',
    why: '把屏幕内容变成可检索的工作摘要',
    stores: '仅保留脱敏短摘要；截图原图即时丢弃、不落盘',
    retention: '原始记录次日清理，仅保留脱敏摘要',
    frequency: '默认每 10 分钟 1 次',
    risk: true
  },
  chat: {
    name: '聊天记录',
    icon: '💬',
    reads: '你显式提供的聊天导出文件（txt/json/csv），不破解任何加密',
    why: '统计沟通频次与时段，生成主题概述',
    stores: '频次、时段、高频词；不保留聊天原文',
    retention: '原始记录次日清理，仅保留脱敏摘要',
    frequency: '手动导入解析',
    risk: true
  }
}

export const CATEGORY_ORDER: CategoryKey[] = ['appWindow', 'files', 'browser', 'syslog', 'clipboard', 'ocr', 'chat']

// ---------- IPC 通道 ----------
export const IPC = {
  getState: 'get:state',
  setMaster: 'set:master',
  setCategory: 'set:category',
  setPause: 'set:pause',
  setExclusions: 'set:exclusions',
  setDnd: 'set:dnd',
  setGeneral: 'set:general',
  petTestBubble: 'pet:test-bubble',
  getTimeline: 'get:timeline',
  getHighlights: 'get:highlights',
  getProfile: 'get:profile',
  getExternalHotspots: 'get:external-hotspots',
  generateReport: 'report:generate',
  getReport: 'report:get',
  usageReport: 'report:usage',
  briefDay: 'app:brief-day',
  exportWeek: 'report:export-week',
  exportReport: 'report:export',
  runCleanup: 'data:cleanup-now',
  deleteToday: 'data:delete-today',
  resetProfile: 'data:reset-profile',
  clearSummaries: 'data:clear-summaries',
  parseChat: 'chat:parse',
  chooseDir: 'dialog:choose-dir',
  dataMigrate: 'data:migrate',
  memosList: 'memos:list',
  agenda: 'assistant:agenda',
  studyLink:'assistant:study',pulse: 'assistant:pulse', undoPlan:'assistant:undo', mini:'assistant:mini',
  desktopFind: 'desktop:find',
  hub:'hub:action',hubFrame:'hub:frame',hubWake:'hub:wake',
  care:'care:action',careUpdate:'care:update',
  workspace: 'assistant:workspace',
  memoIncoming: 'memos:incoming',
  snooze: 'assistant:snooze',
  schedule: 'assistant:schedule',
  assistant: 'assistant:query',
  memoScan: 'memos:scan',
  memoStart: 'memos:start-model',
  memosSave: 'memos:save',
  memosDelete: 'memos:delete',
  tasksList: 'tasks:list',
  tasksAdd: 'tasks:add',
  tasksSetStatus: 'tasks:set-status',
  tasksSetRemind: 'tasks:set-remind',
  tasksTop3: 'tasks:top3',
  tasksSweep: 'tasks:sweep',
  tasksExtract: 'tasks:extract',
  planGet: 'plan:get',
  planGenerate: 'plan:generate',
  searchRun: 'search:run',
  chatAsk: 'chat:ask',
  chatChunk: 'chat:chunk',
  chatDone: 'chat:done',
  chatStop: 'chat:stop',
  getChats: 'chat:history',
  aiStatus: 'ai:status',
  energyNow: 'energy:now',
  energyToday: 'energy:today',
  pushEnergy: 'push:energy',
  getAudit: 'audit:tail',
  getReminders: 'reminders:get',
  dismissReminder: 'reminders:dismiss',
  reminderAction: 'reminders:action',
  notifyDigest: 'notify:digest',
  notifyScan: 'notify:scan',
  weatherNow: 'weather:now',
  geocodeCity: 'weather:geocode',
  quickAsk: 'assistant:quick-ask',
  autoStart: 'app:autostart',
  update: 'app:update',
  openExternal: 'shell:open-external',
  chooseFile: 'dialog:choose-file',
  pushEvents: 'push:events',
  orbMotion:'mini:motion',
  trayAction:'tray:action',
  idleWindow:'window:idle',
  pushState: 'push:state',
  pushReminders: 'push:reminders'
} as const

// ---------- 默认配置 ----------
export function defaultConfig(): AppConfig {
  const categories = {} as CategoryMap
  for (const k of CATEGORY_ORDER) categories[k] = { enabled: false, auth: 'none' }
  return {
    wizardDone: false,
    master: false,
    categories,
    exclusions: {
      apps: ['1password', 'bitwarden', 'keepass'],
      titles: [],
      domains: [],
      folders: [],
      clipboardKeywords: []
    },
    pauseUntil: 0,
    dnd: { enabled: true, start: '22:30', end: '08:00' },
    reportTime: '22:00',
    cleanupTime: '00:10',
    fileShowNames: true,
    ocrIntervalMin: 10,
    highContrast: false,
    ai: { enabled: false, model: '' },
    pet: { enabled: true },
    bridge: { enabled: false },
    energy: { enabled: false, intervalSec: 5 },
    identity: {},
    notifyWatch: { enabled: false },
    weather: { enabled: false, city: '' },
    autoStart: false,
    autoCheckUpdates: true
  }
}

export const APP_VERSION = '0.5.2'
export type UpdateAction = 'check' | 'install' | 'cancel' | 'ready'
export interface UpdateState {
  phase: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'verifying' | 'extracting' | 'restarting' | 'error'
  checked?: number
  latest?: string
  notes?: string
  bytes?: number
  total?: number
  error?: string
}
