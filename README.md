# Lyrica Lyrics

Spotify'da çalan şarkı için **çok kaynaklı lirik arama motoru** ve tam ekran lirik oynatıcısı.
Spicetify özel uygulaması (custom app) olarak çalışır.

Tek bir veritabanına bağlı değildir: LiriQo'nun çoklu sağlayıcı aramasını, AMLL TTML DB'yi ve
LRCLIB'i paralel olarak dener, dönen tüm adayları doğruluk ve senkron kalitesine göre sıralar ve
en iyisini mevcut renderer'da gösterir. Kullanıcı istediği an başka bir kaynağa geçebilir.

## Kaynaklar

| Kaynak | İçerik | Senkron |
| --- | --- | --- |
| **LiriQo** (`/v1/lyrics?full=1`) | Apple Music, KuGou, QQ Music, NetEase, Kuwo, Migu, PetitLyrics, Unison, LRCLIB, YouTube Music | hece / kelime / karakter / satır / düz |
| **AMLL TTML DB** | Topluluk TTML arşivi (+ Spotify ID eşleşmesi) | kelime |
| **LRCLIB** | Doğrudan API (`/get`, `/search`) | satır / düz |

LiriQo sonuçlarındaki her aday ayrı ayrı değerlendirilir; "ilk sonuç" veya "tek sağlayıcı"
mantığı yoktur. Bir sağlayıcı hata verirse diğerleri çalışmaya devam eder.

## Nasıl çalışır

1. Şarkı değişince Spotify meta verisi okunur: track ID, ad, sanatçı, albüm, süre, ISRC.
2. Önbellekte bu şarkı için kayıt varsa ağa hiç çıkılmaz.
3. LiriQo (full mod), AMLL TTML DB ve LRCLIB paralel çağrılır; her biri süre aşımı ve
   `AbortController` ile korunur.
4. Dönen adaylar normalize edilir (TTML, LRC/LRCX, YRC, KRC, QRC, MRC, WSY, düz).
5. **Doğruluk önce** gelir: başlık, sanatçı, albüm, ISRC ve süre karşılaştırılır; remix, cover,
   live, sped up gibi sürümler cezalandırılır. Yanlış kelime-senkron, doğru satır-senkronun
   gerisinde kalır. Sadece satır zamanı varsa kelime zamanı **uydurulmaz**.
6. Eşit doğrulukta senkron granülerliği sıralanır: hece → kelime → karakter → satır → düz.
7. En iyi aday anında gösterilir; diğerleri kaynak seçicide listelenir.
8. Sonuçlar `localStorage`'da şarkı bazında önbelleğe alınır (30 gün, en fazla 20 şarkı).

## Kurulum

### GitHub'dan (önerilen)

```powershell
cd "$env:APPDATA\spicetify\CustomApps"
git clone https://github.com/hhatipoglu0505-prog/lyrica-lyrics ttml-lyrics
spicetify config custom_apps ttml-lyrics
spicetify apply
```

Klasör adı **`ttml-lyrics`** olmalı (uygulama klasörü adıyla eşleşir). Yukarıdaki komut bunu
otomatik yapar. Zaten `ttml-lyrics` klasörün varsa önce yedekle veya sil.

Sonra Spotify'ı yeniden başlat; sol kenarda **Lyrica Lyrics** sekmesi görünür.

### Elle

Repoyu indir (<https://github.com/hhatipoglu0505-prog/lyrica-lyrics>), içeriğini şu klasöre kopyala:

```
%APPDATA%\spicetify\CustomApps\ttml-lyrics\
```

`manifest.json` ve `index.js` doğrudan bu klasörün içinde olmalı (ekstra alt klasör olmadan).
Ardından `spicetify apply`.

### Güncelleme

```powershell
cd "$env:APPDATA\spicetify\CustomApps\ttml-lyrics"
git pull
spicetify apply
```

### Git kurulu değilse

Git for Windows'u kur: <https://git-scm.com/download/win>. `git` komutu tanınmıyorsa bu adım gerekli.

## Kullanım

- **Kaynak seçici:** Normal görünümde ve tam ekranda, mevcut liriklerin altında/üstünde
  "Söz kaynağı: … · N kaynak" satırı bulunur. Her düğme bir sağlayıcı adayıdır
  (Apple Music, KuGou, QQ Music, NetEase, Kuwo, PetitLyrics, AMLL, LRCLIB …) ve yanında
  senkron türü yazar. Tıklayınca o kaynak gösterilir.
- **Kalıcı seçim:** Seçtiğin kaynak o şarkı için saklanır; şarkıya geri dönünce aynı kaynak açılır.
- **Bozuk kaynak:** Kayıtlı kaynak artık yoksa uyarı gösterilir ve en iyi kaynak açılır; başka
  bir kaynak seçebilirsin.
- **TTML Yükle:** Elindeki `.ttml` dosyasını o şarkıya bağlar ve aramaya göre öncelikli kullanır.
  **Yükleneni kaldır** ile silinir.
- **Tam ekran (F):** Spotify penceresini gerçek tam ekrana alır. Kapak bir yana, lirikler diğer
  yana yerleşir; ok tuşuyla taraf değiştirilir. Fare 2.6 sn durunca kontroller gizlenir.
- **Liriklere tıkla:** Satıra tıklayınca satır başına, kelimeye tıklayınca o kelimeye atlar.

## Ayarlar

Dişli butonu paneli açar; üstteki **Ayar ara** alanı isim/açıklamaya göre filtreler. Her değişiklik
anında uygulanır ve `localStorage` (`ttml-lyrics:settings`) içine yazılır.

**Metin**
- Söz boyutu (%60–200)

**Stil**
- Görsel stil: Spring / Bloom
- Önceki satırları soldur
- Bölünmüş kelimeleri birleştir: Tümü / Kapalı / Düzenli söylenen / Uzun söylenen
- Hece temposunu koru
- Söz akış animasyonu
- Satır vurgusu

**Satırlar**
- Romanizasyon: satır altında / satırın yerine
- Duet girintisi
- Krediler son şarkıcıyı izlesin
- Sabit krediler

**Tam ekran arka planı**
- Kapak / Fotoğraf / Video / Sanatçı görseli
- Bulanıklık, karartma

**Lirik kaynakları**
- Her sağlayıcı için aç/kapa anahtarı. Kapatılan sağlayıcı o anki aramada sorgulanmaz ve
  LiriQo sonuçlarındaki ilgili adaylar elenir.
- `LRCLIB` anahtarı hem LiriQo içindeki LRCLIB sonuçlarını hem doğrudan LRCLIB sorgusunu kapatır.
- `AMLL TTML DB` anahtarı ek TTML aramasını kapatır.

## Desteklenen biçimler

| Biçim | Not |
| --- | --- |
| TTML | AMLL; kelime zamanları, duet (`ttm:agent`), çeviri, romanizasyon, söz yazarı |
| LRC / LRCX | Satır ve `<mm:ss.xx>` kelime etiketleri |
| YRC, QRC, MRC, WSY | `[başlangıç,süre](başlangıç,süre)kelime` |
| KRC | `[başlangıç,süre]<başlangıç,süre,0>kelime` |
| Düz | Zaman bilgisi olmayan metin |

Zengin biçimler düz metne indirgenmez: kelime/hece/karakter zamanları, arka vokal, şarkıcı,
çeviri, romanizasyon ve kaynak bilgisi korunur. Renderer, liriklerin senkron türünü bilir.

## Dosya yapısı

```
ttml-lyrics/
├── manifest.json        # Spicetify app tanımı + subfiles sırası
├── index.js             # App, LyricsView, SettingsPanel, kaynak seçici
├── parser.js            # TTML çözümleyici
├── lyrics-core.js       # Ağ istekleri, zaman aşımı, biçim çözümleyicileri
├── lyrics-rank.js       # Doğruluk puanı, sıralama, tekilleştirme
├── lyrics-cache.js      # Şarkı önbelleği + kaynak seçimi
├── lyrics-sources.js    # LiriQo, AMLL, LRCLIB sağlayıcıları
├── lyrics-search.js     # Paralel toplama, seçim, önbellek akışı
├── style.css            # Görünüm
├── test.html            # Parser testleri
├── settings-test.html   # Ayar davranışı testi (yerel TTML)
└── mock-test.html       # Sahte Spicetify.Player ile UI testi
```

`manifest.json` içindeki `subfiles` sırası önemlidir: `parser.js` → `lyrics-core.js` →
`lyrics-rank.js` → `lyrics-cache.js` → `lyrics-sources.js` → `lyrics-search.js`.

## Geliştirme ve test

Tarayıcıda:

```
python -m http.server 8765
```

- `http://localhost:8765/test.html` — TTML/LRC/dense parser testleri
- `http://localhost:8765/settings-test.html` — ayar paneli davranışı (yerel TTML)
- `http://localhost:8765/mock-test.html` — sahte oynatıcı ile arayüz ve kaynak seçici

> Not: `settings-test.html` ve `mock-test.html` yalnızca test sayfalarıdır; ağ yanıtlarını
> kendi içlerinde taklit ederler. Uygulama kodunda (`index.js`, `lyrics-*.js`) sahte sağlayıcı
> veya uydurma lirik yoktur.

Sözdizimi kontrolü:

```powershell
node --check index.js
node --check lyrics-core.js
node --check lyrics-rank.js
node --check lyrics-cache.js
node --check lyrics-sources.js
node --check lyrics-search.js
```

## API notları

- **LiriQo:** İstekler `X-Client-ID` başlığı ile yapılır; istemci kimliği bir kez üretilip
  `localStorage` (`ttml-lyrics:client-id`) içinde saklanır. Tarayıcının kendi `User-Agent`
  başlığı korunur (elle ayarlanmaz). Servis dakikada 5 istek sınırı uygular; 429 yanıtında
  `Retry-After` dikkate alınır, 5xx için sınırlı geri çekilme vardır.
- **LRCLIB:** Genel API; CORS açıktır, kimlik doğrulama gerekmez.
- **AMLL TTML DB:** Önce jsDelivr CDN, sonra GitHub raw denenir.

Uygulama hiçbir sağlayıcıda kimlik doğrulama, abonelik veya erişim kısıtı atlatmaz. Yalnızca
herkese açık uç noktaları kullanır.

## Atıf ve sorumluluk

Lirik metinleri ilgili hak sahiplerine aittir. Uygulama yalnızca mevcut genel API'lerden
sonuç gösterir ve kaynak atfını ("Sözler · Apple Music" gibi) görünür tutar. Ticari kullanım
veya yeniden dağıtım öncesi sağlayıcıların kullanım koşullarını kontrol et.

Bu proje Spotify, Apple, KuGou, QQ Music, NetEase, LRCLIB, AMLL veya LiriQo ile resmî
ilişkili değildir. Sağlayıcı API'leri haber verilmeden değişebilir.

## Lisans

MIT — `LICENSE` dosyasına bak.
