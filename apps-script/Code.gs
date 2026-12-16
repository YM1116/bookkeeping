/**
 * 記帳 App 後端（Google Apps Script，綁定在試算表上）
 *
 * 第一次使用：在編輯器執行 setup()，再執行 showKeys() 查看密鑰，
 * 然後「部署 → 新增部署作業 → 網頁應用程式」（執行身分：我；存取權：所有人）。
 * 完整步驟見 README.md。
 *
 * 規格見 docs/SPEC.md。所有請求都是 POST，內容為 JSON 字串：
 *   { token, action, ...參數 }  →  { ok, data, serverTime } 或 { ok:false, error }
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
      ['更新時間', 'updatedAt'], ['同步時間', 'syncedAt'], ['已刪除', 'deleted']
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
      ['上次產生日', 'lastRun'], ['啟用', 'enabled']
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
  var data = { role: key.role, ledgers: ledgers.map(strip_) };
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
    if (sh.getLastRow() === 0) {
      var titles = def.cols.map(function (c) { return c[0]; });
      sh.getRange(1, 1, 1, titles.length).setValues([titles]).setFontWeight('bold');
      sh.setFrozenRows(1);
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
