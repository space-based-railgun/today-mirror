import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { AppSnapshot, ReminderItem } from '../../../shared/types'
import { api } from './api'

interface AppCtxValue {
  snap: AppSnapshot | null
  reminders: ReminderItem[]
  refresh: () => Promise<void>
  refreshReminders: () => Promise<void>
  dismissReminder: (id: string) => void
}

const AppCtx = createContext<AppCtxValue>({
  snap: null,
  reminders: [],
  refresh: async () => { /* noop */ },
  refreshReminders: async () => { /* noop */ },
  dismissReminder: () => { /* noop */ }
})

export function AppProvider({ children }: { children: ReactNode }): ReactNode {
  const [snap, setSnap] = useState<AppSnapshot | null>(null)
  const [reminderList, setReminderList] = useState<ReminderItem[]>([])

  const refresh = useCallback(async () => {
    setSnap(await api.getState())
  }, [])

  const refreshReminders = useCallback(async () => {
    setReminderList(await api.getReminders())
  }, [])

  useEffect(() => {
    void refresh()
    void refreshReminders()
    const offState = api.onState((s) => setSnap(s))
    const offRem = api.onReminders(() => {
      void refreshReminders()
    })
    const resume=()=>{
      if(document.hidden)return
      void refresh()
      void refreshReminders()
    }
    document.addEventListener('visibilitychange',resume)
    const t = setInterval(() => {if(!document.hidden)void refreshReminders()}, 15000)
    return () => {
      offState()
      offRem()
      document.removeEventListener('visibilitychange',resume)
      clearInterval(t)
    }
  }, [refresh, refreshReminders])

  const dismissReminder = useCallback((id: string) => {
    void api.dismissReminder(id)
    setReminderList((list) => list.filter((r) => r.id !== id))
  }, [])

  return (
    <AppCtx.Provider value={{ snap, reminders: reminderList, refresh, refreshReminders, dismissReminder }}>
      {children}
    </AppCtx.Provider>
  )
}

export function useApp(): AppCtxValue {
  return useContext(AppCtx)
}
