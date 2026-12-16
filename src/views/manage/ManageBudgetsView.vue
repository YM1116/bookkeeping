<script setup lang="ts">
// 預算：每月總預算，加上各支出分類自己的預算。兩者各自獨立，分類預算加總不必等於總預算。
import { computed, reactive, ref, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { useBusy } from '../../composables/useBusy'
import { money } from '../../lib/format'
import { useAppStore } from '../../stores/app'

const store = useAppStore()
const { busy, error, run } = useBusy()
const saved = ref(false)

const total = ref<number | null>(null)
const perCategory = reactive<Record<string, number | null>>({})

const categories = computed(() => [...new Set(store.categories.filter((c) => c.type === '支出').map((c) => c.category))])
const sum = computed(() => categories.value.reduce((acc, name) => acc + (Number(perCategory[name]) || 0), 0))

// 把 store 裡目前的預算填進表單；換帳本或同步完成時會重新填。
watch(
  // 用 JSON 字串當作「內容有沒有變」的依據：背景同步完成但預算沒變時，不會把正在輸入的數字蓋掉。
  () => JSON.stringify([store.ledgerId, store.monthlyBudget, [...store.budgets], categories.value]),
  () => {
    total.value = store.monthlyBudget || null
    for (const key of Object.keys(perCategory)) delete perCategory[key]
    for (const name of categories.value) perCategory[name] = store.budgets.get(name) ?? null
  },
  { immediate: true },
)

function save() {
  saved.value = false
  // 先把表單上的數字記下來：第一個 saveList 完成後 store 會更新，上面的 watch 會重填表單，
  // 如果這時才去讀 total，讀到的會是還沒存的舊值。
  const totalValue = Number(total.value) || 0
  const rows = categories.value
    .filter((name) => Number(perCategory[name]) > 0)
    .map((name) => ({ category: name, monthlyBudget: Number(perCategory[name]) }))
  // 設定表可能還有別的項目，只換掉 monthlyBudget 這一項。
  const settings = [
    ...store.ledgerSettings.filter((s) => s.key !== 'monthlyBudget'),
    ...(totalValue > 0 ? [{ key: 'monthlyBudget', value: totalValue }] : []),
  ]
  void run(async () => {
    await store.saveList('budgets', rows)
    await store.saveList('settings', settings)
    saved.value = true
  })
}
</script>

<template>
  <div class="page">
    <RouterLink class="back-link" :to="{ name: 'settings' }">‹ 設定</RouterLink>
    <h1 class="page-title">預算</h1>

    <form @submit.prevent="save">
      <section class="card">
        <h2 class="section-title">每月總預算</h2>
        <label class="field">
          <span>整個月的支出上限（留空代表不設定）</span>
          <input v-model.number="total" class="input" type="number" inputmode="numeric" min="0" />
        </label>
      </section>

      <section class="card">
        <h2 class="section-title">分類預算</h2>
        <label v-for="name in categories" :key="name" class="line">
          <span>{{ name }}</span>
          <input v-model.number="perCategory[name]" class="input" type="number" inputmode="numeric" min="0" placeholder="不設定" :aria-label="`${name}的每月預算`" />
        </label>
        <p class="small muted busy-note">分類預算合計：{{ money(sum) }} 元。不需要等於總預算。</p>
      </section>

      <p v-if="error" class="error-text" role="alert">{{ error }}</p>
      <p v-else-if="saved" class="ok" role="status">已儲存</p>
      <div class="form-actions">
        <button class="btn primary" :disabled="busy">{{ busy ? '儲存中…' : '儲存預算' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 5px 0;
}

.line .input {
  width: 9em;
  text-align: right;
}

.ok {
  color: var(--income);
}
</style>
