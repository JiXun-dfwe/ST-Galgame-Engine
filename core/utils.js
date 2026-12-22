/**
 * Shared pure/DOM utility helpers for ST-Galgame-Engine.
 */

const LOG_PREFIX = '[ST-Galgame-Engine]';

export function logWarn(scope, message, ...args) {
    const tag = scope ? `${LOG_PREFIX} [${scope}]` : LOG_PREFIX;
    console.warn(`${tag} ${message}`, ...args);
}

export function logDebug(scope, message, ...args) {
    const tag = scope ? `${LOG_PREFIX} [${scope}]` : LOG_PREFIX;
    console.debug(`${tag} ${message}`, ...args);
}

export function normalizeRelativeFilePath(url) {
    const raw = String(url || '').trim().split('?')[0].split('#')[0];
    let rel = raw.replace(/^\/+/, '');
    try { rel = decodeURIComponent(rel); } catch (_) {}
    return rel;
}

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function readBlobAsDataUrl(blob, errorMessage = '读取文件失败') {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => {
            if (reader.error) { reject(reader.error); return; }
            resolve(String(reader.result || ''));
        };
        reader.onerror = () => reject(new Error(errorMessage));
        reader.readAsDataURL(blob);
    });
}

export async function readBlobAsBase64(blob, errorMessage = '读取文件失败') {
    const dataUrl = await readBlobAsDataUrl(blob, errorMessage);
    return dataUrl.replace(/^data:[^;]+;base64,/, '');
}

export function scrollMessageIntoChat(mesEl) {
    if (!mesEl) return;
    const chatEl = document.getElementById('chat');
    if (!chatEl) return;
    if (document.body.classList.contains('stge-single-floor')) {
        chatEl.scrollTop = 0;
        return;
    }
    const chatRect = chatEl.getBoundingClientRect();
    const mesRect = mesEl.getBoundingClientRect();
    const targetTop = chatEl.scrollTop + (mesRect.top - chatRect.top) - Math.max(0, (chatEl.clientHeight - mesRect.height) / 2);
    chatEl.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
}
