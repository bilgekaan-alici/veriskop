// Veriskop — arayüz ve durum yönetimi.

import { $, $$, esc, fmt, fmtInt, pct, fmtBytes, fmtDate, toast, downloadText, downloadBlob, baseName, storageGet, storageSet, yieldUI } from './util.js';
import { readFile, sheetToTable, parseDelimited, readFromUrl } from './parse.js';
import { profileTable, TYPE_LABEL } from './profile.js';
import { applySteps, pandasCode, STEP_LABEL, toCSV, toJSONText, toAOA } from './clean.js';
import { analyzeTarget, runBaseline, mlReadiness, recommendations, sklearnCode, taskType } from './ml.js';
import { ensureCharts, disposeWithin, resizeAll, histogramChart, boxChart, barChart, heatmapChart, scatterChart, pieChart, C } from './charts.js';
import { buildHTMLReport, buildMarkdown, dictionaryCSV } from './report.js';
import { customerSample, studentSample } from './samples.js';
import { loadLib } from './libs.js';

// ---------------- Durum ----------------
const S = {
  original: null,
  steps: [],
  redo: [],
  table: null,
  results: [],
  profile: null,
  baseline: null, // temizlik öncesi özet
  fileSize: null,
  mode: storageGet('vk.mode', 'quality'),
  explain: storageGet('vk.explain', null),
  tab: 'overview',
  rendered: {},
  selectedCol: null,
  colFilter: '',
  corrMethod: 'pearson',
  issueFilter: 'hepsi',
  pair: null,
  ml: { target: null, info: null, result: null, excludeLeaks: true },
  sql: { text: 'SELECT *\nFROM veri\nLIMIT 100;', result: null, ready: false, loadedVersion: -1 },
  version: 0,
  busy: false,
};

const TABS = ['overview', 'columns', 'issues', 'relations', 'ml', 'clean', 'sql', 'report'];
const MODE_TIP = {
  quality: '<strong>Kalite modu:</strong> önce <em>Sorunlar</em> sekmesine bak, düzeltmeleri uygula, temiz dosyayı <em>Temizlik</em> sekmesinden indir.',
  learn: '<strong>Öğrenci / EDA modu:</strong> açıklamalar açık. <em>Sütunlar</em> sekmesinde bir sütuna tıkla; her istatistiğin ne anlama geldiğini gör.',
  ml: '<strong>ML modu:</strong> <em>ML denetimi</em> sekmesinde hedef sütunu seç, sızıntı ve dengesizliği gör, baz modeli çalıştır.',
};
const DEFAULT_TAB = { quality: 'overview', learn: 'columns', ml: 'ml' };
const SEV_LABEL = { yüksek: 'Yüksek', orta: 'Orta', düşük: 'Düşük', bilgi: 'Bilgi' };

// ---------------- Yardımcı arayüz ----------------
function setBusy(text) {
  const box = $('#busy');
  if (text === false) {
    box.hidden = true;
    S.busy = false;
    return;
  }
  S.busy = true;
  $('#busy-text').textContent = text;
  box.hidden = false;
}
const explainP = (html) => `<p class="explain">${html}</p>`;
const typeBadge = (t) => `<span class="type type-${t}">${esc(TYPE_LABEL[t] || t)}</span>`;
const fixAttr = (fix) => `data-action="fix" data-fix="${esc(JSON.stringify(fix))}"`;

function ring(score, label, tone) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const off = c * (1 - Math.max(0, Math.min(100, score)) / 100);
  return `<div class="ring tone-${tone}" role="img" aria-label="${esc(label)}: ${score} / 100">
    <svg viewBox="0 0 128 128"><circle class="ring-bg" cx="64" cy="64" r="${r}"/><circle class="ring-fg" cx="64" cy="64" r="${r}" stroke-dasharray="${c.toFixed(1)}" stroke-dashoffset="${off.toFixed(1)}"/></svg>
    <div class="ring-val"><b>${score}</b><span>/100</span></div></div>`;
}
function partsList(parts) {
  return `<ul class="parts">${parts.map((p) => `<li><div class="part-top"><span>${esc(p.key)}</span><b>${fmt(p.score, 1)} / ${p.max}</b></div><div class="bar"><i style="width:${Math.max(0, Math.min(100, (p.score / p.max) * 100)).toFixed(1)}%"></i></div><small>${esc(p.note)}</small></li>`).join('')}</ul>`;
}
function scoreCard(title, s, extra = '') {
  return `<article class="card score-card"><div class="score-head">${ring(s.total, title, s.verdict.tone)}<div><p class="kicker">${esc(title)}</p><h3>${esc(s.verdict.label)}</h3><p class="muted">${esc(s.verdict.text)}</p></div></div>${partsList(s.parts)}${extra}</article>`;
}
function strengthLabel(v) {
  const a = Math.abs(v);
  if (a >= 0.8) return 'Çok güçlü';
  if (a >= 0.6) return 'Güçlü';
  if (a >= 0.4) return 'Orta';
  if (a >= 0.2) return 'Zayıf';
  return 'Çok zayıf';
}
function emptyState(text) {
  return `<div class="empty"><div class="iris small" aria-hidden="true"><span></span><span></span><span></span></div><p>${text}</p></div>`;
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Panoya kopyalandı.');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      toast('Panoya kopyalandı.');
    } catch {
      toast('Kopyalanamadı; metni elle seçip kopyala.', 'error');
    }
    ta.remove();
  }
}

// ---------------- Mod ve açıklamalar ----------------
function applyExplain() {
  const on = S.explain === null ? S.mode === 'learn' : S.explain;
  document.body.classList.toggle('explain-on', on);
  $('#explain-toggle').checked = on;
}
function setMode(mode, { fromUser = false } = {}) {
  if (!MODE_TIP[mode]) mode = 'quality';
  S.mode = mode;
  storageSet('vk.mode', mode);
  document.body.dataset.mode = mode;
  for (const b of $$('.seg [data-mode]')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
  for (const r of $$('input[name="mode"]')) r.checked = r.value === mode;
  $('#mode-tip').innerHTML = MODE_TIP[mode];
  if (fromUser) {
    S.explain = null; // mod değişince açıklama tercihi moda göre sıfırlanır
    storageSet('vk.explain', null);
  }
  applyExplain();
  if (fromUser && S.profile) activateTab(DEFAULT_TAB[mode]);
}

// ---------------- Sekmeler ----------------
function activateTab(name) {
  if (!TABS.includes(name)) name = 'overview';
  S.tab = name;
  for (const t of $$('[role="tab"]')) {
    const on = t.dataset.tab === name;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
  }
  for (const p of $$('.panel')) p.hidden = p.id !== `panel-${name}`;
  renderTab(name);
  requestAnimationFrame(resizeAll);
}
function renderTab(name, force = false) {
  if (!S.profile) return;
  if (S.rendered[name] && !force) return;
  const panel = $(`#panel-${name}`);
  disposeWithin(panel);
  try {
    RENDER[name](panel);
    S.rendered[name] = true;
  } catch (e) {
    console.error(e);
    panel.innerHTML = emptyState(`Bu bölüm gösterilirken bir sorun oluştu: ${esc(e.message || e)}`);
  }
}
function invalidate(...names) {
  for (const n of names.length ? names : TABS) S.rendered[n] = false;
  renderTab(S.tab);
}

// ---------------- Yükleme akışı ----------------
async function loadTable(table, fileSize = null) {
  S.original = table;
  S.profile = null;
  S.steps = [];
  S.lastGoodSteps = [];
  S.redo = [];
  S.baseline = null;
  S.fileSize = fileSize;
  S.selectedCol = null;
  S.colFilter = '';
  S.pair = null;
  S.issueFilter = 'hepsi';
  S.ml = { target: null, info: null, result: null, excludeLeaks: true };
  S.sql.result = null;
  S.sql.text = 'SELECT *\nFROM veri\nLIMIT 100;';
  await recompute();
  if (!S.profile) {
    if (!$('#app').hidden) resetToLanding();
    return;
  }
  $('#giris').hidden = true;
  $('#landing-content').hidden = true;
  $('#app').hidden = false;
  window.scrollTo({ top: 0 });
  activateTab(DEFAULT_TAB[S.mode]);
}

async function recompute() {
  setBusy('Mercek odaklanıyor…');
  try {
    await Promise.all([ensureCharts(), yieldUI()]);
    const { table, results } = applySteps(S.original, S.steps);
    if (!table.rows.length) throw new Error('Bu adımlardan sonra hiç satır kalmıyor. Son adımı geri al.');
    if (!table.headers.length) throw new Error('Bu adımlardan sonra hiç sütun kalmıyor. Son adımı geri al.');
    const profile = await profileTable(table, (t) => {
      $('#busy-text').textContent = t;
    });
    S.table = table;
    S.results = results;
    S.profile = profile;
    S.lastGoodSteps = S.steps.slice();
    S.version++;
    if (!S.baseline) {
      S.baseline = { N: profile.N, M: profile.M, missingCells: profile.missingCells, health: profile.health.total, dup: profile.dupCount };
      // pandas okuma satırı orijinal dosyanın sütun tiplerine göre yazılır
      S.originalTypes = { columns: profile.columns.map((c) => ({ name: c.name, type: c.type, numMode: c.numMode })) };
    }
    // ML hedefi hâlâ varsa yeniden analiz et; model sonucu veri değiştiği için eskidir
    if (S.ml.target && profile.columns.some((c) => c.name === S.ml.target)) {
      S.ml.info = analyzeTarget(profile, S.ml.target);
    } else {
      S.ml.target = null;
      S.ml.info = null;
    }
    S.ml.result = null;
    if (S.selectedCol && !profile.columns.some((c) => c.name === S.selectedCol)) S.selectedCol = null;
    updateHeader();
    for (const n of TABS) S.rendered[n] = false;
    if (!$('#app').hidden) renderTab(S.tab);
  } catch (e) {
    console.error(e);
    toast(e.message || 'Veri işlenemedi.', 'error');
    // Başarısız adım(lar)ı geri çek: son çalışan duruma dön
    if (S.profile) S.steps = S.lastGoodSteps.slice();
  } finally {
    setBusy(false);
  }
}

function updateHeader() {
  const t = S.original;
  const m = t.meta || {};
  $('#file-name').textContent = t.name;
  const chips = [
    m.format,
    m.sheet ? `sayfa: ${m.sheet}` : null,
    m.delimiterName ? `ayırıcı: ${m.delimiterName}` : null,
    m.encoding,
    S.fileSize ? fmtBytes(S.fileSize) : null,
    `${fmtInt(S.profile.N)} satır × ${fmtInt(S.profile.M)} sütun`,
    m.sample ? 'sentetik örnek' : null,
  ].filter(Boolean);
  $('#file-meta').innerHTML = chips.map((c) => `<span class="chip">${esc(c)}</span>`).join('');
  const nIssues = S.profile.issues.filter((i) => i.severity !== 'bilgi').length;
  $('#badge-issues').textContent = nIssues ? String(nIssues) : '';
  $('#badge-steps').textContent = S.steps.length ? String(S.steps.length) : '';
}

async function handleFile(file) {
  if (!file || S.busy) return;
  setBusy('Dosya okunuyor…');
  try {
    const res = await readFile(file);
    setBusy(false);
    await handleReadResult(res, file.name, file.size);
  } catch (e) {
    console.error(e);
    setBusy(false);
    toast(e.message || 'Dosya okunamadı.', 'error');
  }
}
async function handleReadResult(res, name, size) {
  if (res.needsSheet) {
    const sheet = await pickSheet(res.sheets);
    if (!sheet) return;
    setBusy('Sayfa okunuyor…');
    try {
      const table = await sheetToTable(res.workbook, sheet, name);
      setBusy(false);
      await loadTable(table, size);
    } catch (e) {
      setBusy(false);
      toast(e.message, 'error');
    }
    return;
  }
  await loadTable(res.table, size);
}
function pickSheet(sheets) {
  return new Promise((resolve) => {
    const dlg = $('#dlg-sheet');
    const list = $('#sheet-list');
    list.innerHTML = sheets.map((s, i) => `<button type="button" class="sheet-btn" data-i="${i}">${esc(s)}</button>`).join('');
    let chosen = null;
    const onClick = (e) => {
      const b = e.target.closest('.sheet-btn');
      if (!b) return;
      chosen = sheets[Number(b.dataset.i)];
      dlg.close();
    };
    list.addEventListener('click', onClick);
    dlg.addEventListener('close', () => {
      list.removeEventListener('click', onClick);
      resolve(chosen);
    }, { once: true });
    dlg.showModal();
  });
}

function resetToLanding() {
  disposeWithin(document.body);
  S.original = null;
  S.profile = null;
  S.table = null;
  for (const p of $$('.panel')) p.innerHTML = '';
  $('#app').hidden = true;
  $('#giris').hidden = false;
  $('#landing-content').hidden = false;
  $('#file-input').value = '';
  window.scrollTo({ top: 0 });
}

// ---------------- Temizlik adımları ----------------
async function addStep(step) {
  if (!STEP_LABEL[step.type]) return;
  S.steps.push(step);
  S.redo = [];
  const before = S.steps.length;
  await recompute();
  if (S.steps.length === before) toast(`Uygulandı: ${STEP_LABEL[step.type](step)}`);
}
async function undo() {
  if (!S.steps.length) return;
  S.redo.push(S.steps.pop());
  await recompute();
}
async function redo() {
  if (!S.redo.length) return;
  S.steps.push(S.redo.pop());
  await recompute();
}

// ================= GENEL BAKIŞ =================
function renderOverview(panel) {
  const p = S.profile;
  const piiCols = p.columns.filter((c) => c.pii);
  const kpi = (label, value, sub = '', tone = '') => `<div class="kpi ${tone}"><span class="kpi-label">${label}</span><b class="kpi-val">${value}</b>${sub ? `<span class="kpi-sub">${sub}</span>` : ''}</div>`;
  const previewRows = S.table.rows.slice(0, 50);
  panel.innerHTML = `
  <div class="kpis">
    ${kpi('Satır', fmtInt(p.N))}
    ${kpi('Sütun', fmtInt(p.M), Object.entries(p.typeCounts).map(([t, n]) => `${n} ${TYPE_LABEL[t].toLocaleLowerCase('tr')}`).join(' · '))}
    ${kpi('Eksik hücre', fmtInt(p.missingCells), pct(p.missingRate), p.missingRate > 0.1 ? 'warn' : '')}
    ${kpi('Tekrar eden satır', fmtInt(p.dupCount), pct(p.dupRate), p.dupCount ? 'warn' : '')}
    ${kpi('Tam dolu satır', fmtInt(p.completeRows), pct(p.N ? p.completeRows / p.N : 0))}
    ${kpi('Kişisel veri', `${piiCols.length} sütun`, piiCols.length ? 'KVKK kontrolü gerek' : 'bulunmadı', piiCols.length ? 'bad' : '')}
  </div>
  ${explainP('<strong>Eksik hücre</strong> boş ya da "NA", "null", "-" gibi değerlerdir. <strong>Tekrar eden satır</strong> tüm sütunları birebir aynı olan satırlardır. <strong>Tam dolu satır</strong> hiç eksiği olmayan satır sayısıdır.')}
  <div class="grid-2">
    ${scoreCard('Sağlık skoru', p.health, explainP('Dört bileşenin toplamı: eksik hücre oranı, tekrar eden satır oranı, tip/yazım tutarlılığı ve sayısal sütunlardaki aykırı değer oranı.'))}
    ${scoreCard('ML hazırlık (ön değerlendirme)', p.readiness, `<button type="button" class="btn ghost small" data-action="goto" data-tab="ml">Hedef seç ve netleştir →</button>`)}
  </div>
  <article class="card">
    <h3 class="card-title">Merceğin gördükleri</h3>
    <ul class="insights">${p.insights.map((x) => `<li>${x}</li>`).join('')}</ul>
  </article>
  <div class="grid-2">
    <article class="card"><h3 class="card-title">Sütun başına eksik oran</h3><div class="chart" id="ch-missing" style="height:${Math.max(180, Math.min(25, p.columns.filter((c) => c.missing > 0).length) * 24 + 40)}px"></div></article>
    <article class="card"><h3 class="card-title">Sütun tipleri</h3><div class="chart" id="ch-types" style="height:240px"></div>
      <div class="schema">${p.columns.map((c) => `<button type="button" class="schema-chip" data-action="col" data-col="${esc(c.name)}" title="${esc(TYPE_LABEL[c.type])}"><i class="dot-${c.type}"></i>${esc(c.name)}</button>`).join('')}</div></article>
  </div>
  <article class="card">
    <div class="card-row"><h3 class="card-title">Önizleme</h3><span class="muted small">ilk ${previewRows.length} satır${S.steps.length ? ' · temizlik adımları uygulanmış hâli' : ''}</span></div>
    <div class="table-wrap tall"><table class="data"><thead><tr><th class="rownum">#</th>${S.table.headers.map((h, j) => `<th><span class="th-name">${esc(h)}</span>${typeBadge(p.columns[j].type)}</th>`).join('')}</tr></thead>
    <tbody>${previewRows.map((r, i) => `<tr><td class="rownum">${i + 1}</td>${r.map((v, j) => (p.columns[j].raw[i] === null ? '<td class="na">boş</td>' : `<td${p.columns[j].type === 'numeric' ? ' class="num"' : ''}>${esc(v.length > 80 ? v.slice(0, 80) + '…' : v)}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>
  </article>`;
  const miss = p.columns.filter((c) => c.missing > 0).sort((a, b) => b.missingRate - a.missingRate).slice(0, 25);
  if (miss.length) barChart($('#ch-missing'), miss.map((c) => c.name), miss.map((c) => Number((c.missingRate * 100).toFixed(2))), { percent: true, color: C.gold, max: 100 });
  else $('#ch-missing').outerHTML = emptyState('Hiçbir sütunda eksik değer yok.');
  pieChart($('#ch-types'), Object.entries(p.typeCounts).map(([t, n]) => [TYPE_LABEL[t], n]));
}

// ================= SÜTUNLAR =================
const STAT_HELP = {
  mean: 'Ortalama: değerlerin toplamı ÷ sayısı. Uç değerlerden kolayca etkilenir.',
  median: 'Medyan: değerler sıralanınca ortadaki değer. Uç değerlere dayanıklıdır.',
  std: 'Standart sapma: değerlerin ortalamadan tipik uzaklığı. Büyükse veri dağınıktır.',
  q1: 'Q1 (1. çeyrek): değerlerin %25\'i bunun altında.',
  q3: 'Q3 (3. çeyrek): değerlerin %75\'i bunun altında. Q3 − Q1 = IQR.',
  skew: 'Çarpıklık: 0 simetrik demek. Pozitifse sağda uzun bir kuyruk (birkaç çok büyük değer) var.',
  kurt: 'Basıklık (fazlalık): 0 normal dağılım gibi. Pozitifse uç değerler normalden daha sık.',
  iqr: 'IQR yöntemi: Q1 − 1,5×IQR altı ya da Q3 + 1,5×IQR üstü aykırı sayılır.',
  z: 'Z-skor: değerin ortalamadan kaç standart sapma uzakta olduğu. |z| > 3 çok nadirdir.',
  distinct: 'Farklı değer sayısı (kardinalite). Çok yüksekse sütun kimlik gibi davranır.',
  mode: 'Mod: en sık görülen değer.',
};
function stat(label, value, help) {
  return `<div class="stat"${help ? ` title="${esc(help)}"` : ''}><span>${label}</span><b>${value}</b></div>`;
}
function renderColumns(panel) {
  const p = S.profile;
  if (!S.selectedCol) S.selectedCol = p.columns[0].name;
  panel.innerHTML = `<div class="cols-layout">
    <aside class="col-list card">
      <label class="visually-hidden" for="col-search">Sütun ara</label>
      <input type="search" id="col-search" class="input" placeholder="Sütun ara…" value="${esc(S.colFilter)}" autocomplete="off">
      <ul id="col-items">${p.columns.map((c) => `<li><button type="button" class="col-item${c.name === S.selectedCol ? ' active' : ''}" data-action="col" data-col="${esc(c.name)}" data-key="${esc(c.name.toLocaleLowerCase('tr'))}">
        <span class="col-item-name">${esc(c.name)}</span><span class="col-item-meta">${typeBadge(c.type)}${c.pii ? '<span class="type type-pii">KVKK</span>' : ''}</span>
        <span class="mini-bar" title="Doluluk ${pct(1 - c.missingRate)}"><i style="width:${((1 - c.missingRate) * 100).toFixed(1)}%"></i></span></button></li>`).join('')}</ul>
    </aside>
    <div class="col-detail" id="col-detail"></div>
  </div>`;
  filterColumns();
  renderColumnDetail();
}
function filterColumns() {
  const q = S.colFilter.trim().toLocaleLowerCase('tr');
  for (const b of $$('#col-items .col-item')) b.parentElement.hidden = q && !b.dataset.key.includes(q);
}
function renderColumnDetail() {
  const box = $('#col-detail');
  if (!box) return;
  disposeWithin(box);
  const c = S.profile.columns.find((x) => x.name === S.selectedCol) || S.profile.columns[0];
  const issues = S.profile.issues.filter((i) => i.column === c.name);
  let stats = '';
  let charts = '';
  let help = '';
  const common = stat('Dolu', fmtInt(c.n)) + stat('Eksik', `${fmtInt(c.missing)} <small>${pct(c.missingRate)}</small>`) + stat('Farklı değer', fmtInt(c.distinct || 0), STAT_HELP.distinct);
  if (c.type === 'numeric' && c.stats && c.stats.n) {
    const s = c.stats;
    stats = common + stat('Ortalama', fmt(s.mean), STAT_HELP.mean) + stat('Medyan', fmt(s.median), STAT_HELP.median) + stat('Std sapma', fmt(s.std), STAT_HELP.std)
      + stat('Min', fmt(s.min)) + stat('Q1', fmt(s.q1), STAT_HELP.q1) + stat('Q3', fmt(s.q3), STAT_HELP.q3) + stat('Maks', fmt(s.max))
      + stat('Çarpıklık', fmt(s.skew), STAT_HELP.skew) + stat('Basıklık', fmt(s.kurtosis), STAT_HELP.kurt)
      + stat('Aykırı (IQR)', fmtInt(s.outIQR), STAT_HELP.iqr) + stat('Aykırı (|z|>3)', fmtInt(s.outZ), STAT_HELP.z)
      + stat('Sıfır', fmtInt(s.zeros)) + stat('Negatif', fmtInt(s.negatives)) + stat('Sayı biçimi', c.numMode === 'comma' ? '1.234,56' : '1,234.56');
    charts = '<div class="grid-2"><div><h4>Dağılım (histogram)</h4><div class="chart" id="ch-col-hist" style="height:240px"></div></div><div><h4>Kutu grafiği</h4><div class="chart" id="ch-col-box" style="height:240px"></div></div></div>';
    const shape = Math.abs(s.skew) < 0.5 ? 'yaklaşık simetrik' : s.skew > 0 ? 'sağa çarpık (birkaç büyük değer ortalamayı yukarı çekiyor)' : 'sola çarpık (birkaç küçük değer ortalamayı aşağı çekiyor)';
    help = explainP(`<strong>Ne görüyorsun?</strong> Bu sütunun dağılımı ${shape}. Ortalama ${fmt(s.mean)}, medyan ${fmt(s.median)}; değerlerin ortadaki yarısı ${fmt(s.q1)} ile ${fmt(s.q3)} arasında. ${s.outIQR ? `${fmtInt(s.outIQR)} değer IQR sınırlarının (${fmt(s.lowerFence)} – ${fmt(s.upperFence)}) dışında: kutu grafiğindeki kırmızı noktalar.` : 'IQR yöntemine göre aykırı değer yok.'} İstatistiklerin üzerine gelince tanımlarını görebilirsin.`);
  } else if (c.type === 'date') {
    stats = common + stat('İlk tarih', fmtDate(c.dateMin)) + stat('Son tarih', fmtDate(c.dateMax)) + stat('Kapsadığı süre', `${fmtInt(c.spanDays)} gün`) + stat('Okunamayan', fmtInt(c.badCount || 0));
    charts = '<h4>Zaman içindeki dağılım</h4><div class="chart" id="ch-col-hist" style="height:240px"></div>';
    help = explainP('Tarihler gün.ay.yıl (Türkçe) ya da yıl-ay-gün (ISO) olarak okunur. Grafik, kayıtların zamana göre yoğunluğunu gösterir; boşluklar veri toplanmayan dönemlere işaret edebilir.');
  } else {
    const mode = c.top && c.top[0];
    stats = common + (mode ? stat('En sık değer (mod)', `${esc(mode[0].length > 30 ? mode[0].slice(0, 30) + '…' : mode[0])}`, STAT_HELP.mode) + stat('Mod sıklığı', `${fmtInt(mode[1])} <small>${pct(mode[1] / c.n)}</small>`) : '')
      + (c.avgLen !== undefined ? stat('Ort. uzunluk', `${fmt(c.avgLen, 1)} karakter`) : '')
      + (c.variants ? stat('Yazım farkı grubu', fmtInt(c.variants.length)) : '')
      + (c.rare !== undefined ? stat('Nadir kategori (<%1)', fmtInt(c.rare)) : '');
    if (c.type !== 'empty') charts = `<h4>En sık değerler</h4><div class="chart" id="ch-col-top" style="height:${Math.max(160, Math.min(12, c.top.length) * 26 + 30)}px"></div>`;
    help = explainP(c.type === 'id'
      ? 'Bu sütunda neredeyse her satır farklı: bir <strong>kimlik (ID)</strong> sütunu gibi. Kayıtları ayırt etmeye yarar ama modele özellik olarak verilmemelidir.'
      : c.type === 'text'
        ? 'Uzun ve çoğu farklı değerler: <strong>serbest metin</strong>. Sayısal analize girmez; metin madenciliği gerektirir.'
        : '<strong>Kategorik</strong> sütunlarda değerlerin sıklığına bakılır. Tek bir değer çok baskınsa sütun az bilgi taşır; çok fazla farklı değer varsa gruplamak gerekebilir.');
  }
  box.innerHTML = `<article class="card">
    <div class="detail-head"><div><p class="kicker">Sütun ${c.index + 1} / ${S.profile.M}</p><h3>${esc(c.name)}</h3></div><div class="detail-tags">${typeBadge(c.type)}${c.pii ? `<span class="type type-pii">KVKK · ${esc(c.pii.kind)}</span>` : ''}</div></div>
    <div class="stats">${stats}</div>
    ${help}
    ${charts}
    ${c.variants && c.variants.length ? `<h4>Yazım farkları</h4><ul class="variants">${c.variants.slice(0, 8).map((g) => `<li>${g.map((x) => `<code>${esc(x[0])}</code> <small>${fmtInt(x[1])}</small>`).join(' · ')}</li>`).join('')}</ul>` : ''}
    ${issues.length ? `<h4>Bu sütundaki sorunlar</h4><div class="issue-list compact">${issues.map(issueCard).join('')}</div>` : '<p class="ok-line">Bu sütunda belirgin bir sorun yok.</p>'}
  </article>`;
  if (c.type === 'numeric' && c.stats && c.stats.n) {
    histogramChart($('#ch-col-hist'), c.stats.sorted);
    boxChart($('#ch-col-box'), c.stats, c.name);
  } else if (c.type === 'date') {
    const sorted = Float64Array.from(c.num.filter(Number.isFinite)).sort();
    if (sorted.length) histogramChart($('#ch-col-hist'), sorted, { isDate: true });
  } else if (c.type !== 'empty' && c.top.length) {
    const top = c.top.slice(0, 12);
    barChart($('#ch-col-top'), top.map((x) => (x[0].length > 28 ? x[0].slice(0, 28) + '…' : x[0])), top.map((x) => x[1]), { color: C.violet });
  }
}

// ================= SORUNLAR =================
function issueCard(i) {
  return `<div class="issue sev-${i.severity}">
    <div class="issue-sev"><span>${SEV_LABEL[i.severity]}</span></div>
    <div class="issue-body">
      <div class="issue-top"><span class="issue-cat">${esc(i.category)}</span>${i.column ? `<button type="button" class="link-btn" data-action="col" data-col="${esc(i.column)}">${esc(i.column)}</button>` : ''}</div>
      <p class="issue-title">${esc(i.title)}</p>
      <p class="issue-detail">${i.detail}</p>
    </div>
    <div class="issue-actions">${i.fix ? `<button type="button" class="btn small" ${fixAttr(i.fix)}>${esc(i.fix.label)}</button>` : ''}${i.alt ? `<button type="button" class="btn ghost small" ${fixAttr(i.alt)}>${esc(i.alt.label)}</button>` : ''}</div>
  </div>`;
}
const SAFE_FIXES = new Set(['dropDuplicates', 'trim', 'unifyVariants']);
function renderIssues(panel) {
  const p = S.profile;
  const counts = { hepsi: p.issues.length, yüksek: 0, orta: 0, düşük: 0, bilgi: 0 };
  for (const i of p.issues) counts[i.severity]++;
  const list = S.issueFilter === 'hepsi' ? p.issues : p.issues.filter((i) => i.severity === S.issueFilter);
  const safe = p.issues.filter((i) => i.fix && SAFE_FIXES.has(i.fix.type));
  panel.innerHTML = `
  <div class="card-row wrap">
    <div class="filters" role="group" aria-label="Önem derecesine göre süz">
      ${Object.entries(counts).map(([k, n]) => `<button type="button" class="filter${S.issueFilter === k ? ' active' : ''}" data-action="filter" data-sev="${k}" aria-pressed="${S.issueFilter === k}">${k === 'hepsi' ? 'Hepsi' : SEV_LABEL[k]} <b>${n}</b></button>`).join('')}
    </div>
    ${safe.length ? `<button type="button" class="btn primary small" data-action="safe-fixes">Güvenli düzeltmeleri uygula (${safe.length})</button>` : ''}
  </div>
  ${explainP('<strong>Güvenli düzeltmeler</strong> veriyi bozmadan yapılabilenlerdir: tekrar eden satırları silmek, baş/son boşlukları kırpmak ve aynı değerin farklı yazımlarını birleştirmek. Eksik doldurma ya da aykırı kırpma gibi adımlar karar gerektirir; tek tek uygula.')}
  ${list.length ? `<div class="issue-list">${list.map(issueCard).join('')}</div>` : emptyState(p.issues.length ? 'Bu filtrede sorun yok.' : 'Mercek hiçbir sorun görmedi. Verin berrak.')}`;
}

// ================= İLİŞKİLER =================
function renderRelations(panel) {
  const r = S.profile.relations;
  const numPairs = r.pairs.filter((x) => x.kind === 'sayısal–sayısal');
  if (!S.pair && numPairs.length) S.pair = [numPairs[0].a, numPairs[0].b];
  const mp = S.profile.missingPatterns;
  panel.innerHTML = `
  ${r.sampled ? '<p class="note small">Büyük veri: ilişkiler eşit aralıklı 20.000 satırlık örneklem üzerinden hesaplandı.</p>' : ''}
  ${r.numNames.length >= 2 ? `<article class="card">
    <div class="card-row"><h3 class="card-title">Korelasyon ısı haritası</h3>
      <div class="seg small" role="radiogroup" aria-label="Korelasyon yöntemi">
        <button type="button" role="radio" data-action="corr" data-m="pearson" aria-checked="${S.corrMethod === 'pearson'}">Pearson</button>
        <button type="button" role="radio" data-action="corr" data-m="spearman" aria-checked="${S.corrMethod === 'spearman'}">Spearman</button>
      </div></div>
    ${explainP('<strong>Pearson r</strong> doğrusal ilişkiyi ölçer (−1 ile +1 arası). <strong>Spearman</strong> sıralamaya bakar; doğrusal olmayan ama tek yönlü ilişkileri ve aykırı değerlere dayanıklılığı yakalar. +1 birlikte artış, −1 ters yönlü hareket, 0 ilişki yok demektir. <em>Korelasyon nedensellik değildir.</em>')}
    <div class="chart" id="ch-corr" style="height:${Math.max(300, Math.min(40, r.numNames.length) * 26 + 110)}px"></div></article>` : ''}
  <div class="grid-2">
    <article class="card"><h3 class="card-title">En güçlü ilişkiler</h3>
      ${r.pairs.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Değişken A</th><th>Değişken B</th><th>Yöntem</th><th class="num">Değer</th><th>Güç</th></tr></thead><tbody>
      ${r.pairs.slice(0, 30).map((x) => {
        const isNum = x.kind === 'sayısal–sayısal';
        const active = S.pair && S.pair[0] === x.a && S.pair[1] === x.b;
        return `<tr class="${isNum ? 'clickable' : ''}${active ? ' active' : ''}" ${isNum ? `data-action="pair" data-a="${esc(x.a)}" data-b="${esc(x.b)}" tabindex="0"` : ''}><td>${esc(x.a)}</td><td>${esc(x.b)}</td><td class="muted small">${esc(x.method)}</td><td class="num">${fmt(x.value, 3)}</td><td><span class="strength"><i style="width:${(x.strength * 100).toFixed(0)}%"></i></span> <small>${strengthLabel(x.strength)}</small></td></tr>`;
      }).join('')}</tbody></table></div>` : emptyState('İlişki hesaplamak için en az iki uygun sütun gerekiyor.')}
      ${explainP('<strong>Cramér\'s V</strong> iki kategorik sütun arasındaki ilişkiyi, <strong>η (eta)</strong> kategorik bir sütunun sayısal bir sütunu ne kadar açıkladığını ölçer (ikisi de 0–1). Sayısal çiftlere tıklayınca dağılım grafiği açılır.')}
    </article>
    <article class="card"><h3 class="card-title">Dağılım grafiği${S.pair ? `: <span class="muted">${esc(S.pair[0])} × ${esc(S.pair[1])}</span>` : ''}</h3>
      ${S.pair ? '<div class="chart" id="ch-scatter" style="height:340px"></div>' : emptyState('Dağılım grafiği için en az iki sayısal sütun gerekiyor.')}</article>
  </div>
  ${r.catNames.length >= 2 ? `<article class="card"><h3 class="card-title">Kategorik ilişkiler (Cramér's V)</h3><div class="chart" id="ch-cramer" style="height:${Math.max(280, r.catNames.length * 26 + 110)}px"></div></article>` : ''}
  ${mp.names.length >= 2 ? `<article class="card"><h3 class="card-title">Eksiklik desenleri</h3>${explainP('Hangi sütunların <strong>birlikte</strong> eksik olduğunu gösterir (phi katsayısı). Yüksek değer, eksikliğin rastgele olmadığına; örneğin aynı formun bir bölümünün hiç doldurulmadığına işaret eder.')}<div class="chart" id="ch-miss-pattern" style="height:${Math.max(280, mp.names.length * 26 + 110)}px"></div></article>` : ''}`;
  if (r.numNames.length >= 2) heatmapChart($('#ch-corr'), r.numNames, r.numNames, S.corrMethod === 'pearson' ? r.pearson : r.spearman);
  if (S.pair) {
    const a = S.profile.columns.find((c) => c.name === S.pair[0]);
    const b = S.profile.columns.find((c) => c.name === S.pair[1]);
    if (a && b && a.num && b.num) scatterChart($('#ch-scatter'), a.num, b.num, a.name, b.name);
  }
  if (r.catNames.length >= 2) heatmapChart($('#ch-cramer'), r.catNames, r.catNames, r.cramer, { min: 0, max: 1, diverging: false });
  if (mp.names.length >= 2) heatmapChart($('#ch-miss-pattern'), mp.names, mp.names, mp.phi, { min: -1, max: 1 });
}

// ================= ML DENETİMİ =================
function renderML(panel) {
  const p = S.profile;
  const candidates = p.columns.filter((c) => taskType(c) && !['id', 'text', 'empty'].includes(c.type));
  const info = S.ml.info;
  const result = S.ml.result;
  const readiness = info ? mlReadiness(p, info, result) : null;
  const recs = recommendations(p, info || { target: null }, result);
  let body = '';
  if (!info) {
    body = `<div class="grid-2">${scoreCard('ML hazırlık (ön değerlendirme)', p.readiness)}
      <article class="card"><h3 class="card-title">Önce bir hedef seç</h3><p class="muted">Tahmin etmek istediğin sütunu (ör. "ayrıldı mı?", "fiyat", "geçti mi?") seçtiğinde mercek; sınıf dengesini, <strong>veri sızıntısını</strong>, özelliklerin hedefle ilişkisini ölçer ve tarayıcıda hızlı bir baz model eğitir.</p>
      ${explainP('<strong>Sınıflandırma</strong>: hedef kategoriktir (Evet/Hayır, A/B/C). <strong>Regresyon</strong>: hedef sürekli bir sayıdır (fiyat, puan). Veriskop bunu hedefin tipine göre kendisi seçer.')}</article></div>`;
  } else {
    const t = p.columns.find((c) => c.name === info.target);
    body = `
    <div class="grid-2">
      ${scoreCard('ML hazırlık', readiness)}
      <article class="card">
        <div class="card-row"><h3 class="card-title">Hedef: ${esc(info.target)}</h3><span class="type type-${info.task === 'classification' ? 'categorical' : 'numeric'}">${info.task === 'classification' ? 'Sınıflandırma' : 'Regresyon'}</span></div>
        <div class="chart" id="ch-target" style="height:220px"></div>
        ${info.warnings.length ? `<ul class="warn-list">${info.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="ok-line">Hedef sütun sağlıklı görünüyor.</p>'}
        ${explainP(info.task === 'classification' ? '<strong>Sınıf dengesizliği</strong>: bir sınıf çok baskınsa model hep onu tahmin ederek yüksek doğruluk alır ama işe yaramaz. Bu yüzden <strong>dengeli doğruluk</strong> (her sınıfın isabet oranının ortalaması) daha dürüst bir ölçüttür.' : 'Regresyonda hedefin dağılımına bak: çok çarpıksa log dönüşümü modelin büyük değerlerde yaptığı hatayı azaltır.')}
      </article>
    </div>
    <article class="card">
      <h3 class="card-title">Özelliklerin hedefle ilişkisi</h3>
      ${explainP('Her sütunun hedefle tek başına ne kadar ilişkili olduğu (0–1). <strong>0,95 üzeri</strong> genellikle <strong>veri sızıntısıdır</strong>: hedefin kendisinden türetilmiş ya da sonradan oluşan bir bilgi. Gerçek hayatta tahmin anında bu bilgi olmaz, model sahte bir başarı gösterir.')}
      ${info.assoc.length ? `<div class="table-wrap"><table class="data"><thead><tr><th>Özellik</th><th>Tip</th><th>Ölçüt</th><th class="num">İlişki</th><th></th></tr></thead><tbody>
      ${info.assoc.slice(0, 20).map((a) => `<tr class="${a.leak ? 'leak' : ''}"><td>${esc(a.name)}</td><td>${typeBadge(a.type)}</td><td class="muted small">${esc(a.method)}</td><td class="num">${fmt(a.value, 3)}</td><td><span class="strength"><i style="width:${(Number.isFinite(a.value) ? a.value * 100 : 0).toFixed(0)}%"></i></span>${a.leak ? ' <span class="type type-pii">sızıntı?</span>' : ''}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('Kullanılabilir özellik yok.')}
      ${info.excluded.length ? `<p class="muted small">Modele alınmayanlar: ${info.excluded.map((e) => `${esc(e.name)} <em>(${esc(e.reason)})</em>`).join(', ')}</p>` : ''}
    </article>
    <article class="card">
      <div class="card-row wrap"><h3 class="card-title">Baz model</h3>
        <div class="row-gap">
          <label class="check"><input type="checkbox" id="ml-exclude-leaks" ${S.ml.excludeLeaks ? 'checked' : ''}> Sızıntı şüphelilerini dışla</label>
          <button type="button" class="btn primary" data-action="run-model">${result ? 'Yeniden çalıştır' : 'Baz modeli çalıştır'}</button>
        </div></div>
      ${explainP('Tarayıcında hızlı bir <strong>doğrusal model</strong> (sınıflamada lojistik, regresyonda doğrusal regresyon) eğitilir: verinin %80\'i eğitim, %20\'si test. Sonuç, "hiçbir şey öğrenmeden" tahmin eden basit bir referansla karşılaştırılır. Aradaki fark verinin <strong>öğrenilebilir</strong> sinyal taşıyıp taşımadığını gösterir. Bu bir son model değil, başlangıç çizgisidir.')}
      ${result ? mlResultHTML(result) : '<p class="muted">Henüz çalıştırılmadı. Model tamamen cihazında eğitilir; büyük veride birkaç saniye sürebilir.</p>'}
    </article>`;
  }
  panel.innerHTML = `
  <article class="card target-pick">
    <label for="ml-target" class="card-title">Tahmin edilecek hedef sütun</label>
    <select id="ml-target" class="input">
      <option value="">Hedef sütun seç…</option>
      ${candidates.map((c) => `<option value="${esc(c.name)}" ${c.name === S.ml.target ? 'selected' : ''}>${esc(c.name)} · ${esc(TYPE_LABEL[c.type])}</option>`).join('')}
    </select>
  </article>
  ${body}
  <article class="card"><h3 class="card-title">Ön işleme önerileri</h3><ol class="recs">${recs.map((r) => `<li><strong>${esc(r.title)}</strong><span>${r.body}</span></li>`).join('')}</ol></article>
  ${info ? `<article class="card"><div class="card-row"><h3 class="card-title">scikit-learn başlangıç kodu</h3><button type="button" class="btn ghost small" data-action="copy" data-target="code-sklearn">Kopyala</button></div><pre class="code" id="code-sklearn">${esc(sklearnCode(p, info, result, 'temiz_veri.csv'))}</pre></article>` : ''}`;

  if (info) {
    const t = p.columns.find((c) => c.name === info.target);
    if (info.task === 'classification' && info.classes) {
      const cls = info.classes.slice(0, 15);
      barChart($('#ch-target'), cls.map((c) => c.label), cls.map((c) => c.count), { color: C.teal });
    } else if (t && t.stats) histogramChart($('#ch-target'), t.stats.sorted);
  }
  if (result) {
    if (result.task === 'classification' && result.classes.length <= 12 && $('#ch-cm')) {
      const K = result.classes.length;
      const cm = result.metrics.cm;
      const rowsN = cm.map((row) => row.reduce((a, b) => a + b, 0) || 1);
      const norm = cm.map((row, i) => row.map((v) => v / rowsN[i]));
      heatmapChart($('#ch-cm'), result.classes.map((c) => `tahmin: ${c}`), result.classes.map((c) => `gerçek: ${c}`), norm, { min: 0, max: 1, diverging: false });
      void K;
    }
    const imp = result.importance.slice(0, 15);
    if (imp.length && $('#ch-imp')) barChart($('#ch-imp'), imp.map((x) => x.name), imp.map((x) => Number(x.value.toFixed(4))), { color: C.violet });
  }
}
function mlResultHTML(r) {
  const cls = r.task === 'classification';
  const m = r.metrics;
  const b = r.baseline;
  const metric = (label, model, base, help) => `<div class="metric"${help ? ` title="${esc(help)}"` : ''}><span>${label}</span><b>${model}</b><small>referans: ${base}</small></div>`;
  return `
  <p class="muted small">${esc(r.model)} · eğitim ${fmtInt(r.nTrain)}, test ${fmtInt(r.nTest)} satır · ${fmtInt(r.nFeatures)} özellik (${fmtInt(r.encodedWidth)} kodlanmış sütun)${r.sampled ? ' · büyük veri: 10.000 satırlık rastgele örneklem' : ''}${r.skipped.length ? ` · dışlanan: ${r.skipped.map(esc).join(', ')}` : ''}</p>
  <div class="metrics">
    ${cls
      ? metric('Dengeli doğruluk', pct(m.balanced), pct(b.balanced), 'Her sınıfın isabet oranının ortalaması; dengesiz veride en dürüst ölçüt.') + metric('Doğruluk', pct(m.accuracy), pct(b.accuracy), 'Doğru tahmin oranı.') + metric('Makro F1', fmt(m.f1, 3), '—', 'Kesinlik ve duyarlılığın sınıflar üzerinden ortalaması.')
      : metric('R²', fmt(m.r2, 3), '0', 'Hedefteki değişimin model tarafından açıklanan oranı. 1 kusursuz, 0 ortalama tahmini kadar.') + metric('MAE', fmt(m.mae), fmt(b.mae), 'Ortalama mutlak hata; hedefle aynı birimde.') + metric('RMSE', fmt(m.rmse), '—', 'Büyük hataları daha çok cezalandıran hata ölçüsü.')}
  </div>
  <p class="muted small">Referans: ${esc(b.label)}.</p>
  <div class="grid-2">
    ${cls && r.classes.length <= 12 ? '<div><h4>Karışıklık matrisi (satır oranı)</h4><div class="chart" id="ch-cm" style="height:300px"></div></div>' : ''}
    <div><h4>Özellik önemi (permütasyon)</h4><div class="chart" id="ch-imp" style="height:${Math.max(200, Math.min(15, r.importance.length) * 24 + 40)}px"></div>
    ${explainP('Bir özelliğin değerleri karıştırılınca test skorunun ne kadar düştüğü. Düşüş büyükse model o özelliğe çok dayanıyor demektir.')}</div>
  </div>`;
}

// ================= TEMİZLİK =================
const ACTIONS = [
  ['fillMissing:median', 'Eksikleri medyanla doldur', 'col'],
  ['fillMissing:mean', 'Eksikleri ortalamayla doldur', 'col'],
  ['fillMissing:mode', 'Eksikleri en sık değerle doldur', 'col'],
  ['fillMissing:constant', 'Eksikleri sabit değerle doldur', 'col+value'],
  ['dropMissingRows:col', 'Bu sütunu boş olan satırları sil', 'col'],
  ['dropMissingRows:*', 'Eksiği olan tüm satırları sil', ''],
  ['dropDuplicates', 'Tekrar eden satırları sil', ''],
  ['dropColumn', 'Sütunu sil', 'col'],
  ['trim', 'Baş/son boşlukları kırp', 'col'],
  ['unifyVariants', 'Yazım farklarını birleştir', 'col'],
  ['clip', 'Aykırı değerleri IQR sınırına kırp', 'col'],
  ['toNumeric', 'Standart sayıya çevir', 'col'],
  ['log1p', 'log(1+x) dönüşümü', 'col'],
  ['mask', 'Kişisel veriyi maskele', 'col'],
  ['rename', 'Sütunu yeniden adlandır', 'col+value'],
];
/** Kullanıcı girişi hatası: konsola hata olarak yazılmaz, yalnızca bildirim gösterilir. */
function inputError(message) {
  const e = new Error(message);
  e.isInput = true;
  return e;
}
function stepFromForm() {
  const a = $('#step-action').value;
  const col = $('#step-col') ? $('#step-col').value : '';
  const val = $('#step-value') ? $('#step-value').value : '';
  const [type, arg] = a.split(':');
  const spec = ACTIONS.find((x) => x[0] === a);
  if (spec[2].startsWith('col') && !col) throw inputError('Bir sütun seç.');
  if (type === 'fillMissing') {
    if (arg === 'constant' && val === '') throw inputError('Doldurulacak değeri yaz.');
    return { type, col, method: arg, value: val };
  }
  if (type === 'dropMissingRows') return { type, col: arg === '*' ? '*' : col };
  if (type === 'rename') {
    const to = val.trim();
    if (!to) throw inputError('Yeni sütun adını yaz.');
    if (S.table.headers.includes(to)) throw inputError('Bu adda bir sütun zaten var.');
    return { type, col, to };
  }
  if (type === 'toNumeric') {
    const c = S.profile.columns.find((x) => x.name === col);
    return { type, col, mode: c && c.numMode ? c.numMode : undefined };
  }
  if (type === 'dropDuplicates') return { type };
  return { type, col };
}
function renderClean(panel) {
  const p = S.profile;
  const b = S.baseline;
  const code = pandasCode(S.original, S.steps, S.results, S.originalTypes);
  const delta = (now, before, lowerBetter = true) => {
    if (now === before) return '<small class="muted">değişmedi</small>';
    const good = lowerBetter ? now < before : now > before;
    return `<small class="${good ? 'up' : 'down'}">${now > before ? '+' : ''}${fmtInt(now - before)}</small>`;
  };
  panel.innerHTML = `
  <div class="kpis">
    <div class="kpi"><span class="kpi-label">Satır</span><b class="kpi-val">${fmtInt(p.N)}</b>${delta(p.N, b.N, false)}</div>
    <div class="kpi"><span class="kpi-label">Sütun</span><b class="kpi-val">${fmtInt(p.M)}</b>${delta(p.M, b.M, false)}</div>
    <div class="kpi"><span class="kpi-label">Eksik hücre</span><b class="kpi-val">${fmtInt(p.missingCells)}</b>${delta(p.missingCells, b.missingCells)}</div>
    <div class="kpi"><span class="kpi-label">Tekrar eden satır</span><b class="kpi-val">${fmtInt(p.dupCount)}</b>${delta(p.dupCount, b.dup)}</div>
    <div class="kpi"><span class="kpi-label">Sağlık skoru</span><b class="kpi-val">${p.health.total}</b>${delta(p.health.total, b.health, false)}</div>
  </div>
  <div class="grid-2">
    <article class="card">
      <div class="card-row wrap"><h3 class="card-title">Uygulanan adımlar</h3>
        <div class="row-gap">
          <button type="button" class="btn ghost small" data-action="undo" ${S.steps.length ? '' : 'disabled'}>↶ Geri al</button>
          <button type="button" class="btn ghost small" data-action="redo" ${S.redo.length ? '' : 'disabled'}>↷ Yinele</button>
          <button type="button" class="btn ghost small" data-action="reset" ${S.steps.length ? '' : 'disabled'}>Hepsini sıfırla</button>
        </div></div>
      ${S.steps.length ? `<ol class="step-list">${S.steps.map((s, i) => {
        const r = S.results[i] || {};
        return `<li><span class="step-n">${i + 1}</span><span class="step-text">${esc(STEP_LABEL[s.type](s))}<small>${r.skipped ? 'uygulanamadı (sütun bulunamadı)' : r.affected !== undefined ? `${fmtInt(r.affected)} değişiklik` : ''}</small></span><button type="button" class="icon-btn" data-action="remove-step" data-i="${i}" aria-label="${i + 1}. adımı kaldır" title="Adımı kaldır">×</button></li>`;
      }).join('')}</ol>` : emptyState('Henüz adım yok. <em>Sorunlar</em> sekmesindeki düzeltmeleri uygula ya da aşağıdan adım ekle.')}
      ${explainP('Adımlar her seferinde <strong>orijinal dosyaya</strong> sırayla yeniden uygulanır; orijinal veri hiç bozulmaz. Ortadan bir adımı kaldırabilirsin.')}
      <h4>Adım ekle</h4>
      <div class="step-form">
        <select id="step-action" class="input" aria-label="İşlem">${ACTIONS.map((a) => `<option value="${a[0]}">${a[1]}</option>`).join('')}</select>
        <select id="step-col" class="input" aria-label="Sütun">${S.table.headers.map((h) => `<option value="${esc(h)}">${esc(h)}</option>`).join('')}</select>
        <input id="step-value" class="input" placeholder="değer" aria-label="Değer" hidden>
        <button type="button" class="btn primary small" data-action="add-step">Ekle</button>
      </div>
    </article>
    <article class="card">
      <h3 class="card-title">Temiz veriyi indir</h3>
      <p class="muted">İndirilen dosya cihazında oluşturulur. Excel'de Türkçe karakterler için CSV (noktalı virgül) seçeneği en uyumlusudur.</p>
      <div class="export-grid">
        <button type="button" class="btn" data-action="export" data-format="csv">CSV (virgül)</button>
        <button type="button" class="btn" data-action="export" data-format="csv-tr">CSV (noktalı virgül · Excel TR)</button>
        <button type="button" class="btn" data-action="export" data-format="xlsx">Excel (.xlsx)</button>
        <button type="button" class="btn" data-action="export" data-format="json">JSON</button>
      </div>
    </article>
  </div>
  <article class="card">
    <div class="card-row wrap"><h3 class="card-title">Aynı adımların pandas kodu</h3><div class="row-gap"><button type="button" class="btn ghost small" data-action="copy" data-target="code-pandas">Kopyala</button><button type="button" class="btn ghost small" data-action="download-py">.py indir</button></div></div>
    ${explainP('Tarayıcıda yaptığın temizliği Python\'da tekrar üretmek için bu kodu kullan. Jupyter notebook\'una ya da ödevine doğrudan yapıştırabilirsin.')}
    <pre class="code" id="code-pandas">${esc(code)}</pre>
  </article>`;
  syncStepForm();
}
function syncStepForm() {
  const a = $('#step-action');
  if (!a) return;
  const spec = ACTIONS.find((x) => x[0] === a.value);
  $('#step-col').hidden = !spec[2].startsWith('col');
  $('#step-value').hidden = !spec[2].includes('value');
  $('#step-value').placeholder = a.value === 'rename' ? 'yeni ad' : 'doldurulacak değer';
}

// ================= SQL =================
function sqlExamples() {
  const p = S.profile;
  const q = (n) => `"${n.replace(/"/g, '""')}"`;
  const num = p.columns.find((c) => c.type === 'numeric');
  const cat = p.columns.find((c) => (c.type === 'categorical' || c.type === 'boolean') && c.distinct <= 50);
  const ex = [['Satır sayısı', 'SELECT COUNT(*) AS satir_sayisi FROM veri;']];
  if (cat && num) ex.push([`${cat.name} bazında ${num.name}`, `SELECT ${q(cat.name)}, COUNT(*) AS adet, ROUND(AVG(${q(num.name)}), 2) AS ortalama\nFROM veri\nGROUP BY 1\nORDER BY adet DESC;`]);
  if (num) ex.push([`En yüksek ${num.name}`, `SELECT *\nFROM veri\nORDER BY ${q(num.name)} DESC NULLS LAST\nLIMIT 10;`]);
  ex.push(['Sütun özeti', 'SUMMARIZE veri;']);
  if (cat) ex.push([`${cat.name} dağılımı`, `SELECT ${q(cat.name)}, COUNT(*) AS adet,\n  ROUND(100.0 * COUNT(*) / SUM(COUNT(*)) OVER (), 1) AS yuzde\nFROM veri\nGROUP BY 1\nORDER BY adet DESC;`]);
  return ex;
}
function renderSQL(panel) {
  if (!S.sql.ready) {
    panel.innerHTML = `<article class="card sql-intro">
      <h3 class="card-title">Verine SQL ile soru sor</h3>
      <p>Gerçek bir analitik veritabanı (<strong>DuckDB</strong>) tarayıcında çalışır. Verin <code>veri</code> adlı tabloya yüklenir; <code>SELECT</code>, <code>GROUP BY</code>, pencere fonksiyonları hepsi çalışır.</p>
      <p class="muted">Motor ilk kullanımda bir kez indirilir (yaklaşık 5 MB; bağlantına göre birkaç saniye ile bir dakika arası). Verin yine cihazında kalır; ağdan yalnızca motorun kodu gelir.</p>
      <button type="button" class="btn primary" data-action="sql-init">SQL motorunu başlat</button>
    </article>`;
    return;
  }
  const res = S.sql.result;
  panel.innerHTML = `<article class="card">
    <div class="card-row wrap"><h3 class="card-title">Sorgu</h3><div class="chips">${sqlExamples().map(([label, sql], i) => `<button type="button" class="chip-btn" data-action="sql-example" data-i="${i}" title="${esc(sql)}">${esc(label)}</button>`).join('')}</div></div>
    <label class="visually-hidden" for="sql-input">SQL sorgusu</label>
    <textarea id="sql-input" class="code-input" rows="7" spellcheck="false">${esc(S.sql.text)}</textarea>
    <div class="card-row"><span class="muted small">Tablo adı: <code>veri</code> · Çalıştırmak için Ctrl+Enter</span><button type="button" class="btn primary" data-action="sql-run">Çalıştır</button></div>
  </article>
  <article class="card" id="sql-result">${res ? sqlResultHTML(res) : '<p class="muted">Sonuçlar burada görünecek.</p>'}</article>`;
}
function sqlResultHTML(res) {
  if (res.error) return `<p class="error-line">${esc(res.error)}</p>`;
  return `<div class="card-row"><h3 class="card-title">Sonuç <span class="muted small">${fmtInt(res.total)} satır${res.total > res.rows.length ? ` · ilk ${fmtInt(res.rows.length)} gösteriliyor` : ''}</span></h3>${res.rows.length ? '<button type="button" class="btn ghost small" data-action="sql-export">CSV indir</button>' : ''}</div>
  <div class="table-wrap tall"><table class="data"><thead><tr>${res.fields.map((f) => `<th>${esc(f)}</th>`).join('')}</tr></thead><tbody>${res.rows.map((r) => `<tr>${r.map((v) => (v === '' ? '<td class="na">null</td>' : `<td>${esc(v)}</td>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
}
let sqlModule = null;
async function sqlInit() {
  setBusy('SQL motoru indiriliyor… İlk seferde bir dakika kadar sürebilir.');
  try {
    sqlModule = sqlModule || (await import('./sql.js'));
    await sqlModule.loadTable(S.table, S.profile, S.version);
    S.sql.ready = true;
    S.sql.loadedVersion = S.version;
    toast('SQL motoru hazır. Tablo adı: veri');
  } catch (e) {
    console.error(e);
    toast(e.message || 'SQL motoru başlatılamadı.', 'error');
  } finally {
    setBusy(false);
    invalidate('sql');
  }
}
async function sqlRun() {
  const ta = $('#sql-input');
  if (!ta) return;
  S.sql.text = ta.value;
  const sql = ta.value.trim();
  if (!sql) return;
  setBusy('Sorgu çalışıyor…');
  try {
    if (S.sql.loadedVersion !== S.version) {
      await sqlModule.loadTable(S.table, S.profile, S.version);
      S.sql.loadedVersion = S.version;
    }
    S.sql.result = await sqlModule.runQuery(sql, 500);
  } catch (e) {
    S.sql.result = { error: (e && e.message ? e.message : String(e)).replace(/^Error:\s*/, '') };
  } finally {
    setBusy(false);
    const box = $('#sql-result');
    if (box) box.innerHTML = sqlResultHTML(S.sql.result);
  }
}

// ================= RAPOR =================
function reportState() {
  const info = S.ml.info;
  return {
    profile: S.profile,
    table: S.table,
    original: S.original,
    steps: S.steps,
    results: S.results,
    code: S.steps.length ? pandasCode(S.original, S.steps, S.results, S.originalTypes) : '',
    ml: info ? { info, result: S.ml.result, readiness: mlReadiness(S.profile, info, S.ml.result), recs: recommendations(S.profile, info, S.ml.result) } : null,
  };
}
function renderReport(panel) {
  const p = S.profile;
  panel.innerHTML = `
  <div class="report-grid">
    <article class="card report-card"><h3>Denetim raporu (HTML)</h3><p class="muted">Tek dosyalık, çevrimdışı açılan rapor: skorlar, sorunlar, veri sözlüğü, istatistikler${S.ml.info ? ', ML denetimi' : ''}${S.steps.length ? ', temizlik adımları ve pandas kodu' : ''}.</p><button type="button" class="btn primary" data-action="report-html">HTML indir</button></article>
    <article class="card report-card"><h3>PDF</h3><p class="muted">Raporu yazdırma penceresinde açar. Hedef olarak <strong>“PDF olarak kaydet”</strong>i seç.</p><button type="button" class="btn" data-action="report-pdf">PDF olarak yazdır</button></article>
    <article class="card report-card"><h3>Markdown</h3><p class="muted">GitHub README'si, Notion ya da ödev için kısa özet.</p><button type="button" class="btn" data-action="report-md">.md indir</button></article>
    <article class="card report-card"><h3>Veri sözlüğü</h3><p class="muted">Her sütunun tipi, doluluğu, farklı değer sayısı ve özeti (CSV).</p><button type="button" class="btn" data-action="dict">Sözlüğü indir</button></article>
  </div>
  <article class="card">
    <h3 class="card-title">Rapor özeti</h3>
    <div class="kpis compact">
      <div class="kpi"><span class="kpi-label">Sağlık</span><b class="kpi-val">${p.health.total}/100</b><small>${esc(p.health.verdict.label)}</small></div>
      <div class="kpi"><span class="kpi-label">Sorun</span><b class="kpi-val">${fmtInt(p.issues.filter((i) => i.severity !== 'bilgi').length)}</b><small>${fmtInt(p.issues.filter((i) => i.severity === 'yüksek').length)} yüksek önemde</small></div>
      <div class="kpi"><span class="kpi-label">Temizlik adımı</span><b class="kpi-val">${S.steps.length}</b></div>
      <div class="kpi"><span class="kpi-label">ML hedefi</span><b class="kpi-val small-val">${S.ml.info ? esc(S.ml.info.target) : '—'}</b><small>${S.ml.result ? 'baz model dahil' : S.ml.info ? 'baz model çalışmadı' : 'seçilmedi'}</small></div>
    </div>
    <p class="note small">Rapor kişisel veri içeren sütunların <strong>adlarını</strong> ve en sık değerlerini içerebilir. Paylaşmadan önce bu sütunları Temizlik sekmesinde maskele.</p>
  </article>`;
}
function printReport(html) {
  const old = document.getElementById('print-frame');
  if (old) old.remove();
  const frame = document.createElement('iframe');
  frame.id = 'print-frame';
  frame.title = 'Yazdırma önizlemesi';
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = html;
  frame.onload = () => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } catch {
      toast('Yazdırma açılamadı; HTML raporu indirip tarayıcıda yazdırabilirsin.', 'error');
    }
  };
  document.body.appendChild(frame);
}

const RENDER = { overview: renderOverview, columns: renderColumns, issues: renderIssues, relations: renderRelations, ml: renderML, clean: renderClean, sql: renderSQL, report: renderReport };

// ---------------- Olaylar ----------------
async function exportData(format) {
  const name = baseName(S.original.name);
  if (format === 'csv') downloadText(`${name}_temiz.csv`, toCSV(S.table, ','), 'text/csv;charset=utf-8');
  else if (format === 'csv-tr') downloadText(`${name}_temiz.csv`, toCSV(S.table, ';'), 'text/csv;charset=utf-8');
  else if (format === 'json') downloadText(`${name}_temiz.json`, toJSONText(S.table), 'application/json');
  else if (format === 'xlsx') {
    setBusy('Excel dosyası hazırlanıyor…');
    try {
      const XLSX = await loadLib('xlsx');
      const ws = XLSX.utils.aoa_to_sheet(toAOA(S.table, S.profile));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Veri');
      const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
      downloadBlob(`${name}_temiz.xlsx`, new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    } catch (e) {
      toast(e.message || 'Excel dosyası oluşturulamadı.', 'error');
    } finally {
      setBusy(false);
    }
  }
}

async function onPanelClick(e) {
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled || S.busy) return;
  const a = el.dataset.action;
  try {
    switch (a) {
      case 'fix':
        await addStep(JSON.parse(el.dataset.fix));
        break;
      case 'safe-fixes': {
        const fixes = S.profile.issues.filter((i) => i.fix && SAFE_FIXES.has(i.fix.type)).map((i) => i.fix);
        const uniq = [];
        const seen = new Set();
        for (const f of fixes) {
          const k = `${f.type}|${f.col || ''}`;
          if (!seen.has(k)) {
            seen.add(k);
            uniq.push(f);
          }
        }
        // Önce boşluk kırpma, sonra yazım birleştirme, en son tekrar silme
        const order = { trim: 0, unifyVariants: 1, dropDuplicates: 2 };
        uniq.sort((x, y) => order[x.type] - order[y.type]);
        S.steps.push(...uniq);
        S.redo = [];
        await recompute();
        toast(`${uniq.length} güvenli düzeltme uygulandı.`);
        break;
      }
      case 'col':
        S.selectedCol = el.dataset.col;
        if (S.tab !== 'columns') {
          S.rendered.columns = false;
          activateTab('columns');
        } else {
          for (const b of $$('#col-items .col-item')) b.classList.toggle('active', b.dataset.col === S.selectedCol);
          renderColumnDetail();
        }
        break;
      case 'goto':
        activateTab(el.dataset.tab);
        break;
      case 'filter':
        S.issueFilter = el.dataset.sev;
        invalidate('issues');
        break;
      case 'corr':
        S.corrMethod = el.dataset.m;
        invalidate('relations');
        break;
      case 'pair':
        S.pair = [el.dataset.a, el.dataset.b];
        invalidate('relations');
        break;
      case 'run-model': {
        const chk = $('#ml-exclude-leaks');
        S.ml.excludeLeaks = chk ? chk.checked : true;
        setBusy('Model hazırlanıyor…');
        try {
          S.ml.result = await runBaseline(S.profile, S.ml.info, { excludeLeaks: S.ml.excludeLeaks }, (t) => {
            $('#busy-text').textContent = t;
          });
        } finally {
          setBusy(false);
        }
        invalidate('ml');
        break;
      }
      case 'undo':
        await undo();
        break;
      case 'redo':
        await redo();
        break;
      case 'reset':
        S.redo = S.steps.slice().reverse();
        S.steps = [];
        await recompute();
        break;
      case 'remove-step':
        S.steps.splice(Number(el.dataset.i), 1);
        S.redo = [];
        await recompute();
        break;
      case 'add-step':
        await addStep(stepFromForm());
        break;
      case 'export':
        await exportData(el.dataset.format);
        break;
      case 'copy': {
        const t = document.getElementById(el.dataset.target);
        if (t) await copyText(t.textContent);
        break;
      }
      case 'download-py':
        downloadText(`${baseName(S.original.name)}_temizlik.py`, pandasCode(S.original, S.steps, S.results, S.originalTypes), 'text/x-python;charset=utf-8');
        break;
      case 'sql-init':
        await sqlInit();
        break;
      case 'sql-run':
        await sqlRun();
        break;
      case 'sql-example': {
        const ex = sqlExamples()[Number(el.dataset.i)];
        const ta = $('#sql-input');
        if (ex && ta) {
          ta.value = ex[1];
          S.sql.text = ex[1];
          await sqlRun();
        }
        break;
      }
      case 'sql-export': {
        const r = S.sql.result;
        if (r && r.rows) downloadText('sorgu_sonucu.csv', toCSV({ headers: r.fields, rows: r.rows }, ','), 'text/csv;charset=utf-8');
        break;
      }
      case 'report-html':
        downloadText(`${baseName(S.original.name)}_rapor.html`, buildHTMLReport(reportState()), 'text/html;charset=utf-8');
        break;
      case 'report-pdf':
        printReport(buildHTMLReport(reportState()));
        break;
      case 'report-md':
        downloadText(`${baseName(S.original.name)}_rapor.md`, buildMarkdown(reportState()), 'text/markdown;charset=utf-8');
        break;
      case 'dict':
        downloadText(`${baseName(S.original.name)}_veri_sozlugu.csv`, dictionaryCSV(S.profile), 'text/csv;charset=utf-8');
        break;
      default:
        break;
    }
  } catch (err) {
    if (!err.isInput) console.error(err);
    setBusy(false);
    toast(err.message || 'İşlem tamamlanamadı.', 'error');
  }
}

function bind() {
  // Mod seçimi
  for (const r of $$('input[name="mode"]')) r.addEventListener('change', () => r.checked && setMode(r.value, { fromUser: true }));
  for (const b of $$('.seg [data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode, { fromUser: true }));
  $('#explain-toggle').addEventListener('change', (e) => {
    S.explain = e.target.checked;
    storageSet('vk.explain', S.explain);
    applyExplain();
    requestAnimationFrame(resizeAll);
  });

  // Dosya girişi
  const input = $('#file-input');
  const drop = $('#drop-zone');
  $('#browse-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    input.click();
  });
  drop.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    input.click();
  });
  drop.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target === drop) {
      e.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', () => {
    if (input.files && input.files[0]) handleFile(input.files[0]);
    input.value = '';
  });
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
    dragDepth++;
    document.body.classList.add('dragging');
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) document.body.classList.remove('dragging');
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    document.body.classList.remove('dragging');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  for (const b of $$('[data-sample]')) b.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (S.busy) return;
    const t = b.dataset.sample === 'student' ? studentSample() : customerSample();
    if (b.dataset.sample === 'student' && S.mode === 'quality') setMode('learn');
    await loadTable(t);
  });

  // Yapıştırma
  $('#paste-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('#paste-area').value = '';
    $('#dlg-paste').showModal();
  });
  $('#dlg-paste').addEventListener('close', async () => {
    if ($('#dlg-paste').returnValue !== 'ok') return;
    const text = $('#paste-area').value;
    if (!text.trim()) return;
    try {
      setBusy('Tablo okunuyor…');
      const t = await parseDelimited(text, 'yapistirilan_tablo.csv', { encoding: 'UTF-8' });
      t.meta.format = 'Yapıştırma';
      setBusy(false);
      await loadTable(t);
    } catch (err) {
      setBusy(false);
      toast(err.message, 'error');
    }
  });

  // URL
  $('#url-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    $('#dlg-url').showModal();
  });
  $('#dlg-url').addEventListener('close', async () => {
    if ($('#dlg-url').returnValue !== 'ok') return;
    const url = $('#url-input').value.trim();
    if (!url) return;
    setBusy('Bağlantı okunuyor…');
    try {
      const res = await readFromUrl(url);
      setBusy(false);
      await handleReadResult(res, res.table ? res.table.name : 'uzak-veri', null);
    } catch (err) {
      setBusy(false);
      toast(err.message, 'error');
    }
  });

  $('#new-file-btn').addEventListener('click', resetToLanding);

  // Sekmeler (ok tuşlarıyla gezinme dahil)
  const tablist = $('[role="tablist"]');
  tablist.addEventListener('click', (e) => {
    const t = e.target.closest('[role="tab"]');
    if (t) activateTab(t.dataset.tab);
  });
  tablist.addEventListener('keydown', (e) => {
    const tabs = $$('[role="tab"]');
    const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    let j = null;
    if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') j = 0;
    else if (e.key === 'End') j = tabs.length - 1;
    if (j !== null) {
      e.preventDefault();
      activateTab(tabs[j].dataset.tab);
      tabs[j].focus();
    }
  });

  // Paneller: olay devri
  for (const p of $$('.panel')) {
    p.addEventListener('click', onPanelClick);
    p.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && e.target.matches('tr[data-action]')) onPanelClick(e);
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && e.target.id === 'sql-input') {
        e.preventDefault();
        sqlRun();
      }
    });
  }
  $('#panel-columns').addEventListener('input', (e) => {
    if (e.target.id === 'col-search') {
      S.colFilter = e.target.value;
      filterColumns();
    }
  });
  $('#panel-ml').addEventListener('change', (e) => {
    if (e.target.id === 'ml-target') {
      S.ml.target = e.target.value || null;
      S.ml.info = S.ml.target ? analyzeTarget(S.profile, S.ml.target) : null;
      S.ml.result = null;
      invalidate('ml');
    }
    if (e.target.id === 'ml-exclude-leaks') S.ml.excludeLeaks = e.target.checked;
  });
  $('#panel-clean').addEventListener('change', (e) => {
    if (e.target.id === 'step-action') syncStepForm();
  });
  $('#panel-sql').addEventListener('input', (e) => {
    if (e.target.id === 'sql-input') S.sql.text = e.target.value;
  });

  window.addEventListener('unhandledrejection', (e) => {
    console.error(e.reason);
    setBusy(false);
    toast((e.reason && e.reason.message) || 'Beklenmeyen bir hata oluştu.', 'error');
  });
}

function init() {
  // Yapışkan sekmeler üst barın gerçek yüksekliğinin hemen altında dursun
  const topbar = $('.topbar');
  const syncTop = () => document.documentElement.style.setProperty('--topbar-h', `${topbar.offsetHeight}px`);
  syncTop();
  if ('ResizeObserver' in window) new ResizeObserver(syncTop).observe(topbar);
  bind();
  setMode(S.mode);
  // Kütüphaneleri boşta önceden ısıt (açılışı yavaşlatmadan)
  const warm = () => {
    loadLib('papa').catch(() => {});
    ensureCharts().catch(() => {});
  };
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 3000 });
  else setTimeout(warm, 1500);
}
init();
