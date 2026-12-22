// Raporlar: tek dosyalık HTML (yazdırılınca PDF olur), Markdown, veri sözlüğü.

import { esc, fmt, fmtInt, pct, fmtDate } from './util.js';
import { TYPE_LABEL } from './profile.js';
import { STEP_LABEL } from './clean.js';

function colSummary(c) {
  if (c.type === 'numeric' && c.stats && c.stats.n) return `ort. ${fmt(c.stats.mean)} · medyan ${fmt(c.stats.median)} · ${fmt(c.stats.min)} – ${fmt(c.stats.max)}`;
  if (c.type === 'date' && Number.isFinite(c.dateMin)) return `${fmtDate(c.dateMin)} – ${fmtDate(c.dateMax)}`;
  if (c.top && c.top.length) return `en sık: "${c.top[0][0]}" (${fmtInt(c.top[0][1])})`;
  return '';
}

export function dictionaryRows(profile) {
  return profile.columns.map((c) => ({
    sutun: c.name,
    tip: TYPE_LABEL[c.type] || c.type,
    dolu: c.n,
    eksik: c.missing,
    eksik_orani: Number((c.missingRate * 100).toFixed(2)),
    farkli_deger: c.distinct ?? 0,
    ozet: colSummary(c),
    kisisel_veri: c.pii ? c.pii.kind : '',
  }));
}

export function dictionaryCSV(profile) {
  const rows = dictionaryRows(profile);
  const keys = Object.keys(rows[0] || { sutun: '' });
  const cell = (v) => {
    const s = String(v ?? '');
    return /[",;\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + [keys.join(';'), ...rows.map((r) => keys.map((k) => cell(r[k])).join(';'))].join('\r\n');
}

function scoreBlock(title, s) {
  return `<div class="score"><div class="big">${s.total}<span>/100</span></div><div><h3>${esc(title)}: ${esc(s.verdict.label)}</h3><p>${esc(s.verdict.text)}</p>
  <table>${s.parts.map((p) => `<tr><td>${esc(p.key)}</td><td class="muted">${esc(p.note)}</td><td class="num">${fmt(p.score, 1)} / ${p.max}</td></tr>`).join('')}</table></div></div>`;
}

export function buildHTMLReport(state) {
  const { profile: p, table, original, steps, results, ml } = state;
  const now = new Date();
  const date = `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const issues = p.issues.slice(0, 80);
  const pairs = p.relations.pairs.slice(0, 15);
  const mlBlock = ml && ml.info ? `
  <h2>Makine öğrenmesi denetimi</h2>
  <p>Hedef: <strong>${esc(ml.info.target)}</strong> · Görev: <strong>${ml.info.task === 'classification' ? 'Sınıflandırma' : 'Regresyon'}</strong></p>
  ${ml.readiness ? scoreBlock('ML hazırlık', ml.readiness) : ''}
  ${ml.info.warnings.length ? `<ul>${ml.info.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
  ${ml.result ? `<h3>Baz model: ${esc(ml.result.model)}</h3><table><tr><th>Ölçüt</th><th>Model</th><th>Basit referans</th></tr>${ml.result.task === 'classification'
    ? `<tr><td>Doğruluk</td><td class="num">${pct(ml.result.metrics.accuracy)}</td><td class="num">${pct(ml.result.baseline.accuracy)}</td></tr><tr><td>Dengeli doğruluk</td><td class="num">${pct(ml.result.metrics.balanced)}</td><td class="num">${pct(ml.result.baseline.balanced)}</td></tr><tr><td>Makro F1</td><td class="num">${fmt(ml.result.metrics.f1, 3)}</td><td class="num">—</td></tr>`
    : `<tr><td>R²</td><td class="num">${fmt(ml.result.metrics.r2, 3)}</td><td class="num">0</td></tr><tr><td>MAE</td><td class="num">${fmt(ml.result.metrics.mae)}</td><td class="num">${fmt(ml.result.baseline.mae)}</td></tr>`}</table>
  <h3>En etkili özellikler</h3><ol>${ml.result.importance.slice(0, 10).map((x) => `<li>${esc(x.name)} <span class="muted">(${fmt(x.value, 4)})</span></li>`).join('')}</ol>` : ''}
  ${ml.recs ? `<h3>Öneriler</h3><ol>${ml.recs.map((r) => `<li><strong>${esc(r.title)}:</strong> ${r.body}</li>`).join('')}</ol>` : ''}` : '';

  return `<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Veriskop Raporu — ${esc(original.name)}</title>
<style>
:root{--ink:#14151f;--muted:#666a80;--line:#e3e4ec;--accent:#0f8f7a}
*{box-sizing:border-box}body{font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--ink);background:#fff;margin:0;padding:32px;max-width:1000px;margin-inline:auto}
h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:32px 0 10px;padding-bottom:6px;border-bottom:2px solid var(--line)}h3{font-size:15px;margin:16px 0 6px}
.muted{color:var(--muted)}table{width:100%;border-collapse:collapse;margin:8px 0;font-size:13px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid var(--line);vertical-align:top}th{background:#f6f7fa}
.num{text-align:right;font-variant-numeric:tabular-nums}.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin:16px 0}
.kpi{border:1px solid var(--line);border-radius:10px;padding:10px 12px}.kpi b{display:block;font-size:20px}.kpi span{color:var(--muted);font-size:12px}
.score{display:flex;gap:20px;align-items:flex-start;border:1px solid var(--line);border-radius:12px;padding:14px;margin:10px 0}.big{font-size:40px;font-weight:700;color:var(--accent);line-height:1}.big span{font-size:14px;color:var(--muted)}
.sev{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11px;font-weight:600}.sev-yüksek{background:#fde3e7;color:#a8243a}.sev-orta{background:#fdf1d8;color:#8a5a00}.sev-düşük{background:#e6f1ff;color:#1d5aa6}.sev-bilgi{background:#eef0f4;color:#555}
pre{background:#f6f7fa;border:1px solid var(--line);border-radius:8px;padding:12px;overflow:auto;font-size:12px}
footer{margin-top:40px;color:var(--muted);font-size:12px}@media print{body{padding:0}h2{break-after:avoid}table,.score{break-inside:avoid}}
</style></head><body>
<h1>Veri Kalitesi Raporu</h1>
<p class="muted">${esc(original.name)} · ${esc(date)} · Veriskop ile tarayıcıda, yerel olarak üretildi</p>
<div class="kpis">
<div class="kpi"><b>${fmtInt(p.N)}</b><span>satır</span></div>
<div class="kpi"><b>${fmtInt(p.M)}</b><span>sütun</span></div>
<div class="kpi"><b>${pct(p.missingRate)}</b><span>eksik hücre</span></div>
<div class="kpi"><b>${fmtInt(p.dupCount)}</b><span>tekrar eden satır</span></div>
<div class="kpi"><b>${fmtInt(p.columns.filter((c) => c.pii).length)}</b><span>kişisel veri sütunu</span></div>
</div>
${scoreBlock('Sağlık skoru', p.health)}
<h2>Öne çıkanlar</h2><ul>${p.insights.map((x) => `<li>${x}</li>`).join('')}</ul>
<h2>Tespit edilen sorunlar (${fmtInt(p.issues.length)})</h2>
<table><tr><th>Önem</th><th>Sütun</th><th>Sorun</th><th>Açıklama</th></tr>
${issues.map((i) => `<tr><td><span class="sev sev-${i.severity}">${esc(i.severity)}</span></td><td>${esc(i.column || '—')}</td><td>${esc(i.title)}</td><td>${i.detail}</td></tr>`).join('')}</table>
${p.issues.length > issues.length ? `<p class="muted">… ve ${p.issues.length - issues.length} sorun daha.</p>` : ''}
<h2>Veri sözlüğü</h2>
<table><tr><th>Sütun</th><th>Tip</th><th class="num">Eksik</th><th class="num">Farklı</th><th>Özet</th></tr>
${p.columns.map((c) => `<tr><td><strong>${esc(c.name)}</strong>${c.pii ? ' <span class="sev sev-yüksek">KVKK</span>' : ''}</td><td>${esc(TYPE_LABEL[c.type] || c.type)}</td><td class="num">${pct(c.missingRate)}</td><td class="num">${fmtInt(c.distinct || 0)}</td><td>${esc(colSummary(c))}</td></tr>`).join('')}</table>
<h2>Sayısal sütun istatistikleri</h2>
<table><tr><th>Sütun</th><th class="num">Ortalama</th><th class="num">Std</th><th class="num">Min</th><th class="num">Q1</th><th class="num">Medyan</th><th class="num">Q3</th><th class="num">Maks</th><th class="num">Çarpıklık</th><th class="num">Aykırı (IQR)</th></tr>
${p.columns.filter((c) => c.type === 'numeric' && c.stats && c.stats.n).map((c) => `<tr><td>${esc(c.name)}</td><td class="num">${fmt(c.stats.mean)}</td><td class="num">${fmt(c.stats.std)}</td><td class="num">${fmt(c.stats.min)}</td><td class="num">${fmt(c.stats.q1)}</td><td class="num">${fmt(c.stats.median)}</td><td class="num">${fmt(c.stats.q3)}</td><td class="num">${fmt(c.stats.max)}</td><td class="num">${fmt(c.stats.skew)}</td><td class="num">${fmtInt(c.stats.outIQR)}</td></tr>`).join('')}</table>
<h2>En güçlü ilişkiler</h2>
<table><tr><th>Değişken A</th><th>Değişken B</th><th>Yöntem</th><th class="num">Değer</th></tr>
${pairs.map((x) => `<tr><td>${esc(x.a)}</td><td>${esc(x.b)}</td><td>${esc(x.method)}</td><td class="num">${fmt(x.value, 3)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">Hesaplanabilir ilişki yok.</td></tr>'}</table>
${mlBlock}
${steps.length ? `<h2>Uygulanan temizlik adımları</h2><ol>${steps.map((s, i) => `<li>${esc(STEP_LABEL[s.type](s))}${results[i] && results[i].affected !== undefined ? ` <span class="muted">(${fmtInt(results[i].affected)} değişiklik)</span>` : ''}</li>`).join('')}</ol><p class="muted">Temizlik sonrası: ${fmtInt(table.rows.length)} satır, ${fmtInt(table.headers.length)} sütun.</p>` : ''}
${state.code ? `<h2>pandas kodu</h2><pre>${esc(state.code)}</pre>` : ''}
<footer>Bu rapor Veriskop tarafından kullanıcının cihazında oluşturuldu; veri hiçbir sunucuya gönderilmedi.</footer>
</body></html>`;
}

export function buildMarkdown(state) {
  const { profile: p, original } = state;
  const lines = [
    `# Veri Kalitesi Raporu — ${original.name}`,
    '',
    `- **Satır:** ${fmtInt(p.N)}  `,
    `- **Sütun:** ${fmtInt(p.M)}  `,
    `- **Eksik hücre:** ${pct(p.missingRate)}  `,
    `- **Tekrar eden satır:** ${fmtInt(p.dupCount)}  `,
    `- **Sağlık skoru:** ${p.health.total}/100 (${p.health.verdict.label})`,
    '',
    '## Öne çıkanlar',
    ...p.insights.map((x) => `- ${x.replace(/<\/?strong>/g, '**').replace(/<[^>]+>/g, '')}`),
    '',
    '## Sorunlar',
    '| Önem | Sütun | Sorun |',
    '|---|---|---|',
    ...p.issues.slice(0, 60).map((i) => `| ${i.severity} | ${(i.column || '—').replace(/\|/g, '\\|')} | ${i.title.replace(/\|/g, '\\|')} |`),
    '',
    '## Veri sözlüğü',
    '| Sütun | Tip | Eksik | Farklı değer |',
    '|---|---|---|---|',
    ...p.columns.map((c) => `| ${c.name.replace(/\|/g, '\\|')} | ${TYPE_LABEL[c.type]} | ${pct(c.missingRate)} | ${fmtInt(c.distinct || 0)} |`),
    '',
    '_Veriskop ile tarayıcıda üretildi._',
  ];
  return lines.join('\n');
}
