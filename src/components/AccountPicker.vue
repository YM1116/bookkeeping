<script setup lang="ts">
// 帳戶選擇：外觀與操作跟「分類」的按鈕一致，只是每個按鈕帶有帳戶類型的顏色
// （現金綠、銀行藍、信用卡橘，其他類型灰），避免選錯。
import { computed } from 'vue'
import { kindKey } from '../lib/kinds'
import { useAppStore } from '../stores/app'

const selected = defineModel<string>({ required: true })
// ledger 有給時列出那個帳本的帳戶（跨帳本轉帳用），沒給就是目前的帳本。
const props = defineProps<{ disabledName?: string; ledger?: string }>()

const store = useAppStore()

// 同類型的排在一起，相同顏色的按鈕才會相鄰。
const accounts = computed(() => {
  const list = props.ledger ? store.accountsOf(props.ledger) : store.accounts
  const kinds = [...new Set(list.map((a) => a.kind))]
  return kinds.flatMap((kind) => list.filter((a) => a.kind === kind))
})
</script>

<template>
  <div class="chips">
    <button
      v-for="account in accounts"
      :key="account.id"
      type="button"
      class="chip account"
      :class="{ active: selected === account.name }"
      :data-kind="kindKey(account.kind)"
      :title="account.kind"
      :aria-label="`${account.name}（${account.kind}）`"
      :aria-pressed="selected === account.name"
      :disabled="account.name === props.disabledName"
      @click="selected = account.name"
    >
      {{ account.name }}
    </button>
  </div>
  <p v-if="!accounts.length" class="small muted">還沒有帳戶，請到「設定 → 管理 → 帳戶」新增。</p>
</template>

<style scoped>
/* 顏色刻意調淡：用 color-mix 把類型的顏色跟底色混在一起，數字是類型顏色所佔的比例。
   未選中：淡色外框加幾乎看不出來的底色。選中：外框換成完整的顏色，底色填上柔和的同色。
   文字一律用一般的文字顏色，淺色與深色模式下對比都足夠。 */
.chip.account {
  border: 1.5px solid color-mix(in srgb, var(--kind) 45%, var(--surface));
  background: color-mix(in srgb, var(--kind) 6%, var(--surface));
  color: var(--text);
}

.chip.account.active {
  border-color: var(--kind);
  background: color-mix(in srgb, var(--kind) 32%, var(--surface));
  color: var(--text);
  font-weight: 600;
}
</style>
