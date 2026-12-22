# Yayın Notları

Site Cloudflare Pages üzerinde, `veriskop` projesinde barınır: https://veriskop.pages.dev

GitHub'a gönderilen değişiklikler siteyi kendiliğinden güncellemez. Yayınlamak için proje klasöründe:

```bash
npx wrangler@4 pages deploy . --project-name veriskop --branch main
```

Alternatif: Cloudflare panelinde **Workers & Pages → veriskop → Create deployment** ile klasörü yüklemek.

## Silinmemesi gereken dosyalar

- `googlec04e925cf55d4090.html`: Google Search Console sahiplik doğrulaması.
- `_redirects`: Doğrulama dosyasının yönlendirmesiz sunulmasını sağlar.
- `19e3d1dbb1019cfd3209c02edba32da1.txt`: IndexNow anahtarı (Bing ve Yandex bildirimleri). Protokol gereği herkese açıktır, gizli bilgi değildir.

## Adresler

Kanonik adresler uzantısızdır (`/rehber`, `/gizlilik`), çünkü Cloudflare Pages `.html` uzantılı adresleri uzantısız hâline yönlendirir. Alan adı değişirse `index.html`, `rehber.html`, `gizlilik.html`, `robots.txt` ve `sitemap.xml` güncellenmelidir.
