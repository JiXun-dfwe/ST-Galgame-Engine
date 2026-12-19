import { getProxyBase } from '../../core/proxy-config.js';
const sessionTitleStore = new Map();
const pendingMetaFetches = new Map();
const missedMetaKeys = new Set();

export function stripSameOriginUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    try {
        const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
        if (origin && /^https?:\/\//i.test(s)) {
            const u = new URL(s);
            if (u.origin === origin) return `${u.pathname}${u.search}`;
        }
    } catch { /* ignore */ }
    return s;
}

export function normalizeAudioUrlKey(url) {
    const raw = stripSameOriginUrl(url);
    if (!raw) return '';
    const noHash = raw.split('#')[0];
    const base = /^(?:https?:\/\/[^/]+)?(?:\/api\/plugins\/(?:stge-proxy\/audio|audio-proxy)|\/audio)\//i.test(noHash) ? noHash : noHash.split('?')[0];
    try { return decodeURIComponent(base); } catch { return base; }
}

export function extractAudioFingerprint(url, meta = null) {
    if (meta?.id && (meta.provider === 'netease' || meta.provider === 'freesound')) {
        const id = String(meta.id).replace(/[^\d]/g, '');
        if (id) return `${meta.provider}:${id}`;
    }
    const norm = normalizeAudioUrlKey(url);
    if (!norm) return '';
    let m = norm.match(/(?:\/api\/plugins\/(?:stge-proxy\/audio|audio-proxy)|\/audio)\/(netease|sfx|freesound)\/(?:stream|favorite|favorites|file|play)\/([^/?#.]+)/i);
    if (m) {
        const prov = m[1].toLowerCase() === 'netease' ? 'netease' : 'freesound';
        const id = m[2].replace(/[^\d]/g, '');
        if (id) return `${prov}:${id}`;
    }
    const fname = norm.split('/').pop()?.split('?')[0] || '';
    m = fname.match(/^(netease|freesound|sfx)[-_](\d+)/i);
    if (m) {
        const prov = m[1].toLowerCase() === 'netease' ? 'netease' : 'freesound';
        return `${prov}:${m[2]}`;
    }
    return '';
}

export function saveAudioTitleMeta({ url = '', urls = [], meta = null } = {}) {
    const name = String(meta?.name || '').trim();
    if (!name || /^\d+$/.test(name)) return;
    const entry = {
        name,
        artist: String(meta?.artist || '').trim(),
        provider: String(meta?.provider || '').trim(),
    };
    const keys = new Set();
    for (const u of [url, ...(Array.isArray(urls) ? urls : [])]) {
        const norm = normalizeAudioUrlKey(u);
        if (norm) keys.add(norm);
        const fp = extractAudioFingerprint(u);
        if (fp) keys.add(fp);
    }
    const metaFp = extractAudioFingerprint('', meta);
    if (metaFp) keys.add(metaFp);
    for (const k of keys) {
        sessionTitleStore.set(k, entry);
        missedMetaKeys.delete(k);
    }
}

export function lookupAudioTitleMeta(urls, meta = null) {
    const fp0 = extractAudioFingerprint('', meta);
    if (fp0 && sessionTitleStore.get(fp0)?.name) return sessionTitleStore.get(fp0);
    const list = Array.isArray(urls) ? urls : [urls];
    for (const u of list) {
        const norm = normalizeAudioUrlKey(u);
        if (norm && sessionTitleStore.get(norm)?.name) return sessionTitleStore.get(norm);
        const fp = extractAudioFingerprint(u);
        if (fp && sessionTitleStore.get(fp)?.name) return sessionTitleStore.get(fp);
    }
    return null;
}

export function fetchAudioFavoriteMeta(urls, meta = null, onResolved = null) {
    if (typeof fetch !== 'function') return;
    const list = Array.isArray(urls) ? urls : [urls];
    let fp = extractAudioFingerprint('', meta);
    if (!fp) {
        for (const u of list) {
            fp = extractAudioFingerprint(u);
            if (fp) break;
        }
    }
    if (!fp || sessionTitleStore.get(fp)?.name || missedMetaKeys.has(fp)) return;
    const [prov, id] = fp.split(':');
    if (!id || (prov !== 'netease' && prov !== 'freesound')) return;
    if (pendingMetaFetches.has(fp)) {
        if (typeof onResolved === 'function') pendingMetaFetches.get(fp).then(res => { if (res?.name) onResolved(res); });
        return;
    }
    const route = prov === 'netease' ? 'netease' : 'sfx';
    const promise = fetch(`${getProxyBase('audio')}/${route}/favorite/${id}/meta`)
        .then(r => (r.ok ? r.json() : null))
        .then(data => {
            if (data?.ok && data.name) {
                saveAudioTitleMeta({ urls: list, meta: { provider: prov, id, name: data.name, artist: data.artist || '' } });
                return { name: data.name, artist: data.artist || '', provider: prov };
            }
            missedMetaKeys.add(fp);
            return null;
        })
        .catch(() => null)
        .finally(() => pendingMetaFetches.delete(fp));
    pendingMetaFetches.set(fp, promise);
    if (typeof onResolved === 'function') promise.then(res => { if (res?.name) onResolved(res); });
}