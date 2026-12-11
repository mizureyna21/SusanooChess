let currentElo = '1000';
let arrowMode = 'highlight';
let arrowColor = '#00f2ff';

// Load settings
chrome.storage.local.get(['elo', 'arrowMode', 'arrowColor'], (result) => {
    if (result.elo) {
        currentElo = result.elo;
    }
    if (result.arrowMode) {
        arrowMode = result.arrowMode;
    }
    if (result.arrowColor) {
        arrowColor = result.arrowColor;
    }
});

// ============================================================
// susanoo :: auto play trusted input (chrome.debugger / CDP)
// ============================================================
// the chess.com board accepts synthetic (untrusted) pointer
// events only far enough to select a piece; its drag/drop does
// not complete from dispatchEvent. Input.dispatchMouseEvent
// goes through the browser input pipeline, so the page sees
// genuine trusted mouse events — the same kind a real click
// produces. attaching shows Chrome's standard debugging banner
// for as long as auto play is on.
// ============================================================

async function attachDebugger(tabId) {
    try {
        await chrome.debugger.attach({ tabId }, '1.3');
        return true;
    } catch (e) {
        const msg = String((e && e.message) || e);
        // already attached by this extension (e.g. service worker restarted)
        if (/already attached/i.test(msg)) return true;
        console.warn('[Susanoo] autoplay attach failed', msg);
        return false;
    }
}

async function detachDebugger(tabId) {
    try { await chrome.debugger.detach({ tabId }); } catch (e) {}
}

function sleepMs(ms) {
    return new Promise(r => setTimeout(r, ms));
}

// steps: [{ type:'move'|'press'|'release', x, y, button?, delay? }]
async function dispatchSequence(tabId, steps) {
    if (!(await attachDebugger(tabId))) return false;
    try {
        for (const s of steps) {
            if (s.delay) await sleepMs(s.delay);
            const type = s.type === 'press' ? 'mousePressed'
                       : s.type === 'release' ? 'mouseReleased' : 'mouseMoved';
            await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', {
                type, x: s.x, y: s.y, modifiers: 0,
                button: type === 'mouseMoved' ? (s.button || 'none') : 'left',
                clickCount: type === 'mouseMoved' ? 0 : 1
            });
        }
        return true;
    } catch (e) {
        console.warn('[Susanoo] autoplay dispatch failed', String((e && e.message) || e));
        return false;
    }
}

// Message handler
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return true;
    if (msg.type === 'SET_ELO' && msg.elo) {
        currentElo = msg.elo;
        chrome.storage.local.set({ elo: msg.elo });
        chrome.tabs.query({ url: '*://www.chess.com/*' }, (tabs) => {
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, {
                    type: 'SET_ELO',
                    elo: msg.elo
                }).catch(() => {});
            });
        });
        sendResponse({ success: true });
    } else if (msg.type === 'SET_ARROW_MODE') {
        arrowMode = msg.mode;
        chrome.storage.local.set({ arrowMode: msg.mode });
        sendResponse({ success: true });
    } else if (msg.type === 'SET_ARROW_COLOR') {
        arrowColor = msg.color;
        chrome.storage.local.set({ arrowColor: msg.color });
        sendResponse({ success: true });
    } else if (msg.type === 'SET_EVAL_BAR') {
        chrome.tabs.query({ url: '*://www.chess.com/*' }, (tabs) => {
            tabs.forEach(tab => {
                chrome.tabs.sendMessage(tab.id, {
                    type: 'SET_EVAL_BAR',
                    enabled: msg.enabled
                }).catch(() => {});
            });
        });
        sendResponse({ success: true });
    } else if (msg.type === 'SUSANOO_AUTOPLAY_ATTACH') {
        const tabId = sender.tab && sender.tab.id;
        if (!tabId) sendResponse({ ok: false });
        else attachDebugger(tabId).then(ok => sendResponse({ ok }));
    } else if (msg.type === 'SUSANOO_AUTOPLAY_DETACH') {
        const tabId = sender.tab && sender.tab.id;
        if (!tabId) sendResponse({ ok: false });
        else detachDebugger(tabId).then(() => sendResponse({ ok: true }));
    } else if (msg.type === 'SUSANOO_AUTOPLAY_SEQUENCE') {
        const tabId = sender.tab && sender.tab.id;
        const steps = Array.isArray(msg.steps)
            ? msg.steps.slice(0, 60).filter(s => s && Number.isFinite(s.x) && Number.isFinite(s.y))
            : [];
        if (!tabId || !steps.length) sendResponse({ ok: false });
        else dispatchSequence(tabId, steps).then(ok => sendResponse({ ok }));
    } else if (msg.type === 'GET_STATUS') {
        sendResponse({ ready: true, elo: currentElo });
    }
    
    return true;
});
