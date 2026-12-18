/**
 * 記帳 App 後端（Google Apps Script，綁定在試算表上）
 *
 * 第一次使用：在編輯器執行 setup()，再執行 showKeys() 查看密鑰，
 * 然後「部署 → 新增部署作業 → 網頁應用程式」（執行身分：我；存取權：所有人）。
 * 完整步驟見 README.md。
 *
 * 規格見 docs/SPEC.md。所有請求都是 POST，內容為 JSON 字串：
 *   { token, action, ...參數 }  →  { ok, data, serverTime } 或 { ok:false, error }
 *
 * 更新這個檔案後：貼上新內容並儲存，再執行一次 setup()（會補上新的觸發器，不會動到資料），
 * 然後「部署 → 管理部署作業 → 編輯 → 新版本」。
 */

// ---------------------------------------------------------------------------
// 工作表定義：[標題, 鍵名]。程式用標題找欄位，所以欄位順序可以在 Sheet 上調整，
// 也可以自己在右邊加欄位（程式不會動到不認識的欄）。
// ---------------------------------------------------------------------------
var SHEETS = {
  ledgers: {
    name: '帳本',
    cols: [['編號', 'id'], ['名稱', 'name'], ['排序', 'order']]
  },
  tx: {
    name: '交易',
    cols: [
      ['帳本', 'ledger'], ['編號', 'id'], ['日期', 'date'], ['類型', 'type'],
      ['金額', 'amount'], ['分類', 'category'], ['子分類', 'subcategory'],
      ['帳戶', 'account'], ['轉入帳戶', 'toAccount'], ['標籤', 'tags'],
      ['備註', 'note'], ['記錄人', 'recorder'], ['來源', 'source'],
      ['更新時間', 'updatedAt'], ['同步時間', 'syncedAt'], ['已刪除', 'deleted'],
      // 跨帳本轉帳：這一列與另一個帳本的某一列互相連動（對方的帳本、編號、帳戶名稱）。
      ['連動帳本', 'linkLedger'], ['連動編號', 'linkId'], ['連動帳戶', 'linkAccount']
    ]
  },
  accounts: {
    name: '帳戶',
    cols: [
      ['帳本', 'ledger'], ['編號', 'id'], ['名稱', 'name'], ['類型', 'kind'],
      ['初始餘額', 'openingBalance'], ['排序', 'order'], ['停用', 'archived']
    ]
  },
  categories: {
    name: '分類',
    cols: [
      ['帳本', 'ledger'], ['編號', 'id'], ['類型', 'type'], ['分類', 'category'],
      ['子分類', 'subcategory'], ['排序', 'order'], ['停用', 'archived']
    ]
  },
  recurring: {
    name: '固定收支',
    cols: [
      ['帳本', 'ledger'], ['編號', 'id'], ['名稱', 'name'], ['類型', 'type'],
      ['金額', 'amount'], ['分類', 'category'], ['子分類', 'subcategory'],
      ['帳戶', 'account'], ['轉入帳戶', 'toAccount'], ['週期', 'cycle'],
      ['日', 'day'], ['開始日', 'startDate'], ['結束日', 'endDate'],
      ['上次產生日', 'lastRun'], ['啟用', 'enabled'],
      // 跨帳本的固定轉帳：轉入另一個帳本的帳戶，並在那邊記成收入。
      ['轉入帳本', 'toLedger'], ['轉入分類', 'toCategory']
    ]
  },
  templates: {
    name: '快速輸入',
    cols: [
      ['帳本', 'ledger'], ['編號', 'id'], ['名稱', 'name'], ['類型', 'type'],
      ['金額', 'amount'], ['分類', 'category'], ['子分類', 'subcategory'],
      ['帳戶', 'account'], ['備註', 'note'], ['排序', 'order']
    ]
  },
  budgets: {
    name: '預算',
    cols: [['帳本', 'ledger'], ['分類', 'category'], ['每月預算', 'monthlyBudget']]
  },
  settings: {
    name: '設定',
    cols: [['帳本', 'ledger'], ['項目', 'key'], ['值', 'value']]
  }
};

// 欄位型別：決定從 Sheet 讀出來後怎麼轉成 JSON。
var DATE_KEYS = ['date', 'startDate', 'endDate', 'lastRun'];
var TIME_KEYS = ['updatedAt', 'syncedAt'];
var BOOL_KEYS = ['deleted', 'archived', 'enabled'];
var NUM_KEYS = ['amount', 'order', 'openingBalance', 'monthlyBudget', 'day'];

// saveList 允許整批儲存的清單（交易不在內，交易只能走 push）。
// 後端的版本。前端依這個數字決定要不要顯示需要新後端的功能（2：跨帳本轉帳）。
var API_VERSION = 2;

var SAVABLE_LISTS = ['accounts', 'categories', 'recurring', 'templates', 'budgets', 'settings'];

// ---------------------------------------------------------------------------
// Web App 進入點
// ---------------------------------------------------------------------------
function doPost(e) {
  var out;
  try {
    var req = JSON.parse(e.postData.contents);
    var key = auth_(req.token);
    out = { ok: true, data: handle_(req, key), serverTime: new Date().toISOString() };
  } catch (err) {
    out = { ok: false, error: String((err && err.message) || err) };
  }
  return ContentService.createTextOutput(JSON.stringify(out))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return ContentService.createTextOutput('記帳 API 運作中。請由 App 以 POST 呼叫。');
}

function handle_(req, key) {
  switch (req.action) {
    case 'bootstrap': return bootstrap_(key);
    case 'pull': return pull_(req, key);
    case 'push': return push_(req, key);
    case 'saveList': return saveList_(req, key);
    case 'rename': return rename_(req, key);
    case 'runRecurring':
      requireEdit_(key);
      requireLedger_(key, req.ledger);
      return runRecurring(req.ledger, key);
    default: throw new Error('未知的動作：' + req.action);
  }
}

// ---------------------------------------------------------------------------
// 密鑰與權限
// 指令碼屬性 KEYS 是一段 JSON：{ "<密鑰>": { label, ledgers: ["*"] 或 ["family"], role: "edit"|"read" } }
// ---------------------------------------------------------------------------
function loadKeys_() {
  var raw = PropertiesService.getScriptProperties().getProperty('KEYS');
  return raw ? JSON.parse(raw) : {};
}

function auth_(token) {
  var key = token ? loadKeys_()[token] : null;
  if (!key) throw new Error('密鑰不正確');
  return key;
}

function canAccess_(key, ledger) {
  return key.ledgers.indexOf('*') >= 0 || key.ledgers.indexOf(ledger) >= 0;
}

function requireLedger_(key, ledger) {
  if (!ledger) throw new Error('缺少 ledger 參數');
  if (!canAccess_(key, ledger)) throw new Error('這把密鑰不能存取帳本：' + ledger);
}

function requireEdit_(key) {
  if (key.role !== 'edit') throw new Error('這把密鑰是唯讀的');
}

// ---------------------------------------------------------------------------
// 動作
// ---------------------------------------------------------------------------

/** 回傳這把密鑰可用的帳本，以及這些帳本的帳戶、分類等清單。 */
function bootstrap_(key) {
  var ledgers = readTable_(SHEETS.ledgers).rows
    .filter(function (l) { return canAccess_(key, l.id); })
    .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  var data = { apiVersion: API_VERSION, role: key.role, ledgers: ledgers.map(strip_) };
  SAVABLE_LISTS.forEach(function (list) {
    data[list] = readTable_(SHEETS[list]).rows
      .filter(function (r) { return canAccess_(key, r.ledger); })
      .map(strip_);
  });
  return data;
}

/** 回傳指定帳本中，同步時間晚於 since 的交易（包含已刪除的，App 才知道要刪）。 */
function pull_(req, key) {
  requireLedger_(key, req.ledger);
  // 先記下時間再讀資料：讀取期間才寫入的列，下次 pull 仍然拿得到。
  var cursor = new Date().toISOString();
  var since = req.since || '';
  var rows = readTable_(SHEETS.tx).rows.filter(function (r) {
    return r.ledger === req.ledger && (!since || r.syncedAt > since);
  }).map(strip_);
  return { rows: rows, cursor: cursor };
}

/** 新增或更新交易。依編號比對；Sheet 上的版本比較新時不覆蓋。 */
function push_(req, key) {
  requireEdit_(key);
  requireLedger_(key, req.ledger);
  var changes = req.changes || [];
  if (!changes.length) return { results: [] };

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var def = SHEETS.tx;
    var table = readTable_(def);
    var sh = table.sheet;
    var byId = {};
    table.rows.forEach(function (r) { byId[r.id] = r; });

    var now = new Date().toISOString();
    var width = table.header.length;
    var appended = [];
    var results = [];

    changes.forEach(function (c) {
      if (!c || !c.id) { results.push({ id: c && c.id, status: 'invalid' }); return; }
      var existing = byId[c.id];
      if (existing && existing._pending) {
        // 同一批裡同一個編號出現兩次：只採用第一筆。
        results.push({ id: c.id, status: 'duplicate' });
        return;
      }
      if (existing && existing.ledger !== req.ledger) {
        // 編號屬於別的帳本：不允許跨帳本覆寫。
        results.push({ id: c.id, status: 'forbidden' });
        return;
      }
      if (existing && existing.updatedAt && c.updatedAt && existing.updatedAt > c.updatedAt) {
        results.push({ id: c.id, status: 'stale' });
        return;
      }
      var record = {};
      def.cols.forEach(function (col) { record[col[1]] = c[col[1]]; });
      record.ledger = req.ledger;
      record.syncedAt = now;
      record.deleted = c.deleted === true;

      if (existing) {
        var range = sh.getRange(existing._row, 1, 1, width);
        var current = range.getValues()[0];
        range.setValues([toRow_(def, table.colIndex, record, current)]);
        results.push({ id: c.id, status: 'updated' });
      } else {
        var blank = [];
        for (var i = 0; i < width; i++) blank.push('');
        appended.push(toRow_(def, table.colIndex, record, blank));
        byId[c.id] = { ledger: req.ledger, updatedAt: c.updatedAt, _pending: true };
        results.push({ id: c.id, status: 'created' });
      }
    });

    if (appended.length) {
      sh.getRange(sh.getLastRow() + 1, 1, appended.length, width).setValues(appended);
    }
    return { results: results };
  } finally {
    lock.releaseLock();
  }
}

/** 以傳入的 rows 取代指定帳本在某張清單中的全部內容（其他帳本的列不動）。 */
function saveList_(req, key) {
  requireEdit_(key);
  requireLedger_(key, req.ledger);
  if (SAVABLE_LISTS.indexOf(req.list) < 0) throw new Error('不能儲存的清單：' + req.list);
  var def = SHEETS[req.list];
  var rows = req.rows || [];
  if (req.list === 'recurring') {
    // 跨帳本的固定轉帳會寫進另一個帳本，所以這把密鑰必須對那個帳本也有讀寫權限。
    rows.forEach(function (r) {
      if (r.toLedger) requireLedger_(key, r.toLedger);
    });
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var table = readTable_(def);
    var sh = table.sheet;
    var width = table.header.length;
    var ledgerCol = table.colIndex.ledger;

    var kept = table.values.slice(1).filter(function (v) {
      return !isBlankRow_(v) && String(v[ledgerCol]) !== req.ledger;
    });
    var added = rows.map(function (r) {
      var blank = [];
      for (var i = 0; i < width; i++) blank.push('');
      var record = {};
      def.cols.forEach(function (col) { record[col[1]] = r[col[1]]; });
      record.ledger = req.ledger;
      return toRow_(def, table.colIndex, record, blank);
    });
    var all = kept.concat(added);

    var last = sh.getLastRow();
    if (last > 1) sh.getRange(2, 1, last - 1, width).clearContent();
    if (all.length) sh.getRange(2, 1, all.length, width).setValues(all);

    return {
      rows: readTable_(def).rows
        .filter(function (r) { return r.ledger === req.ledger; })
        .map(strip_)
    };
  } finally {
    lock.releaseLock();
  }
}

/**
 * 改名並連動更新：帳戶、分類或子分類改名時，把該帳本的交易、固定收支、快速輸入、預算裡的舊名稱一起換掉。
 * 參數：kind（account｜category｜subcategory）、from、to；分類與子分類要帶 type（支出｜收入），子分類再帶 category。
 */
function rename_(req, key) {
  requireEdit_(key);
  requireLedger_(key, req.ledger);
  var kind = req.kind;
  var from = String(req.from || '').trim();
  var to = String(req.to || '').trim();
  if (['account', 'category', 'subcategory'].indexOf(kind) < 0) throw new Error('不支援的改名種類：' + kind);
  if (!from || !to) throw new Error('缺少原名稱或新名稱');
  if (kind !== 'account' && ['支出', '收入'].indexOf(req.type) < 0) throw new Error('缺少 type 參數');
  if (kind === 'subcategory' && !req.category) throw new Error('缺少 category 參數');
  if (from === to) return { changed: 0 };

  var ledger = req.ledger;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    // 新名稱不能和同帳本裡現有的重複，否則兩者的紀錄會混在一起分不開。
    var listDef = kind === 'account' ? SHEETS.accounts : SHEETS.categories;
    var clash = readTable_(listDef).rows.some(function (r) {
      if (r.ledger !== ledger) return false;
      if (kind === 'account') return r.name === to;
      if (kind === 'category') return r.type === req.type && r.category === to;
      return r.type === req.type && r.category === req.category && r.subcategory === to;
    });
    if (clash) throw new Error('已經有同名的項目：' + to);

    var now = new Date().toISOString();
    // 依改名種類決定「一列要怎麼改」。回傳 true 代表這列有變動。
    var apply = function (r, hasType) {
      if (r.ledger !== ledger) return false;
      var changed = false;
      if (kind === 'account') {
        if (r.account === from) { r.account = to; changed = true; }
        if (r.toAccount === from) { r.toAccount = to; changed = true; }
        if (r.name === from && r.kind !== undefined) { r.name = to; changed = true; }
        return changed;
      }
      if (hasType && r.type !== req.type) return false;
      if (kind === 'category') {
        if (r.category === from) { r.category = to; changed = true; }
      } else if (r.category === req.category && r.subcategory === from) {
        r.subcategory = to; changed = true;
      }
      return changed;
    };

    var count = 0;
    count += updateRows_(SHEETS.tx, function (r) {
      if (!apply(r, true)) return false;
      r.updatedAt = now;
      r.syncedAt = now; // 讓其他裝置下次同步時拉到這些變動
      return true;
    });
    updateRows_(SHEETS.recurring, function (r) { return apply(r, true); });
    updateRows_(SHEETS.templates, function (r) { return apply(r, true); });
    if (kind === 'account') {
      updateRows_(SHEETS.accounts, function (r) { return apply(r, false); });
    } else {
      updateRows_(SHEETS.categories, function (r) { return apply(r, true); });
      // 預算只有支出分類才有。
      if (kind === 'category' && req.type === '支出') {
        updateRows_(SHEETS.budgets, function (r) { return apply(r, false); });
      }
    }
    return { changed: count };
  } finally {
    lock.releaseLock();
  }
}

/** 逐列呼叫 mutate(row)；回傳 true 的列寫回 Sheet。回傳變動的列數。 */
function updateRows_(def, mutate) {
  var table = readTable_(def);
  var width = table.header.length;
  var changed = [];
  table.rows.forEach(function (r) {
    if (!mutate(r)) return;
    var rowValues = toRow_(def, table.colIndex, r, table.values[r._row - 1]);
    table.values[r._row - 1] = rowValues;
    changed.push(r._row);
  });
  if (!changed.length) return 0;
  if (changed.length > 200) {
    // 變動很多時整張表一次寫回，比一列一列寫快很多。
    table.sheet.getRange(1, 1, table.values.length, width).setValues(table.values.map(function (v) {
      var row = v.slice();
      while (row.length < width) row.push('');
      return row;
    }));
  } else {
    changed.forEach(function (rowNumber) {
      table.sheet.getRange(rowNumber, 1, 1, width).setValues([table.values[rowNumber - 1]]);
    });
  }
  return changed.length;
}

// ---------------------------------------------------------------------------
// 固定收支：每天由定時觸發器執行一次，把到期的項目寫進「交易」。
// 產生的交易編號是「rec-固定收支編號-日期」，所以重複執行也不會重複新增。
// ---------------------------------------------------------------------------

/** 定時觸發器呼叫的進入點（處理所有帳本）。 */
function runRecurringDaily() {
  runRecurring();
}

/**
 * onlyLedger 有給時只處理那個帳本（App 的「立即產生」用），這時也要帶呼叫者的密鑰 key，
 * 用來確認跨帳本的項目有權限寫進另一個帳本。回傳新增的筆數。
 */
function runRecurring(onlyLedger, key) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var today = Utilities.formatDate(new Date(), tz_(), 'yyyy-MM-dd');
    var now = new Date().toISOString();
    var recurring = readTable_(SHEETS.recurring);
    var txTable = readTable_(SHEETS.tx);
    var existing = {};
    txTable.rows.forEach(function (r) { existing[r.id] = true; });
    var ledgerIds = {};
    readTable_(SHEETS.ledgers).rows.forEach(function (l) { ledgerIds[l.id] = true; });

    var width = txTable.header.length;
    var appended = [];
    var add = function (record) {
      var blank = [];
      for (var i = 0; i < width; i++) blank.push('');
      record.tags = '';
      record.recorder = '';
      record.source = '固定收支';
      record.updatedAt = now;
      record.syncedAt = now;
      record.deleted = false;
      appended.push(toRow_(SHEETS.tx, txTable.colIndex, record, blank));
    };

    recurring.rows.forEach(function (r) {
      if (onlyLedger && r.ledger !== onlyLedger) return;
      if (!r.enabled || !r.startDate || !r.amount || !r.id) return;
      var cross = Boolean(r.toLedger) && r.toLedger !== r.ledger;
      if (cross) {
        if (!ledgerIds[r.toLedger]) return; // 轉入的帳本不存在
        if (key && !(canAccess_(key, r.toLedger) && key.role === 'edit')) return; // 呼叫者沒有權限寫進那個帳本
      }
      var until = r.endDate && r.endDate < today ? r.endDate : today;
      var dates = dueDates_(r, until);
      if (!dates.length) return;
      dates.forEach(function (date) {
        var id = 'rec-' + r.id + '-' + date;
        if (existing[id]) return;
        existing[id] = true;
        if (cross) {
          // 跨帳本：轉出的帳本記一筆支出，轉入的帳本記一筆收入，兩筆互相連動。
          var inId = id + '-in';
          add({
            ledger: r.ledger, id: id, date: date, type: '支出', amount: r.amount,
            category: r.category, subcategory: r.subcategory, account: r.account, toAccount: '',
            note: r.name, linkLedger: r.toLedger, linkId: inId, linkAccount: r.toAccount
          });
          add({
            ledger: r.toLedger, id: inId, date: date, type: '收入', amount: r.amount,
            category: r.toCategory || '成員存入', subcategory: '', account: r.toAccount, toAccount: '',
            note: r.name, linkLedger: r.ledger, linkId: id, linkAccount: r.account
          });
          return;
        }
        add({
          ledger: r.ledger, id: id, date: date, type: r.type, amount: r.amount,
          category: r.type === '轉帳' ? '' : r.category,
          subcategory: r.type === '轉帳' ? '' : r.subcategory,
          account: r.account, toAccount: r.type === '轉帳' ? r.toAccount : '',
          note: r.name
        });
      });
      recurring.sheet.getRange(r._row, recurring.colIndex.lastRun + 1).setValue(dates[dates.length - 1]);
    });

    if (appended.length) {
      txTable.sheet.getRange(txTable.sheet.getLastRow() + 1, 1, appended.length, width).setValues(appended);
    }
    return { created: appended.length };
  } finally {
    lock.releaseLock();
  }
}

/** 算出一個固定收支在「上次產生日」之後、until（含）之前該發生的日期。 */
function dueDates_(r, until) {
  var start = parseYmd_(r.startDate);
  if (!start) return [];
  var after = r.lastRun || ''; // 只取晚於這天的日期
  var out = [];
  for (var n = 0; n < 600; n++) {
    var date;
    if (r.cycle === '每週') {
      date = ymd_(start.y, start.m, start.d + n * 7);
    } else if (r.cycle === '每年') {
      date = clampYmd_(start.y + n, start.m, start.d);
    } else {
      // 每月：用「日」欄指定幾號，沒填就用開始日的日；該月沒有這一天時用月底。
      var total = start.y * 12 + (start.m - 1) + n;
      date = clampYmd_(Math.floor(total / 12), (total % 12) + 1, r.day || start.d);
    }
    if (date > until) break;
    if (date < r.startDate) continue;
    if (after && date <= after) continue;
    out.push(date);
  }
  return out;
}

function parseYmd_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

function pad2_(n) {
  return (n < 10 ? '0' : '') + n;
}

/** 年月日 → YYYY-MM-DD，日超過月底會自動進位到下個月（給每週用）。 */
function ymd_(y, m, d) {
  var t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() + '-' + pad2_(t.getUTCMonth() + 1) + '-' + pad2_(t.getUTCDate());
}

/** 年月日 → YYYY-MM-DD，日超過月底時停在月底（31 號在二月變成 28 或 29 號）。 */
function clampYmd_(y, m, d) {
  var last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return y + '-' + pad2_(m) + '-' + pad2_(Math.min(d, last));
}

/** 建立每天凌晨執行固定收支的觸發器（重複執行不會建立第二個）。 */
function installTriggers_() {
  var exists = ScriptApp.getProjectTriggers().some(function (t) {
    return t.getHandlerFunction() === 'runRecurringDaily';
  });
  if (!exists) {
    ScriptApp.newTrigger('runRecurringDaily').timeBased().everyDays(1).atHour(1).create();
  }
}

// ---------------------------------------------------------------------------
// 讀寫工具
// ---------------------------------------------------------------------------
function ss_() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function tz_() {
  return ss_().getSpreadsheetTimeZone();
}

/** 讀出整張工作表，轉成物件陣列。每個物件多帶一個 _row（在 Sheet 上的列號）。 */
function readTable_(def) {
  var sh = ss_().getSheetByName(def.name);
  if (!sh) throw new Error('找不到工作表「' + def.name + '」，請先執行 setup()');
  var values = sh.getDataRange().getValues();
  var header = values[0] || [];
  var colIndex = {};
  def.cols.forEach(function (col) {
    var i = header.indexOf(col[0]);
    if (i < 0) throw new Error('工作表「' + def.name + '」缺少欄位「' + col[0] + '」');
    colIndex[col[1]] = i;
  });
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    if (isBlankRow_(values[r])) continue;
    var obj = { _row: r + 1 };
    def.cols.forEach(function (col) {
      obj[col[1]] = fromCell_(col[1], values[r][colIndex[col[1]]]);
    });
    rows.push(obj);
  }
  return { sheet: sh, values: values, header: header, colIndex: colIndex, rows: rows };
}

function isBlankRow_(v) {
  for (var i = 0; i < v.length; i++) {
    if (v[i] !== '' && v[i] !== null) return false;
  }
  return true;
}

function strip_(row) {
  var out = {};
  for (var k in row) {
    if (k.charAt(0) !== '_') out[k] = row[k];
  }
  return out;
}

/** Sheet 儲存格 → JSON 值。Sheet 會把日期字串自動轉成日期，這裡統一轉回字串。 */
function fromCell_(key, v) {
  if (DATE_KEYS.indexOf(key) >= 0) {
    if (v instanceof Date) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
    return v === null ? '' : String(v);
  }
  if (TIME_KEYS.indexOf(key) >= 0) {
    if (v instanceof Date) return v.toISOString();
    return v === null ? '' : String(v);
  }
  if (BOOL_KEYS.indexOf(key) >= 0) {
    return v === true || String(v).toUpperCase() === 'TRUE';
  }
  if (NUM_KEYS.indexOf(key) >= 0) {
    if (v === '' || v === null) return null;
    var n = Number(v);
    return isNaN(n) ? null : n;
  }
  if (key === 'value') return v; // 設定值保留原本的型別
  return v === null ? '' : String(v);
}

/** JSON 值 → Sheet 儲存格。 */
function toCell_(key, v) {
  if (v === undefined || v === null) return '';
  if (BOOL_KEYS.indexOf(key) >= 0) return v === true;
  if (NUM_KEYS.indexOf(key) >= 0) {
    if (v === '') return '';
    var n = Number(v);
    return isNaN(n) ? '' : n;
  }
  if (typeof v === 'string') {
    // 以 = 或 + 開頭的文字會被 Sheet 當成公式，前面加單引號強制為純文字。
    var c = v.charAt(0);
    if (c === '=' || c === '+') return "'" + v;
  }
  return v;
}

/** 把 record 填進一列（base 是原本的列內容，不認識的欄位保持原樣）。 */
function toRow_(def, colIndex, record, base) {
  var row = base.slice();
  def.cols.forEach(function (col) {
    row[colIndex[col[1]]] = toCell_(col[1], record[col[1]]);
  });
  return row;
}

// ---------------------------------------------------------------------------
// 直接在 Sheet 上編輯「交易」時，自動補上編號並更新時間，App 下次同步才拉得到。
// （簡易觸發器：函式名稱必須是 onEdit，不需要另外安裝。）
// ---------------------------------------------------------------------------
function onEdit(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (sh.getName() !== SHEETS.tx.name) return;

  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
  var idCol = header.indexOf('編號') + 1;
  var updatedCol = header.indexOf('更新時間') + 1;
  var syncedCol = header.indexOf('同步時間') + 1;
  if (!idCol || !updatedCol || !syncedCol) return;

  var first = Math.max(e.range.getRow(), 2);
  var last = e.range.getLastRow();
  var now = new Date().toISOString();
  for (var r = first; r <= last; r++) {
    var values = sh.getRange(r, 1, 1, header.length).getValues()[0];
    if (isBlankRow_(values)) continue;
    if (!values[idCol - 1]) sh.getRange(r, idCol).setValue(Utilities.getUuid());
    sh.getRange(r, updatedCol).setValue(now);
    sh.getRange(r, syncedCol).setValue(now);
  }
}

// ---------------------------------------------------------------------------
// 初次設定：建立工作表、預設帳本／帳戶／分類，並產生密鑰。可以重複執行，不會覆蓋既有資料。
// ---------------------------------------------------------------------------
function setup() {
  var ss = ss_();
  Object.keys(SHEETS).forEach(function (k) {
    var def = SHEETS[k];
    var sh = ss.getSheetByName(def.name) || ss.insertSheet(def.name);
    var titles = def.cols.map(function (c) { return c[0]; });
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, titles.length).setValues([titles]).setFontWeight('bold');
      sh.setFrozenRows(1);
    } else {
      // 既有的工作表：新版多出來的欄位補在最右邊，原本的資料不動。
      var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
      titles.forEach(function (title) {
        if (header.indexOf(title) >= 0) return;
        header.push(title);
        sh.getRange(1, header.length).setValue(title).setFontWeight('bold');
      });
    }
  });

  var ledgerSheet = ss.getSheetByName(SHEETS.ledgers.name);
  if (ledgerSheet.getLastRow() === 1) {
    ledgerSheet.getRange(2, 1, 2, 3).setValues([
      ['personal', '個人', 1],
      ['family', '家庭', 2]
    ]);
  }
  var ledgerIds = readTable_(SHEETS.ledgers).rows.map(function (l) { return l.id; });

  var accountSheet = ss.getSheetByName(SHEETS.accounts.name);
  if (accountSheet.getLastRow() === 1) {
    var accounts = [];
    ledgerIds.forEach(function (ledger) {
      [['現金', '現金'], ['銀行', '銀行'], ['信用卡', '信用卡']].forEach(function (a, i) {
        accounts.push([ledger, Utilities.getUuid(), a[0], a[1], 0, i + 1, false]);
      });
    });
    accountSheet.getRange(2, 1, accounts.length, 7).setValues(accounts);
  }

  var categorySheet = ss.getSheetByName(SHEETS.categories.name);
  if (categorySheet.getLastRow() === 1) {
    var categories = [];
    ledgerIds.forEach(function (ledger) {
      var order = 0;
      DEFAULT_CATEGORIES.forEach(function (c) {
        var subs = c[2].length ? c[2] : [''];
        subs.forEach(function (sub) {
          order++;
          categories.push([ledger, Utilities.getUuid(), c[0], c[1], sub, order, false]);
        });
      });
    });
    categorySheet.getRange(2, 1, categories.length, 7).setValues(categories);
  }

  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('KEYS')) {
    var keys = {};
    keys[newKey_()] = { label: '擁有者密鑰', ledgers: ['*'], role: 'edit' };
    keys[newKey_()] = { label: '家庭編輯密鑰', ledgers: ['family'], role: 'edit' };
    keys[newKey_()] = { label: '家庭唯讀密鑰', ledgers: ['family'], role: 'read' };
    props.setProperty('KEYS', JSON.stringify(keys));
  }
  installTriggers_();
  showKeys();
}

var DEFAULT_CATEGORIES = [
  ['支出', '飲食', ['早餐', '午餐', '晚餐', '飲料', '零食']],
  ['支出', '交通', ['大眾運輸', '加油', '停車', '計程車']],
  ['支出', '居家', ['房租', '水電瓦斯', '網路電信', '日用品']],
  ['支出', '購物', ['服飾', '3C', '其他']],
  ['支出', '娛樂', ['訂閱', '旅遊', '休閒']],
  ['支出', '醫療', []],
  ['支出', '教育', []],
  ['支出', '其他', []],
  ['收入', '薪資', []],
  ['收入', '獎金', []],
  ['收入', '投資', []],
  ['收入', '其他', []]
];

function newKey_() {
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40);
}

/** 在「執行記錄」列出目前的密鑰。密鑰只存在指令碼屬性，不會出現在 Sheet 上。 */
function showKeys() {
  var keys = loadKeys_();
  Object.keys(keys).forEach(function (k) {
    var info = keys[k];
    Logger.log(info.label + '（帳本：' + info.ledgers.join('、') + '；權限：' +
      (info.role === 'edit' ? '讀寫' : '唯讀') + '）\n' + k);
  });
}

/** 密鑰外流時執行：作廢全部密鑰並重新產生。之後每台裝置都要重新輸入新密鑰。 */
function resetKeys() {
  PropertiesService.getScriptProperties().deleteProperty('KEYS');
  setup();
}
