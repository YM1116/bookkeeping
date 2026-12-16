// 「安裝到主畫面」相關的狀態。
// Android 的 Chrome 會在適當時機發出 beforeinstallprompt 事件，把它存起來，之後才能由按鈕觸發安裝。
// 這個事件可能在畫面還沒載入前就發生，所以要在 main.ts 一開始就引入這個檔案來監聽。
import { reactive } from 'vue'

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

function isStandalone(): boolean {
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches
}

function isIos(): boolean {
  // iPadOS 會把自己報成 Mac，所以多用「有觸控的 Mac」判斷。
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export const install = reactive({
  /** 已經是從主畫面開啟（安裝好了） */
  standalone: isStandalone(),
  ios: isIos(),
  /** Android 可以直接跳出安裝視窗時為 true */
  canPrompt: false,
})

let promptEvent: InstallPromptEvent | null = null

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault() // 不讓瀏覽器自己跳提示，改由設定畫面的按鈕觸發
  promptEvent = event as InstallPromptEvent
  install.canPrompt = true
})

window.addEventListener('appinstalled', () => {
  promptEvent = null
  install.canPrompt = false
  install.standalone = true
})

export async function promptInstall(): Promise<void> {
  if (!promptEvent) return
  await promptEvent.prompt()
  await promptEvent.userChoice
  promptEvent = null
  install.canPrompt = false
}
