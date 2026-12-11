// ============================================================
// susanoo :: opening book (London / Sicilian preset)
//
// a small, target-based opening preset:
//   - as White: play the London System setup in priority order
//     (d4, Bf4, Nf3, e3, Bd3/Bxe2, Nd2, c3, Qc2, O-O)
//   - as Black: answer 1.e4 with the Sicilian (c5, cxd4 if offered,
//     d6, Nf6, Nc6, e6, Be7, O-O)
//
// targets are (from,to) pairs matched against fully legal moves
// (pins, blocks and castling legality included), so any reply
// from the opponent simply skips targets that are no longer
// legal or already occupied by our own piece. when no target is
// legal — or after 12 of our turns — the engine takes over again.
//
// decide() is called by engine.js on every bestmove and its
// result overrides the engine/style/blunder pick for that turn.
// gated by T.openingBook (widget switch, persisted, default on).
// ============================================================

(function () {
    const T = window.SusanooState;

    const FILES = 'abcdefgh';
    const KNIGHT_D = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
    const KING_D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const DIAG_D = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
    const ORTHO_D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const START_BOARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

    const WHITE_TARGETS = [
        ['d2', 'd4'], ['c1', 'f4'], ['g1', 'f3'], ['e2', 'e3'],
        ['f1', 'd3'], ['f1', 'e2'], ['b1', 'd2'], ['c2', 'c3'],
        ['d1', 'c2'], ['e1', 'g1']
    ];
    const BLACK_TARGETS = [
        ['c7', 'c5'], ['c5', 'd4'], ['d7', 'd6'], ['g8', 'f6'],
        ['b8', 'c6'], ['e7', 'e6'], ['f8', 'e7'], ['e8', 'g8']
    ];

    const MAX_BOOK_TURNS = 12;

    // per-game book state (reset on the starting position / new game)
    let sicilianActive = false;
    let ourTurns = 0;
    let cache = null; // { fen, result } — decide() runs once per position

    function reset() {
        sicilianActive = false;
        ourTurns = 0;
        cache = null;
    }

    // ---------- FEN / board helpers (y=0 is rank 8, y=7 is rank 1) ----------

    function parseFen(fen) {
        const parts = String(fen || '').split(/\s+/);
        const rows = (parts[0] || '').split('/');
        if (rows.length !== 8) return null;
        const board = new Array(64).fill(null);
        rows.forEach((row, y) => {
            let x = 0;
            for (const ch of row) {
                if (ch >= '1' && ch <= '8') { x += parseInt(ch, 10); }
                else if (x < 8) { board[y * 8 + x] = ch; x++; }
            }
        });
        return {
            board,
            turn: parts[1] === 'b' ? 'b' : 'w',
            castling: parts[2] || '-',
            ep: parts[3] || '-'
        };
    }

    const at = (b, x, y) => (x < 0 || x > 7 || y < 0 || y > 7) ? undefined : b[y * 8 + x];
    const isWhitePc = (pc) => !!pc && pc === pc.toUpperCase();
    const sqXY = (sq) => ({ x: FILES.indexOf(sq[0]), y: 8 - parseInt(sq[1], 10) });
    const xySq = (x, y) => FILES[x] + (8 - y);

    function isAttacked(b, tx, ty, byWhite) {
        // pawns: a white pawn attacks from one rank below the target
        const pawnY = byWhite ? ty + 1 : ty - 1;
        for (const dx of [-1, 1]) {
            if (at(b, tx + dx, pawnY) === (byWhite ? 'P' : 'p')) return true;
        }
        for (const [dx, dy] of KNIGHT_D) {
            if (at(b, tx + dx, ty + dy) === (byWhite ? 'N' : 'n')) return true;
        }
        for (const [dx, dy] of KING_D) {
            if (at(b, tx + dx, ty + dy) === (byWhite ? 'K' : 'k')) return true;
        }
        const rayHit = (dirs, types) => {
            for (const [dx, dy] of dirs) {
                let x = tx + dx, y = ty + dy;
                while (x >= 0 && x <= 7 && y >= 0 && y <= 7) {
                    const pc = b[y * 8 + x];
                    if (pc) {
                        if (isWhitePc(pc) === byWhite && types.includes(pc.toLowerCase())) return true;
                        break;
                    }
                    x += dx; y += dy;
                }
            }
            return false;
        };
        return rayHit(DIAG_D, 'bq') || rayHit(ORTHO_D, 'rq');
    }

    function kingPos(b, white) {
        const k = white ? 'K' : 'k';
        for (let i = 0; i < 64; i++) if (b[i] === k) return { x: i % 8, y: Math.floor(i / 8) };
        return null;
    }

    function applyMove(b, m) {
        const nb = b.slice();
        const piece = nb[m.from.y * 8 + m.from.x];
        nb[m.from.y * 8 + m.from.x] = null;
        // en passant capture removes the pawn beside the destination
        if (piece && piece.toLowerCase() === 'p' && m.to.x !== m.from.x && !nb[m.to.y * 8 + m.to.x]) {
            nb[m.from.y * 8 + m.to.x] = null;
        }
        nb[m.to.y * 8 + m.to.x] = m.promo ? (isWhitePc(piece) ? m.promo.toUpperCase() : m.promo) : piece;
        // castling: rook follows the king
        if (piece && piece.toLowerCase() === 'k' && Math.abs(m.to.x - m.from.x) === 2) {
            const y = m.from.y;
            if (m.to.x === 6) { nb[y * 8 + 5] = nb[y * 8 + 7]; nb[y * 8 + 7] = null; }
            if (m.to.x === 2) { nb[y * 8 + 3] = nb[y * 8 + 0]; nb[y * 8 + 0] = null; }
        }
        return nb;
    }

    function pseudoMoves(pos) {
        const { board: b, turn, castling, ep } = pos;
        const white = turn === 'w';
        const moves = [];
        const push = (from, to, promo) => moves.push({ from, to, promo: promo || '', uci: xySq(from.x, from.y) + xySq(to.x, to.y) + (promo || '') });

        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
            const pc = b[y * 8 + x];
            if (!pc || isWhitePc(pc) !== white) continue;
            const type = pc.toLowerCase();
            const from = { x, y };

            if (type === 'p') {
                const dir = white ? -1 : 1;
                const startY = white ? 6 : 1;
                const promoY = white ? 0 : 7;
                const oneY = y + dir;
                if (at(b, x, oneY) === null) {
                    if (oneY === promoY) { for (const p of ['q', 'r', 'b', 'n']) push(from, { x, y: oneY }, p); }
                    else push(from, { x, y: oneY });
                    const twoY = y + dir * 2;
                    if (y === startY && at(b, x, twoY) === null) push(from, { x, y: twoY });
                }
                for (const dx of [-1, 1]) {
                    const tx = x + dx, ty = y + dir;
                    const target = at(b, tx, ty);
                    const isEp = ep !== '-' && xySq(tx, ty) === ep;
                    if (target === undefined) continue;
                    if ((target && isWhitePc(target) !== white) || isEp) {
                        if (ty === promoY) { for (const p of ['q', 'r', 'b', 'n']) push(from, { x: tx, y: ty }, p); }
                        else push(from, { x: tx, y: ty });
                    }
                }
            } else if (type === 'n' || type === 'k') {
                for (const [dx, dy] of (type === 'n' ? KNIGHT_D : KING_D)) {
                    const tx = x + dx, ty = y + dy;
                    const target = at(b, tx, ty);
                    if (target === undefined) continue;
                    if (!target || isWhitePc(target) !== white) push(from, { x: tx, y: ty });
                }
                if (type === 'k') {
                    if (white && x === 4 && y === 7) {
                        if (castling.includes('K') && !at(b, 5, 7) && !at(b, 6, 7) && b[7 * 8 + 7] === 'R' &&
                            !isAttacked(b, 4, 7, false) && !isAttacked(b, 5, 7, false) && !isAttacked(b, 6, 7, false)) {
                            push(from, { x: 6, y: 7 });
                        }
                        if (castling.includes('Q') && !at(b, 3, 7) && !at(b, 2, 7) && !at(b, 1, 7) && b[7 * 8 + 0] === 'R' &&
                            !isAttacked(b, 4, 7, false) && !isAttacked(b, 3, 7, false) && !isAttacked(b, 2, 7, false)) {
                            push(from, { x: 2, y: 7 });
                        }
                    }
                    if (!white && x === 4 && y === 0) {
                        if (castling.includes('k') && !at(b, 5, 0) && !at(b, 6, 0) && b[0 * 8 + 7] === 'r' &&
                            !isAttacked(b, 4, 0, true) && !isAttacked(b, 5, 0, true) && !isAttacked(b, 6, 0, true)) {
                            push(from, { x: 6, y: 0 });
                        }
                        if (castling.includes('q') && !at(b, 3, 0) && !at(b, 2, 0) && !at(b, 1, 0) && b[0 * 8 + 0] === 'r' &&
                            !isAttacked(b, 4, 0, true) && !isAttacked(b, 3, 0, true) && !isAttacked(b, 2, 0, true)) {
                            push(from, { x: 2, y: 0 });
                        }
                    }
                }
            } else {
                const dirs = type === 'b' ? DIAG_D : type === 'r' ? ORTHO_D : [...DIAG_D, ...ORTHO_D];
                for (const [dx, dy] of dirs) {
                    let tx = x + dx, ty = y + dy;
                    while (tx >= 0 && tx <= 7 && ty >= 0 && ty <= 7) {
                        const target = b[ty * 8 + tx];
                        if (!target) push(from, { x: tx, y: ty });
                        else {
                            if (isWhitePc(target) !== white) push(from, { x: tx, y: ty });
                            break;
                        }
                        tx += dx; ty += dy;
                    }
                }
            }
        }
        return moves;
    }

    function legalMoves(fen) {
        const pos = parseFen(fen);
        if (!pos) return [];
        const white = pos.turn === 'w';
        return pseudoMoves(pos).filter(m => {
            const nb = applyMove(pos.board, m);
            const kp = kingPos(nb, white);
            return kp && !isAttacked(nb, kp.x, kp.y, !white);
        });
    }

    // ---------- opening decisions ----------

    function decide(fen) {
        if (!fen || T.openingBook === false) return null;
        try {
            const pos = parseFen(fen);
            if (!pos) return null;
            if (pos.board.join('') && fen.split(' ')[0] === START_BOARD) reset();
            if (cache && cache.fen === fen) return cache.result;

            ourTurns++;
            let result = null;

            if (ourTurns <= MAX_BOOK_TURNS) {
                let targets = null;
                if (pos.turn === 'w') {
                    targets = WHITE_TARGETS;
                } else {
                    // Sicilian only triggers against 1.e4 (white pawn on e4);
                    // once triggered it stays active for this game
                    if (!sicilianActive) {
                        const e4 = sqXY('e4');
                        if (pos.board[e4.y * 8 + e4.x] === 'P') sicilianActive = true;
                    }
                    if (sicilianActive) targets = BLACK_TARGETS;
                }

                if (targets) {
                    const legal = legalMoves(fen);
                    for (const [fromSq, toSq] of targets) {
                        const hit = legal.find(m => m.uci === fromSq + toSq);
                        if (hit) { result = hit.uci; break; }
                    }
                }
            }

            cache = { fen, result };
            return result;
        } catch (e) {
            console.error('[Susanoo] opening decide error', e);
            return null;
        }
    }

    window.SusanooOpening = {
        decide, reset,
        legalMoves: (fen) => legalMoves(fen).map(m => m.uci)
    };
})();
