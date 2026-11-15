// 类型化 API 封装：渲染进程唯一的数据入口（全部经 IPC，不直连存储）
import type {
  AppSnapshot,
  UnifiedEvent,
  HighlightSet,
  ProfileData,
  HotspotSnapshot,
  ReportData,
  ReminderItem,
  ChatParseResult,
  TaskItem,
  PlanData,
  SearchSnapshot,
  CategoryKey,
  AuthLevel
} from '../../../shared/types'

export const api = {
  getState: () => window.today.getState() as Promise<AppSnapshot>,
  setMaster: (on: boolean) => window.today.setMaster(on) as Promise<AppSnapshot>,
  setCategory: (key: CategoryKey, patch: { enabled?: boolean; auth?: AuthLevel }) =>
    window.today.setCategory(key, patch) as Promise<AppSnapshot>,
  setPause: (minutes: number) => window.today.setPause(minutes) as Promise<AppSnapshot>,
  setExclusions: (patch: Record<string, string[]>) => window.today.setExclusions(patch) as Promise<AppSnapshot>,
  setDnd: (patch: { enabled?: boolean; start?: string; end?: string }) => window.today.setDnd(patch) as Promise<AppSnapshot>,
  setGeneral: (patch: Record<string, unknown>) => window.today.setGeneral(patch) as Promise<AppSnapshot>,
  petTestBubble: () => window.today.petTestBubble() as Promise<boolean>,

  getTimeline: () => window.today.getTimeline() as Promise<UnifiedEvent[]>,
  getHighlights: () => window.today.getHighlights() as Promise<HighlightSet>,
  getProfile: () => window.today.getProfile() as Promise<ProfileData | null>,
  getExternalHotspots: (force?: boolean) => window.today.getExternalHotspots(force) as Promise<HotspotSnapshot>,

  generateReport: (day?: string) => window.today.generateReport(day) as Promise<ReportData>,
  getReport: (day?: string) => window.today.getReport(day) as Promise<ReportData | null>,
  exportReport: (day: string, format: 'md' | 'pdf') => window.today.exportReport(day, format) as Promise<string>,
  aiStatus: () => window.today.aiStatus() as Promise<{ ok: boolean; models: string[]; error?: string }>,

  runCleanup: () => window.today.runCleanup() as Promise<{ rawDeleted: number; summaryDeleted: number }>,
  deleteToday: () => window.today.deleteToday() as Promise<boolean>,
  resetProfile: () => window.today.resetProfile() as Promise<boolean>,
  clearSummaries: () => window.today.clearSummaries() as Promise<boolean>,

  parseChat: (filePath: string) => window.today.parseChat(filePath) as Promise<ChatParseResult>,

  // 任务 / 计划 / 搜索
  tasksList: (day?: string) => window.today.tasksList(day) as Promise<TaskItem[]>,
  tasksAdd: (title: string) => window.today.tasksAdd(title) as Promise<number>,
  tasksSetStatus: (id: number, status: 'open' | 'done' | 'dismissed') => window.today.tasksSetStatus(id, status) as Promise<boolean>,
  tasksSetRemind: (id: number, hm: string | null) => window.today.tasksSetRemind(id, hm) as Promise<boolean>,
  tasksTop3: (day?: string) => window.today.tasksTop3(day) as Promise<TaskItem[]>,
  tasksSweep: () => window.today.tasksSweep() as Promise<{ swept: number; titles: string[] }>,
  tasksExtract: () => window.today.tasksExtract() as Promise<{ added: number; candidates: string[] }>,
  planGet: (day?: string) => window.today.planGet(day) as Promise<PlanData | null>,
  planGenerate: (day?: string) => window.today.planGenerate(day) as Promise<PlanData>,
  searchRun: (query: string) => window.today.searchRun(query) as Promise<SearchSnapshot>,
  chatAsk: (query: string, history: Array<{ role: 'user' | 'assistant'; content: string }>) =>
    window.today.chatAsk(query, history) as Promise<{ requestId: string }>,
  chatStop: (requestId: string) => window.today.chatStop(requestId) as Promise<boolean>,
  getChats: (day?: string) => window.today.getChats(day) as Promise<Array<{ role: 'user' | 'assistant'; content: string; ts: number }>>,
  onChatChunk: (cb: (p: { requestId: string; delta?: string }) => void) => window.today.onChatChunk(cb as unknown as (e: unknown) => void),
  onChatDone: (cb: (p: { requestId: string; answer?: string; ok?: boolean }) => void) => window.today.onChatDone(cb as unknown as (e: unknown) => void),

  getAudit: () => window.today.getAudit() as Promise<Array<{ ts: number; action: string; detail: Record<string, unknown> }>>,
  getReminders: () => window.today.getReminders() as Promise<ReminderItem[]>,
  dismissReminder: (id: string) => window.today.dismissReminder(id) as Promise<boolean>,
  reminderAction: (action: string) => window.today.reminderAction(action) as Promise<boolean>,

  openExternal: (url: string) => window.today.openExternal(url) as Promise<boolean>,
  chooseFile: () => window.today.chooseFile() as Promise<string | null>,
  chooseDir: () => window.today.chooseDir() as Promise<string | null>,
  dataMigrate: (target: string) => window.today.dataMigrate(target) as Promise<{ ok: boolean; message: string }>,

  onEvents: (cb: (events: UnifiedEvent[]) => void) => window.today.onEvents(cb as (e: unknown[]) => void),
  onState: (cb: (state: AppSnapshot) => void) => window.today.onState(cb as (s: unknown) => void),
  onReminders: (cb: (r: ReminderItem) => void) => window.today.onReminders(cb as (r: unknown) => void)
}
