// Saf istatistik fonksiyonları. Eksik değerler NaN (sayısal) ya da null (kategorik) olarak gelir.

/** NaN olmayan değerleri sıralı Float64Array olarak döndürür. */
export function sortedFinite(values) {
  let n = 0;
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) n++;
  const out = new Float64Array(n);
  let k = 0;
  for (let i = 0; i < values.length; i++) if (Number.isFinite(values[i])) out[k++] = values[i];
  out.sort();
  return out;
}

/** pandas / numpy ile aynı (doğrusal enterpolasyon, "type 7") çeyreklik. */
export function quantileSorted(sorted, q) {
  const n = sorted.length;
  if (!n) return NaN;
  const pos = (n - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Tek geçişte özet istatistikler (Welford). */
export function describe(values) {
  const sorted = sortedFinite(values);
  const n = sorted.length;
  if (!n) return { n: 0 };
  let mean = 0;
  let m2 = 0;
  for (let i = 0; i < n; i++) {
    const d = sorted[i] - mean;
    mean += d / (i + 1);
    m2 += d * (sorted[i] - mean);
  }
  const variance = n > 1 ? m2 / (n - 1) : 0;
  const std = Math.sqrt(variance);
  let m3 = 0;
  let m4 = 0;
  let zeros = 0;
  let negatives = 0;
  let integers = 0;
  for (let i = 0; i < n; i++) {
    const v = sorted[i];
    const d = v - mean;
    m3 += d * d * d;
    m4 += d * d * d * d;
    if (v === 0) zeros++;
    if (v < 0) negatives++;
    if (Number.isInteger(v)) integers++;
  }
  // Popülasyon momentlerinden çarpıklık/basıklık (pandas'ın düzeltilmiş hali)
  let skew = NaN;
  let kurtosis = NaN;
  const pv = m2 / n;
  if (pv > 0 && n > 2) {
    const g1 = m3 / n / Math.pow(pv, 1.5);
    skew = (Math.sqrt(n * (n - 1)) / (n - 2)) * g1;
  }
  if (pv > 0 && n > 3) {
    const g2 = m4 / n / (pv * pv) - 3;
    kurtosis = ((n - 1) / ((n - 2) * (n - 3))) * ((n + 1) * g2 + 6);
  }
  const q1 = quantileSorted(sorted, 0.25);
  const median = quantileSorted(sorted, 0.5);
  const q3 = quantileSorted(sorted, 0.75);
  const iqr = q3 - q1;
  const lowerFence = q1 - 1.5 * iqr;
  const upperFence = q3 + 1.5 * iqr;
  let outIQR = 0;
  let outZ = 0;
  for (let i = 0; i < n; i++) {
    const v = sorted[i];
    if (v < lowerFence || v > upperFence) outIQR++;
    if (std > 0 && Math.abs((v - mean) / std) > 3) outZ++;
  }
  // Aynı değer tekrarlarından bağımsız tekil sayısı
  let distinct = n ? 1 : 0;
  for (let i = 1; i < n; i++) if (sorted[i] !== sorted[i - 1]) distinct++;
  return {
    n,
    mean,
    std,
    variance,
    min: sorted[0],
    max: sorted[n - 1],
    q1,
    median,
    q3,
    iqr,
    p05: quantileSorted(sorted, 0.05),
    p95: quantileSorted(sorted, 0.95),
    skew,
    kurtosis,
    zeros,
    negatives,
    isInteger: integers === n,
    lowerFence,
    upperFence,
    outIQR,
    outZ,
    distinct,
    sorted,
  };
}

export function pearson(x, y) {
  let n = 0;
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i];
    const b = y[i];
    if (Number.isFinite(a) && Number.isFinite(b)) {
      n++;
      sx += a;
      sy += b;
    }
  }
  if (n < 3) return { r: NaN, n };
  const mx = sx / n;
  const my = sy / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    const a = x[i];
    const b = y[i];
    if (Number.isFinite(a) && Number.isFinite(b)) {
      const dx = a - mx;
      const dy = b - my;
      sxy += dx * dy;
      sxx += dx * dx;
      syy += dy * dy;
    }
  }
  if (sxx === 0 || syy === 0) return { r: NaN, n };
  return { r: Math.max(-1, Math.min(1, sxy / Math.sqrt(sxx * syy))), n };
}

/** Eşit değerlere ortalama sıra verir. */
function ranks(values) {
  const idx = [];
  for (let i = 0; i < values.length; i++) idx.push(i);
  idx.sort((a, b) => values[a] - values[b]);
  const r = new Float64Array(values.length);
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

export function spearman(x, y) {
  const xs = [];
  const ys = [];
  for (let i = 0; i < x.length; i++) {
    if (Number.isFinite(x[i]) && Number.isFinite(y[i])) {
      xs.push(x[i]);
      ys.push(y[i]);
    }
  }
  if (xs.length < 3) return { r: NaN, n: xs.length };
  return pearson(ranks(xs), ranks(ys));
}

/** Kategorik değerleri en sık K kategoriye indirger, gerisini "Diğer" yapar. */
export function encodeTop(values, k = 30) {
  const counts = new Map();
  for (const v of values) if (v !== null) counts.set(v, (counts.get(v) || 0) + 1);
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, k).map((e) => e[0]);
  const index = new Map(top.map((v, i) => [v, i]));
  const other = top.length;
  const codes = new Int32Array(values.length);
  let hasOther = false;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v === null) codes[i] = -1;
    else if (index.has(v)) codes[i] = index.get(v);
    else {
      codes[i] = other;
      hasOther = true;
    }
  }
  return { codes, levels: hasOther ? [...top, 'Diğer'] : top };
}

/** Cramér's V (yanlılık düzeltmeli, Bergsma 2013). İki kategorik değişken arası ilişki 0–1. */
export function cramersV(codesA, kA, codesB, kB) {
  const table = new Float64Array(kA * kB);
  let n = 0;
  for (let i = 0; i < codesA.length; i++) {
    const a = codesA[i];
    const b = codesB[i];
    if (a >= 0 && b >= 0) {
      table[a * kB + b]++;
      n++;
    }
  }
  if (n < 5) return NaN;
  const rowSum = new Float64Array(kA);
  const colSum = new Float64Array(kB);
  for (let a = 0; a < kA; a++) for (let b = 0; b < kB; b++) {
    rowSum[a] += table[a * kB + b];
    colSum[b] += table[a * kB + b];
  }
  const r = rowSum.filter((v) => v > 0).length;
  const c = colSum.filter((v) => v > 0).length;
  if (r < 2 || c < 2) return NaN;
  let chi2 = 0;
  for (let a = 0; a < kA; a++) for (let b = 0; b < kB; b++) {
    const e = (rowSum[a] * colSum[b]) / n;
    if (e > 0) chi2 += ((table[a * kB + b] - e) ** 2) / e;
  }
  const phi2 = chi2 / n;
  const phi2c = Math.max(0, phi2 - ((r - 1) * (c - 1)) / (n - 1));
  const rc = r - ((r - 1) ** 2) / (n - 1);
  const cc = c - ((c - 1) ** 2) / (n - 1);
  const denom = Math.min(rc - 1, cc - 1);
  if (denom <= 0) return NaN;
  return Math.min(1, Math.sqrt(phi2c / denom));
}

/** Korelasyon oranı η: kategorik → sayısal ilişki (0–1). */
export function correlationRatio(codes, k, values) {
  const sum = new Float64Array(k);
  const cnt = new Float64Array(k);
  let total = 0;
  let n = 0;
  for (let i = 0; i < codes.length; i++) {
    const c = codes[i];
    const v = values[i];
    if (c >= 0 && Number.isFinite(v)) {
      sum[c] += v;
      cnt[c]++;
      total += v;
      n++;
    }
  }
  if (n < 5) return NaN;
  const mean = total / n;
  let between = 0;
  let groups = 0;
  for (let c = 0; c < k; c++) if (cnt[c] > 0) {
    between += cnt[c] * (sum[c] / cnt[c] - mean) ** 2;
    groups++;
  }
  let totalSS = 0;
  for (let i = 0; i < codes.length; i++) {
    if (codes[i] >= 0 && Number.isFinite(values[i])) totalSS += (values[i] - mean) ** 2;
  }
  if (totalSS === 0 || groups < 2 || n <= groups) return NaN;
  // Küçük gruplarda η şişer; düzeltilmiş η² kullan (çok kategorili seyrek sütunlarda sahte ilişkiyi önler)
  const eta2 = between / totalSS;
  const adj = 1 - ((1 - eta2) * (n - 1)) / (n - groups);
  return Math.sqrt(Math.max(0, adj));
}

/** Histogram için Freedman–Diaconis kuralıyla kutu sayısı (10–50 arası). */
export function histogram(sorted, maxBins = 50) {
  const n = sorted.length;
  if (!n) return { edges: [], counts: [] };
  const min = sorted[0];
  const max = sorted[n - 1];
  if (min === max) return { edges: [min, max], counts: [n] };
  const iqr = quantileSorted(sorted, 0.75) - quantileSorted(sorted, 0.25);
  let bins = iqr > 0 ? Math.ceil((max - min) / (2 * iqr * Math.cbrt(1 / n))) : Math.ceil(Math.sqrt(n));
  bins = Math.max(10, Math.min(maxBins, bins || 10));
  const width = (max - min) / bins;
  const counts = new Array(bins).fill(0);
  for (let i = 0; i < n; i++) {
    let b = Math.floor((sorted[i] - min) / width);
    if (b >= bins) b = bins - 1;
    counts[b]++;
  }
  const edges = [];
  for (let i = 0; i <= bins; i++) edges.push(min + i * width);
  return { edges, counts };
}
