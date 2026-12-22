// Veri profilleme: tip tahmini, sütun istatistikleri, kalite sorunları, kişisel veri tespiti, skorlar.

import { describe, pearson, encodeTop, cramersV, correlationRatio } from './stats.js';
import { yieldUI, esc, fmt, pct, fmtInt, fmtDate } from './util.js';

// ---------- Eksik değer ----------
const MISSING = new Set(['', 'na', 'n/a', 'nan', 'null', 'none', 'nil', '-', '--', '?', '#n/a', '#na', 'undefined', '#value!', '#div/0!']);
export function isMissing(s) {
  if (s === '' || s === null || s === undefined) return true;
  return MISSING.has(String(s).trim().toLowerCase());
}

// ---------- Sayı (Türkçe ve İngilizce biçimler) ----------
const CURRENCY = /^(₺|\$|€|£|TL|TRY|USD|EUR)|(₺|\$|€|£|TL|TRY|USD|EUR)$/gi;
const RE_GROUP_TR = /^[-+]?\d{1,3}(\.\d{3})+(,\d+)?$/; // 1.234.567,89
const RE_DEC_TR = /^[-+]?\d+,\d+$/; // 12,5
const RE_GROUP_EN = /^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/; // 1,234,567.89
const RE_DEC_EN = /^[-+]?\d+\.\d+$/; // 12.5
const RE_NUM = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;

function stripNum(s) {
  return String(s).trim().replace(/[\s  ']/g, '').replace(CURRENCY, '').replace(/%$/, '');
}

/** Bir sütundaki örneklerden ondalık ayırıcıyı tahmin eder: 'comma' (1.234,56) ya da 'dot' (1,234.56). */
export function detectNumberMode(strings) {
  let comma = 0;
  let dot = 0;
  for (const s of strings) {
    const t = stripNum(s);
    const a = RE_GROUP_TR.test(t) || RE_DEC_TR.test(t);
    const b = RE_GROUP_EN.test(t) || RE_DEC_EN.test(t);
    if (a && !b) comma++;
    else if (b && !a) dot++;
  }
  return comma > dot ? 'comma' : 'dot';
}

export function parseNum(s, mode = 'dot') {
  let t = stripNum(s);
  if (!t) return NaN;
  if (mode === 'comma') {
    if (RE_GROUP_TR.test(t)) t = t.replace(/\./g, '').replace(',', '.');
    else t = t.replace(',', '.');
  } else if (RE_GROUP_EN.test(t)) {
    t = t.replace(/,/g, '');
  } else if (t.includes(',')) {
    return NaN;
  }
  if (!RE_NUM.test(t)) return NaN;
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}

// ---------- Tarih ----------
const RE_ISO = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;
const RE_DMY = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/;
function mkDate(y, m, d, h = 0, mi = 0, s = 0) {
  if (y < 1800 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return NaN;
  const t = Date.UTC(y, m - 1, d, h, mi, s);
  return new Date(t).getUTCDate() === d ? t : NaN;
}
/** Gün önce (Türkçe) varsayılır: 25.11.2026. ISO (2026-11-25) da desteklenir. */
export function parseDate(s) {
  const t = String(s).trim();
  let m = RE_ISO.exec(t);
  if (m) return mkDate(+m[1], +m[2], +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  m = RE_DMY.exec(t);
  if (m) {
    let d = +m[1];
    let mo = +m[2];
    if (mo > 12 && d <= 12) [d, mo] = [mo, d];
    return mkDate(+m[3], mo, d, +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
  }
  return NaN;
}

// ---------- Mantıksal ----------
const BOOL_WORDS = new Set(['true', 'false', 'yes', 'no', 'evet', 'hayır', 'hayir', 'doğru', 'dogru', 'yanlış', 'yanlis', 'e', 'h', 'y', 'n', 't', 'f']);

// ---------- Metin anahtarı (yazım farklarını yakalamak için) ----------
export function foldKey(v) {
  return String(v)
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[\s_.-]+/g, ' ')
    .trim();
}

// ---------- Kişisel veri (KVKK) ----------
function tcknValid(s) {
  if (!/^[1-9]\d{10}$/.test(s)) return false;
  const d = s.split('').map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  const d11 = (d.slice(0, 10).reduce((a, b) => a + b, 0)) % 10;
  return d[9] === d10 && d[10] === d11;
}
function ibanValid(raw) {
  const s = raw.replace(/\s/g, '').toUpperCase();
  if (!/^TR\d{24}$/.test(s)) return false;
  const re = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of re) {
    const code = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of code) rem = (rem * 10 + Number(c)) % 97;
  }
  return rem === 1;
}
function luhnValid(d) {
  if (!/^\d{13,19}$/.test(d)) return false;
  let sum = 0;
  let alt = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = Number(d[i]);
    if (alt) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    alt = !alt;
  }
  return sum % 10 === 0;
}
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const RE_PHONE_TR = /^(\+90|0090|90|0)?[2-5]\d{9}$/;
const NAME_HINT = /(^|[\s_.-])(ad|adi|soyad|soyadi|isim|name|fullname|full name|ad soyad|adsoyad|musteri adi|adres|address|e posta|eposta|email|mail|telefon|tel|phone|gsm|cep|tc|tckn|kimlik|iban|dogum|birth|dob)([\s_.-]|$)/;

function detectPII(name, samples) {
  const nameKey = foldKey(name);
  const n = samples.length;
  const hits = { email: 0, phone: 0, tckn: 0, iban: 0, card: 0 };
  for (const s of samples) {
    const digits = s.replace(/[\s\-().]/g, '');
    if (RE_EMAIL.test(s)) hits.email++;
    else if (ibanValid(s)) hits.iban++;
    else if (tcknValid(digits)) hits.tckn++;
    else if (RE_PHONE_TR.test(digits)) hits.phone++;
    else if (luhnValid(digits)) hits.card++;
  }
  const labels = { email: 'E-posta adresi', phone: 'Telefon numarası', tckn: 'TC Kimlik No', iban: 'IBAN', card: 'Kart numarası' };
  let best = null;
  for (const [k, v] of Object.entries(hits)) if (n && v / n >= 0.3 && (!best || v > hits[best])) best = k;
  if (best) return { kind: labels[best], rate: hits[best] / n, confidence: 'yüksek' };
  if (NAME_HINT.test(nameKey)) {
    let kind = 'Kişisel bilgi';
    if (/(ad|isim|name)/.test(nameKey)) kind = 'Ad / soyad';
    if (/(adres|address)/.test(nameKey)) kind = 'Adres';
    if (/(dogum|birth|dob)/.test(nameKey)) kind = 'Doğum tarihi';
    if (/(tel|phone|gsm|cep)/.test(nameKey)) kind = 'Telefon numarası';
    if (/(mail|posta)/.test(nameKey)) kind = 'E-posta adresi';
    if (/(tc|kimlik)/.test(nameKey)) kind = 'Kimlik bilgisi';
    return { kind, rate: null, confidence: 'orta' };
  }
  return null;
}

/** En sık k değeri tam sıralama yapmadan bulur (yüz binlerce farklı değerde hızlı). */
function topK(counts, k) {
  const top = [];
  let minC = 0;
  for (const e of counts) {
    if (top.length < k) {
      top.push(e);
      if (top.length === k) {
        top.sort((a, b) => b[1] - a[1]);
        minC = top[k - 1][1];
      }
    } else if (e[1] > minC) {
      let i = k - 1;
      while (i > 0 && top[i - 1][1] < e[1]) i--;
      top.splice(i, 0, e);
      top.pop();
      minC = top[k - 1][1];
    }
  }
  if (top.length < k) top.sort((a, b) => b[1] - a[1]);
  return top;
}

// ---------- Sütun profili ----------
const ID_NAME = /(^|[\s_.-])(id|no|kod|code|numara|num|key|uuid|guid)([\s_.-]|$)/;

function sampleIdx(nonMissingIdx, max) {
  if (nonMissingIdx.length <= max) return nonMissingIdx;
  const step = nonMissingIdx.length / max;
  const out = [];
  for (let i = 0; i < max; i++) out.push(nonMissingIdx[Math.floor(i * step)]);
  return out;
}

export function profileColumn(name, rows, j) {
  const N = rows.length;
  const raw = new Array(N);
  const nonMissing = [];
  let whitespace = 0;
  for (let i = 0; i < N; i++) {
    const s = rows[i][j];
    if (isMissing(s)) raw[i] = null;
    else {
      const t = s.trim();
      if (t.length !== s.length) whitespace++;
      raw[i] = t;
      nonMissing.push(i);
    }
  }
  const n = nonMissing.length;
  const missing = N - n;
  const col = { name, index: j, n, missing, missingRate: N ? missing / N : 0, whitespace, raw, type: 'empty', issues: [] };
  if (n === 0) {
    col.distinct = 0;
    col.top = [];
    return col;
  }

  let totalLen = 0;
  for (const i of nonMissing) totalLen += raw[i].length;
  col.avgLen = totalLen / n;

  // Tip tahmini örneklem üzerinden
  const sIdx = sampleIdx(nonMissing, 5000);
  const samples = sIdx.map((i) => raw[i]);
  const mode = detectNumberMode(samples);
  let numOk = 0;
  let lead0 = 0;
  let dateOk = 0;
  for (const s of samples) {
    if (Number.isFinite(parseNum(s, mode))) {
      numOk++;
      if (/^[-+]?0\d/.test(s)) lead0++;
    } else if (Number.isFinite(parseDate(s))) dateOk++;
  }
  const ns = samples.length;
  const nameKey = foldKey(name);

  if (numOk / ns >= 0.9 && lead0 / ns < 0.3) {
    col.type = 'numeric';
    col.numMode = mode;
    const num = new Float64Array(N).fill(NaN);
    let bad = 0;
    const badEx = new Set();
    for (const i of nonMissing) {
      const v = parseNum(raw[i], mode);
      if (Number.isFinite(v)) num[i] = v;
      else {
        bad++;
        if (badEx.size < 5) badEx.add(raw[i]);
      }
    }
    col.num = num;
    col.badCount = bad;
    col.badExamples = [...badEx];
    col.stats = describe(num);
    col.binary = col.stats.distinct === 2;
    // Sıklıklar sıralı diziden: metin haritası kurmadan (büyük veride çok daha hızlı)
    const runs = new Map();
    const sorted = col.stats.sorted;
    for (let i = 0; i < sorted.length;) {
      let k = i;
      while (k + 1 < sorted.length && sorted[k + 1] === sorted[i]) k++;
      runs.set(String(sorted[i]), k - i + 1);
      i = k + 1;
    }
    col.distinct = col.stats.distinct + (bad ? new Set(nonMissing.filter((i) => !Number.isFinite(num[i])).map((i) => raw[i])).size : 0);
    col.top = topK(runs, 12);
    // Tekrar eden satırlar olsa bile kimlik sütunu sayılabilmesi için %95 tekillik yeterli
    const uniqueInts = col.stats.isInteger && col.stats.n >= 20 && col.stats.distinct / col.stats.n >= 0.95;
    if (uniqueInts && (ID_NAME.test(nameKey) || NAME_HINT.test(nameKey))) col.type = 'id';
    return finishColumn(col, name, nameKey, samples);
  }

  // Metin tabanlı sütunlar: değer sıklıkları
  const counts = new Map();
  for (const i of nonMissing) {
    const v = raw[i];
    counts.set(v, (counts.get(v) || 0) + 1);
  }
  col.distinct = counts.size;
  col.top = topK(counts, 12);
  const lowerDistinct = new Set();
  for (const [v] of counts) {
    lowerDistinct.add(v.toLocaleLowerCase('tr'));
    if (lowerDistinct.size > 2) break;
  }
  const isBool = lowerDistinct.size <= 2 && [...lowerDistinct].every((v) => BOOL_WORDS.has(v));

  if (dateOk / ns >= 0.9) {
    col.type = 'date';
    const num = new Float64Array(N).fill(NaN);
    let bad = 0;
    let lo = Infinity;
    let hi = -Infinity;
    for (const i of nonMissing) {
      const v = parseDate(raw[i]);
      if (Number.isFinite(v)) {
        num[i] = v;
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      } else bad++;
    }
    col.num = num;
    col.badCount = bad;
    col.badExamples = [];
    col.dateMin = lo;
    col.dateMax = hi;
    col.spanDays = (hi - lo) / 86400000;
  } else if (isBool) {
    col.type = 'boolean';
  } else if (n >= 20 && col.distinct / n >= 0.95 && col.avgLen <= 40) {
    col.type = 'id';
  } else if (col.avgLen > 30 && col.distinct / n > 0.5) {
    col.type = 'text';
  } else {
    col.type = 'categorical';
  }

  // Kategorik yazım farkları: "İstanbul" / "istanbul" / "ISTANBUL"
  if ((col.type === 'categorical' || col.type === 'boolean') && col.distinct <= 20000) {
    const groups = new Map();
    for (const [v, c] of counts) {
      const k = foldKey(v);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push([v, c]);
    }
    col.variants = [...groups.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => b[1] - a[1]));
    col.rare = col.top.length ? [...counts.values()].filter((c) => c / n < 0.01).length : 0;
  }
  return finishColumn(col, name, nameKey, samples);
}

/** Kişisel veri taraması: tüm sütun tipleri için ortak son adım. */
function finishColumn(col, name, nameKey, samples) {
  if (col.type === 'date') {
    if (NAME_HINT.test(nameKey)) col.pii = detectPII(name, []);
  } else if (col.type === 'numeric') {
    if (NAME_HINT.test(nameKey)) col.pii = detectPII(name, samples.slice(0, 2000));
  } else {
    const p = detectPII(name, samples.slice(0, 2000));
    // Kimlik sütunlarında yalnızca değer kalıbı eşleşmesi güvenilir (ör. "musteri_no" adı tek başına kişisel veri değildir)
    if (p && (col.type !== 'id' || p.confidence === 'yüksek')) col.pii = p;
  }
  return col;
}

// ---------- Sütunlar arası ilişki ----------
function sampleRows(N, max) {
  if (N <= max) return null;
  const idx = new Int32Array(max);
  const step = N / max;
  for (let i = 0; i < max; i++) idx[i] = Math.floor(i * step);
  return idx;
}
function pick(arr, idx) {
  if (!idx) return arr;
  const out = new (arr instanceof Float64Array ? Float64Array : Array)(idx.length);
  for (let i = 0; i < idx.length; i++) out[i] = arr[idx[i]];
  return out;
}
function rankWithNaN(values) {
  const idx = [];
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) idx.push(i);
  idx.sort((a, b) => values[a] - values[b]);
  const r = new Float64Array(values.length).fill(NaN);
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && values[idx[j + 1]] === values[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) r[idx[k]] = avg;
    i = j + 1;
  }
  return r;
}

async function computeRelations(columns, N) {
  const idx = sampleRows(N, 20000);
  const numCols = columns.filter((c) => c.type === 'numeric' && c.stats && c.stats.std > 0).slice(0, 40);
  const vals = numCols.map((c) => pick(c.num, idx));
  const rk = vals.map(rankWithNaN);
  const k = numCols.length;
  const P = [];
  const S = [];
  for (let a = 0; a < k; a++) {
    P.push(new Array(k).fill(NaN));
    S.push(new Array(k).fill(NaN));
  }
  const pairs = [];
  for (let a = 0; a < k; a++) {
    P[a][a] = 1;
    S[a][a] = 1;
    for (let b = a + 1; b < k; b++) {
      const p = pearson(vals[a], vals[b]);
      const s = pearson(rk[a], rk[b]);
      P[a][b] = P[b][a] = p.r;
      S[a][b] = S[b][a] = s.r;
      if (Number.isFinite(p.r)) pairs.push({ a: numCols[a].name, b: numCols[b].name, kind: 'sayısal–sayısal', method: 'Pearson r', value: p.r, strength: Math.abs(p.r), spearman: s.r, n: p.n });
    }
    if (a % 5 === 4) await yieldUI();
  }

  // Kategorik ilişkiler
  const catCols = columns.filter((c) => (c.type === 'categorical' || c.type === 'boolean') && c.distinct >= 2 && c.distinct <= 200).slice(0, 25);
  const enc = catCols.map((c) => encodeTop(pick(c.raw, idx), 30));
  const kc = catCols.length;
  const V = [];
  for (let a = 0; a < kc; a++) V.push(new Array(kc).fill(NaN));
  for (let a = 0; a < kc; a++) {
    V[a][a] = 1;
    for (let b = a + 1; b < kc; b++) {
      const v = cramersV(enc[a].codes, enc[a].levels.length, enc[b].codes, enc[b].levels.length);
      V[a][b] = V[b][a] = v;
      if (Number.isFinite(v)) pairs.push({ a: catCols[a].name, b: catCols[b].name, kind: 'kategorik–kategorik', method: "Cramér's V", value: v, strength: v });
    }
    if (a % 5 === 4) await yieldUI();
  }
  // Kategorik → sayısal (η)
  for (let a = 0; a < kc; a++) {
    for (let b = 0; b < k; b++) {
      const eta = correlationRatio(enc[a].codes, enc[a].levels.length, vals[b]);
      if (Number.isFinite(eta)) pairs.push({ a: catCols[a].name, b: numCols[b].name, kind: 'kategorik–sayısal', method: 'Korelasyon oranı η', value: eta, strength: eta });
    }
  }
  pairs.sort((x, y) => y.strength - x.strength);
  return {
    sampled: !!idx,
    numNames: numCols.map((c) => c.name),
    pearson: P,
    spearman: S,
    catNames: catCols.map((c) => c.name),
    cramer: V,
    pairs,
  };
}

function missingPatterns(columns, N) {
  const cols = columns.filter((c) => c.missing > 0 && c.missing < N).sort((a, b) => b.missing - a.missing).slice(0, 15);
  const k = cols.length;
  const M = [];
  for (let a = 0; a < k; a++) M.push(new Array(k).fill(NaN));
  for (let a = 0; a < k; a++) {
    M[a][a] = 1;
    for (let b = a + 1; b < k; b++) {
      // Eksiklik göstergeleri arasında phi katsayısı
      let n11 = 0;
      const ra = cols[a].raw;
      const rb = cols[b].raw;
      for (let i = 0; i < N; i++) if (ra[i] === null && rb[i] === null) n11++;
      const p1 = cols[a].missing;
      const p2 = cols[b].missing;
      const num = N * n11 - p1 * p2;
      const den = Math.sqrt(p1 * (N - p1) * p2 * (N - p2));
      M[a][b] = M[b][a] = den > 0 ? num / den : NaN;
    }
  }
  return { names: cols.map((c) => c.name), phi: M };
}

// ---------- Sorunlar ----------
const SEV_ORDER = { yüksek: 0, orta: 1, düşük: 2, bilgi: 3 };

function buildIssues(p, meta) {
  const issues = [];
  const add = (o) => issues.push(o);
  if (p.dupCount > 0) {
    add({
      severity: p.dupRate > 0.05 ? 'yüksek' : 'orta',
      category: 'Tekrar',
      title: `${fmtInt(p.dupCount)} tekrar eden satır`,
      detail: `Satırların ${pct(p.dupRate)} kadarı birebir aynı. Model eğitiminde ağırlığı bozar ve sayımları şişirir.`,
      fix: { type: 'dropDuplicates', label: 'Tekrarları sil' },
    });
  }
  if (meta && meta.malformedRows > 0) {
    add({
      severity: 'orta',
      category: 'Yapı',
      title: `${fmtInt(meta.malformedRows)} satırda sütun sayısı uyuşmuyor`,
      detail: 'Bu satırlar başlıktan daha az ya da daha fazla hücre içeriyor. Eksik hücreler boş sayıldı, fazlası kırpıldı.',
    });
  }
  for (const c of p.columns) {
    const col = c.name;
    if (c.type === 'empty') {
      add({ severity: 'yüksek', category: 'Eksik', column: col, title: 'Sütun tamamen boş', detail: 'Hiç değer yok; analize katkısı sıfır.', fix: { type: 'dropColumn', col, label: 'Sütunu sil' } });
      continue;
    }
    if (c.missingRate > 0) {
      const numericish = c.type === 'numeric';
      const fill = numericish ? { type: 'fillMissing', col, method: 'median', label: 'Medyanla doldur' } : { type: 'fillMissing', col, method: 'mode', label: 'En sık değerle doldur' };
      if (c.missingRate > 0.5) add({ severity: 'yüksek', category: 'Eksik', column: col, title: `${pct(c.missingRate)} eksik`, detail: 'Değerlerin yarısından fazlası yok. Sütunu atmak ya da eksikliği ayrı bir bilgi olarak ele almak gerekebilir.', fix: { type: 'dropColumn', col, label: 'Sütunu sil' }, alt: fill });
      else add({ severity: c.missingRate > 0.05 ? 'orta' : 'düşük', category: 'Eksik', column: col, title: `${fmtInt(c.missing)} eksik değer (${pct(c.missingRate)})`, detail: numericish ? 'Sayısal sütunda medyan, aykırı değerlere ortalamadan daha dayanıklıdır.' : 'Kategorik sütunda en sık değer ya da "Bilinmiyor" etiketi kullanılabilir.', fix: fill });
    }
    if (c.distinct === 1 && c.n > 1) add({ severity: 'orta', category: 'Değişkenlik', column: col, title: 'Tek bir değer içeriyor (sabit sütun)', detail: `Tüm dolu hücreler "${esc(c.top[0][0])}". Bilgi taşımaz.`, fix: { type: 'dropColumn', col, label: 'Sütunu sil' } });
    if (c.type === 'numeric' && c.badCount > 0) add({ severity: 'orta', category: 'Tutarlılık', column: col, title: `${fmtInt(c.badCount)} sayı olmayan değer`, detail: `Sayısal sütunda metin var: ${c.badExamples.map((x) => `"${esc(x)}"`).join(', ')}`, fix: { type: 'toNumeric', col, mode: c.numMode, label: 'Sayıya çevir (geçersizler boş olur)' } });
    if (c.type === 'numeric' && c.numMode === 'comma') add({ severity: 'bilgi', category: 'Biçim', column: col, title: 'Türkçe sayı biçimi algılandı (1.234,56)', detail: 'Değerler doğru okundu. Diğer araçlarla uyum için standart biçime (1234.56) çevirebilirsin.', fix: { type: 'toNumeric', col, mode: 'comma', label: 'Standart biçime çevir' } });
    if (c.type === 'date' && c.badCount > 0) add({ severity: 'düşük', category: 'Tutarlılık', column: col, title: `${fmtInt(c.badCount)} okunamayan tarih`, detail: 'Bu değerler tarih olarak çözümlenemedi ve analizde boş sayıldı.' });
    if (c.whitespace > 0) add({ severity: 'düşük', category: 'Tutarlılık', column: col, title: `${fmtInt(c.whitespace)} değerde baş/son boşluk`, detail: '"Ankara" ile "Ankara " farklı kategori sayılır.', fix: { type: 'trim', col, label: 'Boşlukları kırp' } });
    if (c.variants && c.variants.length) {
      const ex = c.variants.slice(0, 3).map((g) => g.map((x) => `"${esc(x[0])}"`).join(' / ')).join('; ');
      add({ severity: 'orta', category: 'Tutarlılık', column: col, title: `${fmtInt(c.variants.length)} grupta yazım farkı`, detail: `Aynı değer farklı yazılmış: ${ex}`, fix: { type: 'unifyVariants', col, label: 'En sık yazımda birleştir' } });
    }
    if (c.type === 'numeric' && c.stats && c.stats.outIQR > 0) {
      const rate = c.stats.outIQR / c.stats.n;
      add({ severity: rate > 0.05 ? 'orta' : 'düşük', category: 'Aykırı değer', column: col, title: `${fmtInt(c.stats.outIQR)} aykırı değer (IQR), ${fmtInt(c.stats.outZ)} (Z > 3)`, detail: `Beklenen aralık ${fmt(c.stats.lowerFence)} – ${fmt(c.stats.upperFence)}. Gerçek bir uç değer mi, giriş hatası mı kontrol et.`, fix: { type: 'clip', col, label: 'Sınırlara kırp' } });
    }
    if (c.type === 'numeric' && c.stats && Math.abs(c.stats.skew) > 2 && c.stats.min >= 0) add({ severity: 'bilgi', category: 'Dağılım', column: col, title: `Güçlü çarpıklık (${fmt(c.stats.skew)})`, detail: 'Değerler bir uçta yığılmış. Doğrusal modellerde log dönüşümü işe yarayabilir.', fix: { type: 'log1p', col, label: 'log(1+x) uygula' } });
    if (c.type === 'categorical' && c.distinct > 50 && c.distinct / c.n > 0.5) add({ severity: 'bilgi', category: 'Kardinalite', column: col, title: `Çok fazla farklı değer (${fmtInt(c.distinct)})`, detail: 'One-hot kodlama çok sayıda sütun üretir. Gruplama ya da hedef kodlama düşün.' });
    if (c.type === 'id') add({ severity: 'bilgi', category: 'Kimlik', column: col, title: 'Kimlik (ID) sütunu gibi görünüyor', detail: 'Her satırda farklı. Modele özellik olarak verilmemeli.' });
    if (c.pii) add({ severity: c.pii.confidence === 'yüksek' ? 'yüksek' : 'orta', category: 'Kişisel veri', column: col, title: `Olası kişisel veri: ${c.pii.kind}`, detail: `${c.pii.rate !== null ? `Değerlerin ${pct(c.pii.rate)} kadarı bu kalıba uyuyor. ` : 'Sütun adı kişisel bilgiye işaret ediyor. '}Paylaşmadan önce maskele (KVKK).`, fix: { type: 'mask', col, label: 'Maskele' } });
  }
  issues.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
  return issues;
}

// ---------- Skorlar ----------
const clamp01 = (x) => Math.max(0, Math.min(1, x));

function healthScore(p, meta) {
  const completeness = 30 * clamp01(1 - p.missingRate / 0.25);
  const uniqueness = 25 * clamp01(1 - p.dupRate / 0.2);
  let weight = 0;
  for (const c of p.columns) {
    if (c.type === 'numeric' && c.badCount > 0) weight += Math.min(1, 0.4 + c.badCount / c.n);
    if (c.variants && c.variants.length) weight += 0.6;
    if (c.whitespace > 0) weight += 0.25;
    if (c.type === 'empty' || (c.distinct === 1 && c.n > 1)) weight += 0.5;
  }
  const malformedRate = meta && p.N ? (meta.malformedRows || 0) / p.N : 0;
  const consistency = 25 * clamp01(1 - weight / Math.max(1, p.M) - malformedRate * 2);
  const nums = p.columns.filter((c) => c.type === 'numeric' && c.stats && c.stats.n);
  const avgOut = nums.length ? nums.reduce((s, c) => s + c.stats.outIQR / c.stats.n, 0) / nums.length : 0;
  const outliers = 20 * clamp01(1 - avgOut / 0.1);
  const total = Math.round(completeness + uniqueness + consistency + outliers);
  return {
    total,
    parts: [
      { key: 'Tamlık', note: 'eksik hücreler', score: completeness, max: 30 },
      { key: 'Tekillik', note: 'tekrar eden satırlar', score: uniqueness, max: 25 },
      { key: 'Tutarlılık', note: 'tip, yazım, biçim', score: consistency, max: 25 },
      { key: 'Aykırı değer dengesi', note: 'IQR dışı oran', score: outliers, max: 20 },
    ],
    verdict: verdict(total),
  };
}

export function verdict(score) {
  if (score >= 85) return { label: 'Berrak', tone: 'good', text: 'Veri temiz görünüyor; doğrudan analize geçebilirsin.' };
  if (score >= 70) return { label: 'Hafif bulanık', tone: 'ok', text: 'Birkaç küçük düzeltmeyle güvenle kullanılabilir.' };
  if (score >= 50) return { label: 'Bulanık', tone: 'warn', text: 'Analizden önce temizlik gerekiyor; sonuçlar yanıltıcı olabilir.' };
  return { label: 'Karanlık', tone: 'bad', text: 'Ciddi kalite sorunları var. Önce sorunlar sekmesindeki adımları uygula.' };
}

export function usableFeatures(columns, exclude = null) {
  return columns.filter((c) => c.name !== exclude && ['numeric', 'categorical', 'boolean', 'date'].includes(c.type) && c.distinct > 1 && !(c.type === 'categorical' && c.distinct > 200));
}

function readinessScore(p) {
  const usable = usableFeatures(p.columns).length;
  const size = 25 * clamp01(Math.log10(Math.max(1, p.N)) / 3);
  const completeness = 25 * clamp01(1 - p.missingRate / 0.3);
  const quality = 25 * (p.M ? usable / p.M : 0) * (1 - Math.min(0.5, p.dupRate * 2));
  const ratio = 25 * clamp01(usable ? p.N / usable / 20 : 0);
  const total = Math.round(size + completeness + quality + ratio);
  return {
    total,
    usable,
    parts: [
      { key: 'Örnek sayısı', note: `${fmtInt(p.N)} satır (≥1000 ideal)`, score: size, max: 25 },
      { key: 'Tamlık', note: `${pct(p.missingRate)} eksik`, score: completeness, max: 25 },
      { key: 'Özellik kalitesi', note: `${usable}/${p.M} sütun kullanılabilir`, score: quality, max: 25 },
      { key: 'Satır / özellik oranı', note: usable ? `${fmt(p.N / usable, 0)} satır/özellik (≥20 ideal)` : 'kullanılabilir özellik yok', score: ratio, max: 25 },
    ],
    verdict: verdict(total),
  };
}

// ---------- İçgörüler (kural tabanlı, yerel) ----------
function buildInsights(p) {
  const out = [];
  const tc = p.typeCounts;
  out.push(`Veri setinde <strong>${fmtInt(p.N)} satır</strong> ve <strong>${fmtInt(p.M)} sütun</strong> var: ${tc.numeric || 0} sayısal, ${tc.categorical || 0} kategorik${tc.date ? `, ${tc.date} tarih` : ''}${tc.boolean ? `, ${tc.boolean} evet/hayır` : ''}${tc.text ? `, ${tc.text} serbest metin` : ''}${tc.id ? `, ${tc.id} kimlik` : ''}.`);
  const worst = [...p.columns].sort((a, b) => b.missingRate - a.missingRate)[0];
  if (worst && worst.missingRate > 0) out.push(`En çok eksik olan sütun <strong>${esc(worst.name)}</strong>: değerlerin <strong>${pct(worst.missingRate)}</strong> kadarı yok.`);
  else out.push('Hiçbir sütunda <strong>eksik değer yok</strong>.');
  const top = p.relations.pairs.find((x) => x.kind === 'sayısal–sayısal');
  if (top && Math.abs(top.value) >= 0.3) out.push(`En güçlü doğrusal ilişki <strong>${esc(top.a)}</strong> ile <strong>${esc(top.b)}</strong> arasında (r = ${fmt(top.value)}). ${top.value > 0 ? 'Biri artarken diğeri de artıyor.' : 'Biri artarken diğeri azalıyor.'}`);
  const skewed = p.columns.filter((c) => c.type === 'numeric' && c.stats && Number.isFinite(c.stats.skew)).sort((a, b) => Math.abs(b.stats.skew) - Math.abs(a.stats.skew))[0];
  if (skewed && Math.abs(skewed.stats.skew) > 1) out.push(`<strong>${esc(skewed.name)}</strong> ${skewed.stats.skew > 0 ? 'sağa' : 'sola'} çarpık: ortalama ${fmt(skewed.stats.mean)}, medyan ${fmt(skewed.stats.median)}. Tipik değeri anlatmak için <strong>medyan</strong> daha dürüst.`);
  const dom = p.columns.filter((c) => (c.type === 'categorical' || c.type === 'boolean') && c.top.length && c.distinct > 1).map((c) => ({ c, r: c.top[0][1] / c.n })).sort((a, b) => b.r - a.r)[0];
  if (dom && dom.r > 0.7) out.push(`<strong>${esc(dom.c.name)}</strong> sütununda "${esc(dom.c.top[0][0])}" baskın (${pct(dom.r)}). Bu sütun hedefse sınıf dengesizliğine dikkat.`);
  const dates = p.columns.filter((c) => c.type === 'date' && Number.isFinite(c.dateMin));
  if (dates.length) {
    const d = dates[0];
    out.push(`<strong>${esc(d.name)}</strong> ${fmtDate(d.dateMin)} ile ${fmtDate(d.dateMax)} arasını kapsıyor (${fmtInt(d.spanDays)} gün).`);
  }
  const pii = p.columns.filter((c) => c.pii);
  if (pii.length) out.push(`<strong>${pii.length} sütunda olası kişisel veri</strong> var (${pii.slice(0, 4).map((c) => esc(c.name)).join(', ')}). Paylaşmadan önce maskelemeyi unutma.`);
  if (p.dupCount) out.push(`<strong>${fmtInt(p.dupCount)} satır</strong> birebir tekrar ediyor.`);
  return out;
}

// ---------- Ana giriş ----------
export async function profileTable(table, onProgress = () => {}) {
  const { headers, rows } = table;
  const N = rows.length;
  const M = headers.length;
  const columns = [];
  for (let j = 0; j < M; j++) {
    columns.push(profileColumn(headers[j], rows, j));
    if (j % 3 === 2) {
      onProgress(`Sütunlar okunuyor… ${j + 1}/${M}`);
      await yieldUI();
    }
  }
  onProgress('Tekrarlar ve eksiklik desenleri aranıyor…');
  await yieldUI();
  const seen = new Set();
  let dupCount = 0;
  let completeRows = 0;
  for (let i = 0; i < N; i++) {
    const r = rows[i];
    const key = r.join('\u0001');
    if (seen.has(key)) dupCount++;
    else seen.add(key);
    let complete = true;
    for (let j = 0; j < M; j++) if (columns[j].raw[i] === null) { complete = false; break; }
    if (complete) completeRows++;
  }
  let missingCells = 0;
  const typeCounts = {};
  for (const c of columns) {
    missingCells += c.missing;
    typeCounts[c.type] = (typeCounts[c.type] || 0) + 1;
  }
  onProgress('İlişkiler hesaplanıyor…');
  await yieldUI();
  const relations = await computeRelations(columns, N);
  const p = {
    N,
    M,
    columns,
    typeCounts,
    missingCells,
    missingRate: N * M ? missingCells / (N * M) : 0,
    completeRows,
    dupCount,
    dupRate: N ? dupCount / N : 0,
    relations,
    missingPatterns: missingPatterns(columns, N),
    meta: table.meta || {},
  };
  p.issues = buildIssues(p, table.meta);
  p.health = healthScore(p, table.meta);
  p.readiness = readinessScore(p);
  p.insights = buildInsights(p);
  return p;
}

export const TYPE_LABEL = {
  numeric: 'Sayısal',
  categorical: 'Kategorik',
  boolean: 'Evet/Hayır',
  date: 'Tarih',
  text: 'Serbest metin',
  id: 'Kimlik',
  empty: 'Boş',
};
