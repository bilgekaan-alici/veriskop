// Harici kütüphaneler yalnızca ihtiyaç anında yüklenir (açılış sayfası hızlı kalsın diye).
// Sürümler sabitlenmiştir; bir sürüm değişirse burayı güncelle.

const URLS = {
  papa: 'https://cdnjs.cloudflare.com/ajax/libs/PapaParse/5.4.1/papaparse.min.js',
  xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js',
  echarts: 'https://cdnjs.cloudflare.com/ajax/libs/echarts/5.6.0/echarts.min.js',
};
const GLOBALS = { papa: 'Papa', xlsx: 'XLSX', echarts: 'echarts' };
const pending = new Map();

export function loadLib(name) {
  if (window[GLOBALS[name]]) return Promise.resolve(window[GLOBALS[name]]);
  if (pending.has(name)) return pending.get(name);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = URLS[name];
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => (window[GLOBALS[name]] ? resolve(window[GLOBALS[name]]) : reject(new Error(`${name} yüklenemedi`)));
    s.onerror = () => {
      pending.delete(name);
      s.remove();
      reject(new Error('Gerekli bir bileşen indirilemedi. İnternet bağlantını kontrol edip tekrar dene.'));
    };
    document.head.appendChild(s);
  });
  pending.set(name, p);
  return p;
}
