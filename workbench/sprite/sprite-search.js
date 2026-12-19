import {
    searchPictures,
    fetchPictureAsBlob,
    normalizePictureProvider,
} from '../editors/picture-search.js';

export function createSpriteSearch({
    runtime,
    openImageLightbox,
    setWorkbenchRefImage,
    renderWorkbenchResults,
    convertFileToPngBlob,
    readBlobAsDataUrl,
}) {
    const state = {
        page: 1,
        lastPage: 1,
        total: 0,
        lastQuery: '',
        provider: 'safebooru',
        abortController: null,
    };

    const BOORU_SORT_OPTIONS = [
        { value: 'score', label: '热门/评分' },
        { value: 'latest', label: '最新上传' },
    ];
    const WALLHAVEN_SORT_OPTIONS = [
        { value: 'favorites', label: '热门收藏' },
        { value: 'relevance', label: '相关度' },
        { value: 'views', label: '浏览最多' },
        { value: 'toplist', label: '热门榜单' },
        { value: 'date_added', label: '最新上传' },
        { value: 'random', label: '随机' },
    ];

    function syncSearchControls(modal) {
        const provSel = modal.querySelector('#stge-wb-sprite-pic-provider');
        const catSel = modal.querySelector('#stge-wb-sprite-pic-cat');
        const sortSel = modal.querySelector('#stge-wb-sprite-pic-sort');
        const queryInput = modal.querySelector('#stge-wb-sprite-pic-query');
        const isWallhaven = provSel?.value === 'wallhaven';
        if (catSel) catSel.style.display = isWallhaven ? '' : 'none';
        if (sortSel) {
            const opts = isWallhaven ? WALLHAVEN_SORT_OPTIONS : BOORU_SORT_OPTIONS;
            const prev = sortSel.value;
            sortSel.innerHTML = opts.map((o) => `<option value="${o.value}">${o.label}</option>`).join('');
            if (opts.some((o) => o.value === prev)) sortSel.value = prev;
        }
        if (queryInput) {
            queryInput.placeholder = isWallhaven
                ? '英文关键词，如 anime girl, school uniform...'
                : '英文标签，如 school_uniform, silver_hair...';
        }
    }

    function updateSearchCount(modal, countText = '') {
        const el = modal.querySelector('#stge-wb-search-count');
        if (el) el.textContent = countText;
    }

    async function runSearch(modal, targetPage = 1) {
        const queryInput = modal.querySelector('#stge-wb-sprite-pic-query');
        const provSel = modal.querySelector('#stge-wb-sprite-pic-provider');
        const catSel = modal.querySelector('#stge-wb-sprite-pic-cat');
        const orientSel = modal.querySelector('#stge-wb-sprite-pic-orientation');
        const sortSel = modal.querySelector('#stge-wb-sprite-pic-sort');
        const ratingSel = modal.querySelector('#stge-wb-sprite-pic-rating');
        const gridWrap = modal.querySelector('#stge-wb-search-grid');
        if (!queryInput || !gridWrap) return;

        const rawQ = queryInput.value.trim();
        if (!rawQ) {
            window.toastr?.info('请输入英文搜索关键词（如 school_uniform）', 'ST Galgame Engine');
            queryInput.focus();
            return;
        }

        const provider = normalizePictureProvider(provSel?.value, 'safebooru');
        const finalQuery = rawQ;
        const page = Math.max(1, Number(targetPage) || 1);

        if (state.abortController) {
            try { state.abortController.abort(); } catch { /* ignore */ }
        }
        state.abortController = new AbortController();
        state.provider = provider;
        state.lastQuery = rawQ;

        gridWrap.innerHTML = '<div class="stge-empty"><i class="fa-solid fa-spinner fa-spin"></i> 正在搜索立绘素材...</div>';

        try {
            const orientation = orientSel?.value || 'any';
            const rating = ratingSel?.value || 'all';
            const sorting = sortSel?.value || (provider === 'wallhaven' ? 'favorites' : 'score');
            const res = await searchPictures({
                provider,
                q: finalQuery,
                page,
                emptyOnly: false,
                orientation,
                rating,
                categories: provider === 'wallhaven' ? (catSel?.value || '111') : undefined,
                ratios: provider === 'wallhaven' ? (orientation === 'landscape' ? '16x9,16x10' : 'all') : undefined,
                sorting,
                signal: state.abortController.signal,
            });
            state.page = res.page;
            state.lastPage = res.lastPage;
            state.total = res.total;

            if (!res.results.length) {
                updateSearchCount(modal, '(0)');
                gridWrap.innerHTML = '<div class="stge-empty">未找到匹配图片，可尝试更换英文关键词或切换图源</div>';
                return;
            }

            updateSearchCount(modal, `(${res.results.length})`);
            renderResults(modal, gridWrap, res);
        } catch (err) {
            if (err?.name === 'AbortError') return;
            console.error('[ST-Galgame-Engine] Sprite picture search failed:', err);
            gridWrap.innerHTML = `<div class="stge-empty">搜图失败：${String(err?.message || err).replace(/</g, '&lt;')}（请确认已安装 picture-proxy 插件）</div>`;
        }
    }

    function renderResults(modal, gridWrap, res) {
        gridWrap.innerHTML = '';
        const grid = document.createElement('div');
        grid.className = 'stge-sprite-search-grid';

        for (const item of res.results) {
            const card = document.createElement('div');
            card.className = 'stge-sprite-search-card';

            const img = document.createElement('img');
            img.className = 'stge-sprite-search-thumb';
            img.src = item.resolvedThumb;
            img.alt = String(item.id || '');
            img.loading = 'lazy';
            img.title = '点击查看大图';
            img.addEventListener('click', () => {
                openImageLightbox(item.resolvedStream, `${res.providerLabel} #${item.id} (${item.resolution || ''})`);
            });

            const meta = document.createElement('div');
            meta.className = 'stge-sprite-search-meta';
            meta.textContent = `${item.resolution || '—'} · ★ ${item.favorites ?? 0}`;

            const actions = document.createElement('div');
            actions.className = 'stge-sprite-search-actions';

            const refBtn = document.createElement('button');
            refBtn.type = 'button';
            refBtn.className = 'menu_button';
            refBtn.title = '下载并设为左侧立绘生成基准图';
            refBtn.innerHTML = '<i class="fa-solid fa-image"></i> 设为基准图';
            refBtn.addEventListener('click', async () => {
                refBtn.disabled = true;
                const prevHtml = refBtn.innerHTML;
                refBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 载入中';
                try {
                    const blob = await fetchPictureAsBlob(item.resolvedStream);
                    const dataUrl = await readBlobAsDataUrl(blob, '读取图片失败');
                    setWorkbenchRefImage(modal, dataUrl);
                    window.toastr?.success(`已设为基准图 (${res.providerLabel} #${item.id})`, 'ST Galgame Engine');
                } catch (err) {
                    console.error('[ST-Galgame-Engine] Set ref from search failed:', err);
                    window.toastr?.error(`设为基准图失败: ${err.message}`, 'ST Galgame Engine');
                } finally {
                    refBtn.disabled = false;
                    refBtn.innerHTML = prevHtml;
                }
            });

            const sendBtn = document.createElement('button');
            sendBtn.type = 'button';
            sendBtn.className = 'menu_button';
            sendBtn.title = '下载并送到「差分预览」以去背或直接写入角色目录';
            sendBtn.innerHTML = '<i class="fa-solid fa-share-from-square"></i> 送去预览';
            sendBtn.addEventListener('click', async () => {
                sendBtn.disabled = true;
                const prevHtml = sendBtn.innerHTML;
                sendBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 载入中';
                try {
                    const blob = await fetchPictureAsBlob(item.resolvedStream);
                    const dataUrl = await readBlobAsDataUrl(blob, '读取图片失败');
                    const pngBlob = await convertFileToPngBlob(blob, dataUrl);
                    const rawLabel = modal.querySelector('#stge-wb-manual-expr')?.value?.trim() || 'neutral';
                    const label = rawLabel.replace(/[\\/:*?"<>|\s]+/g, '_') || 'neutral';
                    const safeId = String(item.id || Date.now().toString(36)).replace(/[^a-zA-Z0-9_-]/g, '');
                    const spriteName = `${label}_${res.provider}_${safeId}`;
                    runtime.workbenchState.results.set(spriteName, {
                        label,
                        spriteName,
                        rawDataUrl: dataUrl,
                        rawBlob: pngBlob,
                        processedDataUrl: null,
                        processedBlob: null,
                        status: '搜图导入',
                    });
                    renderWorkbenchResults(modal);
                    modal._setSpriteBottomView?.('preview');
                    window.toastr?.success(`已送到差分预览 [${label}]，可继续去背或写入目录`, 'ST Galgame Engine');
                } catch (err) {
                    console.error('[ST-Galgame-Engine] Send search image to preview failed:', err);
                    window.toastr?.error(`送去预览失败: ${err.message}`, 'ST Galgame Engine');
                } finally {
                    sendBtn.disabled = false;
                    sendBtn.innerHTML = prevHtml;
                }
            });

            actions.append(refBtn, sendBtn);
            card.append(img, meta, actions);
            grid.appendChild(card);
        }

        gridWrap.appendChild(grid);

        if (res.hasMore || res.lastPage > 1 || res.page > 1) {
            const pager = document.createElement('div');
            pager.className = 'stge-sprite-search-pager';

            const prevBtn = document.createElement('button');
            prevBtn.type = 'button';
            prevBtn.className = 'menu_button';
            prevBtn.textContent = '上一页';
            prevBtn.disabled = res.page <= 1;
            prevBtn.addEventListener('click', () => runSearch(modal, res.page - 1));

            const info = document.createElement('span');
            info.className = 'stge-sprite-search-page-info';
            info.textContent = res.total > 0
                ? `第 ${res.page} / ${res.lastPage} 页（共 ${res.total} 张）`
                : `第 ${res.page} 页`;

            const nextBtn = document.createElement('button');
            nextBtn.type = 'button';
            nextBtn.className = 'menu_button';
            nextBtn.textContent = '下一页';
            nextBtn.disabled = !res.hasMore && res.page >= res.lastPage;
            nextBtn.addEventListener('click', () => runSearch(modal, res.page + 1));

            pager.append(prevBtn, info, nextBtn);
            gridWrap.appendChild(pager);
        }
    }

    function bindSpriteSearchEvents(modal) {
        const goBtn = modal.querySelector('#stge-wb-sprite-pic-go');
        const queryInput = modal.querySelector('#stge-wb-sprite-pic-query');
        const provSel = modal.querySelector('#stge-wb-sprite-pic-provider');
        syncSearchControls(modal);
        provSel?.addEventListener('change', () => syncSearchControls(modal));
        goBtn?.addEventListener('click', () => runSearch(modal, 1));
        queryInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                runSearch(modal, 1);
            }
        });
    }

    return {
        bindSpriteSearchEvents,
        runSearch,
    };
}
