// ============================================================
// susanoo :: shared runtime state
// ============================================================
// every module reads and writes to this object. if you're adding
// a new feature, register your variables here so other modules
// can access them without circular imports.
//
// heads up: don't rename these keys without updating every module
// that references them — there's no typescript here to catch you.
//
// load order matters! this file MUST be first in manifest.json
// so that window.SusanooState exists before anything else runs.
// ============================================================

window.SusanooState = {
    // canvas overlay (sits on top of the board, pointer-events: none)
    canvas: null,
    ctx: null,

    // position tracking
    currentFen: '',       // last FEN we processed
    previousFen: '',      // FEN before that (for new-game detection)
    arrows: [],           // active arrows to render [{move: 'e2e4'}, ...]
    pendingArrows: [],    // backup copy for redraw after resize
    forceRedraw: false,

    // display preferences (persisted in chrome.storage)
    arrowColor: '#00f2ff',
    arrowMode: 'arrow',   // 'arrow' or 'highlight'

    // candidate lines (multi-PV): top engine moves with a relative
    // chance estimate. [{ move:'g1f3', san:'Nf3', prob:61, score, mate }]
    // drawn as 3 colored arrows with percentage badges on the board.
    candidateLines: [],
    showAllLines: true,   // true = draw all candidates, false = best only
    recommendedMove: null, // the move we actually suggest (play-style/weakness pick)
    analyzedFen: null,     // fen of the latest analyze() search (stale-move guard)
    recommendedFen: null,  // fen recommendedMove was computed for

    // auto play — when ON, the recommended move is played automatically
    // (no mouse movement from the user). runtime-only on purpose: it is
    // NOT persisted, so it always starts OFF after a page load.
    autoPlay: false,
    // fixed delay (ms, 0-5000) between the recommendation landing and
    // auto play executing it. user-set via the MOVE DELAY stepper and
    // persisted; this is a uniform settle delay, the same every move.
    autoPlayDelay: 600,

    // board DOM references (cached to avoid re-querying every 100ms)
    boardElement: null,
    boardCache: null,      // { board: DOMElement, rect: {x,y,width,height,orientation} }
    playerColor: null,     // 'w' or 'b'

    // polling & observation
    monitorInterval: null,
    boardObserver: null,

    // stockfish engine (runs in a blob Worker)
    stockfishWorker: null,
    engineReady: false,
    currentElo: '1000',   // string key into ELO_CONFIG / SHOGUN_CONFIG
    analyzing: false,      // true while waiting for bestmove
    myTurnColor: null,     // which color we're playing this game

    // mode flags
    shogunMode: false,     // stronger config (deeper analysis, higher depth/skill)
    currentMode: 'samurai', // 'samurai' | 'shogun' | 'oni'

    // time control preset (bullet 1+0, blitz 3+2, ...) — key into
    // Eng.TIME_PRESETS. caps how long the engine thinks per move so
    // the suggestion always arrives in time for fast games.
    // timeMovetime overrides the preset's default ms (user-stepped).
    // timeDepth overrides the search depth ceiling (user-stepped);
    // null = follow the preset / elo default.
    timePreset: 'off',
    timeMovetime: 600,
    timeDepth: null,

    // play style (balanced / aggressive / defensive) — key into
    // Eng.PLAY_STYLES. changes contempt + multipv move selection.
    playStyle: 'balanced',

    // humanize (persisted, default on): makes suggestions behave
    // less like a perfect engine — variable think time scaled by
    // position complexity, contextual (not flat-rate) errors, and
    // no deliberate blunders in forced situations. see
    // pickRecommendedMove()/humanThinkMs() in engine.js.
    humanize: true,
    // think-time (ms) computed for the latest recommendation when
    // humanize is on; autoplay.js uses it as its settle delay.
    humanThinkMs: 0,

    // eval bar (vertical advantage bar next to the board)
    evalBar: true,         // on/off toggle (persisted)
    lastEval: null,        // latest engine eval { type:'cp'|'mate', value, whiteScore }
    evalTurn: 'w',         // side to move of the last analyzed fen (score perspective)
    pieceMap: null,        // 64-entry board array from getFen() for capture detection

    // live accuracy — running per-side average of move accuracy.
    // { w: { count, sum }, b: { count, sum } }. reset on new game.
    accuracy: { w: { count: 0, sum: 0 }, b: { count: 0, sum: 0 } },

    // true while a lightweight eval-only search is running (opponent's
    // turn). its bestmove is discarded — we only want the eval score.
    evalOnlySearch: false,

    // opening book preset: London System as White, Sicilian
    // Defence as Black (vs 1.e4). persisted; opening.js decides.
    openingBook: true,

    // castling tracking — set to true once king/rook leaves
    // starting square during a game. reset on new game detection.
    // this prevents false castling rights in the FEN when a piece
    // has moved and returned to its original square.
    castleWhiteKingMoved: false,
    castleBlackKingMoved: false,
    castleWhiteRookAMoved: false,  // a1 rook
    castleWhiteRookHMoved: false,  // h1 rook
    castleBlackRookAMoved: false,  // a8 rook
    castleBlackRookHMoved: false   // h8 rook
};