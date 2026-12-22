// Temizleme adımları: her adım orijinal veriden yeniden uygulanır (geri al / yinele güvenli).
// Her adım için eşdeğer pandas kodu da üretilir.

import { isMissing, detectNumberMode, parseNum, foldKey } from './profile.js';
import { quantileSorted } from './stats.js';

const py = (s) => JSON.stringify(String(s));

function colIndex(t, col) {
  return t.headers.indexOf(col);
}
function numStr(v, mode) {
  const s = String(Number(v.toPrecision(12)));
  return mode === 'comma' ? s.replace('.', ',') : s;
}
function columnNumbers(t, j) {
  const strs = [];
  for (const r of t.rows) if (!isMissing(r[j])) strs.push(r[j]);
  const mode = detectNumberMode(strs.slice(0, 5000));
  const vals = [];
  for (const s of strs) {
    const v = parseNum(s, mode);
    if (Number.isFinite(v)) vals.push(v);
  }
  return { mode, vals };
}

export const STEP_LABEL = {
  dropDuplicates: () => 'Tekrar eden satırları sil',
  dropColumn: (s) => `"${s.col}" sütununu sil`,
  fillMissing: (s) => `"${s.col}" eksiklerini ${{ mean: 'ortalama', median: 'medyan', mode: 'en sık değer', constant: `"${s.value}"` }[s.method]} ile doldur`,
  dropMissingRows: (s) => (s.col === '*' ? 'Eksik değeri olan tüm satırları sil' : `"${s.col}" boş olan satırları sil`),
  trim: (s) => `"${s.col}" baş/son boşlukları kırp`,
  unifyVariants: (s) => `"${s.col}" yazım farklarını birleştir`,
  clip: (s) => `"${s.col}" aykırı değerleri IQR sınırlarına kırp`,
  toNumeric: (s) => `"${s.col}" sütununu standart sayıya çevir`,
  log1p: (s) => `"${s.col}" sütununa log(1+x) uygula`,
  mask: (s) => `"${s.col}" kişisel veriyi maskele`,
  rename: (s) => `"${s.col}" → "${s.to}" olarak yeniden adlandır`,
};

const APPLY = {
  dropDuplicates(t) {
    const seen = new Set();
    const before = t.rows.length;
    t.rows = t.rows.filter((r) => {
      const k = r.join('\u0001');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    return { affected: before - t.rows.length };
  },
  dropColumn(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    t.headers.splice(j, 1);
    for (const r of t.rows) r.splice(j, 1);
    return { affected: 1 };
  },
  fillMissing(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    let fill;
    if (s.method === 'mean' || s.method === 'median') {
      const { mode, vals } = columnNumbers(t, j);
      if (!vals.length) return { skipped: true };
      let v;
      if (s.method === 'mean') v = vals.reduce((a, b) => a + b, 0) / vals.length;
      else v = quantileSorted(Float64Array.from(vals).sort(), 0.5);
      fill = numStr(v, mode);
    } else if (s.method === 'mode') {
      const counts = new Map();
      for (const r of t.rows) if (!isMissing(r[j])) {
        const v = r[j].trim();
        counts.set(v, (counts.get(v) || 0) + 1);
      }
      if (!counts.size) return { skipped: true };
      fill = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    } else fill = String(s.value ?? '');
    let n = 0;
    for (const r of t.rows) if (isMissing(r[j])) {
      r[j] = fill;
      n++;
    }
    return { affected: n, fill };
  },
  dropMissingRows(t, s) {
    const before = t.rows.length;
    if (s.col === '*') t.rows = t.rows.filter((r) => r.every((v) => !isMissing(v)));
    else {
      const j = colIndex(t, s.col);
      if (j < 0) return { skipped: true };
      t.rows = t.rows.filter((r) => !isMissing(r[j]));
    }
    return { affected: before - t.rows.length };
  },
  trim(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    let n = 0;
    for (const r of t.rows) {
      const v = r[j].replace(/\s+/g, ' ').trim();
      if (v !== r[j]) {
        r[j] = v;
        n++;
      }
    }
    return { affected: n };
  },
  unifyVariants(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    const counts = new Map();
    for (const r of t.rows) if (!isMissing(r[j])) {
      const v = r[j].trim();
      counts.set(v, (counts.get(v) || 0) + 1);
    }
    const best = new Map();
    for (const [v, c] of counts) {
      const k = foldKey(v);
      const cur = best.get(k);
      if (!cur || c > cur[1]) best.set(k, [v, c]);
    }
    const mapping = {};
    for (const [v] of counts) {
      const target = best.get(foldKey(v))[0];
      if (target !== v) mapping[v] = target;
    }
    let n = 0;
    for (const r of t.rows) {
      if (isMissing(r[j])) continue;
      const v = r[j].trim();
      if (mapping[v] !== undefined) {
        r[j] = mapping[v];
        n++;
      }
    }
    return { affected: n, mapping };
  },
  clip(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    const { mode, vals } = columnNumbers(t, j);
    if (vals.length < 4) return { skipped: true };
    const sorted = Float64Array.from(vals).sort();
    const q1 = quantileSorted(sorted, 0.25);
    const q3 = quantileSorted(sorted, 0.75);
    const lo = q1 - 1.5 * (q3 - q1);
    const hi = q3 + 1.5 * (q3 - q1);
    let n = 0;
    for (const r of t.rows) {
      if (isMissing(r[j])) continue;
      const v = parseNum(r[j], mode);
      if (!Number.isFinite(v)) continue;
      if (v < lo) {
        r[j] = numStr(lo, mode);
        n++;
      } else if (v > hi) {
        r[j] = numStr(hi, mode);
        n++;
      }
    }
    return { affected: n, lo, hi };
  },
  toNumeric(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    const strs = t.rows.map((r) => r[j]).filter((v) => !isMissing(v));
    const mode = s.mode || detectNumberMode(strs.slice(0, 5000));
    let n = 0;
    for (const r of t.rows) {
      if (isMissing(r[j])) continue;
      const v = parseNum(r[j], mode);
      const out = Number.isFinite(v) ? String(v) : '';
      if (out !== r[j]) {
        r[j] = out;
        n++;
      }
    }
    return { affected: n, mode };
  },
  log1p(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    const strs = t.rows.map((r) => r[j]).filter((v) => !isMissing(v));
    const mode = detectNumberMode(strs.slice(0, 5000));
    let n = 0;
    for (const r of t.rows) {
      if (isMissing(r[j])) continue;
      const v = parseNum(r[j], mode);
      r[j] = Number.isFinite(v) && v > -1 ? String(Number(Math.log1p(v).toPrecision(10))) : '';
      n++;
    }
    return { affected: n };
  },
  mask(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0) return { skipped: true };
    let n = 0;
    for (const r of t.rows) {
      if (isMissing(r[j])) continue;
      r[j] = r[j].trim().replace(/^(.{0,2})[^@]*/u, '$1***');
      n++;
    }
    return { affected: n };
  },
  rename(t, s) {
    const j = colIndex(t, s.col);
    if (j < 0 || !s.to || t.headers.includes(s.to)) return { skipped: true };
    t.headers[j] = s.to;
    return { affected: 1 };
  },
};

/** Orijinal tabloya adımları sırayla uygular; orijinale dokunmaz. */
export function applySteps(original, steps) {
  const t = { ...original, headers: original.headers.slice(), rows: original.rows.map((r) => r.slice()), meta: { ...original.meta } };
  const results = [];
  for (const s of steps) {
    const fn = APPLY[s.type];
    results.push(fn ? fn(t, s) : { skipped: true });
  }
  return { table: t, results };
}

// ---------- pandas kodu ----------
function readLine(meta, name, profile) {
  const file = py(name || 'veri.csv');
  if (meta.format === 'Excel') return `df = pd.read_excel(${file}, sheet_name=${py(meta.sheet || 0)})`;
  if (meta.format === 'JSON') return `df = pd.json_normalize(pd.read_json(${file}).to_dict("records"))`;
  const args = [file];
  if (meta.delimiter && meta.delimiter !== ',') args.push(`sep=${py(meta.delimiter)}`);
  if (meta.encoding && meta.encoding.startsWith('Windows-1254')) args.push('encoding="cp1254"');
  if (profile && profile.columns.some((c) => c.type === 'numeric' && c.numMode === 'comma')) {
    args.push('decimal=","', 'thousands="."');
    // Binlik ayırıcı tarihleri ("07.01.2019") ve kodları sayıya çevirmesin
    const keep = profile.columns.filter((c) => c.type !== 'numeric').map((c) => `${py(c.name)}: str`);
    if (keep.length) args.push(`dtype={${keep.join(', ')}}`);
  }
  args.push('na_values=["-", "--", "?", "nil", "undefined"]');
  return `df = pd.read_csv(${args.join(', ')})`;
}

const CODE = {
  dropDuplicates: () => ['df = df.drop_duplicates().reset_index(drop=True)'],
  dropColumn: (s) => [`df = df.drop(columns=[${py(s.col)}])`],
  fillMissing: (s, r) => {
    const c = `df[${py(s.col)}]`;
    if (s.method === 'mean') return [`${c} = ${c}.fillna(${c}.mean())`];
    if (s.method === 'median') return [`${c} = ${c}.fillna(${c}.median())`];
    if (s.method === 'mode') return [`${c} = ${c}.fillna(${c}.mode().iloc[0])`];
    return [`${c} = ${c}.fillna(${py(r && r.fill !== undefined ? r.fill : s.value)})`];
  },
  dropMissingRows: (s) => (s.col === '*' ? ['df = df.dropna().reset_index(drop=True)'] : [`df = df.dropna(subset=[${py(s.col)}]).reset_index(drop=True)`]),
  trim: (s) => [`df[${py(s.col)}] = df[${py(s.col)}].str.replace(r"\\s+", " ", regex=True).str.strip()`],
  unifyVariants: (s, r) => {
    const m = r && r.mapping ? Object.entries(r.mapping).slice(0, 300) : [];
    if (!m.length) return [`# "${s.col}": birleştirilecek yazım farkı kalmadı`];
    const body = m.map(([a, b]) => `    ${py(a)}: ${py(b)},`).join('\n');
    return [`df[${py(s.col)}] = df[${py(s.col)}].replace({\n${body}\n})`];
  },
  clip: (s) => [
    `q1, q3 = df[${py(s.col)}].quantile([0.25, 0.75])`,
    `df[${py(s.col)}] = df[${py(s.col)}].clip(q1 - 1.5 * (q3 - q1), q3 + 1.5 * (q3 - q1))`,
  ],
  toNumeric: (s) => [`df[${py(s.col)}] = pd.to_numeric(df[${py(s.col)}], errors="coerce")`],
  log1p: (s) => [`df[${py(s.col)}] = np.log1p(df[${py(s.col)}].where(df[${py(s.col)}] > -1))`],
  mask: (s) => [`df[${py(s.col)}] = df[${py(s.col)}].where(df[${py(s.col)}].isna(), df[${py(s.col)}].astype(str).str.strip().str.replace(r"^(.{0,2})[^@]*", r"\\1***", regex=True))`],
  rename: (s) => [`df = df.rename(columns={${py(s.col)}: ${py(s.to)}})`],
};

export function pandasCode(original, steps, results, profile) {
  const lines = ['import pandas as pd', 'import numpy as np', '', '# Veriskop tarafından üretildi — tarayıcıda yaptığın adımların aynısı', readLine(original.meta || {}, original.name, profile), ''];
  steps.forEach((s, i) => {
    lines.push(`# ${i + 1}. ${STEP_LABEL[s.type] ? STEP_LABEL[s.type](s) : s.type}`);
    const r = results[i];
    if (r && r.skipped) lines.push('# (bu adım uygulanamadı, atlandı)');
    else lines.push(...CODE[s.type](s, r));
    lines.push('');
  });
  lines.push('df.to_csv("temiz_veri.csv", index=False)');
  return lines.join('\n');
}

// ---------- Dışa aktarım ----------
function csvCell(v, delim) {
  const s = String(v ?? '');
  return /["\r\n]/.test(s) || s.includes(delim) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function toCSV(t, delim = ',') {
  const out = [t.headers.map((h) => csvCell(h, delim)).join(delim)];
  for (const r of t.rows) out.push(r.map((v) => csvCell(v, delim)).join(delim));
  return '﻿' + out.join('\r\n');
}
export function toJSONText(t) {
  return JSON.stringify(t.rows.map((r) => Object.fromEntries(t.headers.map((h, j) => [h, isMissing(r[j]) ? null : r[j]]))), null, 1);
}
/** Excel için sayısal sütunları gerçek sayıya çevirir. */
export function toAOA(t, profile) {
  const numeric = new Map();
  if (profile) for (const c of profile.columns) if (c.type === 'numeric') numeric.set(c.name, c.numMode);
  const modes = t.headers.map((h) => numeric.get(h));
  const aoa = [t.headers.slice()];
  for (const r of t.rows) {
    aoa.push(r.map((v, j) => {
      if (isMissing(v)) return null;
      if (modes[j]) {
        const n = parseNum(v, modes[j]);
        return Number.isFinite(n) ? n : v;
      }
      return v;
    }));
  }
  return aoa;
}
