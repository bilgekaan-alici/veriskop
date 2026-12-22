// Dosya okuma: CSV / TSV / TXT / XLSX / XLS / ODS / JSON, yapıştırma ve URL.
// Çıktı her zaman aynı biçimdedir: { name, headers: string[], rows: string[][], meta }

import { loadLib } from './libs.js';

export const MAX_BYTES = 300 * 1024 * 1024; // tarayıcı belleğini korumak için üst sınır

const EXCEL_EXT = /\.(xlsx|xlsm|xls|xlsb|ods)$/i;
const JSON_EXT = /\.(json|jsonl|ndjson)$/i;

/** Metni karakter kodlamasını tahmin ederek çözer (UTF-8 değilse Türkçe Windows-1254). */
export function decodeText(buffer) {
  const bytes = new Uint8Array(buffer);
  // UTF-16 BOM
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'UTF-16' };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'UTF-16' };
  try {
    let text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return { text, encoding: 'UTF-8' };
  } catch {
    return { text: new TextDecoder('windows-1254').decode(bytes), encoding: 'Windows-1254 (Türkçe)' };
  }
}

/** Başlıkları temizler: boşları adlandırır, tekrar edenlere ek koyar. */
export function cleanHeaders(raw) {
  const seen = new Map();
  return raw.map((h, i) => {
    let name = String(h ?? '').replace(/\s+/g, ' ').trim();
    if (!name) name = `Sütun_${i + 1}`;
    const base = name;
    let k = seen.get(base) || 0;
    while (seen.has(name)) {
      k += 1;
      name = `${base}_${k}`;
    }
    seen.set(base, k);
    seen.set(name, 0);
    return name;
  });
}

/** Satır uzunluklarını başlıkla eşitler; bozuk satırları sayar. */
function normalizeRows(headers, body) {
  const width = headers.length;
  let malformed = 0;
  const rows = new Array(body.length);
  for (let i = 0; i < body.length; i++) {
    const r = body[i];
    if (r.length !== width) malformed++;
    const out = new Array(width);
    for (let j = 0; j < width; j++) {
      const v = r[j];
      out[j] = v === null || v === undefined ? '' : String(v);
    }
    rows[i] = out;
  }
  return { rows, malformed };
}

function isBlankRow(r) {
  for (let j = 0; j < r.length; j++) if (r[j] !== '' && r[j] !== null && r[j] !== undefined && String(r[j]).trim() !== '') return false;
  return true;
}

export async function parseDelimited(text, name, extraMeta = {}) {
  const Papa = await loadLib('papa');
  const res = Papa.parse(text, {
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', ';', '\t', '|'],
  });
  const data = res.data.filter((r) => Array.isArray(r) && !isBlankRow(r));
  if (data.length === 0) throw new Error('Dosya boş görünüyor ya da okunabilir satır içermiyor.');
  const headers = cleanHeaders(data[0]);
  if (headers.length < 1) throw new Error('Sütun başlıkları bulunamadı.');
  const { rows, malformed } = normalizeRows(headers, data.slice(1));
  if (rows.length === 0) throw new Error('Dosyada başlık satırı dışında veri yok.');
  const delimName = { ',': 'virgül', ';': 'noktalı virgül', '\t': 'tab', '|': 'dikey çizgi' }[res.meta.delimiter] || res.meta.delimiter;
  return {
    name,
    headers,
    rows,
    meta: { format: 'CSV', delimiter: res.meta.delimiter, delimiterName: delimName, malformedRows: malformed, ...extraMeta },
  };
}

function cellToString(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    const p = (x) => String(x).padStart(2, '0');
    const date = `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
    const hasTime = v.getHours() || v.getMinutes() || v.getSeconds();
    return hasTime ? `${date} ${p(v.getHours())}:${p(v.getMinutes())}:${p(v.getSeconds())}` : date;
  }
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

export async function readWorkbook(buffer) {
  const XLSX = await loadLib('xlsx');
  const wb = XLSX.read(buffer, { type: 'array', cellDates: true, dense: true });
  if (!wb.SheetNames.length) throw new Error('Çalışma kitabında sayfa bulunamadı.');
  return wb;
}

export async function sheetToTable(wb, sheetName, name) {
  const XLSX = await loadLib('xlsx');
  const ws = wb.Sheets[sheetName];
  const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null, blankrows: false });
  const data = aoa.filter((r) => Array.isArray(r) && !isBlankRow(r)).map((r) => r.map(cellToString));
  if (data.length === 0) throw new Error(`"${sheetName}" sayfası boş.`);
  const headers = cleanHeaders(data[0]);
  const { rows, malformed } = normalizeRows(headers, data.slice(1));
  if (rows.length === 0) throw new Error(`"${sheetName}" sayfasında başlık dışında veri yok.`);
  return { name, headers, rows, meta: { format: 'Excel', sheet: sheetName, malformedRows: malformed } };
}

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj ?? {})) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length && prefix.split('.').length < 3) flatten(v, key, out);
    else out[key] = Array.isArray(v) || (v && typeof v === 'object') ? JSON.stringify(v) : v;
  }
  return out;
}

export function parseJSON(text, name) {
  let records;
  const trimmed = text.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) records = parsed;
    else if (parsed && typeof parsed === 'object') {
      const arr = Object.values(parsed).find((v) => Array.isArray(v) && v.length && typeof v[0] === 'object');
      records = arr || [parsed];
    }
  } catch {
    // JSON Lines dene
    records = trimmed.split(/\r?\n/).filter(Boolean).map((line, i) => {
      try {
        return JSON.parse(line);
      } catch {
        throw new Error(`JSON okunamadı (satır ${i + 1}). Dosyanın geçerli JSON olduğundan emin ol.`);
      }
    });
  }
  if (!records || !records.length) throw new Error('JSON içinde kayıt listesi bulunamadı.');
  const flat = records.map((r) => (r && typeof r === 'object' && !Array.isArray(r) ? flatten(r) : { deger: r }));
  const keys = [];
  const seen = new Set();
  for (const r of flat) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); keys.push(k); }
  const headers = cleanHeaders(keys);
  const rows = flat.map((r) => keys.map((k) => cellToString(r[k])));
  return { name, headers, rows, meta: { format: 'JSON', malformedRows: 0 } };
}

/**
 * Bir File nesnesini okur. Excel'de birden fazla sayfa varsa { needsSheet, sheets, workbook } döner.
 */
export async function readFile(file) {
  if (file.size > MAX_BYTES) throw new Error('Dosya 300 MB sınırını aşıyor. Daha küçük bir parça ya da örneklem dene.');
  if (file.size === 0) throw new Error('Dosya boş (0 bayt).');
  const buffer = await file.arrayBuffer();
  if (EXCEL_EXT.test(file.name)) {
    const wb = await readWorkbook(buffer);
    if (wb.SheetNames.length > 1) return { needsSheet: true, sheets: wb.SheetNames, workbook: wb };
    return { table: await sheetToTable(wb, wb.SheetNames[0], file.name) };
  }
  const { text, encoding } = decodeText(buffer);
  if (JSON_EXT.test(file.name)) {
    const t = parseJSON(text, file.name);
    t.meta.encoding = encoding;
    return { table: t };
  }
  // Uzantısı belirsiz ama içerik Excel ise (PK zip imzası / eski OLE imzası)
  const b = new Uint8Array(buffer.slice(0, 8));
  if ((b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf)) {
    const wb = await readWorkbook(buffer);
    if (wb.SheetNames.length > 1) return { needsSheet: true, sheets: wb.SheetNames, workbook: wb };
    return { table: await sheetToTable(wb, wb.SheetNames[0], file.name) };
  }
  return { table: await parseDelimited(text, file.name, { encoding }) };
}

export async function readFromUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error('Geçerli bir adres gir (https:// ile başlamalı).');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Yalnızca http/https adresleri desteklenir.');
  // Google E-Tablolar paylaşım linkini CSV dışa aktarma linkine çevir
  const gs = u.href.match(/docs\.google\.com\/spreadsheets\/d\/([^/]+)/);
  if (gs) {
    const gid = u.searchParams.get('gid') || (u.hash.match(/gid=(\d+)/) || [])[1] || '0';
    u = new URL(`https://docs.google.com/spreadsheets/d/${gs[1]}/export?format=csv&gid=${gid}`);
  }
  let res;
  try {
    res = await fetch(u.href, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    throw new Error('Adres okunamadı. Sunucu tarayıcıdan erişime izin vermiyor olabilir (CORS). Dosyayı indirip buraya bırakmayı dene.');
  }
  if (!res.ok) throw new Error(`Sunucu ${res.status} hatası döndürdü. Linkin herkese açık olduğundan emin ol.`);
  const len = Number(res.headers.get('content-length') || 0);
  if (len > MAX_BYTES) throw new Error('Uzak dosya 300 MB sınırını aşıyor.');
  const buffer = await res.arrayBuffer();
  const name = decodeURIComponent(u.pathname.split('/').pop() || 'uzak-veri.csv') || 'uzak-veri.csv';
  const file = new File([buffer], gs ? 'google-e-tablo.csv' : name);
  return readFile(file);
}
