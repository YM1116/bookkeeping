<script setup lang="ts">
// 紀錄畫面：按月份顯示，依日期分組；點一筆展開修改、複製、刪除。
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import MonthBar from '../components/MonthBar.vue'
import { compact, dayLabel, money, monthOf, monthRange, today } from '../lib/format'
import { dailyTotals } from '../lib/stats'
import type { Tx } from '../lib/types'
import { useAppStore } from '../stores/app'

const store = useAppStore()
const router = useRouter()
const route = useRoute()

const month = ref(monthOf(today()))
const keyword = ref('')
const openId = ref('')
const view = ref<'list' | 'calendar'>('list')
const selectedDay = ref('') // 月曆檢視中點選的日期
const filtersOpen = ref(false)
const typeFilter = ref('')
const categoryFilter = ref('')
// 從帳戶畫面點帳戶過來時，網址會帶 ?account=名稱。
const accountFilter = ref(typeof route.query.account === 'string' ? route.query.account : '')

const categoryOptions = computed(() => [...new Set(store.categories.map((c) => c.category))])
const filterCount = computed(() => [typeFilter.value, categoryFilter.value, accountFilter.value].filter(Boolean).length)
if (filterCount.value) filtersOpen.value = true

function clearFilters() {
  typeFilter.value = ''
  categoryFilter.value = ''
  accountFilter.value = ''
}

// 換月份、換帳本時，把點選的日期清掉。
watch([month, () => store.ledgerId], () => {
  selectedDay.value = ''
})

/** 符合篩選條件的交易（還沒套用月份與關鍵字）。 */
const filtered = computed(() =>
  store.txs.filter((tx) => {
    if (typeFilter.value && tx.type !== typeFilter.value) return false
    if (categoryFilter.value && tx.category !== categoryFilter.value) return false
    if (accountFilter.value && tx.account !== accountFilter.value && tx.toAccount !== accountFilter.value) return false
    return true
  }),
)

const searching = computed(() => Boolean(keyword.value.trim()))

const visible = computed(() => {
  const words = keyword.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return filtered.value.filter((tx) => {
    // 有輸入關鍵字時搜尋全部月份，沒有時只看選定的月份。
    if (!words.length) return monthOf(tx.date) === month.value
    const haystack = [tx.category, tx.subcategory, tx.account, tx.toAccount, tx.tags, tx.note, tx.date, String(tx.amount)]
      .join(' ')
      .toLowerCase()
    return words.every((w) => haystack.includes(w))
  })
})

// ---- 月曆 ----
const daily = computed(() => dailyTotals(visible.value))

/** 月曆的格子：前面補空白讓 1 號落在正確的星期，之後每天一格。 */
const calendarCells = computed(() => {
  const [y, m] = month.value.split('-').map(Number)
  const firstWeekday = new Date(y, m - 1, 1).getDay()
  const lastDay = Number(monthRange(month.value).to.slice(8))
  const cells: ({ date: string; day: number } | null)[] = Array(firstWeekday).fill(null)
  for (let day = 1; day <= lastDay; day++) {
    cells.push({ date: `${month.value}-${String(day).padStart(2, '0')}`, day })
  }
  return cells
})

const showCalendar = computed(() => view.value === 'calendar' && !searching.value)

/** 清單要顯示的交易：月曆檢視且有點選日期時，只顯示那一天。 */
const listed = computed(() =>
  showCalendar.value && selectedDay.value ? visible.value.filter((tx) => tx.date === selectedDay.value) : visible.value,
)

function sum(list: Tx[], type: Tx['type']): number {
  return list.filter((t) => t.type === type).reduce((total, t) => total + t.amount, 0)
}

const income = computed(() => sum(visible.value, '收入'))
const expense = computed(() => sum(visible.value, '支出'))

/** 依日期分組；store.txs 已經排好序，所以這裡照順序收集就好。 */
const groups = computed(() => {
  const map = new Map<string, Tx[]>()
  for (const tx of listed.value) {
    if (!map.has(tx.date)) map.set(tx.date, [])
    map.get(tx.date)!.push(tx)
  }
  return [...map.entries()].map(([date, items]) => ({
    date,
    items,
    net: sum(items, '收入') - sum(items, '支出'),
  }))
})

function title(tx: Tx): string {
  if (tx.type === '轉帳') return `${tx.account} → ${tx.toAccount}`
  return tx.subcategory ? `${tx.category}・${tx.subcategory}` : tx.category || '未分類'
}

function detail(tx: Tx): string {
  const parts = tx.type === '轉帳' ? ['轉帳'] : [tx.account]
  if (tx.linkId) parts.push(`${tx.type === '支出' ? '→' : '←'} ${store.ledgerName(tx.linkLedger)}・${tx.linkAccount}`)
  if (tx.note) parts.push(tx.note)
  if (tx.tags) parts.push(`#${tx.tags.split(',').map((t) => t.trim()).filter(Boolean).join(' #')}`)
  return parts.filter(Boolean).join('　')
}

function sign(tx: Tx): string {
  return tx.type === '支出' ? '−' : tx.type === '收入' ? '＋' : ''
}

function amountClass(tx: Tx): string {
  return tx.type === '支出' ? 'amount-expense' : tx.type === '收入' ? 'amount-income' : 'amount-transfer'
}

async function remove(tx: Tx) {
  const linked = tx.linkId ? `\n「${store.ledgerName(tx.linkLedger)}」帳本連動的那一筆也會一起刪除。` : ''
  if (!window.confirm(`確定刪除這筆 ${money(tx.amount)} 元的${tx.type}？${linked}`)) return
  await store.removeTx(tx.id)
  openId.value = ''
}
</script>

<template>
  <div class="page">
    <MonthBar v-model="month" :title="searching ? '搜尋結果' : ''" />

    <div class="tools">
      <input v-model="keyword" class="input" type="search" placeholder="搜尋分類、備註、標籤、金額" />
      <button class="btn filter-btn" :aria-expanded="filtersOpen" @click="filtersOpen = !filtersOpen">
        篩選{{ filterCount ? `（${filterCount}）` : '' }}
      </button>
    </div>

    <div v-if="filtersOpen" class="filters card">
      <label class="field">
        <span>類型</span>
        <select v-model="typeFilter" class="input">
          <option value="">全部</option>
          <option>支出</option>
          <option>收入</option>
          <option>轉帳</option>
        </select>
      </label>
      <label class="field">
        <span>分類</span>
        <select v-model="categoryFilter" class="input">
          <option value="">全部</option>
          <option v-for="name in categoryOptions" :key="name">{{ name }}</option>
        </select>
      </label>
      <label class="field">
        <span>帳戶</span>
        <select v-model="accountFilter" class="input">
          <option value="">全部</option>
          <option v-for="a in store.accounts" :key="a.id">{{ a.name }}</option>
        </select>
      </label>
      <button v-if="filterCount" class="btn clear" @click="clearFilters">清除篩選</button>
    </div>

    <div class="summary card">
      <div>
        <span class="small muted">收入</span>
        <strong class="num amount-income">{{ money(income) }}</strong>
      </div>
      <div>
        <span class="small muted">支出</span>
        <strong class="num amount-expense">{{ money(expense) }}</strong>
      </div>
      <div>
        <span class="small muted">結餘</span>
        <strong class="num">{{ income - expense < 0 ? '−' : '' }}{{ money(Math.abs(income - expense)) }}</strong>
      </div>
    </div>

    <div v-if="!searching" class="view-switch">
      <div class="toggle">
        <button :class="{ active: view === 'list' }" @click="view = 'list'">清單</button>
        <button :class="{ active: view === 'calendar' }" @click="view = 'calendar'">月曆</button>
      </div>
    </div>

    <div v-if="showCalendar" class="calendar card">
      <div class="weekdays small muted" aria-hidden="true">
        <span v-for="w in ['日', '一', '二', '三', '四', '五', '六']" :key="w">{{ w }}</span>
      </div>
      <div class="days">
        <template v-for="(cell, index) in calendarCells" :key="index">
          <span v-if="!cell"></span>
          <button
            v-else
            class="day"
            :class="{ active: cell.date === selectedDay, today: cell.date === today() }"
            :aria-pressed="cell.date === selectedDay"
            :aria-label="`${dayLabel(cell.date)}：支出 ${money(daily.get(cell.date)?.expense ?? 0)}，收入 ${money(daily.get(cell.date)?.income ?? 0)}`"
            @click="selectedDay = selectedDay === cell.date ? '' : cell.date"
          >
            <span class="d">{{ cell.day }}</span>
            <span v-if="daily.get(cell.date)?.expense" class="out num">{{ compact(daily.get(cell.date)!.expense) }}</span>
            <span v-if="daily.get(cell.date)?.income" class="in num">+{{ compact(daily.get(cell.date)!.income) }}</span>
          </button>
        </template>
      </div>
      <p class="small muted cal-hint">
        {{ selectedDay ? `只顯示 ${dayLabel(selectedDay)}，再點一次取消` : '數字是當天支出，＋是收入。點日期只看那一天。' }}
      </p>
    </div>

    <p v-if="!groups.length" class="empty">
      {{ searching ? '找不到符合的紀錄' : selectedDay && showCalendar ? '這一天沒有紀錄' : filterCount ? '沒有符合篩選條件的紀錄' : '這個月還沒有紀錄' }}
    </p>

    <section v-for="group in groups" :key="group.date" class="group">
      <header>
        <span>{{ dayLabel(group.date) }}</span>
        <span class="num muted small">{{ group.net < 0 ? '−' : '' }}{{ money(Math.abs(group.net)) }}</span>
      </header>
      <ul class="card list">
        <li v-for="tx in group.items" :key="tx.id">
          <button class="row" :aria-expanded="openId === tx.id" @click="openId = openId === tx.id ? '' : tx.id">
            <span class="text">
              <span class="title">{{ title(tx) }}</span>
              <span class="small muted">{{ detail(tx) }}</span>
            </span>
            <span class="num amount" :class="amountClass(tx)">{{ sign(tx) }}{{ money(tx.amount) }}</span>
          </button>
          <div v-if="openId === tx.id && !store.readOnly" class="row-actions">
            <!-- 跨帳本的連動紀錄：進不了另一個帳本的人不能改，否則兩邊金額會對不上。 -->
            <p v-if="store.lockedByLink(tx)" class="small muted locked">
              這筆是跨帳本轉帳的連動紀錄，只能由建立的人修改或刪除。
            </p>
            <template v-else>
              <button class="btn" @click="router.push({ name: 'edit', params: { id: tx.id } })">修改</button>
              <button class="btn" @click="router.push({ name: 'add', query: { copy: tx.id } })">複製</button>
              <button class="btn danger" @click="remove(tx)">刪除</button>
            </template>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.tools {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.tools .input {
  flex: 1;
  min-width: 0;
}

.filter-btn {
  flex: none;
  padding: 0 12px;
}

.filters {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-top: 10px;
  padding: 10px;
}

.filters .field + .field {
  margin-top: 0;
}

.filters .input {
  padding: 6px 8px;
}

.filters .clear {
  grid-column: 1 / -1;
  min-height: 38px;
}

.view-switch {
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
}

.calendar {
  margin-top: 10px;
  padding: 10px 8px;
}

.weekdays,
.days {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  text-align: center;
}

.days {
  gap: 2px;
  margin-top: 4px;
}

.day {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-height: 52px;
  padding: 4px 0;
  border-radius: 8px;
  line-height: 1.2;
}

.day .d {
  font-weight: 600;
}

.day .out,
.day .in {
  font-size: 0.66rem;
}

.day .out {
  color: var(--muted);
}

.day .in {
  color: var(--income);
}

.day.today .d {
  color: var(--accent);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.day.active {
  background: var(--accent-soft);
  outline: 1.5px solid var(--accent);
}

.cal-hint {
  margin: 8px 4px 0;
}

.summary {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  margin-top: 10px;
  text-align: center;
}

.summary div {
  display: flex;
  flex-direction: column;
}

.summary strong {
  font-size: 1.1rem;
}

.group {
  margin-top: 16px;
}

.group header {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  padding: 0 4px 6px;
  font-weight: 600;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow: hidden;
}

.list li + li {
  border-top: 1px solid var(--line);
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 8px 14px;
  text-align: left;
}

.row .text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.row .title {
  font-weight: 600;
}

.row .small {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row .amount {
  flex: none;
  font-weight: 700;
}

.row-actions {
  display: flex;
  gap: 8px;
  padding: 0 14px 12px;
}

.row-actions .locked {
  margin: 0;
}

.row-actions .btn {
  flex: 1;
  min-height: 40px;
}
</style>
