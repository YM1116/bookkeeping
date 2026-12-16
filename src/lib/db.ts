// 本機資料庫（IndexedDB）。畫面一律讀寫這裡，再由 store 在背景跟 Google Sheet 同步。
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Tx } from './types'

interface Schema extends DBSchema {
  /** 所有交易，鍵是 [帳本, 編號] */
  tx: { key: [string, string]; value: Tx; indexes: { ledger: string } }
  /** 待同步佇列：只記「哪一筆還沒送出」，內容在 tx 裡 */
  outbox: { key: [string, string]; value: { ledger: string; id: string } }
  /** 其他零散資料：bootstrap 快取、各帳本的同步游標 */
  kv: { key: string; value: unknown }
}

let dbPromise: Promise<IDBPDatabase<Schema>> | null = null

function db() {
  dbPromise ??= openDB<Schema>('bookkeeping', 1, {
    upgrade(database) {
      const tx = database.createObjectStore('tx', { keyPath: ['ledger', 'id'] })
      tx.createIndex('ledger', 'ledger')
      database.createObjectStore('outbox', { keyPath: ['ledger', 'id'] })
      database.createObjectStore('kv')
    },
  })
  return dbPromise
}

export async function getTxs(ledger: string): Promise<Tx[]> {
  return (await db()).getAllFromIndex('tx', 'ledger', ledger)
}

export async function getTx(ledger: string, id: string): Promise<Tx | undefined> {
  return (await db()).get('tx', [ledger, id])
}

/** 儲存一筆交易；pending 為 true 時同時加入待同步佇列（同一個交易裡完成，不會只寫一半）。 */
export async function putTx(record: Tx, pending: boolean): Promise<void> {
  const t = (await db()).transaction(['tx', 'outbox'], 'readwrite')
  await t.objectStore('tx').put(record)
  if (pending) await t.objectStore('outbox').put({ ledger: record.ledger, id: record.id })
  await t.done
}

export async function getOutbox(): Promise<{ ledger: string; id: string }[]> {
  return (await db()).getAll('outbox')
}

export async function removeOutbox(ledger: string, id: string): Promise<void> {
  await (await db()).delete('outbox', [ledger, id])
}

export async function countOutbox(): Promise<number> {
  return (await db()).count('outbox')
}

export async function kvGet<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('kv', key)) as T | undefined
}

export async function kvSet(key: string, value: unknown): Promise<void> {
  await (await db()).put('kv', value, key)
}

/** 清掉本機所有資料（重新連線或重新載入時用）。 */
export async function clearAll(): Promise<void> {
  const t = (await db()).transaction(['tx', 'outbox', 'kv'], 'readwrite')
  await Promise.all([
    t.objectStore('tx').clear(),
    t.objectStore('outbox').clear(),
    t.objectStore('kv').clear(),
  ])
  await t.done
}
