<script setup lang="ts">
// 統計畫面：當月收支、分類排行、每月趨勢、期間比較。
// 所有數字都用 computed 從 store.txs 算出來：交易一變動（例如同步完成），畫面會自動更新。
import { computed, ref } from 'vue'
import MonthBar from '../components/MonthBar.vue'
import TrendChart from '../components/TrendChart.vue'
import { money, moneySigned, monthOf, monthRange, percent, shiftMonth, signed, today } from '../lib/format'
import { categoryTotals, comparePeriods, inMonth, inRange, monthlyTrend, summarize } from '../lib/stats'
import { useAppStore } from '../stores/app'

const store = useAppStore()

const month = ref(monthOf(today()))
const breakdownType = ref<'支出' | '收入'>('支出')
const openCategory = ref('')
const compareMode = ref<'month' | 'year'>('month')

const monthTxs = computed(() => inMonth(store.txs, month.value))
const summary = computed(() => summarize(monthTxs.value))
const lastSummary = computed(() => summarize(inMonth(store.txs, shiftMonth(month.value, -1))))

const tiles = computed(() => [
  { label: '收入', value: summary.value.income, diff: summary.value.income - lastSummary.value.income },
  { label: '支出', value: summary.value.expense, diff: summary.value.expense - lastSummary.value.expense },
  { label: '結餘', value: summary.value.net, diff: summary.value.net - lastSummary.value.net },
])

const categories = computed(() => categoryTotals(monthTxs.value, breakdownType.value))
const largest = computed(() => categories.value[0]?.amount ?? 0)

// 預算進度：總預算一列，加上有設定預算的各分類。
const budgetRows = computed(() => {
  const spentBy = new Map(categoryTotals(monthTxs.value, '支出').map((c) => [c.category, c.amount]))
  const rows = [...store.budgets].map(([name, budget]) => ({ name, budget, spent: spentBy.get(name) ?? 0 }))
  if (store.monthlyBudget) rows.unshift({ name: '總預算', budget: store.monthlyBudget, spent: summary.value.expense })
  return rows.map((row) => ({ ...row, left: row.budget - row.spent, ratio: Math.min(row.spent / row.budget, 1) }))
})

const trend = computed(() => monthlyTrend(store.txs, month.value, 6))

// 期間比較：「本月 vs 上月」或「今年累計 vs 去年同期」（都算到選定月份的月底）。
const comparison = computed(() => {
  const [year, m] = month.value.split('-')
  if (compareMode.value === 'month') {
    const previous = shiftMonth(month.value, -1)
    return {
      currentLabel: `${Number(m)}月`,
      previousLabel: `${Number(previous.split('-')[1])}月`,
      ...comparePeriods(monthTxs.value, inMonth(store.txs, previous)),
    }
  }
  const lastYear = String(Number(year) - 1)
  const current = inRange(store.txs, `${year}-01-01`, monthRange(month.value).to)
  const previous = inRange(store.txs, `${lastYear}-01-01`, monthRange(`${lastYear}-${m}`).to)
  return {
    currentLabel: `${year} 年 1–${Number(m)} 月`,
    previousLabel: `${lastYear} 年同期`,
    ...comparePeriods(current, previous),
  }
})

function arrow(diff: number): string {
  return diff > 0 ? '▲' : diff < 0 ? '▼' : ''
}
</script>

<template>
  <div class="page">
    <MonthBar v-model="month" />

    <div class="tiles">
      <div v-for="tile in tiles" :key="tile.label" class="card tile">
        <span class="small muted">{{ tile.label }}</span>
        <strong>{{ moneySigned(tile.value) }}</strong>
        <span class="small muted delta">較上月 {{ arrow(tile.diff) }}{{ money(Math.abs(tile.diff)) }}</span>
      </div>
    </div>

    <section v-if="budgetRows.length" class="card">
      <div class="card-head"><h2 class="section-title">預算</h2></div>
      <ul class="budgets">
        <li v-for="row in budgetRows" :key="row.name" :class="{ over: row.left < 0 }">
          <span class="line">
            <span class="name">{{ row.name }}</span>
            <span class="num">{{ money(row.spent) }}<span class="muted"> ／ {{ money(row.budget) }}</span></span>
          </span>
          <span class="track"><span class="fill" :style="{ width: `${row.ratio * 100}%` }"></span></span>
          <!-- 超支不只靠顏色：同時有警示符號與文字。 -->
          <span class="small status">{{ row.left < 0 ? `⚠ 超支 ${money(-row.left)}` : `剩 ${money(row.left)}（已用 ${percent(row.spent / row.budget)}）` }}</span>
        </li>
      </ul>
    </section>

    <section class="card">
      <div class="card-head">
        <h2 class="section-title">分類排行</h2>
        <div class="toggle">
          <button :class="{ active: breakdownType === '支出' }" @click="breakdownType = '支出'">支出</button>
          <button :class="{ active: breakdownType === '收入' }" @click="breakdownType = '收入'">收入</button>
        </div>
      </div>
      <p v-if="!categories.length" class="muted small none">這個月沒有{{ breakdownType }}紀錄</p>
      <ul class="ranks" :data-type="breakdownType">
        <li v-for="c in categories" :key="c.category">
          <button
            class="rank"
            :disabled="!c.subs.length"
            :aria-expanded="openCategory === c.category"
            @click="openCategory = openCategory === c.category ? '' : c.category"
          >
            <span class="line">
              <span class="name">{{ c.category }}<span v-if="c.subs.length" class="muted"> ›</span></span>
              <span class="num">{{ money(c.amount) }}<span class="muted share">{{ percent(c.share) }}</span></span>
            </span>
            <span class="track"><span class="fill" :style="{ width: `${(c.amount / largest) * 100}%` }"></span></span>
          </button>
          <ul v-if="openCategory === c.category" class="subs small">
            <li v-for="sub in c.subs" :key="sub.name">
              <span>{{ sub.name }}</span><span class="num">{{ money(sub.amount) }}</span>
            </li>
          </ul>
        </li>
      </ul>
    </section>

    <section class="card">
      <div class="card-head"><h2 class="section-title">近六個月收支</h2></div>
      <TrendChart :data="trend" :selected="month" @select="month = $event" />
    </section>

    <section class="card">
      <div class="card-head">
        <h2 class="section-title">期間比較</h2>
        <div class="toggle">
          <button :class="{ active: compareMode === 'month' }" @click="compareMode = 'month'">月</button>
          <button :class="{ active: compareMode === 'year' }" @click="compareMode = 'year'">年</button>
        </div>
      </div>
      <table class="compare num">
        <thead>
          <tr>
            <th></th>
            <th>{{ comparison.currentLabel }}</th>
            <th>{{ comparison.previousLabel }}</th>
            <th>差異</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in comparison.totals" :key="row.label" class="total">
            <th>{{ row.label }}</th>
            <td>{{ moneySigned(row.current) }}</td>
            <td>{{ moneySigned(row.previous) }}</td>
            <td>{{ signed(row.diff) }}</td>
          </tr>
          <tr v-if="comparison.categories.length" class="divider"><th colspan="4">各分類支出</th></tr>
          <tr v-for="row in comparison.categories" :key="row.label">
            <th>{{ row.label }}</th>
            <td>{{ money(row.current) }}</td>
            <td>{{ money(row.previous) }}</td>
            <td>{{ signed(row.diff) }}</td>
          </tr>
        </tbody>
      </table>
    </section>
  </div>
</template>

<style scoped>
.tiles {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin: 12px 0;
}

.tile {
  display: flex;
  flex-direction: column;
  padding: 10px;
  min-width: 0;
}

.tile + .tile {
  margin-top: 0;
}

.tile strong {
  font-size: 1.2rem;
  overflow-wrap: anywhere;
}

.tile .delta {
  font-size: 0.72rem;
}

.none {
  margin: 0;
}

.budgets {
  list-style: none;
  margin: 0;
  padding: 0;
}

.budgets li + li {
  margin-top: 14px;
}

.budgets .line {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
}

.budgets .name {
  font-weight: 600;
}

.budgets .fill {
  background: var(--accent);
}

.budgets .status {
  display: block;
  margin-top: 4px;
  color: var(--muted);
}

.budgets .over .fill {
  background: var(--danger);
}

.budgets .over .status {
  color: var(--danger);
  font-weight: 600;
}

.ranks,
.subs {
  list-style: none;
  margin: 0;
  padding: 0;
}

.ranks > li + li {
  margin-top: 12px;
}

.rank {
  display: block;
  width: 100%;
  text-align: left;
}

.rank:disabled {
  opacity: 1;
}

.rank .line {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 10px;
}

.rank .name {
  font-weight: 600;
}

.rank .share {
  display: inline-block;
  min-width: 3.2em;
  text-align: right;
  font-size: 0.85rem;
}

.track {
  display: block;
  height: 8px;
  margin-top: 5px;
  border-radius: 4px;
  background: var(--surface-2);
}

.fill {
  display: block;
  height: 100%;
  min-width: 4px;
  border-radius: 4px;
  background: var(--series-expense);
}

.ranks[data-type='收入'] .fill {
  background: var(--series-income);
}

.subs {
  margin-top: 6px;
  padding-left: 12px;
  border-left: 2px solid var(--line);
}

.subs li {
  display: flex;
  justify-content: space-between;
  padding: 3px 0;
  color: var(--muted);
}

.compare {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.9rem;
}

.compare th,
.compare td {
  padding: 7px 4px;
  text-align: right;
  font-weight: 400;
  border-top: 1px solid var(--line);
}

.compare thead th {
  border-top: none;
  color: var(--muted);
  font-size: 0.78rem;
}

.compare tr > :first-child {
  text-align: left;
}

.compare .total th,
.compare .total td {
  font-weight: 600;
}

.compare .divider th {
  padding-top: 14px;
  color: var(--muted);
  font-size: 0.78rem;
  border-top: none;
}
</style>
