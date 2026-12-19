export const PICTURE_PROVIDERS = [
    { id: 'wallhaven', label: 'Wallhaven', isBooru: false },
    { id: 'safebooru', label: 'Safebooru', isBooru: true },
    { id: 'konachan', label: 'Konachan', isBooru: true },
    { id: 'yandere', label: 'Yande.re', isBooru: true },
];

export const PICTURE_PROVIDER_LABELS = Object.fromEntries(
    PICTURE_PROVIDERS.map((p) => [p.id, p.label]),
);

const VALID_PROVIDER_IDS = new Set(PICTURE_PROVIDERS.map((p) => p.id));
const BOORU_PROVIDER_IDS = new Set(PICTURE_PROVIDERS.filter((p) => p.isBooru).map((p) => p.id));

export function normalizePictureProvider(raw, fallback = 'wallhaven') {
    const id = String(raw || '').trim().toLowerCase();
    return VALID_PROVIDER_IDS.has(id) ? id : fallback;
}

export function isBooruProvider(provider) {
    return BOORU_PROVIDER_IDS.has(normalizePictureProvider(provider, ''));
}

export function resolvePictureUrls(item) {
    const thumbUrl = `${item?.proxyThumbUrl || ''}?url=${encodeURIComponent(item?.thumbUrl || '')}`;
    const streamUrl = `${item?.streamUrl || ''}?url=${encodeURIComponent(item?.imageUrl || '')}&ext=${encodeURIComponent(item?.ext || 'jpg')}`;
    return { resolvedThumb: thumbUrl, resolvedStream: streamUrl };
}

export async function searchPictures({
    provider = 'wallhaven',
    q = '',
    page = 1,
    emptyOnly = false,
    orientation,
    rating,
    categories,
    ratios,
    sorting,
    signal,
} = {}) {
    const query = String(q || '').trim();
    if (!query) throw new Error('请输入英文搜索关键词');
    const prov = normalizePictureProvider(provider, 'wallhaven');
    const effectiveQuery = prov === 'wallhaven' ? query.replace(/_+/g, ' ') : query;
    const pageNum = Math.max(1, Number(page) || 1);
    const params = new URLSearchParams({
        q: effectiveQuery,
        page: String(pageNum),
        emptyOnly: emptyOnly ? '1' : '0',
    });
    if (orientation) params.set('orientation', String(orientation));
    if (rating) params.set('rating', String(rating));
    if (prov === 'wallhaven') {
        if (categories) params.set('categories', String(categories));
        if (ratios) params.set('ratios', String(ratios));
        if (sorting) params.set('sorting', String(sorting));
    }
    const resp = await fetch(`/api/plugins/picture-proxy/${prov}/search?${params.toString()}`, signal ? { signal } : undefined);
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
        throw new Error(data?.error || `HTTP ${resp.status}`);
    }
    const rawItems = Array.isArray(data.results) ? data.results : [];
    const results = rawItems.map((item) => ({
        ...item,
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

export async function fetchPictureAsBlob(streamUrl) {
    const resp = await fetch(streamUrl);
    if (!resp.ok) throw new Error(`拉取图片失败 (HTTP ${resp.status})`);
    return await resp.blob();
}
