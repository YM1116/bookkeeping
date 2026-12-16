<script setup lang="ts">
// 外框：上方的帳本切換與同步狀態、中間的畫面（RouterView）、底部導覽列。
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { useAppStore } from './stores/app'

const store = useAppStore()
const route = useRoute()
const ledgerMenuOpen = ref(false)
const online = ref(navigator.onLine)

const syncLabel = computed(() => {
  if (!store.connected) return '未連線'
  if (store.syncing) return '同步中…'
  // 離線不是錯誤：紀錄會先留在裝置上，連上網路後自動補送。
  if (!online.value) return store.pendingCount > 0 ? `離線・${store.pendingCount} 筆待同步` : '離線'
  if (store.syncError) return '同步失敗'
  if (store.pendingCount > 0) return `${store.pendingCount} 筆待同步`
  return '已同步'
})

const syncState = computed(() => {
  if (!online.value) return 'busy'
  if (store.syncError) return 'error'
  if (store.syncing || store.pendingCount > 0) return 'busy'
  return 'ok'
})

async function chooseLedger(id: string) {
  ledgerMenuOpen.value = false
  await store.switchLedger(id)
}

// 回到 App 或網路恢復時自動同步。
function syncWhenVisible() {
  if (document.visibilityState === 'visible') void store.sync()
}
function syncWhenOnline() {
  online.value = true
  void store.sync()
}
function markOffline() {
  online.value = false
}

onMounted(() => {
  void store.init()
  document.addEventListener('visibilitychange', syncWhenVisible)
  window.addEventListener('online', syncWhenOnline)
  window.addEventListener('offline', markOffline)
})
onUnmounted(() => {
  document.removeEventListener('visibilitychange', syncWhenVisible)
  window.removeEventListener('online', syncWhenOnline)
  window.removeEventListener('offline', markOffline)
})

const tabs = [
  { to: '/', label: '記帳', icon: 'M12 5v14M5 12h14' },
  { to: '/records', label: '紀錄', icon: 'M6 7h12M6 12h12M6 17h8' },
  { to: '/stats', label: '統計', icon: 'M6 19V11M12 19V5M18 19v-6' },
  { to: '/accounts', label: '帳戶', icon: 'M4 8h16v10H4zM4 11h16M15 15h2' },
  { to: '/settings', label: '設定', icon: 'M5 7h14M5 12h14M5 17h14M9 5v4M15 10v4M11 15v4' },
]
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <button
        class="ledger-btn"
        :disabled="store.ledgers.length < 2"
        :aria-expanded="ledgerMenuOpen"
        @click="ledgerMenuOpen = !ledgerMenuOpen"
      >
        <span>{{ store.currentLedger?.name ?? '記帳' }}</span>
        <svg v-if="store.ledgers.length > 1" viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
          <path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
      </button>
      <button class="sync-pill" :data-state="syncState" :disabled="!store.connected" @click="store.sync({ full: true })">
        <span class="dot" aria-hidden="true"></span>{{ syncLabel }}
      </button>
    </header>

    <div v-if="ledgerMenuOpen" class="ledger-menu">
      <button
        v-for="ledger in store.ledgers"
        :key="ledger.id"
        :class="{ active: ledger.id === store.ledgerId }"
        @click="chooseLedger(ledger.id)"
      >
        {{ ledger.name }}
      </button>
    </div>

    <main class="content" @click="ledgerMenuOpen = false">
      <RouterView v-if="store.ready" />
      <p v-else class="empty">載入中…</p>
    </main>

    <nav class="tabbar" aria-label="主選單">
      <RouterLink
        v-for="tab in tabs"
        :key="tab.to"
        :to="tab.to"
        class="tab"
        :class="{ current: tab.to === '/settings' && route.path.startsWith('/manage') }"
      >
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
          <path :d="tab.icon" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        <span>{{ tab.label }}</span>
      </RouterLink>
    </nav>
  </div>
</template>

<style scoped>
.shell {
  max-width: 640px;
  margin: 0 auto;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(env(safe-area-inset-top) + 8px) 14px 8px;
  background: var(--bg);
  border-bottom: 1px solid var(--line);
}

.ledger-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 40px;
  font-size: 1.15rem;
  font-weight: 700;
}

.ledger-btn:disabled {
  opacity: 1;
}

.sync-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  background: var(--surface-2);
  font-size: 0.82rem;
  color: var(--muted);
}

.sync-pill .dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--income);
}

.sync-pill[data-state='busy'] .dot {
  background: var(--transfer);
}

.sync-pill[data-state='error'] .dot {
  background: var(--danger);
}

.sync-pill[data-state='error'] {
  color: var(--danger);
}

.ledger-menu {
  position: sticky;
  top: calc(env(safe-area-inset-top) + 57px);
  z-index: 9;
  display: flex;
  gap: 8px;
  padding: 10px 14px;
  background: var(--surface);
  border-bottom: 1px solid var(--line);
}

.ledger-menu button {
  min-height: 40px;
  padding: 0 16px;
  border-radius: 999px;
  border: 1px solid var(--line);
}

.ledger-menu button.active {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-text);
  font-weight: 600;
}

.content {
  flex: 1;
  padding-bottom: calc(var(--tabbar-h) + env(safe-area-inset-bottom));
}

.tabbar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 10;
  display: flex;
  max-width: 640px;
  margin: 0 auto;
  height: calc(var(--tabbar-h) + env(safe-area-inset-bottom));
  padding-bottom: env(safe-area-inset-bottom);
  background: var(--surface);
  border-top: 1px solid var(--line);
}

.tab {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  font-size: 0.72rem;
  color: var(--muted);
  text-decoration: none;
}

.tab.router-link-exact-active,
.tab.current {
  color: var(--accent);
  font-weight: 600;
}
</style>
