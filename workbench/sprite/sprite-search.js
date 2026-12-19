import {
    searchPictures,
    fetchPictureAsBlob,
    isBooruProvider,
    normalizePictureProvider,
} from '../editors/picture-search.js';

export function buildSpriteSearchQuery(rawQuery, provider, soloSimpleBg = true) {
    const base = String(rawQuery || '').trim();
    if (!base) return '';
    if (!soloSimpleBg || !isBooruProvider(provider)) return base;
    const tokens = new Set(base.toLowerCase().split(/\s+/).filter(Boolean));
    const extras = [];
    if (!tokens.has('solo')) extras.push('solo');
    if (!tokens.has('simple_background') && !tokens.has('white_background') && !tokens.has('transparent_background')) {
        extras.push('simple_background');
    }
    return extras.length ? `${base} ${extras.join(' ')}` : base;
}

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

    function updateSearchCount(modal, countText = '') {
        const el = modal.querySelector('#stge-wb-search-count');
        if (el) el.textContent = countText;
    }

    function syncSoloCheckboxState(modal) {
        const provSel = modal.querySelector('#stge-wb-pic-provider');
        const soloWrap = modal.querySelector('.stge-sprite-pic-check');
        if (!provSel || !soloWrap) return;
        const booru = isBooruProvider(provSel.value);
        soloWrap.style.opacity = booru ? '1' : '0.45';
        soloWrap.title = booru
            ? 'Booru 图源自动附加 solo simple_background 过滤'
            : '仅 Booru 图源支持单人纯背标签过滤';
    }

    async function runSearch(modal, targetPage = 1) {
        const queryInput = modal.querySelector('#stge-wb-pic-query');
        const provSel = modal.querySelector('#stge-wb-pic-provider');
        const soloChk = modal.querySelector('#stge-wb-pic-solo');
        const gridWrap = modal.querySelector('#stge-wb-search-grid');
        if (!queryInput || !gridWrap) return;

        const rawQ = queryInput.value.trim();
        if (!rawQ) {
            window.toastr?.info('请输入英文角色特征标签（如 1girl silver_hair）', 'ST Galgame Engine');
            queryInput.focus();
            return;
        }

        const provider = normalizePictureProvider(provSel?.value, 'safebooru');
        const finalQuery = buildSpriteSearchQuery(rawQ, provider, soloChk?.checked !== false);
        const page = Math.max(1, Number(targetPage) || 1);

        if (state.abortController) {
            try { state.abortController.abort(); } catch { /* ignore */ }
        }
        state.abortController = new AbortController();
        state.provider = provider;
        state.lastQuery = rawQ;

        gridWrap.innerHTML = '<div class="stge-empty"><i class="fa-solid fa-spinner fa-spin"></i> 正在搜索立绘素材...</div>';

        try {
            const res = await searchPictures({
                provider,
                q: finalQuery,
                page,
                emptyOnly: false,
                categories: provider === 'wallhaven' ? '010' : undefined,
                sorting: provider === 'wallhaven' ? 'favorites' : undefined,
                signal: state.abortController.signal,
            });
            state.page = res.page;
            state.lastPage = res.lastPage;
            state.total = res.total;

            if (!res.results.length) {
                updateSearchCount(modal, '(0)');
                gridWrap.innerHTML = '<div class="stge-empty">未找到匹配图片，可尝试更换英文标签、切换图源或取消勾选「单人纯背」</div>';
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

        if (res.lastPage > 1 || res.page > 1) {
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
            nextBtn.disabled = res.page >= res.lastPage;
            nextBtn.addEventListener('click', () => runSearch(modal, res.page + 1));

            pager.append(prevBtn, info, nextBtn);
            gridWrap.appendChild(pager);
        }
    }

    function bindSpriteSearchEvents(modal) {
        const goBtn = modal.querySelector('#stge-wb-pic-go');
        const queryInput = modal.querySelector('#stge-wb-pic-query');
        const provSel = modal.querySelector('#stge-wb-pic-provider');
        syncSoloCheckboxState(modal);
        goBtn?.addEventListener('click', () => runSearch(modal, 1));
        queryInput?.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                runSearch(modal, 1);
            }
        });
        provSel?.addEventListener('change', () => syncSoloCheckboxState(modal));
    }

    return {
        bindSpriteSearchEvents,
        runSearch,
    };
}
