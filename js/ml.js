// ML öncesi denetim: hedef analizi, sızıntı taraması, tarayıcıda hızlı baz model, öneriler.

import { encodeTop, pearson, cramersV, correlationRatio, quantileSorted } from './stats.js';
import { rng, shuffleInPlace, yieldUI, fmt, pct, esc } from './util.js';
import { usableFeatures, verdict } from './profile.js';

const MAX_ROWS = 10000;
const MAX_FEATURES = 50;
const MAX_LEVELS = 10;
const MAX_CLASSES = 20;

export function taskType(col) {
  if (!col) return null;
  if ((col.type === 'numeric') && col.stats && col.stats.distinct > 15) return 'regression';
  if (col.distinct >= 2) return 'classification';
  return null;
}

/** Hedef sütunun sağlığı ve her özelliğin hedefle ilişkisi. */
export function analyzeTarget(profile, targetName) {
  const t = profile.columns.find((c) => c.name === targetName);
  const task = taskType(t);
  const info = { target: targetName, task, warnings: [], missing: t ? t.missing : 0, missingRate: t ? t.missingRate : 0 };
  if (!t || !task) {
    info.warnings.push('Bu sütun hedef olamaz: en az iki farklı değer gerekli.');
    return info;
  }
  if (t.missing > 0) info.warnings.push(`Hedefte ${pct(t.missingRate)} eksik var; bu satırlar eğitimde kullanılamaz.`);
  let tCodes = null;
  let tK = 0;
  if (task === 'classification') {
    const enc = encodeTop(t.raw, 50);
    tCodes = enc.codes;
    tK = enc.levels.length;
    const counts = new Array(tK).fill(0);
    for (const c of tCodes) if (c >= 0) counts[c]++;
    const total = counts.reduce((a, b) => a + b, 0);
    info.classes = enc.levels.map((l, i) => ({ label: l, count: counts[i], share: counts[i] / total })).sort((a, b) => b.count - a.count);
    const maxC = info.classes[0].count;
    const minC = info.classes[info.classes.length - 1].count;
    info.imbalance = minC ? maxC / minC : Infinity;
    if (t.distinct > MAX_CLASSES) info.warnings.push(`Hedefte ${t.distinct} farklı sınıf var. Baz model en sık ${MAX_CLASSES} sınıfla sınırlı; sınıfları gruplamayı düşün.`);
    if (info.imbalance >= 10) info.warnings.push(`Ciddi sınıf dengesizliği: en büyük sınıf en küçüğün ${fmt(info.imbalance, 1)} katı. Doğruluk (accuracy) yanıltır; dengeli doğruluk ve F1'e bak.`);
    else if (info.imbalance >= 3) info.warnings.push(`Orta düzey sınıf dengesizliği (${fmt(info.imbalance, 1)}:1). class_weight="balanced" kullanmayı düşün.`);
    if (info.classes.some((c) => c.count < 10)) info.warnings.push('Bazı sınıflarda 10\'dan az örnek var; model bu sınıfları öğrenemeyebilir.');
  } else {
    info.stats = t.stats;
    if (Math.abs(t.stats.skew) > 2) info.warnings.push('Hedef güçlü çarpık; log dönüşümü tahmin hatasını azaltabilir.');
  }

  const feats = usableFeatures(profile.columns, targetName);
  const assoc = [];
  for (const f of feats) {
    let v = NaN;
    let method = '';
    const fIsNum = f.type === 'numeric' || f.type === 'date';
    if (task === 'regression') {
      if (fIsNum) {
        v = Math.abs(pearson(f.num, t.num).r);
        method = '|r|';
      } else {
        const e = encodeTop(f.raw, 30);
        v = correlationRatio(e.codes, e.levels.length, t.num);
        method = 'η';
      }
    } else if (fIsNum) {
      v = correlationRatio(tCodes, tK, f.num);
      method = 'η';
    } else {
      const e = encodeTop(f.raw, 30);
      v = cramersV(e.codes, e.levels.length, tCodes, tK);
      method = 'V';
    }
    assoc.push({ name: f.name, type: f.type, value: v, method, leak: Number.isFinite(v) && v >= 0.95 });
  }
  assoc.sort((a, b) => (Number.isFinite(b.value) ? b.value : -1) - (Number.isFinite(a.value) ? a.value : -1));
  info.assoc = assoc;
  info.leaks = assoc.filter((a) => a.leak).map((a) => a.name);
  info.excluded = profile.columns.filter((c) => c.name !== targetName && !feats.includes(c)).map((c) => ({ name: c.name, reason: excludeReason(c) }));
  if (info.leaks.length) info.warnings.push(`Veri sızıntısı şüphesi: ${info.leaks.map((x) => `"${x}"`).join(', ')} hedefle neredeyse birebir ilişkili. Bu bilgi tahmin anında gerçekten var mı?`);
  return info;
}

function excludeReason(c) {
  if (c.type === 'id') return 'kimlik sütunu';
  if (c.type === 'text') return 'serbest metin';
  if (c.type === 'empty') return 'tamamen boş';
  if (c.distinct <= 1) return 'sabit değer';
  if (c.type === 'categorical' && c.distinct > 200) return 'çok fazla kategori';
  return 'uygun değil';
}

// ---------- Özellik matrisi ----------
function buildDesign(profile, info, opts) {
  const t = profile.columns.find((c) => c.name === info.target);
  const rand = rng(opts.seed || 7);
  let idx = [];
  for (let i = 0; i < profile.N; i++) if (t.raw[i] !== null && (info.task === 'classification' || Number.isFinite(t.num[i]))) idx.push(i);
  shuffleInPlace(idx, rand);
  if (idx.length > MAX_ROWS) idx = idx.slice(0, MAX_ROWS);
  const nTest = Math.max(1, Math.round(idx.length * 0.2));
  const testIdx = idx.slice(0, nTest);
  const trainIdx = idx.slice(nTest);

  // Hedef
  let y;
  let classes = null;
  let yMean = 0;
  let yStd = 1;
  if (info.task === 'classification') {
    const counts = new Map();
    for (const i of trainIdx) counts.set(t.raw[i], (counts.get(t.raw[i]) || 0) + 1);
    classes = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_CLASSES).map((e) => e[0]);
    const map = new Map(classes.map((c, k) => [c, k]));
    y = (i) => (map.has(t.raw[i]) ? map.get(t.raw[i]) : -1);
  } else {
    const vals = trainIdx.map((i) => t.num[i]);
    yMean = vals.reduce((a, b) => a + b, 0) / vals.length;
    yStd = Math.sqrt(vals.reduce((a, b) => a + (b - yMean) ** 2, 0) / Math.max(1, vals.length - 1)) || 1;
    y = (i) => (t.num[i] - yMean) / yStd;
  }

  const skip = new Set(opts.excludeLeaks ? info.leaks : []);
  const feats = usableFeatures(profile.columns, info.target).filter((f) => !skip.has(f.name)).slice(0, MAX_FEATURES);
  const enc = [];
  let d = 0;
  for (const f of feats) {
    if (f.type === 'numeric' || f.type === 'date') {
      const tv = Float64Array.from(trainIdx.map((i) => f.num[i]).filter(Number.isFinite)).sort();
      if (tv.length < 2) continue;
      const med = quantileSorted(tv, 0.5);
      let m = 0;
      for (const v of tv) m += v;
      m /= tv.length;
      let s = 0;
      for (const v of tv) s += (v - m) ** 2;
      s = Math.sqrt(s / (tv.length - 1));
      if (!(s > 0)) continue;
      enc.push({ name: f.name, kind: 'num', med, m, s, start: d, width: 1 });
      d += 1;
    } else {
      const counts = new Map();
      for (const i of trainIdx) {
        const v = f.raw[i];
        if (v !== null) counts.set(v, (counts.get(v) || 0) + 1);
      }
      const levels = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_LEVELS).map((e) => e[0]);
      if (levels.length < 2) continue;
      // İlk seviye referans; geri kalanlar + "diğer" göstergesi
      const map = new Map(levels.slice(1).map((l, k) => [l, k]));
      const width = levels.length; // (levels-1) + diğer
      enc.push({ name: f.name, kind: 'cat', map, levels, start: d, width });
      d += width;
    }
  }
  // Sütun referanslarını önbelleğe al (her satırda find çağırmamak için)
  const colByName = new Map(profile.columns.map((c) => [c.name, c]));
  const rowFast = (i) => {
    const x = new Float64Array(d);
    for (const e of enc) {
      const f = colByName.get(e.name);
      if (e.kind === 'num') {
        const v = Number.isFinite(f.num[i]) ? f.num[i] : e.med;
        x[e.start] = (v - e.m) / e.s;
      } else {
        const v = f.raw[i];
        if (v === null || v === e.levels[0]) continue;
        const k = e.map.get(v);
        x[e.start + (k === undefined ? e.width - 1 : k)] = 1;
      }
    }
    return x;
  };
  const pack = (ids) => {
    const X = [];
    const Y = [];
    for (const i of ids) {
      const yi = y(i);
      if (info.task === 'classification' && yi < 0) continue;
      X.push(rowFast(i));
      Y.push(yi);
    }
    return { X, Y };
  };
  return { train: pack(trainIdx), test: pack(testIdx), d, enc, classes, yMean, yStd, usedFeatures: enc.map((e) => e.name), skipped: [...skip] };
}

// ---------- Eğitim (Adam ile softmax / doğrusal regresyon) ----------
async function train(design, task, onProgress) {
  const { X, Y } = design.train;
  const d = design.d;
  const K = task === 'classification' ? design.classes.length : 1;
  const W = new Float64Array(K * d);
  const b = new Float64Array(K);
  const mW = new Float64Array(K * d);
  const vW = new Float64Array(K * d);
  const mb = new Float64Array(K);
  const vb = new Float64Array(K);
  const lr = 0.03;
  const l2 = 1e-4;
  const beta1 = 0.9;
  const beta2 = 0.999;
  const eps = 1e-8;
  const epochs = 40;
  const batch = 128;
  const order = X.map((_, i) => i);
  const rand = rng(11);
  let step = 0;
  const gW = new Float64Array(K * d);
  const gb = new Float64Array(K);
  const z = new Float64Array(K);
  for (let ep = 0; ep < epochs; ep++) {
    shuffleInPlace(order, rand);
    for (let s = 0; s < order.length; s += batch) {
      gW.fill(0);
      gb.fill(0);
      const end = Math.min(order.length, s + batch);
      for (let t = s; t < end; t++) {
        const i = order[t];
        const x = X[i];
        for (let k = 0; k < K; k++) {
          let acc = b[k];
          const off = k * d;
          for (let j = 0; j < d; j++) acc += W[off + j] * x[j];
          z[k] = acc;
        }
        if (task === 'classification') {
          let mx = -Infinity;
          for (let k = 0; k < K; k++) if (z[k] > mx) mx = z[k];
          let sum = 0;
          for (let k = 0; k < K; k++) {
            z[k] = Math.exp(z[k] - mx);
            sum += z[k];
          }
          for (let k = 0; k < K; k++) z[k] = z[k] / sum - (Y[i] === k ? 1 : 0);
        } else {
          z[0] -= Y[i];
        }
        for (let k = 0; k < K; k++) {
          const g = z[k];
          if (g === 0) continue;
          gb[k] += g;
          const off = k * d;
          for (let j = 0; j < d; j++) if (x[j] !== 0) gW[off + j] += g * x[j];
        }
      }
      const m = end - s;
      step++;
      const c1 = 1 - beta1 ** step;
      const c2 = 1 - beta2 ** step;
      for (let q = 0; q < K * d; q++) {
        const g = gW[q] / m + l2 * W[q];
        mW[q] = beta1 * mW[q] + (1 - beta1) * g;
        vW[q] = beta2 * vW[q] + (1 - beta2) * g * g;
        W[q] -= (lr * (mW[q] / c1)) / (Math.sqrt(vW[q] / c2) + eps);
      }
      for (let k = 0; k < K; k++) {
        const g = gb[k] / m;
        mb[k] = beta1 * mb[k] + (1 - beta1) * g;
        vb[k] = beta2 * vb[k] + (1 - beta2) * g * g;
        b[k] -= (lr * (mb[k] / c1)) / (Math.sqrt(vb[k] / c2) + eps);
      }
    }
    if (ep % 4 === 3) {
      onProgress(`Model eğitiliyor… ${Math.round(((ep + 1) / epochs) * 100)}%`);
      await yieldUI();
    }
  }
  return { W, b, K, d };
}

function predict(model, x, task) {
  const { W, b, K, d } = model;
  if (task === 'regression') {
    let acc = b[0];
    for (let j = 0; j < d; j++) acc += W[j] * x[j];
    return acc;
  }
  let best = 0;
  let bestV = -Infinity;
  for (let k = 0; k < K; k++) {
    let acc = b[k];
    const off = k * d;
    for (let j = 0; j < d; j++) acc += W[off + j] * x[j];
    if (acc > bestV) {
      bestV = acc;
      best = k;
    }
  }
  return best;
}

function evaluate(model, X, Y, task, K, yStd) {
  if (task === 'regression') {
    let sse = 0;
    let sst = 0;
    let sae = 0;
    let my = 0;
    for (const v of Y) my += v;
    my /= Y.length || 1;
    for (let i = 0; i < X.length; i++) {
      const p = predict(model, X[i], task);
      sse += (p - Y[i]) ** 2;
      sst += (Y[i] - my) ** 2;
      sae += Math.abs(p - Y[i]);
    }
    return { r2: sst > 0 ? 1 - sse / sst : NaN, mae: (sae / X.length) * yStd, rmse: Math.sqrt(sse / X.length) * yStd, primary: sst > 0 ? 1 - sse / sst : NaN };
  }
  const cm = Array.from({ length: K }, () => new Array(K).fill(0));
  let correct = 0;
  for (let i = 0; i < X.length; i++) {
    const p = predict(model, X[i], task);
    cm[Y[i]][p]++;
    if (p === Y[i]) correct++;
  }
  let recallSum = 0;
  let f1Sum = 0;
  let present = 0;
  for (let k = 0; k < K; k++) {
    const tp = cm[k][k];
    const actual = cm[k].reduce((a, v) => a + v, 0);
    let predicted = 0;
    for (let r = 0; r < K; r++) predicted += cm[r][k];
    if (actual === 0) continue;
    present++;
    const rec = tp / actual;
    const prec = predicted ? tp / predicted : 0;
    recallSum += rec;
    f1Sum += prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
  }
  const bal = present ? recallSum / present : NaN;
  return { accuracy: X.length ? correct / X.length : NaN, balanced: bal, f1: present ? f1Sum / present : NaN, cm, primary: bal };
}

/** Tam akış: matris → eğitim → test metrikleri → permütasyon önemi. */
export async function runBaseline(profile, info, opts = {}, onProgress = () => {}) {
  if (!info.task) throw new Error('Önce geçerli bir hedef sütun seç.');
  onProgress('Özellikler hazırlanıyor…');
  await yieldUI();
  const design = buildDesign(profile, info, opts);
  if (design.d === 0) throw new Error('Modelde kullanılabilecek özellik kalmadı. Farklı bir hedef seç ya da sızıntı filtresini kapat.');
  if (design.train.X.length < 20 || design.test.X.length < 5) throw new Error('Model için yeterli satır yok (en az ~30 dolu hedef değeri gerekir).');
  const task = info.task;
  const K = task === 'classification' ? design.classes.length : 1;
  if (task === 'classification' && K < 2) throw new Error('Eğitim verisinde hedefin tek bir sınıfı var.');
  const model = await train(design, task, onProgress);
  const metrics = evaluate(model, design.test.X, design.test.Y, task, K, design.yStd);

  // Basit referans: sınıflamada en sık sınıf, regresyonda ortalama tahmini
  let baseline;
  if (task === 'classification') {
    const counts = new Array(K).fill(0);
    for (const v of design.train.Y) counts[v]++;
    const maj = counts.indexOf(Math.max(...counts));
    const acc = design.test.Y.filter((v) => v === maj).length / design.test.Y.length;
    baseline = { accuracy: acc, balanced: 1 / new Set(design.test.Y).size, label: `Her zaman "${design.classes[maj]}" de` };
  } else {
    let sae = 0;
    for (const v of design.test.Y) sae += Math.abs(v);
    baseline = { r2: 0, mae: (sae / design.test.Y.length) * design.yStd, label: 'Her zaman ortalamayı tahmin et' };
  }

  // Permütasyon önemi
  onProgress('Özellik önemi ölçülüyor…');
  await yieldUI();
  const rand = rng(23);
  const importance = [];
  const base = metrics.primary;
  for (const e of design.enc) {
    let drop = 0;
    const reps = 2;
    for (let r = 0; r < reps; r++) {
      const perm = design.test.X.map((_, i) => i);
      shuffleInPlace(perm, rand);
      const Xp = design.test.X.map((x, i) => {
        const c = Float64Array.from(x);
        const src = design.test.X[perm[i]];
        for (let j = e.start; j < e.start + e.width; j++) c[j] = src[j];
        return c;
      });
      const m = evaluate(model, Xp, design.test.Y, task, K, design.yStd);
      drop += base - m.primary;
    }
    importance.push({ name: e.name, value: drop / reps });
    if (importance.length % 8 === 0) await yieldUI();
  }
  importance.sort((a, b) => b.value - a.value);

  return {
    task,
    model: task === 'classification' ? 'Lojistik regresyon (softmax)' : 'Doğrusal regresyon (L2)',
    nTrain: design.train.X.length,
    nTest: design.test.X.length,
    nFeatures: design.usedFeatures.length,
    encodedWidth: design.d,
    classes: design.classes,
    metrics,
    baseline,
    importance,
    usedFeatures: design.usedFeatures,
    skipped: design.skipped,
    sampled: profile.N > MAX_ROWS,
  };
}

// ---------- ML hazırlık skoru ve öneriler ----------
export function mlReadiness(profile, info, result) {
  const base = profile.readiness.total; // 0–100
  let targetHealth = 20 * (1 - (info.missingRate || 0));
  if (info.task === 'classification' && Number.isFinite(info.imbalance)) {
    const r = info.imbalance;
    const f = r <= 3 ? 1 : r <= 10 ? 0.7 : r <= 50 ? 0.4 : 0.15;
    targetHealth *= f;
  }
  if (info.leaks && info.leaks.length) targetHealth *= 0.6;
  let lift = null;
  if (result) {
    if (result.task === 'classification') {
      const K = result.classes.length;
      lift = Math.max(0, Math.min(1, (result.metrics.balanced - 1 / K) / (1 - 1 / K)));
    } else lift = Math.max(0, Math.min(1, result.metrics.r2));
  }
  const total = Math.round(base * 0.6 + targetHealth + (lift === null ? 10 : 20 * lift));
  return {
    total,
    parts: [
      { key: 'Veri seti hazırlığı', note: `genel skor ${base}/100`, score: base * 0.6, max: 60 },
      { key: 'Hedef sağlığı', note: info.task === 'classification' ? `dengesizlik ${Number.isFinite(info.imbalance) ? fmt(info.imbalance, 1) + ':1' : '—'}` : 'eksik ve sızıntı kontrolü', score: targetHealth, max: 20 },
      { key: 'Öğrenilebilirlik', note: lift === null ? 'baz model henüz çalışmadı' : `basit modelin kazancı ${pct(lift, 0)}`, score: lift === null ? 10 : 20 * lift, max: 20 },
    ],
    verdict: verdict(total),
  };
}

export function recommendations(profile, info, result) {
  const recs = [];
  const add = (title, body) => recs.push({ title, body });
  const cols = profile.columns;
  const missingNum = cols.filter((c) => c.type === 'numeric' && c.missing > 0 && c.name !== info.target);
  const missingCat = cols.filter((c) => (c.type === 'categorical' || c.type === 'boolean') && c.missing > 0 && c.name !== info.target);
  if (missingNum.length || missingCat.length) add('Eksik değerleri doldur', `Sayısal ${missingNum.length} sütunda medyan, kategorik ${missingCat.length} sütunda en sık değer ya da "Bilinmiyor" kullan. Doldurmayı <strong>yalnızca eğitim verisinden</strong> öğren (SimpleImputer).`);
  const cats = cols.filter((c) => (c.type === 'categorical' || c.type === 'boolean') && c.name !== info.target && c.distinct > 1);
  if (cats.length) {
    const high = cats.filter((c) => c.distinct > 30);
    add('Kategorileri sayıya çevir', `${cats.length} kategorik sütun için one-hot kodlama kullan${high.length ? `; ${high.map((c) => `"${esc(c.name)}"`).slice(0, 3).join(', ')} gibi çok kategorili sütunlarda nadir değerleri grupla ya da hedef kodlama dene` : ''}.`);
  }
  const outl = cols.filter((c) => c.type === 'numeric' && c.stats && c.stats.outIQR / c.stats.n > 0.02 && c.name !== info.target);
  if (outl.length) add('Ölçekleme', `${outl.length} sütunda belirgin aykırı değer var; StandardScaler yerine <strong>RobustScaler</strong> daha dayanıklı olur.`);
  const ids = cols.filter((c) => c.type === 'id');
  if (ids.length) add('Kimlik sütunlarını çıkar', `${ids.map((c) => `"${esc(c.name)}"`).slice(0, 4).join(', ')} her satırda farklı; model bunları ezberler, genelleyemez.`);
  if (info.leaks && info.leaks.length) add('Sızıntıyı kapat', `${info.leaks.map((x) => `"${esc(x)}"`).join(', ')} hedefle neredeyse aynı. Tahmin anında bu bilgi yoksa mutlaka çıkar; aksi halde test skorların gerçek dışı yüksek çıkar.`);
  if (info.task === 'classification' && info.imbalance >= 3) add('Sınıf dengesizliği', `Modelde <code>class_weight="balanced"</code> kullan, değerlendirmede <strong>dengeli doğruluk</strong> ve F1'e bak; gerekirse SMOTE ile azınlık sınıfı çoğalt (yalnızca eğitim verisinde).`);
  const highCorr = profile.relations.pairs.filter((p) => p.kind === 'sayısal–sayısal' && Math.abs(p.value) > 0.9 && p.a !== info.target && p.b !== info.target);
  if (highCorr.length) add('Çoklu doğrusallık', `${highCorr.slice(0, 3).map((p) => `"${esc(p.a)}"–"${esc(p.b)}"`).join(', ')} çiftleri |r| > 0,9. Doğrusal modellerde birini çıkar ya da düzenlileştirme (Ridge) kullan.`);
  const skewed = cols.filter((c) => c.type === 'numeric' && c.stats && Math.abs(c.stats.skew) > 2 && c.stats.min >= 0 && c.name !== info.target);
  if (skewed.length) add('Çarpık dağılımlar', `${skewed.slice(0, 4).map((c) => `"${esc(c.name)}"`).join(', ')} için log(1+x) dönüşümü doğrusal modellere yardımcı olur.`);
  if (profile.N < 500) add('Daha fazla veri', `${profile.N} satır az. Sonuçlar oynak olacak; çapraz doğrulama (cross-validation) kullan.`);
  if (result && result.metrics.primary > 0.99 && !(info.leaks && info.leaks.length)) add('Fazla iyi skor', 'Basit model neredeyse kusursuz. Bu genellikle bir sızıntı işaretidir; özellik listesini gözden geçir.');
  if (!recs.length) add('Hazırsın', 'Belirgin bir ön işleme ihtiyacı görünmüyor. Bir ağaç tabanlı modelle (RandomForest, Gradient Boosting) başlayabilirsin.');
  return recs.slice(0, 8);
}

/** scikit-learn başlangıç kodu. */
export function sklearnCode(profile, info, result, fileName) {
  const py = (s) => JSON.stringify(String(s));
  const feats = usableFeatures(profile.columns, info.target).filter((f) => !(info.leaks || []).includes(f.name));
  const num = feats.filter((f) => f.type === 'numeric').map((f) => py(f.name));
  const cat = feats.filter((f) => f.type === 'categorical' || f.type === 'boolean').map((f) => py(f.name));
  const clf = info.task === 'classification';
  return [
    'import pandas as pd',
    'from sklearn.model_selection import train_test_split',
    'from sklearn.compose import ColumnTransformer',
    'from sklearn.pipeline import Pipeline',
    'from sklearn.impute import SimpleImputer',
    'from sklearn.preprocessing import OneHotEncoder, RobustScaler',
    clf ? 'from sklearn.linear_model import LogisticRegression' : 'from sklearn.linear_model import Ridge',
    clf ? 'from sklearn.metrics import classification_report, balanced_accuracy_score' : 'from sklearn.metrics import r2_score, mean_absolute_error',
    '',
    `df = pd.read_csv(${py(fileName || 'temiz_veri.csv')})`,
    `hedef = ${py(info.target)}`,
    'df = df.dropna(subset=[hedef])',
    `sayisal = [${num.join(', ')}]`,
    `kategorik = [${cat.join(', ')}]`,
    '',
    'on_isleme = ColumnTransformer([',
    '    ("sayi", Pipeline([("doldur", SimpleImputer(strategy="median")), ("olcek", RobustScaler())]), sayisal),',
    '    ("kat", Pipeline([("doldur", SimpleImputer(strategy="most_frequent")), ("kodla", OneHotEncoder(handle_unknown="ignore", min_frequency=0.01))]), kategorik),',
    '])',
    `model = Pipeline([("on_isleme", on_isleme), ("model", ${clf ? 'LogisticRegression(max_iter=1000, class_weight="balanced")' : 'Ridge(alpha=1.0)'})])`,
    '',
    'X, y = df[sayisal + kategorik], df[hedef]',
    `X_train, X_test, y_train, y_test = train_test_split(X, y, test_size=0.2, random_state=42${clf ? ', stratify=y' : ''})`,
    'model.fit(X_train, y_train)',
    'tahmin = model.predict(X_test)',
    clf ? 'print("Dengeli doğruluk:", balanced_accuracy_score(y_test, tahmin))' : 'print("R²:", r2_score(y_test, tahmin))',
    clf ? 'print(classification_report(y_test, tahmin))' : 'print("MAE:", mean_absolute_error(y_test, tahmin))',
  ].join('\n');
}
