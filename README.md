# 🔍 Veriskop: Tarayıcıda Veri Kalitesi ve Veri Analizi Aracı

Bu proje; kullanıcıların CSV ve Excel dosyalarındaki sorunları bulmasını, verisini temizlemesini ve makine öğrenmesine hazırlamasını sağlayan ücretsiz bir web uygulamasıdır. Bütün hesaplamalar kullanıcının tarayıcısında yapılır; yüklenen dosya hiçbir sunucuya gönderilmez.

**🌐 Canlı site:** [veriskop.pages.dev](https://veriskop.pages.dev)

![Veriskop genel bakış ekranı](docs/genel-bakis.png)

---

## 🚀 Proje Mimarisi ve Teknoloji Yığını

Proje sunucusuz (backend'siz) statik bir sitedir. Kod, her biri tek bir işten sorumlu ES modüllerine ayrılmıştır; derleme (build) adımı yoktur.

### 💻 Uygulama

- **Dil:** Vanilla JavaScript (ES modülleri), HTML5, CSS3
- **İstatistik ve ML:** Harici kütüphane kullanılmadan yazılmış istatistik fonksiyonları, lojistik ve doğrusal regresyon (Adam optimizasyonu)
- **Stil ve Arayüz:** Duyarlı (responsive) karanlık tema, klavye ile gezinme desteği

### 📦 Kütüphaneler

| Kütüphane | Sürüm | Görevi |
|---|---|---|
| PapaParse | 5.4.1 | CSV okuma |
| SheetJS CE | 0.20.3 | Excel okuma ve yazma |
| Apache ECharts | 5.6.0 | Grafikler |
| DuckDB-WASM | 1.29.0 | Tarayıcıda SQL |

Kütüphaneler CDN'den, sabit sürümle yüklenir. Excel ve SQL motoru yalnızca ihtiyaç olduğunda indirilir.

### ☁️ Yayın

- **Barındırma:** Cloudflare Pages
- **Güvenlik:** Content Security Policy ve güvenlik başlıkları (`_headers`)

---

## 🔑 Öne Çıkan Özellikler

1. **Veri Kalitesi Denetimi:**
   - Eksik değer, tekrar eden satır, aykırı değer (IQR ve Z-skor), tip karışıklığı ve yazım farkı tespiti.
   - 0–100 arası sağlık skoru ve sorunlar için tek tıkla düzeltme.

2. **Türkçe Veri Desteği:**
   - `1.234,56` sayı biçimi, `gün.ay.yıl` tarihleri ve Windows-1254 karakter kodlaması.
   - "İstanbul", "istanbul" ve "Istanbul" gibi farklı yazımların birleştirilmesi.

3. **Kişisel Veri Tespiti (KVKK):**
   - TC kimlik no, IBAN ve kart numarası doğrulama algoritmalarıyla; telefon ve e-posta biçim kontrolüyle bulunur.
   - Paylaşmadan önce tek tıkla maskeleme.

4. **Makine Öğrenmesi Öncesi Denetim:**
   - Hedef sütun analizi, sınıf dengesizliği ve veri sızıntısı (`data leakage`) taraması.
   - Tarayıcıda eğitilen baz model, karışıklık matrisi, özellik önemi ve scikit-learn başlangıç kodu.

5. **Veri Temizleme ve Kod Üretimi:**
   - 15 farklı temizlik işlemi, geri al / yinele desteği.
   - Yapılan adımlar için `pandas` kodu; temiz veriyi CSV, Excel veya JSON olarak indirme.

6. **İlişki Analizi, SQL ve Raporlama:**
   - Pearson, Spearman, Cramér's V ve korelasyon oranı; ısı haritaları ve dağılım grafikleri.
   - Tarayıcıda SQL sorgusu; HTML, PDF ve Markdown rapor.

**Üç çalışma modu vardır:** Kalite Denetimi, Öğrenci / EDA (her istatistik açıklamalı) ve ML Denetimi.

---

## 📸 Ekran Görüntüleri

| Sorun tespiti | ML denetimi |
|---|---|
| ![Sorunlar sekmesi](docs/sorunlar.png) | ![ML denetimi sekmesi](docs/ml-denetimi.png) |

<details>
<summary>Ana sayfa</summary>

![Ana sayfa](docs/ana-sayfa.png)

</details>

Görüntülerdeki veriler uygulamanın ürettiği sentetik örneklerdir, gerçek kişilere ait değildir.

---

## 🛠️ Kurulum ve Çalıştırma

### 1. Gereksinimler

- Güncel bir tarayıcı (Chrome, Edge, Firefox veya Safari)
- Yerel sunucu için Python 3 **veya** Node.js
- Kütüphaneler CDN'den geldiği için internet bağlantısı

### 2. Projeyi İndirme

```bash
git clone https://github.com/bilgekaan-alici/veriskop.git
cd veriskop
```

### 3. Çalıştırma

```bash
python -m http.server 5500
```

veya

```bash
npx serve -l 5500 .
```

Ardından tarayıcıda `http://localhost:5500` adresini aç. ES modülleri kullanıldığı için `index.html` dosyasına çift tıklamak yeterli değildir.

Denemek için kendi dosyana ihtiyacın yok: ana sayfadaki **Müşteri verisi (kirli)** veya **Öğrenci notları** örneğini seçebilirsin.

---

## 📁 Proje Yapısı

```text
veriskop/
├── index.html          # Ana sayfa ve uygulama
├── rehber.html         # Veri analizi rehberi ve istatistik sözlüğü
├── gizlilik.html       # Gizlilik açıklaması
├── 404.html
├── css/
│   └── style.css
├── js/
│   ├── app.js          # Arayüz ve durum yönetimi
│   ├── parse.js        # CSV, Excel, JSON ve URL okuma
│   ├── profile.js      # Tip tahmini, sorunlar, skorlar, KVKK tespiti
│   ├── stats.js        # İstatistik fonksiyonları
│   ├── ml.js           # Hedef analizi, sızıntı taraması, baz model
│   ├── clean.js        # Temizlik adımları, pandas kodu, dışa aktarım
│   ├── charts.js       # Grafikler
│   ├── sql.js          # DuckDB-WASM bağlantısı
│   ├── report.js       # HTML ve Markdown rapor
│   ├── samples.js      # Sentetik örnek veri üreticileri
│   ├── libs.js         # Kütüphanelerin sabit sürümleri
│   └── util.js         # Ortak yardımcılar
└── docs/               # Ekran görüntüleri ve yayın notları
```

---

## 🔒 Gizlilik

- Dosyalar yalnızca tarayıcının belleğinde işlenir; sayfa kapanınca silinir.
- Çerez, kullanıcı hesabı ve analitik takibi yoktur.
- Ağdan yalnızca kütüphane kodları indirilir.

---

## ⚠️ Bilinen Sınırlar

- Dosya boyutu üst sınırı 300 MB'tır; pratikte sınırı tarayıcının belleği belirler.
- Büyük verilerde ilişkiler 20.000, baz model 10.000 satırlık örneklemle hesaplanır.
- Baz model doğrusal bir başlangıç modelidir; nihai model yerine geçmez.

---

## 👤 Geliştirici

**Bilge Kaan Alıcı** · [@bilgekaan-alici](https://github.com/bilgekaan-alici)
