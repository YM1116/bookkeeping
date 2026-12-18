<script setup lang="ts">
// 帳戶選擇：依類型（現金、銀行、信用卡…）分列，每種類型一個顏色，避免選錯。
// 顏色不是唯一的線索：每一列前面有類型名稱，選中的帳戶另外有勾號與粗體。
import { computed } from 'vue'
import { kindKey } from '../lib/kinds'
import { useAppStore } from '../stores/app'

const selected = defineModel<string>({ required: true })
const props = defineProps<{ disabledName?: string }>()

const store = useAppStore()

const groups = computed(() => {
  const kinds = [...new Set(store.accounts.map((a) => a.kind))]
  return kinds.map((kind) => ({ kind, key: kindKey(kind), accounts: store.accounts.filter((a) => a.kind === kind) }))
})
</script>

<template>
  <div class="picker">
    <div v-for="group in groups" :key="group.kind" class="kind-row" :data-kind="group.key">
      <span class="kind-label"><i class="dot" aria-hidden="true"></i>{{ group.kind }}</span>
      <div class="chips">
        <button
          v-for="account in group.accounts"
          :key="account.id"
          type="button"
          class="chip account"
          :class="{ active: selected === account.name }"
          :aria-pressed="selected === account.name"
          :disabled="account.name === props.disabledName"
          @click="selected = account.name"
        >
          <span v-if="selected === account.name" aria-hidden="true">✓ </span>{{ account.name }}
        </button>
      </div>
    </div>
    <p v-if="!groups.length" class="small muted">還沒有帳戶，請到「設定 → 管理 → 帳戶」新增。</p>
  </div>
</template>

<style scoped>
.kind-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.kind-row + .kind-row {
  margin-top: 8px;
}

.kind-label {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: 5.9em;
  white-space: nowrap;
  min-height: 38px;
  font-size: 0.82rem;
  font-weight: 600;
}

.chips {
  flex: 1;
}

/* 未選中：外框帶一點類型的顏色。選中：粗外框加淡底色。文字一律維持原本的文字顏色，確保對比。 */
.chip.account {
  border: 1.5px solid color-mix(in srgb, var(--kind) 60%, var(--line));
  background: var(--surface);
  color: var(--text);
}

.chip.account.active {
  border: 2px solid var(--kind);
  background: color-mix(in srgb, var(--kind) 22%, var(--surface));
  color: var(--text);
  font-weight: 700;
}
</style>
