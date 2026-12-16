// 「組合式函式」（composable）：把多個畫面都會用到的狀態與邏輯抽出來共用。
// 管理畫面的每個操作都要呼叫 API，這裡統一處理「執行中」與「錯誤訊息」。
import { ref } from 'vue'

export function useBusy() {
  const busy = ref(false)
  const error = ref('')

  /** 執行一個非同步動作；執行期間 busy 為 true，失敗時把訊息放進 error。成功回傳 true。 */
  async function run(action: () => Promise<unknown>): Promise<boolean> {
    if (busy.value) return false
    busy.value = true
    error.value = ''
    try {
      await action()
      return true
    } catch (e) {
      error.value = e instanceof Error ? e.message : String(e)
      return false
    } finally {
      busy.value = false
    }
  }

  return { busy, error, run }
}
