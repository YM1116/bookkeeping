// 模擬 Google 的 SpreadsheetApp 等服務，讓 Code.gs 可以在 Node 上執行。
// 測試（backend.test.mjs）與本機模擬伺服器（mock-server.mjs）共用。
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const codePath = fileURLToPath(new URL('../Code.gs', import.meta.url));
const TZ_OFFSET_MS = 8 * 3600 * 1000; // 模擬試算表時區 Asia/Taipei

export function makeEnv() {
  const sheets = new Map(); // name -> 2D array
  const props = new Map();
  let uuid = 0;

  // 模擬 Sheet 的輸入解析：yyyy-MM-dd 變成日期、開頭的單引號代表純文字。
  const parseInput = (v) => {
    if (typeof v !== 'string') return v;
    if (v.startsWith("'")) return v.slice(1);
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]) - TZ_OFFSET_MS);
    return v;
  };

  const makeSheet = (name) => {
    const data = sheets.get(name);
    const sheet = {
      getName: () => name,
      getLastRow: () => data.length,
      getLastColumn: () => data.reduce((m, r) => Math.max(m, r.length), 0),
      setFrozenRows: () => {},
      getDataRange: () => sheet.getRange(1, 1, Math.max(data.length, 1), Math.max(sheet.getLastColumn(), 1)),
      getRange: (row, col, nr = 1, nc = 1) => {
        const range = {
          getSheet: () => sheet,
          getRow: () => row,
          getLastRow: () => row + nr - 1,
          getValues: () => {
            const out = [];
            for (let r = 0; r < nr; r++) {
              const line = [];
              for (let c = 0; c < nc; c++) line.push(data[row - 1 + r]?.[col - 1 + c] ?? '');
              out.push(line);
            }
            return out;
          },
          setValues: (values) => {
            assert.equal(values.length, nr, 'setValues 列數不符');
            values.forEach((line, r) => {
              assert.equal(line.length, nc, 'setValues 欄數不符');
              while (data.length < row + r) data.push([]);
              line.forEach((v, c) => {
                const target = data[row - 1 + r];
                while (target.length < col + c) target.push('');
                target[col - 1 + c] = parseInput(v);
              });
            });
            return range;
          },
          setValue: (v) => range.setValues([[v]]),
          clearContent: () => {
            for (let r = 0; r < nr; r++) {
              const target = data[row - 1 + r];
              if (!target) continue;
              for (let c = 0; c < nc; c++) if (col - 1 + c < target.length) target[col - 1 + c] = '';
            }
            // 模擬 getLastRow：尾端的空白列不算
            while (data.length && data[data.length - 1].every((v) => v === '')) data.pop();
            return range;
          },
          setFontWeight: () => range,
        };
        return range;
      },
    };
    return sheet;
  };

  const ss = {
    getSheetByName: (n) => (sheets.has(n) ? makeSheet(n) : null),
    insertSheet: (n) => { sheets.set(n, []); return makeSheet(n); },
    getSpreadsheetTimeZone: () => 'Asia/Taipei',
  };

  const logs = [];
  const triggers = [];
  const sandbox = {
    SpreadsheetApp: { getActiveSpreadsheet: () => ss },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k) => props.get(k) ?? null,
        setProperty: (k, v) => props.set(k, v),
        deleteProperty: (k) => props.delete(k),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    ContentService: {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => ({ text, setMimeType() { return this; } }),
    },
    Utilities: {
      getUuid: () => `uuid-${String(++uuid).padStart(4, '0')}-aaaa-bbbb-cccc-dddddddddddd`,
      formatDate: (d) => new Date(d.getTime() + TZ_OFFSET_MS).toISOString().slice(0, 10),
    },
    Logger: { log: (s) => logs.push(s) },
    ScriptApp: {
      getProjectTriggers: () => triggers.map((name) => ({ getHandlerFunction: () => name })),
      newTrigger: (name) => {
        const builder = { timeBased: () => builder, everyDays: () => builder, atHour: () => builder, create: () => { triggers.push(name); } };
        return builder;
      },
    },
    JSON, Date, Math, String, Number, Object, Array, Error, isNaN,
  };
  vm.createContext(sandbox);
  vm.runInContext(readFileSync(codePath, 'utf8'), sandbox);

  const call = (body) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(body) } }).text);
  const keyFor = (label) => {
    const keys = JSON.parse(props.get('KEYS'));
    return Object.keys(keys).find((k) => keys[k].label === label);
  };
  return { sandbox, sheets, call, keyFor, logs, triggers };
}
