// 首次启动逐项授权向导：默认全关，逐页询问，高危类二次确认
import { useState } from 'react'
import { CATEGORY_META, CATEGORY_ORDER, type CategoryKey } from '../../../../shared/types'
import { api } from '../api'

export function Wizard({ onDone }: { onDone: () => void }) {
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
    await api.setGeneral({ wizardDone: true })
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
          <span style={{ marginLeft: 8, fontFamily: 'var(--mono)', fontSize: 10, color: 'var(--faint)' }}>
            {step + 1} / {totalSteps}
          </span>
        </div>

        {step === 0 && (
          <>
            <h1>欢迎来到 <span className="accent">今日镜</span></h1>
            <div className="wiz-sub">一台只观察、不干预的本地 AI 助手。开始前，先给你四个承诺：</div>
            <div className="pledge">
              <div className="p"><span className="ic">①</span><span>全部在本机处理与存储，<b>不上传云端</b></span></div>
              <div className="p"><span className="ic">②</span><span>原始日志<b>每日自动清理</b>，仅保留脱敏摘要</span></div>
              <div className="p"><span className="ic">③</span><span>屏幕截图<b>原图不落盘</b>，OCR 后立即丢弃</span></div>
              <div className="p"><span className="ic">④</span><span>所有采集<b>默认关闭</b>，逐项授权后才会运行，可随时一键关闭</span></div>
            </div>
            <div className="wiz-actions">
              <span className="spacer" />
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
