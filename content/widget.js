// ============================================================
// susanoo :: floating widget UI
// ============================================================
//
// the main dashboard that floats on top of chess.com.
// handles every user interaction:
//   - tab navigation (engine, info, style, lines, eval)
//   - elo stepper with level labels
//   - mode switching (samurai / shogun / oni)
//   - time-control presets + custom thinking time
//   - arrow mode, arrow color, play style, eval bar, theme
//   - drag-to-move, minimize, hide
//   - settings persistence via chrome.storage
//
// the widget is injected as a raw HTML string (no framework).
// chess.com's CSS is aggressive, so we load our own stylesheet
// and fight back with !important where needed in widget.css.
//
// === ADDING A NEW TAB ===
//
// 1. add a button.widget-tab with data-tab and role="tab"
// 2. add a .tab-content with matching data-content
// 3. the generic tab handler wires it up automatically
//
// === SETTINGS PERSISTENCE ===
//
// all user preferences are saved to chrome.storage.local:
//   elo, arrowMode, arrowColor, theme, engineMode,
//   playStyle, evalBar, timePreset, timeMovetime
// loadWidgetSettings() restores them on page load.
//
// === WHAT NOT TO CHANGE ===
//
// - the widget ID ('susanoo-widget') — CSS and other modules
//   reference it by ID for theme application
// - the data-theme attribute on #susanoo-widget — that's how
//   CSS custom properties switch between themes
// - the .tab-content display toggling logic — we use both
//   classList AND inline style.display because chess.com's
//   CSS can override one but not both
// ============================================================

(function () {
    const T = window.SusanooState;
    const B = window.SusanooBoard;
    const D = window.SusanooDraw;
    const Eng = window.SusanooEngine;

    // tracks which elo level is selected in the stepper.
    // index into Eng.ELO_LEVELS and Eng.ELO_LABELS arrays.
    let currentEloIndex = 0;

    // --- inline SVG icon set ---------------------------------
    // one family, 24x24 viewBox, 1.75 stroke, round joins.
    // icons are decorative here; labels/aria carry the meaning.
    const ICONS = {
        engine: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
        style: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
        arrow: '<path d="M7 17 17 7M9 7h8v8"/>',
        eval: '<path d="M5 19V9M12 19V5M19 19v-6"/>',
        minimize: '<path d="M6 12h12"/>',
        restore: '<path d="M6 9h12M6 15h12"/>',
        first: '<path d="M11 7 6 12l5 5M18 7l-5 5 5 5"/>',
        prev: '<path d="M15 7l-5 5 5 5"/>',
        next: '<path d="M9 7l5 5-5 5"/>',
        last: '<path d="M13 7l5 5-5 5M6 7l5 5-5 5"/>',
        hide: '<path d="M3 3l18 18"/><path d="M10.6 5.2A9.8 9.8 0 0 1 12 5c5 0 9 4.5 9 7a11 11 0 0 1-2.2 3.3M6.4 6.6A12.6 12.6 0 0 0 3 12c0 2.5 4 7 9 7a9.9 9.9 0 0 0 4-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
        auto: '<path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z"/>',
        play: '<path d="M7 4l13 8-13 8V4Z"/>',
        book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V4H6.5A2.5 2.5 0 0 0 4 6.5v13Z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
        highlight: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 12h8"/>',
        scale: '<path d="M12 4v16M7 20h10M5 8h14"/><path d="M5 8 2 15h6L5 8ZM19 8l-3 7h6l-3-7Z"/>',
        sword: '<path d="M4 20l4-1 10-10 1-5-5 1L4 15l-1 4Z"/><path d="M14 6l4 4"/>',
        shield: '<path d="M12 3 5 6v6c0 4.2 2.9 7.6 7 9 4.1-1.4 7-4.8 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>',
        off: '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>',
        on: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
        minus: '<path d="M6 12h12"/>',
        plus: '<path d="M12 6v12M6 12h12"/>',
        activity: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
        target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>'
    };

    function icon(name, cls) {
        return `<svg class="${cls || ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ''}</svg>`;
    }

    // apply theme by setting data-theme on the widget root.
    // CSS custom properties in widget.css handle the rest.
    function applyTheme(theme) {
        const widget = document.getElementById('susanoo-widget');
        if (widget) widget.setAttribute('data-theme', theme || 'dark');
    }

    // keep the widget above every page overlay. Chromium's top layer beats
    // any z-index, but elements shown later in the top layer can cover us,
    // so re-open the popover whenever the header is occluded.
    function raiseWidgetToTopLayer(widget) {
        if (!widget || !widget.isConnected) return;
        if (widget.classList.contains('hidden')) return;
        if (typeof widget.showPopover !== 'function') return;

        if (widget.matches(':popover-open')) {
            const rect = widget.getBoundingClientRect();
            if (!rect.width || !rect.height) return;
            const points = [
                [rect.left + 18, rect.top + 12],
                [rect.left + rect.width / 2, rect.top + 12]
            ];
            const covered = points.some(([x, y]) => {
                const el = document.elementFromPoint(x, y);
                return el && !widget.contains(el);
            });
            if (!covered) return;
            try { widget.hidePopover(); } catch (_) { /* already closed */ }
        }

        try {
            widget.showPopover();
        } catch (_) {
            // popover unsupported: the max z-index fallback still applies
        }
    }

    // build and inject the entire widget into the page.
    // kept as one template string to avoid build tooling.
    function createFloatingWidget() {
        if (document.getElementById('susanoo-widget')) return;

        // load our stylesheet — must be a separate file because
        // inline styles can't handle :hover, transitions, etc.
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = chrome.runtime.getURL('content/widget.css');
        document.head.appendChild(link);

        const widget = document.createElement('div');
        widget.id = 'susanoo-widget';
        widget.setAttribute('popover', 'manual');
        widget.setAttribute('role', 'dialog');
        widget.setAttribute('aria-label', 'Susanoo Chess assistant');
        widget.innerHTML = `
            <div class="widget-header">
                <div class="widget-brand">
                    <span class="widget-brand-mark"><img src="${chrome.runtime.getURL('icons/susanoochess.png')}" alt="" width="24" height="24"></span>
                    <span class="widget-title">SUSANOO</span>
                    <span class="widget-status connected" id="widget-status-dot" role="img" aria-label="Engine connected"></span>
                </div>
                <span class="widget-header-spacer"></span>
                <button class="widget-minimize" type="button" title="Minimize" aria-label="Minimize widget" aria-expanded="true" aria-controls="widget-body">${icon('minimize')}</button>
            </div>
            <div class="widget-body" id="widget-body">
                <div class="widget-tabs" role="tablist" aria-label="Widget sections">
                    <button class="widget-tab active" type="button" role="tab" id="tab-engine" aria-selected="true" aria-controls="panel-engine" data-tab="engine" title="Engine">${icon('engine')}<span>ENGINE</span></button>
                    <button class="widget-tab" type="button" role="tab" id="tab-info" aria-selected="false" tabindex="-1" aria-controls="panel-info" data-tab="info" title="Info">${icon('info')}<span>INFO</span></button>
                    <button class="widget-tab" type="button" role="tab" id="tab-style" aria-selected="false" tabindex="-1" aria-controls="panel-style" data-tab="style" title="Play style">${icon('style')}<span>STYLE</span></button>
                    <button class="widget-tab" type="button" role="tab" id="tab-arrow" aria-selected="false" tabindex="-1" aria-controls="panel-arrow" data-tab="arrow" title="Candidate lines">${icon('target')}<span>LINES</span></button>
                    <button class="widget-tab" type="button" role="tab" id="tab-eval" aria-selected="false" tabindex="-1" aria-controls="panel-eval" data-tab="eval" title="Eval and theme">${icon('eval')}<span>EVAL</span></button>
                </div>
                <div class="tab-content-container">
                    <!-- ENGINE: mode, strength, time control, actions -->
                    <div class="tab-content active" role="tabpanel" id="panel-engine" aria-labelledby="tab-engine" data-content="engine">
                        <div class="panel">
                            <div class="panel-section">
                                <span class="section-label">MODE</span>
                                <div class="segmented segmented-3" role="group" aria-label="Engine mode">
                                    <button class="mode-btn segment samurai active" type="button" data-mode="samurai" aria-pressed="true">SAMURAI</button>
                                    <button class="mode-btn segment shogun" type="button" data-mode="shogun" aria-pressed="false">SHOGUN</button>
                                    <button class="mode-btn segment oni" type="button" data-mode="oni" aria-pressed="false">ONI</button>
                                </div>
                            </div>
                            <div class="panel-section">
                                <div class="panel-head">
                                    <span class="section-label" id="elo-label-heading">STRENGTH</span>
                                    <span class="strength-tag" id="elo-label">BRONZE</span>
                                </div>
                                <div class="strength-row" role="group" aria-labelledby="elo-label-heading">
                                    <button class="elo-arrow icon-btn" type="button" data-action="prev" aria-label="Decrease strength">${icon('minus')}</button>
                                    <div class="strength-value" aria-live="polite">
                                        <span id="elo-value">1000</span>
                                        <span class="strength-unit">ELO</span>
                                    </div>
                                    <button class="elo-arrow icon-btn" type="button" data-action="next" aria-label="Increase strength">${icon('plus')}</button>
                                </div>
                                <input class="strength-range" type="range" id="elo-range" min="0" max="${Eng.ELO_LEVELS.length - 1}" step="1" value="0" aria-label="Strength level">
                                <div class="range-scale" aria-hidden="true"><span>1000</span><span>3000</span></div>
                            </div>
                            <div class="panel-section">
                                <span class="section-label">TIME CONTROL</span>
                                <div class="time-grid" role="group" aria-label="Time control preset">
                                    <button class="time-chip active" type="button" data-time="off" aria-pressed="true">OFF</button>
                                    <button class="time-chip" type="button" data-time="bullet10" aria-pressed="false">1+0</button>
                                    <button class="time-chip" type="button" data-time="bullet21" aria-pressed="false">2+1</button>
                                    <button class="time-chip" type="button" data-time="blitz32" aria-pressed="false">3+2</button>
                                    <button class="time-chip" type="button" data-time="blitz50" aria-pressed="false">5+0</button>
                                    <button class="time-chip" type="button" data-time="rapid10" aria-pressed="false">10+0</button>
                                </div>
                                <div class="time-ms-row" id="time-ms-row" style="display:none">
                                    <button class="time-ms-btn" type="button" id="time-ms-minus" aria-label="Decrease thinking time">${icon('minus')}</button>
                                    <div class="time-ms-display">
                                        <span class="time-ms-label">THINKING</span>
                                        <span class="time-ms-value" id="time-ms-value">600</span>
                                        <span class="time-ms-unit">MS</span>
                                    </div>
                                    <button class="time-ms-btn" type="button" id="time-ms-plus" aria-label="Increase thinking time">${icon('plus')}</button>
                                </div>
                                <div class="time-ms-row" id="depth-row">
                                    <button class="time-ms-btn" type="button" id="depth-minus" aria-label="Decrease search depth">${icon('minus')}</button>
                                    <div class="time-ms-display">
                                        <span class="time-ms-label">DEPTH</span>
                                        <span class="time-ms-value" id="depth-value">5</span>
                                        <span class="time-ms-unit">PLY</span>
                                    </div>
                                    <button class="time-ms-btn" type="button" id="depth-plus" aria-label="Increase search depth">${icon('plus')}</button>
                                </div>
                            </div>
                        </div>
                        <div class="panel-footer">
                            <button class="switch-row" type="button" id="auto-btn" role="switch" aria-checked="true">
                                <span class="switch-icon">${icon('auto')}</span>
                                <span class="switch-copy"><span class="switch-title">Auto analyze</span><span class="switch-desc">Suggest moves as the game runs</span></span>
                                <span class="switch-track"><span class="switch-thumb"></span></span>
                            </button>
                            <button class="switch-row" type="button" id="autoplay-btn" role="switch" aria-checked="false" aria-label="Auto play suggested moves">
                                <span class="switch-icon">${icon('play')}</span>
                                <span class="switch-copy"><span class="switch-title">Auto play</span><span class="switch-desc">Play the suggested move for you</span></span>
                                <span class="switch-track"><span class="switch-thumb"></span></span>
                            </button>
                            <div class="time-ms-row" id="autoplay-delay-row">
                                <button class="time-ms-btn" type="button" id="autoplay-delay-minus" aria-label="Decrease auto play delay">${icon('minus')}</button>
                                <div class="time-ms-display">
                                    <span class="time-ms-label">MOVE DELAY</span>
                                    <span class="time-ms-value" id="autoplay-delay-value">600</span>
                                    <span class="time-ms-unit">MS</span>
                                </div>
                                <button class="time-ms-btn" type="button" id="autoplay-delay-plus" aria-label="Increase auto play delay">${icon('plus')}</button>
                            </div>
                            <button class="switch-row" type="button" id="opening-btn" role="switch" aria-checked="true" aria-label="Opening book preset">
                                <span class="switch-icon">${icon('book')}</span>
                                <span class="switch-copy"><span class="switch-title">Opening book</span><span class="switch-desc">London as White, Sicilian as Black</span></span>
                                <span class="switch-track"><span class="switch-thumb"></span></span>
                            </button>
                            <button class="text-btn" type="button" id="crunch-btn">${icon('play')}<span>1+0 CRUNCH — fast Auto Play</span></button>
                            <button class="text-btn" type="button" id="hide-btn">${icon('hide')}<span>Hide widget</span></button>
                        </div>
                    </div>

                    <!-- INFO: read-only status -->
                    <div class="tab-content" role="tabpanel" id="panel-info" aria-labelledby="tab-info" data-content="info" style="display:none">
                        <div class="info-container">
                            <div class="info-section">
                                <div class="info-section-header">
                                    <span class="info-section-icon">${icon('engine')}</span>
                                    <span class="info-section-title">Engine</span>
                                </div>
                                <div class="info-section-body">
                                    <div class="info-row"><span class="info-label">ENGINE</span><span class="info-value highlight">STOCKFISH (LOCAL)</span></div>
                                    <div class="info-row"><span class="info-label">STATUS</span><span class="info-value" id="info-status"><span class="status-dot connected"></span><span class="status-text">Connected</span></span></div>
                                    <div class="info-row"><span class="info-label">CURRENT ELO</span><span class="info-value highlight" id="info-elo">1000</span></div>
                                    <div class="info-row"><span class="info-label">ELO RANGE</span><span class="info-value">1000 — 3000</span></div>
                                    <div class="info-row"><span class="info-label">TIME</span><span class="info-value highlight" id="info-time-control">OFF</span></div>
                                </div>
                            </div>
                            <div class="info-section">
                                <div class="info-section-header">
                                    <span class="info-section-icon">${icon('target')}</span>
                                    <span class="info-section-title">Display</span>
                                </div>
                                <div class="info-section-body">
                                    <div class="info-row"><span class="info-label">ARROW MODE</span><span class="info-value" id="info-arrow-mode">Arrow</span></div>
                                    <div class="info-row"><span class="info-label">ARROW COLOR</span><span class="info-value" id="info-arrow-color"><span class="color-indicator" style="background:#00f2ff;"></span><span>Cyan</span></span></div>
                                    <div class="info-row"><span class="info-label">LINES ON BOARD</span><span class="info-value" id="info-lines-mode">All 3</span></div>
                                    <div class="info-row"><span class="info-label">PLAY STYLE</span><span class="info-value highlight" id="info-play-style">Balanced</span></div>
                                    <div class="info-row"><span class="info-label">VERSION</span><span class="info-value"><span class="info-version-badge"><span class="info-version-dot"></span>v2.0</span></span></div>
                                </div>
                            </div>
                            <div class="info-section">
                                <div class="info-section-header">
                                    <span class="info-section-icon">${icon('activity')}</span>
                                    <span class="info-section-title">Live Accuracy</span>
                                </div>
                                <div class="info-section-body">
                                    <div class="info-row"><span class="info-label">WHITE</span><span class="info-value highlight" id="info-acc-white">—</span></div>
                                    <div class="info-row"><span class="info-label">BLACK</span><span class="info-value highlight" id="info-acc-black">—</span></div>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- STYLE: play style picker -->
                    <div class="tab-content" role="tabpanel" id="panel-style" aria-labelledby="tab-style" data-content="style" style="display:none">
                        <div class="panel">
                            <div class="panel-section">
                                <span class="section-label">PLAY STYLE</span>
                                <div class="style-grid" role="group" aria-label="Play style">
                                    <button class="style-card active" type="button" data-style="balanced" aria-pressed="true">
                                        <span class="arrow-mode-icon">${icon('scale')}</span>
                                        <span class="style-copy"><span class="arrow-mode-title">BALANCED</span><span class="arrow-mode-desc">Always the best move</span></span>
                                        <span class="choice-check">${icon('on')}</span>
                                    </button>
                                    <button class="style-card" type="button" data-style="aggressive" aria-pressed="false">
                                        <span class="arrow-mode-icon">${icon('sword')}</span>
                                        <span class="style-copy"><span class="arrow-mode-title">AGGRESSIVE</span><span class="arrow-mode-desc">Prefers captures, sharp play</span></span>
                                        <span class="choice-check">${icon('on')}</span>
                                    </button>
                                    <button class="style-card" type="button" data-style="defensive" aria-pressed="false">
                                        <span class="arrow-mode-icon">${icon('shield')}</span>
                                        <span class="style-copy"><span class="arrow-mode-title">DEFENSIVE</span><span class="arrow-mode-desc">Solid and quiet, avoids risk</span></span>
                                        <span class="choice-check">${icon('on')}</span>
                                    </button>
                                </div>
                            </div>
                            <div class="panel-footer">
                                <button class="switch-row" type="button" id="humanize-btn" role="switch" aria-checked="true" aria-label="Humanize suggestions">
                                    <span class="switch-icon">${icon('style')}</span>
                                    <span class="switch-copy"><span class="switch-title">Humanize</span><span class="switch-desc">Variable think time, contextual mistakes</span></span>
                                    <span class="switch-track"><span class="switch-thumb"></span></span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <!-- LINES: candidate lines + arrows on board + arrow style -->
                    <div class="tab-content" role="tabpanel" id="panel-arrow" aria-labelledby="tab-arrow" data-content="arrow" style="display:none">
                        <div class="panel">
                            <div class="panel-section">
                                <div class="panel-head">
                                    <span class="section-label">CANDIDATE LINES</span>
                                    <span class="strength-tag" id="lines-count">—</span>
                                </div>
                                <div class="lines-list" id="lines-list" role="list" aria-live="polite">
                                    <p class="lines-empty" id="lines-empty">Waiting for analysis…</p>
                                </div>
                            </div>
                            <div class="panel-section">
                                <span class="section-label">ARROWS ON BOARD</span>
                                <div class="segmented segmented-2" role="group" aria-label="Arrows on board">
                                    <button class="lines-mode-btn segment active" type="button" data-lines="all" aria-pressed="true">ALL 3</button>
                                    <button class="lines-mode-btn segment" type="button" data-lines="best" aria-pressed="false">BEST ONLY</button>
                                </div>
                            </div>
                            <div class="panel-section">
                                <span class="section-label">ARROW MODE</span>
                                <div class="segmented segmented-2" role="group" aria-label="Arrow mode">
                                    <button class="arrow-mode-card segment" type="button" data-mode="highlight" aria-pressed="false">
                                        ${icon('highlight')}<span class="arrow-mode-title">HIGHLIGHT</span>
                                    </button>
                                    <button class="arrow-mode-card segment active" type="button" data-mode="arrow" aria-pressed="true">
                                        ${icon('arrow')}<span class="arrow-mode-title">ARROW</span>
                                    </button>
                                </div>
                            </div>
                            <div class="panel-section">
                                <span class="section-label">ARROW COLOR</span>
                                <div class="arrow-color-grid" role="group" aria-label="Arrow color">
                                    <button class="arrow-color-card selected" type="button" data-color="#00f2ff" aria-label="Cyan" aria-pressed="true"><span class="arrow-color-preview" style="background:#00f2ff;"></span><span class="arrow-color-name">CYAN</span></button>
                                    <button class="arrow-color-card" type="button" data-color="#00ff88" aria-label="Green" aria-pressed="false"><span class="arrow-color-preview" style="background:#00ff88;"></span><span class="arrow-color-name">GREEN</span></button>
                                    <button class="arrow-color-card" type="button" data-color="#ff00ff" aria-label="Magenta" aria-pressed="false"><span class="arrow-color-preview" style="background:#ff00ff;"></span><span class="arrow-color-name">MAGENTA</span></button>
                                    <button class="arrow-color-card" type="button" data-color="#ffff00" aria-label="Yellow" aria-pressed="false"><span class="arrow-color-preview" style="background:#ffff00;"></span><span class="arrow-color-name">YELLOW</span></button>
                                    <button class="arrow-color-card" type="button" data-color="#ff8800" aria-label="Orange" aria-pressed="false"><span class="arrow-color-preview" style="background:#ff8800;"></span><span class="arrow-color-name">ORANGE</span></button>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- EVAL: eval bar toggle + theme picker -->
                    <div class="tab-content" role="tabpanel" id="panel-eval" aria-labelledby="tab-eval" data-content="eval" style="display:none">
                        <div class="panel">
                            <div class="panel-section">
                                <button class="switch-row" type="button" id="eval-switch" role="switch" aria-checked="true">
                                    <span class="switch-icon">${icon('eval')}</span>
                                    <span class="switch-copy"><span class="switch-title">Evaluation bar</span><span class="switch-desc">Live advantage next to the board</span></span>
                                    <span class="switch-track"><span class="switch-thumb"></span></span>
                                </button>
                            </div>
                            <div class="panel-section">
                                <span class="section-label">THEME</span>
                                <div class="theme-grid-compact" role="group" aria-label="Theme">
                                    <button class="theme-card active" type="button" data-theme="dark" aria-pressed="true"><span class="theme-preview-compact" style="background: linear-gradient(135deg, #0b1016 0%, #22d3ee 100%);"></span><span class="theme-name-compact">DARK</span></button>
                                    <button class="theme-card" type="button" data-theme="light" aria-pressed="false"><span class="theme-preview-compact" style="background: linear-gradient(135deg, #f4f6fa 0%, #0e7490 100%);"></span><span class="theme-name-compact">LIGHT</span></button>
                                    <button class="theme-card" type="button" data-theme="purple" aria-pressed="false"><span class="theme-preview-compact" style="background: linear-gradient(135deg, #0b1016 0%, #c084fc 100%);"></span><span class="theme-name-compact">PURPLE</span></button>
                                    <button class="theme-card" type="button" data-theme="green" aria-pressed="false"><span class="theme-preview-compact" style="background: linear-gradient(135deg, #0b1016 0%, #34d399 100%);"></span><span class="theme-name-compact">GREEN</span></button>
                                    <button class="theme-card" type="button" data-theme="orange" aria-pressed="false"><span class="theme-preview-compact" style="background: linear-gradient(135deg, #0b1016 0%, #fb923c 100%);"></span><span class="theme-name-compact">ORANGE</span></button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
                <!-- live accuracy: always visible, updates per move -->
                <div class="accuracy-strip" aria-live="polite">
                    <div class="accuracy-col" id="acc-col-white">
                        <span class="accuracy-name" id="acc-name-white">WHITE</span>
                        <span class="accuracy-pct" id="acc-white">—</span>
                        <span class="accuracy-cnt" id="acc-white-cnt"></span>
                    </div>
                    <div class="accuracy-col" id="acc-col-black">
                        <span class="accuracy-name" id="acc-name-black">BLACK</span>
                        <span class="accuracy-pct" id="acc-black">—</span>
                        <span class="accuracy-cnt" id="acc-black-cnt"></span>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(widget);
        // promote to the browser top layer so chess.com overlays (move list
        // highlights, promo banners) can never paint over the widget.
        // manual popover = no light dismiss, no Esc close.
        raiseWidgetToTopLayer(widget);
        // safety net: some pages open their own top-layer element after us.
        // re-raise whenever the widget gets covered.
        setInterval(() => raiseWidgetToTopLayer(widget), 1000);
        makeWidgetDraggable();
        setupWidgetEvents();
        loadWidgetSettings();
        // initialise the accuracy strip labels (YOU / WHITE / BLACK)
        if (window.SusanooAccuracy && window.SusanooAccuracy.getState) {
            updateAccuracy(window.SusanooAccuracy.getState());
        }
    }

    // drag-to-move: pointer events on the header track position.
    // we set right:auto so the widget doesn't fight its default
    // CSS positioning during a drag.
    function makeWidgetDraggable() {
        const widget = document.getElementById('susanoo-widget');
        const header = widget.querySelector('.widget-header');
        let isDragging = false, startX, startY, startLeft, startTop;

        function onStart(x, y) {
            isDragging = true;
            widget.classList.add('dragging');
            const rect = widget.getBoundingClientRect();
            startX = x; startY = y;
            startLeft = rect.left; startTop = rect.top;
        }

        function onMove(x, y) {
            if (!isDragging) return;
            widget.style.left = (startLeft + x - startX) + 'px';
            widget.style.top = (startTop + y - startY) + 'px';
            widget.style.right = 'auto';
        }

        function onEnd() {
            if (isDragging) { isDragging = false; widget.classList.remove('dragging'); }
        }

        header.addEventListener('mousedown', (e) => {
            if (e.target.closest('.widget-minimize')) return;
            onStart(e.clientX, e.clientY);
            e.preventDefault();
        });
        document.addEventListener('mousemove', (e) => onMove(e.clientX, e.clientY));
        document.addEventListener('mouseup', onEnd);

        header.addEventListener('touchstart', (e) => {
            if (e.target.closest('.widget-minimize')) return;
            const touch = e.touches[0];
            onStart(touch.clientX, touch.clientY);
            e.preventDefault();
        }, { passive: false });
        document.addEventListener('touchmove', (e) => {
            if (!isDragging) return;
            onMove(e.touches[0].clientX, e.touches[0].clientY);
            e.preventDefault();
        }, { passive: false });
        document.addEventListener('touchend', onEnd);
    }

    // activate a tab and its panel. keeps aria state in sync.
    function activateTab(widget, tabName, focus) {
        widget.querySelectorAll('.widget-tab').forEach((tab) => {
            const on = tab.dataset.tab === tabName;
            tab.classList.toggle('active', on);
            tab.setAttribute('aria-selected', on ? 'true' : 'false');
            tab.tabIndex = on ? 0 : -1;
            if (on && focus) tab.focus();
        });
        widget.querySelectorAll('.tab-content').forEach((panel) => {
            const on = panel.dataset.content === tabName;
            panel.classList.toggle('active', on);
            panel.style.display = on ? 'block' : 'none';
        });
    }

    // paint the strength readout + range fill. pure UI, no engine calls.
    function renderStrength(widget) {
        const eloValue = widget.querySelector('#elo-value');
        const eloLabel = widget.querySelector('#elo-label');
        const range = widget.querySelector('#elo-range');
        if (eloValue) eloValue.textContent = Eng.ELO_LEVELS[currentEloIndex];
        if (eloLabel) eloLabel.textContent = Eng.ELO_LABELS[currentEloIndex];
        if (range) {
            range.value = String(currentEloIndex);
            const steps = Math.max(1, Eng.ELO_LEVELS.length - 1);
            range.style.setProperty('--progress', ((currentEloIndex / steps) * 100).toFixed(2) + '%');
        }
    }

    // auto play delay (fixed settle time before a move is played):
    // 0-5000 ms in 100 ms steps, persisted preference. the delay
    // itself is applied in autoplay.js (delayMs()).
    const AP_DELAY_MIN = 0, AP_DELAY_MAX = 5000, AP_DELAY_STEP = 100, AP_DELAY_DEFAULT = 600;
    function renderAutoPlayDelay(widget) {
        widget = widget || document.getElementById('susanoo-widget');
        if (!widget) return;
        if (typeof T.autoPlayDelay !== 'number' || !Number.isFinite(T.autoPlayDelay)) {
            T.autoPlayDelay = AP_DELAY_DEFAULT;
        }
        T.autoPlayDelay = Math.max(AP_DELAY_MIN, Math.min(AP_DELAY_MAX, T.autoPlayDelay));
        const el = widget.querySelector('#autoplay-delay-value');
        if (el) el.textContent = T.autoPlayDelay;
    }

    // show the depth that will actually be used. when the user has stepped
    // it, the value is marked as overridden (accent color) so it's obvious
    // it no longer follows the preset / elo default.
    function renderDepth(widget) {
        widget = widget || document.getElementById('susanoo-widget');
        if (!widget) return;
        const el = widget.querySelector('#depth-value');
        if (!el) return;
        const val = T.timeDepth || (Eng.effectiveDepth ? Eng.effectiveDepth() : '—');
        el.textContent = val;
        el.classList.toggle('overridden', !!T.timeDepth);
    }

    // rank palette shared by the LINES list and the board arrows.
    // best move keeps the user's arrow color, runners-up are amber/red.
    function lineColors() {
        return [T.arrowColor || '#00f2ff', '#ffc531', '#ff5c5c'];
    }

    // render the candidate-lines list in the LINES tab.
    // `lines` = [{ move, san, prob }, ...] newest first.
    function renderCandidateLines(lines) {
        const widget = document.getElementById('susanoo-widget');
        if (!widget) return;
        const list = widget.querySelector('#lines-list');
        const count = widget.querySelector('#lines-count');
        if (!list) return;

        lines = Array.isArray(lines) ? lines : [];
        if (count) count.textContent = lines.length ? `${lines.length} LINES` : '—';

        list.innerHTML = '';
        if (!lines.length) {
            const p = document.createElement('p');
            p.className = 'lines-empty';
            p.id = 'lines-empty';
            p.textContent = 'Waiting for analysis…';
            list.appendChild(p);
            return;
        }

        const colors = lineColors();
        lines.forEach((line, i) => {
            const row = document.createElement('div');
            row.className = 'line-row';
            row.setAttribute('role', 'listitem');
            row.style.setProperty('--line-color', colors[i] || colors[colors.length - 1]);
            row.setAttribute('aria-label', `Line ${i + 1}: ${line.san || line.move}, ${line.prob} percent`);

            const rank = document.createElement('span');
            rank.className = 'line-rank';
            rank.textContent = String(i + 1);

            const move = document.createElement('span');
            move.className = 'line-move';
            move.textContent = line.san || line.move;

            const prob = document.createElement('span');
            prob.className = 'line-prob';
            prob.textContent = `${line.prob}%`;

            const bar = document.createElement('div');
            bar.className = 'line-bar';
            const fill = document.createElement('span');
            fill.className = 'line-bar-fill';
            fill.style.width = `${Math.max(3, Math.min(100, line.prob))}%`;
            bar.appendChild(fill);

            row.append(rank, move, prob, bar);
            list.appendChild(row);
        });
    }

    // redraw board arrows from the current candidate lines + mode.
    // keeps the recommended (possibly weakened) move in the primary slot.
    function applyLinesToBoard() {
        const lines = T.candidateLines || [];
        if (!lines.length) return;
        const ordered = (window.SusanooEngine && window.SusanooEngine.orderLinesByRecommended)
            ? window.SusanooEngine.orderLinesByRecommended(lines, T.recommendedMove)
            : lines;
        const use = T.showAllLines ? ordered : ordered.slice(0, 1);
        T.arrows = use.map(l => ({ move: l.move, prob: l.prob }));
        T.pendingArrows = T.arrows.map(a => ({ ...a }));
        T.forceRedraw = true;
        D.draw(true);
    }

    // wire up all interactive elements in the widget.
    function setupWidgetEvents() {
        const widget = document.getElementById('susanoo-widget');

        // sync the elo display (number + label) with currentEloIndex,
        // push the new value to the engine, and persist it.
        // also clears arrows because the old suggestion is invalid.
        function updateEloDisplay() {
            renderStrength(widget);
            Eng.setElo(String(Eng.ELO_LEVELS[currentEloIndex]));
            chrome.storage.local.set({ elo: String(Eng.ELO_LEVELS[currentEloIndex]) });
            // the base depth follows the elo level — refresh the readout
            renderDepth(widget);
            D.clearArrows();
            T.currentFen = '';  // force re-analysis on next poll
            updateInfoDisplay();
        }

        // strength stepper: prev/next buttons step through levels.
        widget.querySelectorAll('.elo-arrow').forEach((arrow) => {
            arrow.addEventListener('click', function () {
                const action = this.dataset.action;
                if (action === 'prev') currentEloIndex = Math.max(0, currentEloIndex - 1);
                else if (action === 'next') currentEloIndex = Math.min(Eng.ELO_LEVELS.length - 1, currentEloIndex + 1);
                updateEloDisplay();
            });
        });

        // strength range: direct jump to any level (keyboard accessible).
        const eloRange = widget.querySelector('#elo-range');
        if (eloRange) eloRange.addEventListener('input', function () {
            const next = Math.max(0, Math.min(Eng.ELO_LEVELS.length - 1, parseInt(this.value, 10) || 0));
            if (next === currentEloIndex) return;
            currentEloIndex = next;
            updateEloDisplay();
        });

        // minimize: collapses the widget body, keeps header visible.
        widget.querySelector('.widget-minimize').addEventListener('click', function () {
            const minimized = widget.classList.toggle('minimized');
            this.setAttribute('aria-expanded', minimized ? 'false' : 'true');
            this.setAttribute('aria-label', minimized ? 'Expand widget' : 'Minimize widget');
            this.title = minimized ? 'Expand' : 'Minimize';
            this.innerHTML = icon(minimized ? 'restore' : 'minimize');
        });

        // hide: fully hides the widget until the page reloads.
        const hideBtn = widget.querySelector('#hide-btn');
        if (hideBtn) hideBtn.addEventListener('click', () => widget.classList.add('hidden'));

        // auto mode toggle: when active, the engine analyzes automatically.
        const autoBtn = widget.querySelector('#auto-btn');
        if (autoBtn) autoBtn.addEventListener('click', function () {
            const active = this.getAttribute('aria-checked') !== 'true';
            this.setAttribute('aria-checked', active ? 'true' : 'false');
            showStatusNotification(active ? 'AUTO: ON' : 'AUTO: OFF');
        });

        // auto play toggle: plays the recommended move without the user
        // moving the mouse. runtime-only — never restored from storage,
        // so it always starts OFF after a page load.
        const autoplayBtn = widget.querySelector('#autoplay-btn');
        if (autoplayBtn) autoplayBtn.addEventListener('click', function () {
            setAutoPlay(this.getAttribute('aria-checked') !== 'true');
        });

        // auto play delay stepper (always visible under the switch,
        // like the DEPTH row). changing it applies from the next move.
        renderAutoPlayDelay(widget);
        function bumpAutoPlayDelay(delta) {
            renderAutoPlayDelay(widget);
            const next = Math.max(AP_DELAY_MIN, Math.min(AP_DELAY_MAX, T.autoPlayDelay + delta));
            if (next === T.autoPlayDelay) return;
            T.autoPlayDelay = next;
            renderAutoPlayDelay(widget);
            chrome.storage.local.set({ autoPlayDelay: T.autoPlayDelay });
        }
        const apDelayMinus = widget.querySelector('#autoplay-delay-minus');
        const apDelayPlus = widget.querySelector('#autoplay-delay-plus');
        if (apDelayMinus) apDelayMinus.addEventListener('click', () => bumpAutoPlayDelay(-AP_DELAY_STEP));
        if (apDelayPlus) apDelayPlus.addEventListener('click', () => bumpAutoPlayDelay(AP_DELAY_STEP));

        // 1+0 crunch preset: one click for time trouble — bullet
        // preset with a 250ms thinking cap, depth ceiling 6, zero
        // move delay, and Auto Play switched on. values persist like
        // the manual steppers (re-picking a time preset resets the
        // depth/movetime defaults; Auto Play itself is runtime-only
        // and still starts OFF after a page load).
        const crunchBtn = widget.querySelector('#crunch-btn');
        if (crunchBtn) crunchBtn.addEventListener('click', function () {
            T.timePreset = 'bullet10';
            T.timeMovetime = 250;
            T.timeDepth = 6;
            T.autoPlayDelay = 0;
            chrome.storage.local.set({ timePreset: 'bullet10', timeMovetime: 250, timeDepth: 6, autoPlayDelay: 0 });
            renderAutoPlayDelay(widget);
            applyTimeControl();
            setAutoPlay(true, 'CRUNCH: 1+0 FAST AUTO PLAY');
        });

        // opening book toggle: London as White / Sicilian as Black for
        // the first moves. persisted; the suggestion is refreshed so
        // the arrow follows the new setting immediately.
        const openingBtn = widget.querySelector('#opening-btn');
        if (openingBtn) openingBtn.addEventListener('click', function () {
            const on = this.getAttribute('aria-checked') !== 'true';
            this.setAttribute('aria-checked', on ? 'true' : 'false');
            T.openingBook = on;
            chrome.storage.local.set({ openingBook: on });
            showStatusNotification(on ? 'OPENING BOOK: ON' : 'OPENING BOOK: OFF');
            D.clearArrows();
            T.currentFen = '';
        });

        // humanize toggle: variable think time + contextual errors
        // instead of the flat blunder rate. persisted; takes effect
        // on the next recommendation (current arrows are cleared).
        const humanizeBtn = widget.querySelector('#humanize-btn');
        if (humanizeBtn) humanizeBtn.addEventListener('click', function () {
            const on = this.getAttribute('aria-checked') !== 'true';
            this.setAttribute('aria-checked', on ? 'true' : 'false');
            T.humanize = on;
            chrome.storage.local.set({ humanize: on });
            showStatusNotification(on ? 'HUMANIZE: ON' : 'HUMANIZE: OFF');
            D.clearArrows();
            T.currentFen = '';
        });

        // mode switching: samurai / shogun / oni (mutually exclusive).
        // shogun uses the stronger SHOGUN_CONFIG; oni is a placeholder.
        widget.querySelectorAll('.mode-btn').forEach((btn) => {
            btn.addEventListener('click', function () {
                const mode = this.dataset.mode || 'samurai';
                widget.querySelectorAll('.mode-btn').forEach((b) => {
                    b.classList.remove('active');
                    b.setAttribute('aria-pressed', 'false');
                });
                this.classList.add('active');
                this.setAttribute('aria-pressed', 'true');
                T.currentMode = mode;
                T.shogunMode = (mode === 'shogun');
                if (T.shogunMode) {
                    Eng.applyShogunConfig();
                    showStatusNotification('SHOGUN MODE: ON');
                } else if (mode === 'oni') {
                    showStatusNotification('ONI MODE');
                } else {
                    Eng.setElo(T.currentElo);
                    showStatusNotification('SAMURAI MODE');
                }
                // shogun/samurai have different base depths — refresh readout
                renderDepth(widget);
                updateInfoDisplay();
                D.clearArrows();
                T.currentFen = '';
                chrome.storage.local.set({ engineMode: mode });
            });
        });

        // time control: preset chips + custom thinking-time stepper.
        // picking a preset loads its default movetime; stepping changes
        // the effective ms. OFF removes the cap entirely.
        const TIME_MS_MIN = 100, TIME_MS_MAX = 30000, TIME_MS_STEP = 100;
        const DEPTH_MIN = 1, DEPTH_MAX = 30;

        function applyTimeControl() {
            const preset = Eng.TIME_PRESETS[T.timePreset] || Eng.TIME_PRESETS.off;
            const active = !!(preset && preset.movetime);
            widget.querySelectorAll('.time-chip').forEach((c) => {
                const on = c.dataset.time === T.timePreset;
                c.classList.toggle('active', on);
                c.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            const msRow = widget.querySelector('#time-ms-row');
            if (msRow) msRow.style.display = active ? 'flex' : 'none';
            const msVal = widget.querySelector('#time-ms-value');
            if (msVal) msVal.textContent = T.timeMovetime;
            renderDepth();
            D.clearArrows();
            T.currentFen = '';
            updateInfoDisplay();
            showStatusNotification(active ? `TIME: ${preset.label} · ${T.timeMovetime}MS` : 'TIME CONTROL: OFF');
        }
        widget.querySelectorAll('.time-chip').forEach((chip) => {
            chip.addEventListener('click', function () {
                T.timePreset = this.dataset.time;
                const preset = Eng.TIME_PRESETS[T.timePreset];
                if (preset && preset.movetime) T.timeMovetime = preset.movetime;
                // a preset carries its own depth — drop any manual override
                T.timeDepth = null;
                chrome.storage.local.set({ timePreset: T.timePreset, timeMovetime: T.timeMovetime, timeDepth: null });
                applyTimeControl();
            });
        });
        function bumpTimeMs(delta) {
            T.timeMovetime = Math.max(TIME_MS_MIN, Math.min(TIME_MS_MAX, T.timeMovetime + delta));
            widget.querySelector('#time-ms-value').textContent = T.timeMovetime;
            chrome.storage.local.set({ timeMovetime: T.timeMovetime });
            // re-analyze with the new budget (no chip/notification noise)
            D.clearArrows();
            T.currentFen = '';
        }
        const msMinus = widget.querySelector('#time-ms-minus');
        const msPlus = widget.querySelector('#time-ms-plus');
        if (msMinus) msMinus.addEventListener('click', () => bumpTimeMs(-TIME_MS_STEP));
        if (msPlus) msPlus.addEventListener('click', () => bumpTimeMs(TIME_MS_STEP));

        // depth stepper: overrides the search depth ceiling. useful in
        // bullet, where the preset's conservative depth (8) leaves most
        // of the time budget unused — raising it lets stockfish think
        // deeper within the same movetime.
        function bumpDepth(delta) {
            const base = T.timeDepth || (Eng.effectiveDepth ? Eng.effectiveDepth() : DEPTH_MIN);
            const next = Math.max(DEPTH_MIN, Math.min(DEPTH_MAX, base + delta));
            if (next === base && T.timeDepth) return;
            T.timeDepth = next;
            renderDepth();
            chrome.storage.local.set({ timeDepth: T.timeDepth });
            D.clearArrows();
            T.currentFen = '';
        }
        const depthMinus = widget.querySelector('#depth-minus');
        const depthPlus = widget.querySelector('#depth-plus');
        if (depthMinus) depthMinus.addEventListener('click', () => bumpDepth(-1));
        if (depthPlus) depthPlus.addEventListener('click', () => bumpDepth(1));

        // tab switching (text tabs at top).
        // we toggle both classList AND style.display because
        // chess.com's CSS can override one layer but not both.
        widget.querySelectorAll('.widget-tab').forEach((tab) => {
            tab.addEventListener('click', function () {
                activateTab(widget, this.dataset.tab, false);
            });
        });

        // roving keyboard navigation for the tablist (WAI-ARIA pattern)
        widget.querySelector('.widget-tabs').addEventListener('keydown', (e) => {
            const tabs = Array.from(widget.querySelectorAll('.widget-tab'));
            const current = tabs.indexOf(document.activeElement);
            if (current === -1) return;
            let next = -1;
            if (e.key === 'ArrowRight') next = (current + 1) % tabs.length;
            else if (e.key === 'ArrowLeft') next = (current - 1 + tabs.length) % tabs.length;
            else if (e.key === 'Home') next = 0;
            else if (e.key === 'End') next = tabs.length - 1;
            if (next === -1) return;
            e.preventDefault();
            activateTab(widget, tabs[next].dataset.tab, true);
        });

        // arrows-on-board mode: ALL 3 candidate lines or BEST ONLY.
        widget.querySelectorAll('.lines-mode-btn').forEach((btn) => {
            btn.addEventListener('click', function () {
                const mode = this.dataset.lines || 'all';
                T.showAllLines = (mode === 'all');
                widget.querySelectorAll('.lines-mode-btn').forEach((b) => {
                    const on = b.dataset.lines === mode;
                    b.classList.toggle('active', on);
                    b.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
                chrome.storage.local.set({ linesMode: mode });
                applyLinesToBoard();
                updateInfoDisplay();
                showStatusNotification(mode === 'all' ? 'ARROWS: ALL 3' : 'ARROWS: BEST ONLY');
            });
        });

        // arrow mode cards
        widget.querySelectorAll('.arrow-mode-card').forEach((card) => {
            card.addEventListener('click', function () {
                T.arrowMode = this.dataset.mode;
                widget.querySelectorAll('.arrow-mode-card').forEach((c) => {
                    c.classList.remove('active');
                    c.setAttribute('aria-pressed', 'false');
                });
                this.classList.add('active');
                this.setAttribute('aria-pressed', 'true');
                chrome.storage.local.set({ arrowMode: T.arrowMode });
                showStatusNotification(`ARROW MODE: ${T.arrowMode.toUpperCase()}`);
                if (T.arrows.length) D.draw(true);
                updateInfoDisplay();
            });
        });

        // arrow color cards
        widget.querySelectorAll('.arrow-color-card').forEach((card) => {
            card.addEventListener('click', function () {
                T.arrowColor = this.dataset.color;
                widget.querySelectorAll('.arrow-color-card').forEach((c) => {
                    c.classList.remove('selected');
                    c.setAttribute('aria-pressed', 'false');
                });
                this.classList.add('selected');
                this.setAttribute('aria-pressed', 'true');
                chrome.storage.local.set({ arrowColor: T.arrowColor });
                const names = { '#00f2ff': 'CYAN', '#00ff88': 'GREEN', '#ff00ff': 'MAGENTA', '#ffff00': 'YELLOW', '#ff8800': 'ORANGE' };
                showStatusNotification(`ARROW COLOR: ${names[T.arrowColor] || 'CUSTOM'}`);
                if (T.arrows.length) D.draw(true);
                renderCandidateLines(T.candidateLines);
                updateInfoDisplay();
            });
        });

        // play style cards (style tab).
        widget.querySelectorAll('.style-card').forEach((card) => {
            card.addEventListener('click', function () {
                const style = this.dataset.style;
                widget.querySelectorAll('.style-card').forEach((c) => {
                    c.classList.remove('active');
                    c.setAttribute('aria-pressed', 'false');
                });
                this.classList.add('active');
                this.setAttribute('aria-pressed', 'true');
                T.playStyle = style;
                chrome.storage.local.set({ playStyle: style });
                Eng.setPlayStyle(style);
                const labels = { balanced: 'BALANCED', aggressive: 'AGGRESSIVE', defensive: 'DEFENSIVE' };
                showStatusNotification(`PLAY STYLE: ${labels[style] || style.toUpperCase()}`);
                updateInfoDisplay();
            });
        });

        // eval bar switch (eval tab). role="switch" + aria-checked.
        const evalSwitch = widget.querySelector('#eval-switch');
        if (evalSwitch) evalSwitch.addEventListener('click', function () {
            const on = this.getAttribute('aria-checked') !== 'true';
            this.setAttribute('aria-checked', on ? 'true' : 'false');
            chrome.storage.local.set({ evalBar: on });
            if (window.SusanooEval) window.SusanooEval.setEnabled(on);
            T.evalBar = on;
            showStatusNotification(`EVAL BAR: ${on ? 'ON' : 'OFF'}`);
        });

        // theme cards (eval tab).
        widget.querySelectorAll('.theme-card').forEach((card) => {
            card.addEventListener('click', function () {
                const theme = this.dataset.theme;
                widget.querySelectorAll('.theme-card').forEach((c) => {
                    c.classList.remove('active');
                    c.setAttribute('aria-pressed', 'false');
                });
                this.classList.add('active');
                this.setAttribute('aria-pressed', 'true');
                chrome.storage.local.set({ theme });
                applyTheme(theme);
                showStatusNotification(`THEME: ${theme.toUpperCase()}`);
            });
        });
    }

    // restore saved preferences from chrome.storage.
    function loadWidgetSettings() {
        chrome.storage.local.get(['elo', 'arrowMode', 'arrowColor', 'theme', 'engineMode', 'playStyle', 'evalBar', 'timePreset', 'timeMovetime', 'timeDepth', 'autoPlayDelay', 'openingBook', 'linesMode', 'humanize'], (result) => {
            const widget = document.getElementById('susanoo-widget');
            if (!widget) return;

            // restore elo level
            if (result.elo) {
                const idx = Eng.ELO_LEVELS.indexOf(parseInt(result.elo));
                if (idx !== -1) currentEloIndex = idx;
            }
            renderStrength(widget);

            // restore arrow mode (arrow or highlight)
            if (result.arrowMode) {
                T.arrowMode = result.arrowMode;
                widget.querySelectorAll('.arrow-mode-card').forEach((c) => {
                    const on = c.dataset.mode === result.arrowMode;
                    c.classList.toggle('active', on);
                    c.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
            }

            // restore arrow color
            if (result.arrowColor) {
                T.arrowColor = result.arrowColor;
                widget.querySelectorAll('.arrow-color-card').forEach((c) => {
                    const on = c.dataset.color === result.arrowColor;
                    c.classList.toggle('selected', on);
                    c.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
            }

            // restore arrows-on-board mode (all 3 lines vs best only)
            T.showAllLines = result.linesMode !== 'best';
            const linesMode = T.showAllLines ? 'all' : 'best';
            widget.querySelectorAll('.lines-mode-btn').forEach((b) => {
                const on = b.dataset.lines === linesMode;
                b.classList.toggle('active', on);
                b.setAttribute('aria-pressed', on ? 'true' : 'false');
            });

            // paint the candidate list with whatever is already collected
            renderCandidateLines(T.candidateLines);

            // restore engine mode (samurai / shogun / oni), migrating
            // values stored by older versions (account/combat/threat)
            if (result.engineMode) {
                const legacyModes = { account: 'samurai', combat: 'shogun', threat: 'oni' };
                const restoredMode = legacyModes[result.engineMode] || result.engineMode;
                T.currentMode = restoredMode;
                T.shogunMode = (restoredMode === 'shogun');
                widget.querySelectorAll('.mode-btn').forEach((b) => {
                    const on = b.dataset.mode === restoredMode;
                    b.classList.toggle('active', on);
                    b.setAttribute('aria-pressed', on ? 'true' : 'false');
                });
                if (T.shogunMode && T.engineReady) Eng.applyShogunConfig();
            }

            // restore play style (default: balanced)
            const style = result.playStyle || 'balanced';
            if (Eng.PLAY_STYLES[style]) T.playStyle = style;
            widget.querySelectorAll('.style-card').forEach((c) => {
                const on = c.dataset.style === T.playStyle;
                c.classList.toggle('active', on);
                c.setAttribute('aria-pressed', on ? 'true' : 'false');
            });

            // restore humanize (default: on)
            T.humanize = result.humanize !== false;
            {
                const humanizeBtn = widget.querySelector('#humanize-btn');
                if (humanizeBtn) humanizeBtn.setAttribute('aria-checked', T.humanize ? 'true' : 'false');
            }

            // restore opening book (default: on)
            T.openingBook = result.openingBook !== false;
            {
                const openingBtn = widget.querySelector('#opening-btn');
                if (openingBtn) openingBtn.setAttribute('aria-checked', T.openingBook ? 'true' : 'false');
            }

            // restore time control preset + custom ms
            T.timePreset = result.timePreset || 'off';
            if (typeof result.timeMovetime === 'number' && result.timeMovetime > 0) T.timeMovetime = result.timeMovetime;
            T.timeDepth = (typeof result.timeDepth === 'number' && result.timeDepth > 0) ? result.timeDepth : null;
            if (typeof result.autoPlayDelay === 'number' && Number.isFinite(result.autoPlayDelay)) {
                T.autoPlayDelay = result.autoPlayDelay;
            }
            renderAutoPlayDelay(widget);
            widget.querySelectorAll('.time-chip').forEach((c) => {
                const on = c.dataset.time === T.timePreset;
                c.classList.toggle('active', on);
                c.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            {
                const preset = Eng.TIME_PRESETS[T.timePreset] || Eng.TIME_PRESETS.off;
                const active = !!(preset && preset.movetime);
                const msRow = widget.querySelector('#time-ms-row');
                if (msRow) msRow.style.display = active ? 'flex' : 'none';
                const msVal = widget.querySelector('#time-ms-value');
                if (msVal) msVal.textContent = T.timeMovetime;
                renderDepth();
            }

            // restore eval bar (default: on)
            const evalOn = result.evalBar !== false;
            T.evalBar = evalOn;
            if (window.SusanooEval) window.SusanooEval.setEnabled(evalOn);
            const evalSwitch = widget.querySelector('#eval-switch');
            if (evalSwitch) evalSwitch.setAttribute('aria-checked', evalOn ? 'true' : 'false');

            // restore theme (default: dark)
            const theme = result.theme || 'dark';
            applyTheme(theme);
            widget.querySelectorAll('.theme-card').forEach((c) => {
                const on = c.dataset.theme === theme;
                c.classList.toggle('active', on);
                c.setAttribute('aria-pressed', on ? 'true' : 'false');
            });

            updateInfoDisplay();
        });
    }

    // update the status dot (green = connected, red = disconnected).
    // called by engine.js when stockfish sends 'uciok' or errors out.
    function updateStatus(connected) {
        const widget = document.getElementById('susanoo-widget');
        if (!widget) return;
        const dot = widget.querySelector('#widget-status-dot');
        if (dot) {
            dot.classList.toggle('connected', connected);
            dot.setAttribute('aria-label', connected ? 'Engine connected' : 'Engine disconnected');
        }
        const statusDot = widget.querySelector('#info-status .status-dot');
        const statusText = widget.querySelector('#info-status .status-text');
        if (statusDot) statusDot.classList.toggle('connected', connected);
        if (statusText) statusText.textContent = connected ? 'Connected' : 'Disconnected';
    }

    // toast notification that appears briefly at the top of the page.
    // auto-removes after 2 seconds. only one visible at a time.
    function showStatusNotification(text) {
        const existing = document.querySelector('.status-notification');
        if (existing) existing.remove();
        const el = document.createElement('div');
        el.className = 'status-notification';
        el.setAttribute('role', 'status');
        el.setAttribute('aria-live', 'polite');
        el.innerHTML = `<div class="status-notification-text">${text}</div>`;
        document.body.appendChild(el);
        setTimeout(() => el.remove(), 2000);
    }

    // refresh the INFO tab with current values.
    function updateInfoDisplay() {
        const widget = document.getElementById('susanoo-widget');
        if (!widget) return;
        const infoElo = widget.querySelector('#info-elo');
        if (infoElo) infoElo.textContent = Eng.ELO_LEVELS[currentEloIndex];
        const infoMode = widget.querySelector('#info-arrow-mode');
        if (infoMode) infoMode.textContent = T.arrowMode === 'arrow' ? 'Arrow' : 'Highlight';
        const infoColor = widget.querySelector('#info-arrow-color');
        if (infoColor) {
            const names = { '#00f2ff': 'Cyan', '#00ff88': 'Green', '#ff00ff': 'Magenta', '#ffff00': 'Yellow', '#ff8800': 'Orange' };
            infoColor.innerHTML = `<span class="color-indicator" style="background:${T.arrowColor};"></span><span>${names[T.arrowColor] || 'Custom'}</span>`;
        }
        const infoLines = widget.querySelector('#info-lines-mode');
        if (infoLines) infoLines.textContent = T.showAllLines ? 'All 3' : 'Best only';
        const infoStyle = widget.querySelector('#info-play-style');
        if (infoStyle) {
            const styleCfg = (Eng.PLAY_STYLES && Eng.PLAY_STYLES[T.playStyle]) || { label: 'BALANCED' };
            infoStyle.textContent = styleCfg.label.charAt(0) + styleCfg.label.slice(1).toLowerCase();
        }
        const infoTime = widget.querySelector('#info-time-control');
        if (infoTime) {
            const preset = (Eng.TIME_PRESETS && Eng.TIME_PRESETS[T.timePreset]) || { label: 'OFF', movetime: null };
            const depth = T.timeDepth || (Eng.effectiveDepth ? Eng.effectiveDepth() : '—');
            const label = preset.movetime ? `${preset.label} · ${T.timeMovetime}MS` : 'OFF';
            infoTime.textContent = `${label} · D${depth}`;
        }
    }

    // live accuracy readout — called by accuracy.js after each scored move.
    // `acc` = { w: { accuracy, moves }, b: { accuracy, moves } }.
    function updateAccuracy(acc) {
        const widget = document.getElementById('susanoo-widget');
        if (!widget || !acc) return;
        const you = T.myTurnColor || (window.SusanooBoard && window.SusanooBoard.getPlayerColor()) || null;

        const fmtPct = (v) => (v == null ? '—' : v.toFixed(1) + '%');
        const fmtCnt = (n) => (n ? `(${n})` : '');

        const wEl = widget.querySelector('#acc-white');
        const bEl = widget.querySelector('#acc-black');
        if (wEl) wEl.textContent = fmtPct(acc.w.accuracy);
        if (bEl) bEl.textContent = fmtPct(acc.b.accuracy);
        const wCnt = widget.querySelector('#acc-white-cnt');
        const bCnt = widget.querySelector('#acc-black-cnt');
        if (wCnt) wCnt.textContent = fmtCnt(acc.w.moves);
        if (bCnt) bCnt.textContent = fmtCnt(acc.b.moves);

        const wName = widget.querySelector('#acc-name-white');
        const bName = widget.querySelector('#acc-name-black');
        if (wName) wName.textContent = (you === 'w') ? 'YOU' : 'WHITE';
        if (bName) bName.textContent = (you === 'b') ? 'YOU' : 'BLACK';

        const wCol = widget.querySelector('#acc-col-white');
        const bCol = widget.querySelector('#acc-col-black');
        if (wCol) wCol.classList.toggle('mine', you === 'w');
        if (bCol) bCol.classList.toggle('mine', you === 'b');

        const fmtInfo = (s) => (s.accuracy == null ? '—' : `${s.accuracy.toFixed(1)}% · ${s.moves} moves`);
        const iw = widget.querySelector('#info-acc-white');
        const ib = widget.querySelector('#info-acc-black');
        if (iw) iw.textContent = fmtInfo(acc.w);
        if (ib) ib.textContent = fmtInfo(acc.b);
    }

    // set auto play on/off and sync the switch. used by the switch
    // itself and by autoplay.js when a move fails to register.
    function setAutoPlay(on, message) {
        T.autoPlay = !!on;
        const btn = document.querySelector('#autoplay-btn');
        if (btn) btn.setAttribute('aria-checked', on ? 'true' : 'false');
        if (on) renderAutoPlayDelay();
        if (window.SusanooAutoPlay) window.SusanooAutoPlay.setEnabled(!!on);
        showStatusNotification(message || (on ? 'AUTOPLAY: ON' : 'AUTOPLAY: OFF'));
    }

    // public API — other modules call these to update the widget
    window.SusanooWidget = {
        createFloatingWidget, updateStatus, showStatusNotification,
        updateInfoDisplay, updateAccuracy, updateCandidateLines: renderCandidateLines,
        setAutoPlay
    };
})();
