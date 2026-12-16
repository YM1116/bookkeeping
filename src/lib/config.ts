// 連線設定只存在這台裝置的 localStorage，不會進程式碼，也不會同步到別處。
import { reactive, watch } from 'vue'

export type Theme = 'system' | 'light' | 'dark'

interface Config {
  apiUrl: string
  token: string
  ledger: string
  recorder: string
  theme: Theme
  /** 各帳本上次記帳用的帳戶，下次記帳時預選 */
  lastAccount: Record<string, string>
}

const KEY = 'bookkeeping.config'

function load(): Config {
  const defaults: Config = { apiUrl: '', token: '', ledger: '', recorder: '', theme: 'system', lastAccount: {} }
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }
  } catch {
    return defaults
  }
}

export const config = reactive<Config>(load())

watch(config, (value) => localStorage.setItem(KEY, JSON.stringify(value)), { deep: true })

export function applyTheme(theme: Theme) {
  const root = document.documentElement
  if (theme === 'system') root.removeAttribute('data-theme')
  else root.setAttribute('data-theme', theme)
}
