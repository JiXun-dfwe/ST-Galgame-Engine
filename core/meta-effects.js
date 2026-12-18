/**
 * Fourth-wall / intrusive Meta effects controller & player behavior tracker.
 * All DOM mutations are ephemeral, snapshotted, and reverted via resetAll().
 */

const EYE_CURSOR_SVG = encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 28 28">'
    + '<ellipse cx="14" cy="14" rx="12" ry="7" fill="#0d0d14" stroke="#ff5c8a" stroke-width="1.8"/>'
    + '<circle cx="14" cy="14" r="4" fill="#ff5c8a"/>'
    + '<circle cx="14" cy="14" r="1.8" fill="#0d0d14"/>'
    + '<circle cx="15.5" cy="12.5" r="0.9" fill="#ffffff"/>'
    + '</svg>'
);

function escapeHtmlSafe(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getTimeBucketLabel(date = new Date()) {
    const h = date.getHours();
    if (h >= 0 && h < 5) return '深夜';
    if (h >= 5 && h < 9) return '清晨';
    if (h >= 9 && h < 12) return '上午';
    if (h >= 12 && h < 14) return '中午';
    if (h >= 14 && h < 18) return '下午';
    if (h >= 18 && h < 22) return '夜晚';
    return '深夜前';
}

function formatDurationShort(ms) {
    const sec = Math.max(0, Math.round(ms / 1000));
    if (sec < 60) return `${sec}秒`;
    const min = Math.round(sec / 60);
    if (min < 60) return `${min}分钟`;
    return `${(min / 60).toFixed(1).replace(/\.0$/, '')}小时`;
}

export function createMetaBehaviorTracker() {
    let state = {
        slCount: 0,
        lastSlAt: 0,
        swipeStreak: 0,
        lastSwipeAt: 0,
        awayCount: 0,
        lastAwayMs: 0,
        lastHiddenAt: 0,
        lastAlertChoice: '',
    };
    let onVisChange = null;
    let attachedDoc = null;

    function attach(doc = typeof document !== 'undefined' ? document : null) {
        if (!doc || attachedDoc === doc) return;
        detach();
        attachedDoc = doc;
        onVisChange = () => {
            if (doc.hidden) {
                state.lastHiddenAt = Date.now();
            } else if (state.lastHiddenAt > 0) {
                const elapsed = Date.now() - state.lastHiddenAt;
                state.lastHiddenAt = 0;
                if (elapsed >= 8000) {
                    state.awayCount += 1;
                    state.lastAwayMs = elapsed;
                }
            }
        };
        doc.addEventListener('visibilitychange', onVisChange);
    }

    function detach() {
        if (attachedDoc && onVisChange) {
            attachedDoc.removeEventListener('visibilitychange', onVisChange);
        }
        attachedDoc = null;
        onVisChange = null;
    }

    function recordBranchJump(now = Date.now()) {
        state.slCount += 1;
        state.lastSlAt = now;
    }

    function recordSwipe(now = Date.now()) {
        state.swipeStreak = (now - state.lastSwipeAt > 120000) ? 1 : state.swipeStreak + 1;
        state.lastSwipeAt = now;
    }

    function recordUserMessage() {
        state.swipeStreak = 0;
    }

    function recordAlertChoice(label = '') {
        state.lastAlertChoice = String(label || '').trim();
    }

    function getSnapshot() {
        return { ...state };
    }

    function reset() {
        state = {
            slCount: 0, lastSlAt: 0, swipeStreak: 0, lastSwipeAt: 0,
            awayCount: 0, lastAwayMs: 0, lastHiddenAt: 0, lastAlertChoice: '',
        };
    }

    function formatHint({ now = Date.now(), date = new Date(now) } = {}) {
        const parts = [];
        const bucket = getTimeBucketLabel(date);
        const hh = String(date.getHours()).padStart(2, '0');
        const mm = String(date.getMinutes()).padStart(2, '0');
        if (bucket === '深夜') parts.push(`玩家现实时间已进入${bucket}（${hh}:${mm}）`);
        if (state.slCount > 0 && now - state.lastSlAt < 300000) {
            parts.push(`玩家刚刚通过分支树回溯了剧情（本会话累计 ${state.slCount} 次 SL）`);
        }
        if (state.swipeStreak >= 2) {
            parts.push(`玩家刚刚连续重新生成/切换回复 ${state.swipeStreak} 次`);
        }
        if (state.lastAwayMs >= 15000) {
            parts.push(`玩家刚才曾切走窗口约 ${formatDurationShort(state.lastAwayMs)} 后回来`);
        }
        if (state.lastAlertChoice) {
            parts.push(`玩家在系统弹窗中选择了「${state.lastAlertChoice}」`);
        }
        if (!parts.length) return '';
        return `【元行为感知（仅在契合角色性格与剧情时自然吐槽，勿生硬播报）】\n- ${parts.join('\n- ')}`;
    }

    return {
        attach, detach, recordBranchJump, recordSwipe, recordUserMessage,
        recordAlertChoice, getSnapshot, formatHint, reset,
    };
}

export function applyBacklogGlitchToElement(containerEl, glitchState) {
    if (!containerEl) return;
    containerEl.classList.remove('stge-meta-backlog-redact', 'stge-meta-backlog-strike', 'stge-meta-backlog-corrupt');
    containerEl.querySelectorAll('.stge-meta-backlog-whisper').forEach(el => el.remove());
    containerEl.querySelectorAll('.stge-meta-redacted-line').forEach(el => el.classList.remove('stge-meta-redacted-line'));
    if (!glitchState || !glitchState.mode || glitchState.mode === 'off') return;

    const mode = String(glitchState.mode).toLowerCase();
    const whisperText = String(glitchState.text || '').trim();
    const lines = Array.from(containerEl.querySelectorAll('.stge-log-line, .stge-log-text, .stge-backlog-text, p'));

    if (mode === 'redact') {
        containerEl.classList.add('stge-meta-backlog-redact');
        lines.forEach((el, idx) => {
            if (idx % 2 === 1 && el.textContent && el.textContent.trim().length > 4) {
                el.classList.add('stge-meta-redacted-line');
            }
        });
    } else if (mode === 'strike') {
        containerEl.classList.add('stge-meta-backlog-strike');
        const target = lines[Math.max(0, lines.length - 1)];
        if (target && whisperText) {
            const note = containerEl.ownerDocument.createElement('span');
            note.className = 'stge-meta-backlog-whisper';
            note.textContent = whisperText;
            target.appendChild(note);
        }
    } else if (mode === 'corrupt') {
        containerEl.classList.add('stge-meta-backlog-corrupt');
        if (whisperText) {
            const banner = containerEl.ownerDocument.createElement('div');
            banner.className = 'stge-meta-backlog-whisper stge-meta-backlog-whisper--banner';
            banner.textContent = whisperText;
            containerEl.prepend(banner);
        }
    }
}

export function applyChoiceTamper(overlayEl, options = [], tamper = null, onAutoPick = null) {
    if (!overlayEl || !tamper || !tamper.mode || tamper.mode === 'off') return () => {};
    const mode = String(tamper.mode).toLowerCase();
    const buttons = Array.from(overlayEl.querySelectorAll('.stge-choice-btn'));
    if (!buttons.length) return () => {};

    const rawTarget = Number(tamper.target);
    const targetIdx = Number.isFinite(rawTarget) && rawTarget >= 1
        ? Math.min(buttons.length - 1, Math.floor(rawTarget) - 1)
        : 0;
    const targetBtn = buttons[targetIdx];
    const cleanups = [];
    const delayMs = Math.max(400, Math.min(30000, Number(tamper.delay) || 2200));

    if (mode === 'evade' && targetBtn) {
        let dodges = 0;
        const onEnter = () => {
            if (dodges >= 3) return;
            dodges += 1;
            const dx = (dodges % 2 === 0 ? -1 : 1) * (42 + dodges * 10);
            const dy = (dodges === 2 ? -18 : 14);
            targetBtn.classList.add('stge-choice-evade');
            targetBtn.style.transform = `translate(${dx}px, ${dy}px)`;
        };
        targetBtn.addEventListener('pointerenter', onEnter);
        cleanups.push(() => {
            targetBtn.removeEventListener('pointerenter', onEnter);
            targetBtn.style.transform = '';
            targetBtn.classList.remove('stge-choice-evade');
        });
    } else if (mode === 'rewrite' && targetBtn) {
        const originalLabel = targetBtn.textContent || '';
        const newText = String(tamper.text || '别选这个。').trim();
        const onEnter = () => {
            targetBtn.classList.add('stge-choice-rewritten');
            targetBtn.innerHTML = `<s class="stge-choice-old">${escapeHtmlSafe(originalLabel)}</s> <span class="stge-choice-new">${escapeHtmlSafe(newText)}</span>`;
        };
        targetBtn.addEventListener('pointerenter', onEnter, { once: true });
        cleanups.push(() => {
            targetBtn.removeEventListener('pointerenter', onEnter);
            targetBtn.classList.remove('stge-choice-rewritten');
        });
    } else if (mode === 'force' && targetBtn) {
        targetBtn.classList.add('stge-choice-force-target');
        const timer = setTimeout(() => {
            const opt = options[targetIdx];
            if (onAutoPick && opt) onAutoPick(opt);
            else targetBtn.click();
        }, delayMs);
        cleanups.push(() => {
            clearTimeout(timer);
            targetBtn.classList.remove('stge-choice-force-target');
        });
    } else if (mode === 'countdown' && targetBtn) {
        let left = Math.max(1, Math.ceil(delayMs / 1000));
        const badge = overlayEl.ownerDocument.createElement('span');
        badge.className = 'stge-choice-countdown-badge';
        badge.textContent = `${left}s`;
        targetBtn.classList.add('stge-choice-force-target');
        targetBtn.appendChild(badge);
        const iv = setInterval(() => {
            left -= 1;
            if (left <= 0) {
                clearInterval(iv);
                const opt = options[targetIdx];
                if (onAutoPick && opt) onAutoPick(opt);
                else targetBtn.click();
            } else {
                badge.textContent = `${left}s`;
            }
        }, 1000);
        cleanups.push(() => {
            clearInterval(iv);
            badge.remove();
            targetBtn.classList.remove('stge-choice-force-target');
        });
    }

    return () => {
        for (const fn of cleanups) {
            try { fn(); } catch { /* ignore */ }
        }
    };
}

export function createMetaEffectsController({ getSettings = () => ({}), tracker = null } = {}) {
    let originalTitle = null;
    let originalSendBtn = null;
    const originalCharNames = new Map();
    let originalInputState = null;
    let ghostTimer = null;
    let pendingChoiceTamper = null;
    let activeChoiceCleanup = null;
    let activeAlertClose = null;
    let activeCursorStyle = 'off';
    let gazeHandler = null;
    let backlogGlitch = { mode: 'off', text: '' };
    let whisperContainer = null;

    function doc() {
        return typeof document !== 'undefined' ? document : null;
    }

    function stopGhostType({ restoreInput = false } = {}) {
        if (ghostTimer) { clearInterval(ghostTimer); ghostTimer = null; }
        const d = doc();
        if (!d) return;
        const ta = d.getElementById('send_textarea');
        if (restoreInput && ta && originalInputState) {
            ta.readOnly = originalInputState.readOnly;
            ta.disabled = originalInputState.disabled;
            ta.placeholder = originalInputState.placeholder;
            originalInputState = null;
            ta.classList.remove('stge-meta-input-locked');
        }
    }

    function ghostType({ text = '', lock = false, sendLabel = '', speed = 55 } = {}) {
        const d = doc();
        if (!d) return;
        const ta = d.getElementById('send_textarea');
        if (!ta) return;
        stopGhostType({ restoreInput: true });
        const str = String(text || '');
        if (!str || /^(off|reset|clear|关闭|清除)$/i.test(str.trim())) {
            ta.value = '';
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            return;
        }
        if (lock) {
            originalInputState = { readOnly: ta.readOnly, disabled: ta.disabled, placeholder: ta.placeholder || '' };
            ta.readOnly = true;
            ta.classList.add('stge-meta-input-locked');
        }
        if (sendLabel) applyUiHijack({ target: 'send_btn', text: sendLabel });
        ta.value = '';
        let idx = 0;
        const stepMs = Math.max(18, Math.min(200, Number(speed) || 55));
        ghostTimer = setInterval(() => {
            idx += 1;
            ta.value = str.slice(0, idx);
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            if (idx >= str.length) {
                clearInterval(ghostTimer);
                ghostTimer = null;
                if (lock && originalInputState) setTimeout(() => stopGhostType({ restoreInput: true }), 1800);
            }
        }, stepMs);
    }

    function restoreUiTarget(target = 'all') {
        const d = doc();
        if (!d) return;
        const t = String(target || 'all').toLowerCase();
        if ((t === 'all' || t === 'title' || t === 'off' || t === 'reset') && originalTitle !== null) {
            d.title = originalTitle; originalTitle = null;
        }
        if ((t === 'all' || t === 'send_btn' || t === 'off' || t === 'reset') && originalSendBtn) {
            const btn = d.getElementById('send_but');
            if (btn) {
                btn.title = originalSendBtn.title;
                btn.removeAttribute('data-stge-hijack-label');
                btn.classList.remove('stge-meta-send-hijacked');
            }
            originalSendBtn = null;
        }
        if ((t === 'all' || t === 'char_name' || t === 'off' || t === 'reset') && originalCharNames.size) {
            for (const [el, prev] of originalCharNames.entries()) {
                if (el && el.isConnected) {
                    el.textContent = prev;
                    el.classList.remove('stge-meta-name-hijacked');
                }
            }
            originalCharNames.clear();
        }
    }

    function applyUiHijack({ target = 'title', text = '' } = {}) {
        const d = doc();
        if (!d) return;
        const t = String(target || 'title').trim().toLowerCase();
        const val = String(text || '');
        if (t === 'off' || t === 'reset' || t === 'clear' || /^(off|reset|clear|关闭|恢复)$/i.test(val.trim())) {
            restoreUiTarget(t === 'off' || t === 'reset' || t === 'clear' ? 'all' : t);
            return;
        }
        if (t === 'title') {
            if (originalTitle === null) originalTitle = d.title;
            d.title = val;
        } else if (t === 'send_btn' || t === 'send') {
            const btn = d.getElementById('send_but');
            if (!btn) return;
            if (!originalSendBtn) originalSendBtn = { title: btn.title || '' };
            btn.title = val;
            btn.setAttribute('data-stge-hijack-label', val);
            btn.classList.add('stge-meta-send-hijacked');
        } else if (t === 'char_name' || t === 'name') {
            d.querySelectorAll('.last_mes .ch_name .name_text, #chat .mes:last-child .ch_name .name_text').forEach((el) => {
                if (!originalCharNames.has(el)) originalCharNames.set(el, el.textContent || '');
                el.textContent = val;
                el.classList.add('stge-meta-name-hijacked');
            });
        }
    }

    function showFakeAlert({ title = '系统提示', body = '', buttons = ['确定'], style = 'native' } = {}) {
        const d = doc();
        if (!d) return Promise.resolve('');
        if (activeAlertClose) activeAlertClose('');
        const btnList = Array.isArray(buttons) && buttons.length
            ? buttons.map(b => String(b || '').trim()).filter(Boolean)
            : ['确定'];
        const isSystem = String(style || 'native').toLowerCase() === 'system';
        return new Promise((resolve) => {
            const backdrop = d.createElement('div');
            backdrop.className = `stge-meta-alert-backdrop ${isSystem ? 'is-system' : 'is-native'}`;
            backdrop.setAttribute('role', 'dialog');
            backdrop.setAttribute('aria-modal', 'true');
            const card = d.createElement('div');
            card.className = 'stge-meta-alert-card';
            const header = d.createElement('div');
            header.className = 'stge-meta-alert-header';
            header.innerHTML = `<span class="stge-meta-alert-icon">${isSystem ? '⚠' : '<i class="fa-solid fa-triangle-exclamation"></i>'}</span><span class="stge-meta-alert-title">${escapeHtmlSafe(title)}</span>`;
            const content = d.createElement('div');
            content.className = 'stge-meta-alert-body';
            content.textContent = String(body || '');
            const footer = d.createElement('div');
            footer.className = 'stge-meta-alert-actions';
            const close = (chosenLabel = '') => {
                d.removeEventListener('keydown', onKey, true);
                backdrop.remove();
                if (activeAlertClose === close) activeAlertClose = null;
                if (chosenLabel && tracker) tracker.recordAlertChoice(chosenLabel);
                resolve(chosenLabel);
            };
            activeAlertClose = close;
            const onKey = (e) => {
                if (e.key === 'Escape') { e.stopPropagation(); close('Esc'); }
            };
            d.addEventListener('keydown', onKey, true);
            btnList.forEach((label, i) => {
                const b = d.createElement('button');
                b.type = 'button';
                b.className = `stge-meta-alert-btn${i === 0 ? ' is-primary' : ''}`;
                b.textContent = label;
                b.addEventListener('click', (e) => { e.stopPropagation(); close(label); });
                footer.appendChild(b);
            });
            card.append(header, content, footer);
            backdrop.appendChild(card);
            d.body.appendChild(backdrop);
        });
    }

    function setChoiceTamper(config) {
        if (!config || !config.mode || String(config.mode).toLowerCase() === 'off') {
            pendingChoiceTamper = null; return;
        }
        pendingChoiceTamper = { ...config };
    }

    function consumeChoiceTamper() {
        const t = pendingChoiceTamper;
        pendingChoiceTamper = null;
        return t;
    }

    function attachChoiceTamper(overlayEl, options, tamper, onAutoPick) {
        if (activeChoiceCleanup) { activeChoiceCleanup(); activeChoiceCleanup = null; }
        activeChoiceCleanup = applyChoiceTamper(overlayEl, options, tamper, onAutoPick);
        return activeChoiceCleanup;
    }

    function clearCursorStyle() {
        const d = doc();
        if (!d) return;
        d.body.classList.remove('stge-meta-cursor-eye', 'stge-meta-cursor-glitch', 'stge-meta-cursor-hide');
        d.documentElement.style.removeProperty('--stge-meta-eye-cursor');
        if (gazeHandler) { d.removeEventListener('pointermove', gazeHandler); gazeHandler = null; }
        d.querySelectorAll('.stge-meta-gaze').forEach((el) => {
            el.style.removeProperty('--stge-gaze-x');
            el.style.removeProperty('--stge-gaze-y');
            el.classList.remove('stge-meta-gaze');
        });
        activeCursorStyle = 'off';
    }

    function setCursorStyle(style = 'off') {
        const d = doc();
        if (!d) return;
        clearCursorStyle();
        const s = String(style || 'off').trim().toLowerCase();
        if (!s || s === 'off' || s === 'reset' || s === 'none' || s === '关闭') return;
        activeCursorStyle = s;
        if (s === 'eye') {
            d.documentElement.style.setProperty('--stge-meta-eye-cursor', `url("data:image/svg+xml,${EYE_CURSOR_SVG}") 14 14, auto`);
            d.body.classList.add('stge-meta-cursor-eye');
        } else if (s === 'glitch') {
            d.body.classList.add('stge-meta-cursor-glitch');
        } else if (s === 'hide') {
            d.body.classList.add('stge-meta-cursor-hide');
        } else if (s === 'gaze') {
            gazeHandler = (e) => {
                const vw = Math.max(1, window.innerWidth || 1);
                const vh = Math.max(1, window.innerHeight || 1);
                const gx = (((e.clientX / vw) - 0.5) * 20).toFixed(2);
                const gy = (((e.clientY / vh) - 0.5) * 12).toFixed(2);
                d.querySelectorAll('#expression-holder, .prome-actor-motion').forEach((el) => {
                    el.classList.add('stge-meta-gaze');
                    el.style.setProperty('--stge-gaze-x', `${gx}px`);
                    el.style.setProperty('--stge-gaze-y', `${gy}px`);
                });
            };
            d.addEventListener('pointermove', gazeHandler, { passive: true });
        }
    }

    function showToastWhisper({ text = '', sender = '', notify = false } = {}) {
        const d = doc();
        if (!d) return;
        const msg = String(text || '').trim();
        if (!msg) return;
        if (!whisperContainer || !whisperContainer.isConnected) {
            whisperContainer = d.createElement('div');
            whisperContainer.className = 'stge-meta-whisper-stack';
            d.body.appendChild(whisperContainer);
        }
        const item = d.createElement('div');
        item.className = 'stge-meta-whisper-item';
        const head = sender ? `<div class="stge-meta-whisper-sender">${escapeHtmlSafe(sender)}</div>` : '';
        item.innerHTML = `${head}<div class="stge-meta-whisper-text">${escapeHtmlSafe(msg)}</div>`;
        item.addEventListener('click', () => item.remove());
        whisperContainer.appendChild(item);
        requestAnimationFrame(() => item.classList.add('is-visible'));
        setTimeout(() => {
            item.classList.remove('is-visible');
            setTimeout(() => item.remove(), 350);
        }, 4800);
        if (notify && d.hidden && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
            try { new Notification(sender || '来自酒馆的消息', { body: msg }); } catch { /* ignore */ }
        }
    }

    function setBacklogGlitch({ mode = 'off', text = '' } = {}) {
        const m = String(mode || 'off').trim().toLowerCase();
        if (!m || m === 'off' || m === 'reset' || m === 'clear' || m === '关闭') {
            backlogGlitch = { mode: 'off', text: '' }; return;
        }
        backlogGlitch = { mode: m, text: String(text || '').trim() };
    }

    function resetTransient() {
        if (activeChoiceCleanup) { activeChoiceCleanup(); activeChoiceCleanup = null; }
        pendingChoiceTamper = null;
        stopGhostType({ restoreInput: true });
    }

    function resetAll() {
        resetTransient();
        if (activeAlertClose) { activeAlertClose(''); activeAlertClose = null; }
        restoreUiTarget('all');
        clearCursorStyle();
        backlogGlitch = { mode: 'off', text: '' };
        if (whisperContainer) { whisperContainer.remove(); whisperContainer = null; }
    }

    return {
        ghostType, stopGhostType, applyUiHijack, restoreUiTarget, showFakeAlert,
        setChoiceTamper, consumeChoiceTamper, attachChoiceTamper,
        setCursorStyle, clearCursorStyle, showToastWhisper,
        setBacklogGlitch, getBacklogGlitch: () => ({ ...backlogGlitch }),
        applyBacklogGlitchToContainer: (el) => applyBacklogGlitchToElement(el, backlogGlitch),
        resetTransient, resetAll,
        getState: () => ({
            cursorStyle: activeCursorStyle,
            backlogGlitch: { ...backlogGlitch },
            hasPendingChoiceTamper: Boolean(pendingChoiceTamper),
        }),
        settings: getSettings,
    };
}
