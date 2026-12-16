export function money(n: number): string {
  return Math.round(n).toLocaleString('zh-TW')
}

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** 今天的日期（裝置當地時間），格式 YYYY-MM-DD。 */
export function today(): string {
  const d = new Date()
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** YYYY-MM-DD → YYYY-MM */
export function monthOf(date: string): string {
  return date.slice(0, 7)
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + delta, 1)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

/** 2026-12-16 → 12/16（三） */
export function dayLabel(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const weekday = WEEKDAYS[new Date(y, m - 1, d).getDay()]
  return `${m}/${d}（${weekday}）`
}

export function monthLabel(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${y} 年 ${m} 月`
}

export function timeLabel(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 帶正負號的金額：+1,200、−300、0 */
export function signed(n: number): string {
  if (n > 0) return `+${money(n)}`
  if (n < 0) return `−${money(-n)}`
  return '0'
}

/** 負數用全形減號顯示：−1,200 */
export function moneySigned(n: number): string {
  return n < 0 ? `−${money(-n)}` : money(n)
}

/** 座標軸用的簡短寫法：一萬以上寫成「1.2萬」。 */
export function compact(n: number): string {
  if (Math.abs(n) >= 10000) return `${parseFloat((n / 10000).toFixed(1))}萬`
  return money(n)
}

/** 2026-12 → 12月 */
export function shortMonth(month: string): string {
  return `${Number(month.split('-')[1])}月`
}

/** 某個月的第一天與最後一天（YYYY-MM-DD）。 */
export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return { from: `${month}-01`, to: `${month}-${pad(last)}` }
}

/** 比例顯示成百分比：0.123 → 12% */
export function percent(ratio: number): string {
  return `${Math.round(ratio * 100)}%`
}
