// 首次启动逐项授权向导：默认全关，逐页询问，高危类二次确认
import { useState } from 'react'
import { CATEGORY_META, CATEGORY_ORDER, type CategoryKey } from '../../../../shared/types'
import { dateKey } from '../../../../shared/usage'
import { api } from '../api'

export function Wizard({ canSkip, onDone }: { canSkip: boolean; onDone: () => void }) {
  const [step, setStep] = useState(0) // 0=欢迎 1..7=分类 8=完成
  const [riskAck, setRiskAck] = useState<Record<string, boolean>>({})
  const [chosen, setChosen] = useState<Record<string, 'today' | 'permanent' | 'skip'>>({})

  const totalSteps = CATEGORY_ORDER.length + 2
  const catKey: CategoryKey | null = step >= 1 && step <= CATEGORY_ORDER.length ? CATEGORY_ORDER[step - 1] : null
  const meta = catKey ? CATEGORY_META[catKey] : null
  const isRisk = meta?.risk ?? false

  const allow = async (auth: 'today' | 'permanent') => {
    if (!catKey) return
    if (isRisk && !riskAck[catKey]) return
    await api.setCategory(catKey, { enabled: true, auth })
    setChosen((c) => ({ ...c, [catKey]: auth }))
    setStep((s) => s + 1)
  }

  const skip = async () => {
    if (!catKey) return
    await api.setCategory(catKey, { enabled: false, auth: 'none' })
    setChosen((c) => ({ ...c, [catKey]: 'skip' }))
    setStep((s) => s + 1)
  }

  const finish = async (enableMaster: boolean) => {
    await api.setGeneral({ wizardDone: true, lastBriefDay: dateKey(new Date()) })
    if (enableMaster) await api.setMaster(true)
    onDone()
  }

  return (
    <div className="wizard-wrap">
      <div className="glass hud wizard">
        <div className="step-dots">
          {Array.from({ length: totalSteps }).map((_, i) => (
            <span key={i} className={i === step ? 'cur' : i < step ? 'done' : ''} />
          ))}
          <small style={{ marginLeft: 8, fontFamily: 'var(--mono)', fontSize: 12, color: 'var(--dim)' }}>
            {step + 1} / {totalSteps}
          </small>
        </div>

        {step === 0 && (
          <>
            <div className="intro-logo">
              <img src={new URL('../../../../build/mirror.svg',import.meta.url).href} width="68" height="68" alt=""/>
              <div><h1>欢迎来到 <span className="accent">今日镜</span></h1>
                <div className="wiz-sub">每天打开一次，回顾昨天，安排今天。</div></div>
            </div>
            <div className="intro-grid">
              <div><b>每日简报</b>看看昨天在哪些应用上花了时间，完成了几件事。</div>
              <div><b>私人助理</b>输入「明天下午三点开会」，确认时间后加入日程。</div>
              <div><b>备忘录</b>随手记下想法，选中一句话就能转成任务。</div>
            </div>
            <div className="intro-privacy"><b>由你决定记录什么</b>
              <div>采集默认关闭，接下来可以逐项授权或跳过，之后随时可改。</div>
              <div>活动记录保存在本机，原始日志每天清理，截图识别后不保存原图。</div>
            </div>
            <div className="wiz-actions">
              <small>进入后按 Ctrl + K 快速查找或安排任务</small><span className="spacer" />
              {canSkip&&<button onClick={() => void finish(false)}>暂不开启采集</button>}
              <button className="primary" onClick={() => setStep(1)}>开始逐项设置 →</button>
            </div>
          </>
        )}

        {catKey && meta && (
          <>
            <h1>{meta.icon} {meta.name}</h1>
            <div className="wiz-sub">第 {step} / 7 类数据源</div>
            <div className="wiz-grid">
              <div className="wiz-cell"><div className="k">读什么</div><div className="v">{meta.reads}</div></div>
              <div className="wiz-cell"><div className="k">为什么读</div><div className="v">{meta.why}</div></div>
              <div className="wiz-cell"><div className="k">存什么</div><div className="v">{meta.stores}</div></div>
              <div className="wiz-cell"><div className="k">多久删</div><div className="v">{meta.retention}</div></div>
            </div>
            <div className="set-row"><span className="chip">{meta.frequency}</span>{meta.risk && <span className="chip warn">高危类别</span>}</div>

            {isRisk && (
              <div className="wiz-risk">
                ⚠️ 这是高侵入性数据源：默认关闭、需二次确认。{catKey === 'chat' ? '聊天记录仅通过你显式提供的导出文件解析，不破解任何应用加密，不保留原文。' : '屏幕内容仅本地 OCR 保留脱敏短摘要，原图即时丢弃，敏感窗口自动跳过。'}
                <label className="wiz-check" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={!!riskAck[catKey]} onChange={(e) => setRiskAck((m) => ({ ...m, [catKey]: e.target.checked }))} />
                  我已了解以上隐私影响，自愿启用
                </label>
              </div>
            )}

            <div className="wiz-actions">
              <button onClick={() => setStep((s) => Math.max(0, s - 1))}>← 上一步</button>
              <button className="primary" disabled={isRisk && !riskAck[catKey]} onClick={() => void allow('today')}>允许（仅今天）</button>
              <button className="primary" disabled={isRisk && !riskAck[catKey]} onClick={() => void allow('permanent')}>长期允许</button>
              <button onClick={() => void skip()}>跳过</button>
              <span className="spacer" />
              <button onClick={() => setStep((s) => s + 1)}>稍后设置 →</button>
            </div>
          </>
        )}

        {step === totalSteps - 1 && (
          <>
            <h1>设置完成 <span className="accent">✦</span></h1>
            <div className="wiz-sub">你的选择：</div>
            <div className="wiz-grid">
              {CATEGORY_ORDER.map((k) => (
                <div className="wiz-cell" key={k}>
                  <div className="k">{CATEGORY_META[k].icon} {CATEGORY_META[k].name}</div>
                  <div className="v">
                    {chosen[k] === 'today' ? '✅ 已允许（仅今天）' : chosen[k] === 'permanent' ? '✅ 已允许（长期）' : '⏸️ 未启用'}
                  </div>
                </div>
              ))}
            </div>
            <div className="wiz-sub" style={{ fontSize: 12 }}>
              总开关当前处于关闭状态。开启后，已授权的分类才会真正开始采集；托盘指示灯随时显示状态。
            </div>
            <div className="wiz-actions">
              <button onClick={() => void finish(false)}>先不开启，进入今日概览</button>
              <span className="spacer" />
              <button className="primary" onClick={() => void finish(true)}>开启总开关，开始今日记录 →</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
