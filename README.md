# Susanoo Chess - Chess Engine

Ekstensi Chrome/Edge/Brave (Manifest V3) yang menampilkan analisis catur menggunakan Stockfish WASM di chess.com.

## Fitur Utama

### Engine
- **Local Stockfish Engine** — Berjalan via WebAssembly dalam Blob Worker, sepenuhnya offline
- **14 Level ELO** — Bronze (1000) hingga Stockfish (3000) dengan pengaturan skill/depth terkalibrasi
- **Combat Mode** — Depth dan skill lebih tinggi untuk setiap level ELO
- **Time Control Presets** — Bullet 1+0 / 2+1, Blitz 3+2 / 5+0, Rapid 10+0, atau OFF. Batasi thinking time engine per langkah (ms) agar saran tidak ketinggalan di game cepat. Nilai ms bisa diatur manual (stepper − / +, 100 ms per langkah, rentang 100–30000)
- **Play Styles** — Balanced (selalu langkah terbaik), Aggressive (prefer captures), Defensive (prefer quiet moves). Diatur via Contempt + MultiPV move selection
- **Hash Table Caching** — 16MB/32MB transposition table untuk analisis berulang lebih cepat
- **Smart Time Management** — Level ELO tinggi menggunakan movetime caps
- **Castling Tracking** — Deteksi pergerakan king/rook untuk FEN castling rights yang akurat

### Visualisasi
- **Candidate Lines (Multi-PV)** — 3 langkah terbaik ditampilkan di tab LINES dengan bar probabilitas relatif, plus panah berwarna di papan (cyan/amber/red) dan badge persentase di kotak tujuan
- **Arrow & Highlight Modes** — Saran langkah visual via DOM injection (bekerja di desktop dan mobile)
- **Arrows on Board** — Tampilkan ALL 3 kandidat atau BEST ONLY
- **Eval Bar** — Bar evaluasi vertikal real-time di samping board, menunjukkan keunggulan putih/hitam (sigmoid lichess)
- **5 Warna Panah** — Cyan, Green, Magenta, Yellow, Orange
- **5 Tema Widget** — Dark, Light, Purple, Green, Orange

### Analisis
- **Live Accuracy** — Akurasi langkah real-time untuk kedua sisi (rumus lichess: win% loss → accuracy). Ditampilkan di strip selalu-terlihat dan tab Info

### Widget
- **Draggable Widget** — Dashboard mengambang dengan antarmuka bertab
- **Tab**: Engine, Info, Style, Lines, Eval
- **Settings Persistence** — Semua preferensi disimpan via `chrome.storage`

## Instalasi

### Chrome / Edge / Brave / Lemur (Android)

1. Clone repo ini (atau download ZIP lalu ekstrak)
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

Semua modul berbagi state melalui `window.SusanooState`. Setiap modul mengekspos API-nya di `window.Susanoo*` (contoh: `window.SusanooEngine`, `window.SusanooBoard`).

## Arsitektur

### Cara Kerja

1. **Board Detection** (`board.js`) — Scrape DOM chess.com untuk menemukan elemen board, baca posisi buah via CSS classes (`.piece.wk.square-51`), dan bangun string FEN. Side-to-move ditebak dari highlight squares langkah terakhir. Castling rights dilacak dengan memonitor pergerakan king/rook sepanjang game.

2. **Monitor Loop** (`content.js`) — Poll board setiap 100ms, deteksi perubahan posisi dan game baru. Hanya trigger analisis saat giliran pemain. Bersihkan panah saat giliran lawan. Reset castling tracking saat game baru.

3. **Engine Analysis** (`engine.js`) — Kirim FEN ke Stockfish via Blob Worker. Build Stockfish bawaan **tidak** punya opsi `UCI_LimitStrength`/`UCI_Elo`, jadi kekuatan diatur lewat knob yang memang ada: `Skill Level`, `Skill Level Maximum Error`, dan `depth` per level, plus **blunder injection** milik kita sendiri (`blunderRate`) yang memilih kandidat MultiPV yang lebih lemah secara probabilistik. Level 3000 = Stockfish penuh tanpa pelemahan.

4. **Rendering** (`drawing.js`) — Inject highlight divs dan SVG arrows langsung ke dalam elemen DOM board chess.com. Menggunakan sistem CSS transform berbasis persentase yang sama dengan buah chess.com, jadi positioning pixel-perfect di desktop dan mobile.

5. **Widget** (`widget.js`) — Dashboard mengambang dengan tab (Engine, Info, Style, Lines, Eval), header draggable, theme switching, dan settings persistence.

### DOM Injection Rendering

Pendekatan saat ini menginjeksikan elemen langsung ke dalam board:
- **Highlight mode**: Elemen `div` berwarna diposisikan dengan `transform: translate(X%, Y%)` — sistem koordinat yang sama yang digunakan chess.com untuk buah
- **Arrow mode**: Elemen SVG dengan viewBox 800×800 (8 kotak × 100 unit masing-masing), dengan efek glow dan arrowhead markers
- **Tidak perlu pixel math** — elemen mewarisi layout board secara otomatis
- **Bekerja identik di desktop dan mobile**

### Blob Worker Pattern

Chrome MV3 content scripts tidak bisa membuat Workers dari URL `chrome-extension://`. Solusinya:
1. Fetch `stockfish.js` dan `stockfish.wasm` sebagai raw data
2. Bungkus JS dalam Blob dengan WASM fetch interception
3. Buat Worker dari `URL.createObjectURL(blob)`

Ini satu-satunya pattern yang bekerja reliably di MV3 content scripts.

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

`CPL = bestEval - (-nextEval)` → dikonversi ke win% loss (sigmoid) → skor akurasi (`103.1668 * exp(-0.04354 * loss) - 3.1669`). Akurasi berjalan dirata-ratakan per sisi dan di-reset tiap game baru. Engine menjalankan analisis eval-only singkat (depth 10, movetime 1.5s) di giliran lawan untuk mendapatkan `nextEval`.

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

Build Stockfish bawaan **tidak mengekspos** `UCI_LimitStrength`/`UCI_Elo` (sudah diverifikasi terhadap dump `option name`-nya sendiri — opsi itu ditolak `No such option`). Jadi setting ELO lama sebenarnya tidak pernah aktif dan engine selalu main hampir sekuat penuh. Sekarang kekuatan diatur dengan empat tuas yang benar-benar bekerja:

- **Skill Level** (0–20) — memengaruhi seberapa sering Stockfish memilih langkah terbaiknya sendiri.
- **Skill Level Maximum Error** (cp) — seberapa besar kesalahan yang boleh ia pilih ketimbang langkah hasil pencarian.
- **Depth** — makin rendah = evaluasi makin kasar (level terendah hanya depth 2).
- **blunderRate** — knob milik Susanoo: peluang per langkah bahwa saran yang ditampilkan diambil dari kandidat MultiPV yang lebih lemah (bukan langkah terbaik). Inilah tuas utama yang menurunkan akurasi review: panah yang Anda ikuti memang suboptimal. Level rendah sering, level tinggi nyaris tidak pernah.

- **Level 3000**: tanpa pelemahan sama sekali — Stockfish penuh, Hash 32MB.

*Catatan*: `Contempt` kini dikendalikan oleh play style (Balanced=0, Aggressive=+60, Defensive=-60), bukan hardcoded di level 3000.

### Combat Mode

Config yang sama tapi lebih kuat — depth lebih dalam, Skill lebih tinggi, toleransi error lebih kecil, dan blunder lebih jarang. Kira-kira setara +300 ELO dari level normal yang sama. Combat 3000 = Stockfish penuh tanpa pelemahan.

### Time Control

Preset di tab ENGINE membatasi berapa lama engine berpikir per langkah (`go depth X movetime Y`), sehingga saran selalu muncul sebelum waktu Anda habis:

| Preset | Movetime | Depth | Untuk |
|--------|----------|-------|-------|
| OFF    | sesuai ELO config | sesuai ELO config | game santai / unlimited |
| 1+0    | 600 ms   | 8     | Bullet 1 menit |
| 2+1    | 1000 ms  | 10    | Bullet 2+1 |
| 3+2    | 1500 ms  | 12    | Blitz 3+2 |
| 5+0    | 2500 ms  | 14    | Blitz 5 menit |
| 10+0   | 4000 ms  | 18    | Rapid 10 menit |

Stepper `− / +` mengatur movetime custom (100–30000 ms, kelipatan 100) — nilai custom Anda menimpa movetime default preset. Pencarian eval-only untuk live accuracy juga ikut menyusut (min 300 ms) agar tidak berebut CPU di bullet.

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
   - Pilih mode: ACCOUNT (normal), COMBAT (lebih kuat), THREAT
   - Atur ELO dengan slider «‹›»
   - Pilih preset TIME CONTROL (OFF / 1+0 / 2+1 / 3+2 / 5+0 / 10+0)
   - Atur thinking time per langkah dengan stepper MS (− / +, 100–30000 ms)
   - Atur batas kedalaman pencarian dengan stepper DEPTH (− / +, 1–30 ply)
   - Toggle AUTO untuk analisis otomatis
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

- **Perubahan DOM chess.com** — Mereka update markup secara berkala. Selector board di `board.js` mungkin perlu diupdate.
- **CSS conflicts** — CSS chess.com agresif. Gunakan `!important` di `widget.css` sesuai kebutuhan.
- **Blob Worker** — Jangan ubah pattern pembuatan Worker di `engine.js`. Ini satu-satunya cara yang bekerja di MV3.
- **Load order** — `state.js` harus pertama, `content.js` harus terakhir.
- **Turn detection** — `monitor()` di `content.js` adalah single source of truth untuk logika show/hide arrow.
- **Hash table** — `ucinewgame` mereset hash table. Hanya kirim saat game baru, bukan setiap analisis.
- **Castling flags** — Reset di `content.js` saat deteksi game baru.
- **DOM injection** — Elemen arrow/highlight diinjeksikan ke dalam elemen board. Jangan kembali ke canvas.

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

**Version**: Susanoo Chess v2.0.0