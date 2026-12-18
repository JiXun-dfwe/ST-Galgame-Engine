/**
 * Decoupled Key-Lock system for Raging Loop / loop-mystery gameplay.
 * Works as an optional companion to @choice without modifying @choice syntax.
 *
 * Pending locks are synced deterministically to SillyTavern's native local
 * variable (local:pending_locks) so players can read and inject them via
 * their own Prompt Template (EJS) without hardcoded prompt injection.
 */

export const LOCAL_KEYS_VAR = 'keys';
export const PENDING_LOCKS_VAR = 'pending_locks';

export function parseLocalKeys(raw) {
    if (!raw) return [];
    if (Array.isArray(raw)) {
        return [...new Set(raw.map(x => String(x ?? '').trim()).filter(Boolean))];
    }
    const str = String(raw).trim();
    if (!str) return [];
    if (str.startsWith('[')) {
        try {
            const arr = JSON.parse(str);
            if (Array.isArray(arr)) {
                return [...new Set(arr.map(x => String(x ?? '').trim()).filter(Boolean))];
            }
        } catch { /* fallback below */ }
    }
    return [...new Set(str.split(/[,，|;\r\n]+/).map(x => x.trim()).filter(Boolean))];
}

export function hasUnlockedKey(localKeys, keyId) {
    const clean = String(keyId || '').trim();
    if (!clean) return true;
    return parseLocalKeys(localKeys).includes(clean);
}

export function normalizePendingLocks(raw) {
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
        const key = String(k || '').trim();
        if (!key) continue;
        if (typeof v === 'string') out[key] = { key, desc: v.trim(), mesId: null };
        else if (v && typeof v === 'object') {
            out[key] = { key, desc: String(v.desc || '').trim(), mesId: typeof v.mesId === 'number' ? v.mesId : null };
        } else out[key] = { key, desc: '', mesId: null };
    }
    return out;
}

export function registerPendingLock(locksMap, { key = '', desc = '', mesId = null } = {}) {
    const cleanKey = String(key || '').trim();
    if (!cleanKey) return normalizePendingLocks(locksMap);
    const next = normalizePendingLocks(locksMap);
    next[cleanKey] = {
        key: cleanKey,
        desc: String(desc || next[cleanKey]?.desc || '').trim(),
        mesId: typeof mesId === 'number' ? mesId : (next[cleanKey]?.mesId ?? null),
    };
    return next;
}

export function pruneUnlockedLocks(locksMap, localKeys) {
    const cur = normalizePendingLocks(locksMap);
    const unlocked = new Set(parseLocalKeys(localKeys));
    const next = {};
    for (const [k, entry] of Object.entries(cur)) {
        if (!unlocked.has(k)) next[k] = entry;
    }
    return next;
}

export function serializePendingLocks(locksMap) {
    const entries = Object.values(normalizePendingLocks(locksMap));
    if (!entries.length) return '';
    const flat = {};
    for (const entry of entries) flat[entry.key] = entry.desc || '';
    return JSON.stringify(flat);
}

export function applyChoiceLocksToOverlay(overlayEl, locks = [], localKeys = []) {
    if (!overlayEl || !Array.isArray(locks) || !locks.length) return;
    const buttons = Array.from(overlayEl.querySelectorAll('.stge-choice-btn'));
    if (!buttons.length) return;
    const unlocked = new Set(parseLocalKeys(localKeys));
    for (const lock of locks) {
        const key = String(lock?.key || '').trim();
        if (!key) continue;
        const idx = Math.max(0, Math.min(buttons.length - 1, (Number(lock?.target) || 1) - 1));
        const btn = buttons[idx];
        if (!btn) continue;
        if (unlocked.has(key)) {
            btn.classList.add('is-unlocked');
            const badge = overlayEl.ownerDocument.createElement('span');
            badge.className = 'stge-choice-lock-tag is-unlocked';
            badge.textContent = '已解锁';
            btn.appendChild(badge);
        } else {
            btn.classList.add('is-locked');
            btn.disabled = true;
            btn.title = lock?.desc ? `未解锁：${lock.desc}` : `需要钥匙：${key}`;
            const badge = overlayEl.ownerDocument.createElement('span');
            badge.className = 'stge-choice-lock-tag';
            badge.textContent = '已上锁';
            btn.appendChild(badge);
        }
    }
}
