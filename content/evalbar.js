// ============================================================
// susanoo :: eval bar (vertical advantage bar)
// ============================================================
// renders a real-time evaluation bar next to the chess board:
//   - white segment grows from the bottom, black from the top
//   - score label ("+1.2", "-M3") shown above the bar
//   - white's advantage is always measured from the bottom,
//     like lichess — independent of board orientation
//
// data comes from engine.js: every `info ... score` line that
// stockfish emits during a search is pushed to onEval().
// score cp/mate arrives from the side-to-move's perspective and
// engine.js already converts it to white's perspective.
//
// the bar is a fixed-position element, repositioned from the
// board rect by monitor() every tick (same approach as the
// old canvas overlay — immune to CSS clipping).
// ============================================================

(function () {
    const T = window.SusanooState;

    let barEl = null;
    let whiteEl = null;
    let labelEl = null;
    let enabled = true;

    // lichess' sigmoid mapping centipawns → win probability.
    // 0 = even, +100 (~1 pawn) ≈ 59%, +300 ≈ 75%, +1000 ≈ 97%.
    function winPct(cp) {
        return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
    }

    function fmtEval(ev) {
        if (!ev) return '—';
        if (ev.type === 'mate') {
            const n = Math.abs(ev.whiteScore);
            return (ev.whiteScore > 0 ? 'M' : '-M') + n;
        }
        const v = ev.whiteScore / 100;
        return (v >= 0 ? '+' : '') + v.toFixed(1);
    }

    function removeBar() {
        if (barEl) { barEl.remove(); barEl = null; }
        whiteEl = null;
        labelEl = null;
    }

    function ensureBar() {
        if (barEl && document.contains(barEl)) return true;
        removeBar();
        barEl = document.createElement('div');
        barEl.className = 'susanoo-eval';
        barEl.innerHTML = `
            <div class="susanoo-eval-label">—</div>
            <div class="susanoo-eval-track">
                <div class="susanoo-eval-black"></div>
                <div class="susanoo-eval-white"></div>
            </div>
        `;
        whiteEl = barEl.querySelector('.susanoo-eval-white');
        labelEl = barEl.querySelector('.susanoo-eval-label');
        barEl.addEventListener('pointerdown', (e) => e.preventDefault());
        document.body.appendChild(barEl);
        return true;
    }

    // called every monitor tick with the current board rect.
    // the bar hugs the board's left edge; if there's no room
    // (e.g. board fullscreen), it flips to the right side.
    function updateLayout(rect) {
        if (!enabled || !rect) {
            if (barEl) barEl.style.display = 'none';
            return;
        }
        ensureBar();
        const w = 12, gap = 8;
        let left = rect.x - w - gap;
        if (left < 8) left = rect.x + rect.width + gap;
        barEl.style.left = left + 'px';
        barEl.style.top = rect.y + 'px';
        barEl.style.height = Math.max(100, rect.height) + 'px';
        barEl.style.display = 'block';
    }

    // push the latest engine eval ({ type:'cp'|'mate', whiteScore }).
    // called on every relevant info line — cheap DOM height update.
    function onEval(ev) {
        if (!enabled) return;
        ensureBar();
        if (!ev) { reset(); return; }
        let pct;
        if (ev.type === 'mate') {
            pct = ev.whiteScore > 0 ? 100 : 0;
        } else {
            pct = winPct(Math.max(-1500, Math.min(1500, ev.whiteScore)));
        }
        if (whiteEl) whiteEl.style.height = pct + '%';
        if (labelEl) labelEl.textContent = fmtEval(ev);
        barEl.style.display = 'block';
    }

    // back to a neutral 50/50 with no score (new game, no eval yet).
    function reset() {
        if (!barEl) return;
        if (whiteEl) whiteEl.style.height = '50%';
        if (labelEl) labelEl.textContent = '—';
    }

    // toggle the whole bar. called from the widget EVAL tab.
    function setEnabled(v) {
        enabled = !!v;
        T.evalBar = enabled;
        if (!enabled) removeBar();
    }

    window.SusanooEval = { onEval, updateLayout, reset, setEnabled };
})();
