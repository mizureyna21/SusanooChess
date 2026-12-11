// ============================================================
// susanoo :: live move accuracy
// ============================================================
// computes how accurately each side is playing, move by move,
// the same way lichess/chess.com "game review" does.
//
// === THE MATH ===
//
// a move's accuracy comes from the centipawn loss (CPL) between
// the best move and the move actually played, measured from the
// mover's point of view.
//
// we get the two evals we need from the engine:
//   1. bestEval  — eval of the position BEFORE the move (best line)
//   2. nextEval  — eval of the position AFTER the move, from the
//                  opponent's perspective. the played move's value
//                  from the mover's side is simply -nextEval.
//
//   playedCp = -nextEval
//   (if the mover played the best move, nextEval = -bestEval,
//    so playedCp = bestEval and the loss is zero.)
//
// CPL is turned into a win-percentage loss (lichess sigmoid), and
// the win% loss is turned into an accuracy percentage. a perfect
// move scores ~100%, a blunder near 0%.
//
// === FLOW ===
//
// content.js monitor detects a move (fen changed) and calls
// onMove(mover, prevEval) with the engine's best eval of the
// pre-move position. the engine finishes analysing the new
// position and calls onPositionEvaluated(nextEval). we pair the
// two, score the move, and push the running average to the widget.
//
// no accuracy is recorded when either eval is missing (first move
// after page load, engine not ready, mate with no score line).
// ============================================================

(function () {
    const T = window.SusanooState;

    // running totals per side. T.accuracy is the shared object so
    // other modules can read it directly.
    const state = T.accuracy || (T.accuracy = { w: { count: 0, sum: 0 }, b: { count: 0, sum: 0 } });

    // pending move waiting for the post-move eval.
    // { mover: 'w'|'b', bestCp: number }
    let pending = null;

    // convert an engine eval to a signed centipawn value from the
    // mover's perspective. mate scores become ±10000 (ranked by
    // distance so a faster mate scores higher).
    function cpSigned(ev) {
        if (!ev) return 0;
        if (ev.type === 'mate') {
            const n = Math.abs(ev.value);
            return ev.value >= 0 ? (10000 - Math.min(n, 9900)) : (-10000 + Math.min(n, 9900));
        }
        return ev.value || 0;
    }

    // lichess win-probability sigmoid: cp → 0..100 %.
    function winPct(cp) {
        return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
    }

    // lichess accuracy formula: win% loss → accuracy 0..100.
    // a loss of 0 win% ≈ 100% accuracy; larger losses decay fast.
    function accuracyOf(winBefore, winAfter) {
        const loss = winBefore - winAfter;
        if (loss <= 0) return 100;
        const acc = 103.1668 * Math.exp(-0.04354 * loss) - 3.1669;
        return Math.max(0, Math.min(100, acc));
    }

    function record(mover, bestCp, playedCp) {
        const bucket = state[mover];
        if (!bucket) return;
        const acc = accuracyOf(winPct(bestCp), winPct(playedCp));
        bucket.count += 1;
        bucket.sum += acc;
        notify();
    }

    // called by the monitor loop when a move is detected.
    // prevEval = the engine's best eval of the PRE-move position,
    // from the mover's perspective. we hold it until the post-move
    // eval arrives.
    function onMove(mover, prevEval) {
        if (!prevEval || (prevEval.type !== 'cp' && prevEval.type !== 'mate')) {
            pending = null;
            return;
        }
        pending = { mover, bestCp: cpSigned(prevEval) };
    }

    // called by the engine when it finishes analysing a position.
    // nextEval is from the perspective of the side now to move, so
    // we flip its sign to get the played move's value for the mover.
    function onPositionEvaluated(nextEval) {
        if (!pending || !nextEval) return;
        if (nextEval.type !== 'cp' && nextEval.type !== 'mate') { pending = null; return; }
        const playedCp = -cpSigned(nextEval);
        record(pending.mover, pending.bestCp, playedCp);
        pending = null;
    }

    function avg(key) {
        return state[key] && state[key].count ? state[key].sum / state[key].count : null;
    }

    function getState() {
        return {
            w: { accuracy: avg('w'), moves: state.w.count },
            b: { accuracy: avg('b'), moves: state.b.count }
        };
    }

    // push the current averages to the widget (strip + info tab).
    function notify() {
        if (window.SusanooWidget && window.SusanooWidget.updateAccuracy) {
            window.SusanooWidget.updateAccuracy(getState());
        }
    }

    // wipe everything — called on new game detection.
    function reset() {
        state.w.count = 0; state.w.sum = 0;
        state.b.count = 0; state.b.sum = 0;
        pending = null;
        notify();
    }

    window.SusanooAccuracy = { onMove, onPositionEvaluated, reset, getState };
})();
