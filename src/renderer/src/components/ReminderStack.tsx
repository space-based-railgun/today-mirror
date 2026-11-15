// 提醒卡片堆栈（应用内侧边卡片）：附解决办法 + 一键动作
import type { ReminderItem } from '../../../../shared/types'
import { api } from '../api'
import { useApp } from '../state'

const KIND_ICON: Record<ReminderItem['kind'], string> = {
  rest: '☕',
  focus: '🎯',
  error: '🛠️',
  privacy: '🔒',
  status: '📡',
  digest: '🔥',
  task: '📌',
  backup: '💾'
}

const ACTION_LABEL: Record<string, string> = {
  'clear-clipboard': '🧹 清空剪贴板',
  'pause-15': '⏸ 暂停采集 15′'
}

export function ReminderStack({ items, onDismiss }: { items: ReminderItem[]; onDismiss: (id: string) => void }) {
  const { refresh } = useApp()

  const runAction = async (action: string, id: string) => {
    await api.reminderAction(action)
    await refresh()
    if (action === 'clear-clipboard') onDismiss(id)
  }

  if (items.length === 0) {
    return <div className="empty-hint">暂无提醒。关键事件（久坐、切换过频、系统错误、敏感剪贴板）会带着解决办法出现在这里。</div>
  }
  return (
    <div>
      {items.slice(0, 6).map((r) => (
        <div className={`reminder ${r.kind}`} key={r.id}>
          <span className="icon">{KIND_ICON[r.kind]}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="rt">{r.title}</div>
            <div className="rb">{r.body}</div>
            {r.solutions && r.solutions.length > 0 && (
              <div className="r-solutions">
                {r.solutions.map((s, i) => (
                  <div className="r-sol" key={i}>{s}</div>
                ))}
              </div>
            )}
            {r.actions && r.actions.length > 0 && (
              <div className="r-actions">
                {r.actions.map((a) => (
                  <button key={a} onClick={() => void runAction(a, r.id)}>{ACTION_LABEL[a] ?? a}</button>
                ))}
              </div>
            )}
          </div>
          <button className="x" title="知道了" onClick={() => onDismiss(r.id)}>×</button>
        </div>
      ))}
    </div>
  )
}
