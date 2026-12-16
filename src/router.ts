import { createRouter, createWebHashHistory } from 'vue-router'
import { config } from './lib/config'
import AddView from './views/AddView.vue'
import RecordsView from './views/RecordsView.vue'
import StatsView from './views/StatsView.vue'
import AccountsView from './views/AccountsView.vue'
import SettingsView from './views/SettingsView.vue'

// hash 模式（網址長得像 /#/records）：放在 GitHub Pages 這種靜態空間不需要額外設定。
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', name: 'add', component: AddView },
    { path: '/edit/:id', name: 'edit', component: AddView, props: true },
    { path: '/records', name: 'records', component: RecordsView },
    { path: '/stats', name: 'stats', component: StatsView },
    { path: '/accounts', name: 'accounts', component: AccountsView },
    { path: '/settings', name: 'settings', component: SettingsView },
    // 管理畫面用到時才載入（動態 import），不會拖慢 App 一開始的啟動。
    { path: '/manage/accounts', name: 'manage-accounts', component: () => import('./views/manage/ManageAccountsView.vue') },
    { path: '/manage/categories', name: 'manage-categories', component: () => import('./views/manage/ManageCategoriesView.vue') },
    { path: '/manage/templates', name: 'manage-templates', component: () => import('./views/manage/ManageTemplatesView.vue') },
    { path: '/manage/recurring', name: 'manage-recurring', component: () => import('./views/manage/ManageRecurringView.vue') },
    { path: '/manage/budgets', name: 'manage-budgets', component: () => import('./views/manage/ManageBudgetsView.vue') },
  ],
})

// 還沒設定連線時，一律先到設定畫面。
router.beforeEach((to) => {
  if (to.name !== 'settings' && !(config.apiUrl && config.token)) return { name: 'settings' }
  return true
})
