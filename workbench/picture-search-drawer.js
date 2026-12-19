import {
    searchPictures,
    resolvePictureFullUrl,
    fetchPictureAsBlob,
    normalizePictureProvider,
} from './editors/picture-search.js';
import { escapeHtml, readBlobAsDataUrl } from '../core/utils.js';
import { getProxyBase, getProxyRoot, setProxyBaseUrl, resolveProxyUrl } from '../core/proxy-config.js';
import { restartProxyHotSync } from '../core/proxy-sync.js';
import { getRequestHeaders } from '../core/st-context.js';
import { openImageLightbox } from '../ui/floor-controls.js';

const FAB_POS_KEY = 'stge_pic_fab_pos';

const SORT_OPTIONS = {
    booru: [
        { value: 'score', label: '热门/评分' },
        { value: 'latest', label: '最新上传' },
    ],
    wallhaven: [
        { value: 'favorites', label: '热门收藏' },
        { value: 'relevance', label: '相关度' },
        { value: 'views', label: '浏览最多' },
        { value: 'toplist', label: '热门榜单' },
        { value: 'date_added', label: '最新上传' },
        { value: 'random', label: '随机' },
    ],
    pixiv: [
        { value: 'popular_d', label: '热门优先' },
        { value: 'date_d', label: '最新上传' },
    ],
};

function makeDraggableFab(fab, onClick) {
    try {
        const saved = JSON.parse(localStorage.getItem(FAB_POS_KEY) || 'null');
        if (saved && Number.isFinite(saved.left) && Number.isFinite(saved.top)) {
            fab.style.left = `${Math.max(8, Math.min(window.innerWidth - 52, saved.left))}px`;
            fab.style.top = `${Math.max(8, Math.min(window.innerHeight - 52, saved.top))}px`;
            fab.style.right = 'auto';
            fab.style.bottom = 'auto';
        }
    } catch { /* ignore */ }

    let dragging = false;
    let moved = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;

    fab.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        const rect = fab.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
        fab.setPointerCapture?.(e.pointerId);
    });

    fab.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const dx = e.clientX - startX;
        const dy = e.clientY - startY;
        if (!moved && Math.hypot(dx, dy) < 5) return;
        moved = true;
        const nextLeft = Math.max(8, Math.min(window.innerWidth - 52, origLeft + dx));
        const nextTop = Math.max(8, Math.min(window.innerHeight - 52, origTop + dy));
        fab.style.left = `${nextLeft}px`;
        fab.style.top = `${nextTop}px`;
        fab.style.right = 'auto';
        fab.style.bottom = 'auto';
    });

    const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        fab.releasePointerCapture?.(e.pointerId);
        if (moved) {
            const rect = fab.getBoundingClientRect();
            try { localStorage.setItem(FAB_POS_KEY, JSON.stringify({ left: rect.left, top: rect.top })); } catch { /* ignore */ }
        } else {
            onClick?.();
        }
    };
    fab.addEventListener('pointerup', endDrag);
    fab.addEventListener('pointercancel', endDrag);
}

function makeDraggableHeader(drawer, header) {
    let dragging = false;
    let startX = 0, startY = 0, origLeft = 0, origTop = 0;
    header.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.target.closest('button, input, select')) return;
        dragging = true;
        const rect = drawer.getBoundingClientRect();
        startX = e.clientX;
        startY = e.clientY;
        origLeft = rect.left;
        origTop = rect.top;
        header.setPointerCapture?.(e.pointerId);
    });
    header.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const nextLeft = Math.max(8, Math.min(window.innerWidth - 120, origLeft + (e.clientX - startX)));
        const nextTop = Math.max(8, Math.min(window.innerHeight - 80, origTop + (e.clientY - startY)));
        drawer.style.left = `${nextLeft}px`;
        drawer.style.top = `${nextTop}px`;
        drawer.style.right = 'auto';
    });
    const stop = (e) => {
        if (!dragging) return;
        dragging = false;
        header.releasePointerCapture?.(e.pointerId);
    };
    header.addEventListener('pointerup', stop);
    header.addEventListener('pointercancel', stop);
}

export function createPictureSearchDrawer({ getSettings, saveSettings, runtime }) {
    let fabEl = null;
    let drawerEl = null;
    let abortController = null;
    const state = { page: 1, lastPage: 1, total: 0, lastQuery: '', provider: 'safebooru' };

    function getProviderKind(prov) {
        if (prov === 'wallhaven') return 'wallhaven';
        if (prov === 'pixiv') return 'pixiv';
        return 'booru';
    }

    function syncControls() {
        if (!drawerEl) return;
        const prov = drawerEl.querySelector('#stge-pic-provider')?.value || 'safebooru';
        const kind = getProviderKind(prov);
        const catSel = drawerEl.querySelector('#stge-pic-cat');
        const sortSel = drawerEl.querySelector('#stge-pic-sort');
        const ratingSel = drawerEl.querySelector('#stge-pic-rating');
        const pixivModeSel = drawerEl.querySelector('#stge-pic-pixiv-smode');
        const pixivQualWrap = drawerEl.querySelector('#stge-pic-pixiv-qual-wrap');
        const emptyWrap = drawerEl.querySelector('#stge-pic-empty-wrap');
        const queryInput = drawerEl.querySelector('#stge-pic-query');

        if (catSel) catSel.style.display = kind === 'wallhaven' ? '' : 'none';
        if (pixivModeSel) pixivModeSel.style.display = kind === 'pixiv' ? '' : 'none';
        if (pixivQualWrap) pixivQualWrap.style.display = kind === 'pixiv' ? '' : 'none';
        if (emptyWrap) emptyWrap.style.display = kind === 'pixiv' ? 'none' : '';

        if (sortSel) {
            const opts = SORT_OPTIONS[kind] || SORT_OPTIONS.booru;
            const prev = sortSel.value;
            sortSel.innerHTML = opts.map((o) => `<option value="${o.value}">${o.label}</option>`).join('');
            if (opts.some((o) => o.value === prev)) sortSel.value = prev;
        }
        if (ratingSel) {
            const prev = ratingSel.value;
            const opts = kind === 'pixiv'
                ? [{ v: 'all', l: '全部分级' }, { v: 'safe', l: '仅全年龄' }, { v: 'r18', l: '仅 R-18' }]
                : [{ v: 'all', l: '全部分级' }, { v: 'safe', l: '仅全年龄' }];
            ratingSel.innerHTML = opts.map((o) => `<option value="${o.v}">${o.l}</option>`).join('');
            if (opts.some((o) => o.v === prev)) ratingSel.value = prev;
        }
        if (queryInput) {
            queryInput.placeholder = kind === 'pixiv'
                ? '支持中日英标签，如 制服 / silver hair / 教室...'
                : (kind === 'wallhaven'
                    ? '英文关键词，如 classroom sunset / anime girl...'
                    : '英文标签(空格分隔)，如 school_uniform silver_hair...');
        }
    }

    async function runSearch(targetPage = 1) {
        if (!drawerEl) return;
        const queryInput = drawerEl.querySelector('#stge-pic-query');
        const provSel = drawerEl.querySelector('#stge-pic-provider');
        const orientSel = drawerEl.querySelector('#stge-pic-orientation');
        const sortSel = drawerEl.querySelector('#stge-pic-sort');
        const ratingSel = drawerEl.querySelector('#stge-pic-rating');
        const catSel = drawerEl.querySelector('#stge-pic-cat');
        const pixivModeSel = drawerEl.querySelector('#stge-pic-pixiv-smode');
        const pixivQualChk = drawerEl.querySelector('#stge-pic-pixiv-qual');
        const emptyChk = drawerEl.querySelector('#stge-pic-empty-only');
        const resultsEl = drawerEl.querySelector('#stge-pic-results');
        const badgeEl = drawerEl.querySelector('#stge-pic-count-badge');

        const rawQ = queryInput?.value?.trim() || '';
        if (!rawQ) {
            window.toastr?.info('请输入搜索关键词', 'ST Galgame Engine');
            queryInput?.focus();
            return;
        }

        const provider = normalizePictureProvider(provSel?.value, 'safebooru');
        const orientation = orientSel?.value || 'any';
        const rating = ratingSel?.value || 'all';
        const sorting = sortSel?.value || '';
        const page = Math.max(1, Number(targetPage) || 1);

        if (abortController) {
            try { abortController.abort(); } catch { /* ignore */ }
        }
        abortController = new AbortController();
        state.provider = provider;
        state.lastQuery = rawQ;
        if (resultsEl) resultsEl.innerHTML = '<div class="stge-empty"><i class="fa-solid fa-spinner fa-spin"></i> 正在搜索...</div>';

        try {
            const res = await searchPictures({
                provider,
                q: rawQ,
                page,
                emptyOnly: provider !== 'pixiv' && Boolean(emptyChk?.checked),
                orientation,
                rating,
                sorting,
                categories: provider === 'wallhaven' ? (catSel?.value || '111') : undefined,
                ratios: provider === 'wallhaven' ? (orientation === 'landscape' ? '16x9,16x10' : 'all') : undefined,
                sMode: provider === 'pixiv' ? (pixivModeSel?.value || 's_tag') : undefined,
                quality: provider === 'pixiv' && Boolean(pixivQualChk?.checked),
                signal: abortController.signal,
            });
            state.page = res.page;
            state.lastPage = res.lastPage;
            state.total = res.total;
            if (badgeEl) badgeEl.textContent = res.results.length ? `(${res.results.length})` : '(0)';
            if (!res.results.length) {
                if (resultsEl) resultsEl.innerHTML = '<div class="stge-empty">未找到匹配图片，可尝试更换关键词或切换图源</div>';
                return;
            }
            renderResults(resultsEl, res);
        } catch (err) {
            if (err?.name === 'AbortError') return;
            console.error('[ST-Galgame-Engine] Picture search failed:', err);
            if (resultsEl) resultsEl.innerHTML = `<div class="stge-empty">搜索失败：${escapeHtml(err?.message || '请确认代理插件已启动')}</div>`;
        }
    }

    function withBusy(btn, fn) {
        return async () => {
            btn.disabled = true;
            const prev = btn.innerHTML;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
            try { await fn(); }
            catch (err) {
                console.error('[ST-Galgame-Engine] Picture action failed:', err);
                window.toastr?.error(err?.message || '操作失败', 'ST Galgame Engine');
            } finally {
                btn.disabled = false;
                btn.innerHTML = prev;
            }
        };
    }

    function renderResults(container, res) {
        container.innerHTML = '';
        container.scrollTop = 0;
        const grid = document.createElement('div');
        grid.className = 'stge-pic-drawer-grid';
        const qTag = state.lastQuery.replace(/[^\w\u4e00-\u9fa5-]+/g, '_').replace(/^_+|_+$/g, '') || 'scene';

        for (const item of res.results) {
            const card = document.createElement('div');
            card.className = 'stge-pic-card';

            const img = document.createElement('img');
            img.className = 'stge-pic-thumb';
            img.src = item.resolvedThumb;
            img.alt = item.title || String(item.id);
            img.loading = 'lazy';
            img.draggable = true;
            img.title = '点击查看大图，或拖拽图片到工作台上传';
            img.addEventListener('dragstart', (e) => {
                const dragUrl = item.resolvedStream || item.resolvedThumb;
                if (e.dataTransfer) {
                    e.dataTransfer.setData('text/uri-list', dragUrl);
                    e.dataTransfer.setData('text/plain', dragUrl);
                    if (item.provider === 'pixiv') e.dataTransfer.setData('application/x-stge-pixiv-id', String(item.id));
                    e.dataTransfer.effectAllowed = 'copy';
                }
            });
            img.addEventListener('click', async () => {
                const fullUrl = await resolvePictureFullUrl(item);
                const cap = item.title
                    ? `${res.providerLabel} #${item.id} · ${item.title} (${item.resolution})`
                    : `${res.providerLabel} #${item.id} (${item.resolution})`;
                openImageLightbox(fullUrl, cap);
            });

            const meta = document.createElement('div');
            meta.className = 'stge-pic-meta';
            const leftMeta = item.userName ? `${item.resolution} · ${item.userName}` : item.resolution;
            const rightMeta = item.pageCount > 1 ? `${item.pageCount}P` : (item.favorites ? `★ ${item.favorites}` : '');
            meta.innerHTML = `<span class="stge-pic-meta-left" title="${escapeHtml(item.title || leftMeta)}">${escapeHtml(leftMeta)}</span><span>${escapeHtml(rightMeta)}</span>`;

            const actRow = document.createElement('div');
            actRow.className = 'stge-pic-actions';

            const btnApplyBg = document.createElement('button');
            btnApplyBg.type = 'button';
            btnApplyBg.className = 'menu_button';
            btnApplyBg.title = '直接应用为当前舞台背景';
            btnApplyBg.innerHTML = '<i class="fa-solid fa-check"></i> 设背景';
            btnApplyBg.addEventListener('click', withBusy(btnApplyBg, async () => {
                const fullUrl = await resolvePictureFullUrl(item);
                if (runtime.stageManagerPanel?.applyBackgroundUrl) {
                    runtime.stageManagerPanel.applyBackgroundUrl(null, fullUrl);
                } else {
                    runtime.stageRenderer?.applyBackground?.(fullUrl);
                    window.toastr?.success('已应用为当前舞台背景', 'ST Galgame Engine');
                }
            }));

            const btnFavBg = document.createElement('button');
            btnFavBg.type = 'button';
            btnFavBg.className = 'menu_button';
            btnFavBg.title = '收藏并绑定到背景标签映射';
            btnFavBg.innerHTML = '<i class="fa-solid fa-star"></i> 存背景';
            btnFavBg.addEventListener('click', withBusy(btnFavBg, async () => {
                let savedUrl = '';
                if (res.provider === 'pixiv') {
                    savedUrl = await resolvePictureFullUrl(item);
                } else {
                    const favResp = await fetch(`${getProxyBase('picture')}/${res.provider}/favorite`, {
                        method: 'POST',
                        headers: getRequestHeaders({ 'Content-Type': 'application/json' }),
                        body: JSON.stringify({ id: item.id, imageUrl: item.imageUrl || '', ext: item.ext || 'jpg' }),
                    });
                    const favData = await favResp.json().catch(() => null);
                    if (!favResp.ok || !favData?.ok || !favData.favoriteUrl) throw new Error(favData?.error || '收藏失败');
                    savedUrl = resolveProxyUrl(favData.favoriteUrl);
                }
                const finalTag = `${qTag}_${item.id}`;
                await runtime.spriteWorkbench?.addBgMapping?.(finalTag, savedUrl);
                window.toastr?.success(`已保存到背景映射 [${finalTag}]`, 'ST Galgame Engine');
            }));

            const btnDl = document.createElement('button');
            btnDl.type = 'button';
            btnDl.className = 'menu_button stge-pic-icon-btn';
            btnDl.title = '下载原图';
            btnDl.innerHTML = '<i class="fa-solid fa-download"></i>';
            btnDl.addEventListener('click', withBusy(btnDl, async () => {
                const fullUrl = await resolvePictureFullUrl(item);
                const resp = await fetch(fullUrl, { headers: getRequestHeaders() });
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const blobUrl = URL.createObjectURL(await resp.blob());
                const a = document.createElement('a');
                a.href = blobUrl;
                a.download = `${res.provider}_${item.id}.${item.ext || 'jpg'}`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
            }));

            actRow.append(btnApplyBg, btnFavBg, btnDl);
            card.append(img, meta, actRow);
            grid.appendChild(card);
        }

        container.appendChild(grid);

        if (res.hasMore || res.lastPage > 1 || res.page > 1) {
            const pager = document.createElement('div');
            pager.className = 'stge-pic-drawer-pager';
            const prevBtn = document.createElement('button');
            prevBtn.type = 'button';
            prevBtn.className = 'menu_button';
            prevBtn.textContent = '上一页';
            prevBtn.disabled = res.page <= 1;
            prevBtn.addEventListener('click', () => runSearch(res.page - 1));

            const info = document.createElement('span');
            info.className = 'stge-pic-page-info';
            info.textContent = res.total > 0
                ? `第 ${res.page} / ${res.lastPage || '?'} 页 (共 ${res.total} 张)`
                : `第 ${res.page} 页`;

            const nextBtn = document.createElement('button');
            nextBtn.type = 'button';
            nextBtn.className = 'menu_button';
            nextBtn.textContent = '下一页';
            nextBtn.disabled = !res.hasMore && res.page >= res.lastPage;
            nextBtn.addEventListener('click', () => runSearch(res.page + 1));

            pager.append(prevBtn, info, nextBtn);
            container.appendChild(pager);
        }
    }

    function open() {
        if (!drawerEl) mount();
        drawerEl.classList.remove('is-hidden');
        fabEl?.classList.add('is-active');
        drawerEl.querySelector('#stge-pic-query')?.focus();
    }

    function close() {
        drawerEl?.classList.add('is-hidden');
        fabEl?.classList.remove('is-active');
    }

    function toggle() {
        if (!drawerEl || drawerEl.classList.contains('is-hidden')) open();
        else close();
    }

    function mount() {
        if (document.getElementById('stge-pic-search-fab')) return;

        fabEl = document.createElement('button');
        fabEl.id = 'stge-pic-search-fab';
        fabEl.type = 'button';
        fabEl.className = 'stge-pic-fab';
        fabEl.title = '打开/收起全局在线搜图（可拖拽）';
        fabEl.innerHTML = '<i class="fa-solid fa-images"></i>';
        document.body.appendChild(fabEl);
        makeDraggableFab(fabEl, toggle);

        drawerEl = document.createElement('div');
        drawerEl.id = 'stge-pic-search-drawer';
        drawerEl.className = 'stge-pic-drawer is-hidden';
        drawerEl.innerHTML = `
            <div class="stge-pic-drawer-head" id="stge-pic-drawer-head">
                <div class="stge-pic-drawer-title"><i class="fa-solid fa-magnifying-glass"></i> 在线搜图 <span id="stge-pic-count-badge"></span></div>
                <div style="display:flex;gap:4px;align-items:center;">
                    <button type="button" class="menu_button stge-pic-close-btn" id="stge-pic-proxy-toggle" title="代理地址与 Cookie 配置"><i class="fa-solid fa-gear"></i></button>
                    <button type="button" class="menu_button stge-pic-close-btn" id="stge-pic-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                </div>
            </div>
            <div class="stge-pic-drawer-bar" id="stge-pic-proxy-bar" style="display:none;border-bottom:1px dashed rgba(255,255,255,0.12);">
                <div class="stge-pic-bar-row">
                    <input type="text" class="text_pole stge-pic-query" id="stge-pic-proxy-url" placeholder="独立代理地址（留空走酒馆插件，如 http://127.0.0.1:8787）" />
                    <button type="button" class="menu_button stge-pic-go-btn" id="stge-pic-proxy-save" title="保存代理地址">保存</button>
                    <button type="button" class="menu_button stge-pic-go-btn" id="stge-pic-proxy-open" title="打开代理配置页（Cookie/密钥/状态）"><i class="fa-solid fa-up-right-from-square"></i> 配置页</button>
                </div>
            </div>
            <div class="stge-pic-drawer-bar">
                <div class="stge-pic-bar-row">
                    <select class="text_pole stge-pic-ctrl" id="stge-pic-provider" title="图源">
                        <option value="wallhaven">Wallhaven</option>
                        <option value="safebooru" selected>Safebooru</option>
                        <option value="konachan">Konachan</option>
                        <option value="yandere">Yande.re</option>
                        <option value="pixiv">Pixiv</option>
                    </select>
                    <input type="text" class="text_pole stge-pic-query" id="stge-pic-query" placeholder="英文标签(空格分隔)，如 school_uniform silver_hair..." />
                    <button type="button" class="menu_button stge-pic-go-btn" id="stge-pic-go"><i class="fa-solid fa-magnifying-glass"></i> 搜索</button>
                </div>
                <div class="stge-pic-bar-row">
                    <select class="text_pole stge-pic-ctrl" id="stge-pic-orientation" title="画幅比例">
                        <option value="any" selected>不限比例</option>
                        <option value="portrait">仅竖图</option>
                        <option value="landscape">仅横图</option>
                    </select>
                    <select class="text_pole stge-pic-ctrl" id="stge-pic-sort" title="排序方式"></select>
                    <select class="text_pole stge-pic-ctrl" id="stge-pic-rating" title="分级"></select>
                    <select class="text_pole stge-pic-ctrl" id="stge-pic-cat" title="Wallhaven 分类" style="display:none;">
                        <option value="111" selected>全部分类</option>
                        <option value="010">仅动漫</option>
                        <option value="110">动漫+常规</option>
                    </select>
                    <select class="text_pole stge-pic-ctrl" id="stge-pic-pixiv-smode" title="Pixiv 匹配模式" style="display:none;">
                        <option value="s_tag" selected>标签部分</option>
                        <option value="s_tag_full">标签完全</option>
                        <option value="s_tc">标题/简介</option>
                    </select>
                    <label class="stge-pic-chk" id="stge-pic-pixiv-qual-wrap" style="display:none;" title="附加 1000users入り 高收藏筛选">
                        <input type="checkbox" id="stge-pic-pixiv-qual" /> 1000users入り
                    </label>
                    <label class="stge-pic-chk" id="stge-pic-empty-wrap" title="自动排除人物标签（适合搜空镜背景）">
                        <input type="checkbox" id="stge-pic-empty-only" /> 只看空镜
                    </label>
                </div>
            </div>
            <div class="stge-pic-drawer-body" id="stge-pic-results">
                <div class="stge-empty">输入关键词搜索 Safebooru / Konachan / Yande.re / Wallhaven / Pixiv 素材</div>
            </div>
        `;
        document.body.appendChild(drawerEl);

        makeDraggableHeader(drawerEl, drawerEl.querySelector('#stge-pic-drawer-head'));
        syncControls();

        drawerEl.querySelector('#stge-pic-close')?.addEventListener('click', close);
        const proxyBar = drawerEl.querySelector('#stge-pic-proxy-bar');
        const proxyInput = drawerEl.querySelector('#stge-pic-proxy-url');
        if (proxyInput) proxyInput.value = getSettings()?.proxyBaseUrl || '';
        drawerEl.querySelector('#stge-pic-proxy-toggle')?.addEventListener('click', () => {
            if (!proxyBar) return;
            const show = proxyBar.style.display === 'none';
            proxyBar.style.display = show ? '' : 'none';
            if (show && proxyInput) proxyInput.value = getSettings()?.proxyBaseUrl || '';
        });
        drawerEl.querySelector('#stge-pic-proxy-save')?.addEventListener('click', () => {
            const val = String(proxyInput?.value || '').trim().replace(/\/+$/, '');
            const s = getSettings();
            if (s) s.proxyBaseUrl = val;
            setProxyBaseUrl(val);
            saveSettings?.();
            restartProxyHotSync();
            window.toastr?.success(val ? `已切换至独立代理：${val}` : '已恢复默认酒馆插件代理', 'ST Galgame Engine');
        });
        drawerEl.querySelector('#stge-pic-proxy-open')?.addEventListener('click', () => {
            const base = getProxyRoot();
            window.open(`${base}/`, '_blank', 'noopener');
        });
        drawerEl.querySelector('#stge-pic-provider')?.addEventListener('change', syncControls);
        drawerEl.querySelector('#stge-pic-go')?.addEventListener('click', () => runSearch(1));
        drawerEl.querySelector('#stge-pic-query')?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') { e.preventDefault(); runSearch(1); }
        });
    }

    return { mount, open, close, toggle };
}
