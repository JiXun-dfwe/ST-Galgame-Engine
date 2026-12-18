/**
 * Decoupled countdown timer companion directive (@timer) for @choice.
 * Works alongside @choice without modifying @choice syntax or prompt text.
 *
 * When a @timer expires, the choice ID and its timeout option index are
 * persisted in SillyTavern's native local variable (local:timer_expired).
 * On branch rollback/replay, all non-timeout options remain permanently locked.
 */

export const TIMER_EXPIRED_VAR = 'timer_expired';

function _fnv1aHash(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(36);
}

export function computeTimerChoiceId({ anchor = '', options = [] } = {}) {
    const cleanAnchor = String(anchor || '').trim();
    if (cleanAnchor) return `anchor:${cleanAnchor}`;
    const sig = (Array.isArray(options) ? options : [])
        .map(o => String(o?.label || o?.raw || o || '').trim())
        .filter(Boolean)
        .join('|');
    return `choice:${_fnv1aHash(sig || 'empty')}`;
}

export function normalizeExpiredTimers(raw) {
    if (!raw) return {};
    let obj = raw;
    if (typeof raw === 'string') {
        const str = raw.trim();
        if (!str) return {};
        try { obj = JSON.parse(str); } catch { return {}; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
        const id = String(k || '').trim();
        const target = Math.max(1, Math.floor(Number(v) || 1));
        if (id) out[id] = target;
    }
    return out;
}

export function recordExpiredTimer(rawMap, choiceId, timeoutTarget = 1) {
    const id = String(choiceId || '').trim();
    if (!id) return normalizeExpiredTimers(rawMap);
    const next = normalizeExpiredTimers(rawMap);
    next[id] = Math.max(1, Math.floor(Number(timeoutTarget) || 1));
    return next;
}

export function serializeExpiredTimers(map) {
    const norm = normalizeExpiredTimers(map);
    return Object.keys(norm).length ? JSON.stringify(norm) : '';
}

export function getExpiredTimerTarget(rawMap, choiceId) {
    const id = String(choiceId || '').trim();
    if (!id) return null;
    const norm = normalizeExpiredTimers(rawMap);
    return Object.prototype.hasOwnProperty.call(norm, id) ? norm[id] : null;
}

export function applyExpiredTimerToOverlay(overlayEl, timeoutTarget = 1) {
    if (!overlayEl) return;
    const buttons = Array.from(overlayEl.querySelectorAll('.stge-choice-btn'));
    if (!buttons.length) return;
    const forcedIdx = Math.max(0, Math.min(buttons.length - 1, (Math.floor(Number(timeoutTarget) || 1)) - 1));
    const doc = overlayEl.ownerDocument;
    buttons.forEach((btn, i) => {
        if (i === forcedIdx) {
            btn.classList.add('is-timer-forced');
            btn.disabled = false;
            const badge = doc.createElement('span');
            badge.className = 'stge-choice-timer-tag is-forced';
            badge.textContent = '超时锁定';
            btn.appendChild(badge);
        } else {
            btn.classList.add('is-timer-missed');
            btn.disabled = true;
            btn.title = '已超时，错过此选项';
            const badge = doc.createElement('span');
            badge.className = 'stge-choice-timer-tag';
            badge.textContent = '已错过';
            btn.appendChild(badge);
        }
    });
}

export function attachChoiceTimer(overlayEl, options = [], timerConfig = null, { expiredTarget = null, onExpire = null, onPick = null } = {}) {
    if (!overlayEl || !Array.isArray(options) || !options.length) return () => {};
    if (expiredTarget != null) {
        applyExpiredTimerToOverlay(overlayEl, expiredTarget);
        return () => {};
    }
    if (!timerConfig) return () => {};

    const totalSec = Math.max(1, Number(timerConfig.seconds) || 10);
    const totalMs = totalSec * 1000;
    const rawTarget = Number(timerConfig.target);
    const timeoutIdx = rawTarget >= 1
        ? Math.max(0, Math.min(options.length - 1, Math.floor(rawTarget) - 1))
        : options.length - 1;
    const timeoutTarget = timeoutIdx + 1;

    const doc = overlayEl.ownerDocument;
    const barWrap = doc.createElement('div');
    barWrap.className = 'stge-choice-timer';
    const fill = doc.createElement('div');
    fill.className = 'stge-choice-timer-fill';
    const label = doc.createElement('span');
    label.className = 'stge-choice-timer-text';
    label.textContent = `${totalSec.toFixed(0)}s`;
    barWrap.appendChild(fill);
    barWrap.appendChild(label);
    overlayEl.insertBefore(barWrap, overlayEl.firstChild);

    let remainingMs = totalMs;
    let lastTs = Date.now();
    let done = false;

    const timerId = setInterval(() => {
        if (done) return;
        const now = Date.now();
        const dt = Math.max(0, now - lastTs);
        lastTs = now;
        if (doc.hidden) return;
        remainingMs = Math.max(0, remainingMs - dt);
        const ratio = totalMs > 0 ? remainingMs / totalMs : 0;
        fill.style.width = `${(ratio * 100).toFixed(1)}%`;
        const secLeft = Math.ceil(remainingMs / 1000);
        label.textContent = `${secLeft}s`;
        if (remainingMs <= 3000) barWrap.classList.add('is-urgent');
        if (remainingMs <= 0) {
            done = true;
            clearInterval(timerId);
            if (typeof onExpire === 'function') onExpire(timeoutTarget);
            applyExpiredTimerToOverlay(overlayEl, timeoutTarget);
            barWrap.remove();
            if (typeof onPick === 'function') onPick(options[timeoutIdx]);
        }
    }, 100);

    return () => {
        done = true;
        clearInterval(timerId);
        barWrap.remove();
    };
}
