<script setup lang="ts">
// 每月收支的長條圖。沒有用圖表套件：每根長條就是一個高度依比例計算的 <span>，
// 這樣可以完全控制外觀，也順便示範 computed 與 :style 綁定。
import { computed } from 'vue'
import { compact, money, monthLabel, shortMonth } from '../lib/format'
import { niceMax, type Summary } from '../lib/stats'

const props = defineProps<{
  data: ({ month: string } & Summary)[]
  selected: string
}>()
const emit = defineEmits<{ select: [month: string] }>()

const max = computed(() => niceMax(Math.max(...props.data.flatMap((d) => [d.income, d.expense]))))
const ticks = computed(() => [max.value, max.value / 2, 0])

function height(value: number): string {
  if (value <= 0) return '0%'
  // 有金額但太小時，至少畫 2% 高，才看得出這個月有資料。
  return `${Math.max((value / max.value) * 100, 2)}%`
}
</script>

<template>
  <figure class="trend">
    <div class="plot">
      <div class="y-axis num" aria-hidden="true">
        <span v-for="tick in ticks" :key="tick">{{ compact(tick) }}</span>
      </div>
      <div class="area">
        <div class="grid" aria-hidden="true"><i></i><i></i><i></i></div>
        <div class="columns">
          <button
            v-for="d in data"
            :key="d.month"
            class="column"
            :class="{ active: d.month === selected }"
            :aria-pressed="d.month === selected"
            :aria-label="`${monthLabel(d.month)}：收入 ${money(d.income)}，支出 ${money(d.expense)}`"
            :title="`收入 ${money(d.income)}／支出 ${money(d.expense)}`"
            @click="emit('select', d.month)"
          >
            <span class="bars">
              <span class="bar income" :style="{ height: height(d.income) }"></span>
              <span class="bar expense" :style="{ height: height(d.expense) }"></span>
            </span>
          </button>
        </div>
      </div>
    </div>
    <div class="x-axis" aria-hidden="true">
      <span v-for="d in data" :key="d.month" :class="{ active: d.month === selected }">{{ shortMonth(d.month) }}</span>
    </div>
    <figcaption class="legend small">
      <span><i class="swatch income"></i>收入</span>
      <span><i class="swatch expense"></i>支出</span>
      <span class="muted">點長條可切換月份</span>
    </figcaption>

    <!-- 表格檢視：不靠顏色與長條也讀得到每個數字。 -->
    <details class="table-view">
      <summary class="small">查看數字</summary>
      <table class="num small">
        <thead>
          <tr><th>月份</th><th>收入</th><th>支出</th><th>結餘</th></tr>
        </thead>
        <tbody>
          <tr v-for="d in data" :key="d.month">
            <th>{{ monthLabel(d.month) }}</th>
            <td>{{ money(d.income) }}</td>
            <td>{{ money(d.expense) }}</td>
            <td>{{ d.net < 0 ? '−' : '' }}{{ money(Math.abs(d.net)) }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </figure>
</template>

<style scoped>
.trend {
  margin: 0;
}

.plot {
  display: flex;
  gap: 8px;
  height: 168px;
}

.y-axis {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-end;
  min-width: 34px;
  font-size: 0.72rem;
  color: var(--muted);
  /* 讓刻度文字的中線對齊格線 */
  margin: -0.5em 0;
}

.area {
  position: relative;
  flex: 1;
}

.grid {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
}

.grid i {
  height: 1px;
  background: var(--grid);
}

.columns {
  position: absolute;
  inset: 0;
  display: flex;
}

.column {
  flex: 1;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  height: 100%;
  border-radius: 8px 8px 0 0;
}

.column.active {
  background: var(--surface-2);
}

.bars {
  display: flex;
  align-items: flex-end;
  gap: 2px;
  height: 100%;
}

.bar {
  width: 12px;
  border-radius: 4px 4px 0 0;
}

.bar.income,
.swatch.income {
  background: var(--series-income);
}

.bar.expense,
.swatch.expense {
  background: var(--series-expense);
}

.x-axis {
  display: flex;
  margin: 6px 0 0 42px;
  font-size: 0.75rem;
  color: var(--muted);
}

.x-axis span {
  flex: 1;
  text-align: center;
}

.x-axis span.active {
  color: var(--text);
  font-weight: 700;
}

.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  margin-top: 10px;
}

.legend .muted {
  margin-left: auto;
}

.swatch {
  display: inline-block;
  width: 10px;
  height: 10px;
  margin-right: 5px;
  border-radius: 3px;
}

.table-view {
  margin-top: 10px;
}

.table-view summary {
  color: var(--muted);
  cursor: pointer;
}

table {
  width: 100%;
  margin-top: 8px;
  border-collapse: collapse;
}

th,
td {
  padding: 5px 4px;
  text-align: right;
  border-top: 1px solid var(--line);
  font-weight: 400;
}

thead th {
  border-top: none;
  color: var(--muted);
}

tr > :first-child {
  text-align: left;
}
</style>
