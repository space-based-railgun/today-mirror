// 开关卡片：完整版（设置页，含授权与详情）+ 迷你版（驾驶舱左栏）
import type { AppSnapshot, CategoryKey } from '../../../../shared/types'
import { CATEGORY_META } from '../../../../shared/types'
import { api } from '../api'

/** 聊天记录不是常驻传感器，状态语义与其它 6 类不同 */
function chatSub(cfg: AppSnapshot): string {
  if (!cfg.config.categories.chat.enabled) return '未启用'
  return cfg.config.chatExportPath ? '已导入导出文件·可解析' : '待导入导出文件'
}

function subText(snap: AppSnapshot, k: CategoryKey, running: boolean): string {
  const cat = snap.config.categories[k]
  if (k === 'chat') return chatSub(snap)
  return running ? '采集中' : cat.enabled ? '已授权 · 未运行' : '未启用'
}

function chipText(snap: AppSnapshot, k: CategoryKey, running: boolean): { text: string; ok: boolean } {
  const cat = snap.config.categories[k]
  if (k === 'chat') {
    if (!cat.enabled) return { text: '停止', ok: false }
    return snap.config.chatExportPath ? { text: '可解析', ok: true } : { text: '待导入', ok: false }
  }
  return { text: running ? '采集中' : '停止', ok: running }
}

export function MiniSwitchRow({ snap, k, onOpen }: { snap: AppSnapshot; k: CategoryKey; onOpen: () => void }) {
  const meta = CATEGORY_META[k]
  const cat = snap.config.categories[k]
  const running = snap.privacy.collectorStates[k] === 'on'
  return (
    <div className="switch-row" onClick={onOpen} style={{ cursor: 'pointer' }} title={meta.name}>
      <span>{meta.icon}</span>
      <div className="meta">
        <div className="name">{meta.name}</div>
        <div className="sub">{subText(snap, k, running)}</div>
      </div>
      <span className={`auth-badge ${cat.auth === 'permanent' ? 'permanent' : cat.auth === 'today' ? 'today' : ''}`}>
        {cat.auth === 'permanent' ? '长期' : cat.auth === 'today' ? '今天' : '未授权'}
      </span>
      <div className={`toggle ${cat.enabled && snap.config.master ? 'on' : ''}`} onClick={(e) => { e.stopPropagation(); void api.setCategory(k, { enabled: !cat.enabled, auth: cat.enabled ? 'none' : 'today' }) }} />
    </div>
  )
}

export function SwitchCard({ snap, k }: { snap: AppSnapshot; k: CategoryKey }) {
  const meta = CATEGORY_META[k]
  const cat = snap.config.categories[k]
  const running = snap.privacy.collectorStates[k] === 'on'
  const chip = chipText(snap, k, running)

  const pickChat = async () => {
    const p = await api.chooseFile()
    if (!p) return
    try {
      await api.parseChat(p)
    } catch { /* 结果展示在下方聊天适配器区 */ }
  }

  return (
    <div className="glass hud set-card" style={{ marginBottom: 12 }}>
      <div className="set-row" style={{ marginTop: 0 }}>
        <span style={{ fontSize: 18 }}>{meta.icon}</span>
        <strong style={{ fontSize: 14 }}>{meta.name}</strong>
        <span className={`chip ${chip.ok ? 'ok' : ''}`}>{chip.text}</span>
        <div className="spacer" style={{ flex: 1 }} />
        <div
          className={`toggle ${cat.enabled ? 'on' : ''}`}
          role="switch"
          aria-checked={cat.enabled}
          tabIndex={0}
          onClick={() => void api.setCategory(k, { enabled: !cat.enabled, auth: cat.enabled ? 'none' : cat.auth === 'none' ? 'today' : cat.auth })}
          onKeyDown={(e) => { if (e.key === 'Enter') void api.setCategory(k, { enabled: !cat.enabled }) }}
        />
      </div>

      <div className="wiz-grid" style={{ margin: '10px 0' }}>
        <div className="wiz-cell"><div className="k">读什么</div><div className="v">{meta.reads}</div></div>
        <div className="wiz-cell"><div className="k">为什么读</div><div className="v">{meta.why}</div></div>
        <div className="wiz-cell"><div className="k">存什么</div><div className="v">{meta.stores}</div></div>
        <div className="wiz-cell"><div className="k">多久删</div><div className="v">{meta.retention}</div></div>
      </div>

      <div className="set-row">
        <span className="lab">采集频率</span>
        <span className="chip">{meta.frequency}</span>
        {meta.risk && <span className="chip warn">高危类 · 已二次确认</span>}
      </div>

      <div className="set-row">
        <span className="lab">授权级别</span>
        <button className={cat.auth === 'today' ? 'primary' : ''} onClick={() => void api.setCategory(k, { enabled: true, auth: 'today' })}>仅今天</button>
        <button className={cat.auth === 'permanent' ? 'primary' : ''} onClick={() => void api.setCategory(k, { enabled: true, auth: 'permanent' })}>长期允许</button>
        <button onClick={() => void api.setCategory(k, { enabled: false, auth: 'none' })}>停用</button>
        <span className="hint">变更即时生效，并写入本机审计日志</span>
      </div>

      {k === 'chat' && cat.enabled && (
        <div className="set-row">
          <span className="lab">导出文件</span>
          <button className="primary" onClick={() => void pickChat()}>选择导出文件并解析</button>
          {snap.config.chatExportPath ? (
            <span className="hint" style={{ wordBreak: 'break-all' }}>当前：{snap.config.chatExportPath}</span>
          ) : (
            <span className="hint">先在微信/QQ 里导出聊天记录（txt/json/csv），再来这里解析</span>
          )}
        </div>
      )}
    </div>
  )
}
