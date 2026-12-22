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
// this stockfish build does NOT expose UCI_LimitStrength / UCI_Elo
// (verified against its own `option name` dump), so strength is shaped
// with the levers it actually supports, plus one of our own:
//
//   - skillLevel: stockfish Skill Level (0-20). its own pick gets
//     sloppier at low values.
//   - maxError: "Skill Level Maximum Error" in cp. how big a mistake
//     stockfish may pick instead of its search best.
//   - depth: plies searched. low = crude evaluation.
//   - blunderRate: OUR OWN knob. chance per move that the suggestion
//     comes from a non-best MultiPV candidate. deterministic and always
//     visible, so it carries most of the weakening at low levels.
//   - movetime: (optional) search time cap for high levels.
//
// (MultiPV is fixed at >=3 globally — applyMultipv() — so there are
// always alternate candidates for blunderRate to pick from.)
//
// want to add a new elo level? add it to ELO_LEVELS, ELO_LABELS,
// ELO_CONFIG, and SHOGUN_CONFIG. keep them in sync or the widget
// will break.
//
// SHOGUN mode uses SHOGUN_CONFIG instead — same elo keys but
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

    // normal mode config — tweak these if you want different playing
    // strength at each level. lower elo = shallower depth, bigger
    // error allowance and more deliberate blunders; higher elo = deeper
    // search with no weakening at all (see the header notes).
    //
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
    //
    // T.timeDepth is the user's depth override (null = follow the preset /
    // elo default). it acts as a CEILING, not a guarantee: with a movetime
    // cap the search stops at whichever limit comes first, so raising depth
    // on a 600ms preset just lets stockfish use the whole 600ms instead of
    // stopping early at the preset's conservative depth.
    function effectiveTime(cfg) {
        const preset = TIME_PRESETS[T.timePreset];
        let movetime, depth;
        if (preset && preset.movetime) {
            movetime = (T.timeMovetime && T.timeMovetime > 0) ? T.timeMovetime : preset.movetime;
            depth = preset.depth;
        } else {
            movetime = cfg.movetime || null;
            depth = cfg.depth;
        }
        if (T.timeDepth) depth = T.timeDepth;
        return { movetime, depth };
    }

    // effective depth for the current mode + level + override. single
    // source of truth for the widget's depth readout.
    function effectiveDepth() {
        return effectiveTime(currentConfig()).depth;
    }

    const ELO_CONFIG = {
        '1000': { skillLevel: 0,  depth: 2,  maxError: 1000, blunderRate: 0.60 },
        '1200': { skillLevel: 1,  depth: 2,  maxError: 800,  blunderRate: 0.50 },
        '1300': { skillLevel: 2,  depth: 3,  maxError: 700,  blunderRate: 0.42 },
        '1400': { skillLevel: 3,  depth: 3,  maxError: 600,  blunderRate: 0.34 },
        '1500': { skillLevel: 4,  depth: 4,  maxError: 500,  blunderRate: 0.28 },
        '1600': { skillLevel: 6,  depth: 5,  maxError: 400,  blunderRate: 0.22 },
        '1700': { skillLevel: 8,  depth: 7,  maxError: 320,  blunderRate: 0.16 },
        '1800': { skillLevel: 10, depth: 9,  maxError: 250,  blunderRate: 0.11 },
        '1900': { skillLevel: 12, depth: 11, maxError: 190,  blunderRate: 0.08 },
        '2000': { skillLevel: 14, depth: 13, maxError: 140,  blunderRate: 0.05 },
        '2200': { skillLevel: 17, depth: 16, maxError: 90,   blunderRate: 0.03 },
        '2500': { skillLevel: 20, depth: 20, maxError: 50,   blunderRate: 0.015, movetime: 5000 },
        '2800': { skillLevel: 20, depth: 20, maxError: 25,   blunderRate: 0.005, movetime: 6000 },
        '3000': { skillLevel: 20, depth: 22, maxError: 0,    blunderRate: 0,     movetime: 3000, unlimited: true }
    };

    // shogun mode — same keys, but stronger: deeper search, higher
    // skill, smaller error allowance and fewer deliberate blunders.
    // shogun @ level ≈ samurai @ level + ~300 elo. kicks in on SHOGUN.
    const SHOGUN_CONFIG = {
        '1000': { skillLevel: 4,  depth: 4,  maxError: 500,  blunderRate: 0.30 },
        '1200': { skillLevel: 6,  depth: 6,  maxError: 380,  blunderRate: 0.24 },
        '1300': { skillLevel: 8,  depth: 8,  maxError: 300,  blunderRate: 0.19 },
        '1400': { skillLevel: 10, depth: 10, maxError: 240,  blunderRate: 0.15 },
        '1500': { skillLevel: 12, depth: 12, maxError: 190,  blunderRate: 0.12 },
        '1600': { skillLevel: 14, depth: 14, maxError: 150,  blunderRate: 0.09 },
        '1700': { skillLevel: 16, depth: 16, maxError: 120,  blunderRate: 0.07 },
        '1800': { skillLevel: 18, depth: 18, maxError: 95,   blunderRate: 0.05 },
        '1900': { skillLevel: 20, depth: 20, maxError: 75,   blunderRate: 0.04 },
        '2000': { skillLevel: 20, depth: 22, maxError: 60,   blunderRate: 0.03 },
        '2200': { skillLevel: 20, depth: 24, maxError: 45,   blunderRate: 0.02 },
        '2500': { skillLevel: 20, depth: 26, maxError: 30,   blunderRate: 0.01,  movetime: 8000 },
        '2800': { skillLevel: 20, depth: 24, maxError: 18,   blunderRate: 0.004, movetime: 10000 },
        '3000': { skillLevel: 20, depth: 25, maxError: 0,    blunderRate: 0,     movetime: 5000, unlimited: true }
    };

    // the config table in effect for the current mode + level.
    function currentConfig() {
        const table = T.shogunMode ? SHOGUN_CONFIG : ELO_CONFIG;
        return table[T.currentElo] || table['1000'];
    }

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
    // pending humanized arrow reveal (see humanThinkMs): cancelled
    // whenever a new search starts so a stale arrow never lands.
    let showMoveTimer = null;
    let showMoveSeq = 0;

    function cancelPendingShowMove() {
        showMoveSeq++;
        if (showMoveTimer) { clearTimeout(showMoveTimer); showMoveTimer = null; }
        T.humanThinkMs = 0;
    }

    function startAnalyzeWatchdog() {
        clearTimeout(analyzeWatchdog);
        // scale timeout: use the effective movetime (time-control preset
        // wins over the ELO config) + 5s buffer, otherwise base 15s +
        // 1.5s per depth level above 10.
        const configTable = T.shogunMode ? SHOGUN_CONFIG : ELO_CONFIG;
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

    // decide which candidate move to actually put forward as the
    // suggestion. operates on the built candidate lines (ranked by
    // true search score, index 0 = engine's best) so the recommended
    // arrow and the LINES tab always agree. two weakness layers:
    //
    //   1. play style — among lines within `threshold` cp of the best,
    //      aggressive prefers a capture and defensive prefers a quiet
    //      move. balanced keeps the engine's best line.
    //   2. deliberate weakness — with probability cfg.blunderRate we
    //      drop the best line and surface a lower-ranked candidate
    //      instead. this genuinely lowers playing strength (and the
    //      chess.com review score) because the arrow the player follows
    //      is suboptimal. fires often at low elo, rarely at high elo.
    //
    // === HUMANIZE helpers ===
    // deterministic per-position randomness: the same position gets
    // the same human-like pick every time (no flickering between
    // MultiPV updates), different positions vary naturally.
    function seededRand(seedStr) {
        let h = 2166136261;
        const s = String(seedStr || '');
        for (let i = 0; i < s.length; i++) {
            h ^= s.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return function () {
            h = Math.imul(h ^ (h >>> 15), 2246822507);
            h = Math.imul(h ^ (h >>> 13), 3266489909);
            h ^= h >>> 16;
            return ((h >>> 0) % 100000) / 100000;
        };
    }

    const lineCp = (l) => l.mate != null ? (l.mate > 0 ? 10000 : -10000)
                        : (l.score != null ? l.score : 0);

    // how hard a position is to get right, from the candidate scores:
    // several near-equal lines and a tiny best-to-second gap = hard;
    // one clear winner = easy/forced. factor scales both the error
    // chance and the human think time.
    function complexityOf(lines) {
        if (!Array.isArray(lines) || lines.length < 2) return { factor: 0.3, gap: 9999, near: 1 };
        const best = lineCp(lines[0]);
        const gap = best - lineCp(lines[1]);
        let near = 0;
        for (const l of lines) if (best - lineCp(l) <= 50) near++;
        let factor = 0.6 + near * 0.25;
        if (gap < 30) factor += 0.5;
        else if (gap < 80) factor += 0.3;
        if (gap > 300) factor -= 0.35;
        return { factor: Math.max(0.25, Math.min(1.6, factor)), gap, near };
    }

    // forced situations even weak humans find: never deliberately
    // blunder a mating line, the only move that doesn't lose, or a
    // clearly-best capture (the usual recapture shape).
    function isForcedBest(lines) {
        if (!Array.isArray(lines) || !lines.length) return false;
        const best = lines[0];
        if (best.mate != null) return true;
        if (lines.length < 2) return true;
        const gap = lineCp(best) - lineCp(lines[1]);
        if (gap >= 700) return true;
        if (isCapture(best.move) && gap >= 120) return true;
        return false;
    }

    // variable think time (ms) before the suggestion lands: forced
    // positions are answered instantly, hard positions take longer.
    // 0 when humanize is off. jitter comes from the caller-visible
    // seeded stream so a re-shown arrow does not re-roll the delay.
    // bullet presets (movetime <= 1000ms: 1+0, 2+1) cap the delay at
    // 150ms — a full humanize pause eats too much of a 1+0 clock.
    function humanThinkMs(lines) {
        if (!T.humanize) return 0;
        if (!Array.isArray(lines) || !lines.length) return 0;
        if (isForcedBest(lines)) return 0;
        const { factor } = complexityOf(lines);
        const base = 250 + factor * 550; // ~390ms easy … ~1130ms hard
        const rand = seededRand((T.analyzedFen || T.currentFen || '') + ':think');
        let ms = Math.round(base * (0.75 + rand() * 0.5));
        const preset = TIME_PRESETS[T.timePreset];
        if (preset && preset.movetime && preset.movetime <= 1000) ms = Math.min(ms, 150);
        return ms;
    }

    // `bestmove` is the fallback when there is no multi-PV data.
    function pickRecommendedMove(lines, bestmove, cfg) {
        lines = Array.isArray(lines) ? lines : [];
        if (!lines.length) return bestmove;

        const bestCp = (l) => l.mate != null ? (l.mate > 0 ? 10000 : -10000)
                        : (l.score != null ? l.score : 0);
        const bestScore = bestCp(lines[0]);
        let picked = lines[0].move;

        // layer 1: play style — pick a capture/quiet line within threshold
        const styleCfg = PLAY_STYLES[T.playStyle] || PLAY_STYLES.balanced;
        if (T.playStyle !== 'balanced') {
            const near = lines.filter(l => bestScore - bestCp(l) <= styleCfg.threshold);
            if (T.playStyle === 'aggressive') {
                const cap = near.find(l => isCapture(l.move));
                if (cap) picked = cap.move;
            } else if (T.playStyle === 'defensive') {
                const quiet = near.find(l => !isCapture(l.move));
                if (quiet) picked = quiet.move;
            }
        }

        // layer 2: deliberate weakness — override with a weaker line.
        // humanize on: contextual error model — chance scales with
        // position complexity (never in forced spots, see
        // isForcedBest) and the pick is seeded per position.
        // humanize off: legacy flat blunderRate.
        const alts = lines.slice(1);
        if (cfg && cfg.blunderRate && alts.length) {
            if (T.humanize) {
                if (!isForcedBest(lines)) {
                    const { factor } = complexityOf(lines);
                    const rate = Math.min(0.85, cfg.blunderRate * factor);
                    const rand = seededRand(T.analyzedFen || T.currentFen || '');
                    if (rand() < rate) {
                        const idx = Math.floor(Math.pow(rand(), 0.7) * alts.length);
                        picked = alts[Math.min(idx, alts.length - 1)].move;
                    }
                }
            } else if (Math.random() < cfg.blunderRate) {
                // bias toward the worse (later) lines so the blunder stings
                const idx = Math.floor(Math.pow(Math.random(), 0.7) * alts.length);
                picked = alts[Math.min(idx, alts.length - 1)].move;
            }
        }

        return picked;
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
        return T.candidateLines;
    }

    // turn candidate lines into drawable arrows. the first line keeps
    // the user's arrow color, the runners-up get their own palette
    // (assigned in drawing.js by index).
    function arrowsFromLines(lines, bestOnly) {
        if (!lines || !lines.length) return [];
        const use = bestOnly ? lines.slice(0, 1) : lines;
        return use.map(l => ({ move: l.move, prob: l.prob }));
    }

    // reorder candidate lines so the recommended move is first. keeps the
    // recommended (possibly weakened) suggestion in the primary arrow /
    // user-color slot while leaving the LINES list itself ranked by true
    // score. returns a new array; does not mutate the input.
    function orderLinesByRecommended(lines, rec) {
        if (!Array.isArray(lines) || !lines.length || !rec) return lines || [];
        const idx = lines.findIndex(l => l.move === rec);
        if (idx <= 0) return lines;
        return [lines[idx]].concat(lines.filter((_, i) => i !== idx));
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
                            // build + publish the multi-PV candidates for the
                            // LINES tab, then pick which one to recommend
                            // (play style + deliberate weakness) and draw it.
                            const lines = updateCandidateLines();
                            const openingMove = window.SusanooOpening
                                ? window.SusanooOpening.decide(T.analyzedFen || T.currentFen)
                                : null;
                            T.recommendedMove = openingMove || pickRecommendedMove(lines, match[1], currentConfig());
                            // record which position this recommendation belongs
                            // to, so auto play never plays a stale move.
                            T.recommendedFen = T.analyzedFen || T.currentFen || null;
                            // humanize: the data lands immediately (so
                            // the monitor loop does not re-trigger
                            // analysis while the reveal is pending);
                            // only the drawing waits out the variable
                            // think time (book moves = instant).
                            const thinkMs = openingMove ? 0 : humanThinkMs(lines);
                            T.humanThinkMs = thinkMs;
                            showMove(T.recommendedMove, thinkMs);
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
    // this build has no UCI_LimitStrength / UCI_Elo, so we drive the
    // knobs it does support: Skill Level and Skill Level Maximum Error.
    // depth is applied per search in analyze(); the extra blunderRate
    // weakening happens in pickRecommendedMove().
    // level 3000 (unlimited) gets a bigger hash table and full skill.
    function setElo(elo) {
        T.currentElo = elo;
        const cfg = currentConfig();
        if (T.engineReady && T.stockfishWorker) {
            if (cfg.unlimited) {
                // mode 3000: full stockfish power, 32MB hash for caching.
                T.stockfishWorker.postMessage('setoption name Hash value 32');
            } else {
                T.stockfishWorker.postMessage('setoption name Hash value 16');
            }
            T.stockfishWorker.postMessage(`setoption name Skill Level value ${cfg.skillLevel}`);
            T.stockfishWorker.postMessage(`setoption name Skill Level Maximum Error value ${cfg.maxError}`);
            // play style owns contempt (balanced/aggressive/defensive)
            applyStyleOptions();
        }
    }

    // send a position to stockfish for analysis.
    // picks config from SHOGUN_CONFIG or ELO_CONFIG based on mode.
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
        cancelPendingShowMove();
        T.analyzing = true;
        T.evalOnlySearch = false;
        startAnalyzeWatchdog();
        const configTable = T.shogunMode ? SHOGUN_CONFIG : ELO_CONFIG;
        const cfg = configTable[T.currentElo] || configTable['1000'];
        // don't send 'ucinewgame' here — it resets the hash table
        // and kills all cached positions. only sent on actual new games.
        // reset candidate collection + record score perspective
        // (info score lines are from the side-to-move's perspective)
        pvResults = {};
        T.analyzedFen = fen;
        T.recommendedFen = null;
        T.recommendedMove = null;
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
    // arrow data is stored immediately (pendingArrows so it appears
    // the instant our turn arrives); with delayMs > 0 only the draw
    // waits — the monitor loop must never see "no arrows" for a
    // recommendation that already exists, or it re-triggers analysis
    // and cancels the pending reveal in a loop. the seq/fen guard
    // drops the delayed draw if a newer search superseded it.
    function showMove(move, delayMs) {
        const lines = T.candidateLines || [];
        let ordered = orderLinesByRecommended(lines, move);
        // the picked move (e.g. an opening-book move) may not be among
        // the MultiPV lines — prepend it so it still takes the primary
        // arrow slot instead of the engine's best line. its prob is
        // null (drawing.js skips the badge) and the list is then
        // capped at 3 so the board never shows more arrows than the
        // MultiPV count — the LINES tab keeps all engine lines.
        if (move && !ordered.some(l => l.move === move)) {
            ordered = [{ move, prob: null }].concat(ordered);
        }
        if (T.showAllLines && ordered.length > 3) ordered = ordered.slice(0, 3);
        let arrows = arrowsFromLines(ordered, !T.showAllLines);

        // fall back to the picked move if multi-PV data is missing
        if (!arrows.length) arrows = [{ move }];

        T.pendingArrows = arrows;
        T.arrows = arrows.map(a => ({ ...a }));
        T.forceRedraw = true;
        if (delayMs > 0) {
            const seq = ++showMoveSeq;
            const fenAtPick = T.recommendedFen;
            showMoveTimer = setTimeout(() => {
                showMoveTimer = null;
                if (seq !== showMoveSeq) return;
                if (T.recommendedFen !== fenAtPick) return;
                D.draw(true);
            }, delayMs);
        } else {
            D.draw(true);
        }
    }

    // switch to shogun-level config on the running engine.
    // identical to setElo() — the config table selection is driven
    // by T.shogunMode, so we just re-apply the full elo+style config.
    function applyShogunConfig() {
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
        cancelPendingShowMove();
        T.analyzing = true;
        T.evalOnlySearch = true;
        startAnalyzeWatchdog();
        // reset eval collection + record score perspective
        pvResults = {};
        T.analyzedFen = fen;
        T.recommendedFen = null;
        T.recommendedMove = null;
        T.lastEval = null;
        T.evalTurn = fen.split(' ')[1] || 'w';
        T.stockfishWorker.postMessage(`position fen ${fen}`);
        applyMultipv();
        // quick, capped search — we only need a usable eval, not the
        // deepest possible one, and it must finish before the opponent
        // actually moves (accuracy would be skipped otherwise).
        // in bullet presets, shrink the budget so this eval search can't
        // eat the time our own move analysis needs on the next turn.
        const configTable = T.shogunMode ? SHOGUN_CONFIG : ELO_CONFIG;
        const cfg = configTable[T.currentElo] || configTable['1000'];
        const eff = effectiveTime(cfg);
        const evalMs = Math.max(300, Math.min(1500, eff.movetime || 1500));
        T.stockfishWorker.postMessage(`go depth 10 movetime ${evalMs}`);
    }

    window.SusanooEngine = {
        ELO_LEVELS, ELO_LABELS, ELO_CONFIG, SHOGUN_CONFIG, PLAY_STYLES, TIME_PRESETS,
        initEngine, setElo, analyze, showMove, applyShogunConfig, analyzeEval,
        setPlayStyle, orderLinesByRecommended, pickRecommendedMove,
        complexityOf, isForcedBest, humanThinkMs,
        effectiveTime, effectiveDepth,
        // legacy aliases (pre-rename names)
        COMBAT_CONFIG: SHOGUN_CONFIG, applyCombatConfig: applyShogunConfig
    };
})();