import { getProxyBase, resolveProxyUrl } from '../../core/proxy-config.js';

export const PICTURE_PROVIDERS = [
    { id: 'safebooru', label: 'Safebooru', kind: 'booru' },
    { id: 'konachan', label: 'Konachan', kind: 'booru' },
    { id: 'yandere', label: 'Yande.re', kind: 'booru' },
    { id: 'wallhaven', label: 'Wallhaven', kind: 'wallhaven' },
    { id: 'pixiv', label: 'Pixiv', kind: 'pixiv' },
];

export const PICTURE_PROVIDER_LABELS = Object.fromEntries(
    PICTURE_PROVIDERS.map((p) => [p.id, p.label]),
);

const VALID_PROVIDER_IDS = new Set(PICTURE_PROVIDERS.map((p) => p.id));
const getPixivApiBase = () => getProxyBase('pixiv');
const pixivFullUrlCache = new Map();

export function normalizePictureProvider(raw, fallback = 'safebooru') {
    const id = String(raw || '').trim().toLowerCase();
    return VALID_PROVIDER_IDS.has(id) ? id : fallback;
}

export function isBooruProvider(provider) {
    const id = normalizePictureProvider(provider, '');
    return id === 'safebooru' || id === 'konachan' || id === 'yandere';
}

export function resolvePictureUrls(item) {
    const thumbUrl = `${resolveProxyUrl(item?.proxyThumbUrl || '')}?url=${encodeURIComponent(item?.thumbUrl || '')}`;
    const streamUrl = `${resolveProxyUrl(item?.streamUrl || '')}?url=${encodeURIComponent(item?.imageUrl || '')}&ext=${encodeURIComponent(item?.ext || 'jpg')}`;
    return { resolvedThumb: thumbUrl, resolvedStream: streamUrl };
}

export function pixivProxyImg(rawUrl) {
    if (!rawUrl) return '';
    return `${getPixivApiBase()}/img?url=${encodeURIComponent(rawUrl)}`;
}

function normalizeQueryForProvider(provider, rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) return '';
    if (provider === 'wallhaven') return q.replace(/[_，,]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (isBooruProvider(provider)) return q.replace(/[，,]+/g, ' ').replace(/\s+/g, ' ').trim();
    return q;
}

async function searchPixiv({ q, page = 1, orientation = 'any', rating = 'all', sorting = 'popular_d', sMode = 's_tag', quality = false, signal }) {
    const mode = rating === 'safe' ? 'safe' : (rating === 'r18' ? 'r18' : 'all');
    const order = sorting === 'latest' || sorting === 'date_d' ? 'date_d' : 'popular_d';
    const params = new URLSearchParams({
        word: q,
        mode,
        order,
        s_mode: ['s_tag', 's_tag_full', 's_tc'].includes(sMode) ? sMode : 's_tag',
        p: String(page),
        quality: quality ? '1' : '0',
    });
    const resp = await fetch(`${getPixivApiBase()}/search?${params.toString()}`, signal ? { signal } : undefined);
    const text = await resp.text();
    let data = null;
    try { data = JSON.parse(text); } catch {
        if (text.trim().startsWith('<')) throw new Error('未检测到 stge-proxy 服务端插件，请先安装并重启 SillyTavern 或启动独立代理');
        throw new Error(`Pixiv 接口响应异常 (HTTP ${resp.status})`);
    }
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `Pixiv 搜索失败 (HTTP ${resp.status})`);
    }
    const rawItems = Array.isArray(data.items) ? data.items : [];
    const filtered = rawItems.filter((item) => {
        const w = Number(item?.width || 0), h = Number(item?.height || 0);
        if (orientation === 'landscape' && w && h && w <= h) return false;
        if (orientation === 'portrait' && w && h && h < w) return false;
        return Boolean(item?.id && item?.thumb);
    });
    const results = filtered.map((item) => ({
        id: String(item.id),
        provider: 'pixiv',
        title: String(item.title || ''),
        userName: String(item.userName || ''),
        resolution: item.width && item.height ? `${item.width}x${item.height}` : '—',
        dimensionX: Number(item.width || 0),
        dimensionY: Number(item.height || 0),
        ext: 'jpg',
        favorites: Number(item.bookmarkCount || 0),
        pageCount: Number(item.pageCount || 1),
        xRestrict: Number(item.xRestrict || 0),
        thumbUrl: item.thumb,
        imageUrl: '',
        resolvedThumb: pixivProxyImg(item.thumb),
        resolvedStream: null,
    }));
    return {
        ok: true,
        provider: 'pixiv',
        providerLabel: 'Pixiv',
        page,
        lastPage: 0,
        total: Number(data.total || 0),
        hasMore: rawItems.length >= 20,
        results,
    };
}

export async function searchPictures({
    provider = 'safebooru',
    q = '',
    page = 1,
    emptyOnly = false,
    orientation = 'any',
    rating = 'all',
    categories,
    ratios,
    sorting,
    sMode,
    quality = false,
    signal,
} = {}) {
    const prov = normalizePictureProvider(provider, 'safebooru');
    const effectiveQuery = normalizeQueryForProvider(prov, q);
    if (!effectiveQuery) throw new Error('请输入搜索关键词');
    const pageNum = Math.max(1, Number(page) || 1);

    if (prov === 'pixiv') {
        return await searchPixiv({ q: effectiveQuery, page: pageNum, orientation, rating, sorting, sMode, quality, signal });
    }

    const params = new URLSearchParams({
        q: effectiveQuery,
        page: String(pageNum),
        emptyOnly: emptyOnly ? '1' : '0',
    });
    if (orientation) params.set('orientation', String(orientation));
    if (rating) params.set('rating', String(rating));
    if (sorting) params.set('sorting', String(sorting));
    if (prov === 'wallhaven') {
        if (categories) params.set('categories', String(categories));
        if (ratios) params.set('ratios', String(ratios));
    }
    const resp = await fetch(`${getProxyBase('picture')}/${prov}/search?${params.toString()}`, signal ? { signal } : undefined);
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    const rawItems = Array.isArray(data.results) ? data.results : [];
    const results = rawItems.map((item) => ({
        ...item,
        provider: prov,
        ...resolvePictureUrls(item),
    }));
    const curPage = Math.max(1, Number(data.page || pageNum));
    const lastPage = Math.max(curPage, Number(data.lastPage || curPage));
    const total = Number(data.total || 0);
    return {
        ok: true,
        provider: prov,
        providerLabel: PICTURE_PROVIDER_LABELS[prov] || prov,
        page: curPage,
        lastPage,
        total,
        hasMore: Boolean(data.hasMore || curPage < lastPage),
        results,
    };
}

export async function resolvePictureFullUrl(item) {
    if (!item) throw new Error('无效图片项');
    if (item.provider !== 'pixiv') {
        return item.resolvedStream || item.resolvedThumb;
    }
    const id = String(item.id || '');
    if (pixivFullUrlCache.has(id)) return pixivFullUrlCache.get(id);
    try {
        const resp = await fetch(`${getPixivApiBase()}/illust/${encodeURIComponent(id)}/pages`);
        const data = await resp.json().catch(() => null);
        const first = Array.isArray(data?.pages) ? data.pages[0] : null;
        const rawUrl = first?.original || first?.regular || first?.small || first?.urls?.original || first?.urls?.regular || first?.urls?.small || '';
        if (rawUrl) {
            const proxied = pixivProxyImg(rawUrl);
            pixivFullUrlCache.set(id, proxied);
            return proxied;
        }
    } catch { /* fallback to thumb */ }
    return item.resolvedThumb;
}

export async function fetchPictureAsBlob(url) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`拉取图片失败 (HTTP ${resp.status})`);
    return await resp.blob();
}
