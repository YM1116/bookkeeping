<script setup lang="ts">
// 帳戶選擇：外觀與操作跟「分類」的按鈕一致，只是每個按鈕帶有帳戶類型的顏色
// （現金綠、銀行藍、信用卡橘，其他類型灰），避免選錯。
import { computed } from 'vue'
import { kindKey } from '../lib/kinds'
import { useAppStore } from '../stores/app'

const selected = defineModel<string>({ required: true })
const props = defineProps<{ disabledName?: string }>()

const store = useAppStore()

// 同類型的排在一起，相同顏色的按鈕才會相鄰。
const accounts = computed(() => {
  const kinds = [...new Set(store.accounts.map((a) => a.kind))]
  return kinds.flatMap((kind) => store.accounts.filter((a) => a.kind === kind))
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
/* 未選中：類型顏色的外框加很淡的底色。選中：整顆填滿類型的顏色，跟分類選中時「填滿」的做法一致。 */
.chip.account {
  border: 1.5px solid var(--kind);
  background: color-mix(in srgb, var(--kind) 12%, var(--surface));
  color: var(--text);
}

.chip.account.active {
  background: var(--kind);
  /* 這四個底色搭配深色文字的對比都足夠；白字在綠與橘上會看不清楚。 */
  color: #0b0b0b;
  font-weight: 600;
}
</style>
