import { config } from './config'

interface ApiResponse<T> {
  ok: boolean
  data?: T
  error?: string
  serverTime?: string
}

/**
 * 呼叫 Apps Script。
 * Content-Type 用 text/plain 是刻意的：這樣瀏覽器不會先送 CORS 預檢請求（Apps Script 不支援）。
 * 密鑰放在內容裡，不放在網址。
 */
export async function call<T>(
  action: string,
  params: Record<string, unknown> = {},
  override?: { apiUrl: string; token: string },
): Promise<T> {
  const apiUrl = override?.apiUrl ?? config.apiUrl
  const token = override?.token ?? config.token
  if (!apiUrl || !token) throw new Error('尚未設定 API 網址與密鑰')

  let response: Response
  try {
    response = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ token, action, ...params }),
      redirect: 'follow',
    })
  } catch {
    throw new Error('連不上伺服器，請檢查網路或 API 網址')
  }
  if (!response.ok) throw new Error(`伺服器回應 ${response.status}`)

  let body: ApiResponse<T>
  try {
    body = (await response.json()) as ApiResponse<T>
  } catch {
    throw new Error('伺服器回應的格式不對，請確認 API 網址是 Web App 的網址（結尾是 /exec）')
  }
  if (!body.ok) throw new Error(body.error ?? '未知的錯誤')
  return body.data as T
}
