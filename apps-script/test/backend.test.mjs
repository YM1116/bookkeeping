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
