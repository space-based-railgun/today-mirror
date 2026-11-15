import type { TodayApi } from '../../preload/index'

declare global {
  interface Window {
    today: TodayApi
  }
}

export {}
