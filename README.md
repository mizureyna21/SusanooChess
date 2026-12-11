<p align="center">
  <img src="icons/susanoochess.png" width="120" alt="Logo SusanooChess">
</p>

# Susanoo Chess - Chess Engine

<p align="center">
  <a href="https://github.com/mizureyna21/SusanooChess/releases/latest"><img src="https://img.shields.io/github/v/release/mizureyna21/SusanooChess?label=release" alt="Rilis terbaru"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="Lisensi GPLv3"></a>
  <img src="https://img.shields.io/badge/Chrome-MV3-%234285F4" alt="Chrome Manifest V3">
</p>

**Bahasa Indonesia** | [English](README.en.md)

Ekstensi Chrome/Edge/Brave (Manifest V3) yang menampilkan analisis Stockfish WASM di chess.com. Engine jalan di browser, bukan di server.

## Tampilan

<p align="center">
  <img src="docs/screenshots/widget.png" width="340" alt="Widget SusanooChess">
</p>
<p align="center">
  <img src="docs/screenshots/board.png" width="560" alt="Panah kandidat MultiPV di papan">
</p>

## Fitur Utama

### Engine
- **Stockfish lokal (WASM)** — jalan lewat Blob Worker di browser
- **14 Level ELO** — Bronze (1000) hingga Stockfish (3000). Tiap level punya Skill Level, depth, batas error, dan blunder rate sendiri; tabel lengkapnya ada di bagian Konfigurasi ELO
- **Mode Shogun** — versi lebih kuat dari mode Samurai: depth dan skill lebih tinggi di setiap level ELO
- **Preset time control** — OFF, 1+0, 2+1, 3+2, 5+0, atau 10+0. Preset membatasi berapa lama engine berpikir per langkah, supaya saran tidak terlambat di game cepat. Batas ms bisa diubah manual dengan stepper − / + (kelipatan 100 ms, rentang 100–30000)
- **Play style** — Balanced selalu ambil langkah terbaik. Aggressive memilih kandidat yang menangkap, Defensive memilih yang tidak. Diatur lewat Contempt dan pemilihan langkah MultiPV
- **Opening book** — preset pembukaan fleksibel berbasis target: London System sebagai Putih, Sicilian Defence sebagai Hitam melawan 1.e4. Langkah setup dimainkan bergiliran selama masih legal; setelah setup selesai, engine mengambil alih lagi. Bisa dimatikan di tab ENGINE
- **Hash table** — 16MB, atau 32MB di level 3000
- **Movetime cap di level tinggi** — level 2500 ke atas memakai batas waktu per langkah
- **Castling tracking** — gerakan king/rook dicatat supaya castling rights di FEN benar

### Visualisasi
- **Candidate lines (MultiPV)** — 3 kandidat teratas di tab LINES dengan bar probabilitas relatif. Di papan digambar sebagai panah cyan/amber/merah, dengan badge persentase di kotak tujuan
- **Mode panah dan highlight** — saran langkah digambar dengan injeksi DOM langsung ke board (bekerja di desktop dan mobile)
- **Arrows on board** — tampilkan ketiga kandidat (ALL 3) atau yang terbaik saja (BEST ONLY)
- **Eval bar** — bar evaluasi vertikal di samping board, memakai sigmoid lichess untuk menunjukkan keunggulan putih/hitam
- **5 Warna Panah** — Cyan, Green, Magenta, Yellow, Orange
- **5 Tema Widget** — Dark, Light, Purple, Green, Orange

### Analisis
- **Live accuracy** — akurasi langkah untuk kedua sisi dari rumus lichess (win% loss → accuracy). Ditampilkan di strip yang selalu terlihat dan di tab Info

### Widget
- **Bisa digeser** — widget mengambang dengan 5 tab
- **Tab**: Engine, Info, Style, Lines, Eval
- **Settings tersimpan** — semua preferensi disimpan via `chrome.storage`
- **Auto play** — switch manual di tab ENGINE. Saat ON, langkah rekomendasi dimainkan otomatis tanpa kamu menggerakkan mouse. Default OFF dan selalu mulai OFF setelah halaman dimuat ulang; autoplay mematikan dirinya kalau langkah gagal masuk ke board. Jeda tetap sebelum move dimainkan bisa diatur dengan stepper MOVE DELAY (0–5000 ms, kelipatan 100; default 600 ms) di bawah switch Auto play

## Instalasi

### Chrome / Edge / Brave / Lemur (Android)

1. Clone repo ini, atau unduh [ZIP rilis terbaru](https://github.com/mizureyna21/SusanooChess/releases/latest) lalu ekstrak
2. Buka `chrome://extensions` (atau `edge://extensions`)
3. Aktifkan **Developer mode** (toggle kanan atas)
4. Klik **Load unpacked**
5. Pilih folder repo (yang berisi `manifest.json`)
6. Navigasi ke [chess.com](https://chess.com) dan mulai game

## Struktur Proyek

```
├── manifest.json              # Konfigurasi ekstensi (MV3)
├── background/
│   └── service-worker.js      # Background script (relay pengaturan)
├── content/
│   ├── state.js               # Shared runtime state (window.SusanooState)
│   ├── board.js               # Deteksi board, FEN parser, castling tracking
│   ├── drawing.js             # Render panah/highlight via DOM injection
│   ├── evalbar.js             # Bar evaluasi vertikal di samping board
│   ├── accuracy.js            # Live accuracy per sisi (win% loss lichess)
│   ├── engine.js              # Wrapper Stockfish WASM engine
│   ├── widget.js              # UI widget mengambang & event handlers
│   ├── content.js             # Main loop, message handler, boot sequence
│   └── widget.css             # Style widget dengan CSS custom properties
├── engine/
│   ├── stockfish.js           # Stockfish JS (dikompilasi dari C++)
│   └── stockfish.wasm         # Binary WebAssembly Stockfish
├── popup/
│   ├── popup.html             # Halaman popup ekstensi
│   ├── popup.js               # Logika popup
│   └── popup.css              # Style popup
├── icons/
│   ├── icon.svg
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── LICENSE
└── README.md
```

### Urutan Load Modul

File dimuat dalam urutan ini (didefinisikan di `manifest.json`):

```
state.js → board.js → drawing.js → evalbar.js → accuracy.js → engine.js → widget.js → content.js
```

Semua modul berbagi state lewat `window.SusanooState`. Tiap modul juga mengekspos API-nya di `window.Susanoo*` — misalnya `window.SusanooEngine` dan `window.SusanooBoard`.

## Arsitektur

### Cara Kerja

1. **Board detection** (`board.js`) — Baca DOM chess.com, ambil posisi buah dari CSS class (`.piece.wk.square-51`), lalu susun string FEN. Giliran jalan ditebak dari highlight langkah terakhir. Castling rights dilacak dari pergerakan king/rook selama game.

2. **Monitor loop** (`content.js`) — Poll board tiap 100ms. Deteksi perubahan posisi dan game baru. Analisis hanya jalan saat giliran kita. Panah dibersihkan saat giliran lawan; castling tracking di-reset saat game baru.

3. **Engine analysis** (`engine.js`) — FEN dikirim ke Stockfish lewat Blob Worker. Build Stockfish ini **tidak** punya opsi `UCI_LimitStrength`/`UCI_Elo`. Jadi kekuatan diatur dari knob yang memang ada: `Skill Level`, `Skill Level Maximum Error`, dan `depth` per level. Sisanya kami kerjakan sendiri lewat **blunder injection** (`blunderRate`) — kandidat MultiPV yang lebih lemah dipilih secara probabilistik. Level 3000 tidak dilemahkan sama sekali.

4. **Rendering** (`drawing.js`) — Highlight `div` dan panah SVG diinjeksikan langsung ke elemen board chess.com. Posisinya memakai `transform` berbasis persentase yang sama dengan yang dipakai chess.com untuk buah.

5. **Widget** (`widget.js`) — Widget mengambang dengan 5 tab (Engine, Info, Style, Lines, Eval), header draggable, ganti tema, dan penyimpanan pengaturan.

### DOM Injection Rendering

Pendekatan saat ini menginjeksikan elemen langsung ke dalam board:
- **Highlight mode**: Elemen `div` berwarna diposisikan dengan `transform: translate(X%, Y%)` — sistem koordinat yang sama yang digunakan chess.com untuk buah
- **Arrow mode**: Elemen SVG dengan viewBox 800×800 (8 kotak × 100 unit masing-masing), dengan efek glow dan arrowhead markers
- Elemen mewarisi layout board secara otomatis, jadi tidak ada perhitungan piksel manual

### Blob Worker Pattern

Content script MV3 tidak bisa membuat Worker dari URL `chrome-extension://`. Jadi:

1. Fetch `stockfish.js` dan `stockfish.wasm` sebagai data mentah
2. Bungkus JS dalam Blob, dengan WASM fetch interception
3. Buat Worker dari `URL.createObjectURL(blob)`

Cara lain yang dicoba tidak jalan di MV3 content scripts.

### Analysis Flow

```
Position change detected (monitor loop)
  → Snapshot pre-move eval + notify accuracy module
  → Is it my turn?
    → Yes: analyze(fen) → stockfish worker → bestmove → showMove() → draw arrow
    → No: analyzeEval(fen) — lightweight eval-only (live accuracy)
  → My turn + pendingArrows exist: restore arrows from pending
  → My turn + no arrows + not analyzing: trigger analyze()
```

### Live Accuracy

Akurasi dihitung dari dua evaluasi engine per langkah:
1. **bestEval** — evaluasi terbaik posisi *sebelum* langkah (dicatat saat posisi dianalisis).
2. **nextEval** — evaluasi posisi *sesudah* langkah dari perspektif lawan. Nilai langkah yang dimainkan dari sisi pemain = `-nextEval`.

`CPL = bestEval - (-nextEval)` lalu dikonversi ke win% loss (sigmoid), lalu ke skor akurasi (`103.1668 * exp(-0.04354 * loss) - 3.1669`). Rata-rata berjalan disimpan per sisi dan di-reset tiap game baru. Evaluasi `nextEval` diambil dari analisis eval-only singkat di giliran lawan (depth 10, movetime 1.5s).

## Konfigurasi ELO

### Level ELO (Normal Mode)

| Level | Label | Skill | Depth | Max Error | Blunder Rate | Movetime |
|-------|-------|-------|-------|-----------|--------------|----------|
| 1000 | BRONZE | 0 | 2 | 1000 | 60% | — |
| 1200 | BRONZE+ | 1 | 2 | 800 | 50% | — |
| 1300 | SILVER | 2 | 3 | 700 | 42% | — |
| 1400 | SILVER+ | 3 | 3 | 600 | 34% | — |
| 1500 | SILVER++ | 4 | 4 | 500 | 28% | — |
| 1600 | GOLD | 6 | 5 | 400 | 22% | — |
| 1700 | GOLD+ | 8 | 7 | 320 | 16% | — |
| 1800 | GOLD++ | 10 | 9 | 250 | 11% | — |
| 1900 | EXPERT | 12 | 11 | 190 | 8% | — |
| 2000 | MASTER | 14 | 13 | 140 | 5% | — |
| 2200 | IM | 17 | 16 | 90 | 3% | — |
| 2500 | GM | 20 | 20 | 50 | 1.5% | 5s |
| 2800 | SUPER GM | 20 | 20 | 25 | 0.5% | 6s |
| 3000 | STOCKFISH | 20 | 22 | 0 | 0% | 3s |

### Cara Kerja Pelemahan (mengapa ELO rendah benar-benar lemah)

Build Stockfish ini **tidak mengekspos** `UCI_LimitStrength`/`UCI_Elo`. Kami verifikasi langsung ke dump `option name` miliknya: opsi itu ditolak dengan `No such option`. Artinya setting ELO versi lama tidak pernah aktif — engine selalu main nyaris sekuat penuh. Sekarang ada empat tuas yang benar-benar bekerja:

- **Skill Level** (0–20) — memengaruhi seberapa sering Stockfish memilih langkah terbaiknya sendiri.
- **Skill Level Maximum Error** (cp) — seberapa besar kesalahan yang boleh dipilih sebagai pengganti langkah hasil pencarian.
- **Depth** — makin rendah, evaluasi makin kasar. Level terendah hanya depth 2.
- **blunderRate** — knob Susanoo sendiri: peluang per langkah bahwa saran yang ditampilkan diambil dari kandidat MultiPV yang lebih lemah, bukan langkah terbaik. Inilah tuas utama yang menurunkan akurasi review, karena panah yang Anda ikuti memang suboptimal. Level rendah sering kena, level tinggi nyaris tidak pernah.

- **Level 3000**: tanpa pelemahan sama sekali — Stockfish penuh, Hash 32MB.

*Catatan*: `Contempt` kini dikendalikan oleh play style (Balanced=0, Aggressive=+60, Defensive=-60), bukan hardcoded di level 3000.

### Mode Shogun

Config yang sama, tapi lebih kuat: depth lebih dalam, Skill lebih tinggi, toleransi error lebih kecil, dan blunder lebih jarang. Kira-kira setara +300 ELO dari level Samurai yang sama. Shogun 3000 tetap Stockfish penuh tanpa pelemahan.

### Time Control

Preset di tab ENGINE membatasi berapa lama engine berpikir per langkah (`go depth X movetime Y`). Tujuannya sederhana: saran datang sebelum waktu Anda habis.

| Preset | Movetime | Depth | Untuk |
|--------|----------|-------|-------|
| OFF    | sesuai ELO config | sesuai ELO config | game santai / unlimited |
| 1+0    | 600 ms   | 8     | Bullet 1 menit |
| 2+1    | 1000 ms  | 10    | Bullet 2+1 |
| 3+2    | 1500 ms  | 12    | Blitz 3+2 |
| 5+0    | 2500 ms  | 14    | Blitz 5 menit |
| 10+0   | 4000 ms  | 18    | Rapid 10 menit |

Stepper `− / +` mengatur movetime custom (100–30000 ms, kelipatan 100) — nilai custom Anda menimpa movetime default preset. Analisis eval-only untuk live accuracy ikut menyusut (min 300 ms) agar tidak berebut CPU di bullet.

### Depth (stepper PLY)

Stepper `DEPTH` (1–30 ply) mengatur **batas atas** kedalaman pencarian, dan selalu terlihat. Default-nya mengikuti preset (1+0 → 8, 3+2 → 12, dst) atau level ELO saat TIME CONTROL = OFF.

- Depth adalah **plafon, bukan jaminan**. Dengan movetime aktif, engine berhenti di batas mana pun yang lebih dulu tercapai — jadi menaikkan depth pada preset 600 ms hanya membuat Stockfish memakai seluruh 600 ms itu, bukan berhenti dini di depth 8.
- Nilai yang Anda ubah ditandai warna aksen (tidak lagi mengikuti default).
- Memilih ulang preset akan mengembalikan depth ke default preset tersebut.
- Saat TIME CONTROL = OFF, depth dari level ELO dipakai sebagai default; stepper tetap bisa menimpanya.
- Contoh bullet: preset **1+0** + depth **16** = saran jauh lebih dalam pada latency 600 ms yang sama.

## Penggunaan

1. Buka chess.com dan mulai game
2. Widget akan muncul di kanan atas
3. Gunakan tab ENGINE untuk:
   - Pilih mode: SAMURAI (normal), SHOGUN (lebih kuat), ONI (placeholder)
   - Atur ELO dengan slider
   - Pilih preset TIME CONTROL (OFF / 1+0 / 2+1 / 3+2 / 5+0 / 10+0)
   - Atur thinking time per langkah dengan stepper MS (− / +, 100–30000 ms)
   - Atur batas kedalaman pencarian dengan stepper DEPTH (− / +, 1–30 ply)
   - Toggle AUTO untuk analisis otomatis
   - Nyalakan Auto play agar langkah saran dimainkan otomatis untukmu
   - Atur MOVE DELAY (jeda tetap sebelum move dimainkan) dengan stepper − / + (0–5000 ms)
   - Toggle Opening book (London sebagai Putih, Sicilian sebagai Hitam)
4. Gunakan tab LINES untuk:
   - Lihat 3 kandidat langkah terbaik + bar probabilitasnya
   - Pilih ARROWS ON BOARD: ALL 3 atau BEST ONLY
   - Pilih mode: HIGHLIGHT atau ARROW
   - Pilih warna panah
5. Gunakan tab STYLE untuk:
   - Pilih gaya main: BALANCED, AGGRESSIVE, atau DEFENSIVE
6. Gunakan tab EVAL untuk:
   - Toggle bar evaluasi (ON/OFF)
   - Ganti tema widget

## Catatan Teknis

- **Perubahan DOM chess.com** — markup mereka berubah berkala. Selector di `board.js` mungkin perlu diupdate.
- **CSS conflicts** — CSS chess.com agresif. Pakai `!important` di `widget.css` bila perlu.
- **Blob Worker** — jangan ubah pattern pembuatan Worker di `engine.js`; cara lain tidak jalan di MV3.
- **Load order** — `state.js` harus pertama, `content.js` harus terakhir.
- **Turn detection** — `monitor()` di `content.js` adalah single source of truth untuk logika tampil/sembunyi panah.
- **Hash table** — `ucinewgame` me-reset hash table. Hanya kirim saat game baru, bukan setiap analisis.
- **Castling flags** — reset di `content.js` saat deteksi game baru.
- **DOM injection** — elemen arrow/highlight diinjeksikan langsung ke dalam board. Jangan kembali ke canvas.

## Tech Stack

- **Runtime**: Chrome Extension Manifest V3
- **Engine**: Stockfish (dikompilasi ke WASM)
- **UI**: Vanilla JS + CSS Custom Properties
- **Rendering**: DOM injection (SVG arrows + div highlights)
- **Storage**: `chrome.storage.local`
- **Build Tools**: Tidak ada — zero dependencies, no bundler

## Lisensi

**GPLv3** — bebas digunakan, dimodifikasi, dan didistribusikan di bawah ketentuan GNU General Public License v3. Lihat [LICENSE](LICENSE).

Ekstensi ini membundel **Stockfish** (https://stockfishchess.org) yang juga berlisensi GPLv3 — build WASM dari [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js). Karena itu seluruh proyek dilisensikan sebagai satu karya di bawah GPLv3.

---

**Version**: Susanoo Chess v2.2.0
