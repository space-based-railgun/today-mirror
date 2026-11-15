// 今日驾驶舱：左=开关与隐私 中=时间轴与提醒 右=画像与热点
import { useEffect, useRef, useState } from 'react'
import type { AppSnapshot, HighlightSet, ProfileData, UnifiedEvent } from '../../../../shared/types'
import { CATEGORY_ORDER } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import { MiniSwitchRow } from '../components/SwitchCards'
import { TasksPlanCard } from '../components/TasksPlanCard'
import { ReminderStack } from '../components/ReminderStack'
import { ProfilePanel, LocalHotspotPanel, ExternalHotspotPanel } from '../components/Panels'
import { SearchPanel } from '../components/SearchPanel'
import { PrivacyLight } from '../components/PrivacyLight'
import { prettyApp } from '../stats'

function hhmm(ts: number): string {
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function Dashboard({ goSettings }: { goSettings: () => void }) {
  const { snap, reminders, dismissReminder, refresh } = useApp()
  const [events, setEvents] = useState<UnifiedEvent[]>([])
  const [highlights, setHighlights] = useState<HighlightSet | null>(null)
  const [profile, setProfile] = useState<ProfileData | null>(null)
  const seenKeys = useRef<Set<string>>(new Set())

  const poll = async () => {
    try {
      const [tl, hl] = await Promise.all([api.getTimeline(), api.getHighlights()])
      setEvents(tl)
      for (const e of tl) seenKeys.current.add(`${e.ts}|${e.app}|${e.summary}`)
      setHighlights(hl)
    } catch { /* 忽略轮询失败 */ }
  }

  useEffect(() => {
    void poll()
    void api.getProfile().then(setProfile).catch(() => undefined)
    const t = setInterval(() => void poll(), 6000)
    const p = setInterval(() => void api.getProfile().then(setProfile).catch(() => undefined), 60000)
    const off = api.onEvents((batch) => {
      setEvents((prev) => {
        const fresh = batch.filter((e) => !seenKeys.current.has(`${e.ts}|${e.app}|${e.summary}`))
        for (const e of fresh) seenKeys.current.add(`${e.ts}|${e.app}|${e.summary}`)
        return [...fresh, ...prev].slice(0, 400)
      })
    })
    return () => {
      clearInterval(t)
      clearInterval(p)
      off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!snap) return null
  const paused = snap.privacy.state === 'paused'

  return (
    <div className="dash">
      {/* 左栏：开关与隐私 */}
      <div className="dash-col">
        <div className="glass hud">
          <div className="card-title"><span className="bar" />总开关</div>
          <div className="switch-row">
            <PrivacyLight state={snap.privacy.state} big />
            <div className="meta">
              <div className="name">{snap.privacy.state === 'on' ? '采集运行中' : snap.privacy.state === 'paused' ? `已暂停 ${snap.privacy.pauseRemainMin ?? 0} 分钟` : '全部停止'}</div>
              <div className="sub">本机处理 · 不上传云端 · 次日 {snap.config.cleanupTime} 清理原始日志</div>
            </div>
            <div
              className={`toggle ${snap.config.master ? 'on' : ''}`}
              role="switch"
              aria-checked={snap.config.master}
              tabIndex={0}
              onClick={() => void api.setMaster(!snap.config.master).then(() => refresh())}
              onKeyDown={(e) => { if (e.key === 'Enter') void api.setMaster(!snap.config.master).then(() => refresh()) }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <button disabled={paused} onClick={() => void api.setPause(15).then(() => refresh())}>暂停15′</button>
            <button disabled={paused} onClick={() => void api.setPause(30).then(() => refresh())}>暂停30′</button>
            <button disabled={paused} onClick={() => void api.setPause(60).then(() => refresh())}>暂停60′</button>
            {paused && <button className="primary" onClick={() => void api.setPause(0).then(() => refresh())}>恢复</button>}
          </div>
          <div style={{ marginTop: 10, fontSize: 11, color: 'var(--faint)' }}>
            今日事件 {snap.eventCountToday} 条 · 日报时间 {snap.config.reportTime}
          </div>
        </div>

        <div className="glass hud">
          <div className="card-title"><span className="bar" />分类开关</div>
          {CATEGORY_ORDER.map((k) => (
            <MiniSwitchRow key={k} snap={snap} k={k} onOpen={goSettings} />
          ))}
        </div>
      </div>

      {/* 中栏：重点 / 提醒 / 时间轴 */}
      <div className="dash-col">
        <div className="glass hud">
          <div className="card-title"><span className="bar" />今日重点 <span style={{ letterSpacing: 0, marginLeft: 'auto', fontSize: 10.5 }}>按使用时长与浏览主题汇总 · 悬停看详情</span></div>
          {highlights && highlights.topApps.length > 0 ? (
            <div className="hl-rows">
              {highlights.topApps.length > 0 && (
                <div className="hl-row" title="按前台使用时长合计（空闲时间已剔除）">
                  <span className="hl-k">用时</span>
                  <span className="hl-v">
                    {highlights.topApps.slice(0, 3).map((a) => `${prettyApp(a.app)} ${a.minutes} 分钟`).join(' · ')}
                  </span>
                </div>
              )}
              {highlights.focusSegments.slice(0, 1).map((f, i) => (
                <div className="hl-row hl-em" key={i} title="连续停留在同一应用且不少于 25 分钟">
                  <span className="hl-k">专注</span>
                  <span className="hl-v">{prettyApp(f.app)} 连续 {f.minutes} 分钟（{hhmm(f.start)}–{hhmm(f.end)}）</span>
                </div>
              ))}
              {highlights.topics.filter((t) => t.topic !== '其他').slice(0, 2).length > 0 && (
                <div className="hl-row" title="按浏览器访问的网站主题归类">
                  <span className="hl-k">主题</span>
                  <span className="hl-v">
                    {highlights.topics.filter((t) => t.topic !== '其他').slice(0, 2).map((t) => `${t.topic} ${t.count} 次`).join(' · ')}
                  </span>
                </div>
              )}
              {highlights.errorCount > 0 && (
                <div className="hl-row" title="Windows 系统/应用日志中的错误与警告">
                  <span className="hl-k">异常</span>
                  <span className="hl-v">系统错误/警告 {highlights.errorCount} 条（详见时间轴或日报）</span>
                </div>
              )}
              {highlights.sensitiveCount > 0 && (
                <div className="hl-row" title="剪贴板/屏幕中检测到敏感模式，原文已自动脱敏">
                  <span className="hl-k">隐私</span>
                  <span className="hl-v">敏感内容出现 {highlights.sensitiveCount} 次（已自动脱敏，原文未保存）</span>
                </div>
              )}
            </div>
          ) : (
            <div className="empty-hint">开启采集后，今日重点会出现在这里（用时/专注/主题/异常）。</div>
          )}
        </div>

        <div className="glass hud">
          <div className="card-title"><span className="bar" />实时提醒</div>
          <ReminderStack items={reminders} onDismiss={dismissReminder} />
        </div>

        <TasksPlanCard events={events} highlights={highlights} profile={profile} />
      </div>

      {/* 右栏：画像与热点 */}
      <div className="dash-col">
        <ProfilePanel profile={profile} highlights={highlights} />
        <LocalHotspotPanel highlights={highlights} />
        <ExternalHotspotPanel />
        <SearchPanel />
      </div>
    </div>
  )
}
