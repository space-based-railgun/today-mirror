// 隐私指示灯：绿=正常 黄=暂停 红=总关闭
import type { PrivacyState } from '../../../../shared/types'

export function PrivacyLight({ state, big }: { state: PrivacyState; big?: boolean }) {
  return <span className={`privacy-light ${state}${big ? ' big' : ''}`} title={state === 'on' ? '采集运行中' : state === 'paused' ? '已暂停' : '已总关闭'} />
}
