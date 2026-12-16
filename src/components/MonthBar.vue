<script setup lang="ts">
// 月份切換列。用 defineModel 做「雙向綁定」：父元件寫 <MonthBar v-model="month" /> 就能讀寫月份。
import { monthLabel, shiftMonth } from '../lib/format'

const month = defineModel<string>({ required: true })
defineProps<{ title?: string }>()
</script>

<template>
  <div class="month-bar">
    <button class="btn" aria-label="上個月" @click="month = shiftMonth(month, -1)">‹</button>
    <strong>{{ title || monthLabel(month) }}</strong>
    <button class="btn" aria-label="下個月" @click="month = shiftMonth(month, 1)">›</button>
  </div>
</template>
