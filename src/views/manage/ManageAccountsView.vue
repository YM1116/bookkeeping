<script setup lang="ts">
// 帳戶管理：同一種類型可以有多個帳戶（例如銀行底下有好幾家）。
import { computed, reactive, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useBusy } from '../../composables/useBusy'
import { moneySigned } from '../../lib/format'
import type { Account } from '../../lib/types'
import { useAppStore } from '../../stores/app'

const store = useAppStore()
const { busy, error, run } = useBusy()

const KINDS = ['現金', '銀行', '信用卡', '電子支付']
const blank = () => ({ name: '', kind: '銀行', openingBalance: 0 })
const adding = reactive(blank())
const editingId = ref('')
const editing = reactive(blank())

// 依類型分組顯示；類型的順序照 KINDS，Sheet 上自訂的其他類型排在後面。
const groups = computed(() => {
  const kinds = [...new Set([...KINDS, ...store.accountsAll.map((a) => a.kind)])]
  return kinds
    .map((kind) => ({ kind, accounts: store.accountsAll.filter((a) => a.kind === kind) }))
    .filter((g) => g.accounts.length)
})
const ordered = computed(() => groups.value.flatMap((g) => g.accounts))

/** 儲存整份帳戶清單，並依畫面上的順序重新編排序號。 */
function save(list: Account[]) {
  return store.saveList('accounts', list.map((a, index) => ({ ...a, order: index + 1 })))
}

function add() {
  const name = adding.name.trim()
  if (!name) return
  void run(async () => {
    if (store.accountsAll.some((a) => a.name === name)) throw new Error(`已經有名稱是「${name}」的帳戶`)
    const account: Account = {
      ledger: store.ledgerId,
      id: crypto.randomUUID(),
      name,
      kind: adding.kind,
      openingBalance: Number(adding.openingBalance) || 0,
      order: null,
      archived: false,
    }
    // 插在同類型的最後一個後面，這樣新帳戶會出現在它那一組的最下面。
    const list = [...ordered.value]
    const lastSameKind = list.map((a) => a.kind).lastIndexOf(account.kind)
    list.splice(lastSameKind < 0 ? list.length : lastSameKind + 1, 0, account)
    await save(list)
    Object.assign(adding, blank(), { kind: account.kind })
  })
}

function startEdit(account: Account) {
  editingId.value = account.id
  Object.assign(editing, { name: account.name, kind: account.kind, openingBalance: account.openingBalance ?? 0 })
}

function saveEdit(account: Account) {
  const name = editing.name.trim()
  if (!name) return
  void run(async () => {
    // 改名要先做：它會連動更新所有用到舊名稱的紀錄。
    if (name !== account.name) await store.rename({ kind: 'account', from: account.name, to: name })
    const list = store.accountsAll.map((a) =>
      a.id === account.id ? { ...a, name, kind: editing.kind, openingBalance: Number(editing.openingBalance) || 0 } : a,
    )
    // 類型可能變了，依新的類型重新分組後再存。
    const kinds = [...new Set([...KINDS, ...list.map((a) => a.kind)])]
    await save(kinds.flatMap((kind) => list.filter((a) => a.kind === kind)))
    editingId.value = ''
  })
}

function move(account: Account, delta: number) {
  const group = groups.value.find((g) => g.kind === account.kind)!.accounts
  const index = group.indexOf(account)
  const target = group[index + delta]
  if (!target) return
  const list = [...ordered.value]
  const a = list.indexOf(account)
  const b = list.indexOf(target)
  ;[list[a], list[b]] = [list[b], list[a]]
  void run(() => save(list))
}

function toggleArchived(account: Account) {
  void run(() => save(ordered.value.map((a) => (a.id === account.id ? { ...a, archived: !a.archived } : a))))
}

function remove(account: Account) {
  if (store.txs.some((tx) => tx.account === account.name || tx.toAccount === account.name)) {
    error.value = `「${account.name}」已經有紀錄，不能刪除。不再使用的話請按「停用」。`
    return
  }
  if (!window.confirm(`確定刪除帳戶「${account.name}」？`)) return
  void run(() => save(ordered.value.filter((a) => a.id !== account.id)))
}
</script>

<template>
  <div class="page">
    <RouterLink class="back-link" :to="{ name: 'settings' }">‹ 設定</RouterLink>
    <h1 class="page-title">帳戶管理</h1>

    <p v-if="error" class="error-text" role="alert">{{ error }}</p>

    <section v-for="group in groups" :key="group.kind" class="card">
      <h2 class="section-title">{{ group.kind }}</h2>
      <ul class="rows">
        <li v-for="(account, index) in group.accounts" :key="account.id">
          <template v-if="editingId !== account.id">
            <div class="row-main">
              <span class="label">
                <strong :class="{ off: account.archived }">{{ account.name }}</strong>
                <span class="small muted">初始餘額 {{ moneySigned(account.openingBalance ?? 0) }}{{ account.archived ? '　已停用' : '' }}</span>
              </span>
            </div>
            <div class="mini-actions">
              <button class="mini" :disabled="busy" @click="startEdit(account)">編輯</button>
              <button class="mini" :disabled="busy || index === 0" aria-label="上移" @click="move(account, -1)">↑</button>
              <button class="mini" :disabled="busy || index === group.accounts.length - 1" aria-label="下移" @click="move(account, 1)">↓</button>
              <button class="mini" :disabled="busy" @click="toggleArchived(account)">{{ account.archived ? '啟用' : '停用' }}</button>
              <button class="mini danger" :disabled="busy" @click="remove(account)">刪除</button>
            </div>
          </template>
          <form v-else @submit.prevent="saveEdit(account)">
            <div class="form-grid">
              <label class="field wide"><span>名稱</span><input v-model="editing.name" class="input" required /></label>
              <label class="field">
                <span>類型</span>
                <select v-model="editing.kind" class="input"><option v-for="k in KINDS" :key="k">{{ k }}</option></select>
              </label>
              <label class="field"><span>初始餘額</span><input v-model.number="editing.openingBalance" class="input" type="number" inputmode="numeric" /></label>
            </div>
            <p v-if="editing.name.trim() !== account.name" class="small muted busy-note">改名會一併更新所有用到「{{ account.name }}」的紀錄。</p>
            <div class="form-actions">
              <button type="button" class="btn" :disabled="busy" @click="editingId = ''">取消</button>
              <button class="btn primary" :disabled="busy">{{ busy ? '儲存中…' : '儲存' }}</button>
            </div>
          </form>
        </li>
      </ul>
    </section>

    <form class="card" @submit.prevent="add">
      <h2 class="section-title">新增帳戶</h2>
      <div class="form-grid">
        <label class="field wide"><span>名稱</span><input v-model="adding.name" class="input" placeholder="例如：玉山銀、郵局" required /></label>
        <label class="field">
          <span>類型</span>
          <select v-model="adding.kind" class="input"><option v-for="k in KINDS" :key="k">{{ k }}</option></select>
        </label>
        <label class="field"><span>初始餘額</span><input v-model.number="adding.openingBalance" class="input" type="number" inputmode="numeric" /></label>
      </div>
      <p class="small muted busy-note">初始餘額是開始記帳當下的金額。信用卡有未繳款項時填負數。</p>
      <div class="form-actions"><button class="btn primary" :disabled="busy">{{ busy ? '處理中…' : '新增' }}</button></div>
    </form>
  </div>
</template>
