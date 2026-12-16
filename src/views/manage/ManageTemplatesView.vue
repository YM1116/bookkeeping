<script setup lang="ts">
// 快速輸入管理：常用的項目存成按鈕，記帳時一按就帶入。
import { reactive, ref, toRef } from 'vue'
import { RouterLink } from 'vue-router'
import { useBusy } from '../../composables/useBusy'
import { useCategoryOptions } from '../../composables/useCategoryOptions'
import { money } from '../../lib/format'
import type { Template } from '../../lib/types'
import { useAppStore } from '../../stores/app'

const store = useAppStore()
const { busy, error, run } = useBusy()

type Form = Pick<Template, 'name' | 'type' | 'category' | 'subcategory' | 'account' | 'note'> & { amount: number | null }
const blank = (): Form => ({ name: '', type: '支出', amount: null, category: '', subcategory: '', account: '', note: '' })

const form = reactive<Form>(blank())
const editingId = ref('') // 空字串代表新增；'new' 代表表單開著準備新增
// toRef 把 reactive 物件的一個欄位變成 ref，交給 composable 使用。
const { mainCategories, subcategories } = useCategoryOptions(toRef(form, 'type'), toRef(form, 'category'))

function open(template?: Template) {
  Object.assign(form, blank(), template ?? {})
  editingId.value = template?.id ?? 'new'
  error.value = ''
}

function save(list: Template[]) {
  return store.saveList('templates', list.map((t, index) => ({ ...t, order: index + 1 })))
}

function submit() {
  const name = form.name.trim()
  if (!name) return
  void run(async () => {
    if (!form.category) throw new Error('請選擇分類')
    const record: Template = {
      ledger: store.ledgerId,
      id: editingId.value === 'new' ? crypto.randomUUID() : editingId.value,
      order: null,
      ...form,
      name,
      amount: form.amount || null,
      note: form.note.trim(),
    }
    const exists = store.templates.some((t) => t.id === record.id)
    await save(exists ? store.templates.map((t) => (t.id === record.id ? record : t)) : [...store.templates, record])
    editingId.value = ''
  })
}

function remove(template: Template) {
  if (!window.confirm(`確定刪除快速輸入「${template.name}」？`)) return
  void run(() => save(store.templates.filter((t) => t.id !== template.id)))
}

function move(index: number, delta: number) {
  const list = [...store.templates]
  if (!list[index + delta]) return
  ;[list[index], list[index + delta]] = [list[index + delta], list[index]]
  void run(() => save(list))
}

function describe(t: Template): string {
  const parts = [t.type, t.subcategory ? `${t.category}・${t.subcategory}` : t.category]
  if (t.amount) parts.push(`${money(t.amount)} 元`)
  if (t.account) parts.push(t.account)
  return parts.join('　')
}
</script>

<template>
  <div class="page">
    <RouterLink class="back-link" :to="{ name: 'settings' }">‹ 設定</RouterLink>
    <h1 class="page-title">快速輸入</h1>

    <p v-if="error" class="error-text" role="alert">{{ error }}</p>

    <section v-if="store.templates.length" class="card">
      <ul class="rows">
        <li v-for="(template, index) in store.templates" :key="template.id">
          <div class="row-main">
            <span class="label">
              <strong>{{ template.name }}</strong>
              <span class="small muted">{{ describe(template) }}</span>
            </span>
          </div>
          <div class="mini-actions">
            <button class="mini" :disabled="busy" @click="open(template)">編輯</button>
            <button class="mini" :disabled="busy || index === 0" aria-label="上移" @click="move(index, -1)">↑</button>
            <button class="mini" :disabled="busy || index === store.templates.length - 1" aria-label="下移" @click="move(index, 1)">↓</button>
            <button class="mini danger" :disabled="busy" @click="remove(template)">刪除</button>
          </div>
        </li>
      </ul>
    </section>
    <p v-else-if="!editingId" class="empty">還沒有快速輸入。把常記的項目加進來，記帳畫面上方就會出現按鈕。</p>

    <button v-if="!editingId" class="btn primary block add" @click="open()">新增快速輸入</button>

    <form v-else class="card" @submit.prevent="submit">
      <h2 class="section-title">{{ editingId === 'new' ? '新增快速輸入' : '編輯快速輸入' }}</h2>
      <div class="form-grid">
        <label class="field wide"><span>按鈕上的名稱</span><input v-model="form.name" class="input" placeholder="例如：早餐" required /></label>
        <label class="field">
          <span>類型</span>
          <select v-model="form.type" class="input" @change="((form.category = ''), (form.subcategory = ''))">
            <option>支出</option>
            <option>收入</option>
          </select>
        </label>
        <label class="field"><span>金額（可留空）</span><input v-model.number="form.amount" class="input" type="number" inputmode="numeric" min="0" /></label>
        <label class="field">
          <span>分類</span>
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
        <label class="field">
          <span>帳戶</span>
          <select v-model="form.account" class="input">
            <option value="">不指定</option>
            <option v-for="a in store.accounts" :key="a.id">{{ a.name }}</option>
          </select>
        </label>
        <label class="field"><span>備註</span><input v-model="form.note" class="input" /></label>
      </div>
      <div class="form-actions">
        <button type="button" class="btn" :disabled="busy" @click="editingId = ''">取消</button>
        <button class="btn primary" :disabled="busy">{{ busy ? '儲存中…' : '儲存' }}</button>
      </div>
    </form>
  </div>
</template>

<style scoped>
.add {
  margin-top: 12px;
}
</style>
