# 記帳 App

個人與家庭記帳的 PWA。前端是 Vue 3，後端是綁在 Google Sheet 上的 Apps Script，資料存在使用者自己的 Sheet。

## 先讀這些

- `docs/SPEC.md`：第一階段規格（架構、Sheet 欄位、API、畫面、同步規則）。**規格是唯一依據**，需求有變動先改規格再改程式。
- `docs/FEATURES.md`：功能清單與各項目的階段。
- `README.md`：部署步驟與測試清單。

## 結構

- `apps-script/Code.gs`：後端全部程式。使用者要手動貼到 Apps Script 編輯器並重新部署，所以改了這個檔案一定要在回覆中提醒。
- `apps-script/test/`：`mock-env.mjs` 模擬 Google 服務；`backend.test.mjs` 是後端測試；`mock-server.mjs` 是本機模擬 API。
- `src/lib/`：`types.ts`（對應 Sheet 欄位）、`api.ts`、`db.ts`（IndexedDB）、`config.ts`（localStorage 裡的連線設定）、`calc.ts`、`format.ts`、`install.ts`（安裝到主畫面的狀態）。
- `src/stores/app.ts`：全部狀態與同步邏輯。
- `src/lib/stats.ts`：統計用的純函式（加總、分類排行、趨勢、期間比較、帳戶餘額）。
- `src/components/`：`MonthBar.vue`（月份切換）、`TrendChart.vue`（每月收支長條圖）、`AccountPicker.vue`（依類型上色的帳戶按鈕，樣式與分類按鈕一致，不列出類型名稱、不加勾號）。帳戶類型的顏色定義在 `styles.css` 的 `--kind-*`，對應關係在 `src/lib/kinds.ts`；只有現金、銀行、信用卡有專屬顏色，不要再加第四種色相（會有兩色難以分辨）。
- `src/composables/`：`useBusy.ts`（管理畫面共用的執行中／錯誤狀態）、`useCategoryOptions.ts`（分類與子分類選項）。
- `src/views/`：五個主畫面；`src/views/manage/` 是設定底下的五個管理畫面（帳戶、分類、快速輸入、固定收支、預算）。

## 指令

- `npm run dev`：開發伺服器
- `npm run mock`：本機模擬 API（搭配 dev 使用，會印出網址與三把密鑰）
- `npm run test:backend`：後端測試
- `npm run build`：型別檢查加建置（提交前必須通過）

## 必須遵守

- 儲存庫是公開的：**不可以把 API 網址、密鑰或任何個人資料寫進程式碼或文件**。連線設定只存在裝置的 localStorage。
- 本機優先：交易只讀寫 IndexedDB，由 `stores/app.ts` 的 `sync()` 在背景同步。清單（帳戶、分類等）的修改需要連線，走 store 的 `saveList`、`rename`、`runRecurringNow`。元件一律透過 store，不要直接呼叫 API。
- 帳本隔離由 Apps Script 依密鑰執行。改到 `Code.gs` 的權限或讀寫邏輯時，要在 `backend.test.mjs` 補上對應測試。
- Sheet 欄位用中文標題、程式用鍵名。新增欄位要同時改 `Code.gs` 的 `SHEETS`、`src/lib/types.ts` 與 `docs/SPEC.md`。
- 交易裡的帳戶與分類存的是名稱（方便在 Sheet 上做樞紐分析），不是編號。
- 跨帳本轉帳是兩筆互相連動的交易（見 SPEC 的「跨帳本轉帳」）。修改交易的儲存或刪除邏輯時，要顧到 `stores/app.ts` 的 `propagateLink` 與 `lockedByLink`；後端新增需要前端配合的功能時，把 `Code.gs` 的 `API_VERSION` 加一，前端依版本決定要不要顯示。
- 介面文字、註解、提交訊息都用繁體中文（台灣用語）。
- 使用者正在學 Vue：在關鍵的寫法旁加上說明「為什麼這樣寫」的註解，並在回覆中解釋。
- 每次完成一個里程碑，在回覆附上使用者要在手機上驗證的測試清單。
- 圖表不使用套件，用 HTML／CSS 自製。顏色用 `styles.css` 的 `--series-income`（藍）與 `--series-expense`（橘），這組已通過色盲安全檢查；每張圖都要有圖例與可展開的數字表格。

## 里程碑

1. 專案骨架、Apps Script、記帳與紀錄畫面、同步（已完成）
2. 帳戶餘額、轉帳總覽、統計與期間比較、紀錄的月曆檢視與進階篩選（已完成）
3. 固定收支、預算、分類／帳戶／快速輸入的管理畫面，帳戶依類型分組，改名連動更新（已完成）
4. 安裝提示、離線狀態顯示、改名加速、記住上次的帳戶（已完成）

第一階段到此完成。之後的需求先記進 `docs/FEATURES.md` 與 `docs/SPEC.md`，再實作。
