// Sentetik örnek veri setleri — gerçek kişilere ait değildir, sorunlar bilerek eklenmiştir.

import { rng } from './util.js';

const AD = ['Ayşe', 'Mehmet', 'Zeynep', 'Mustafa', 'Elif', 'Ahmet', 'Fatma', 'Emre', 'Selin', 'Burak', 'Deniz', 'Can', 'Ece', 'Kerem', 'Merve', 'Oğuz', 'İrem', 'Hakan', 'Sena', 'Tolga'];
const SOYAD = ['Yılmaz', 'Kaya', 'Demir', 'Şahin', 'Çelik', 'Yıldız', 'Aydın', 'Öztürk', 'Arslan', 'Doğan', 'Kılıç', 'Aslan', 'Koç', 'Kurt', 'Özdemir'];
const SEHIR = [['İstanbul', 0.38], ['Ankara', 0.18], ['İzmir', 0.14], ['Bursa', 0.09], ['Antalya', 0.08], ['Adana', 0.07], ['Konya', 0.06]];
const SEGMENT = [['Bireysel', 0.55], ['Kurumsal', 0.25], ['Premium', 0.2]];

function pickW(r, items) {
  let x = r();
  for (const [v, w] of items) {
    x -= w;
    if (x <= 0) return v;
  }
  return items[items.length - 1][0];
}
const p2 = (n) => String(n).padStart(2, '0');
function trNum(v) {
  // 12500.75 → "12.500,75"
  const [i, d] = v.toFixed(2).split('.');
  return `${i.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${d}`;
}
function gauss(r) {
  let u = 0;
  let v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
function fakeTckn(r) {
  const d = [1 + Math.floor(r() * 9)];
  for (let i = 1; i < 9; i++) d.push(Math.floor(r() * 10));
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  d.push((((odd * 7 - even) % 10) + 10) % 10);
  d.push(d.reduce((a, b) => a + b, 0) % 10);
  return d.join('');
}

export function customerSample() {
  const r = rng(2026);
  const headers = ['musteri_id', 'ad_soyad', 'e_posta', 'telefon', 'tc_kimlik', 'sehir', 'yas', 'aylik_gelir', 'uyelik_tarihi', 'segment', 'aylik_harcama', 'destek_talebi', 'kampanya_kodu', 'ulke', 'ayrildi'];
  const rows = [];
  for (let i = 0; i < 640; i++) {
    const ad = AD[Math.floor(r() * AD.length)];
    const soyad = SOYAD[Math.floor(r() * SOYAD.length)];
    const mail = `${ad}.${soyad}${i}`.toLocaleLowerCase('tr').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/i̇/g, 'i') + '@ornekmail.com';
    let sehir = pickW(r, SEHIR);
    const q = r();
    if (q < 0.05) sehir = sehir.toLocaleLowerCase('tr');
    else if (q < 0.08) sehir = sehir.replace('İ', 'I');
    else if (q < 0.11) sehir = `${sehir} `;
    const yas = Math.round(22 + r() * 45);
    const segment = pickW(r, SEGMENT);
    const gelir = Math.max(9000, Math.exp(10.2 + gauss(r) * 0.55) * (segment === 'Premium' ? 1.8 : segment === 'Kurumsal' ? 1.3 : 1));
    const harcama = Math.max(150, gelir * (0.08 + r() * 0.12));
    const destek = Math.floor(-Math.log(1 - r()) * 1.4);
    const y = 2019 + Math.floor(r() * 7);
    const tarih = `${p2(1 + Math.floor(r() * 28))}.${p2(1 + Math.floor(r() * 12))}.${y}`;
    const tenure = 2026 - y;
    const logit = -0.4 + destek * 0.55 - tenure * 0.28 - (segment === 'Premium' ? 0.9 : 0) + (yas < 30 ? 0.4 : 0) + gauss(r) * 0.6;
    const ayrildi = 1 / (1 + Math.exp(-logit)) > 0.5 ? 'Evet' : 'Hayır';
    const row = [
      String(10000 + i),
      `${ad} ${soyad}`,
      mail,
      `05${3 + Math.floor(r() * 3)}${Math.floor(r() * 10)} ${String(Math.floor(r() * 1000)).padStart(3, '0')} ${p2(Math.floor(r() * 100))} ${p2(Math.floor(r() * 100))}`,
      fakeTckn(r),
      sehir,
      String(yas),
      trNum(gelir),
      tarih,
      segment,
      trNum(harcama),
      String(destek),
      r() < 0.82 ? '' : `KMP${Math.floor(r() * 90 + 10)}`,
      'Türkiye',
      ayrildi,
    ];
    // Bilerek eklenen sorunlar
    if (r() < 0.07) row[6] = '';
    if (r() < 0.04) row[7] = 'bilinmiyor';
    if (r() < 0.06) row[10] = '';
    if (i === 17) row[6] = '999';
    if (i === 211) row[6] = '-4';
    if (i === 333) row[7] = trNum(2_450_000);
    rows.push(row);
  }
  for (let k = 0; k < 14; k++) rows.push(rows[Math.floor(r() * 600)].slice());
  return { name: 'ornek_musteri_verisi.csv', headers, rows, meta: { format: 'CSV', delimiter: ';', delimiterName: 'noktalı virgül', encoding: 'UTF-8', malformedRows: 0, sample: true } };
}

export function studentSample() {
  const r = rng(77);
  const headers = ['ogrenci_no', 'cinsiyet', 'bolum', 'calisma_saati', 'devamsizlik', 'uyku_saati', 'vize', 'final', 'donem_ortalamasi', 'harf_notu', 'gecti'];
  const BOLUM = [['Bilgisayar Müh.', 0.3], ['İşletme', 0.25], ['Psikoloji', 0.2], ['İktisat', 0.15], ['Matematik', 0.1]];
  const rows = [];
  for (let i = 0; i < 420; i++) {
    const calisma = Math.max(0, 6 + gauss(r) * 3.2);
    const devam = Math.max(0, Math.round(4 + gauss(r) * 3));
    const uyku = Math.min(10, Math.max(4, 7 + gauss(r) * 1.1));
    const yetenek = gauss(r) * 9;
    const vize = Math.min(100, Math.max(0, 42 + calisma * 3.6 - devam * 1.4 + yetenek + gauss(r) * 8));
    const final = Math.min(100, Math.max(0, 38 + calisma * 4 - devam * 1.8 + (uyku - 7) * 2 + yetenek + gauss(r) * 10));
    const ort = vize * 0.4 + final * 0.6;
    const harf = ort >= 85 ? 'AA' : ort >= 75 ? 'BA' : ort >= 65 ? 'BB' : ort >= 55 ? 'CB' : ort >= 50 ? 'CC' : 'FF';
    const row = [
      String(2024000 + i),
      r() < 0.52 ? 'Kadın' : 'Erkek',
      pickW(r, BOLUM),
      calisma.toFixed(1),
      String(devam),
      uyku.toFixed(1),
      vize.toFixed(0),
      final.toFixed(0),
      ort.toFixed(2),
      harf,
      ort >= 50 ? 'Evet' : 'Hayır',
    ];
    if (r() < 0.05) row[5] = '';
    if (r() < 0.03) row[3] = 'NA';
    rows.push(row);
  }
  return { name: 'ornek_ogrenci_notlari.csv', headers, rows, meta: { format: 'CSV', delimiter: ',', delimiterName: 'virgül', encoding: 'UTF-8', malformedRows: 0, sample: true } };
}
