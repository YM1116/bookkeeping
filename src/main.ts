import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { registerSW } from 'virtual:pwa-register'
import App from './App.vue'
import { router } from './router'
import { applyTheme, config } from './lib/config'
import './lib/install' // 要盡早載入，才接得到瀏覽器的安裝事件
import './styles.css'

applyTheme(config.theme)
registerSW({ immediate: true }) // Service Worker：讓 App 可以安裝、離線也打得開

createApp(App).use(createPinia()).use(router).mount('#app')
