// ============================================================
// susanoo :: stockfish WASM engine
// ============================================================
// this is the brain of the extension. we run stockfish entirely
// in the browser using WebAssembly — no server needed.
//
// IMPORTANT: chrome content scripts can't do `new Worker(url)`
// with extension URLs. so we fetch the JS + WASM files, stuff
// them into a Blob, and create the Worker from that. don't try
// to "simplify" this — it'll break with a DOMException.
//
// === HOW ELO WORKS ===
//
// each elo level maps to a stockfish config:
//   - skillLevel: stockfish's internal skill (0-20)
//   - depth: how many moves ahead to search
//   - uciElo: UCI_Elo option (limits engine strength)
//   - errorRate: chance to intentionally skip a move
//     (makes the engine feel more human at lower levels)
//   - movetime: (optional) max analysis time in ms for high elo
//     levels. when set, stockfish uses `go depth X movetime Y`
//     so it searches as deep as possible within the time cap.
//
// want to add a new elo level? add it to ELO_LEVELS, ELO_LABELS,
// ELO_CONFIG, and COMBAT_CONFIG. keep them in sync or the widget
// will break.
//
// COMBAT mode uses COMBAT_CONFIG instead — same elo keys but
// with higher depth and skill for each level. it's basically
// "try harder" mode.
//
// === PERFORMANCE ===
//
// - hash table (16MB): set on engine init via `setoption name
//   Hash value 16`. caches evaluated positions so subsequent
//   moves in the same game are faster.
// - no `ucinewgame` per analysis: only sent on new game
//   detection (in content.js). this preserves the hash table
//   across moves within the same game.
// - movetime caps: high elo levels (2500+) use movetime to
//   prevent analysis from taking too long on complex positions.
//
// === ABORT & RETRY ===
//
// when a new position arrives while analysis is in progress:
//   1. send 'stop' to abort the current search
//   2. increment ignoreNextBestmove so the stale bestmove
//      from 'stop' is discarded
//   3. start fresh analysis for the new position
//
// === WHAT NOT TO CHANGE ===
//
// - the blob Worker creation in initEngine() — this is the only
//   pattern that works in MV3 content scripts
// - the WASM_BUFFER message handshake — the worker needs the
//   binary before it can initialize stockfish
// - the uci retry loop — stockfish sometimes needs a few pokes
//   before it responds with 'uciok'
// ============================================================

(function () {
    const T = window.SusanooState;
    const D = window.SusanooDraw;

    // elo levels shown in the widget slider.
    const ELO_LEVELS = [1000, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900, 2000, 2200, 2500, 2800, 3000];
    const ELO_LABELS = ['BRONZE', 'BRONZE+', 'SILVER', 'SILVER+', 'SILVER++', 'GOLD', 'GOLD+', 'GOLD++', 'EXPERT', 'MASTER', 'IM', 'GM', 'SUPER GM', 'STOCKFISH'];

    // normal mode config — tweak these if you want different
    // playing strength at each level. errorRate is the probability
    // that the engine "misses" a move (0.25 = 25% chance to skip).
    // human-like: lower elo = shallower depth + more errors.
    // higher elo = deeper search, near-zero error rate.
    //
    // === UCI_LimitStrength ===
    // levels 1000-2800: UCI_LimitStrength = true, UCI_Elo = <uciElo>
    //   stockfish artificially weakens itself to play at the target rating.
    // level 3000 (unlimited: true): UCI_LimitStrength = false
    //   stockfish plays at FULL, unrestricted strength. no elo cap.
    //   this is raw stockfish — the strongest possible play in WASM.
    // time-control presets — cap thinking time per move so the engine
    // never lags behind in fast games. each preset is a {movetime, depth}
    // pair; 'off' falls back to the ELO config (default behavior).
    //
    // movetime is the hard cap in ms (stockfish stops early if reached).
    // depth is the search ceiling (stockfish stops early if reached).
    // the user's custom ms (T.timeMovetime) overrides preset.movetime.
    const TIME_PRESETS = {
        off:      { label: 'OFF',     movetime: null, depth: null },
        bullet10: { label: '1+0',     movetime: 600,  depth: 8  },
        bullet21: { label: '2+1',     movetime: 1000, depth: 10 },
        blitz32:  { label: '3+2',     movetime: 1500, depth: 12 },
        blitz50:  { label: '5+0',     movetime: 2500, depth: 14 },
        rapid10:  { label: '10+0',    movetime: 4000, depth: 18 }
    };

    // resolve the effective movetime/depth for analyze() and watchdog.
    // time-control preset wins over the ELO config when active (not 'off').
    // returns { movetime, depth } where movetime may be null (no cap).
    function effectiveTime(cfg) {
        const preset = TIME_PRESETS[T.timePreset];
        if (preset && preset.movetime) {
            const ms = (T.timeMovetime && T.timeMovetime > 0) ? T.timeMovetime : preset.movetime;
            return { movetime: ms, depth: preset.depth };
        }
        return { movetime: cfg.movetime || null, depth: cfg.depth };
    }

    const ELO_CONFIG = {
        '1000': { skillLevel: 1,  depth: 5,  uciElo: 800,  errorRate: 0.30 },
        '1200': { skillLevel: 3,  depth: 7,  uciElo: 1100, errorRate: 0.22 },
        '1300': { skillLevel: 5,  depth: 8,  uciElo: 1250, errorRate: 0.18 },
        '1400': { skillLevel: 7,  depth: 9,  uciElo: 1350, errorRate: 0.14 },
        '1500': { skillLevel: 9,  depth: 10, uciElo: 1450, errorRate: 0.10 },
        '1600': { skillLevel: 11, depth: 11, uciElo: 1550, errorRate: 0.08 },
        '1700': { skillLevel: 13, depth: 12, uciElo: 1650, errorRate: 0.06 },
        '1800': { skillLevel: 15, depth: 13, uciElo: 1750, errorRate: 0.04 },
        '1900': { skillLevel: 17, depth: 14, uciElo: 1850, errorRate: 0.03 },
        '2000': { skillLevel: 18, depth: 16, uciElo: 2000, errorRate: 0.02 },
        '2200': { skillLevel: 19, depth: 18, uciElo: 2200, errorRate: 0.01 },
        '2500': { skillLevel: 20, depth: 20, uciElo: 2500, errorRate: 0.005, movetime: 5000 },
        '2800': { skillLevel: 20, depth: 20, uciElo: 2800, errorRate: 0.0,   movetime: 6000 },
        '3000': { skillLevel: 20, depth: 22, uciElo: 3000, errorRate: 0.0, movetime: 3000, unlimited: true }
    };

    // combat mode — same keys, but cranked up.
    // depth is higher, skill is higher, error rate is lower.
    // this is what kicks in when the user hits the COMBAT button.
    const COMBAT_CONFIG = {
        '1000': { skillLevel: 3,  depth: 10, uciElo: 1100, errorRate: 0.15 },
        '1200': { skillLevel: 6,  depth: 12, uciElo: 1350, errorRate: 0.12 },
        '1300': { skillLevel: 9,  depth: 14, uciElo: 1450, errorRate: 0.10 },
        '1400': { skillLevel: 12, depth: 16, uciElo: 1550, errorRate: 0.08 },
        '1500': { skillLevel: 15, depth: 18, uciElo: 1650, errorRate: 0.06 },
        '1600': { skillLevel: 17, depth: 20, uciElo: 1750, errorRate: 0.04 },
        '1700': { skillLevel: 18, depth: 22, uciElo: 1850, errorRate: 0.03 },
        '1800': { skillLevel: 19, depth: 24, uciElo: 1950, errorRate: 0.02 },
        '1900': { skillLevel: 20, depth: 26, uciElo: 2100, errorRate: 0.01 },
        '2000': { skillLevel: 20, depth: 28, uciElo: 2300, errorRate: 0.005 },
        '2200': { skillLevel: 20, depth: 30, uciElo: 2500, errorRate: 0.0 },
        '2500': { skillLevel: 20, depth: 32, uciElo: 2800, errorRate: 0.0,   movetime: 8000 },
        '2800': { skillLevel: 20, depth: 24, uciElo: 3000, errorRate: 0.0,   movetime: 10000 },
        '3000': { skillLevel: 20, depth: 25, uciElo: 3200, errorRate: 0.0, movetime: 5000, unlimited: true }
    };

    // play styles — change HOW the engine plays without changing
    // its strength. two levers:
    //   - contempt: stockfish's draw-avoidance. positive = plays
    //     for a win (sharp, riskier), negative = drawish/solid.
    //   - multipv: with multipv > 1 we get the top-3 candidate
    //     moves and pick per style (captures for aggressive,
    //     quiet moves for defensive) as long as the pick stays
    //     within `threshold` centipawns of the best move.
    const PLAY_STYLES = {
        balanced:   { label: 'BALANCED',   contempt: 0,   multipv: 1, threshold: 0   },
        aggressive: { label: 'AGGRESSIVE', contempt: 60,  multipv: 3, threshold: 60  },
        defensive:  { label: 'DEFENSIVE',  contempt: -60, multipv: 3, threshold: 60  }
    };

    // stuck analysis timeout — if analyzing stays true for >10s,
    // something went wrong (worker crash, no bestmove response).
    // we force-reset it so future analysis isn't permanently blocked.
    let analyzeWatchdog = null;

    // when we send 'stop' to abort a previous analysis, stockfish
    // responds with a bestmove we need to ignore. this counter
    // tracks how many 'stop' bestmoves to skip.
    let ignoreNextBestmove = 0;

    // collected candidate moves (from `info multipv N ... score cp X pv <move>`)
    // for the current search. reset at the start of analyze()/analyzeEval().
    // key = multipv index, value = { score, mate, move }.
    let pvResults = {};
    let appliedMultipv = 1;

    function startAnalyzeWatchdog() {
        clearTimeout(analyzeWatchdog);
        // scale timeout: use the effective movetime (time-control preset
        // wins over the ELO config) + 5s buffer, otherwise base 15s +
        // 1.5s per depth level above 10.
        const configTable = T.combatMode ? COMBAT_CONFIG : ELO_CONFIG;
        const cfg = configTable[T.currentElo] || configTable['1000'];
        const { movetime, depth } = effectiveTime(cfg);
        const timeout = movetime
            ? movetime + 5000
            : 15000 + Math.max(0, depth - 10) * 1500;
        analyzeWatchdog = setTimeout(() => {
            if (T.analyzing) {
                console.warn(`[Susanoo] analysis stuck for >${timeout/1000}s, force-resetting`);
                T.analyzing = false;
                if (T.stockfishWorker) {
                    try {
                        T.stockfishWorker.postMessage('stop');
                        ignoreNextBestmove++;
                    } catch (e) {}
                }
            }
        }, timeout);
    }

    function clearAnalyzeWatchdog() {
        clearTimeout(analyzeWatchdog);
        analyzeWatchdog = null;
    }

    // parse one `info ... pv ...` line from stockfish.
    // updates pvResults (candidate moves) and T.lastEval (eval bar data).
    // score cp/mate is from the side-to-move perspective — we convert
    // to white's perspective using T.evalTurn so the bar is absolute.
    function handleInfoLine(line) {
        // ignore lines that aren't real scores (e.g. "info string ...")
        const pvMatch = line.match(/ pv ([a-h][1-8][a-h][1-8])/);
        if (!pvMatch) return;
        const move = pvMatch[1];
        const pvLine = line.match(/ pv (.+)$/);
        const pv = pvLine ? pvLine[1].trim().split(/\s+/) : [move];

        const multipvMatch = line.match(/multipv (\d+)/);
        const idx = multipvMatch ? parseInt(multipvMatch[1]) : 1;

        let score = null, mate = null;
        const cpMatch = line.match(/score cp (-?\d+)/);
        const mateMatch = line.match(/score mate (-?\d+)/);
        if (cpMatch) score = parseInt(cpMatch[1]);
        if (mateMatch) mate = parseInt(mateMatch[1]);

        pvResults[idx] = { move, pv, score, mate };

        // eval bar data comes from the top candidate (multipv 1).
        if (idx === 1) {
            const turn = T.evalTurn || 'w';
            if (score != null) {
                T.lastEval = { type: 'cp', value: score, whiteScore: turn === 'w' ? score : -score };
            } else if (mate != null) {
                T.lastEval = { type: 'mate', value: mate, whiteScore: turn === 'w' ? mate : -mate };
            }
            if (T.evalBar && window.SusanooEval) window.SusanooEval.onEval(T.lastEval);
        }
    }

    // is `move` a capture? checks T.pieceMap (set by board.getFen()).
    // used by the aggressive style to prefer captures among the top moves.
    function isCapture(move) {
        if (!move || move.length < 4 || !T.pieceMap) return false;
        const fileIdx = 'abcdefgh'.indexOf(move[2]);
        const rankIdx = parseInt(move[3]) - 1;
        if (fileIdx < 0 || rankIdx < 0) return false;
        const piece = T.pieceMap[rankIdx * 8 + fileIdx];
        if (!piece) return false;
        // mover is T.evalTurn; opponent pieces differ in case.
        const moverIsWhite = (T.evalTurn === 'w');
        const targetIsWhite = piece === piece.toUpperCase();
        return moverIsWhite !== targetIsWhite;
    }

    // pick which candidate move to actually show, based on play style.
    // `bestmove` is stockfish's top move (= multipv 1 candidate).
    // for balanced: always return bestmove as-is.
    // for aggressive: prefer a capture within threshold cp of the best.
    // for defensive: prefer a quiet (non-capture) move within threshold.
    // scores are from mover's perspective (higher = better for mover).
    function chooseStyledMove(bestmove) {
        const styleCfg = PLAY_STYLES[T.playStyle] || PLAY_STYLES.balanced;
        if (!styleCfg || styleCfg.multipv <= 1) return bestmove;

        const best = pvResults[1];
        if (!best) return bestmove;
        const bestScore = best.score != null ? best.score
                        : (best.mate != null ? 10000 : 0);

        // gather candidates within threshold of the best move
        const candidates = [];
        for (const k in pvResults) {
            const r = pvResults[k];
            const s = r.score != null ? r.score
                    : (r.mate != null ? 10000 : null);
            if (s == null) continue;
            if (bestScore - s <= styleCfg.threshold) candidates.push(r);
        }
        if (!candidates.length) return bestmove;

        if (T.playStyle === 'aggressive') {
            const cap = candidates.find(c => isCapture(c.move));
            if (cap) return cap.move;
        } else if (T.playStyle === 'defensive') {
            const quiet = candidates.find(c => !isCapture(c.move));
            if (quiet) return quiet.move;
        }
        return bestmove;
    }

    // convert a UCI move ('g1f3', 'e7e8q') to a readable SAN-ish label.
    // uses the analysed position's piece map, so no legality search:
    // piece letter + capture mark + destination. castling is detected
    // from the king's two-square move. check/mate suffixes are omitted.
    function uciToSan(move) {
        if (!move || move.length < 4) return move || '';
        const pm = T.pieceMap;
        if (!pm) return move;
        const from = move.substring(0, 2), to = move.substring(2, 4), promo = move[4];
        const ff = 'abcdefgh'.indexOf(from[0]), fr = parseInt(from[1], 10);
        const tf = 'abcdefgh'.indexOf(to[0]), tr = parseInt(to[1], 10);
        if (ff < 0 || tf < 0 || !fr || !tr) return move;
        const piece = pm[(8 - fr) * 8 + ff];
        const target = pm[(8 - tr) * 8 + tf];
        if (!piece) return move;
        const type = piece.toLowerCase();
        // castling: king moves two files
        if (type === 'k' && Math.abs(tf - ff) === 2) return tf > ff ? 'O-O' : 'O-O-O';
        const capture = !!target || (type === 'p' && to[0] !== from[0]);
        if (type === 'p') {
            let san = capture ? from[0] + 'x' + to : to;
            if (promo) san += '=' + promo.toUpperCase();
            return san;
        }
        return type.toUpperCase() + (capture ? 'x' : '') + to;
    }

    // build the candidate-lines list from the collected multi-PV data.
    // probabilities are a softmax over centipawn scores (80cp scale), so
    // they are a "relative chance" estimate, not exact win percentages.
    function buildCandidateLines() {
        const entries = [];
        for (let i = 1; i <= 3; i++) {
            const r = pvResults[i];
            if (r) entries.push(r);
        }
        if (!entries.length) return [];

        const toCp = (r) => r.mate != null ? (r.mate > 0 ? 10000 : -10000) : (r.score != null ? r.score : 0);
        const best = toCp(entries[0]);
        const weights = entries.map(r => Math.exp((toCp(r) - best) / 80));
        const total = weights.reduce((a, b) => a + b, 0) || 1;

        return entries.map((r, i) => ({
            move: r.move,
            san: uciToSan(r.move),
            prob: Math.max(1, Math.round((weights[i] / total) * 100)),
            score: r.score,
            mate: r.mate
        }));
    }

    // publish candidate lines to the widget + rebuild arrows from them.
    function updateCandidateLines() {
        T.candidateLines = buildCandidateLines();
        if (window.SusanooWidget && window.SusanooWidget.updateCandidateLines) {
            window.SusanooWidget.updateCandidateLines(T.candidateLines);
        }
    }

    // turn candidate lines into drawable arrows. the first line keeps
    // the user's arrow color, the runners-up get their own palette
    // (assigned in drawing.js by index).
    function arrowsFromLines(lines, bestOnly) {
        if (!lines || !lines.length) return [];
        const use = bestOnly ? lines.slice(0, 1) : lines;
        return use.map(l => ({ move: l.move, prob: l.prob }));
    }

    // apply play-style UCI options to the running engine.
    // called by setElo() and setPlayStyle(). contempt and multipv.
    // if stockfish doesn't know an option it just logs a warning —
    // harmless and won't break analysis.
    function applyStyleOptions() {
        if (!T.engineReady || !T.stockfishWorker) return;
        const styleCfg = PLAY_STYLES[T.playStyle] || PLAY_STYLES.balanced;
        try {
            T.stockfishWorker.postMessage(`setoption name Contempt value ${styleCfg.contempt}`);
        } catch (e) {}
        // multipv is set per-search (see analyze/analyzeEval) because
        // stockfish wants it before `go`, not after a position change.
    }

    // change play style at runtime (called from the widget STYLE tab).
    // re-applies elo config so contempt is updated on the fly.
    function setPlayStyle(style) {
        if (!PLAY_STYLES[style]) style = 'balanced';
        T.playStyle = style;
        // re-apply the full elo+style config so contempt updates immediately
        setElo(T.currentElo);
    }

    // boot up stockfish. fetches the JS and WASM files from the
    // extension bundle, wraps them in a Blob Worker, and waits
    // for 'uciok'. the retry loop is needed because the WASM
    // init is async and stockfish might not be ready immediately.
    function initEngine() {
        if (T.stockfishWorker) return;
        try {
            const wasmUrl = chrome.runtime.getURL('engine/stockfish.wasm');
            const jsUrl = chrome.runtime.getURL('engine/stockfish.js');

            Promise.all([
                fetch(jsUrl).then(r => r.text()),
                fetch(wasmUrl).then(r => r.arrayBuffer())
            ]).then(([jsCode, wasmBuffer]) => {
                // this blob trick is required because content scripts
                // can't create Workers from chrome-extension:// URLs.
                // we inline the stockfish JS and intercept WASM fetches.
                const workerCode = `
                    let wasmBinary = null;
                    let stockfishReady = false;
                    const initListener = function(e) {
                        if (e.data && e.data.type === 'WASM_BUFFER') {
                            wasmBinary = new Uint8Array(e.data.buffer);
                            self.removeEventListener('message', initListener);
                            initStockfish();
                        }
                    };
                    self.addEventListener('message', initListener);
                    function initStockfish() {
                        WebAssembly.instantiateStreaming = function(source, importObject) {
                            return WebAssembly.instantiate(wasmBinary, importObject);
                        };
                        self.locateFile = function(path) { return 'stockfish.wasm'; };
                        const originalFetch = self.fetch;
                        self.fetch = function(url, options) {
                            if (typeof url === 'string' && url.includes('.wasm')) {
                                return Promise.resolve(new Response(wasmBinary, {
                                    status: 200, headers: { 'Content-Type': 'application/wasm' }
                                }));
                            }
                            return originalFetch(url, options);
                        };
                        ${jsCode}
                    }
                `;
                const blob = new Blob([workerCode], { type: 'application/javascript' });
                T.stockfishWorker = new Worker(URL.createObjectURL(blob));

                T.stockfishWorker.onmessage = (e) => {
                    const line = e.data;
                    if (typeof line !== 'string') return;

                    if (line === 'uciok') {
                        T.engineReady = true;
                        // new worker: forget the last MultiPV option so the
                        // next search re-applies it (fresh engines default to 1).
                        appliedMultipv = 0;
                        // default: limit strength. setElo() will override this
                        // to false for mode 3000 (unlimited full power).
                        T.stockfishWorker.postMessage('setoption name UCI_LimitStrength value true');
                        // allocate hash table for position caching (16MB default, setElo() bumps to 32MB for mode 3000).
                        T.stockfishWorker.postMessage('setoption name Hash value 16');
                        setElo(T.currentElo);
                        if (window.SusanooWidget) window.SusanooWidget.updateStatus(true);
                    } else if (line.startsWith('info') && line.includes(' pv ')) {
                        handleInfoLine(line);
                    } else if (line.startsWith('bestmove')) {
                        if (ignoreNextBestmove > 0) {
                            // this bestmove is from a 'stop' command — discard it
                            ignoreNextBestmove--;
                            return;
                        }
                        // accuracy pairing: report the final eval of the
                        // position we just searched (from its mover's perspective)
                        if (T.lastEval && window.SusanooAccuracy) {
                            window.SusanooAccuracy.onPositionEvaluated(T.lastEval);
                        }
                        if (T.evalOnlySearch) {
                            // eval-only search (opponent's turn): we got the
                            // eval we wanted — discard the move suggestion.
                            T.evalOnlySearch = false;
                            T.analyzing = false;
                            clearAnalyzeWatchdog();
                            return;
                        }
                        const match = line.match(/bestmove ([a-h][1-8][a-h][1-8])/);
                        if (match) {
                            // publish the multi-PV candidates for the LINES tab
                            // and draw them (all 3 or best only, per setting).
                            updateCandidateLines();
                            showMove(chooseStyledMove(match[1]));
                        }
                        T.analyzing = false;
                        clearAnalyzeWatchdog();
                    }
                };

                T.stockfishWorker.onerror = (err) => {
                    console.error('[Susanoo] engine error', err);
                    T.analyzing = false;
                    clearAnalyzeWatchdog();
                    if (window.SusanooWidget) window.SusanooWidget.updateStatus(false);
                    // attempt auto-restart after worker crash
                    T.stockfishWorker = null;
                    T.engineReady = false;
                    console.warn('[Susanoo] attempting engine restart in 2s...');
                    setTimeout(() => initEngine(), 2000);
                };

                // send the WASM binary to the worker (transferable for speed)
                T.stockfishWorker.postMessage({ type: 'WASM_BUFFER', buffer: wasmBuffer }, [wasmBuffer]);

                // stockfish needs a few 'uci' pokes before it responds.
                // we retry every 500ms, up to 20 times (10 seconds).
                let uciRetries = 0;
                const uciInterval = setInterval(() => {
                    if (T.engineReady) { clearInterval(uciInterval); return; }
                    if (uciRetries > 20) {
                        clearInterval(uciInterval);
                        console.error('[Susanoo] engine failed to respond after 20 retries');
                        if (window.SusanooWidget) {
                            window.SusanooWidget.updateStatus(false);
                            window.SusanooWidget.showStatusNotification('ENGINE: FAILED TO START');
                        }
                        return;
                    }
                    T.stockfishWorker.postMessage('uci');
                    uciRetries++;
                }, 500);
            }).catch(err => {
                console.error('[Susanoo] failed to fetch engine files', err);
                if (window.SusanooWidget) {
                    window.SusanooWidget.updateStatus(false);
                    window.SusanooWidget.showStatusNotification('ENGINE: LOAD FAILED');
                }
            });
        } catch (err) {
            console.error('[Susanoo] engine init failed', err);
            if (window.SusanooWidget) {
                window.SusanooWidget.updateStatus(false);
                window.SusanooWidget.showStatusNotification('ENGINE: INIT ERROR');
            }
        }
    }

    // apply elo settings to the running engine.
    // called when user changes elo in the widget, on startup,
    // or when the play style changes (re-applies contempt).
    //
    // for levels 1000-2800: UCI_LimitStrength = true, UCI_Elo = target.
    //   this makes stockfish play at a capped rating.
    // for level 3000 (unlimited): UCI_LimitStrength = false.
    //   no artificial cap — full stockfish strength.
    //   hash bumped to 32MB.
    function setElo(elo) {
        T.currentElo = elo;
        const configTable = T.combatMode ? COMBAT_CONFIG : ELO_CONFIG;
        const cfg = configTable[elo] || configTable['1000'];
        if (T.engineReady && T.stockfishWorker) {
            if (cfg.unlimited) {
                // mode 3000: disable strength limiter for full stockfish power.
                // UCI_LimitStrength false = no artificial cap on engine strength.
                // also bump hash to 32MB for deeper search caching.
                T.stockfishWorker.postMessage('setoption name UCI_LimitStrength value false');
                T.stockfishWorker.postMessage('setoption name Hash value 32');
            } else {
                T.stockfishWorker.postMessage('setoption name UCI_LimitStrength value true');
                T.stockfishWorker.postMessage('setoption name Hash value 16');
                T.stockfishWorker.postMessage(`setoption name UCI_Elo value ${cfg.uciElo}`);
            }
            T.stockfishWorker.postMessage(`setoption name Skill Level value ${cfg.skillLevel}`);
            // play style owns contempt (balanced/aggressive/defensive)
            applyStyleOptions();
        }
    }

    // send a position to stockfish for analysis.
    // picks config from COMBAT_CONFIG or ELO_CONFIG based on mode.
    // if already analyzing, send 'stop' first to abort the previous
    // search — this prevents the "stuck analysis" issue where a
    // new position never gets analyzed because analyzing=true.
    function analyze(fen) {
        if (!T.engineReady || !T.stockfishWorker) return;
        if (T.analyzing) {
            T.stockfishWorker.postMessage('stop');
            ignoreNextBestmove++;
            T.pendingArrows = [];
            T.arrows = [];
        }
        T.analyzing = true;
        T.evalOnlySearch = false;
        startAnalyzeWatchdog();
        const configTable = T.combatMode ? COMBAT_CONFIG : ELO_CONFIG;
        const cfg = configTable[T.currentElo] || configTable['1000'];
        // don't send 'ucinewgame' here — it resets the hash table
        // and kills all cached positions. only sent on actual new games.
        // reset candidate collection + record score perspective
        // (info score lines are from the side-to-move's perspective)
        pvResults = {};
        T.lastEval = null;
        T.evalTurn = fen.split(' ')[1] || 'w';
        T.stockfishWorker.postMessage(`position fen ${fen}`);
        applyMultipv();
        // time-control preset overrides the ELO config's movetime/depth
        // so the engine always finishes within the budget for the game's
        // speed (e.g. 600ms for bullet 1+0).
        const { movetime, depth } = effectiveTime(cfg);
        const goCmd = movetime
            ? `go depth ${depth} movetime ${movetime}`
            : `go depth ${depth}`;
        T.stockfishWorker.postMessage(goCmd);
    }

    // set MultiPV on the engine before each search. candidate lines need
    // at least 3 PVs; aggressive/defensive styles ask for 3 as well.
    // stockfish requires the setoption before `go`.
    function applyMultipv() {
        if (!T.engineReady || !T.stockfishWorker) return;
        const styleCfg = PLAY_STYLES[T.playStyle] || PLAY_STYLES.balanced;
        const want = Math.max(3, styleCfg.multipv || 1);
        if (want !== appliedMultipv) {
            T.stockfishWorker.postMessage(`setoption name MultiPV value ${want}`);
            appliedMultipv = want;
        }
    }

    // called when stockfish returns a bestmove.
    // arrow shows immediately if it's our turn, otherwise stored
    // in pendingArrows so it appears the instant our turn arrives.
    function showMove(move) {
        // build arrows from the candidate lines: 3 colored arrows with
        // percentage badges, or a single best-move arrow (setting).
        const lines = T.candidateLines || [];
        let arrows = arrowsFromLines(lines, !T.showAllLines);

        // fall back to the styled move if multi-PV data is missing
        if (!arrows.length) arrows = [{ move }];

        T.pendingArrows = arrows;
        T.arrows = arrows.map(a => ({ ...a }));
        T.forceRedraw = true;
        D.draw(true);
    }

    // switch to combat-level config on the running engine.
    // identical to setElo() — the config table selection is driven
    // by T.combatMode, so we just re-apply the full elo+style config.
    function applyCombatConfig() {
        setElo(T.currentElo);
    }

    // lightweight eval-only search for the opponent's-turn position.
    // used by live accuracy: the resulting eval (from the side now to
    // move) is paired with the pre-move eval by accuracy.js to score
    // the move that was just played.
    //
    // the bestmove is deliberately discarded (T.evalOnlySearch) —
    // on the opponent's turn we don't want to suggest a move, we
    // only want the score.
    function analyzeEval(fen) {
        if (!T.engineReady || !T.stockfishWorker) return;
        // abort any in-flight search first — its bestmove would otherwise
        // arrive later and mis-pair with the pending accuracy move.
        if (T.analyzing) {
            T.stockfishWorker.postMessage('stop');
            ignoreNextBestmove++;
            T.pendingArrows = [];
            T.arrows = [];
        }
        T.analyzing = true;
        T.evalOnlySearch = true;
        startAnalyzeWatchdog();
        // reset eval collection + record score perspective
        pvResults = {};
        T.lastEval = null;
        T.evalTurn = fen.split(' ')[1] || 'w';
        T.stockfishWorker.postMessage(`position fen ${fen}`);
        applyMultipv();
        // quick, capped search — we only need a usable eval, not the
        // deepest possible one, and it must finish before the opponent
        // actually moves (accuracy would be skipped otherwise).
        // in bullet presets, shrink the budget so this eval search can't
        // eat the time our own move analysis needs on the next turn.
        const configTable = T.combatMode ? COMBAT_CONFIG : ELO_CONFIG;
        const cfg = configTable[T.currentElo] || configTable['1000'];
        const eff = effectiveTime(cfg);
        const evalMs = Math.max(300, Math.min(1500, eff.movetime || 1500));
        T.stockfishWorker.postMessage(`go depth 10 movetime ${evalMs}`);
    }

    window.SusanooEngine = {
        ELO_LEVELS, ELO_LABELS, ELO_CONFIG, COMBAT_CONFIG, PLAY_STYLES, TIME_PRESETS,
        initEngine, setElo, analyze, showMove, applyCombatConfig, analyzeEval,
        setPlayStyle
    };
})();