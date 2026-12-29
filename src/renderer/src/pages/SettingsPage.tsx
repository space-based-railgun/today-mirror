// 设置页：开关明细 / 排除名单 / 免打扰 / 数据管理 / 审计 / 聊天导出 / 隐私说明
import { useEffect, useState } from 'react'
import type { AppSnapshot, ChatParseResult, Exclusions } from '../../../../shared/types'
import { CATEGORY_ORDER } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'
import { SwitchCard } from '../components/SwitchCards'
import {UpdatePanel} from '../components/UpdatePanel'
import { CITY_PRESETS, findCityPreset } from '../../../../shared/weather'

type AuditEntry = { ts: number; action: string; detail: Record<string, unknown> }

function TagEditor({ values, onChange, placeholder }: { values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState('')
  const add = () => {
    const v = draft.trim()
    if (!v || values.includes(v)) return
    onChange([...values, v])
    setDraft('')
  }
  return (
    <div className="tag-editor">
      {values.map((v) => (
        <span className="tag" key={v}>
          {v}
          <button onClick={() => onChange(values.filter((x) => x !== v))}>×</button>
        </span>
      ))}
      <input
        style={{ width: 180 }}
        placeholder={placeholder}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') add() }}
      />
      <button onClick={add}>添加</button>
    </div>
  )
}

export function SettingsPage() {
  const { snap, refresh } = useApp()
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([])
  const [chatResult, setChatResult] = useState<ChatParseResult | null>(null)
  const [confirmAction, setConfirmAction] = useState<string>('')
  const [cleanupInfo, setCleanupInfo] = useState('')
  const [modelDraft, setModelDraft] = useState('')
  const [aiHint, setAiHint] = useState('')
  const [petHint, setPetHint] = useState('')
  const [idDraft, setIdDraft] = useState<{ nickname: string; role: string; schedule: string; notes: string } | null>(null)
  const [idGoals, setIdGoals] = useState<string[]>([])
  const [scriptDraft, setScriptDraft] = useState('')
  const [notifyHint, setNotifyHint] = useState('')
  const [notifyBusy, setNotifyBusy] = useState(false)
  const [weatherHint, setWeatherHint] = useState('')
  const [cityDraft, setCityDraft] = useState('')
  const [autoHint, setAutoHint] = useState('')

  const loadAudit = async () => setAuditLog(await api.getAudit())

  useEffect(() => {
    void loadAudit()
  }, [])

  useEffect(() => {
    setModelDraft(snap?.config.ai?.model ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap?.config.ai?.model])

  useEffect(() => {
    setScriptDraft(snap?.config.energy?.scriptPath ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap?.config.energy?.scriptPath])

  useEffect(() => {
    setCityDraft(snap?.config.weather?.city ?? '')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap?.config.weather?.city])

  // 身份卡草稿：配置变化时同步（提交后远端与草稿一致，不会打断输入）
  const idSig = [
    snap?.config.identity?.nickname ?? '', snap?.config.identity?.role ?? '',
    snap?.config.identity?.schedule ?? '', snap?.config.identity?.notes ?? '',
    (snap?.config.identity?.goals ?? []).join(',')
  ].join('|')
  useEffect(() => {
    const id = snap?.config.identity ?? {}
    setIdDraft({ nickname: id.nickname ?? '', role: id.role ?? '', schedule: id.schedule ?? '', notes: id.notes ?? '' })
    setIdGoals(id.goals ?? [])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idSig])

  if (!snap) return null
  const cfg = snap.config

  const commitIdentity = (over?: { nickname?: string; role?: string; schedule?: string; notes?: string }) => {
    if (!idDraft) return
    const next = { ...idDraft, ...over }
    if (over) setIdDraft(next)
    void api.setGeneral({ identity: { ...next, goals: idGoals } }).then(() => refresh())
  }

  const setEx = (patch: Partial<Exclusions>) => void api.setExclusions(patch as Record<string, string[]>).then(() => refresh())

  const scanNotify = async () => {
    if (notifyBusy) return
    setNotifyBusy(true)
    try {
      const d = await api.notifyScan()
      setNotifyHint(d.error ? `读取失败：${d.error}` : `已扫描：今日 ${d.todayCount} 条，缓存共 ${d.total} 条`)
    } catch {
      setNotifyHint('扫描失败，请稍后重试')
    } finally {
      setNotifyBusy(false)
    }
  }

  const saveCity = async () => {
    const name = cityDraft.trim()
    if (!name) { setWeatherHint('请填写城市名，如：昆明'); return }
    const preset = findCityPreset(name)
    const geo = preset
      ? { found: true as const, name: preset.name, lat: preset.lat, lon: preset.lon }
      : await api.geocodeCity(name)
    if (!geo.found || geo.lat === undefined || geo.lon === undefined) {
      setWeatherHint(geo.error ?? '没找到这个城市，换个更常见的写法试试')
      return
    }
    await api.setGeneral({
      weather: { enabled: cfg.weather?.enabled ?? false, city: geo.name ?? name, lat: geo.lat, lon: geo.lon }
    })
    await refresh()
    if(!cfg.weather?.enabled){setWeatherHint('已保存城市，开启天气后更新预报。');return}
    const w = await api.weatherNow(true)
    setWeatherHint(
      w.ok && w.current
        ? `已保存：${w.city} 现在 ${Math.round(w.current.temp)}℃ ${w.current.text}`
        : `位置已保存，但暂时取不到天气：${w.error ?? '网络不可用'}`
    )
  }

  const runConfirmed = async (action: string, fn: () => Promise<unknown>, doneMsg?: string) => {
    if (confirmAction !== action) {
      setConfirmAction(action)
      return
    }
    setConfirmAction('')
    await fn()
    if (doneMsg) setCleanupInfo(doneMsg)
    await refresh()
  }

  const pickChat = async () => {
    const p = await api.chooseFile()
    if (!p) return
    try {
      const r = await api.parseChat(p)
      setChatResult(r)
      await refresh()
    } catch (e) {
      setChatResult(null)
      setCleanupInfo(`解析失败：${String(e)}`)
    }
  }

  return (
    <div className="view-scroll">
      <div className="settings-page">
        <UpdatePanel snap={snap} refresh={refresh}/>
        <section className="glass set-card">
          <h3>外观与快捷助理</h3>
          <div className="set-row"><span className="lab">主题</span>
            {(['dark','light','system'] as const).map(k=><button key={k} aria-pressed={(snap.config.theme??'dark')===k}
              className={(snap.config.theme??'dark')===k?'primary':''} onClick={()=>void api.setGeneral({theme:k}).then(()=>refresh())}>{{dark:'深色',light:'浅色',system:'跟随系统'}[k]}</button>)}</div>
          {(['quickKey','orb','autoQuiet'] as const).map(k=><label className="set-row" key={k}>
            <input type="checkbox" checked={snap.config[k]??(k!=='orb')} onChange={e=>void api.setGeneral({[k]:e.target.checked}).then(()=>refresh())}/>
            {{quickKey:'全局快捷键 Ctrl + Shift + 空格 · 打开快捷面板，Ctrl + Enter 保存速记',orb:'显示悬浮球 · 单击展开，按住拖动，免打扰时隐藏',autoQuiet:'全屏、常见会议及游戏时静音 · 需已授权窗口采集'}[k]}
            {k==='quickKey'&&snap.config.quickKey!==false&&!snap.quickReady&&<small>快捷键被占用，可关闭后重新开启</small>}
          </label>)}
        </section>
        {/* 分类开关 */}
        <div>
          {CATEGORY_ORDER.map((k) => (
            <SwitchCard key={k} snap={snap} k={k} />
          ))}
        </div>

        {/* 排除名单 */}
        <div className="glass hud set-card">
          <h3>排除名单（命中即不采集）</h3>
          <div className="set-row"><span className="lab">应用/进程</span>
            <TagEditor values={cfg.exclusions.apps} onChange={(v) => setEx({ apps: v })} placeholder="如 1password" />
          </div>
          <div className="set-row"><span className="lab">窗口标题含</span>
            <TagEditor values={cfg.exclusions.titles} onChange={(v) => setEx({ titles: v })} placeholder="如 银行" />
          </div>
          <div className="set-row"><span className="lab">网站域名</span>
            <TagEditor values={cfg.exclusions.domains} onChange={(v) => setEx({ domains: v })} placeholder="如 bank.example.com" />
          </div>
          <div className="set-row"><span className="lab">文件夹</span>
            <TagEditor values={cfg.exclusions.folders} onChange={(v) => setEx({ folders: v })} placeholder="如 D:/私人文件" />
          </div>
          <div className="set-row"><span className="lab">剪贴板关键词</span>
            <TagEditor values={cfg.exclusions.clipboardKeywords} onChange={(v) => setEx({ clipboardKeywords: v })} placeholder="含此词的复制整条跳过" />
          </div>
        </div>

        {/* 常规设置 */}
        <div className="glass hud set-card">
          <h3>常规设置</h3>
          <div className="set-row"><span className="lab">日报时间</span>
            <input type="time" value={cfg.reportTime} onChange={(e) => void api.setGeneral({ reportTime: e.target.value }).then(() => refresh())} />
            <span className="hint">每天到点自动生成</span>
          </div>
          <div className="set-row"><span className="lab">清理时间</span>
            <input type="time" value={cfg.cleanupTime} onChange={(e) => void api.setGeneral({ cleanupTime: e.target.value }).then(() => refresh())} />
            <span className="hint">次日此时刻清理原始日志</span>
          </div>
          <div className="set-row"><span className="lab">免打扰</span>
            <div className={`toggle ${cfg.dnd.enabled ? 'on' : ''}`} onClick={() => void api.setDnd({ enabled: !cfg.dnd.enabled }).then(() => refresh())} />
            <input type="time" value={cfg.dnd.start} onChange={(e) => void api.setDnd({ start: e.target.value }).then(() => refresh())} />
            <span>至</span>
            <input type="time" value={cfg.dnd.end} onChange={(e) => void api.setDnd({ end: e.target.value }).then(() => refresh())} />
            <span className="hint">时段内不弹系统通知</span>
          </div>
          <div className="set-row"><span className="lab">文件显示文件名</span>
            <div className={`toggle ${cfg.fileShowNames ? 'on' : ''}`} onClick={() => void api.setGeneral({ fileShowNames: !cfg.fileShowNames }).then(() => refresh())} />
            <span className="hint">关闭后仅记录 目录/*扩展名</span>
          </div>
          <div className="set-row"><span className="lab">OCR 间隔（分钟）</span>
            <input type="number" min={5} max={60} value={cfg.ocrIntervalMin} style={{ width: 70 }}
              onChange={(e) => void api.setGeneral({ ocrIntervalMin: Math.max(5, Number(e.target.value) || 10) }).then(() => refresh())} />
          </div>
          <div className="set-row"><span className="lab">高对比模式</span>
            <div className={`toggle ${cfg.highContrast ? 'on' : ''}`} onClick={() => void api.setGeneral({ highContrast: !cfg.highContrast }).then(() => refresh())} />
            <span className="hint">关闭毛玻璃、提亮文字</span>
          </div>
          <div className="set-row"><span className="lab">开机自启</span>
            <div className={`toggle ${cfg.autoStart ? 'on' : ''}`} onClick={() => void api.autoStart(!cfg.autoStart).then((st) => {
              setAutoHint(st.supported ? (st.error ?? (st.enabled ? '已登记到 Windows 启动项' : '已从启动项移除')) : `无法设置：${st.error ?? '系统不支持'}`)
              refresh()
            })} />
            <span className="hint">登录 Windows 后自动在托盘常驻，不弹主窗口；免打扰与提醒规则照常生效{autoHint && ` · ${autoHint}`}</span>
          </div>
          <div className="set-row"><span className="lab">Ollama 本地模型</span>
            <div className={`toggle ${cfg.ai?.enabled ? 'on' : ''}`} onClick={() => void api.setGeneral({ ai: { enabled: !cfg.ai?.enabled, model: cfg.ai?.model ?? '' } }).then(() => refresh())} />
            <input
              placeholder="模型名（如 qwen2.5:7b）"
              value={modelDraft}
              style={{ width: 180 }}
              onChange={(e) => setModelDraft(e.target.value)}
              onBlur={() => { if (modelDraft !== (cfg.ai?.model ?? '')) void api.setGeneral({ ai: { enabled: cfg.ai?.enabled ?? false, model: modelDraft.trim() } }).then(() => refresh()) }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
            />
            <button onClick={async () => {
              const st = await api.aiStatus()
              setAiHint(st.ok ? `已连接，可用模型：${st.models.slice(0, 5).join('、')}` : `未检测到 Ollama（${st.error ?? '未知'}）。安装并运行 ollama serve 后重试`)
            }}>测试连接</button>
            {aiHint && <span className="hint" style={{ wordBreak: 'break-all' }}>{aiHint}</span>}
          </div>
          <div className="set-row"><span className="lab">AI 说明</span>
            <span className="hint">启用后日报「一句话总结」与「对主人的认识」由本地模型生成；提示词只含脱敏统计聚合，全程 127.0.0.1，失败自动回退规则版</span>
          </div>
          <div className="set-row"><span className="lab">主人身份卡</span>
            <span className="hint">自述称呼/身份/目标/作息——日报「对主人的认识」、问答、任务提炼与计划排期都会参考；只存本机 config.json</span>
          </div>
          {idDraft && (
            <>
              <div className="set-row"><span className="lab">称呼</span>
                <input placeholder="怎么称呼你（如：阿辰）" value={idDraft.nickname} style={{ width: 180 }}
                  onChange={(e) => setIdDraft({ ...idDraft, nickname: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  onBlur={() => commitIdentity()} />
                <span className="hint">填了之后 AI 用这个称呼叫你；留空则用「你」</span>
              </div>
              <div className="set-row"><span className="lab">身份</span>
                <input placeholder="如：大三 · 备考期末" value={idDraft.role} style={{ width: 180 }}
                  onChange={(e) => setIdDraft({ ...idDraft, role: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  onBlur={() => commitIdentity()} />
              </div>
              <div className="set-row"><span className="lab">当前目标</span>
                <TagEditor values={idGoals} placeholder="加一个目标后回车"
                  onChange={(v) => { setIdGoals(v); if (idDraft) void api.setGeneral({ identity: { ...idDraft, goals: v } }).then(() => refresh()) }} />
              </div>
              <div className="set-row"><span className="lab">作息偏好</span>
                <input placeholder="如：7:30 起床，13:00 午休，24:00 前睡" value={idDraft.schedule} style={{ width: 240 }}
                  onChange={(e) => setIdDraft({ ...idDraft, schedule: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  onBlur={() => commitIdentity()} />
              </div>
              <div className="set-row"><span className="lab">其它背景</span>
                <input placeholder="项目 / 考试 / 偏好等上下文" value={idDraft.notes} style={{ width: 240 }}
                  onChange={(e) => setIdDraft({ ...idDraft, notes: e.target.value })}
                  onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
                  onBlur={() => commitIdentity()} />
              </div>
            </>
          )}
          <div className="set-row"><span className="lab">桌宠联动</span>
            <div className={`toggle ${cfg.pet?.enabled ? 'on' : ''}`} onClick={() => void api.setGeneral({ pet: { enabled: !cfg.pet?.enabled } }).then(() => refresh())} />
            <button onClick={async () => {
              const online = await api.petTestBubble()
              setPetHint(online ? '气泡已发出，看鲸语旁边（停留 15 秒）' : '鲸语不在线：先启动桌宠再测')
            }}>测试气泡</button>
            <span className="hint">鲸语在线时提醒以气泡出现在其身边；气泡可拖动（位置自动记住），点气泡右上角 ↺ 恢复自动避让；专注 25 分钟起安静陪伴，深夜会催你休息{petHint && ` · ${petHint}`}</span>
          </div>
          <div className="set-row"><span className="lab">学习联动</span>
            <div className={`toggle ${cfg.bridge?.enabled ? 'on' : ''}`} onClick={() => void api.setGeneral({ bridge: { enabled: !cfg.bridge?.enabled } }).then(() => refresh())} />
            <span className="hint">
              {snap.bridge.running ? `运行中 · 127.0.0.1:${snap.bridge.port}` : '未运行'}
              {' · '}仅向本机知源学伴提供脱敏片段（应用类别/域名/扩展名/分钟数），不含窗口标题、完整路径与正文；只走回环，不出本机
            </span>
          </div>
          <div className="set-row"><span className="lab">授权向导</span>
            <button onClick={() => void api.setGeneral({ wizardDone: false }).then(() => refresh())}>重新运行向导</button>
            <span className="hint">重走 7 类逐项授权（不会清数据）</span>
          </div>
        </div>

        {/* 首页简报 · 可选数据源（系统通知摘要 / 天气） */}
        <div className="glass hud set-card">
          <h3>首页简报 · 可选数据源</h3>
          <div className="set-row"><span className="lab">系统通知摘要</span>
            <div className={`toggle ${cfg.notifyWatch?.enabled ? 'on' : ''}`} onClick={() => void api.setGeneral({ notifyWatch: { enabled: !cfg.notifyWatch?.enabled } }).then(() => refresh())} />
            <button disabled={!cfg.notifyWatch?.enabled || notifyBusy} onClick={() => void scanNotify()}>{notifyBusy ? '扫描中…' : '立即扫描'}</button>
            <span className="hint">
              只读 Windows 通知数据库的副本（%LOCALAPPDATA%\Microsoft\Windows\Notifications），提取标题与正文生成「通知摘要」与历史；
              需总开关处于采集运行中，默认关闭，不联网，最多保留 7 天，命中验证码/卡号/令牌的通知整条跳过。{notifyHint && ` · ${notifyHint}`}
            </span>
          </div>
          <div className="set-row"><span className="lab">天气</span>
            <div className={`toggle ${cfg.weather?.enabled ? 'on' : ''}`} onClick={() => {
              if (!cfg.weather?.city) setWeatherHint('开启后请填写并保存城市')
              void api.setGeneral({ weather: { enabled: !cfg.weather?.enabled } }).then(() => refresh())
            }} />
            <input
              list="brief-city-presets"
              placeholder="城市（如 昆明）"
              value={cityDraft}
              style={{ width: 130 }}
              onChange={(e) => setCityDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void saveCity() }}
            />
            <datalist id="brief-city-presets">{CITY_PRESETS.map((c) => <option key={c.name} value={c.name} />)}</datalist>
            <button onClick={() => void saveCity()}>保存城市</button>
            <span className="hint">
              首页显示三天预报与穿衣建议。选择预设以外的城市时会联网查询地名，打开天气后向 Open-Meteo 发送坐标。缓存 30 分钟。{weatherHint && ` · ${weatherHint}`}
            </span>
          </div>
        </div>

        {/* 能耗采集（轻能管家内核） */}
        <div className="glass hud set-card">
          <h3>能耗采集（轻能管家内核）</h3>
          <div className="set-row"><span className="lab">启用能耗采样</span>
            <div className={`toggle ${cfg.energy?.enabled ? 'on' : ''}`} onClick={() => void api.setGeneral({ energy: { enabled: !cfg.energy?.enabled } }).then(() => refresh())} />
            <span className="hint">
              每 {cfg.energy?.intervalSec ?? 5} 秒读取 CPU、功率、电池和进程组资源占用。
              写本机数据库，不进时间轴，不上传
            </span>
          </div>
          <div className="set-row"><span className="lab">内核路径</span>
            <input
              placeholder="留空使用内置 Win32 内核"
              value={scriptDraft}
              style={{ width: 300 }}
              onChange={(e) => setScriptDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
              onBlur={() => {
                if (scriptDraft.trim() !== (cfg.energy?.scriptPath ?? '')) {
                  void api.setGeneral({ energy: { scriptPath: scriptDraft.trim() } }).then(() => refresh())
                }
              }}
            />
            <span className="hint">无需另开轻能管家。仅兼容旧版时才需指定 core.py 和含 psutil 的 Python。</span>
          </div>
          <div className="set-row"><span className="lab">功率口径</span>
            <span className="hint">
              优先测量电池放电功率。缺少整机读数时，按 CPU 封装读数加固定开销估算，或根据 CPU 负载粗估。
            </span>
          </div>
        </div>

        {/* 聊天导出 */}
        <div className="glass hud set-card">
          <h3>聊天记录适配器（仅解析你显式提供的导出文件）</h3>
          <div className="set-row">
            <button className="primary" onClick={() => void pickChat()}>选择导出文件并解析</button>
            {cfg.chatExportPath && <span className="hint">上次：{cfg.chatExportPath}</span>}
          </div>
          {chatResult && (
            <div className="wiz-grid" style={{ marginTop: 8 }}>
              <div className="wiz-cell"><div className="k">解析结果</div><div className="v">{chatResult.total} 条消息 · 活跃 {chatResult.activeDays} 天</div></div>
              <div className="wiz-cell"><div className="k">高峰时段</div><div className="v">{chatResult.peakHour}:00 前后</div></div>
              <div className="wiz-cell"><div className="k">高频词</div><div className="v">{chatResult.topWords.join('、') || '—'}</div></div>
              <div className="wiz-cell"><div className="k">活跃日 Top</div><div className="v">{chatResult.byDayTop.map((d) => `${d.date}(${d.count})`).join('、') || '—'}</div></div>
            </div>
          )}
          {cleanupInfo.startsWith('解析失败') && <div className="wiz-risk">{cleanupInfo}</div>}
        </div>

        {/* 数据管理 */}
        <div className="glass hud set-card">
          <h3>数据管理</h3>
          <div className="set-row">
            <button onClick={() => void runConfirmed('cleanup', async () => {
              const r = await api.runCleanup()
              setCleanupInfo(`清理完成：删除原始 ${r.rawDeleted} 条、过期摘要 ${r.summaryDeleted} 条`)
              void loadAudit()
            })}>立即执行每日清理</button>
            <button className="danger" onClick={() => void runConfirmed('del-today', () => api.deleteToday(), '今日数据已删除')}>删除今日数据</button>
            <button onClick={() => void runConfirmed('reset-profile', () => api.resetProfile(), '画像已重置')}>重置画像</button>
            <button className="danger" onClick={() => void runConfirmed('clear-all', () => api.clearSummaries(), '全部摘要已清空')}>清空全部摘要</button>
          </div>
          {confirmAction && (
            <div className="confirm-box">
              ⚠️ 该操作不可撤销，确认执行？
              <button className="danger" onClick={() => setConfirmAction('')}>取消</button>
            </div>
          )}
          {cleanupInfo && !confirmAction && <div className="set-row"><span className="hint">{cleanupInfo}</span></div>}
          <div className="set-row"><span className="lab">清理策略</span>
            <span className="hint">原始日志保留当天，摘要保留 30 天，日报/画像/热点长期保留（均加密存储）</span>
          </div>
          <div className="set-row"><span className="lab">日报导出目录</span>
            <span className="hint" style={{ wordBreak: 'break-all' }}>{cfg.exportDir || '（默认 数据目录\\exports）'}</span>
            <button onClick={async () => {
              const d = await api.chooseDir()
              if (d) void api.setGeneral({ exportDir: d }).then(() => refresh())
            }}>更改…</button>
            {cfg.exportDir && <button onClick={() => void api.setGeneral({ exportDir: '' }).then(() => refresh())}>恢复默认</button>}
          </div>
          <div className="set-row"><span className="lab">数据目录</span>
            <span className="hint" style={{ wordBreak: 'break-all' }}>{snap.dataDir}</span>
            <button onClick={async () => {
              const d = await api.chooseDir()
              if (!d) return
              const r = await api.dataMigrate(d)
              if (r?.ok) setCleanupInfo('数据已迁移，应用即将重启')
            }}>迁移到其它盘…</button>
          </div>
          <div className="set-row"><span className="lab">迁移说明</span>
            <span className="hint">复制数据库/配置/审计/密钥到目标目录并写指针文件，重启后所有数据从新位置读写（如 E:\今日镜\data）</span>
          </div>
        </div>

        {/* 审计 */}
        <div className="glass hud set-card">
          <h3>本机审计日志（最近 150 条 · 开关变更/日报/清理/抓取全记录）</h3>
          <button onClick={() => void loadAudit()} style={{ marginBottom: 8 }}>刷新</button>
          {auditLog.length === 0 && <div className="empty-hint">暂无审计记录。</div>}
          <div style={{ maxHeight: 220, overflowY: 'auto' }}>
            {auditLog.map((a, i) => (
              <div className="audit-line" key={i}>
                [{new Date(a.ts).toLocaleString('zh-CN')}] <span className="a">{a.action}</span> {JSON.stringify(a.detail).slice(0, 120)}
              </div>
            ))}
          </div>
        </div>

        {/* 隐私说明 */}
        <div className="glass hud set-card">
          <h3>关于今日镜 · 贡献者</h3>
          <dl className="contributors">
            <dt>space-based-railgun</dt>
            <dd>提出日常使用中的需求，试用新功能并反馈体验。</dd>
            <dt>OpenAI Codex</dt>
            <dd>作为 AI 编程助手，协助编写代码、排查问题和测试功能。</dd>
          </dl>
          <h3>隐私承诺</h3>
          <div className="sec-text" style={{ lineHeight: 1.9 }}>
            · 今日镜是只读监控助手：不修改任何被监控数据源，不注入应用，不写入聊天记录。<br />
            · 全部采集、处理、存储均在本机完成，默认没有任何云端上传。<br />
            · 数据库敏感列采用 AES-256-GCM 加密，密钥由 Windows DPAPI 保护（原型未做整库加密与 Hello 解锁）。<br />
            · 敏感模式（密码/令牌/身份证/银行卡/手机号）自动脱敏；敏感窗口与站点可通过排除名单屏蔽。<br />
            · 外部热点仅请求公开热榜/RSS 接口，仅保存标题、链接、概述、来源与抓取时间，失败自动降级。<br />
            · 原始日志每日清理；支持删除今日数据、重置画像、清空全部摘要。<br />
            · 当前版本 v{snap.version}。检查更新只请求 GitHub 公开版本信息。
          </div>
        </div>
      </div>
    </div>
  )
}
