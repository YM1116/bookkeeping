<script setup lang="ts">
// 記帳畫面：新增、修改（/edit/:id）、複製（/?copy=id）共用這一個元件。
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import AccountPicker from '../components/AccountPicker.vue'
import { evaluate, isOperator } from '../lib/calc'
import { config } from '../lib/config'
import { money, today } from '../lib/format'
import type { Template, Tx, TxType } from '../lib/types'
import { useAppStore } from '../stores/app'

const props = defineProps<{ id?: string }>()
const route = useRoute()
const router = useRouter()
const store = useAppStore()

const TYPES: TxType[] = ['支出', '收入', '轉帳']
const KEYS = ['7', '8', '9', '÷', '4', '5', '6', '×', '1', '2', '3', '−', '0', '00', '⌫', '+']

// ---- 表單狀態 ----
const type = ref<TxType>('支出')
const expr = ref('') // 金額欄的算式，例如 120+85
const date = ref(today())
const category = ref('')
const subcategory = ref('')
const account = ref('')
const toAccount = ref('')
const toLedger = ref('') // 跨帳本轉帳時是轉入的帳本；空字串代表同一個帳本
const toCategory = ref('成員存入') // 跨帳本轉帳時，轉入的帳本把這筆記成收入用的分類
const tags = ref('')
const note = ref('')
const keypadOpen = ref(true)
const message = ref('')
const errorText = ref('')
const saving = ref(false)

const amount = computed(() => evaluate(expr.value))
const hasOperator = computed(() => [...expr.value].some(isOperator))
const editing = computed(() => Boolean(props.id))
const cross = computed(() => type.value === '轉帳' && Boolean(toLedger.value))
/** 正在修改的是一筆跨帳本的連動紀錄 */
const linkedTx = computed(() => {
  const tx = props.id ? store.findTx(props.id) : undefined
  return tx?.linkId ? tx : undefined
})
// 分類要用哪個類型：跨帳本轉帳在這個帳本算支出，所以用支出的分類。
const categoryType = computed(() => (type.value === '轉帳' ? '支出' : type.value))
const DEFAULT_TO_CATEGORY = '成員存入'
/** 轉入帳本可選的收入分類；預設的「成員存入」不在清單裡時補在最前面。 */
const toCategories = computed(() => {
  const names = store.categoryNamesOf(toLedger.value, '收入')
  return names.includes(DEFAULT_TO_CATEGORY) ? names : [DEFAULT_TO_CATEGORY, ...names]
})

// ---- 選項 ----
// 同一個分類在 Sheet 上每個子分類一列，這裡先取出不重複的分類名稱。
const mainCategories = computed(() => {
  const names = store.categories.filter((c) => c.type === categoryType.value).map((c) => c.category)
  return [...new Set(names)]
})
const subcategories = computed(() =>
  store.categories
    .filter((c) => c.type === categoryType.value && c.category === category.value && c.subcategory)
    .map((c) => c.subcategory),
)
const typeTemplates = computed(() => store.templates)

/** 預設帳戶：這個帳本上次記帳用的那個（還存在的話），否則用第一個。 */
function defaultAccount(): string {
  const last = config.lastAccount[store.ledgerId]
  return store.accounts.some((a) => a.name === last) ? last : (store.accounts[0]?.name ?? '')
}

// ---- 載入要修改或複製的紀錄 ----
function reset() {
  type.value = '支出'
  expr.value = ''
  date.value = today()
  category.value = ''
  subcategory.value = ''
  account.value = defaultAccount()
  toAccount.value = ''
  toLedger.value = ''
  toCategory.value = DEFAULT_TO_CATEGORY
  tags.value = ''
  note.value = ''
}

function fill(tx: Tx, keepDate: boolean) {
  type.value = tx.type
  expr.value = String(tx.amount)
  date.value = keepDate ? tx.date : today()
  category.value = tx.category
  subcategory.value = tx.subcategory
  account.value = tx.account
  toAccount.value = tx.toAccount
  toLedger.value = ''
  tags.value = tx.tags
  note.value = tx.note
}

watch(
  () => [props.id, route.query.copy, store.ledgerId] as const,
  ([id, copy]) => {
    message.value = ''
    errorText.value = ''
    if (id) {
      const tx = store.findTx(id)
      if (tx) fill(tx, true)
      else void router.replace({ name: 'records' })
    } else if (typeof copy === 'string' && store.findTx(copy)) {
      fill(store.findTx(copy)!, false)
    } else {
      reset()
      // 從帳戶畫面的「轉帳」按鈕過來時，網址會帶 ?type=轉帳。
      if (TYPES.includes(route.query.type as TxType)) type.value = route.query.type as TxType
    }
  },
  { immediate: true },
)

// 帳戶清單晚一點才載入時，補上預設帳戶。
watch(
  () => store.accounts,
  (list) => {
    if (!account.value && list.length) account.value = defaultAccount()
  },
)

function chooseType(next: TxType) {
  if (type.value === next) return
  type.value = next
  category.value = ''
  subcategory.value = ''
  toAccount.value = ''
  toLedger.value = ''
}

/** 選轉入帳戶。ledger 是空字串代表同帳本，否則是跨帳本轉帳。 */
function chooseToAccount(ledger: string, name: string) {
  if (toLedger.value !== ledger) {
    category.value = ''
    subcategory.value = ''
  }
  toLedger.value = ledger
  toAccount.value = name
}

function chooseCategory(name: string) {
  category.value = name
  subcategory.value = ''
}

function press(key: string) {
  message.value = ''
  if (key === '⌫') {
    expr.value = expr.value.slice(0, -1)
    return
  }
  if (isOperator(key)) {
    if (!expr.value) return
    // 連按兩個運算符號時，用新的取代舊的。
    if (isOperator(expr.value[expr.value.length - 1])) expr.value = expr.value.slice(0, -1)
    expr.value += key
    return
  }
  if (expr.value.length >= 18) return
  const lastNumber = expr.value.split(/[+−×÷]/).pop() ?? ''
  if ((lastNumber === '' || lastNumber === '0') && key === '00') return // 不讓數字以 00 開頭
  if (lastNumber === '0') expr.value = expr.value.slice(0, -1) // 0 後面接數字時，把前導的 0 去掉
  expr.value += key
}

function applyTemplate(template: Template) {
  type.value = template.type
  category.value = template.category
  subcategory.value = template.subcategory
  if (template.account) account.value = template.account
  if (template.amount) expr.value = String(template.amount)
  note.value = template.note
}

function validate(): string {
  if (!amount.value || amount.value <= 0) return '請輸入大於 0 的金額'
  if (!date.value) return '請選擇日期'
  if (!account.value) return type.value === '轉帳' ? '請選擇轉出帳戶' : '請選擇帳戶'
  if (type.value === '轉帳') {
    if (!toAccount.value) return '請選擇轉入帳戶'
    if (!cross.value && toAccount.value === account.value) return '轉出與轉入帳戶不能相同'
    if (cross.value && !category.value) return '請選擇這筆在本帳本的支出分類'
  } else if (!category.value) {
    return '請選擇分類'
  }
  return ''
}

async function save() {
  errorText.value = validate()
  if (errorText.value) return
  saving.value = true
  try {
    const isTransfer = type.value === '轉帳'
    if (cross.value) {
      await store.saveLinkedTransfer({
        date: date.value,
        amount: amount.value!,
        category: category.value,
        subcategory: subcategory.value,
        account: account.value,
        toLedger: toLedger.value,
        toAccount: toAccount.value,
        toCategory: toCategory.value || DEFAULT_TO_CATEGORY,
        tags: tags.value.trim(),
        note: note.value.trim(),
      })
    } else {
      await store.saveTx(
        {
          date: date.value,
          type: type.value,
          amount: amount.value!,
          category: isTransfer ? '' : category.value,
          subcategory: isTransfer ? '' : subcategory.value,
          account: account.value,
          toAccount: isTransfer ? toAccount.value : '',
          tags: tags.value.trim(),
          note: note.value.trim(),
        },
        props.id,
      )
    }
    if (!isTransfer) config.lastAccount[store.ledgerId] = account.value
    if (editing.value) {
      await router.push({ name: 'records' })
    } else {
      const done = cross.value
        ? `已記下 ${money(amount.value!)} 元，並在「${store.ledgerName(toLedger.value)}」記了一筆收入`
        : `已記下 ${type.value} ${money(amount.value!)} 元`
      expr.value = ''
      note.value = ''
      tags.value = ''
      if (route.query.copy) {
        // 把網址上的 ?copy= 拿掉。網址一變，上面的 watch 會重設表單並清掉訊息，
        // 所以等它跑完（nextTick）再顯示訊息。
        await router.replace({ name: 'add' })
        await nextTick()
      }
      message.value = done
    }
  } catch (error) {
    errorText.value = error instanceof Error ? error.message : String(error)
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="page">
    <p v-if="store.readOnly" class="card small muted">這把密鑰是唯讀的，只能查看紀錄，不能記帳。</p>

    <template v-else>
      <div v-if="!editing && typeTemplates.length" class="templates">
        <button v-for="template in typeTemplates" :key="template.id" class="chip" @click="applyTemplate(template)">
          {{ template.name }}
        </button>
      </div>

      <div class="segmented" role="tablist">
        <button
          v-for="t in TYPES"
          :key="t"
          role="tab"
          :aria-selected="type === t"
          :class="{ active: type === t }"
          :disabled="Boolean(linkedTx)"
          @click="chooseType(t)"
        >
          {{ t }}
        </button>
      </div>

      <p v-if="linkedTx" class="card small link-note">
        這筆與「{{ store.ledgerName(linkedTx.linkLedger) }}」帳本的 {{ linkedTx.linkAccount }} 連動。修改金額、日期、備註或刪除時，另一邊會一起更新。
      </p>

      <button class="amount" :data-type="type" @click="keypadOpen = !keypadOpen">
        <span class="expr num">{{ expr || '0' }}</span>
        <span v-if="hasOperator && amount !== null" class="result num">＝ {{ money(amount) }}</span>
      </button>

      <div v-if="keypadOpen" class="keypad">
        <button v-for="key in KEYS" :key="key" :class="{ op: isOperator(key) || key === '⌫' }" @click="press(key)">
          {{ key }}
        </button>
      </div>

      <div class="card form">
        <label class="field">
          <span>日期</span>
          <input v-model="date" class="input" type="date" />
        </label>

        <template v-if="type !== '轉帳'">
          <div class="field">
            <span>分類</span>
            <div class="chips">
              <button
                v-for="name in mainCategories"
                :key="name"
                class="chip"
                :class="{ active: category === name }"
                @click="chooseCategory(name)"
              >
                {{ name }}
              </button>
            </div>
            <p v-if="!mainCategories.length" class="small muted">還沒有分類，請先同步或到 Sheet 的「分類」工作表新增。</p>
          </div>

          <div v-if="subcategories.length" class="field">
            <span>子分類</span>
            <div class="chips">
              <button
                v-for="name in subcategories"
                :key="name"
                class="chip"
                :class="{ active: subcategory === name }"
                @click="subcategory = subcategory === name ? '' : name"
              >
                {{ name }}
              </button>
            </div>
          </div>
        </template>

        <div class="field">
          <span>{{ type === '轉帳' ? '轉出帳戶' : '帳戶' }}</span>
          <AccountPicker v-model="account" />
        </div>

        <template v-if="type === '轉帳'">
          <div class="field">
            <span>轉入帳戶</span>
            <AccountPicker
              :model-value="toLedger ? '' : toAccount"
              :disabled-name="account"
              @update:model-value="chooseToAccount('', $event)"
            />
          </div>

          <!-- 跨帳本：列出其他帳本的帳戶。選了之後，兩個帳本各記一筆。 -->
          <div v-for="ledger in store.crossLedgers" :key="ledger.id" class="field">
            <span>或轉到「{{ ledger.name }}」帳本</span>
            <AccountPicker
              :ledger="ledger.id"
              :model-value="toLedger === ledger.id ? toAccount : ''"
              @update:model-value="chooseToAccount(ledger.id, $event)"
            />
          </div>
        </template>

        <template v-if="cross">
          <div class="field">
            <span>在「{{ store.currentLedger?.name }}」算支出，分類</span>
            <div class="chips">
              <button
                v-for="name in mainCategories"
                :key="name"
                class="chip"
                :class="{ active: category === name }"
                @click="chooseCategory(name)"
              >
                {{ name }}
              </button>
            </div>
          </div>
          <div v-if="subcategories.length" class="field">
            <span>子分類</span>
            <div class="chips">
              <button
                v-for="name in subcategories"
                :key="name"
                class="chip"
                :class="{ active: subcategory === name }"
                @click="subcategory = subcategory === name ? '' : name"
              >
                {{ name }}
              </button>
            </div>
          </div>
          <label class="field">
            <span>在「{{ store.ledgerName(toLedger) }}」算收入，分類</span>
            <select v-model="toCategory" class="input">
              <option v-for="name in toCategories" :key="name">{{ name }}</option>
            </select>
          </label>
        </template>

        <label class="field">
          <span>備註</span>
          <input v-model="note" class="input" type="text" placeholder="可留空" />
        </label>

        <label class="field">
          <span>標籤（多個以逗號分隔）</span>
          <input v-model="tags" class="input" type="text" placeholder="例如：出差, 日本旅遊" />
        </label>
      </div>

      <p v-if="errorText" class="notice error-text" role="alert">{{ errorText }}</p>
      <p v-else-if="message" class="notice ok" role="status">{{ message }}</p>

      <div class="actions">
        <button v-if="editing" class="btn" @click="router.push({ name: 'records' })">取消</button>
        <button class="btn primary save" :disabled="saving" @click="save">
          {{ editing ? '儲存修改' : '記一筆' }}
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.templates {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 10px;
}

.templates .chip {
  flex: none;
}

.segmented {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  padding: 4px;
  border-radius: 12px;
  background: var(--surface-2);
}

.segmented button {
  min-height: 40px;
  border-radius: 9px;
  color: var(--muted);
}

.segmented button.active {
  background: var(--surface);
  color: var(--text);
  font-weight: 600;
  box-shadow: 0 1px 2px rgb(0 0 0 / 12%);
}

.amount {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  width: 100%;
  margin-top: 12px;
  padding: 10px 6px;
  border-bottom: 2px solid var(--line);
  text-align: right;
}

.amount .expr {
  font-size: 2.4rem;
  font-weight: 700;
  line-height: 1.15;
  word-break: break-all;
}

.amount[data-type='支出'] .expr {
  color: var(--expense);
}

.amount[data-type='收入'] .expr {
  color: var(--income);
}

.amount[data-type='轉帳'] .expr {
  color: var(--transfer);
}

.amount .result {
  color: var(--muted);
}

.keypad {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 6px;
  margin-top: 10px;
}

.keypad button {
  min-height: 48px;
  border-radius: 10px;
  background: var(--surface);
  border: 1px solid var(--line);
  font-size: 1.2rem;
}

.keypad button.op {
  background: var(--surface-2);
  color: var(--accent);
  font-weight: 600;
}

.keypad button:active {
  background: var(--accent-soft);
}

.form {
  margin-top: 14px;
}

.link-note {
  margin: 12px 0 0;
  color: var(--muted);
}

.notice {
  margin: 12px 2px 0;
}

.notice.ok {
  color: var(--income);
}

.actions {
  display: flex;
  gap: 10px;
  margin-top: 14px;
}

.actions .save {
  flex: 1;
  min-height: 50px;
  font-size: 1.05rem;
}
</style>
