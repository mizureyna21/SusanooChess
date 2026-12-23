<p align="center">
  <img src="assets/readme/hero.svg" width="100%" alt="Susanoo Chess — local Stockfish analysis for chess.com and lichess.org">
</p>

<p align="center">
  <a href="https://github.com/mizureyna21/SusanooChess/releases/latest"><img src="https://img.shields.io/github/v/release/mizureyna21/SusanooChess?label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GPLv3"></a>
  <img src="https://img.shields.io/badge/Chrome-MV3-%234285F4" alt="Chrome Manifest V3">
  <img src="https://img.shields.io/badge/Stockfish-WASM-%2322d3ee" alt="Stockfish WASM">
</p>

A **Chrome/Edge/Brave extension (Manifest V3)** that shows **Stockfish WASM** analysis directly on the [chess.com](https://www.chess.com) and [lichess.org](https://lichess.org) board. The engine runs locally in your browser through a Blob Worker — no analysis server involved.

Set the engine strength from **1000 to 3000 ELO**, see the **top 3 candidate moves** on the board, and track **live accuracy** on every move while playing or reviewing.

## Screenshots

<p align="center">
  <img src="docs/screenshots/board.png" width="440" alt="Board with three MultiPV candidate arrows (cyan, amber, red) and percentage badges">
  <img src="docs/screenshots/widget.png" width="222" alt="Susanoo Chess widget with Engine tab, ELO slider, time control, and live accuracy strip">
</p>

## Main features

### Engine
- **Local Stockfish (WASM)** — runs through a Blob Worker in the browser, not on a server.
- **14 ELO levels (1000–3000)** — Bronze to Stockfish. Each level has its own Skill Level, depth, error limit, and blunder rate (see [ELO levels](#elo-levels-normal-mode)).
- **Shogun mode** — a stronger version of Samurai: deeper search, higher skill, smaller error tolerance, rarer blunders. Roughly +300 ELO over the same Samurai level. **Oni** mode is still a placeholder.
- **Time control presets** — OFF, 1+0, 2+1, 3+2, 5+0, 10+0. A preset caps how long the engine thinks per move, so suggestions don't arrive late in fast games. The − / + stepper sets a custom movetime (100 ms steps, 100–30000 ms range).
- **Play style** — Balanced always takes the best move, Aggressive picks the capturing candidate, Defensive picks a non-capturing one (via Contempt and MultiPV move selection).
- **Humanize mode** (on by default) — suggestions behave less like a perfect engine: variable think time scaled by position complexity (forced moves land instantly, hard positions take longer; capped at 150 ms under bullet presets so it never eats a 1+0 clock), and contextual mistakes instead of a flat blunder rate — the deliberate-error chance rises in complex positions and is suppressed in forced ones (mating lines, only moves, clear-best captures are never blundered away). The pick is seeded per position so it stays stable while MultiPV updates.
- **Opening book** — the London System as White, the Sicilian Defence as Black against 1.e4. Setup moves are played in turn order while legal; once the setup is complete the engine takes over again. Can be turned off in the ENGINE tab.
- **Hash table** — 16 MB, or 32 MB at level 3000. Levels 2500 and up use a per-move time cap.
- **Castling tracking** — king/rook moves are recorded so the FEN castling rights stay correct.

### Visualization
- **Candidate lines (MultiPV)** — the top 3 candidates in the LINES tab, with a relative probability bar. On the board they are drawn as cyan/amber/red arrows with a percentage badge on the destination square.
- **ALL 3 / BEST ONLY** — show all three candidates or the best one only.
- **HIGHLIGHT / ARROW** — square highlights or arrows, injected directly into the board (works on desktop and mobile).
- **5 arrow colors** — Cyan, Green, Magenta, Yellow, Orange.
- **Eval bar** — vertical evaluation bar beside the board, using the lichess sigmoid to show White/Black advantage.
- **5 widget themes** — Dark, Light, Purple, Green, Orange.

### Analysis
- **Live accuracy** — per-move accuracy for both sides from the lichess formula (win% loss → accuracy). Shown in the always-visible strip and the INFO tab.

### Widget
- **Draggable floating widget** with 5 tabs: ENGINE, INFO, STYLE, LINES, EVAL.
- **Auto play** — when ON, the recommended move is played automatically, with no mouse movement from you. OFF by default and always starts OFF after a page reload; auto play turns itself off if a move fails to register on the board. The fixed delay before a move is played can be set with the MOVE DELAY stepper (0–5000 ms, 100 ms steps; default 600 ms); under bullet presets the played delay is capped at 150 ms.
- **1+0 CRUNCH** — one click when your clock is dying: bullet preset with a 250 ms thinking cap, depth ceiling 6, zero move delay, and Auto Play on.
- **Saved settings** — all preferences stored via `chrome.storage.local`.

## Tech stack

| Layer | Technology |
| --- | --- |
| Runtime | Chrome Extension Manifest V3 |
| Engine | Stockfish (WASM build from [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js)) |
| UI | Vanilla JavaScript + CSS custom properties |
| Rendering | DOM injection (SVG arrows + `div` highlights) |
| Storage | `chrome.storage.local` |
| Build | No build step, zero dependencies, no bundler |

## Installation

Works on Chrome, Edge, Brave, and Lemur (Android).

### From a release
1. Download the ZIP from the [latest release](https://github.com/mizureyna21/SusanooChess/releases/latest) and extract it.
2. Open `chrome://extensions` (Edge: `edge://extensions`).
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked**.
5. Select the extracted folder (the one containing `manifest.json`).
6. Go to [chess.com](https://www.chess.com) or [lichess.org](https://lichess.org) and start a game.

### From source
```bash
git clone https://github.com/mizureyna21/SusanooChess.git
```
Then repeat steps 2–6 with the repo folder.

## Usage

1. Open chess.com or lichess.org and start a game. The widget appears in the top-right and can be dragged.
2. Use the **ENGINE** tab to:
   - pick a mode: **SAMURAI** (normal), **SHOGUN** (stronger), or **ONI** (placeholder);
   - set your ELO with the slider (1000–3000);
   - pick a **TIME CONTROL** preset (OFF / 1+0 / 2+1 / 3+2 / 5+0 / 10+0), then set the ms stepper (100–30000 ms) and **DEPTH** (1–30 ply) if needed;
   - toggle **AUTO** for automatic analysis;
   - turn on **Auto play** and set **MOVE DELAY** (0–5000 ms);
   - or hit **1+0 CRUNCH** when your clock is dying;
   - toggle the **Opening book**.
3. Use the **LINES** tab to see the top 3 candidates + probability bars, and pick **ALL 3** / **BEST ONLY**, **HIGHLIGHT** / **ARROW**, and an arrow color.
4. Use the **STYLE** tab to pick **BALANCED**, **AGGRESSIVE**, or **DEFENSIVE**, and toggle **Humanize**.
5. Use the **EVAL** tab to toggle the eval bar and change the widget theme.
6. Use the **INFO** tab to check engine status, current ELO, time control, display mode, and live accuracy for both sides.

## Project structure

```text
├── manifest.json              # Extension config (MV3)
├── background/
│   └── service-worker.js      # Auto play via chrome.debugger (CDP), settings relay
├── content/
│   ├── state.js               # Shared runtime state (window.SusanooState)
│   ├── board.js               # Board detection (chess.com/lichess) + FEN parser
│   ├── drawing.js             # Arrows/highlights rendered by DOM injection
│   ├── evalbar.js             # Vertical eval bar beside the board
│   ├── accuracy.js            # Per-side live accuracy (lichess win% loss)
│   ├── opening.js             # Opening book (London / Sicilian)
│   ├── engine.js              # Stockfish WASM wrapper (Blob Worker)
│   ├── autoplay.js            # Auto play: trusted click/drag moves
│   ├── widget.js              # Floating widget UI (5 tabs)
│   ├── content.js             # Monitor loop, message handler, boot
│   └── widget.css             # Widget styles (CSS custom properties)
├── engine/
│   ├── stockfish.js           # Stockfish JS (compiled from C++)
│   └── stockfish.wasm         # Stockfish WebAssembly binary
├── popup/                     # Extension popup (HTML, JS, CSS)
├── icons/                     # Extension icons
├── docs/screenshots/          # Screenshots for this README
├── assets/readme/hero.svg     # README banner
├── LICENSE
└── README.md
```

All modules share state through `window.SusanooState`. Each module also exposes its API on `window.Susanoo*` — e.g. `window.SusanooEngine` and `window.SusanooBoard`.

## How it works

1. **Board detection** (`board.js`) — site-adaptive scraping behind one API. On chess.com: piece positions from CSS classes (`.piece.wk.square-51`). On lichess: chessground `<piece class="white king">` elements inside `.cg-wrap`/`<cg-board>`, squares resolved from their pixel transforms (or `cgKey`), orientation from the wrap's `orientation-*` classes. FEN building, last-move turn guessing, and castling tracking are shared. Standard chess only — variants (960, Crazyhouse) are not handled yet.
2. **Monitor loop** (`content.js`) — polls the board every 100 ms, detects position changes and new games. Analysis only runs on your turn; arrows are cleared on the opponent's turn.
3. **Engine analysis** (`engine.js`) — the FEN is sent to Stockfish through a Blob Worker. This build has no `UCI_LimitStrength`/`UCI_Elo`, so strength is controlled with **Skill Level**, **Skill Level Maximum Error**, per-level **depth**, and **blunder injection** (a weaker MultiPV candidate picked probabilistically). Level 3000 is not weakened at all.
4. **Rendering** (`drawing.js`) — highlight `div`s and SVG arrows are injected directly into the board element on either site, positioned with a percentage-based `transform` system relative to the board surface (arrow SVG: 800×800 viewBox, 8 squares × 100 units, glow + arrowhead markers). Elements inherit the board layout automatically — no manual pixel math.

**Limitations:** standard chess only — variants such as Chess960 or Crazyhouse are not supported yet. chess.com/lichess DOM selectors can change at any time; on lichess a FEN read mid-animation can be transiently off for a poll or two before it settles.

<details>
<summary><strong>ELO levels, weakening, and time control</strong></summary>

### ELO levels (Normal mode)

| Level | Label | Skill | Depth | Max Error | Blunder Rate | Movetime |
| --- | --- | ---: | ---: | ---: | ---: | --- |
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

#### How weakening works (why low ELO is actually weak)

This Stockfish build **does not expose** `UCI_LimitStrength`/`UCI_Elo`. We verified this directly against its own `option name` dump: the options are rejected with `No such option`. That means the old ELO setting never took effect — the engine always played at nearly full strength. Now there are four levers that actually work:

- **Skill Level** (0–20) — how often Stockfish picks its own best move.
- **Skill Level Maximum Error** (cp) — how large a mistake it may pick instead of the search result.
- **Depth** — lower means cruder evaluation. The lowest level is depth 2 only.
- **blunderRate** — our own knob: the per-move chance that the suggestion shown comes from a weaker MultiPV candidate instead of the best move. This is the main lever that lowers the review accuracy, because the arrow you follow really is suboptimal. Low levels hit it often; high levels almost never.

- **Level 3000**: no weakening at all — full Stockfish, 32 MB hash.
- *Note*: `Contempt` is controlled by play style (Balanced = 0, Aggressive = +60, Defensive = −60), not hardcoded at level 3000.

#### Shogun mode

Same config, stronger: deeper search, higher Skill, smaller error tolerance, and rarer blunders. Roughly equivalent to +300 ELO over the same Samurai level. Shogun 3000 is still full-strength Stockfish with no weakening.

### Time control

Presets in the ENGINE tab limit how long the engine thinks per move (`go depth X movetime Y`). The goal is simple: the suggestion arrives before your time runs out.

| Preset | Movetime | Depth | Used for |
| --- | ---: | ---: | --- |
| OFF | per ELO config | per ELO config | relaxed / unlimited games |
| 1+0 | 600 ms | 8 | 1-minute bullet |
| 2+1 | 1000 ms | 10 | 2+1 bullet |
| 3+2 | 1500 ms | 12 | 3+2 blitz |
| 5+0 | 2500 ms | 14 | 5-minute blitz |
| 10+0 | 4000 ms | 18 | 10-minute rapid |

- The `− / +` stepper sets a custom movetime (100–30000 ms, 100 ms steps) — your value overrides the preset default. The eval-only search for live accuracy shrinks too (minimum 300 ms) so it does not fight for CPU in bullet games.
- Re-selecting a preset resets depth to that preset's default; with TIME CONTROL = OFF, the ELO level depth is the default.

### Depth (ply stepper)

The `DEPTH` stepper (1–30 ply) sets the **ceiling** for search depth, and it is always visible. Its default follows the preset (1+0 → 8, 3+2 → 12, etc.) or the ELO level when TIME CONTROL = OFF.

- Depth is a **ceiling, not a guarantee**. With a movetime cap active, the engine stops at whichever limit comes first — so raising depth on a 600 ms preset just makes Stockfish use the full 600 ms instead of stopping early at depth 8.
- A value you change is highlighted with the accent color (no longer following the default).
- Bullet example: preset **1+0** + depth **16** = a much deeper suggestion at the same 600 ms latency.

</details>

<details>
<summary><strong>Technical notes</strong></summary>

- **Blob Worker** — an MV3 content script cannot create a Worker from a `chrome-extension://` URL, and other approaches did not work. So `engine.js` fetches `stockfish.js` (raw text) and `stockfish.wasm` (raw buffer) from the extension bundle, wraps the JS in a Blob with WASM fetch interception, and creates the Worker from `URL.createObjectURL(blob)`. Do not change this pattern.
- **Module load order** (from `manifest.json`) — `state.js → board.js → drawing.js → evalbar.js → accuracy.js → opening.js → engine.js → autoplay.js → widget.js → content.js`. `state.js` first, `content.js` last.
- **Turn detection** — `monitor()` in `content.js` is the single source of truth for arrow show/hide logic. Analysis only runs on your turn; arrows are cleared on the opponent's turn and restored from `pendingArrows` when your turn returns.
- **Hash table** — `ucinewgame` resets the hash table. Send it only on a new game, not on every analysis.
- **Castling flags** — reset in `content.js` when a new game is detected.
- **DOM injection** — arrow/highlight elements are injected directly into the board. Do not go back to canvas.
- **Auto play** — played through `chrome.debugger` (CDP) via the background service worker so chess.com accepts trusted mouse input; Chrome shows a debugging banner while Auto Play is on. There is a synthesized click/drag fallback when the debugger is unavailable.
- **Live accuracy** — two evaluations per move: **bestEval** (best evaluation before the move) and **nextEval** (evaluation after the move, from the opponent's perspective; the played move's value from the mover's side = `-nextEval`). `CPL = bestEval - (-nextEval)` is converted to win% loss (sigmoid), then to an accuracy score (`103.1668 * exp(-0.04354 * loss) - 3.1669`). The running average is kept per side and reset on each new game. The `nextEval` evaluation comes from a short eval-only analysis on the opponent's turn (depth 10, movetime 1.5 s).
- **Site DOM changes** — chess.com and lichess/chessground markup changes regularly. Selectors in `board.js` may need updating. On lichess, squares are derived from piece transforms, so a FEN read mid-animation can be transiently off for a poll or two before it settles.
- **CSS conflicts** — chess.com and lichess CSS are aggressive. Use `!important` in `widget.css` when needed.

</details>

## License

**GPLv3** — free to use, modify, and distribute under the GNU General Public License v3. See [LICENSE](LICENSE).

This extension bundles **Stockfish** (<https://stockfishchess.org>), also licensed under GPLv3 — the WASM build from [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js). Therefore the whole project is licensed as a single work under GPLv3.

---

<p align="center"><sub>Susanoo Chess v2.4.0</sub></p>
