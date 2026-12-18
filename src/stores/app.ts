// 全 App 共用的狀態與同步邏輯。
//
// 這是 Pinia 的「setup store」寫法：函式裡的 ref 是狀態、computed 是衍生值、
// 一般函式是動作，最後 return 出去的東西元件才拿得到。
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { call } from '../lib/api'
import { config } from '../lib/config'
import * as db from '../lib/db'
import type {
  Account, Bootstrap, Budget, Category, Ledger, LinkedTransferInput, Lists, Recurring, Role, Setting, Template, Tx, TxInput,
} from '../lib/types'

const BOOTSTRAP_KEY = 'bootstrap'
const cursorKey = (ledger: string) => `cursor:${ledger}`
const PUSH_BATCH = 200
// pull 時把游標往前推兩分鐘再查：重複拿到的列會被忽略，但可以避免漏掉剛好同時寫入的列。
const CURSOR_OVERLAP_MS = 2 * 60 * 1000

interface PushResult {
  id: string
  status: 'created' | 'updated' | 'stale' | 'forbidden' | 'duplicate' | 'invalid'
}

function byOrder<T extends { order: number | null }>(a: T, b: T): number {
  return (a.order ?? 0) - (b.order ?? 0)
}

/** Sheet 上手動輸入的列可能缺欄位，這裡補成完整的 Tx。 */
function normalize(row: Tx): Tx {
  return {
    ledger: row.ledger,
    id: row.id,
    date: row.date ?? '',
    type: row.type ?? '支出',
    amount: Number(row.amount) || 0,
    category: row.category ?? '',
    subcategory: row.subcategory ?? '',
    account: row.account ?? '',
    toAccount: row.toAccount ?? '',
    tags: row.tags ?? '',
    note: row.note ?? '',
    recorder: row.recorder ?? '',
    source: row.source ?? '',
    updatedAt: row.updatedAt ?? '',
    syncedAt: row.syncedAt ?? '',
    deleted: row.deleted === true,
    linkLedger: row.linkLedger ?? '',
    linkId: row.linkId ?? '',
    linkAccount: row.linkAccount ?? '',
  }
}

export const useAppStore = defineStore('app', () => {
  // ---- 狀態 ----
  const ready = ref(false)
  const role = ref<Role>('edit')
  const apiVersion = ref(1)
  const ledgers = ref<Ledger[]>([])
  const allAccounts = ref<Account[]>([])
  const allCategories = ref<Category[]>([])
  const allTemplates = ref<Template[]>([])
  const allRecurring = ref<Recurring[]>([])
  const allBudgets = ref<Budget[]>([])
  const allSettings = ref<Setting[]>([])
  let bootstrapCache: Bootstrap | null = null // 最近一次的 bootstrap，儲存清單後要更新它的快取
  const allTxs = ref<Tx[]>([]) // 目前帳本的全部交易（含已刪除）
  const pendingCount = ref(0)
  const syncing = ref(false)
  const syncError = ref('')
  const lastSyncAt = ref('')
  let syncRequestedAgain = false // 同步進行中又有人要求同步：結束後再跑一輪

  // ---- 衍生值 ----
  const connected = computed(() => Boolean(config.apiUrl && config.token))
  const readOnly = computed(() => role.value === 'read')
  const ledgerId = computed(() => config.ledger)
  const currentLedger = computed(() => ledgers.value.find((l) => l.id === config.ledger))

  /** 這個帳本的全部帳戶（含停用的），管理畫面用。 */
  const accountsAll = computed(() => allAccounts.value.filter((a) => a.ledger === config.ledger).sort(byOrder))
  const accounts = computed(() => accountsAll.value.filter((a) => !a.archived))
  const categories = computed(() =>
    allCategories.value.filter((c) => c.ledger === config.ledger && !c.archived).sort(byOrder),
  )
  const templates = computed(() =>
    allTemplates.value.filter((t) => t.ledger === config.ledger).sort(byOrder),
  )
  /** 可以當作跨帳本轉帳對象的其他帳本。需要讀寫權限、不只一個帳本，而且後端是新版。 */
  const crossLedgers = computed(() =>
    readOnly.value || apiVersion.value < 2 ? [] : ledgers.value.filter((l) => l.id !== config.ledger),
  )
  function canAccess(ledger: string): boolean {
    return ledgers.value.some((l) => l.id === ledger)
  }
  function ledgerName(ledger: string): string {
    // 這把密鑰進不了的帳本拿不到名稱，統一顯示成「其他帳本」。
    return ledgers.value.find((l) => l.id === ledger)?.name ?? '其他帳本'
  }
  /** 指定帳本的帳戶（未停用）。 */
  function accountsOf(ledger: string): Account[] {
    return allAccounts.value.filter((a) => a.ledger === ledger && !a.archived).sort(byOrder)
  }
  /** 指定帳本某個類型的分類名稱（不重複）。 */
  function categoryNamesOf(ledger: string, type: '支出' | '收入'): string[] {
    const rows = allCategories.value.filter((c) => c.ledger === ledger && c.type === type && !c.archived).sort(byOrder)
    return [...new Set(rows.map((c) => c.category))]
  }

  const recurring = computed(() => allRecurring.value.filter((r) => r.ledger === config.ledger))
  /** 各分類的每月預算，鍵是分類名稱。 */
  const budgets = computed(
    () =>
      new Map(
        allBudgets.value
          .filter((b) => b.ledger === config.ledger && b.monthlyBudget)
          .map((b) => [b.category, b.monthlyBudget as number]),
      ),
  )
  const ledgerSettings = computed(() => allSettings.value.filter((s) => s.ledger === config.ledger))
  /** 每月總預算；沒設定時是 0。 */
  const monthlyBudget = computed(
    () => Number(ledgerSettings.value.find((s) => s.key === 'monthlyBudget')?.value) || 0,
  )
  /** 未刪除的交易，新的在前。 */
  const txs = computed(() =>
    allTxs.value
      .filter((t) => !t.deleted)
      .sort((a, b) => b.date.localeCompare(a.date) || b.updatedAt.localeCompare(a.updatedAt)),
  )

  // ---- 內部工具 ----
  function applyBootstrap(data: Bootstrap) {
    bootstrapCache = data
    role.value = data.role
    apiVersion.value = data.apiVersion ?? 1
    ledgers.value = data.ledgers
    allAccounts.value = data.accounts
    allCategories.value = data.categories
    allTemplates.value = data.templates
    allRecurring.value = data.recurring ?? []
    allBudgets.value = data.budgets ?? []
    allSettings.value = data.settings ?? []
    if (!data.ledgers.some((l) => l.id === config.ledger)) {
      config.ledger = data.ledgers[0]?.id ?? ''
    }
  }

  async function loadLocalTxs() {
    allTxs.value = config.ledger ? await db.getTxs(config.ledger) : []
    pendingCount.value = await db.countOutbox()
  }

  async function fetchBootstrap() {
    const data = await call<Bootstrap>('bootstrap')
    await db.kvSet(BOOTSTRAP_KEY, data)
    applyBootstrap(data)
  }

  /** 把待同步佇列送到 Sheet。 */
  async function pushOutbox() {
    const items = await db.getOutbox()
    const ledgerIds = [...new Set(items.map((i) => i.ledger))]
    for (const ledger of ledgerIds) {
      const ids = items.filter((i) => i.ledger === ledger).map((i) => i.id)
      for (let start = 0; start < ids.length; start += PUSH_BATCH) {
        const sent: Tx[] = []
        for (const id of ids.slice(start, start + PUSH_BATCH)) {
          const record = await db.getTx(ledger, id)
          if (record) sent.push(record)
          else await db.removeOutbox(ledger, id)
        }
        if (!sent.length) continue
        const { results } = await call<{ results: PushResult[] }>('push', { ledger, changes: sent })
        for (const result of results) {
          if (result.status === 'stale' || result.status === 'forbidden') {
            // Sheet 上的版本比較新（或不屬於這個帳本）：放棄本機的修改，下次 pull 重抓整個帳本。
            await db.removeOutbox(ledger, result.id)
            await db.kvSet(cursorKey(ledger), '')
            continue
          }
          // 送出期間如果又被改過（updatedAt 不同），就留在佇列裡等下一輪。
          const before = sent.find((t) => t.id === result.id)
          const now = await db.getTx(ledger, result.id)
          if (before && now && before.updatedAt === now.updatedAt) {
            await db.removeOutbox(ledger, result.id)
          }
        }
      }
    }
  }

  /** 從 Sheet 拉回有變動的交易，合併進本機。 */
  async function pullLedger(ledger: string) {
    const cursor = (await db.kvGet<string>(cursorKey(ledger))) ?? ''
    const since = cursor ? new Date(Date.parse(cursor) - CURSOR_OVERLAP_MS).toISOString() : ''
    const data = await call<{ rows: Tx[]; cursor: string }>('pull', { ledger, since })

    const pending = new Set((await db.getOutbox()).filter((i) => i.ledger === ledger).map((i) => i.id))
    for (const raw of data.rows) {
      if (!raw.id) continue
      const incoming = normalize(raw)
      const local = await db.getTx(ledger, incoming.id)
      if (pending.has(incoming.id)) {
        // 本機有還沒送出的修改：只有 Sheet 的版本更新時才讓它蓋過去。
        if (local && incoming.updatedAt > local.updatedAt) {
          await db.putTx(incoming, false)
          await db.removeOutbox(ledger, incoming.id)
        }
        continue
      }
      if (!local || incoming.updatedAt >= local.updatedAt) await db.putTx(incoming, false)
    }
    await db.kvSet(cursorKey(ledger), data.cursor)
  }

  // ---- 動作 ----

  /** App 啟動時呼叫一次：先顯示本機資料，再於背景同步。 */
  async function init() {
    const cached = await db.kvGet<Bootstrap>(BOOTSTRAP_KEY)
    if (cached) applyBootstrap(cached)
    await loadLocalTxs()
    ready.value = true
    if (connected.value) void sync({ full: true })
  }

  /**
   * 同步：送出佇列 → 拉回變動。full 為 true 時也重新抓帳戶、分類等清單。
   * 同步失敗不會丟資料：待同步的紀錄留在佇列裡，下次再送。
   */
  async function sync(options: { full?: boolean } = {}) {
    if (!connected.value) return
    if (syncing.value) {
      syncRequestedAgain = true
      return
    }
    syncing.value = true
    syncError.value = ''
    try {
      if (options.full || !ledgers.value.length) await fetchBootstrap()
      if (!readOnly.value) await pushOutbox()
      if (config.ledger) await pullLedger(config.ledger)
      lastSyncAt.value = new Date().toISOString()
    } catch (error) {
      syncError.value = error instanceof Error ? error.message : String(error)
    } finally {
      await loadLocalTxs()
      syncing.value = false
      if (syncRequestedAgain) {
        syncRequestedAgain = false
        if (!syncError.value) void sync()
      }
    }
  }

  /** 第一次連線或更換密鑰：驗證成功後才清掉本機資料並寫入設定。 */
  async function connect(apiUrl: string, token: string) {
    const data = await call<Bootstrap>('bootstrap', {}, { apiUrl, token })
    await db.clearAll()
    config.apiUrl = apiUrl
    config.token = token
    await db.kvSet(BOOTSTRAP_KEY, data)
    applyBootstrap(data)
    await loadLocalTxs()
    await sync()
  }

  /** 清掉本機快取，從 Sheet 重抓全部資料。 */
  async function reloadAll() {
    await db.clearAll()
    allTxs.value = []
    pendingCount.value = 0
    await sync({ full: true })
  }

  async function switchLedger(id: string) {
    if (id === config.ledger) return
    config.ledger = id
    await loadLocalTxs()
    void sync()
  }

  async function writeTx(record: Tx) {
    await db.putTx(record, true)
    await loadLocalTxs()
    void sync()
  }

  /** 這筆紀錄與另一個帳本連動，但目前的密鑰進不了那個帳本：不能修改，否則兩邊會對不上。 */
  function lockedByLink(tx: Tx): boolean {
    return Boolean(tx.linkId) && !canAccess(tx.linkLedger)
  }

  /**
   * 把修改或刪除同步到連動的另一筆（跨帳本轉帳的另一邊）。
   * 會同步的只有日期、金額、備註、標籤、是否刪除，以及「對方帳戶」的顯示名稱。
   */
  async function propagateLink(record: Tx) {
    if (!record.linkId || !canAccess(record.linkLedger)) return
    let other = await db.getTx(record.linkLedger, record.linkId)
    if (!other) {
      // 另一個帳本的資料還沒下載到這台裝置（例如從沒切過去）：拉一次再找。離線時只能略過。
      try {
        await pullLedger(record.linkLedger)
      } catch {
        /* 離線 */
      }
      other = await db.getTx(record.linkLedger, record.linkId)
    }
    // 兩筆必須互相指向對方才算連動，避免被一筆偽造連動資訊的紀錄牽著改到不相干的資料。
    if (!other || other.linkId !== record.id || other.linkLedger !== record.ledger) return
    await db.putTx(
      {
        ...other,
        date: record.date,
        amount: record.amount,
        note: record.note,
        tags: record.tags,
        linkAccount: record.account,
        deleted: record.deleted,
        updatedAt: record.updatedAt,
      },
      true,
    )
  }

  /** 新增（不給 id）或修改（給 id）一筆交易。 */
  async function saveTx(input: TxInput, id?: string): Promise<Tx> {
    if (readOnly.value) throw new Error('這把密鑰是唯讀的，不能記帳')
    if (!config.ledger) throw new Error('尚未選擇帳本')
    const existing = id ? await db.getTx(config.ledger, id) : undefined
    if (existing && lockedByLink(existing)) throw new Error('這筆是跨帳本的連動紀錄，只能由建立的人修改')
    const record: Tx = {
      ...input,
      // 連動紀錄的類型不能改（一邊是支出、另一邊是收入）。
      type: existing?.linkId ? existing.type : input.type,
      ledger: config.ledger,
      id: existing?.id ?? crypto.randomUUID(),
      recorder: existing?.recorder || config.recorder,
      source: existing?.source || '手動',
      updatedAt: new Date().toISOString(),
      deleted: false,
      linkLedger: existing?.linkLedger ?? '',
      linkId: existing?.linkId ?? '',
      linkAccount: existing?.linkAccount ?? '',
    }
    await propagateLink(record)
    await writeTx(record)
    return record
  }

  /**
   * 跨帳本轉帳：在目前的帳本記一筆支出，在另一個帳本記一筆收入，兩筆互相連動。
   * 兩筆都先寫進本機並排入待同步佇列，所以離線也能記。
   */
  async function saveLinkedTransfer(input: LinkedTransferInput): Promise<void> {
    requireEditable()
    if (!crossLedgers.value.some((l) => l.id === input.toLedger)) throw new Error('不能轉到這個帳本')
    const now = new Date().toISOString()
    const outId = crypto.randomUUID()
    const inId = crypto.randomUUID()
    const shared = {
      date: input.date,
      amount: input.amount,
      toAccount: '',
      tags: input.tags,
      note: input.note,
      recorder: config.recorder,
      source: '手動',
      updatedAt: now,
      deleted: false,
    }
    const incoming: Tx = {
      ...shared,
      ledger: input.toLedger,
      id: inId,
      type: '收入',
      category: input.toCategory,
      subcategory: '',
      account: input.toAccount,
      linkLedger: config.ledger,
      linkId: outId,
      linkAccount: input.account,
    }
    const outgoing: Tx = {
      ...shared,
      ledger: config.ledger,
      id: outId,
      type: '支出',
      category: input.category,
      subcategory: input.subcategory,
      account: input.account,
      linkLedger: input.toLedger,
      linkId: inId,
      linkAccount: input.toAccount,
    }
    await db.putTx(incoming, true)
    await writeTx(outgoing)
  }

  /** 刪除是把「已刪除」打勾再同步，其他裝置才收得到這次刪除。連動的另一筆會一起刪除。 */
  async function removeTx(id: string) {
    if (readOnly.value) throw new Error('這把密鑰是唯讀的，不能刪除')
    const existing = await db.getTx(config.ledger, id)
    if (!existing) return
    if (lockedByLink(existing)) throw new Error('這筆是跨帳本的連動紀錄，只能由建立的人刪除')
    const record = { ...existing, deleted: true, updatedAt: new Date().toISOString() }
    await propagateLink(record)
    await writeTx(record)
  }

  // ---- 清單管理（帳戶、分類、快速輸入、固定收支、預算、設定）----
  // 這些操作直接呼叫 API，需要網路；不像記帳可以離線。清單很少改，這樣做邏輯最單純。

  function requireEditable() {
    if (readOnly.value) throw new Error('這把密鑰是唯讀的，不能修改')
    if (!config.ledger) throw new Error('尚未選擇帳本')
  }

  /** 等目前的同步跑完。 */
  async function waitIdle() {
    while (syncing.value) await new Promise((resolve) => setTimeout(resolve, 100))
  }

  /** 用 rows 取代目前帳本在某張清單的全部內容。 */
  async function saveList<K extends keyof Lists>(list: K, rows: Omit<Lists[K], 'ledger'>[]): Promise<void> {
    requireEditable()
    const ledger = config.ledger
    const data = await call<{ rows: Lists[K][] }>('saveList', { ledger, list, rows })
    if (!bootstrapCache) return
    // 其他帳本的列保留，目前帳本的列換成伺服器回傳的結果。
    const others = (bootstrapCache[list] as Lists[K][]).filter((row) => row.ledger !== ledger)
    const next = { ...bootstrapCache, [list]: [...others, ...data.rows] } as Bootstrap
    await db.kvSet(BOOTSTRAP_KEY, next)
    applyBootstrap(next)
  }

  interface RenameParams {
    kind: 'account' | 'category' | 'subcategory'
    from: string
    to: string
    type?: '支出' | '收入'
    category?: string
  }

  /**
   * 把改名套用到一列資料上（交易、固定收支、快速輸入、預算、帳戶、分類都用這個）。
   * 規則和 Apps Script 的 rename_ 一樣。有改到回傳新物件，沒改到回傳 null。
   */
  function renamed<T extends object>(row: T, p: RenameParams, options: { hasType: boolean; isAccount?: boolean }): T | null {
    const r = { ...row } as Record<string, unknown>
    let changed = false
    const swap = (key: string) => {
      if (r[key] === p.from) {
        r[key] = p.to
        changed = true
      }
    }
    if (p.kind === 'account') {
      swap('account')
      swap('toAccount')
      if (options.isAccount) swap('name')
    } else {
      if (options.hasType && r.type !== p.type) return null
      if (p.kind === 'category') swap('category')
      else if (r.category === p.category) swap('subcategory')
    }
    return changed ? (r as T) : null
  }

  /** 改名成功後，先在這台裝置上直接套用，畫面不用等下一次同步。 */
  async function applyRenameLocally(p: RenameParams) {
    const ledger = config.ledger
    const mine = <T extends { ledger: string }>(rows: T[], options: { hasType: boolean; isAccount?: boolean }) =>
      rows.map((row) => (row.ledger === ledger ? (renamed(row, p, options) ?? row) : row))

    if (bootstrapCache) {
      const next: Bootstrap = {
        ...bootstrapCache,
        accounts: mine(bootstrapCache.accounts, { hasType: false, isAccount: true }),
        categories: p.kind === 'account' ? bootstrapCache.categories : mine(bootstrapCache.categories, { hasType: true }),
        templates: mine(bootstrapCache.templates, { hasType: true }),
        recurring: mine(bootstrapCache.recurring, { hasType: true }),
        budgets:
          p.kind === 'category' && p.type === '支出' ? mine(bootstrapCache.budgets, { hasType: false }) : bootstrapCache.budgets,
      }
      await db.kvSet(BOOTSTRAP_KEY, next)
      applyBootstrap(next)
    }
    const now = new Date().toISOString()
    for (const tx of await db.getTxs(ledger)) {
      const next = renamed(tx, p, { hasType: true })
      if (next) await db.putTx({ ...next, updatedAt: now }, false)
    }
    await loadLocalTxs()
  }

  /** 帳戶、分類或子分類改名，並連動更新所有用到舊名稱的紀錄。 */
  async function rename(params: RenameParams): Promise<void> {
    requireEditable()
    // 有還沒送出的紀錄時先同步完：不然它們帶著舊名稱晚一步送到，舊名稱又會跑回來。
    await waitIdle()
    if (pendingCount.value > 0) {
      await sync()
      await waitIdle()
      if (pendingCount.value > 0) throw new Error('還有紀錄沒同步到 Sheet，請連上網路同步後再改名')
    }
    await call('rename', { ledger: config.ledger, ...params })
    // Sheet 已經改好了。這台裝置直接套用同樣的修改，再讓背景同步去核對，不用等它。
    // （背景只拉交易，不重抓清單：呼叫端可能緊接著要存清單，重抓會跟它搶先後。）
    await applyRenameLocally(params)
    void sync()
  }

  /** 立刻產生已到期的固定收支（平常由 Apps Script 每天凌晨自動執行）。回傳新增的筆數。 */
  async function runRecurringNow(): Promise<number> {
    requireEditable()
    const data = await call<{ created: number }>('runRecurring', { ledger: config.ledger })
    await waitIdle()
    await sync({ full: true })
    await waitIdle()
    return data.created
  }

  function findTx(id: string): Tx | undefined {
    return allTxs.value.find((t) => t.id === id && !t.deleted)
  }

  return {
    ready, role, ledgers, pendingCount, syncing, syncError, lastSyncAt,
    connected, readOnly, ledgerId, currentLedger, accounts, accountsAll, categories, templates, txs,
    recurring, budgets, monthlyBudget, ledgerSettings,
    crossLedgers, canAccess, ledgerName, accountsOf, categoryNamesOf, lockedByLink,
    init, sync, connect, reloadAll, switchLedger, saveTx, saveLinkedTransfer, removeTx, findTx,
    saveList, rename, runRecurringNow,
  }
})
