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
  role: Role
  ledgers: Ledger[]
  accounts: Account[]
  categories: Category[]
  templates: Template[]
  recurring: Recurring[]
  budgets: Budget[]
  settings: Setting[]
}

/** 記帳表單送出的內容；其餘欄位（帳本、時間、記錄人）由 store 補上。 */
export type TxInput = Pick<
  Tx,
  'date' | 'type' | 'amount' | 'category' | 'subcategory' | 'account' | 'toAccount' | 'tags' | 'note'
>
