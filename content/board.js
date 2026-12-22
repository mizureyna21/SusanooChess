// ============================================================
// susanoo :: board detection & FEN parser (chess.com + lichess)
// ============================================================
// this module handles DOM scraping for both supported sites:
// - finding the board element
// - figuring out orientation (which color is at the bottom)
// - reading piece positions and building a FEN string
// - converting square names to pixel coords (autoplay)
//
// chess.com (default): pieces are `.piece.wk.square-51` elements
// inside <chess-board>; orientation from the `flipped` class or
// coordinate labels. DON'T touch that getPlayerColor() logic —
// the coordinate-label approach is the most reliable method
// we've found across chess.com board variants.
//
// lichess: pieces are chessground `<piece class="white king">`
// elements inside <cg-board> (inside .cg-wrap), positioned with
// pixel transforms (or a `cgKey` expando when readable). the
// wrap carries orientation-white/orientation-black classes.
// last-move squares are <square class="last-move"> elements.
//
// standard chess only for now: variant boards (960, crazyhouse)
// would need their own castling/piece handling.
// ============================================================

(function () {
    const T = window.SusanooState;
    const SITE = (window.location && window.location.hostname.includes('lichess.org')) ? 'lichess' : 'chesscom';

    // try multiple selectors because chess.com uses different
    // elements depending on the page (live, daily, analysis, etc.)
    // on lichess: largest .cg-wrap wins, board is its cg-board child.
    function findBoard() {
        if (T.boardElement && document.contains(T.boardElement)) return T.boardElement;

        if (SITE === 'lichess') {
            const wraps = document.querySelectorAll('.cg-wrap');
            let bestWrap = null, maxSize = 0;
            wraps.forEach(w => {
                const r = w.getBoundingClientRect();
                if (r.width * r.height > maxSize && r.width > 100) { maxSize = r.width * r.height; bestWrap = w; }
            });
            if (!bestWrap) return T.boardElement = null;
            return T.boardElement = bestWrap.querySelector('.cg-board') || bestWrap;
        }

        // preferred: custom elements (most live games)
        const preciseBoards = document.querySelectorAll('chess-board, wc-chess-board');
        if (preciseBoards.length > 0) {
            let best = null, maxSize = 0;
            preciseBoards.forEach(b => {
                const r = b.getBoundingClientRect();
                if (r.width * r.height > maxSize && r.width > 100) { maxSize = r.width * r.height; best = b; }
            });
            if (best) return T.boardElement = best;
        }

        // fallback: generic selectors (older pages, analysis board)
        const boards = document.querySelectorAll('#board-layout-chessboard, .board, #board');
        let mainBoard = null, maxSize = 0;
        boards.forEach(b => {
            const rect = b.getBoundingClientRect();
            const size = rect.width * rect.height;
            if (size > maxSize && rect.width > 100 && rect.height > 100) { maxSize = size; mainBoard = b; }
        });
        return T.boardElement = mainBoard;
    }

    // lichess orientation from the cg-wrap classes (renderWrap
    // toggles orientation-white/orientation-black on the wrap).
    function lichessOrientation(board) {
        const wrap = board && board.closest ? board.closest('.cg-wrap') : null;
        if (wrap && wrap.classList.contains('orientation-black')) return 'black';
        return 'white';
    }

    // figure out if we're playing white or black.
    function getPlayerColor() {
        const board = findBoard();
        if (!board) return T.playerColor || 'w';
        if (SITE === 'lichess') {
            return T.playerColor = lichessOrientation(board) === 'black' ? 'b' : 'w';
        }
        if (board.classList.contains('flipped')) return T.playerColor = 'b';

        const coords = board.querySelectorAll('.coordinate, .coords, [class*="coordinate"]');
        for (let c of coords) {
            if (c.textContent.trim() === '1') {
                const rect = c.getBoundingClientRect(), boardRect = board.getBoundingClientRect();
                return T.playerColor = (rect.bottom > boardRect.top + 0.75 * boardRect.height) ? 'w' : 'b';
            }
        }
        for (let c of coords) {
            if (c.textContent.trim() === '8') {
                const rect = c.getBoundingClientRect(), boardRect = board.getBoundingClientRect();
                return T.playerColor = (rect.bottom > boardRect.top + 0.75 * boardRect.height) ? 'b' : 'w';
            }
        }
        return T.playerColor || 'w';
    }

    // cached bounding rect — used by the monitor loop.
    // with DOM injection for arrows, this is mainly used for
    // board-exists checks rather than pixel-perfect coordinates.
    function getBoardRect(force) {
        const board = findBoard();
        if (!board) return T.boardCache = null;
        if (!force && T.boardCache && T.boardCache.board === board) return T.boardCache.rect;
        const r = board.getBoundingClientRect();
        const rect = { x: r.left, y: r.top, width: r.width, height: r.height, orientation: getPlayerColor() === 'w' ? 'white' : 'black' };
        return (T.boardCache = { board, rect }).rect;
    }

    // ---- shared FEN finishing: position part, side-to-move guess
    // from highlighted squares ([file, rankIdx] pairs, rankIdx 0 =
    // rank 8), and castling-rights tracking. both site scrapers
    // feed (pos, highlights) into here.
    function finishFen(pos, highlights) {
        T.pieceMap = pos;
        let fen = '';
        for (let r = 0; r < 8; r++) {
            let empty = 0;
            for (let f = 0; f < 8; f++) {
                if (pos[r * 8 + f]) { if (empty) { fen += empty; empty = 0; } fen += pos[r * 8 + f]; } else empty++;
            }
            if (empty) fen += empty;
            if (r < 7) fen += '/';
        }

        // guess side to move from highlighted squares: if a white
        // piece sits on one, white just moved, so it's black's turn.
        let turn = 'w';
        if (fen !== 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR') {
            let hasHL = false, isWhite = false;
            (highlights || []).forEach(hl => {
                const pc = pos[hl.rankIdx * 8 + hl.file];
                if (pc) { hasHL = true; if (pc === pc.toUpperCase()) isWhite = true; }
            });
            if (hasHL) turn = isWhite ? 'b' : 'w';
        }

        // track castling rights by detecting when king/rook leave
        // their starting squares. once moved, castling is permanently
        // disabled for that side (even if the piece returns).
        // flags are reset on new game detection in content.js.
        if (pos[60] !== 'K') T.castleWhiteKingMoved = true;
        if (pos[4] !== 'k') T.castleBlackKingMoved = true;
        if (pos[56] !== 'R') T.castleWhiteRookAMoved = true;
        if (pos[63] !== 'R') T.castleWhiteRookHMoved = true;
        if (pos[0] !== 'r') T.castleBlackRookAMoved = true;
        if (pos[7] !== 'r') T.castleBlackRookHMoved = true;

        let castling = '';
        if (pos[60] === 'K' && pos[63] === 'R' && !T.castleWhiteKingMoved && !T.castleWhiteRookHMoved) castling += 'K';
        if (pos[60] === 'K' && pos[56] === 'R' && !T.castleWhiteKingMoved && !T.castleWhiteRookAMoved) castling += 'Q';
        if (pos[4] === 'k' && pos[7] === 'r' && !T.castleBlackKingMoved && !T.castleBlackRookHMoved) castling += 'k';
        if (pos[4] === 'k' && pos[0] === 'r' && !T.castleBlackKingMoved && !T.castleBlackRookHMoved) castling += 'q';
        if (!castling) castling = '-';

        return `${fen} ${turn} ${castling} - 0 1`;
    }

    // chess.com scrape: `.piece.wk.square-51` elements, square-XY
    // encodes file (X) and rank (Y) as 1-indexed.
    function scrapeChessCom(board) {
        const pos = new Array(64).fill(null);
        board.querySelectorAll('.piece').forEach(p => {
            const cls = Array.from(p.classList);
            let color = cls.some(c => c.startsWith('w') && c.length === 2) ? 'w' : 'b';
            if (cls.includes('white')) color = 'w';
            if (cls.includes('black')) color = 'b';

            let type = 'p';
            if (cls.some(c => c.includes('knight') || c.includes('bn') || c.includes('wn'))) type = 'n';
            else if (cls.some(c => c.includes('bishop') || c.includes('bb') || c.includes('wb'))) type = 'b';
            else if (cls.some(c => c.includes('rook') || c.includes('br') || c.includes('wr'))) type = 'r';
            else if (cls.some(c => c.includes('queen') || c.includes('bq') || c.includes('wq'))) type = 'q';
            else if (cls.some(c => c.includes('king') || c.includes('bk') || c.includes('wk'))) type = 'k';

            const sq = cls.find(c => c.match(/square-\d+/));
            if (sq) {
                const m = sq.match(/\d+/);
                if (m && m[0].length >= 2) {
                    const file = parseInt(m[0][0]) - 1, rank = 8 - parseInt(m[0][1]);
                    const idx = rank * 8 + file;
                    if (idx >= 0 && idx < 64) pos[idx] = color === 'w' ? type.toUpperCase() : type;
                }
            }
        });

        const highlights = [];
        document.querySelectorAll('.highlight').forEach(h => {
            const sq = Array.from(h.classList).find(c => c.match(/square-\d+/));
            if (sq) {
                const m = sq.match(/\d+/);
                if (m && m[0].length >= 2) {
                    highlights.push({ file: parseInt(m[0][0]) - 1, rankIdx: 8 - parseInt(m[0][1]) });
                }
            }
        });
        return { pos, highlights };
    }

    // lichess square of a chessground element: prefer the cgKey
    // expando when readable, else derive from its pixel transform.
    // display coords (col,row from top-left) -> board file/rankIdx
    // (rankIdx 0 = rank 8) by orientation.
    function lichessSquareOf(el, boardRect, orient) {
        if (el.cgKey && /^[a-h][1-8]$/.test(el.cgKey)) {
            return { file: el.cgKey.charCodeAt(0) - 97, rankIdx: 8 - (el.cgKey.charCodeAt(1) - 48) };
        }
        const m = (el.style && el.style.transform || '').match(/translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/);
        if (!m || !boardRect || boardRect.width < 8) return null;
        const col = Math.round(parseFloat(m[1]) / (boardRect.width / 8));
        const row = Math.round(parseFloat(m[2]) / (boardRect.height / 8));
        if (col < 0 || col > 7 || row < 0 || row > 7) return null;
        return orient === 'white'
            ? { file: col, rankIdx: row }
            : { file: 7 - col, rankIdx: 7 - row };
    }

    // lichess scrape: `<piece class="white king">` elements inside
    // cg-board with pixel transforms. fading (captured, animating
    // out) and ghost pieces are skipped.
    function scrapeLichess(board) {
        const pos = new Array(64).fill(null);
        const boardRect = board.getBoundingClientRect();
        const orient = lichessOrientation(board);
        const roleLetter = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };
        board.querySelectorAll('piece').forEach(p => {
            if (p.classList.contains('fading') || p.classList.contains('ghost')) return;
            const color = p.classList.contains('white') ? 'w' : 'b';
            const role = Object.keys(roleLetter).find(r => p.classList.contains(r));
            if (!role) return;
            const sq = lichessSquareOf(p, boardRect, orient);
            if (!sq) return;
            const type = roleLetter[role];
            pos[sq.rankIdx * 8 + sq.file] = color === 'w' ? type.toUpperCase() : type;
        });

        const highlights = [];
        board.querySelectorAll('square.last-move').forEach(s => {
            if (s.style && s.style.display === 'none') return;
            const sq = lichessSquareOf(s, boardRect, orient);
            if (sq) highlights.push(sq);
        });
        return { pos, highlights };
    }

    // scrape piece positions from the DOM and build a FEN string.
    function getFen() {
        try {
            const board = findBoard();
            if (!board) return null;
            const { pos, highlights } = SITE === 'lichess' ? scrapeLichess(board) : scrapeChessCom(board);
            return finishFen(pos, highlights);
        } catch (err) {
            console.error('[Susanoo] getFen error', err);
            return null;
        }
    }

    // find the DOM element of the piece on `sq` (autoplay fallback
    // path). chess.com: `.piece.square-XY`; lichess: the <piece>
    // whose resolved square matches.
    function pieceElAt(board, sq) {
        if (!board || !sq || sq.length < 2) return null;
        if (SITE === 'lichess') {
            const boardRect = board.getBoundingClientRect();
            const orient = lichessOrientation(board);
            const want = { file: 'abcdefgh'.indexOf(sq[0]), rankIdx: 8 - parseInt(sq[1], 10) };
            let hit = null;
            board.querySelectorAll('piece').forEach(p => {
                if (hit || p.classList.contains('fading') || p.classList.contains('ghost')) return;
                const s = lichessSquareOf(p, boardRect, orient);
                if (s && s.file === want.file && s.rankIdx === want.rankIdx) hit = p;
            });
            return hit;
        }
        const file = 'abcdefgh'.indexOf(sq[0]) + 1;
        if (file < 1) return null;
        return board.querySelector(`.piece.square-${file}${sq[1]}`);
    }

    // convert algebraic notation (e.g. 'e4') to screen pixel coords.
    // returns {x, y, w, h} where x,y is top-left of the square.
    // accounts for board orientation (white/black at bottom).
    function sq2px(sq, rect) {
        if (!sq || sq.length < 2 || !rect) return null;
        const file = 'abcdefgh'.indexOf(sq[0]), rank = parseInt(sq[1]) - 1;
        if (file < 0 || rank < 0 || file > 7 || rank > 7) return null;
        const w = rect.width / 8, h = rect.height / 8;
        let x, y;
        if (rect.orientation === 'white') { x = rect.x + file * w; y = rect.y + (7 - rank) * h; }
        else { x = rect.x + (7 - file) * w; y = rect.y + rank * h; }
        return { x, y, w, h };
    }

    window.SusanooBoard = { findBoard, getPlayerColor, getBoardRect, getFen, sq2px, pieceElAt, site: SITE };
})();
