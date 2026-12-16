<script setup lang="ts">
import { useAppStore } from '../stores/app'

const store = useAppStore()
</script>

<template>
  <div class="page">
    <ul v-if="store.accounts.length" class="card list">
      <li v-for="account in store.accounts" :key="account.id">
        <span>{{ account.name }}</span>
        <span class="small muted">{{ account.kind }}</span>
      </li>
    </ul>
    <p class="empty">帳戶餘額與轉帳總覽在里程碑 2 提供。轉帳現在已經可以在「記帳」畫面記錄。</p>
  </div>
</template>

<style scoped>
.list {
  list-style: none;
  margin: 0;
  padding: 0 14px;
}

.list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  min-height: 48px;
}

.list li + li {
  border-top: 1px solid var(--line);
}
</style>
