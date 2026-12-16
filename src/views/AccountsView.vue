<script setup lang="ts">
// 帳戶畫面：各帳戶餘額、總計、最近的轉帳。
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { dayLabel, money, moneySigned } from '../lib/format'
import { accountBalances } from '../lib/stats'
import { useAppStore } from '../stores/app'

const store = useAppStore()
const router = useRouter()

// 餘額不存在 Sheet 上，而是每次用「初始餘額＋所有交易」算出來。
const balances = computed(() => accountBalances(store.accounts, store.txs))
const total = computed(() => [...balances.value.values()].reduce((sum, value) => sum + value, 0))
const transfers = computed(() => store.txs.filter((tx) => tx.type === '轉帳').slice(0, 10))
</script>

<template>
  <div class="page">
    <div class="card total">
      <span class="small muted">全部帳戶合計</span>
      <strong>{{ moneySigned(total) }}</strong>
    </div>

    <ul class="card list">
      <li v-for="account in store.accounts" :key="account.id">
        <button class="row" @click="router.push({ name: 'records', query: { account: account.name } })">
          <span class="text">
            <span class="name">{{ account.name }}</span>
            <span class="small muted">{{ account.kind }}</span>
          </span>
          <span class="num balance" :class="{ negative: (balances.get(account.name) ?? 0) < 0 }">
            {{ moneySigned(balances.get(account.name) ?? 0) }}
          </span>
        </button>
      </li>
    </ul>
    <p v-if="!store.accounts.length" class="empty">還沒有帳戶，請先同步或到 Sheet 的「帳戶」工作表新增。</p>
    <p class="small muted hint">
      餘額＝初始餘額＋收入−支出−轉出＋轉入。初始餘額請在 Sheet 的「帳戶」工作表填寫，填完按右上角同步。點帳戶可以看它的紀錄。
    </p>

    <button v-if="!store.readOnly" class="btn primary block" @click="router.push({ name: 'add', query: { type: '轉帳' } })">
      記一筆轉帳
    </button>

    <section v-if="transfers.length" class="transfers">
      <h2 class="section-title">最近的轉帳</h2>
      <ul class="card list">
        <li v-for="tx in transfers" :key="tx.id" class="row static">
          <span class="text">
            <span class="name">{{ tx.account }} → {{ tx.toAccount }}</span>
            <span class="small muted">{{ dayLabel(tx.date) }}{{ tx.note ? `　${tx.note}` : '' }}</span>
          </span>
          <span class="num balance">{{ money(tx.amount) }}</span>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.total {
  display: flex;
  flex-direction: column;
  margin-bottom: 12px;
}

.total strong {
  font-size: 1.9rem;
  line-height: 1.2;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow: hidden;
}

.list li + li {
  border-top: 1px solid var(--line);
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 56px;
  padding: 8px 14px;
  text-align: left;
}

.text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.name {
  font-weight: 600;
}

.balance {
  flex: none;
  font-weight: 700;
}

.balance.negative {
  color: var(--expense);
}

.hint {
  margin: 10px 4px 14px;
}

.transfers {
  margin-top: 20px;
}
</style>
