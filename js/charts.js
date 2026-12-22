// ECharts sarmalayıcıları — tüm grafikler aynı karanlık temayı kullanır.

import { loadLib } from './libs.js';
import { histogram } from './stats.js';
import { fmt, fmtDate } from './util.js';

export const C = {
  text: '#c9cbe0',
  dim: '#7c809c',
  line: 'rgba(255,255,255,0.07)',
  teal: '#6ff0d6',
  violet: '#a98bfa',
  gold: '#f2c46d',
  rose: '#f47c8e',
  panel: '#10121c',
};
const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const tracked = new Set();

export const ensureCharts = () => loadLib('echarts');

function tooltip(extra = {}) {
  return { backgroundColor: C.panel, borderColor: '#2b2f48', textStyle: { color: '#e9eaf3', fontFamily: FONT, fontSize: 12 }, confine: true, ...extra };
}
function axis(extra = {}) {
  return {
    axisLine: { lineStyle: { color: C.line } },
    axisTick: { show: false },
    axisLabel: { color: C.dim, fontFamily: FONT, fontSize: 11, hideOverlap: true },
    splitLine: { lineStyle: { color: C.line } },
    ...extra,
  };
}
function render(el, option) {
  if (!el || !window.echarts) return null;
  let inst = window.echarts.getInstanceByDom(el);
  if (!inst) inst = window.echarts.init(el, null, { renderer: 'canvas' });
  inst.setOption({ backgroundColor: 'transparent', textStyle: { fontFamily: FONT }, animationDuration: 500, ...option }, true);
  tracked.add(el);
  return inst;
}
export function disposeWithin(root) {
  if (!window.echarts) return;
  for (const el of [...tracked]) {
    if (!el.isConnected || root.contains(el)) {
      const inst = window.echarts.getInstanceByDom(el);
      if (inst) inst.dispose();
      tracked.delete(el);
    }
  }
}
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    for (const el of tracked) {
      const inst = window.echarts && window.echarts.getInstanceByDom(el);
      if (inst && el.isConnected) inst.resize();
    }
  }, 150);
});
export function resizeAll() {
  for (const el of tracked) {
    const inst = window.echarts && window.echarts.getInstanceByDom(el);
    if (inst && el.isConnected) inst.resize();
  }
}
export function chartImage(el) {
  const inst = window.echarts && el ? window.echarts.getInstanceByDom(el) : null;
  return inst ? inst.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#0b0c14' }) : null;
}

export function histogramChart(el, sorted, { isDate = false } = {}) {
  const h = histogram(sorted, isDate ? 40 : 40);
  const label = (v) => (isDate ? fmtDate(v) : fmt(v));
  const data = h.counts.map((c, i) => [`${label(h.edges[i])} – ${label(h.edges[i + 1])}`, c]);
  return render(el, {
    grid: { left: 8, right: 12, top: 16, bottom: 8, containLabel: true },
    tooltip: tooltip({ trigger: 'axis', axisPointer: { type: 'shadow' } }),
    xAxis: axis({ type: 'category', data: data.map((d) => d[0]), axisLabel: { color: C.dim, fontSize: 10, formatter: (v) => v.split(' – ')[0] } }),
    yAxis: axis({ type: 'value', minInterval: 1 }),
    series: [{ type: 'bar', data: data.map((d) => d[1]), barCategoryGap: '8%', itemStyle: { color: new window.echarts.graphic.LinearGradient(0, 0, 0, 1, [{ offset: 0, color: C.teal }, { offset: 1, color: 'rgba(111,240,214,0.15)' }]), borderRadius: [3, 3, 0, 0] } }],
  });
}

export function boxChart(el, s, name) {
  const outliers = [];
  if (s.sorted) {
    const arr = s.sorted;
    const step = Math.max(1, Math.floor(arr.length / 4000));
    for (let i = 0; i < arr.length; i += step) if (arr[i] < s.lowerFence || arr[i] > s.upperFence) outliers.push([arr[i], 0]);
  }
  const lo = Math.max(s.min, s.lowerFence);
  const hi = Math.min(s.max, s.upperFence);
  return render(el, {
    grid: { left: 8, right: 16, top: 8, bottom: 8, containLabel: true },
    tooltip: tooltip({ trigger: 'item', formatter: (p) => (p.seriesType === 'boxplot' ? `Alt sınır: ${fmt(p.data[1])}<br>Q1: ${fmt(p.data[2])}<br>Medyan: ${fmt(p.data[3])}<br>Q3: ${fmt(p.data[4])}<br>Üst sınır: ${fmt(p.data[5])}` : `Aykırı: ${fmt(p.data[0])}`) }),
    xAxis: axis({ type: 'value', scale: true }),
    yAxis: axis({ type: 'category', data: [name], axisLabel: { show: false } }),
    series: [
      { type: 'boxplot', data: [[lo, s.q1, s.median, s.q3, hi]], itemStyle: { color: 'rgba(169,139,250,0.18)', borderColor: C.violet }, boxWidth: [20, 36] },
      { type: 'scatter', data: outliers.slice(0, 600), symbolSize: 5, itemStyle: { color: C.rose, opacity: 0.7 } },
    ],
  });
}

export function barChart(el, labels, values, { horizontal = true, color = C.violet, percent = false, max } = {}) {
  const fmtV = (v) => (percent ? `%${fmt(v, 1)}` : fmt(v));
  const cat = axis({ type: 'category', data: labels, axisLabel: { color: C.dim, fontSize: 11, width: 140, overflow: 'truncate' }, inverse: horizontal });
  const val = axis({ type: 'value', max, axisLabel: { color: C.dim, fontSize: 10, formatter: (v) => fmtV(v) } });
  return render(el, {
    grid: { left: 8, right: 24, top: 10, bottom: 8, containLabel: true },
    tooltip: tooltip({ trigger: 'axis', axisPointer: { type: 'shadow' }, valueFormatter: fmtV }),
    xAxis: horizontal ? val : cat,
    yAxis: horizontal ? cat : val,
    series: [{ type: 'bar', data: values, barMaxWidth: 22, itemStyle: { color, borderRadius: horizontal ? [0, 4, 4, 0] : [4, 4, 0, 0] } }],
  });
}

export function heatmapChart(el, xNames, yNames, matrix, { min = -1, max = 1, diverging = true, digits = 2 } = {}) {
  const data = [];
  for (let i = 0; i < yNames.length; i++) for (let j = 0; j < xNames.length; j++) {
    const v = matrix[i][j];
    data.push([j, i, Number.isFinite(v) ? Number(v.toFixed(digits)) : '-']);
  }
  const showLabels = xNames.length <= 12;
  return render(el, {
    grid: { left: 8, right: 16, top: 8, bottom: 56, containLabel: true },
    tooltip: tooltip({ trigger: 'item', formatter: (p) => `${yNames[p.data[1]]} × ${xNames[p.data[0]]}<br><b>${p.data[2] === '-' ? '—' : fmt(p.data[2], digits)}</b>` }),
    xAxis: axis({ type: 'category', data: xNames, splitArea: { show: false }, axisLabel: { color: C.dim, fontSize: 10, rotate: xNames.length > 5 ? 40 : 0, width: 90, overflow: 'truncate' } }),
    yAxis: axis({ type: 'category', data: yNames, inverse: true, axisLabel: { color: C.dim, fontSize: 10, width: 110, overflow: 'truncate' } }),
    visualMap: {
      min,
      max,
      calculable: false,
      orient: 'horizontal',
      left: 'center',
      bottom: 0,
      itemWidth: 10,
      itemHeight: 140,
      textStyle: { color: C.dim, fontSize: 10 },
      inRange: { color: diverging ? ['#f47c8e', '#3a2340', '#141626', '#1d3b44', '#6ff0d6'] : ['#141626', '#2e2a55', '#a98bfa', '#6ff0d6'] },
    },
    series: [{ type: 'heatmap', data, label: { show: showLabels, color: '#e9eaf3', fontSize: 10, formatter: (p) => (p.data[2] === '-' ? '' : fmt(p.data[2], digits)) }, itemStyle: { borderColor: '#0b0c14', borderWidth: 1 }, emphasis: { itemStyle: { borderColor: C.teal } } }],
  });
}

export function scatterChart(el, xs, ys, xName, yName) {
  const pts = [];
  for (let i = 0; i < xs.length; i++) if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) pts.push([xs[i], ys[i]]);
  const step = Math.max(1, Math.floor(pts.length / 3000));
  const data = step > 1 ? pts.filter((_, i) => i % step === 0) : pts;
  return render(el, {
    grid: { left: 8, right: 20, top: 20, bottom: 28, containLabel: true },
    tooltip: tooltip({ trigger: 'item', formatter: (p) => `${xName}: ${fmt(p.data[0])}<br>${yName}: ${fmt(p.data[1])}` }),
    xAxis: axis({ type: 'value', scale: true, name: xName, nameLocation: 'middle', nameGap: 26, nameTextStyle: { color: C.dim } }),
    yAxis: axis({ type: 'value', scale: true, name: yName, nameTextStyle: { color: C.dim } }),
    series: [{ type: 'scatter', data, symbolSize: 5, itemStyle: { color: C.teal, opacity: 0.55 }, large: data.length > 2000 }],
  });
}

export function pieChart(el, items) {
  const palette = [C.teal, C.violet, C.gold, C.rose, '#7fb4ff', '#c38bfa', '#5fd39a', '#f59d6d'];
  return render(el, {
    tooltip: tooltip({ trigger: 'item', valueFormatter: (v) => fmt(v, 0) }),
    color: palette,
    series: [{ type: 'pie', radius: ['48%', '74%'], center: ['50%', '52%'], data: items.map(([name, value]) => ({ name, value })), label: { color: C.text, fontSize: 11, formatter: '{b}\n{d}%' }, itemStyle: { borderColor: '#0b0c14', borderWidth: 2 } }],
  });
}
