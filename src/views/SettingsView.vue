<script setup lang="ts">
// 設定畫面：連線、帳本、記錄人、同步、外觀。
import { computed, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { applyTheme, config, type Theme } from '../lib/config'
import { timeLabel } from '../lib/format'
import { install, promptInstall } from '../lib/install'
import { useAppStore } from '../stores/app'

const store = useAppStore()
const router = useRouter()

const apiUrl = ref(config.apiUrl)
const token = ref(config.token)
const connecting = ref(false)
const connectError = ref('')
const connectMessage = ref('')

const THEMES: { value: Theme; label: string }[] = [
  { value: 'system', label: '跟隨系統' },
  { value: 'light', label: '淺色' },
  { value: 'dark', label: '深色' },
]

const pendingWarning = computed(() =>
  store.pendingCount > 0 ? `還有 ${store.pendingCount} 筆紀錄沒同步到 Sheet，繼續的話這些紀錄會遺失。確定要繼續嗎？` : '',
)

async function connect() {
  connectError.value = ''
  connectMessage.value = ''
  const url = apiUrl.value.trim()
  const key = token.value.trim()
  if (!url || !key) {
    connectError.value = '請輸入 API 網址與密鑰'
    return
  }
  if (pendingWarning.value && !window.confirm(pendingWarning.value)) return
  const firstTime = !store.connected
  connecting.value = true
  try {
    await store.connect(url, key)
    connectMessage.value = `連線成功，可用帳本：${store.ledgers.map((l) => l.name).join('、')}`
    if (firstTime && !store.readOnly) await router.push({ name: 'add' })
  } catch (error) {
    connectError.value = error instanceof Error ? error.message : String(error)
  } finally {
    connecting.value = false
  }
}

async function reload() {
  const text = pendingWarning.value || '會清掉這台裝置上的快取，從 Sheet 重新下載全部資料。確定嗎？'
  if (!window.confirm(text)) return
  await store.reloadAll()
}

function setTheme(theme: Theme) {
  config.theme = theme
}
watch(() => config.theme, applyTheme)

const version = __APP_VERSION__
</script>

<template>
  <div class="page">
    <section class="card">
      <h2 class="section-title">連線</h2>
      <p v-if="!store.connected" class="small muted intro">
        第一次使用請輸入 Apps Script 的網址與你的密鑰。兩者只會存在這台裝置上。
      </p>
      <label class="field">
        <span>API 網址（結尾是 /exec）</span>
        <input v-model="apiUrl" class="input" type="url" inputmode="url" autocomplete="off" placeholder="https://script.google.com/macros/s/…/exec" />
      </label>
      <label class="field">
        <span>密鑰</span>
        <input v-model="token" class="input" type="password" autocomplete="off" />
      </label>
      <p v-if="connectError" class="small error-text" role="alert">{{ connectError }}</p>
      <p v-else-if="connectMessage" class="small ok" role="status">{{ connectMessage }}</p>
      <button class="btn primary block action" :disabled="connecting" @click="connect">
        {{ connecting ? '連線中…' : store.connected ? '重新連線' : '連線' }}
      </button>
    </section>

    <template v-if="store.connected">
      <section class="card">
        <h2 class="section-title">帳本</h2>
        <div class="chips">
          <button
            v-for="ledger in store.ledgers"
            :key="ledger.id"
            class="chip"
            :class="{ active: ledger.id === store.ledgerId }"
            @click="store.switchLedger(ledger.id)"
          >
            {{ ledger.name }}
          </button>
        </div>
        <p class="small muted hint">權限：{{ store.readOnly ? '唯讀' : '可讀寫' }}</p>
      </section>

      <section v-if="!store.readOnly" class="card">
        <h2 class="section-title">管理</h2>
        <nav class="manage">
          <RouterLink :to="{ name: 'manage-accounts' }">帳戶<span aria-hidden="true">›</span></RouterLink>
          <RouterLink :to="{ name: 'manage-categories' }">分類<span aria-hidden="true">›</span></RouterLink>
          <RouterLink :to="{ name: 'manage-templates' }">快速輸入<span aria-hidden="true">›</span></RouterLink>
          <RouterLink :to="{ name: 'manage-recurring' }">固定收支<span aria-hidden="true">›</span></RouterLink>
          <RouterLink :to="{ name: 'manage-budgets' }">預算<span aria-hidden="true">›</span></RouterLink>
        </nav>
        <p class="small muted hint">這些設定需要連線才能修改，改完會直接寫進 Sheet。</p>
      </section>

      <section class="card">
        <h2 class="section-title">記錄人</h2>
        <label class="field">
          <span>你的名字（多人共用帳本時用來分辨是誰記的）</span>
          <input v-model.trim="config.recorder" class="input" type="text" placeholder="可留空" />
        </label>
      </section>

      <section class="card">
        <h2 class="section-title">同步</h2>
        <dl class="status">
          <div>
            <dt>狀態</dt>
            <dd :class="{ 'error-text': store.syncError }">
              {{ store.syncing ? '同步中…' : store.syncError ? `失敗：${store.syncError}` : '正常' }}
            </dd>
          </div>
          <div>
            <dt>待同步</dt>
            <dd>{{ store.pendingCount }} 筆</dd>
          </div>
          <div>
            <dt>上次同步</dt>
            <dd>{{ store.lastSyncAt ? timeLabel(store.lastSyncAt) : '尚未同步' }}</dd>
          </div>
        </dl>
        <div class="buttons">
          <button class="btn" :disabled="store.syncing" @click="store.sync({ full: true })">立即同步</button>
          <button class="btn" :disabled="store.syncing" @click="reload">重新載入</button>
        </div>
        <p class="small muted hint">直接在 Sheet 上改了資料後，按「立即同步」就會更新。</p>
      </section>
    </template>

    <section v-if="!install.standalone" class="card">
      <h2 class="section-title">安裝到主畫面</h2>
      <template v-if="install.canPrompt">
        <p class="small muted intro">安裝後會有自己的圖示，全螢幕開啟，沒有網路也能記帳。</p>
        <button class="btn primary block" @click="promptInstall">安裝</button>
      </template>
      <p v-else-if="install.ios" class="small muted intro">
        請用 Safari 開啟這個頁面，點下方的「分享」按鈕，再選「加入主畫面」。
      </p>
      <p v-else class="small muted intro">
        在瀏覽器的選單裡選「安裝應用程式」或「加到主畫面」。如果已經安裝過，請直接從主畫面的圖示開啟。
      </p>
    </section>

    <section class="card">
      <h2 class="section-title">外觀</h2>
      <div class="chips">
        <button
          v-for="theme in THEMES"
          :key="theme.value"
          class="chip"
          :class="{ active: config.theme === theme.value }"
          @click="setTheme(theme.value)"
        >
          {{ theme.label }}
        </button>
      </div>
    </section>

    <p class="small muted version">版本 {{ version }}</p>
  </div>
</template>

<style scoped>
.intro {
  margin: 0 0 12px;
}

.action {
  margin-top: 14px;
}

.ok {
  color: var(--income);
}

.hint {
  margin: 10px 0 0;
}

.status {
  margin: 0;
}

.status div {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  padding: 6px 0;
}

.status dt {
  color: var(--muted);
  flex: none;
}

.status dd {
  margin: 0;
  text-align: right;
}

.buttons {
  display: flex;
  gap: 10px;
  margin-top: 10px;
}

.buttons .btn {
  flex: 1;
}

.manage {
  display: flex;
  flex-direction: column;
}

.manage a {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 46px;
  color: inherit;
  text-decoration: none;
  font-weight: 600;
}

.manage a + a {
  border-top: 1px solid var(--line);
}

.manage a span {
  color: var(--muted);
}

.version {
  margin-top: 16px;
  text-align: center;
}
</style>
