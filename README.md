<p align="center">
  <img src="icons/susanoochess.png" width="120" alt="SusanooChess logo">
</p>

# Susanoo Chess - Chess Engine

<p align="center">
  <a href="https://github.com/mizureyna21/SusanooChess/releases/latest"><img src="https://img.shields.io/github/v/release/mizureyna21/SusanooChess?label=release" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-GPLv3-blue.svg" alt="License: GPLv3"></a>
  <img src="https://img.shields.io/badge/Chrome-MV3-%234285F4" alt="Chrome Manifest V3">
</p>

A Chrome/Edge/Brave extension (Manifest V3) that shows Stockfish WASM analysis on chess.com and lichess.org. The engine runs in your browser, not on a server.

## Screenshots

<p align="center">
  <img src="docs/screenshots/widget.png" width="340" alt="SusanooChess widget">
</p>
<p align="center">
  <img src="docs/screenshots/board.png" width="560" alt="MultiPV candidate arrows on the board">
</p>

## Main Features

### Engine
- **Local Stockfish (WASM)** — runs through a Blob Worker in the browser
- **14 ELO levels** — Bronze (1000) to Stockfish (3000). Each level has its own Skill Level, depth, error limit, and blunder rate; the full table is under ELO Configuration
- **Shogun Mode** — a stronger version of Samurai mode: deeper search and higher skill at every ELO level
- **Time control presets** — OFF, 1+0, 2+1, 3+2, 5+0, or 10+0. A preset caps how long the engine thinks per move, so suggestions don't arrive late in fast games. You can change the ms cap manually with the − / + stepper (100 ms steps, 100–30000 range)
- **Play style** — Balanced always takes the best move. Aggressive picks the capturing candidate, Defensive picks a non-capturing one. Controlled through Contempt and MultiPV move selection
- **Humanize mode** (STYLE tab, on by default) — suggestions behave less like a perfect engine: a variable think time scaled by position complexity (forced moves land instantly, hard positions take longer; capped at 150 ms under bullet presets so it never eats a 1+0 clock), and contextual mistakes instead of a flat blunder rate — the deliberate-error chance rises in complex positions and is suppressed in forced ones (mating lines, only moves, clear-best captures are never blundered away). The pick is seeded per position so it stays stable while MultiPV updates
- **Opening book** — a flexible, target-based opening preset: the London System as White, the Sicilian Defence as Black against 1.e4. Setup moves are played in turn order while legal; once the setup is complete the engine takes over again. Can be turned off in the ENGINE tab
- **Hash table** — 16MB, or 32MB at level 3000
- **Movetime cap at high levels** — levels 2500 and up use a per-move time cap
- **Castling tracking** — king/rook moves are recorded so the FEN castling rights are correct

### Visualization
- **Candidate lines (MultiPV)** — the top 3 candidates in the LINES tab, with a relative probability bar. On the board they are drawn as cyan/amber/red arrows with a percentage badge on the destination square
- **Arrow and highlight modes** — move suggestions drawn by injecting DOM directly into the board (works on desktop and mobile)
- **Arrows on board** — show all three candidates (ALL 3) or the best one only (BEST ONLY)
- **Eval bar** — vertical evaluation bar beside the board, using the lichess sigmoid to show White/Black advantage
- **5 arrow colors** — Cyan, Green, Magenta, Yellow, Orange
- **5 widget themes** — Dark, Light, Purple, Green, Orange

### Analysis
- **Live accuracy** — per-move accuracy for both sides from the lichess formula (win% loss → accuracy). Shown in the always-visible strip and the Info tab

### Widget
- **Draggable** — floating widget with 5 tabs
- **Tabs**: Engine, Info, Style, Lines, Eval
- **Saved settings** — all preferences stored via `chrome.storage`
- **Auto play** — manual switch in the ENGINE tab. When ON, the recommended move is played automatically, with no mouse movement from you. OFF by default and always starts OFF after a page reload; auto play turns itself off if a move fails to register on the board. The fixed delay before a move is played can be set with the MOVE DELAY stepper (0–5000 ms, 100 ms steps; default 600 ms) under the Auto play switch

## Installation

### Chrome / Edge / Brave / Lemur (Android)

1. Clone this repo, or download the [latest release ZIP](https://github.com/mizureyna21/SusanooChess/releases/latest) and extract it
2. Open `chrome://extensions` (or `edge://extensions`)
3. Turn on **Developer mode** (top-right toggle)
4. Click **Load unpacked**
5. Select the repo folder (the one containing `manifest.json`)
6. Go to [chess.com](https://chess.com) or [lichess.org](https://lichess.org) and start a game

## Project Structure

```
├── manifest.json              # Extension config (MV3)
├── background/
│   └── service-worker.js      # Background script (settings relay)
├── content/
│   ├── state.js               # Shared runtime state (window.SusanooState)
│   ├── board.js               # Board detection, FEN parser, castling tracking
│   ├── drawing.js             # Render arrows/highlights via DOM injection
│   ├── evalbar.js             # Vertical eval bar beside the board
│   ├── accuracy.js            # Per-side live accuracy (lichess win% loss)
│   ├── engine.js              # Stockfish WASM engine wrapper
│   ├── widget.js              # Floating widget UI & event handlers
│   ├── content.js             # Main loop, message handler, boot sequence
│   └── widget.css             # Widget styles with CSS custom properties
├── engine/
│   ├── stockfish.js           # Stockfish JS (compiled from C++)
│   └── stockfish.wasm         # Stockfish WebAssembly binary
├── popup/
│   ├── popup.html             # Extension popup page
│   ├── popup.js               # Popup logic
│   └── popup.css              # Popup styles
├── icons/
│   ├── icon.svg
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
├── LICENSE
└── README.md
```

### Module Load Order

Files load in this order (defined in `manifest.json`):

```
state.js → board.js → drawing.js → evalbar.js → accuracy.js → engine.js → widget.js → content.js
```

All modules share state through `window.SusanooState`. Each module also exposes its API on `window.Susanoo*` — e.g. `window.SusanooEngine` and `window.SusanooBoard`.

## Architecture

### How It Works

1. **Board detection** (`board.js`) — Site-adaptive scraping behind one API. On chess.com: piece positions from CSS classes (`.piece.wk.square-51`). On lichess: chessground `<piece class="white king">` elements inside `.cg-wrap`/`<cg-board>`, squares resolved from their pixel transforms (or `cgKey`), orientation from the wrap's `orientation-*` classes. FEN building, last-move turn guessing, and castling tracking are shared. Standard chess only — variants (960, Crazyhouse) are not handled yet

2. **Monitor loop** (`content.js`) — Poll the board every 100ms. Detect position changes and new games. Analysis only runs on your turn. Arrows are cleared on the opponent's turn; castling tracking is reset on a new game.

3. **Engine analysis** (`engine.js`) — The FEN is sent to Stockfish through a Blob Worker. This Stockfish build **does not** have the `UCI_LimitStrength`/`UCI_Elo` options. So strength is controlled with the knobs that exist: `Skill Level`, `Skill Level Maximum Error`, and per-level `depth`. The rest is our own **blunder injection** (`blunderRate`) — a weaker MultiPV candidate is picked probabilistically. Level 3000 is not weakened at all.

4. **Rendering** (`drawing.js`) — Highlight `div`s and SVG arrows are injected directly into the chess.com board element. They are positioned with the same percentage-based `transform` system chess.com uses for pieces.

5. **Widget** (`widget.js`) — Floating widget with 5 tabs (Engine, Info, Style, Lines, Eval), a draggable header, theme switching, and saved settings.

### DOM Injection Rendering

The current approach injects elements directly into the board:
- **Highlight mode**: A colored `div` positioned with `transform: translate(X%, Y%)` — the same coordinate system chess.com uses for pieces
- **Arrow mode**: An SVG element with an 800×800 viewBox (8 squares × 100 units each), with a glow effect and arrowhead markers
- Elements inherit the board layout automatically, so there is no manual pixel math

### Blob Worker Pattern

An MV3 content script cannot create a Worker from a `chrome-extension://` URL. So:

1. Fetch `stockfish.js` and `stockfish.wasm` as raw data
2. Wrap the JS in a Blob, with WASM fetch interception
3. Create the Worker from `URL.createObjectURL(blob)`

Other approaches did not work in MV3 content scripts.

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

Accuracy is calculated from two engine evaluations per move:
1. **bestEval** — best evaluation of the position *before* the move (recorded when the position is analyzed).
2. **nextEval** — evaluation of the position *after* the move from the opponent's perspective. The played move's value from the mover's side = `-nextEval`.

`CPL = bestEval - (-nextEval)` is converted to win% loss (sigmoid), then to an accuracy score (`103.1668 * exp(-0.04354 * loss) - 3.1669`). The running average is kept per side and reset on each new game. The `nextEval` evaluation comes from a short eval-only analysis on the opponent's turn (depth 10, movetime 1.5s).

## ELO Configuration

### ELO Levels (Normal Mode)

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

### How Weakening Works (why low ELO is actually weak)

This Stockfish build **does not expose** `UCI_LimitStrength`/`UCI_Elo`. We verified this directly against its own `option name` dump: the options are rejected with `No such option`. That means the old ELO setting never took effect — the engine always played at nearly full strength. Now there are four levers that actually work:

- **Skill Level** (0–20) — how often Stockfish picks its own best move.
- **Skill Level Maximum Error** (cp) — how large a mistake it may pick instead of the search result.
- **Depth** — lower means cruder evaluation. The lowest level is depth 2 only.
- **blunderRate** — our own knob: the per-move chance that the suggestion shown comes from a weaker MultiPV candidate instead of the best move. This is the main lever that lowers the review accuracy, because the arrow you follow really is suboptimal. Low levels hit it often; high levels almost never.

- **Level 3000**: no weakening at all — full Stockfish, 32MB hash.

*Note*: `Contempt` is now controlled by play style (Balanced=0, Aggressive=+60, Defensive=-60), not hardcoded at level 3000.

### Shogun Mode

Same config, stronger: deeper search, higher Skill, smaller error tolerance, and rarer blunders. Roughly equivalent to +300 ELO over the same Samurai level. Shogun 3000 is still full-strength Stockfish with no weakening.

### Time Control

Presets in the ENGINE tab limit how long the engine thinks per move (`go depth X movetime Y`). The goal is simple: the suggestion arrives before your time runs out.

| Preset | Movetime | Depth | Used for |
|--------|----------|-------|-------|
| OFF    | per ELO config | per ELO config | relaxed / unlimited games |
| 1+0    | 600 ms   | 8     | 1-minute bullet |
| 2+1    | 1000 ms  | 10    | 2+1 bullet |
| 3+2    | 1500 ms  | 12    | 3+2 blitz |
| 5+0    | 2500 ms  | 14    | 5-minute blitz |
| 10+0   | 4000 ms  | 18    | 10-minute rapid |

The `− / +` stepper sets a custom movetime (100–30000 ms, 100 ms steps) — your value overrides the preset default. The eval-only search for live accuracy shrinks too (minimum 300 ms) so it does not fight for CPU in bullet games.

### Depth (PLY Stepper)

The `DEPTH` stepper (1–30 ply) sets the **ceiling** for search depth, and it is always visible. Its default follows the preset (1+0 → 8, 3+2 → 12, etc.) or the ELO level when TIME CONTROL = OFF.

- Depth is a **ceiling, not a guarantee**. With a movetime cap active, the engine stops at whichever limit comes first — so raising depth on a 600 ms preset just makes Stockfish use the full 600 ms instead of stopping early at depth 8.
- A value you change is highlighted with the accent color (no longer following the default).
- Re-selecting a preset resets depth to that preset's default.
- With TIME CONTROL = OFF, the ELO level depth is the default; the stepper can still override it.
- Bullet example: preset **1+0** + depth **16** = a much deeper suggestion at the same 600 ms latency.

## Usage

1. Open chess.com and start a game
2. The widget appears in the top-right
3. Use the ENGINE tab to:
   - Pick a mode: SAMURAI (normal), SHOGUN (stronger), ONI (placeholder)
   - Set your ELO with the slider
   - Pick a TIME CONTROL preset (OFF / 1+0 / 2+1 / 3+2 / 5+0 / 10+0)
   - Set thinking time per move with the MS stepper (− / +, 100–30000 ms)
   - Set the search depth ceiling with the DEPTH stepper (− / +, 1–30 ply)
   - Toggle AUTO for automatic analysis
   - Turn on Auto play to have the suggested move played automatically for you
   - Set MOVE DELAY (fixed delay before the move is played) with the − / + stepper (0–5000 ms); under bullet presets the played delay is capped at 150 ms
   - Or hit **1+0 CRUNCH** when your clock is dying: bullet preset with a 250 ms thinking cap, depth ceiling 6, zero move delay, and Auto Play on — one click, then play out the flag
   - Toggle Opening book (London as White, Sicilian as Black)
4. Use the LINES tab to:
   - See the top 3 candidate moves + their probability bars
   - Pick ARROWS ON BOARD: ALL 3 or BEST ONLY
   - Pick a mode: HIGHLIGHT or ARROW
   - Pick an arrow color
5. Use the STYLE tab to:
   - Pick a play style: BALANCED, AGGRESSIVE, or DEFENSIVE
   - Toggle Humanize (variable think time + contextual mistakes)
6. Use the EVAL tab to:
   - Toggle the eval bar (ON/OFF)
   - Change the widget theme

## Technical Notes

- **Site DOM changes** — chess.com and lichess/chessground markup changes regularly. Selectors in `board.js` may need updating. On lichess, squares are derived from piece transforms, so a FEN read mid-animation can be transiently off for a poll or two before it settles
- **CSS conflicts** — chess.com CSS is aggressive. Use `!important` in `widget.css` when needed.
- **Blob Worker** — do not change the Worker creation pattern in `engine.js`; other approaches do not work in MV3.
- **Load order** — `state.js` first, `content.js` last.
- **Turn detection** — `monitor()` in `content.js` is the single source of truth for arrow show/hide logic.
- **Hash table** — `ucinewgame` resets the hash table. Send it only on a new game, not on every analysis.
- **Castling flags** — reset in `content.js` when a new game is detected.
- **DOM injection** — arrow/highlight elements are injected directly into the board. Do not go back to canvas.

## Tech Stack

- **Runtime**: Chrome Extension Manifest V3
- **Engine**: Stockfish (compiled to WASM)
- **UI**: Vanilla JS + CSS Custom Properties
- **Rendering**: DOM injection (SVG arrows + div highlights)
- **Storage**: `chrome.storage.local`
- **Build Tools**: None — zero dependencies, no bundler

## License

**GPLv3** — free to use, modify, and distribute under the GNU General Public License v3. See [LICENSE](LICENSE).

This extension bundles **Stockfish** (https://stockfishchess.org), also licensed under GPLv3 — the WASM build from [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js). Therefore the whole project is licensed as a single work under GPLv3.

---

**Version**: Susanoo Chess v2.3.0
