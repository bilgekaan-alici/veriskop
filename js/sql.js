// Tarayıcıda SQL: DuckDB-WASM yalnızca kullanıcı SQL sekmesini açıp başlattığında indirilir.
// Veri yine cihazda kalır; ağdan sadece motorun kendisi (WASM dosyası) gelir.

import { isMissing, parseNum } from './profile.js';

const DUCKDB_ESM = 'https://cdn.jsdelivr.net/npm/@duckdb/duckdb-wasm@1.29.0/+esm';
let dbPromise = null;
let conn = null;
let loadedKey = null;

export const isReady = () => !!conn;

async function initDB() {
  if (!dbPromise) {
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('bağlantı çok yavaş (2 dakika içinde indirilemedi)')), 120000));
    dbPromise = Promise.race([timeout, (async () => {
      const duckdb = await import(/* @vite-ignore */ DUCKDB_ESM);
      const bundle = await duckdb.selectBundle(duckdb.getJsDelivrBundles());
      const workerUrl = URL.createObjectURL(new Blob([`importScripts("${bundle.mainWorker}");`], { type: 'text/javascript' }));
      const worker = new Worker(workerUrl);
      const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker);
      await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
      URL.revokeObjectURL(workerUrl);
      conn = await db.connect();
      return db;
    })()]).catch((e) => {
      dbPromise = null;
      conn = null;
      throw new Error(`SQL motoru başlatılamadı: ${e && e.message ? e.message : e}`);
    });
  }
  return dbPromise;
}

function csvCell(v) {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Güncel tabloyu "veri" adıyla DuckDB'ye yükler. Sayılar standart biçime çevrilir. */
export async function loadTable(table, profile, key) {
  const db = await initDB();
  if (loadedKey === key) return;
  const modes = table.headers.map((h) => {
    const c = profile.columns.find((x) => x.name === h);
    return c && c.type === 'numeric' ? c.numMode : null;
  });
  const lines = [table.headers.map(csvCell).join(',')];
  for (const r of table.rows) {
    lines.push(r.map((v, j) => {
      if (isMissing(v)) return '';
      if (modes[j]) {
        const n = parseNum(v, modes[j]);
        return Number.isFinite(n) ? String(n) : csvCell(v.trim());
      }
      return csvCell(v.trim());
    }).join(','));
  }
  await db.registerFileText('veri.csv', lines.join('\n'));
  await conn.query("CREATE OR REPLACE TABLE veri AS SELECT * FROM read_csv('veri.csv', header = true, auto_detect = true, sample_size = -1)");
  loadedKey = key;
}

// Apache Arrow tip kimlikleri
const T_DECIMAL = 7;
const T_DATE = 8;
const T_TIMESTAMP = 10;

function scaleDecimal(intStr, scale) {
  if (!scale) return intStr;
  const neg = intStr.startsWith('-');
  const digits = (neg ? intStr.slice(1) : intStr).padStart(scale + 1, '0');
  const out = `${digits.slice(0, -scale)}.${digits.slice(-scale)}`.replace(/\.?0+$/, '');
  return (neg ? '-' : '') + out;
}
function isoFromMs(ms, withTime) {
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return String(ms);
  const s = d.toISOString();
  return withTime ? s.replace('T', ' ').replace(/(\.000)?Z$/, '') : s.slice(0, 10);
}

function cellOut(v, type) {
  if (v === null || v === undefined) return '';
  const id = type ? type.typeId : null;
  if (id === T_DECIMAL) return scaleDecimal(String(v), type.scale || 0);
  if (id === T_DATE && typeof v === 'number') return isoFromMs(v, false);
  if (id === T_TIMESTAMP && typeof v === 'number') return isoFromMs(v, true);
  if (typeof v === 'bigint') return v.toString();
  if (v instanceof Date) return isoFromMs(v.getTime(), true);
  if (typeof v === 'object') {
    const s = String(v);
    if (s !== '[object Object]') return s;
    try {
      return JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x));
    } catch {
      return s;
    }
  }
  return String(v);
}

export async function runQuery(sql, limit = 1000) {
  if (!conn) throw new Error('SQL motoru henüz hazır değil.');
  const res = await conn.query(sql);
  const schema = res.schema.fields;
  const fields = schema.map((f) => f.name);
  const total = res.numRows;
  const rows = [];
  const n = Math.min(total, limit);
  for (let i = 0; i < n; i++) {
    const r = res.get(i);
    rows.push(schema.map((f) => cellOut(r ? r[f.name] : null, f.type)));
  }
  return { fields, rows, total };
}
