// 型別對應 Google Sheet 的欄位（見 docs/SPEC.md）。鍵名與 Apps Script 的 SHEETS 定義一致。

export type TxType = '支出' | '收入' | '轉帳'

export interface Tx {
  ledger: string
  id: string
  date: string // YYYY-MM-DD
  type: TxType
  amount: number
  category: string
  subcategory: string
  account: string
  toAccount: string
  tags: string
  note: string
  recorder: string
  source: string
  updatedAt: string // 裝置儲存的時間（ISO），用來判斷新舊
  syncedAt?: string // 伺服器寫入的時間，由 Apps Script 填
  deleted: boolean
  // 跨帳本轉帳：這筆與另一個帳本的某一筆互相連動。沒有連動時三個都是空字串。
  linkLedger: string // 對方的帳本
  linkId: string // 對方那一筆的編號
  linkAccount: string // 對方的帳戶名稱（顯示用）
}

export interface Ledger {
  id: string
  name: string
  order: number | null
}

export interface Account {
  ledger: string
  id: string
  name: string
  kind: string
  openingBalance: number | null
  order: number | null
  archived: boolean
}

export interface Category {
  ledger: string
  id: string
  type: '支出' | '收入'
  category: string
  subcategory: string
  order: number | null
  archived: boolean
}

export interface Template {
  ledger: string
  id: string
  name: string
  type: '支出' | '收入'
  amount: number | null
  category: string
  subcategory: string
  account: string
  note: string
  order: number | null
}

export interface Recurring {
  ledger: string
  id: string
  name: string
  type: TxType
  amount: number | null
  category: string
  subcategory: string
  account: string
  toAccount: string
  cycle: '每週' | '每月' | '每年'
  day: number | null // 每月幾號；每週與每年依開始日，不使用這一欄
  startDate: string
  endDate: string
  lastRun: string // 由 Apps Script 填寫
  enabled: boolean
  toLedger: string // 跨帳本的固定轉帳：轉入的帳本；同帳本時是空字串
  toCategory: string // 轉入的帳本把這筆記成收入時用的分類
}

export interface Budget {
  ledger: string
  category: string
  monthlyBudget: number | null
}

export interface Setting {
  ledger: string
  key: string
  value: unknown
}

/** 可以整批儲存的清單名稱，對應 Apps Script 的 SAVABLE_LISTS。 */
export interface Lists {
  accounts: Account
  categories: Category
  templates: Template
  recurring: Recurring
  budgets: Budget
  settings: Setting
}

export type Role = 'edit' | 'read'

export interface Bootstrap {
  apiVersion?: number // 後端版本；舊版後端沒有這個欄位
  role: Role
  ledgers: Ledger[]
  accounts: Account[]
  categories: Category[]
  templates: Template[]
  recurring: Recurring[]
  budgets: Budget[]
  settings: Setting[]
}

/** 跨帳本轉帳表單送出的內容。 */
export interface LinkedTransferInput {
  date: string
  amount: number
  category: string // 轉出的帳本記成支出時用的分類
  subcategory: string
  account: string // 轉出帳戶
  toLedger: string
  toAccount: string
  toCategory: string // 轉入的帳本記成收入時用的分類
  tags: string
  note: string
}

/** 記帳表單送出的內容；其餘欄位（帳本、時間、記錄人）由 store 補上。 */
export type TxInput = Pick<
  Tx,
  'date' | 'type' | 'amount' | 'category' | 'subcategory' | 'account' | 'toAccount' | 'tags' | 'note'
>
