// 帳戶類型對應的顏色代號。CSS 依 data-kind 屬性上色（見 styles.css 的 --kind-* 變數）。
// 只有三種類型有專屬顏色：這三色的組合通過色盲安全檢查，再加第四種顏色就會有兩色難以分辨，
// 所以電子支付與其他自訂類型一律用中性灰，並靠分組與文字標籤區分。
const KIND_KEYS: Record<string, string> = { 現金: 'cash', 銀行: 'bank', 信用卡: 'card' }

export function kindKey(kind: string): string {
  return KIND_KEYS[kind] ?? 'other'
}
