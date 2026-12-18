import { getStContext } from './st-context.js';
import { AT_DIRECTIVE_NAMES } from './constants.js';
import { stripCueMarkup } from './script-parser.js';

const RE_HAS_GAL_MARKUP = new RegExp(`<\\/?vn_script>|@(?:${AT_DIRECTIVE_NAMES.join('|')})\\s*\\(`, 'i');
const RE_SEARCH_FONT = /<font\b[^>]*class=["'][^"']*timelines-text-search-match[^"']*["'][^>]*>[\s\S]*?<\/font>/gi;

export function isTimelinesModalOpen() {
    const modal = document.getElementById('timelinesModal');
    if (!modal) return false;
    if (modal.style.display === 'none') return false;
    try {
        return getComputedStyle(modal).display !== 'none';
    } catch {
        return modal.style.display === 'block';
    }
}

export function isTimelinesInstalled() {
    if (document.getElementById('show_timeline_view')) return true;
    const ctx = getStContext();
    return Boolean(ctx?.SlashCommandParser?.commands?.tl);
}

export function openTimelinesModal() {
    const btn = document.getElementById('show_timeline_view');
    if (btn) {
        btn.click();
        return true;
    }
    const ctx = getStContext();
    if (typeof ctx?.executeSlashCommandsWithOptions === 'function' && ctx?.SlashCommandParser?.commands?.tl) {
        ctx.executeSlashCommandsWithOptions('/tl');
        return true;
    }
    window.toastr?.info('未检测到 Timelines 插件', 'ST Galgame Engine');
    return false;
}

/**
 * Clean `<vn_script>` & `@cmd(...)` cues inside Timelines Tippy previews
 * while preserving Timelines' `<font class="timelines-text-search-match">` highlights.
 */
export function cleanTimelinesPreviewHtml(rawHtml) {
    const html = String(rawHtml ?? '');
    if (!RE_HAS_GAL_MARKUP.test(html)) return null;

    // Extract optional bg / bgm tags for a compact scene summary pill
    const bgMatch = /@bg\s*\(\s*([^,)，)]+)/i.exec(html);
    const bgmMatch = /@bgm\s*\(\s*([^,)，)]+)/i.exec(html);
    const pills = [];
    if (bgMatch?.[1]) pills.push(`场景: ${bgMatch[1].trim()}`);
    if (bgmMatch?.[1] && bgmMatch[1].trim().toLowerCase() !== 'stop') pills.push(`音乐: ${bgmMatch[1].trim()}`);

    // Protect search-match <font> tags using placeholders
    const tokens = [];
    let working = html.replace(RE_SEARCH_FONT, (match) => {
        const idx = tokens.length;
        tokens.push(match);
        return `\u0000STGE_TOK_${idx}\u0000`;
    });

    working = stripCueMarkup(
        working
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/&lt;\/?vn_script&gt;/gi, '')
    ).replace(/^([^\s:：()（）@\[\]\n]{1,24})\s*[:：]/gm, '<b>$1</b>：');

    working = working.replace(/\u0000STGE_TOK_(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || '');
    working = working.replace(/\n/g, '<br>');

    const pillHtml = pills.length
        ? `<div class="stge-tl-scene-pill">${pills.map(p => `<span>${p.replace(/</g, '&lt;')}</span>`).join(' · ')}</div>`
        : '';

    return `${pillHtml}${working}`;
}

function findTopVisibleMessageId() {
    const chatEl = document.getElementById('chat');
    if (!chatEl) return null;
    const chatRect = chatEl.getBoundingClientRect();
    const targetTop = chatRect.top + 24;
    let bestId = null;
    let bestDist = Infinity;

    for (const mes of chatEl.querySelectorAll('.mes[mesid]')) {
        const rect = mes.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const dist = Math.abs(rect.top - targetTop);
        if (dist < bestDist) {
            bestDist = dist;
            const id = Number(mes.getAttribute('mesid'));
            if (!Number.isNaN(id)) bestId = id;
        }
    }
    return bestId;
}

export function attachTimelinesBridge({ getContext, getSettings, restoreFloorSnapshot }) {
    if (typeof document === 'undefined' || typeof MutationObserver !== 'function') return () => {};

    let pendingJumpTimer = null;
    let jumpUnlockFallbackTimer = null;
    let pendingChatId = '';
    let isJumpUnlockActive = false;

    const releaseJumpUnlock = () => {
        isJumpUnlockActive = false;
        if (jumpUnlockFallbackTimer) {
            clearTimeout(jumpUnlockFallbackTimer);
            jumpUnlockFallbackTimer = null;
        }
        document.body?.classList.remove('stge-tl-jumping');
    };

    const beginJumpUnlock = (fallbackMs = 2600) => {
        if (!getSettings?.().enabled) return;
        isJumpUnlockActive = true;
        document.body?.classList.add('stge-tl-jumping');
        if (jumpUnlockFallbackTimer) clearTimeout(jumpUnlockFallbackTimer);
        jumpUnlockFallbackTimer = setTimeout(() => {
            jumpUnlockFallbackTimer = null;
            if (!isTimelinesModalOpen()) {
                releaseJumpUnlock();
            }
        }, fallbackMs);
    };

    const cleanTippyElement = (root) => {
        if (!root || !isTimelinesModalOpen()) return;
        const targets = root.matches?.('.mes_text')
            ? [root]
            : Array.from(root.querySelectorAll?.('.tippy-box .mes_text') || []);
        for (const el of targets) {
            if (el.dataset.stgeTlCleaned === '1') continue;
            const cleaned = cleanTimelinesPreviewHtml(el.innerHTML);
            if (cleaned !== null) {
                el.innerHTML = cleaned;
            }
            el.dataset.stgeTlCleaned = '1';
        }
    };

    const observer = new MutationObserver((mutations) => {
        if (!isTimelinesModalOpen()) return;
        for (const mut of mutations) {
            for (const node of mut.addedNodes) {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    cleanTippyElement(node);
                }
            }
        }
    });
    observer.observe(document.body, { childList: true, subtree: false });

    const finishJumpAndSync = (mesId) => {
        if (mesId !== null) {
            window.STGalgameEngine?.setActiveViewFloor?.(mesId, { waitFrame: false });
        }
        releaseJumpUnlock();
        if (mesId !== null) {
            restoreFloorSnapshot?.(mesId);
        }
    };

    const scheduleSameChatStageSync = (delayMs = 680) => {
        if (!getSettings?.().enabled) return;
        beginJumpUnlock(Math.max(2600, delayMs + 1500));
        const ctx = getContext?.();
        pendingChatId = typeof ctx?.getCurrentChatId === 'function' ? String(ctx.getCurrentChatId() || '') : '';
        if (pendingJumpTimer) clearTimeout(pendingJumpTimer);
        pendingJumpTimer = setTimeout(() => {
            pendingJumpTimer = null;
            if (!getSettings?.().enabled) {
                releaseJumpUnlock();
                return;
            }
            if (isTimelinesModalOpen()) return;
            const nowCtx = getContext?.();
            const nowChatId = typeof nowCtx?.getCurrentChatId === 'function' ? String(nowCtx.getCurrentChatId() || '') : '';
            if (pendingChatId && nowChatId && pendingChatId !== nowChatId) return;
            const mesId = findTopVisibleMessageId();
            finishJumpAndSync(mesId);
        }, delayMs);
    };

    const onDocClick = (e) => {
        const navBtn = e.target?.closest?.('.tippy-box button[title^="Find and open this message"], .cy-context-menus-cxt-menu');
        if (navBtn) {
            scheduleSameChatStageSync(680);
        }
    };

    const onDocDblClick = (e) => {
        if (e.target?.closest?.('#timelinesModal #networkContainer')) {
            scheduleSameChatStageSync(680);
        }
    };

    const onDocKeyDown = () => {
        if (isTimelinesModalOpen() && getSettings?.().enabled) {
            beginJumpUnlock(2200);
        }
    };

    document.addEventListener('click', onDocClick, true);
    document.addEventListener('dblclick', onDocDblClick, true);
    document.addEventListener('keydown', onDocKeyDown, true);

    const ctx = getContext?.();
    const onChatChanged = () => {
        if (pendingJumpTimer) {
            clearTimeout(pendingJumpTimer);
            pendingJumpTimer = null;
        }
        // Cross-chat jump: Timelines runs its visibility loop AFTER CHAT_CHANGED finishes.
        // Keep stge-tl-jumping active briefly so navigateToMessage() finishes without hanging,
        // then lock single-floor view onto the landed message.
        if (isJumpUnlockActive && getSettings?.().enabled) {
            beginJumpUnlock(2400);
            pendingJumpTimer = setTimeout(() => {
                pendingJumpTimer = null;
                if (!getSettings?.().enabled) {
                    releaseJumpUnlock();
                    return;
                }
                const mesId = findTopVisibleMessageId();
                finishJumpAndSync(mesId);
            }, 900);
        } else {
            releaseJumpUnlock();
        }
    };
    if (ctx?.eventSource && ctx?.event_types?.CHAT_CHANGED) {
        ctx.eventSource.on(ctx.event_types.CHAT_CHANGED, onChatChanged);
    }

    return () => {
        observer.disconnect();
        document.removeEventListener('click', onDocClick, true);
        document.removeEventListener('dblclick', onDocDblClick, true);
        document.removeEventListener('keydown', onDocKeyDown, true);
        if (pendingJumpTimer) clearTimeout(pendingJumpTimer);
        releaseJumpUnlock();
        if (ctx?.eventSource && ctx?.event_types?.CHAT_CHANGED) {
            ctx.eventSource.removeListener(ctx.event_types.CHAT_CHANGED, onChatChanged);
        }
    };
}
