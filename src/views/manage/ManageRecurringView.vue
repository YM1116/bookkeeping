<script setup lang="ts">
// 固定收支管理：設定後由 Apps Script 每天凌晨自動把到期的項目記進「交易」，不需要開著 App。
import { computed, reactive, ref, toRef } from 'vue'
import { RouterLink } from 'vue-router'
import { useBusy } from '../../composables/useBusy'
import { useCategoryOptions } from '../../composables/useCategoryOptions'
import { money, today } from '../../lib/format'
import type { Recurring } from '../../lib/types'
import { useAppStore } from '../../stores/app'

const store = useAppStore()
const { busy, error, run } = useBusy()
const message = ref('')

type Form = Omit<Recurring, 'ledger' | 'id' | 'lastRun'>
const blank = (): Form => ({
  name: '', type: '支出', amount: null, category: '', subcategory: '', account: store.accounts[0]?.name ?? '',
  toAccount: '', cycle: '每月', day: Number(today().slice(8)), startDate: today(), endDate: '', enabled: true,
  toLedger: '', toCategory: '',
})

const form = reactive<Form>(blank())
const editingId = ref('')
// 跨帳本的固定轉帳在這個帳本算支出，所以分類選項要用「支出」的。
const cross = computed(() => form.type === '轉帳' && Boolean(form.toLedger))
const categoryType = computed(() => (cross.value ? '支出' : form.type))
const { mainCategories, subcategories } = useCategoryOptions(categoryType, toRef(form, 'category'))
const DEFAULT_TO_CATEGORY = '成員存入'
/** 轉入帳戶的選項：同帳本用自己的帳戶，跨帳本用對方帳本的帳戶。 */
const toAccounts = computed(() => (form.toLedger ? store.accountsOf(form.toLedger) : store.accounts))
const toCategories = computed(() => {
  const names = store.categoryNamesOf(form.toLedger, '收入')
  return names.includes(DEFAULT_TO_CATEGORY) ? names : [DEFAULT_TO_CATEGORY, ...names]
})

function open(item?: Recurring) {
  Object.assign(form, blank(), item ?? {})
  editingId.value = item?.id ?? 'new'
  error.value = ''
  message.value = ''
}

function submit() {
  const name = form.name.trim()
  void run(async () => {
    if (!name) throw new Error('請輸入名稱')
    if (!form.amount || form.amount <= 0) throw new Error('請輸入大於 0 的金額')
    if (!form.account) throw new Error('請選擇帳戶')
    if (!form.startDate) throw new Error('請選擇開始日')
    if (form.endDate && form.endDate < form.startDate) throw new Error('結束日不能早於開始日')
    const isTransfer = form.type === '轉帳'
    if (isTransfer && !form.toAccount) throw new Error('請選擇轉入帳戶')
    if (isTransfer && !cross.value && form.toAccount === form.account) throw new Error('請選擇不同的轉入帳戶')
    if ((!isTransfer || cross.value) && !form.category) throw new Error('請選擇分類')
    if (form.cycle === '每月' && !(Number(form.day) >= 1 && Number(form.day) <= 31)) throw new Error('「每月幾號」請填 1 到 31')

    const previous = store.recurring.find((r) => r.id === editingId.value)
    const record: Recurring = {
      ...form,
      ledger: store.ledgerId,
      id: previous?.id ?? crypto.randomUUID(),
      name,
      category: isTransfer && !cross.value ? '' : form.category,
      subcategory: isTransfer && !cross.value ? '' : form.subcategory,
      toAccount: isTransfer ? form.toAccount : '',
      toLedger: cross.value ? form.toLedger : '',
      toCategory: cross.value ? form.toCategory || DEFAULT_TO_CATEGORY : '',
      day: form.cycle === '每月' ? Number(form.day) : null,
      lastRun: previous?.lastRun ?? '',
    }
    await store.saveList('recurring', previous ? store.recurring.map((r) => (r.id === record.id ? record : r)) : [...store.recurring, record])
    editingId.value = ''
  })
}

function toggle(item: Recurring) {
  message.value = ''
  void run(() => store.saveList('recurring', store.recurring.map((r) => (r.id === item.id ? { ...r, enabled: !r.enabled } : r))))
}

function remove(item: Recurring) {
  if (!window.confirm(`確定刪除固定收支「${item.name}」？已經產生的紀錄不會被刪除。`)) return
  message.value = ''
  void run(() => store.saveList('recurring', store.recurring.filter((r) => r.id !== item.id)))
}

async function runNow() {
  message.value = ''
  let created = 0
  const ok = await run(async () => {
    created = await store.runRecurringNow()
  })
  if (ok) message.value = created ? `已新增 ${created} 筆到期的紀錄` : '目前沒有到期而尚未產生的項目'
}

function schedule(r: Recurring): string {
  if (r.cycle === '每月') return `每月 ${r.day} 號`
  if (r.cycle === '每週') return `每週（從 ${r.startDate} 起每 7 天）`
  return `每年 ${Number(r.startDate.slice(5, 7))}/${Number(r.startDate.slice(8))}`
}

/** 項目說明（金額另外顯示在右邊，所以這裡不含金額）。 */
function describe(r: Recurring): string {
  if (r.type === '轉帳' && r.toLedger) {
    return `跨帳本　${r.account} → ${store.ledgerName(r.toLedger)}・${r.toAccount}（本帳本記為支出：${r.category}）`
  }
  if (r.type === '轉帳') return `轉帳　${r.account} → ${r.toAccount}`
  return `${r.type}　${r.subcategory ? `${r.category}・${r.subcategory}` : r.category}　${r.account}`
}

/** 這個項目在本帳本算哪一種：跨帳本轉帳在這邊是支出，同帳本轉帳不影響收支。 */
function effect(r: Recurring): '支出' | '收入' | '轉帳' {
  if (r.type === '轉帳') return r.toLedger ? '支出' : '轉帳'
  return r.type
}

function amountClass(r: Recurring): string {
  const kind = effect(r)
  return kind === '支出' ? 'amount-expense' : kind === '收入' ? 'amount-income' : 'amount-transfer'
}

function sign(r: Recurring): string {
  const kind = effect(r)
  return kind === '支出' ? '−' : kind === '收入' ? '＋' : ''
}

// 標題旁的總計：依週期分開加總（每月、每週、每年各一列），只算啟用中的項目。
// 不把週換算成月：換算要假設一個月幾週，數字反而不準。同帳本的轉帳不算收入也不算支出。
const totals = computed(() =>
  (['每月', '每週', '每年'] as const)
    .map((cycle) => {
      const items = store.recurring.filter((r) => r.enabled && r.cycle === cycle)
      const sum = (kind: '支出' | '收入') =>
        items.filter((r) => effect(r) === kind).reduce((total, r) => total + (r.amount ?? 0), 0)
      return { cycle, expense: sum('支出'), income: sum('收入') }
    })
    .filter((t) => t.expense || t.income),
)
</script>

<template>
  <div class="page">
    <RouterLink class="back-link" :to="{ name: 'settings' }">‹ 設定</RouterLink>
    <div class="title-row">
      <h1 class="page-title">固定收支</h1>
      <dl v-if="totals.length && !editingId" class="totals num" aria-label="固定收支總計">
        <div v-for="t in totals" :key="t.cycle">
          <dt>{{ t.cycle }}</dt>
          <dd>
            <span v-if="t.expense" class="amount-expense">支出 {{ money(t.expense) }}</span>
            <span v-if="t.income" class="amount-income">收入 {{ money(t.income) }}</span>
          </dd>
        </div>
      </dl>
    </div>

    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <p v-else-if="message" class="ok" role="status">{{ message }}</p>

    <section v-if="store.recurring.length" class="card">
      <ul class="rows">
        <li v-for="item in store.recurring" :key="item.id">
          <div class="row-main">
            <span class="label">
              <strong :class="{ off: !item.enabled }">{{ item.name }}</strong>
              <span class="small muted">{{ describe(item) }}</span>
              <span class="small muted">
                {{ schedule(item) }}{{ item.endDate ? `，到 ${item.endDate}` : '' }}{{ item.lastRun ? `　上次產生：${item.lastRun}` : '' }}{{ item.enabled ? '' : '　已停用' }}
              </span>
            </span>
            <strong class="amount num" :class="[amountClass(item), { off: !item.enabled }]">{{ sign(item) }}{{ money(item.amount ?? 0) }}</strong>
          </div>
          <div class="mini-actions">
            <button class="mini" :disabled="busy" @click="open(item)">編輯</button>
            <button class="mini" :disabled="busy" @click="toggle(item)">{{ item.enabled ? '停用' : '啟用' }}</button>
            <button class="mini danger" :disabled="busy" @click="remove(item)">刪除</button>
          </div>
        </li>
      </ul>
    </section>
    <p v-else-if="!editingId" class="empty">還沒有固定收支。房租、訂閱、薪水這類每期固定的項目可以設在這裡。</p>

    <template v-if="!editingId">
      <button class="btn primary block add" @click="open()">新增固定收支</button>
      <button v-if="store.recurring.length" class="btn block add" :disabled="busy" @click="runNow">
        {{ busy ? '處理中…' : '立即產生到期的紀錄' }}
      </button>
      <p class="small muted busy-note">系統每天凌晨會自動產生到期的紀錄；開始日在過去的話，會把之前該記的一次補齊。</p>
    </template>

    <form v-else class="card" @submit.prevent="submit">
      <h2 class="section-title">{{ editingId === 'new' ? '新增固定收支' : '編輯固定收支' }}</h2>
      <div class="form-grid">
        <label class="field wide"><span>名稱（會成為紀錄的備註）</span><input v-model="form.name" class="input" placeholder="例如：房租" /></label>
        <label class="field">
          <span>類型</span>
          <select v-model="form.type" class="input" @change="((form.category = ''), (form.subcategory = ''), (form.toLedger = ''), (form.toAccount = ''))">
            <option>支出</option>
            <option>收入</option>
            <option>轉帳</option>
          </select>
        </label>
        <label class="field"><span>金額</span><input v-model.number="form.amount" class="input" type="number" inputmode="numeric" min="1" /></label>
        <label v-if="form.type === '轉帳' && store.crossLedgers.length" class="field wide">
          <span>轉到哪個帳本</span>
          <select v-model="form.toLedger" class="input" @change="((form.toAccount = ''), (form.category = ''), (form.subcategory = ''))">
            <option value="">同一個帳本（{{ store.currentLedger?.name }}）</option>
            <option v-for="ledger in store.crossLedgers" :key="ledger.id" :value="ledger.id">{{ ledger.name }}（兩個帳本各記一筆）</option>
          </select>
        </label>
        <template v-if="form.type !== '轉帳' || cross">
          <label class="field">
            <span>{{ cross ? '本帳本的支出分類' : '分類' }}</span>
            <select v-model="form.category" class="input" @change="form.subcategory = ''">
              <option value="">請選擇</option>
              <option v-for="name in mainCategories" :key="name">{{ name }}</option>
            </select>
          </label>
          <label class="field">
            <span>子分類</span>
            <select v-model="form.subcategory" class="input" :disabled="!subcategories.length">
              <option value="">無</option>
              <option v-for="name in subcategories" :key="name">{{ name }}</option>
            </select>
          </label>
        </template>
        <label class="field">
          <span>{{ form.type === '轉帳' ? '轉出帳戶' : '帳戶' }}</span>
          <select v-model="form.account" class="input">
            <option v-for="a in store.accounts" :key="a.id">{{ a.name }}</option>
          </select>
        </label>
        <label v-if="form.type === '轉帳'" class="field">
          <span>轉入帳戶</span>
          <select v-model="form.toAccount" class="input">
            <option value="">請選擇</option>
            <option v-for="a in toAccounts" :key="a.id" :disabled="!cross && a.name === form.account">{{ a.name }}</option>
          </select>
        </label>
        <label v-if="cross" class="field wide">
          <span>在「{{ store.ledgerName(form.toLedger) }}」算收入，分類</span>
          <select v-model="form.toCategory" class="input">
            <option v-for="name in toCategories" :key="name">{{ name }}</option>
          </select>
        </label>
        <label class="field">
          <span>週期</span>
          <select v-model="form.cycle" class="input">
            <option>每月</option>
            <option>每週</option>
            <option>每年</option>
          </select>
        </label>
        <label v-if="form.cycle === '每月'" class="field">
          <span>每月幾號</span>
          <input v-model.number="form.day" class="input" type="number" inputmode="numeric" min="1" max="31" />
        </label>
        <label class="field"><span>開始日</span><input v-model="form.startDate" class="input" type="date" /></label>
        <label class="field"><span>結束日（可留空）</span><input v-model="form.endDate" class="input" type="date" /></label>
      </div>
      <p class="small muted busy-note">
        <template v-if="form.cycle === '每月'">該月沒有這一天時（例如 31 號遇到二月）會記在月底。</template>
        <template v-else-if="form.cycle === '每週'">從開始日起每 7 天一次。</template>
        <template v-else>每年在開始日的同一天。</template>
      </p>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy" @click="editingId = ''">取消</button>
        <button class="btn primary" :disabled="busy">{{ busy ? '儲存中…' : '儲存' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.title-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.title-row .page-title {
  margin-bottom: 0;
}

.totals {
  margin: 0;
  font-size: 0.85rem;
  text-align: right;
}

.totals div {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.totals dt {
  color: var(--muted);
}

.totals dd {
  display: flex;
  gap: 8px;
  margin: 0;
  font-weight: 600;
}

/* 金額放在每一列的最右邊並放大，一眼就能看到。 */
.amount {
  flex: none;
  font-size: 1.3rem;
  line-height: 1.2;
}

.amount.off {
  opacity: 0.45;
}

.row-main {
  align-items: flex-start;
}

.add {
  margin-top: 12px;
}

.ok {
  color: var(--income);
}
</style>
