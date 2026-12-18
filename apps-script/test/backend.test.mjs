// 用模擬的 Google 服務在 Node 上測試 Code.gs 的邏輯。
// 執行：npm run test:backend
import assert from 'node:assert/strict';
import test from 'node:test';
import { makeEnv } from './mock-env.mjs';

const tx = (id, extra = {}) => ({
  id, date: '2026-12-16', type: '支出', amount: 65, category: '飲食', subcategory: '早餐',
  account: '現金', toAccount: '', tags: '', note: '', recorder: 'YM', source: '手動',
  updatedAt: '2026-12-16T01:00:00.000Z', deleted: false, ...extra,
});

test('setup 建立工作表、預設資料與三把密鑰，重複執行不會重複新增', () => {
  const env = makeEnv();
  env.sandbox.setup();
  assert.deepEqual([...env.sheets.keys()].sort(),
    ['交易', '分類', '固定收支', '帳戶', '帳本', '快速輸入', '設定', '預算'].sort());
  assert.equal(env.sheets.get('帳本').length, 3);
  const accountRows = env.sheets.get('帳戶').length;
  const categoryRows = env.sheets.get('分類').length;
  assert.equal(accountRows, 1 + 6);
  env.sandbox.setup();
  assert.equal(env.sheets.get('帳戶').length, accountRows);
  assert.equal(env.sheets.get('分類').length, categoryRows);
  assert.ok(env.keyFor('擁有者密鑰') && env.keyFor('家庭編輯密鑰') && env.keyFor('家庭唯讀密鑰'));
});

test('密鑰錯誤或缺少時拒絕', () => {
  const env = makeEnv();
  env.sandbox.setup();
  assert.equal(env.call({ action: 'bootstrap' }).ok, false);
  assert.equal(env.call({ token: 'wrong', action: 'bootstrap' }).ok, false);
});

test('bootstrap：擁有者看到兩個帳本，家庭密鑰只看到家庭帳本的資料', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const owner = env.call({ token: env.keyFor('擁有者密鑰'), action: 'bootstrap' });
  assert.equal(owner.ok, true);
  assert.deepEqual(owner.data.ledgers.map((l) => l.id), ['personal', 'family']);
  assert.equal(owner.data.accounts.length, 6);

  const family = env.call({ token: env.keyFor('家庭編輯密鑰'), action: 'bootstrap' });
  assert.deepEqual(family.data.ledgers.map((l) => l.id), ['family']);
  assert.ok(family.data.accounts.length === 3);
  assert.ok(family.data.accounts.every((a) => a.ledger === 'family'));
  assert.ok(family.data.categories.every((c) => c.ledger === 'family'));
  assert.equal(family.data.role, 'edit');
});

test('push 新增與更新，pull 取回；日期經過 Sheet 轉換後仍是原字串', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');

  const created = env.call({ token, action: 'push', ledger: 'personal', changes: [tx('a1'), tx('a2', { amount: 120 })] });
  assert.deepEqual(created.data.results.map((r) => r.status), ['created', 'created']);
  assert.equal(env.sheets.get('交易').length, 3);
  assert.ok(env.sheets.get('交易')[1][2] instanceof Date, '日期欄應被 Sheet 轉成日期');

  const pulled = env.call({ token, action: 'pull', ledger: 'personal' });
  assert.equal(pulled.data.rows.length, 2);
  const a1 = pulled.data.rows.find((r) => r.id === 'a1');
  assert.equal(a1.date, '2026-12-16');
  assert.equal(a1.amount, 65);
  assert.equal(a1.deleted, false);
  assert.equal(a1.ledger, 'personal');
  assert.ok(a1.syncedAt);
  assert.ok(!('_row' in a1));

  const updated = env.call({
    token, action: 'push', ledger: 'personal',
    changes: [tx('a1', { amount: 70, updatedAt: '2026-12-16T02:00:00.000Z' })],
  });
  assert.equal(updated.data.results[0].status, 'updated');
  assert.equal(env.sheets.get('交易').length, 3, '更新不應新增列');
  const again = env.call({ token, action: 'pull', ledger: 'personal' });
  assert.equal(again.data.rows.find((r) => r.id === 'a1').amount, 70);
});

test('push：Sheet 上的版本較新時不覆蓋（stale）', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  env.call({ token, action: 'push', ledger: 'personal', changes: [tx('a1', { updatedAt: '2026-12-16T05:00:00.000Z' })] });
  const res = env.call({ token, action: 'push', ledger: 'personal', changes: [tx('a1', { amount: 1, updatedAt: '2026-12-16T03:00:00.000Z' })] });
  assert.equal(res.data.results[0].status, 'stale');
  assert.equal(env.call({ token, action: 'pull', ledger: 'personal' }).data.rows[0].amount, 65);
});

test('pull 的 since 只回傳之後同步的列，包含已刪除的', async () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  env.call({ token, action: 'push', ledger: 'personal', changes: [tx('a1')] });
  const first = env.call({ token, action: 'pull', ledger: 'personal' });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(env.call({ token, action: 'pull', ledger: 'personal', since: first.data.cursor }).data.rows.length, 0);
  env.call({ token, action: 'push', ledger: 'personal', changes: [tx('a1', { deleted: true, updatedAt: '2026-12-16T09:00:00.000Z' })] });
  const delta = env.call({ token, action: 'pull', ledger: 'personal', since: first.data.cursor });
  assert.equal(delta.data.rows.length, 1);
  assert.equal(delta.data.rows[0].deleted, true);
});

test('帳本隔離：家庭密鑰不能讀寫個人帳本，也不能用編號覆寫個人的交易', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const owner = env.keyFor('擁有者密鑰');
  const family = env.keyFor('家庭編輯密鑰');
  env.call({ token: owner, action: 'push', ledger: 'personal', changes: [tx('p1', { note: '私人' })] });
  env.call({ token: owner, action: 'push', ledger: 'family', changes: [tx('f1')] });

  assert.equal(env.call({ token: family, action: 'pull', ledger: 'personal' }).ok, false);
  assert.equal(env.call({ token: family, action: 'push', ledger: 'personal', changes: [tx('x')] }).ok, false);
  assert.equal(env.call({ token: family, action: 'saveList', ledger: 'personal', list: 'accounts', rows: [] }).ok, false);

  const familyRows = env.call({ token: family, action: 'pull', ledger: 'family' }).data.rows;
  assert.deepEqual(familyRows.map((r) => r.id), ['f1']);

  // 家庭密鑰用個人交易的編號 push 到家庭帳本：應被拒絕，個人資料不變。
  const hijack = env.call({ token: family, action: 'push', ledger: 'family', changes: [tx('p1', { note: '被改', updatedAt: '2027-01-01T00:00:00.000Z' })] });
  assert.equal(hijack.data.results[0].status, 'forbidden');
  const p1 = env.call({ token: owner, action: 'pull', ledger: 'personal' }).data.rows[0];
  assert.equal(p1.note, '私人');
  assert.equal(p1.ledger, 'personal');

  // 即使在內容裡謊報 ledger，也只會寫進請求指定且有權限的帳本。
  env.call({ token: family, action: 'push', ledger: 'family', changes: [tx('f2', { ledger: 'personal' })] });
  assert.equal(env.call({ token: owner, action: 'pull', ledger: 'personal' }).data.rows.length, 1);
});

test('唯讀密鑰可以讀，不能寫', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const ro = env.keyFor('家庭唯讀密鑰');
  assert.equal(env.call({ token: ro, action: 'bootstrap' }).data.role, 'read');
  assert.equal(env.call({ token: ro, action: 'pull', ledger: 'family' }).ok, true);
  assert.equal(env.call({ token: ro, action: 'push', ledger: 'family', changes: [tx('x')] }).ok, false);
  assert.equal(env.call({ token: ro, action: 'saveList', ledger: 'family', list: 'budgets', rows: [] }).ok, false);
});

test('saveList 只取代該帳本的列，其他帳本不動；不能用來寫交易', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  const res = env.call({
    token, action: 'saveList', ledger: 'family', list: 'budgets',
    rows: [{ category: '飲食', monthlyBudget: 8000 }, { category: '交通', monthlyBudget: 2000 }],
  });
  assert.equal(res.ok, true);
  assert.equal(res.data.rows.length, 2);
  env.call({ token, action: 'saveList', ledger: 'personal', list: 'budgets', rows: [{ category: '飲食', monthlyBudget: 5000 }] });
  env.call({ token, action: 'saveList', ledger: 'family', list: 'budgets', rows: [{ category: '飲食', monthlyBudget: 9000 }] });
  const boot = env.call({ token, action: 'bootstrap' }).data.budgets;
  assert.deepEqual(boot.map((b) => [b.ledger, b.category, b.monthlyBudget]).sort(),
    [['family', '飲食', 9000], ['personal', '飲食', 5000]].sort());
  assert.equal(env.call({ token, action: 'saveList', ledger: 'family', list: 'tx', rows: [] }).ok, false);
});

test('以 = 開頭的備註存成純文字，不會變成公式', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  env.call({ token, action: 'push', ledger: 'personal', changes: [tx('a1', { note: '=1+1' })] });
  assert.equal(env.call({ token, action: 'pull', ledger: 'personal' }).data.rows[0].note, '=1+1');
});

test('onEdit：在 Sheet 手動新增的列會補上編號與時間', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const data = env.sheets.get('交易');
  data.push(['personal', '', new Date(), '支出', 50, '飲食', '', '現金', '', '', '', '', '', '', '', '']);
  const ss = env.sandbox.SpreadsheetApp.getActiveSpreadsheet();
  env.sandbox.onEdit({ range: ss.getSheetByName('交易').getRange(2, 5) });
  assert.ok(String(data[1][1]).startsWith('uuid-'));
  assert.ok(data[1][13] && data[1][14]);
  const rows = env.call({ token: env.keyFor('擁有者密鑰'), action: 'pull', ledger: 'personal' }).data.rows;
  assert.equal(rows.length, 1);
});

// ---- 里程碑 3：改名連動、固定收支 ----

const localToday = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
const addDays = (ymd, n) => {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 5)); // 讓前後兩次寫入的時間戳記不同

test('rename 帳戶：交易、固定收支、快速輸入、帳戶清單一起更新，其他帳本不受影響', async () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  env.call({ token, action: 'push', ledger: 'personal', changes: [
    tx('a1', { account: '銀行' }),
    tx('a2', { type: '轉帳', category: '', subcategory: '', account: '現金', toAccount: '銀行' }),
    tx('a3', { account: '現金' }),
  ] });
  env.call({ token, action: 'push', ledger: 'family', changes: [tx('f1', { account: '銀行' })] });
  env.call({ token, action: 'saveList', ledger: 'personal', list: 'templates', rows: [{ id: 't1', name: '早餐', type: '支出', amount: 65, category: '飲食', subcategory: '早餐', account: '銀行', note: '', order: 1 }] });
  await tick();
  const before = env.call({ token, action: 'pull', ledger: 'personal' }).data.cursor;
  await tick();

  const res = env.call({ token, action: 'rename', ledger: 'personal', kind: 'account', from: '銀行', to: '玉山銀' });
  assert.equal(res.ok, true);
  assert.equal(res.data.changed, 2);

  const rows = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows;
  assert.equal(rows.find((r) => r.id === 'a1').account, '玉山銀');
  assert.equal(rows.find((r) => r.id === 'a2').toAccount, '玉山銀');
  assert.equal(rows.find((r) => r.id === 'a2').account, '現金');
  assert.equal(rows.find((r) => r.id === 'a1').date, '2026-12-16', '日期不能因為整列寫回而跑掉');
  // 只有被改到的列會出現在增量同步裡
  const delta = env.call({ token, action: 'pull', ledger: 'personal', since: before }).data.rows;
  assert.deepEqual(delta.map((r) => r.id).sort(), ['a1', 'a2']);

  const boot = env.call({ token, action: 'bootstrap' }).data;
  assert.deepEqual(boot.accounts.filter((a) => a.ledger === 'personal').map((a) => a.name), ['現金', '玉山銀', '信用卡']);
  assert.ok(boot.accounts.some((a) => a.ledger === 'family' && a.name === '銀行'), '家庭帳本的帳戶不應被改名');
  assert.equal(boot.templates[0].account, '玉山銀');
  assert.equal(boot.templates[0].name, '早餐', '快速輸入自己的名稱不應被動到');
  assert.equal(env.call({ token, action: 'pull', ledger: 'family' }).data.rows[0].account, '銀行');
});

test('rename 分類與子分類：只改同類型；新名稱重複時拒絕', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  env.call({ token, action: 'push', ledger: 'personal', changes: [
    tx('a1', { category: '其他', subcategory: '' }),
    tx('a2', { type: '收入', category: '其他', subcategory: '' }),
    tx('a3', { category: '飲食', subcategory: '早餐' }),
  ] });
  env.call({ token, action: 'saveList', ledger: 'personal', list: 'budgets', rows: [{ category: '其他', monthlyBudget: 1000 }] });

  assert.equal(env.call({ token, action: 'rename', ledger: 'personal', kind: 'category', type: '支出', from: '其他', to: '飲食' }).ok, false);
  assert.equal(env.call({ token, action: 'rename', ledger: 'personal', kind: 'category', type: '支出', from: '其他', to: '雜支' }).ok, true);
  let rows = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows;
  assert.equal(rows.find((r) => r.id === 'a1').category, '雜支');
  assert.equal(rows.find((r) => r.id === 'a2').category, '其他', '收入的同名分類不應被改');
  let boot = env.call({ token, action: 'bootstrap' }).data;
  assert.equal(boot.budgets[0].category, '雜支');
  assert.ok(boot.categories.some((c) => c.ledger === 'personal' && c.type === '支出' && c.category === '雜支'));
  assert.ok(boot.categories.some((c) => c.ledger === 'personal' && c.type === '收入' && c.category === '其他'));

  assert.equal(env.call({ token, action: 'rename', ledger: 'personal', kind: 'subcategory', type: '支出', category: '飲食', from: '早餐', to: '早午餐' }).ok, true);
  rows = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows;
  assert.equal(rows.find((r) => r.id === 'a3').subcategory, '早午餐');
  boot = env.call({ token, action: 'bootstrap' }).data;
  assert.ok(boot.categories.some((c) => c.ledger === 'personal' && c.category === '飲食' && c.subcategory === '早午餐'));
  assert.ok(boot.categories.some((c) => c.ledger === 'family' && c.category === '飲食' && c.subcategory === '早餐'));
});

test('rename 與 runRecurring 都受帳本與唯讀權限限制', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const family = env.keyFor('家庭編輯密鑰');
  const ro = env.keyFor('家庭唯讀密鑰');
  assert.equal(env.call({ token: family, action: 'rename', ledger: 'personal', kind: 'account', from: '銀行', to: 'X' }).ok, false);
  assert.equal(env.call({ token: ro, action: 'rename', ledger: 'family', kind: 'account', from: '銀行', to: 'X' }).ok, false);
  assert.equal(env.call({ token: family, action: 'runRecurring', ledger: 'personal' }).ok, false);
  assert.equal(env.call({ token: ro, action: 'runRecurring', ledger: 'family' }).ok, false);
  assert.equal(env.call({ token: family, action: 'runRecurring', ledger: 'family' }).ok, true);
});

test('setup 會建立每日觸發器，而且只建立一個', () => {
  const env = makeEnv();
  env.sandbox.setup();
  env.sandbox.setup();
  assert.deepEqual(env.triggers, ['runRecurringDaily']);
});

test('固定收支：補上所有到期的日期，重複執行不會重複新增', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  const today = localToday();
  const rec = (extra) => ({ id: 'r1', name: '週訂閱', type: '支出', amount: 100, category: '娛樂', subcategory: '訂閱', account: '信用卡', toAccount: '', cycle: '每週', day: null, startDate: addDays(today, -21), endDate: '', lastRun: '', enabled: true, ...extra });
  env.call({ token, action: 'saveList', ledger: 'personal', list: 'recurring', rows: [
    rec({}),
    rec({ id: 'r2', name: '停用的', enabled: false }),
    rec({ id: 'r3', name: '還沒開始', startDate: addDays(today, 3) }),
    rec({ id: 'r4', name: '已結束', startDate: addDays(today, -21), endDate: addDays(today, -10) }),
    rec({ id: 'r5', name: '轉存', type: '轉帳', category: '', subcategory: '', account: '銀行', toAccount: '現金', startDate: today }),
  ] });

  const first = env.sandbox.runRecurring();
  // r1：-21、-14、-7、0 共 4 筆；r4：-21、-14 共 2 筆；r5：今天 1 筆
  assert.equal(first.created, 7);
  assert.equal(env.sandbox.runRecurring().created, 0);

  const rows = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows;
  const r1 = rows.filter((r) => r.id.startsWith('rec-r1-')).map((r) => r.date).sort();
  assert.deepEqual(r1, [-21, -14, -7, 0].map((n) => addDays(today, n)));
  assert.ok(rows.every((r) => r.source === '固定收支' && r.ledger === 'personal'));
  const transfer = rows.find((r) => r.id.startsWith('rec-r5-'));
  assert.equal(transfer.toAccount, '現金');
  assert.equal(transfer.category, '');
  assert.equal(rows.find((r) => r.id.startsWith('rec-r1-')).note, '週訂閱');

  const boot = env.call({ token, action: 'bootstrap' }).data.recurring;
  assert.equal(boot.find((r) => r.id === 'r1').lastRun, today);
  assert.equal(boot.find((r) => r.id === 'r2').lastRun, '');
});

test('固定收支：每月的「日」超過月底時用月底；每年依開始日', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const due = env.sandbox.dueDates_;
  assert.deepEqual([...due({ cycle: '每月', day: 31, startDate: '2026-01-31', lastRun: '' }, '2026-04-30')],
    ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
  assert.deepEqual([...due({ cycle: '每月', day: 5, startDate: '2026-01-20', lastRun: '' }, '2026-03-10')],
    ['2026-02-05', '2026-03-05'], '開始日之前的日期不算');
  assert.deepEqual([...due({ cycle: '每月', day: 5, startDate: '2026-01-01', lastRun: '2026-02-05' }, '2026-04-04')],
    ['2026-03-05']);
  assert.deepEqual([...due({ cycle: '每年', day: null, startDate: '2024-02-29', lastRun: '' }, '2026-12-31')],
    ['2024-02-29', '2025-02-28', '2026-02-28']);
});

test('固定收支：只處理指定帳本時，不會動到其他帳本', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  const today = localToday();
  const row = { id: 'p1', name: '房租', type: '支出', amount: 18000, category: '居家', subcategory: '房租', account: '銀行', toAccount: '', cycle: '每月', day: Number(today.slice(8)), startDate: today, endDate: '', lastRun: '', enabled: true };
  env.call({ token, action: 'saveList', ledger: 'personal', list: 'recurring', rows: [row] });
  env.call({ token, action: 'saveList', ledger: 'family', list: 'recurring', rows: [{ ...row, id: 'f1' }] });
  const res = env.call({ token: env.keyFor('家庭編輯密鑰'), action: 'runRecurring', ledger: 'family' });
  assert.equal(res.data.created, 1);
  assert.equal(env.call({ token, action: 'pull', ledger: 'personal' }).data.rows.length, 0);
  assert.equal(env.call({ token, action: 'pull', ledger: 'family' }).data.rows.length, 1);
});

// ---- 跨帳本轉帳 ----

test('bootstrap 回報後端版本', () => {
  const env = makeEnv();
  env.sandbox.setup();
  assert.equal(env.call({ token: env.keyFor('擁有者密鑰'), action: 'bootstrap' }).data.apiVersion, 2);
});

test('setup 會替舊版的工作表補上新欄位，原有資料不變', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  env.call({ token, action: 'push', ledger: 'personal', changes: [tx('a1', { note: '舊資料' })] });
  // 模擬舊版的 Sheet：把新欄位整欄拿掉
  for (const [name, count] of [['交易', 3], ['固定收支', 2]]) {
    env.sheets.get(name).forEach((row) => row.splice(row.length - count, count));
  }
  assert.equal(env.sheets.get('交易')[0].includes('連動編號'), false);
  const broken = env.call({ token, action: 'pull', ledger: 'personal' });
  assert.equal(broken.ok, false);
  assert.match(broken.error, /缺少欄位/);

  env.sandbox.setup();
  assert.deepEqual(env.sheets.get('交易')[0].slice(-3), ['連動帳本', '連動編號', '連動帳戶']);
  assert.deepEqual(env.sheets.get('固定收支')[0].slice(-2), ['轉入帳本', '轉入分類']);
  const rows = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].note, '舊資料');
  assert.equal(rows[0].linkId, '');
  assert.equal(JSON.parse(JSON.stringify(Object.keys(JSON.parse(env.sandbox.PropertiesService.getScriptProperties().getProperty('KEYS'))))).includes(token), true, '密鑰不變');
});

test('連動欄位可以寫入與讀回', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  env.call({ token, action: 'push', ledger: 'personal', changes: [tx('out1', { category: '家用', account: '銀行', linkLedger: 'family', linkId: 'in1', linkAccount: '現金' })] });
  env.call({ token, action: 'push', ledger: 'family', changes: [tx('in1', { type: '收入', category: '成員存入', subcategory: '', account: '現金', linkLedger: 'personal', linkId: 'out1', linkAccount: '銀行' })] });
  const out = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows[0];
  assert.deepEqual([out.linkLedger, out.linkId, out.linkAccount], ['family', 'in1', '現金']);
  const familyView = env.call({ token: env.keyFor('家庭唯讀密鑰'), action: 'pull', ledger: 'family' }).data.rows[0];
  assert.deepEqual([familyView.type, familyView.linkLedger, familyView.linkId], ['收入', 'personal', 'out1']);
});

test('跨帳本的固定轉帳：兩個帳本各產生一筆並互相連動，不重複', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  const today = localToday();
  const item = { id: 'c1', name: '每月家用', type: '轉帳', amount: 10000, category: '居家', subcategory: '', account: '銀行', toAccount: '現金', cycle: '每月', day: Number(today.slice(8)), startDate: today, endDate: '', lastRun: '', enabled: true, toLedger: 'family', toCategory: '成員存入' };
  assert.equal(env.call({ token, action: 'saveList', ledger: 'personal', list: 'recurring', rows: [item] }).ok, true);

  assert.equal(env.sandbox.runRecurring().created, 2);
  assert.equal(env.sandbox.runRecurring().created, 0);
  const out = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows;
  const inn = env.call({ token, action: 'pull', ledger: 'family' }).data.rows;
  assert.equal(out.length, 1);
  assert.equal(inn.length, 1);
  assert.deepEqual([out[0].type, out[0].category, out[0].account, out[0].amount], ['支出', '居家', '銀行', 10000]);
  assert.deepEqual([inn[0].type, inn[0].category, inn[0].account, inn[0].amount], ['收入', '成員存入', '現金', 10000]);
  assert.deepEqual([out[0].linkLedger, out[0].linkId, out[0].linkAccount], ['family', inn[0].id, '現金']);
  assert.deepEqual([inn[0].linkLedger, inn[0].linkId, inn[0].linkAccount], ['personal', out[0].id, '銀行']);
  assert.equal(out[0].date, today);
});

test('跨帳本的固定轉帳受權限限制：家庭密鑰不能設定或觸發寫進個人帳本', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const owner = env.keyFor('擁有者密鑰');
  const family = env.keyFor('家庭編輯密鑰');
  const today = localToday();
  const item = { id: 'x1', name: '反向', type: '轉帳', amount: 500, category: '其他', subcategory: '', account: '現金', toAccount: '銀行', cycle: '每月', day: Number(today.slice(8)), startDate: today, endDate: '', lastRun: '', enabled: true, toLedger: 'personal', toCategory: '' };

  // 家庭密鑰不能儲存「轉入個人帳本」的固定收支
  const refused = env.call({ token: family, action: 'saveList', ledger: 'family', list: 'recurring', rows: [item] });
  assert.equal(refused.ok, false);
  assert.equal(env.call({ token: owner, action: 'bootstrap' }).data.recurring.length, 0);

  // 擁有者設定後，家庭密鑰按「立即產生」也不會寫進個人帳本
  assert.equal(env.call({ token: owner, action: 'saveList', ledger: 'family', list: 'recurring', rows: [item] }).ok, true);
  assert.equal(env.call({ token: family, action: 'runRecurring', ledger: 'family' }).data.created, 0);
  assert.equal(env.call({ token: owner, action: 'pull', ledger: 'personal' }).data.rows.length, 0);
  // 由擁有者或每日觸發器執行才會產生
  assert.equal(env.call({ token: owner, action: 'runRecurring', ledger: 'family' }).data.created, 2);
  const personal = env.call({ token: owner, action: 'pull', ledger: 'personal' }).data.rows;
  assert.deepEqual([personal[0].type, personal[0].category, personal[0].account], ['收入', '成員存入', '銀行']);
});

test('同帳本的固定轉帳維持原本的行為', () => {
  const env = makeEnv();
  env.sandbox.setup();
  const token = env.keyFor('擁有者密鑰');
  const today = localToday();
  env.call({ token, action: 'saveList', ledger: 'personal', list: 'recurring', rows: [{ id: 's1', name: '提款', type: '轉帳', amount: 3000, category: '', subcategory: '', account: '銀行', toAccount: '現金', cycle: '每月', day: Number(today.slice(8)), startDate: today, endDate: '', lastRun: '', enabled: true, toLedger: '', toCategory: '' }] });
  assert.equal(env.sandbox.runRecurring().created, 1);
  const row = env.call({ token, action: 'pull', ledger: 'personal' }).data.rows[0];
  assert.deepEqual([row.type, row.toAccount, row.linkId], ['轉帳', '現金', '']);
});
