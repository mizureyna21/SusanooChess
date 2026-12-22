// ============================================================
// susanoo :: auto play
// ============================================================
// when T.autoPlay is ON, the recommended move for the current
// position is played for the user, so the user does not move
// the mouse. primary path: trusted mouse input via the
// background service worker (chrome.debugger /
// Input.dispatchMouseEvent) — synthetic dispatchEvent input
// only gets as far as selecting a piece on chess.com. fallback:
// synthetic click/drag events, in case the debugger attach
// is unavailable (e.g. DevTools already open on the tab).
//
// safety rules (all enforced here):
//   - play only the move computed for the exact current FEN
//     (T.recommendedFen must equal T.currentFen) — never a stale move
//   - one execution per position (locked by FEN)
//   - abort if the position changes, the toggle goes off, or the
//     user grabs the mouse mid-flight
//   - verify the FEN actually changed afterwards; on failure,
//     turn auto play OFF instead of retrying in a loop
// ============================================================

(function () {
    const T = window.SusanooState;
    const B = window.SusanooBoard;

    const DEFAULT_DELAY_MS = 600; // settle delay before playing, if unset
    const VERIFY_MS = 2500;       // how long to wait for the FEN to change

    // the delay before a move is played. with humanize on, the
    // engine's per-position think time replaces the fixed stepper
    // (it runs parallel to the arrow reveal, not on top of it);
    // otherwise the user-configured fixed delay applies. under a
    // bullet time-control preset (1+0 / 2+1) the result is capped
    // at 150ms either way — sitting on the full stepper delay when
    // the clock is bleeding loses games on time.
    function delayMs() {
        let ms;
        if (T.humanize && Number.isFinite(Number(T.humanThinkMs)) && Number(T.humanThinkMs) > 0) {
            ms = Math.max(0, Math.min(5000, Number(T.humanThinkMs)));
        } else {
            const v = Number(T.autoPlayDelay);
            ms = Number.isFinite(v) ? Math.max(0, Math.min(5000, v)) : DEFAULT_DELAY_MS;
        }
        const presets = window.SusanooEngine && window.SusanooEngine.TIME_PRESETS;
        const preset = presets && presets[T.timePreset];
        if (preset && preset.movetime && preset.movetime <= 1000) ms = Math.min(ms, 150);
        return ms;
    }

    let generation = 0;         // bumped by cancel() to abort pending work
    let scheduledFen = null;    // fen with a play already queued
    let busyFen = null;         // fen currently being executed
    let userDown = false;       // real (trusted) pointer is down
    let cdpReady = false;       // debugger attached via the background worker

    // only trusted events count as user interaction — our own synthetic
    // events have isTrusted=false and must not block ourselves.
    window.addEventListener('pointerdown', (e) => { if (e.isTrusted) userDown = true; }, true);
    window.addEventListener('pointerup', (e) => { if (e.isTrusted) userDown = false; }, true);
    window.addEventListener('pointercancel', () => { userDown = false; }, true);

    function wait(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    function alive(gen, fen) {
        return gen === generation && (!fen || T.currentFen === fen);
    }

    // abort anything queued or in-flight for the previous position.
    function cancel() {
        generation++;
        scheduledFen = null;
    }

    function sendRuntime(msg) {
        return new Promise((resolve) => {
            if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
                return resolve(null);
            }
            try {
                chrome.runtime.sendMessage(msg, (resp) => {
                    if (chrome.runtime.lastError) return resolve(null);
                    resolve(resp || null);
                });
            } catch (e) {
                resolve(null);
            }
        });
    }

    // attach the debugger (via background). first attach shows
    // Chrome's debugging banner, which shifts the page layout —
    // wait briefly so board coordinates measured afterwards are
    // taken from the settled layout.
    async function ensureDebugger() {
        if (cdpReady) return true;
        const resp = await sendRuntime({ type: 'SUSANOO_AUTOPLAY_ATTACH' });
        if (resp && resp.ok) {
            cdpReady = true;
            await wait(300);
            return true;
        }
        return false;
    }

    // send one trusted mouse sequence through the background worker.
    // steps: [{ type:'move'|'press'|'release', x, y, button?, delay? }]
    async function trustedSequence(steps) {
        if (!(await ensureDebugger())) return false;
        const resp = await sendRuntime({ type: 'SUSANOO_AUTOPLAY_SEQUENCE', steps });
        return !!(resp && resp.ok);
    }

    window.addEventListener('pagehide', () => {
        if (cdpReady) {
            cdpReady = false;
            sendRuntime({ type: 'SUSANOO_AUTOPLAY_DETACH' });
        }
    });

    function setEnabled(on) {
        T.autoPlay = !!on;
        if (!on) {
            cancel();
            if (cdpReady) {
                cdpReady = false;
                sendRuntime({ type: 'SUSANOO_AUTOPLAY_DETACH' });
            }
        } else {
            // attach now (not on the first move) so the banner/layout
            // settles long before any coordinates are measured
            ensureDebugger();
        }
    }

    // a played move did not register — stop instead of looping.
    function fail(gen, fen) {
        if (gen !== generation) return;
        console.warn('[Susanoo] auto play: move did not register, turning auto play off');
        T.autoPlay = false;
        cancel();
        if (window.SusanooWidget && window.SusanooWidget.setAutoPlay) {
            window.SusanooWidget.setAutoPlay(false, 'AUTOPLAY: MOVE FAILED — OFF');
        } else if (window.SusanooWidget && window.SusanooWidget.showStatusNotification) {
            window.SusanooWidget.showStatusNotification('AUTOPLAY: MOVE FAILED — OFF');
        }
        scheduledFen = null;
    }

    function fire(el, type, x, y) {
        if (!el) return;
        const common = {
            bubbles: true, cancelable: true, view: window,
            clientX: x, clientY: y, button: 0,
            buttons: (type.includes('down') || type.includes('move')) ? 1 : 0,
            detail: type === 'click' ? 1 : 0
        };
        let ev;
        if (type.startsWith('pointer') && typeof PointerEvent === 'function') {
            ev = new PointerEvent(type, { ...common, pointerId: 1, isPrimary: true, pointerType: 'mouse' });
        } else {
            ev = new MouseEvent(type.replace('pointer', 'mouse'), common);
        }
        el.dispatchEvent(ev);
    }

    function squareCenter(sq, rect) {
        const box = B.sq2px(sq, rect);
        if (!box) return null;
        return { x: box.x + box.w / 2, y: box.y + box.h / 2 };
    }

    function pieceEl(board, sq) {
        // site-aware lookup lives in board.js (chess.com square
        // classes vs lichess chessground elements)
        if (B.pieceElAt) return B.pieceElAt(board, sq);
        const file = 'abcdefgh'.indexOf(sq[0]) + 1;
        if (file < 1) return null;
        return board.querySelector(`.piece.square-${file}${sq[1]}`);
    }

    function elementAt(board, x, y) {
        const el = document.elementFromPoint(x, y);
        return (el && board.contains(el)) ? el : board;
    }

    function clickAt(el, x, y) {
        if (!el) return;
        fire(el, 'pointerdown', x, y);
        fire(el, 'mousedown', x, y);
        fire(el, 'pointerup', x, y);
        fire(el, 'mouseup', x, y);
        fire(el, 'click', x, y);
    }

    function clickEl(el) {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        clickAt(el, r.left + r.width / 2, r.top + r.height / 2);
    }

    // a lone click event, with no pointer/mouse down-up around it: some
    // boards treat a full down-up as drag start/end and ignore the click.
    function clickOnly(el, x, y) {
        if (el) fire(el, 'click', x, y);
    }

    // mouse-only click (down/up/click, no pointer events)
    function clickMouseOnly(el, x, y) {
        if (!el) return;
        fire(el, 'mousedown', x, y);
        fire(el, 'mouseup', x, y);
        fire(el, 'click', x, y);
    }

    // click an element by its center: trusted CDP input first,
    // synthetic click sequence as fallback.
    async function clickElement(el) {
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return false;
        const x = Math.round(r.left + r.width / 2), y = Math.round(r.top + r.height / 2);
        const ok = await trustedSequence([
            { type: 'move', x, y },
            { type: 'press', x, y },
            { type: 'release', x, y }
        ]);
        if (!ok) clickEl(el);
        return true;
    }

    // find the promotion piece to click, or null while the picker is not up.
    // puzzle mode's picker does not always use game-style .piece.wq
    // elements — choices can be buttons/imgs identified by alt text,
    // image src, data attributes, or a single-letter label — so the
    // matcher looks at all of those, and candidates are ranked by
    // distance to where this promotion choice is expected to appear
    // (the picker stacks Q,R,B,N starting at the destination square).
    function findPromotionPiece(promo, moverWhite, toSq, rect) {
        const color = moverWhite ? 'w' : 'b';
        const token = color + promo; // e.g. 'wq'
        const names = { q: 'queen', r: 'rook', b: 'bishop', n: 'knight' };
        const name = names[promo] || '';

        const matches = (el) => {
            const cls = el.classList ? Array.from(el.classList) : [];
            const ds = el.dataset || {};
            const dataVals = [ds.piece, ds.promotion, ds.pieceType, ds.piece_type, ds.promote, ds.value, ds.type]
                .filter(Boolean).map(v => String(v).toLowerCase());
            const attrs = ['aria-label', 'alt', 'title', 'src']
                .map(a => el.getAttribute ? (el.getAttribute(a) || '') : '').join(' ');
            const text = ((el.textContent || '').trim().toLowerCase());
            const hay = (dataVals.join(' ') + ' ' + cls.join(' ') + ' ' + attrs + ' ' +
                         (text.length <= 24 ? text : '')).toLowerCase();
            return cls.includes(token) ||
                   dataVals.some(v => v === token || v === promo || v === name) ||
                   (name && hay.includes(name)) ||
                   hay.includes('/' + token + '.') || hay.includes(token + '.png') ||
                   text === promo;
        };
        const visible = (el) => {
            const r = el.getBoundingClientRect();
            return r.width > 4 && r.height > 4;
        };

        // expected picker position for this piece (stack starts at dest)
        const order = ['q', 'r', 'b', 'n'];
        const idx = Math.max(0, order.indexOf(promo));
        const destRank = parseInt(toSq[1], 10);
        const expectSq = toSq[0] + (moverWhite ? destRank - idx : destRank + idx);
        const expectC = rect ? squareCenter(expectSq, rect) : null;
        const nearest = (pool) => {
            const hits = pool.filter(el => visible(el) && matches(el));
            if (!hits.length) return null;
            if (!expectC) return hits[0];
            hits.sort((a, b) => {
                const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
                const da = Math.hypot(ra.left + ra.width / 2 - expectC.x, ra.top + ra.height / 2 - expectC.y);
                const db = Math.hypot(rb.left + rb.width / 2 - expectC.x, rb.top + rb.height / 2 - expectC.y);
                return da - db;
            });
            return hits[0];
        };

        // preferred: inside a promotion/dialog/picker container
        const containers = document.querySelectorAll(
            '[class*="promotion"], [class*="promot"], [id*="promotion"], [class*="picker"], [class*="overlay"], [role="dialog"]');
        for (const c of containers) {
            if (!visible(c)) continue;
            const hit = nearest([c, ...c.querySelectorAll('*')]);
            if (hit) return hit;
        }

        // fallback: any matching element in the destination file column,
        // within picker-stack distance of the destination square
        if (rect) {
            const board = B.findBoard();
            const destBox = B.sq2px(toSq, rect);
            if (board && destBox) {
                const pool = Array.from(board.querySelectorAll('*')).filter(el => {
                    if (!visible(el)) return false;
                    const r = el.getBoundingClientRect();
                    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
                    const inColumn = cx >= destBox.x - 2 && cx <= destBox.x + destBox.w + 2;
                    const nearDest = Math.abs(cy - (destBox.y + destBox.h / 2)) <= destBox.h * 3.6;
                    return inColumn && nearDest;
                });
                const hit = nearest(pool);
                if (hit) return hit;
            }
        }
        return null;
    }

    // returns true when a promotion choice was clicked. note: only the
    // generation is checked, not the FEN — the pawn reaching the last
    // rank already changes the scraped FEN before the picker is chosen.
    async function handlePromotion(promo, from, to, rect, gen, board) {
        const moverWhite = from[1] === '7';
        for (let i = 0; i < 8; i++) {
            if (gen !== generation) return false;
            const el = findPromotionPiece(promo, moverWhite, to, rect);
            if (el) { await clickElement(el); return true; }
            await wait(150);
        }
        // no picker element identified: the picker stacks its choices
        // starting at the destination square (Q,R,B,N away from the
        // promotion rank), so trusted-click the expected square for
        // this piece — then look once more in case that click merely
        // opened the picker. (synthetic clicks are not accepted here,
        // which is why this fallback is trusted input, not clickAt.)
        if (gen === generation) {
            const order = ['q', 'r', 'b', 'n'];
            const idx = Math.max(0, order.indexOf(promo));
            const destRank = parseInt(to[1], 10);
            const expectSq = to[0] + (moverWhite ? destRank - idx : destRank + idx);
            const c = squareCenter(expectSq, rect);
            if (c) {
                const cx = Math.round(c.x), cy = Math.round(c.y);
                const ok = await trustedSequence([
                    { type: 'move', x: cx, y: cy },
                    { type: 'press', x: cx, y: cy },
                    { type: 'release', x: cx, y: cy }
                ]);
                if (!ok) clickAt(elementAt(board, c.x, c.y), c.x, c.y);
                for (let i = 0; i < 4; i++) {
                    await wait(150);
                    if (gen !== generation) return false;
                    const el2 = findPromotionPiece(promo, moverWhite, to, rect);
                    if (el2) { await clickElement(el2); return true; }
                }
                // a trusted click was dispatched at the expected choice
                // square; the caller's FEN verification confirms the result
                return true;
            }
        }
        return false;
    }

    // play one UCI move on the board. attempts, in order (each is
    // abandoned as soon as the FEN shows the move registered):
    //   0. trusted input via CDP (background worker): real
    //      click-click, then real drag. synthetic dispatchEvent
    //      input only selects a piece on chess.com, so genuine
    //      input goes first when the debugger is available.
    //   1. click only — a lone click event on the piece, then the
    //      destination. no down/up, so nothing can start a drag that
    //      then cancels the selection.
    //   2. mouse click-click — mousedown/mouseup/click sequences.
    //   3. drag — pointer down on the piece, then every move/up sent
    //      to the grabbed piece element itself (with destination
    //      coordinates), mimicking pointer capture retargeting. if
    //      the drop still does not register, a pointercancel on the
    //      piece puts it back instead of leaving it stuck to the
    //      user's cursor.
    // returns false only when aborted (toggle off / position changed)
    // or a promotion could not be completed; whether the move
    // registered is verified by the caller via the FEN.
    async function execute(move, fen, gen) {
        if (!move || move.length < 4) return false;
        const from = move.substring(0, 2), to = move.substring(2, 4), promo = (move[4] || '').toLowerCase();
        const board = B.findBoard();
        if (!board) return false;
        // attach first: the debugging banner shifts the page layout,
        // so coordinates must be measured after it has settled
        const trustedReady = await ensureDebugger();
        const rect = B.getBoardRect(true);
        if (!rect || rect.width < 100) return false;

        const fp = squareCenter(from, rect), tp = squareCenter(to, rect);
        if (!fp || !tp) return false;

        const hasMoved = () => !!fen && T.currentFen !== fen;
        const aborted = () => gen !== generation;
        const promotionDone = () => {
            if (!promo || !T.pieceMap) return false;
            const fi = 'abcdefgh'.indexOf(to[0]), ri = 8 - parseInt(to[1], 10);
            if (fi < 0 || ri < 0 || ri > 7) return false;
            const pc = T.pieceMap[ri * 8 + fi];
            return !!pc && pc.toLowerCase() === promo;
        };

        // after an attempt: 'done' | 'abort' | 'fail' | 'continue'
        async function afterAttempt() {
            await wait(400);
            if (aborted()) return 'abort';
            if (promo) {
                // auto-promote settings (game/analysis) may already have
                // turned the pawn into the right piece — do not poke the
                // new piece with extra clicks in that case
                if (promotionDone()) return 'done';
                const clicked = await handlePromotion(promo, from, to, rect, gen, board);
                if (clicked) return 'done';
                if (aborted()) return 'abort';
                if (promotionDone()) return 'done';
                return hasMoved() ? 'fail' : 'continue';
            }
            return hasMoved() ? 'done' : 'continue';
        }

        let r;

        // trusted attempts (real input via CDP): click-click, then drag
        if (trustedReady) {
            const clicked = await trustedSequence([
                { type: 'move', x: Math.round(fp.x), y: Math.round(fp.y) },
                { type: 'press', x: Math.round(fp.x), y: Math.round(fp.y) },
                { type: 'release', x: Math.round(fp.x), y: Math.round(fp.y) },
                { type: 'move', x: Math.round(tp.x), y: Math.round(tp.y) },
                { type: 'press', x: Math.round(tp.x), y: Math.round(tp.y) },
                { type: 'release', x: Math.round(tp.x), y: Math.round(tp.y) }
            ]);
            if (clicked) {
                r = await afterAttempt();
                if (r === 'done') return true;
                if (r !== 'continue') return false;
            }
            if (!aborted() && !hasMoved()) {
                const dragSteps = [
                    { type: 'move', x: Math.round(fp.x), y: Math.round(fp.y) },
                    { type: 'press', x: Math.round(fp.x), y: Math.round(fp.y) }
                ];
                for (let i = 1; i <= 5; i++) {
                    dragSteps.push({
                        type: 'move', button: 'left', delay: i === 1 ? 150 : 50,
                        x: Math.round(fp.x + (tp.x - fp.x) * (i / 5)),
                        y: Math.round(fp.y + (tp.y - fp.y) * (i / 5))
                    });
                }
                dragSteps.push({ type: 'release', x: Math.round(tp.x), y: Math.round(tp.y), delay: 150 });
                const dragged = await trustedSequence(dragSteps);
                if (dragged) {
                    r = await afterAttempt();
                    if (r === 'done') return true;
                    if (r !== 'continue') return false;
                }
            }
        }

        // attempt 1: click only (re-resolve the piece element for each
        // attempt — selection re-renders can replace the nodes)
        clickOnly(pieceEl(board, from) || elementAt(board, fp.x, fp.y), fp.x, fp.y);
        await wait(120);
        if (aborted()) return false;
        if (hasMoved()) return !promo;
        clickOnly(elementAt(board, tp.x, tp.y), tp.x, tp.y);
        r = await afterAttempt();
        if (r === 'done') return true;
        if (r !== 'continue') return false;

        // attempt 2: mouse click-click, no pointer events
        clickMouseOnly(pieceEl(board, from) || elementAt(board, fp.x, fp.y), fp.x, fp.y);
        await wait(120);
        if (aborted()) return false;
        if (hasMoved()) return !promo;
        clickMouseOnly(elementAt(board, tp.x, tp.y), tp.x, tp.y);
        r = await afterAttempt();
        if (r === 'done') return true;
        if (r !== 'continue') return false;

        // attempt 3: synthetic drag, with every phase dispatched on the grabbed
        // piece element. a captured pointer retargets real move/up
        // events to that element, so move/up on the destination/board
        // may never reach the piece's own drop handler — dispatching
        // on the piece (with destination coordinates) mimics capture.
        const fromEl = pieceEl(board, from) || elementAt(board, fp.x, fp.y);
        fire(fromEl, 'pointerdown', fp.x, fp.y);
        fire(fromEl, 'mousedown', fp.x, fp.y);
        await wait(200);
        if (aborted()) return false;
        if (hasMoved()) return !promo;

        for (let i = 1; i <= 5; i++) {
            const x = fp.x + (tp.x - fp.x) * (i / 5);
            const y = fp.y + (tp.y - fp.y) * (i / 5);
            fire(fromEl, 'pointermove', x, y);
            fire(fromEl, 'mousemove', x, y);
            await wait(50);
            if (aborted()) return false;
            if (hasMoved()) return !promo;
        }

        fire(fromEl, 'pointermove', tp.x, tp.y);
        fire(fromEl, 'mousemove', tp.x, tp.y);
        await wait(150);
        if (aborted()) return false;

        fire(fromEl, 'pointerup', tp.x, tp.y);
        fire(fromEl, 'mouseup', tp.x, tp.y);
        fire(document, 'pointerup', tp.x, tp.y);
        fire(document, 'mouseup', tp.x, tp.y);
        await wait(300);
        if (aborted()) return false;

        if (promo) {
            if (promotionDone()) return true;
            const clicked = await handlePromotion(promo, from, to, rect, gen, board);
            if (clicked) return true;
            if (aborted()) return false;
            if (promotionDone()) return true;
        } else if (hasMoved()) {
            return true;
        }

        // drop did not register: cancel the drag on the piece itself so
        // it snaps back to its square instead of following the cursor.
        // the caller's FEN verification will then fail safe (autoplay off).
        fire(fromEl, 'pointercancel', fp.x, fp.y);
        fire(fromEl, 'pointerup', fp.x, fp.y);
        fire(fromEl, 'mouseup', fp.x, fp.y);
        fire(document, 'pointercancel', tp.x, tp.y);
        fire(document, 'mouseup', fp.x, fp.y);
        await wait(200);
        return true;
    }

    function waitFenChange(fen, gen, timeout) {
        return new Promise((resolve) => {
            const start = Date.now();
            const tick = () => {
                if (gen !== generation) return resolve(false);
                if (T.currentFen && T.currentFen !== fen) return resolve(true);
                if (Date.now() - start > timeout) return resolve(false);
                setTimeout(tick, 120);
            };
            tick();
        });
    }

    async function run(gen, fen, move) {
        if (userDown) return; // user grabbed the mouse; retry on a later poll
        busyFen = fen;
        scheduledFen = null;
        try {
            const dispatched = await execute(move, fen, gen);
            if (gen !== generation) return;
            if (!dispatched) return fail(gen, fen);
            const changed = await waitFenChange(fen, gen, VERIFY_MS);
            if (gen !== generation) return;
            if (!changed) fail(gen, fen);
        } catch (e) {
            console.error('[Susanoo] auto play error', e);
            if (gen === generation) fail(gen, fen);
        } finally {
            if (busyFen === fen) busyFen = null;
        }
    }

    // called by the monitor loop (100ms) while it is our turn.
    function tryPlay() {
        if (!T.autoPlay || T.analyzing || userDown) return;
        const fen = T.currentFen, move = T.recommendedMove;
        if (!fen || !move || T.recommendedFen !== fen) return;
        if (scheduledFen === fen || busyFen === fen) return;

        const turn = fen.split(' ')[1] || 'w';
        const mine = T.myTurnColor || (B.getPlayerColor ? B.getPlayerColor() : null);
        if (mine && turn !== mine) return;

        scheduledFen = fen;
        const gen = generation;
        setTimeout(() => {
            if (!alive(gen, fen) || !T.autoPlay) {
                if (scheduledFen === fen) scheduledFen = null;
                return;
            }
            run(gen, fen, move);
        }, delayMs());
    }

    window.SusanooAutoPlay = {
        tryPlay, cancel, setEnabled, delayMs,
        // direct execution for tests/tools: plays `move` on the current board
        executeMove(move) {
            return execute(move, T.currentFen || null, generation);
        }
    };
})();
