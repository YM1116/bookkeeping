// 統計用的純函式：輸入交易清單，輸出畫面要顯示的數字。
// 不碰畫面也不碰資料庫，所以容易理解、也容易單獨測試。
import { monthOf, shiftMonth } from './format'
import type { Account, Tx } from './types'

export interface Summary {
  income: number
  expense: number
  net: number
}

export interface CategoryTotal {
  category: string
  amount: number
  share: number // 佔該類型總額的比例，0～1
  subs: { name: string; amount: number }[]
}

export interface CompareRow {
  label: string
  current: number
  previous: number
  diff: number
}

/** 把一組交易加總成收入、支出、結餘。轉帳不算收入也不算支出。 */
export function summarize(txs: Tx[]): Summary {
  let income = 0
  let expense = 0
  for (const tx of txs) {
    if (tx.type === '收入') income += tx.amount
    else if (tx.type === '支出') expense += tx.amount
  }
  return { income, expense, net: income - expense }
}

/** 日期落在 [from, to]（含頭尾，YYYY-MM-DD）的交易。字串可以直接比大小。 */
export function inRange(txs: Tx[], from: string, to: string): Tx[] {
  return txs.filter((tx) => tx.date >= from && tx.date <= to)
}

export function inMonth(txs: Tx[], month: string): Tx[] {
  return txs.filter((tx) => monthOf(tx.date) === month)
}

/** 各分類的金額，大的在前；每個分類底下帶子分類的金額。 */
export function categoryTotals(txs: Tx[], type: '支出' | '收入'): CategoryTotal[] {
  const groups = new Map<string, Map<string, number>>()
  let total = 0
  for (const tx of txs) {
    if (tx.type !== type) continue
    const name = tx.category || '未分類'
    if (!groups.has(name)) groups.set(name, new Map())
    const subs = groups.get(name)!
    subs.set(tx.subcategory, (subs.get(tx.subcategory) ?? 0) + tx.amount)
    total += tx.amount
  }
  return [...groups.entries()]
    .map(([category, subs]) => {
      const amount = [...subs.values()].reduce((sum, value) => sum + value, 0)
      return {
        category,
        amount,
        share: total ? amount / total : 0,
        subs: [...subs.entries()]
          .filter(([name]) => name)
          .map(([name, value]) => ({ name, amount: value }))
          .sort((a, b) => b.amount - a.amount),
      }
    })
    .sort((a, b) => b.amount - a.amount)
}

/** 以 endMonth 為最後一個月，往前共 count 個月的收支。 */
export function monthlyTrend(txs: Tx[], endMonth: string, count: number): ({ month: string } & Summary)[] {
  const months: string[] = []
  for (let i = count - 1; i >= 0; i--) months.push(shiftMonth(endMonth, -i))
  const buckets = new Map(months.map((m) => [m, [] as Tx[]]))
  for (const tx of txs) buckets.get(monthOf(tx.date))?.push(tx)
  return months.map((month) => ({ month, ...summarize(buckets.get(month)!) }))
}

/** 每天的收入與支出，鍵是 YYYY-MM-DD。 */
export function dailyTotals(txs: Tx[]): Map<string, Summary> {
  const days = new Map<string, Tx[]>()
  for (const tx of txs) {
    if (!days.has(tx.date)) days.set(tx.date, [])
    days.get(tx.date)!.push(tx)
  }
  return new Map([...days.entries()].map(([date, list]) => [date, summarize(list)]))
}

/** 兩個期間的比較：收入、支出、結餘，以及各支出分類（差異大的在前）。 */
export function comparePeriods(current: Tx[], previous: Tx[]): { totals: CompareRow[]; categories: CompareRow[] } {
  const a = summarize(current)
  const b = summarize(previous)
  const row = (label: string, cur: number, prev: number): CompareRow => ({
    label,
    current: cur,
    previous: prev,
    diff: cur - prev,
  })
  const curCats = new Map(categoryTotals(current, '支出').map((c) => [c.category, c.amount]))
  const prevCats = new Map(categoryTotals(previous, '支出').map((c) => [c.category, c.amount]))
  const names = new Set([...curCats.keys(), ...prevCats.keys()])
  return {
    totals: [row('收入', a.income, b.income), row('支出', a.expense, b.expense), row('結餘', a.net, b.net)],
    categories: [...names]
      .map((name) => row(name, curCats.get(name) ?? 0, prevCats.get(name) ?? 0))
      .sort((x, y) => Math.abs(y.diff) - Math.abs(x.diff)),
  }
}

/** 各帳戶餘額 ＝ 初始餘額 ＋ 收入 − 支出 − 轉出 ＋ 轉入。鍵是帳戶名稱。 */
export function accountBalances(accounts: Account[], txs: Tx[]): Map<string, number> {
  const balances = new Map(accounts.map((a) => [a.name, a.openingBalance ?? 0]))
  const add = (name: string, delta: number) => {
    if (balances.has(name)) balances.set(name, balances.get(name)! + delta)
  }
  for (const tx of txs) {
    if (tx.type === '收入') add(tx.account, tx.amount)
    else if (tx.type === '支出') add(tx.account, -tx.amount)
    else {
      add(tx.account, -tx.amount)
      add(tx.toAccount, tx.amount)
    }
  }
  return balances
}

/** 圖表 Y 軸的上限：把最大值往上取到好讀的整數（1、2、2.5、5 乘以 10 的次方）。 */
export function niceMax(value: number): number {
  if (value <= 0) return 100
  const power = Math.pow(10, Math.floor(Math.log10(value)))
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (value <= step * power) return step * power
  }
  return 10 * power
}
