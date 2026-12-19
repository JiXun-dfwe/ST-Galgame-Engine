export const DEFAULT_PROXY_BASE = '/api/plugins/stge-proxy';

let _customBase = '';

export function setProxyBaseUrl(rawUrl) {
    _customBase = String(rawUrl || '').trim().replace(/\/+$/, '');
}

export function getProxyRoot() {
    return _customBase || DEFAULT_PROXY_BASE;
}

export function getProxyBase(moduleName) {
    const mod = String(moduleName || '').replace(/^\/+/, '');
    return mod ? `${getProxyRoot()}/${mod}` : getProxyRoot();
}

export function resolveProxyUrl(url) {
    const s = String(url || '').trim();
    if (!s) return s;
    if (/^\/api\/plugins\/picture-proxy\//i.test(s)) {
        return `${getProxyBase('picture')}/${s.slice('/api/plugins/picture-proxy/'.length)}`;
    }
    if (/^\/api\/plugins\/audio-proxy\//i.test(s)) {
        return `${getProxyBase('audio')}/${s.slice('/api/plugins/audio-proxy/'.length)}`;
    }
    if (/^\/api\/plugins\/pixiv-proxy\//i.test(s)) {
        return `${getProxyBase('pixiv')}/${s.slice('/api/plugins/pixiv-proxy/'.length)}`;
    }
    if (_customBase && /^\/api\/plugins\/stge-proxy\//i.test(s)) {
        return `${_customBase}/${s.slice('/api/plugins/stge-proxy/'.length)}`;
    }
    if (_customBase && /^\/(picture|audio|pixiv)\//i.test(s)) {
        return `${_customBase}${s}`;
    }
    return s;
}
