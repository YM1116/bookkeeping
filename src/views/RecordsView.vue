<script setup lang="ts">
// 紀錄畫面：按月份顯示，依日期分組；點一筆展開修改、複製、刪除。
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { dayLabel, money, monthLabel, monthOf, shiftMonth, today } from '../lib/format'
import type { Tx } from '../lib/types'
import { useAppStore } from '../stores/app'

const store = useAppStore()
const router = useRouter()

const month = ref(monthOf(today()))
const keyword = ref('')
const openId = ref('')

const visible = computed(() => {
  const words = keyword.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return store.txs.filter((tx) => {
    // 有輸入關鍵字時搜尋全部月份，沒有時只看選定的月份。
    if (!words.length) return monthOf(tx.date) === month.value
    const haystack = [tx.category, tx.subcategory, tx.account, tx.toAccount, tx.tags, tx.note, tx.date, String(tx.amount)]
      .join(' ')
      .toLowerCase()
    return words.every((w) => haystack.includes(w))
  })
})

function sum(list: Tx[], type: Tx['type']): number {
  return list.filter((t) => t.type === type).reduce((total, t) => total + t.amount, 0)
}

const income = computed(() => sum(visible.value, '收入'))
const expense = computed(() => sum(visible.value, '支出'))

/** 依日期分組；store.txs 已經排好序，所以這裡照順序收集就好。 */
const groups = computed(() => {
  const map = new Map<string, Tx[]>()
  for (const tx of visible.value) {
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
  if (!window.confirm(`確定刪除這筆 ${money(tx.amount)} 元的${tx.type}？`)) return
  await store.removeTx(tx.id)
  openId.value = ''
}
</script>

<template>
  <div class="page">
    <div class="month-bar">
      <button class="btn" aria-label="上個月" @click="month = shiftMonth(month, -1)">‹</button>
      <strong>{{ keyword.trim() ? '搜尋結果' : monthLabel(month) }}</strong>
      <button class="btn" aria-label="下個月" @click="month = shiftMonth(month, 1)">›</button>
    </div>

    <input v-model="keyword" class="input search" type="search" placeholder="搜尋分類、備註、標籤、金額" />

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
        <strong class="num">{{ money(income - expense) }}</strong>
      </div>
    </div>

    <p v-if="!groups.length" class="empty">{{ keyword.trim() ? '找不到符合的紀錄' : '這個月還沒有紀錄' }}</p>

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
            <button class="btn" @click="router.push({ name: 'edit', params: { id: tx.id } })">修改</button>
            <button class="btn" @click="router.push({ name: 'add', query: { copy: tx.id } })">複製</button>
            <button class="btn danger" @click="remove(tx)">刪除</button>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.month-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.month-bar .btn {
  width: 44px;
  padding: 0;
  font-size: 1.3rem;
}

.search {
  margin-top: 10px;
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

.row-actions .btn {
  flex: 1;
  min-height: 40px;
}
</style>
