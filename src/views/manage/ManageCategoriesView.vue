<script setup lang="ts">
// 分類管理。Sheet 上是「一個子分類一列」，這裡先整理成「分類 → 子分類清單」再顯示，
// 儲存時再攤平回一列一列。
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useBusy } from '../../composables/useBusy'
import type { Category } from '../../lib/types'
import { useAppStore } from '../../stores/app'

type Kind = '支出' | '收入'
interface Group {
  type: Kind
  category: string
  subs: string[]
}

const store = useAppStore()
const { busy, error, run } = useBusy()

const type = ref<Kind>('支出')
const newCategory = ref('')
const newSub = ref<Record<string, string>>({}) // 每個分類各自的「新增子分類」輸入框

function toGroups(rows: Category[]): Group[] {
  const groups: Group[] = []
  for (const row of rows) {
    let group = groups.find((g) => g.type === row.type && g.category === row.category)
    if (!group) {
      group = { type: row.type, category: row.category, subs: [] }
      groups.push(group)
    }
    if (row.subcategory && !group.subs.includes(row.subcategory)) group.subs.push(row.subcategory)
  }
  return groups
}

const allGroups = computed(() => toGroups(store.categories))
const groups = computed(() => allGroups.value.filter((g) => g.type === type.value))

/** 把分組攤平成 Sheet 的列並儲存。 */
function save(next: Group[]) {
  const rows: Omit<Category, 'ledger'>[] = []
  for (const group of next) {
    for (const sub of group.subs.length ? group.subs : ['']) {
      rows.push({ id: crypto.randomUUID(), type: group.type, category: group.category, subcategory: sub, order: rows.length + 1, archived: false })
    }
  }
  return store.saveList('categories', rows)
}

/** 複製一份分組資料來修改（不直接改 computed 的結果）。 */
function draft(): Group[] {
  return allGroups.value.map((g) => ({ ...g, subs: [...g.subs] }))
}

function addCategory() {
  const name = newCategory.value.trim()
  if (!name) return
  void run(async () => {
    if (groups.value.some((g) => g.category === name)) throw new Error(`已經有「${name}」這個分類`)
    await save([...draft(), { type: type.value, category: name, subs: [] }])
    newCategory.value = ''
  })
}

function addSub(group: Group) {
  const name = (newSub.value[group.category] ?? '').trim()
  if (!name) return
  void run(async () => {
    if (group.subs.includes(name)) throw new Error(`「${group.category}」已經有「${name}」`)
    const next = draft()
    next.find((g) => g.type === group.type && g.category === group.category)!.subs.push(name)
    await save(next)
    newSub.value[group.category] = ''
  })
}

function renameCategory(group: Group) {
  const to = window.prompt(`把「${group.category}」改名為：`, group.category)?.trim()
  if (!to || to === group.category) return
  void run(() => store.rename({ kind: 'category', type: group.type, from: group.category, to }))
}

function renameSub(group: Group, sub: string) {
  const to = window.prompt(`把「${sub}」改名為：`, sub)?.trim()
  if (!to || to === sub) return
  void run(() => store.rename({ kind: 'subcategory', type: group.type, category: group.category, from: sub, to }))
}

function removeCategory(group: Group) {
  if (!window.confirm(`確定刪除分類「${group.category}」？已經記下的紀錄不會被刪除，仍會保留這個分類名稱。`)) return
  void run(() => save(draft().filter((g) => !(g.type === group.type && g.category === group.category))))
}

function removeSub(group: Group, sub: string) {
  if (!window.confirm(`確定刪除子分類「${sub}」？已經記下的紀錄不會被刪除。`)) return
  void run(() => {
    const next = draft()
    const target = next.find((g) => g.type === group.type && g.category === group.category)!
    target.subs = target.subs.filter((s) => s !== sub)
    return save(next)
  })
}

function move(group: Group, delta: number) {
  const visible = groups.value
  const target = visible[visible.indexOf(group) + delta]
  if (!target) return
  const next = draft()
  const a = next.findIndex((g) => g.type === group.type && g.category === group.category)
  const b = next.findIndex((g) => g.type === target.type && g.category === target.category)
  ;[next[a], next[b]] = [next[b], next[a]]
  void run(() => save(next))
}
</script>

<template>
  <div class="page">
    <RouterLink class="back-link" :to="{ name: 'settings' }">‹ 設定</RouterLink>
    <h1 class="page-title">分類管理</h1>

    <div class="toggle">
      <button :class="{ active: type === '支出' }" @click="type = '支出'">支出</button>
      <button :class="{ active: type === '收入' }" @click="type = '收入'">收入</button>
    </div>

    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <p v-if="busy" class="small muted busy-note" role="status">處理中…</p>

    <section v-for="(group, index) in groups" :key="group.category" class="card group">
      <div class="row-main">
        <strong>{{ group.category }}</strong>
      </div>
      <div class="mini-actions">
        <button class="mini" :disabled="busy" @click="renameCategory(group)">改名</button>
        <button class="mini" :disabled="busy || index === 0" aria-label="上移" @click="move(group, -1)">↑</button>
        <button class="mini" :disabled="busy || index === groups.length - 1" aria-label="下移" @click="move(group, 1)">↓</button>
        <button class="mini danger" :disabled="busy" @click="removeCategory(group)">刪除</button>
      </div>
      <ul v-if="group.subs.length" class="subs">
        <li v-for="sub in group.subs" :key="sub">
          <span>{{ sub }}</span>
          <span class="sub-actions">
            <button class="mini" :disabled="busy" @click="renameSub(group, sub)">改名</button>
            <button class="mini danger" :disabled="busy" :aria-label="`刪除 ${sub}`" @click="removeSub(group, sub)">刪除</button>
          </span>
        </li>
      </ul>
      <form class="inline-add" @submit.prevent="addSub(group)">
        <input v-model="newSub[group.category]" class="input" :placeholder="`新增「${group.category}」的子分類`" />
        <button class="btn" :disabled="busy">新增</button>
      </form>
    </section>

    <form class="card inline-add" @submit.prevent="addCategory">
      <input v-model="newCategory" class="input" :placeholder="`新增${type}分類`" />
      <button class="btn primary" :disabled="busy">新增</button>
    </form>
  </div>
</template>

<style scoped>
.toggle {
  margin-bottom: 12px;
}

.subs {
  list-style: none;
  margin: 10px 0 0;
  padding: 0 0 0 12px;
  border-left: 2px solid var(--line);
}

.subs li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 0;
}

.sub-actions {
  display: flex;
  gap: 6px;
  flex: none;
}

.inline-add {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.card.inline-add {
  margin-top: 12px;
}

.inline-add .input {
  flex: 1;
  min-width: 0;
}

.inline-add .btn {
  flex: none;
}
</style>
