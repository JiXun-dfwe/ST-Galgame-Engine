import { getChatScopeInfo } from '../../core/constants.js';
import { generateWithReference } from '../image-api-adapter.js';
import { escapeHtml, readBlobAsDataUrl } from '../../core/utils.js';
import { openImageLightbox } from '../../ui/modal.js';
import { getRequestHeaders } from '../../core/st-context.js';
import { Popup } from '../../../../../popup.js';
import { getProxyBase, resolveProxyUrl } from '../../core/proxy-config.js';

const DEFAULT_BG_STYLE_PRESETS = [
    { id: 'galgame', name: '日系 Galgame 场景', prompt: '视觉小说背景插画，无人物，空镜，精致日系动漫场景美术', custom: false },
    { id: 'painterly', name: '精致厚涂插画', prompt: '精致厚涂数字绘景插画，无人物，空镜，电影级光影构图', custom: false },
    { id: 'watercolor', name: '清新水彩手绘', prompt: '清新日系水彩手绘背景插画，无人物，空镜，柔和通透光影', custom: false },
    { id: 'cyberpunk', name: '赛博霓虹夜景', prompt: '赛博朋克科幻都市背景插画，无人物，空镜，霓虹光影与细节建筑', custom: false },
    { id: 'fantasy', name: '奇幻史诗场景', prompt: '日系奇幻史诗场景背景插画，无人物，空镜，宏大建筑与氛围光效', custom: false },
    { id: 'raw', name: '自定义', prompt: '', custom: false },
];

export function createBgEditor({
    getSettings,
    saveSettings,
    tavernBridge,
    scopeHelper,
    onApplyCurrentBg = null,
}) {
    const state = {
        bgScopeKey: 'global',
        bgRows: [],
        bgRefUrl: '',
        bgRefTag: '',
        bgActivePresetSuffix: '',
        bgActivePresetDesc: '',
        localBgFiles: [],
        localBgSource: 'proxy',
        localProxyFavs: [],
        localProxyFavsLoaded: false,
        bottomView: 'library', // 'preview' | 'library'
        previewResults: [], // [{ id, tag, prompt, aspectRatio, dataUrl, status, savedUrl, refUrl }]
    };
    let bgAutoSaveTimer = null;
    let saveBgResourcesNow = () => {};
    const { getAvailableScopes, populateScopeSelect, openImportScopeModal } = scopeHelper;

    function populateBgDatalist(modal, files) {
        const dl = modal.querySelector('#stge-wb-bg-files-list');
        if (!dl) return;
        dl.innerHTML = (files || []).map(f => `<option value="/backgrounds/${encodeURIComponent(f)}">${escapeHtml(f)}</option>`).join('');
        state.localBgFiles = Array.isArray(files) ? files : [];
        renderBgLocalLibrary(modal);
    }

    function extractPicFavKey(url) {
        const clean = String(url || '').trim().split('?')[0].split('#')[0];
        const m = /^(?:https?:\/\/[^/]+)?(?:\/api\/plugins\/(?:stge-proxy\/picture|picture-proxy)|\/picture)\/(wallhaven|safebooru|konachan|yandere)\/favorite\/([a-zA-Z0-9_-]+)/i.exec(clean);
        return m ? `${m[1].toLowerCase()}/${m[2]}` : '';
    }

    function getBgBoundTagsForUrl(url) {
        const target = String(url || '').trim();
        const targetFavKey = extractPicFavKey(target);
        let decodedTarget = target;
        try { decodedTarget = decodeURIComponent(target); } catch {}
        const tags = [];
        for (const r of (state.bgRows || [])) {
            const u = String(r.url || '').trim();
            if (!u) continue;
            let decodedU = u;
            try { decodedU = decodeURIComponent(u); } catch {}
            const matched = u === target || decodedU === decodedTarget || (targetFavKey && extractPicFavKey(u) === targetFavKey);
            if (matched) {
                const t = String(r.tag || '').trim();
                if (t) tags.push(t);
            }
        }
        return tags;
    }

    async function refreshProxyBgFavorites(modal, { toast = false } = {}) {
        const grid = modal?.querySelector('#stge-wb-bg-lib-grid');
        if (grid && state.localBgSource === 'proxy' && !state.localProxyFavsLoaded) {
            grid.innerHTML = '<div class="stge-empty">正在读取本地收藏图片...</div>';
        }
        try {
            const res = await fetch(`${getProxyBase('picture')}/favorites`, { headers: getRequestHeaders() });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            state.localProxyFavs = Array.isArray(data?.items) ? data.items : [];
            state.localProxyFavsLoaded = true;
            if (state.localBgSource === 'proxy') renderBgLocalLibrary(modal);
            if (toast) window.toastr?.info(`已刷新本地收藏（${state.localProxyFavs.length} 张）`, 'ST Galgame Engine');
        } catch (err) {
            state.localProxyFavsLoaded = true;
            if (state.localBgSource === 'proxy' && grid) {
                grid.innerHTML = `<div class="stge-empty">读取本地收藏失败：${escapeHtml(err?.message || err)}（请确认 stge-proxy 已重启）</div>`;
            }
            if (toast) window.toastr?.error(err?.message || '读取本地收藏失败', 'ST Galgame Engine');
        }
    }

    function renderBgLocalLibrary(modal) {
        const grid = modal?.querySelector('#stge-wb-bg-lib-grid');
        if (!grid) return;
        const src = state.localBgSource === 'proxy' ? 'proxy' : 'tavern';
        const providerSel = modal.querySelector('#stge-wb-bg-lib-provider');
        if (providerSel) providerSel.style.display = src === 'proxy' ? '' : 'none';
        for (const btn of modal.querySelectorAll('[data-bg-lib-src]')) {
            btn.classList.toggle('is-active', btn.dataset.bgLibSrc === src);
        }
        const q = String(modal.querySelector('#stge-wb-bg-lib-search')?.value || '').trim().toLowerCase();
        const unboundOnly = Boolean(modal.querySelector('#stge-wb-bg-lib-unbound-only')?.checked);
        const providerFilter = String(providerSel?.value || '').trim().toLowerCase();
        const countEl = modal.querySelector('#stge-wb-bg-lib-count');

        const items = src === 'proxy'
            ? (Array.isArray(state.localProxyFavs) ? state.localProxyFavs : []).map((it) => {
                const url = `${getProxyBase('picture')}/${it.provider}/favorite/${it.id}`;
                return { src: 'proxy', provider: it.provider, id: it.id, file: `${it.provider} · ${it.filename}`, stem: `${it.provider}_${it.id}`, url, boundTags: getBgBoundTagsForUrl(url) };
            })
            : (Array.isArray(state.localBgFiles) ? state.localBgFiles : []).map((file) => {
                const url = `/backgrounds/${encodeURIComponent(file)}`;
                return { src: 'tavern', file, stem: String(file).replace(/\.[^.]+$/, ''), url, boundTags: getBgBoundTagsForUrl(url) };
            });

        const filtered = items.filter((it) => {
            if (src === 'proxy' && providerFilter && it.provider !== providerFilter) return false;
            if (unboundOnly && it.boundTags.length > 0) return false;
            if (!q) return true;
            return it.file.toLowerCase().includes(q) || it.boundTags.some((t) => t.toLowerCase().includes(q));
        });
        if (countEl) countEl.textContent = `(${filtered.length}/${items.length})`;
        if (src === 'proxy' && !state.localProxyFavsLoaded) {
            grid.innerHTML = '<div class="stge-empty">正在读取本地收藏图片...</div>';
            return;
        }
        if (!filtered.length) {
            const emptyMsg = src === 'proxy' ? 'picture-proxy 本地 favorites 目录暂无收藏图片' : '未扫描到酒馆本地背景文件';
            grid.innerHTML = items.length ? '<div class="stge-empty">没有匹配筛选条件的背景图</div>' : `<div class="stge-empty">${emptyMsg}</div>`;
            return;
        }
        grid.innerHTML = '';
        for (const it of filtered) {
            const isBound = it.boundTags.length > 0;
            const card = document.createElement('div');
            card.className = 'stge-result-card stge-lib-card';
            const badgeText = isBound ? `已绑定：${it.boundTags.join(' / ')}` : '未绑定';
            card.innerHTML = `
                <button type="button" class="stge-result-del" data-op="delete" title="永久删除此酒馆背景文件">×</button>
                <div class="stge-result-thumb">
                    <img src="${escapeHtml(it.url)}" alt="${escapeHtml(it.file)}" class="is-zoomable" loading="lazy" title="点击放大查看" />
                </div>
                <div class="stge-result-meta stge-lib-meta">
                    <span class="stge-lib-name" title="${escapeHtml(it.file)}">${escapeHtml(it.file)}</span>
                    <span class="stge-local-bind-badge ${isBound ? 'is-bound' : 'is-unbound'}" title="${escapeHtml(badgeText)}">${escapeHtml(badgeText)}</span>
                </div>
                <div class="stge-result-actions stge-lib-actions" style="grid-template-columns:repeat(2,minmax(0,1fr));">
                    <button type="button" class="menu_button" data-op="bind" title="绑定到当前作用域的背景标签映射">${isBound ? '再绑标签' : '绑定标签'}</button>
                    <button type="button" class="menu_button" data-op="apply" title="临时应用到当前舞台预览">应用</button>
                </div>
            `;
            card.querySelector('.stge-result-thumb img')?.addEventListener('click', () => {
                openImageLightbox(it.url, it.file);
            });
            card.querySelector('[data-op="bind"]')?.addEventListener('click', async () => {
                const rawTag = Popup?.show?.input
                    ? await Popup.show.input('绑定背景标签', `将「${it.file}」绑定到当前作用域的背景标签（逗号分隔多标签）：`, it.stem)
                    : window.prompt(`输入「${it.file}」对应的背景标签：`, it.stem);
                const cleanTag = String(rawTag || '').trim();
                if (!cleanTag) return;
                if (!state.bgRows.some((r) => r.tag === cleanTag && r.url === it.url)) {
                    state.bgRows.push({ tag: cleanTag, url: it.url });
                    renderBgList(modal);
                    saveBgResourcesNow();
                }
                renderBgLocalLibrary(modal);
                window.toastr?.success(`已绑定 [${cleanTag}] → ${it.file}`, 'ST Galgame Engine');
            });
            card.querySelector('[data-op="apply"]')?.addEventListener('click', () => {
                onApplyCurrentBg?.(modal, it.url, it.boundTags[0] || it.stem);
            });
            card.querySelector('[data-op="delete"]')?.addEventListener('click', async () => {
                const isProxy = it.src === 'proxy';
                const label = isProxy ? '本地收藏图片' : '酒馆背景文件';
                const ok = Popup?.show?.confirm
                    ? await Popup.show.confirm(`删除${label}`, `确定永久删除${label}「${it.file}」${isProxy ? '及其缓存' : ''}吗？${isBound ? '\n（注意：当前作用域已有标签引用它）' : ''}`)
                    : window.confirm(`确定永久删除${label}「${it.file}」吗？`);
                if (!ok) return;
                try {
                    const res = isProxy
                        ? await fetch(`${getProxyBase('picture')}/${it.provider}/favorite/${it.id}`, { method: 'DELETE', headers: getRequestHeaders() })
                        : await fetch('/api/backgrounds/delete', { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify({ bg: it.file }) });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    if (isProxy) {
                        state.localProxyFavs = state.localProxyFavs.filter((x) => !(x.provider === it.provider && x.id === it.id));
                        renderBgLocalLibrary(modal);
                    } else {
                        const files = await tavernBridge.fetchBackgroundFiles(true);
                        populateBgDatalist(modal, files);
                    }
                    window.toastr?.success(`已删除${label} ${it.file}`, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(err?.message || `删除${label}失败`, 'ST Galgame Engine');
                }
            });
            grid.appendChild(card);
        }
    }

    function renderBgList(modal) {
        const list = modal.querySelector('#stge-wb-bg-list');
        if (!list) return;
        if (!state.bgRows.length) {
            list.innerHTML = '<div class="stge-empty">暂无背景映射，点击上方「添加映射」或「导入酒馆现有背景」</div>';
            return;
        }
        list.innerHTML = '';
        state.bgRows.forEach((row, index) => {
            const item = document.createElement('div');
            item.className = 'stge-form-row';

            const thumb = document.createElement('img');
            thumb.className = 'stge-bg-thumb';
            thumb.alt = '';
            if (row.url) {
                thumb.src = row.url;
                thumb.draggable = true;
                thumb.classList.add('is-zoomable');
                thumb.title = '点击放大查看（可拖入左侧参考图槽位）';
            }
            thumb.addEventListener('dragstart', (e) => {
                const u = row.url?.trim();
                if (!u || !e.dataTransfer) return;
                e.dataTransfer.setData('application/x-stge-bg', JSON.stringify({ url: u, tag: row.tag || '' }));
                e.dataTransfer.setData('text/plain', u);
            });
            thumb.addEventListener('click', () => {
                const src = row.url?.trim();
                if (src) openImageLightbox(src, row.tag || '背景预览');
            });

            const tagInput = document.createElement('input');
            tagInput.type = 'text';
            tagInput.className = 'text_pole';
            tagInput.style.flex = '1';
            tagInput.placeholder = '标签名 (多标签用逗号分隔，如 黄昏教室, classroom_dusk)';
            tagInput.value = row.tag || '';
            tagInput.addEventListener('input', (e) => { row.tag = e.target.value; });

            const urlInput = document.createElement('input');
            urlInput.type = 'text';
            urlInput.className = 'text_pole';
            urlInput.style.flex = '1.6';
            urlInput.setAttribute('list', 'stge-wb-bg-files-list');
            urlInput.placeholder = '选择酒馆背景或输入图片 URL';
            urlInput.value = row.url || '';
            urlInput.addEventListener('input', (e) => {
                row.url = e.target.value;
                if (row.url.trim()) {
                    thumb.src = resolveProxyUrl(row.url.trim());
                    thumb.classList.add('is-zoomable');
                    thumb.title = '点击放大查看';
                } else {
                    thumb.removeAttribute('src');
                    thumb.classList.remove('is-zoomable');
                    thumb.removeAttribute('title');
                }
            });

            const localUploadBtn = document.createElement('button');
            localUploadBtn.type = 'button';
            localUploadBtn.className = 'menu_button';
            localUploadBtn.title = '选择本地图片上传';
            localUploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i>';
            localUploadBtn.addEventListener('click', () => {
                const picker = document.createElement('input');
                picker.type = 'file';
                picker.accept = 'image/*';
                picker.addEventListener('change', async () => {
                    const file = picker.files?.[0];
                    if (!file) return;
                    localUploadBtn.disabled = true;
                    try {
                        const stem = row.tag?.trim() || file.name.replace(/\.[^.]+$/, '') || 'bg';
                        const uploadedPath = await tavernBridge.uploadImageBlob(file, stem);
                        if (uploadedPath) {
                            row.url = uploadedPath;
                            urlInput.value = uploadedPath;
                            thumb.src = uploadedPath;
                            thumb.draggable = true;
                            thumb.classList.add('is-zoomable');
                            thumb.title = '点击放大查看（可拖入左侧参考图槽位）';
                            if (!row.tag) {
                                row.tag = file.name.replace(/\.[^.]+$/, '');
                                tagInput.value = row.tag;
                            }
                            saveBgResourcesNow();
                            window.toastr?.success(`已上传: ${file.name}`, 'ST Galgame Engine');
                        }
                    } catch (err) {
                        window.toastr?.error(err.message || '图片上传失败', 'ST Galgame Engine');
                    } finally {
                        localUploadBtn.disabled = false;
                    }
                });
                picker.click();
            });

            const uploadBgBtn = document.createElement('button');
            uploadBgBtn.type = 'button';
            uploadBgBtn.className = 'menu_button';
            uploadBgBtn.title = '设为当前舞台背景';
            uploadBgBtn.innerHTML = '<i class="fa-solid fa-display"></i>';
            uploadBgBtn.addEventListener('click', () => {
                const src = row.url?.trim();
                if (!src) { window.toastr?.warning('该行暂无图片链接'); return; }
                onApplyCurrentBg?.(modal, src, { tagOverride: row.tag?.trim() || '' });
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'menu_button';
            delBtn.title = '删除';
            delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
            delBtn.addEventListener('click', async () => {
                const removedUrl = String(row.url || '').trim();
                const cleanUrl = removedUrl.split('?')[0].split('#')[0];
                const isPicFav = /^(?:https?:\/\/[^/]+)?(?:\/api\/plugins\/(?:stge-proxy\/picture|picture-proxy)|\/picture)\/(wallhaven|safebooru|konachan|yandere)\/favorite\/([a-zA-Z0-9_-]+)/i.exec(cleanUrl);
                const isLocalUserFile = isStgeUserFileUrl(cleanUrl);
                if (!cleanUrl || (!isPicFav && !isLocalUserFile)) {
                    state.bgRows.splice(index, 1);
                    renderBgList(modal);
                    saveBgResourcesNow();
                    return;
                }
                const norm = (u) => String(u || '').trim().split('?')[0].split('#')[0];
                const s = getSettings();
                const curScope = state.bgScopeKey || 'global';
                let usedElsewhere = state.bgRows.some((r, idx) => idx !== index && norm(r.url) === cleanUrl)
                    || norm(state.bgRefUrl) === cleanUrl;
                if (!usedElsewhere && curScope !== 'global') {
                    usedElsewhere = Object.values(s.bgMappings || {}).some(u => norm(u) === cleanUrl);
                }
                if (!usedElsewhere) {
                    for (const [scopeKey, entry] of Object.entries(s.scopedConfigs || {})) {
                        if (scopeKey === curScope) continue;
                        if (Object.values(entry?.bgMappings || {}).some(u => norm(u) === cleanUrl)) { usedElsewhere = true; break; }
                    }
                }
                if (usedElsewhere) {
                    state.bgRows.splice(index, 1);
                    renderBgList(modal);
                    saveBgResourcesNow();
                    window.toastr?.info('已从当前列表移除（其他标签或角色仍在使用该图片，未删除本地文件）', 'ST Galgame Engine');
                    return;
                }
                const confirmDel = Popup?.show?.confirm
                    ? await Popup.show.confirm('删除本地背景图片', '确定删除此映射并同时删除磁盘上的本地图片文件吗？')
                    : window.confirm('确定删除此映射并同时删除磁盘上的本地图片文件吗？');
                if (!confirmDel) return;
                try {
                    if (isPicFav) {
                        const headers = getRequestHeaders();
                        const resp = await fetch(`${getProxyBase('picture')}/${isPicFav[1]}/favorite/${isPicFav[2]}`, { method: 'DELETE', headers });
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                    } else if (isLocalUserFile && tavernBridge?.deleteUserFile) {
                        await tavernBridge.deleteUserFile(cleanUrl);
                    }
                    state.bgRows.splice(index, 1);
                    renderBgList(modal);
                    saveBgResourcesNow();
                    window.toastr?.success('已删除本地背景文件及映射', 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(`删除失败，未移除映射：${err?.message || err}`, 'ST Galgame Engine');
                }
            });

            item.append(thumb, tagInput, urlInput, localUploadBtn, uploadBgBtn, delBtn);
            list.appendChild(item);
        });
    }


    function isStgeUserFileUrl(url) {
        const clean = String(url || '').trim().split('?')[0].split('#')[0];
        return /^\/?user\/files\/stge_[^/\\]+$/i.test(clean);
    }

    async function cleanupUnusedStgeFile(fileUrl) {
        const cleanTarget = String(fileUrl || '').trim().split('?')[0].split('#')[0];
        const picFavMatch = /^(?:https?:\/\/[^/]+)?(?:\/api\/plugins\/(?:stge-proxy\/picture|picture-proxy)|\/picture)\/(wallhaven|safebooru|konachan|yandere)\/favorite\/([a-zA-Z0-9_-]+)/i.exec(cleanTarget);
        if (!picFavMatch && (!isStgeUserFileUrl(cleanTarget) || !tavernBridge?.deleteUserFile)) return false;

        const norm = (u) => String(u || '').trim().split('?')[0].split('#')[0];
        if (state.bgRows.some(r => norm(r.url) === cleanTarget)) return false;
        if (norm(state.bgRefUrl) === cleanTarget) return false;

        const s = getSettings();
        if (state.bgScopeKey !== 'global') {
            const globalUrls = Object.values(s.bgMappings || {});
            if (globalUrls.some(u => norm(u) === cleanTarget)) return false;
        }
        for (const [scopeKey, entry] of Object.entries(s.scopedConfigs || {})) {
            if (scopeKey === state.bgScopeKey) continue;
            const scopedUrls = Object.values(entry?.bgMappings || {});
            if (scopedUrls.some(u => norm(u) === cleanTarget)) return false;
        }

        if (picFavMatch) {
            const headers = getRequestHeaders();
            return fetch(`${getProxyBase('picture')}/${picFavMatch[1]}/favorite/${picFavMatch[2]}`, { method: 'DELETE', headers }).then(r => r.ok).catch(() => false);
        }
        return tavernBridge.deleteUserFile(cleanTarget);
    }

    function getScopedBgFolderName(modal) {
        if (!state.bgScopeKey || state.bgScopeKey === 'global') return null;
        const sel = modal.querySelector('#stge-wb-res-scope');
        const label = sel?.options?.[sel.selectedIndex]?.textContent || '';
        const cleaned = label.replace(/^(当前)?(角色|群聊)\s*[:：]\s*/, '').trim();
        return cleaned || state.bgScopeKey.replace(/^(char|group):/, '').trim() || null;
    }

    async function uploadBgItemToLibrary(modal, { url, tag, btn = null, onDone = null } = {}) {
        if (!url) return;
        if (!tavernBridge?.uploadNativeBackground) {
            window.toastr?.error('当前环境不支持上传到酒馆背景库', 'ST Galgame Engine');
            return;
        }
        const folderName = getScopedBgFolderName(modal);
        const origHtml = btn ? btn.innerHTML : '';
        if (btn) {
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
        }
        try {
            const res = await tavernBridge.uploadNativeBackground(url, tag || 'bg', { folderName });
            if (!res.alreadyExisted) {
                const files = await tavernBridge.fetchBackgroundFiles(true);
                populateBgDatalist(modal, files);
            }
            if (res.alreadyExisted) {
                const msg = res.assignedFolder
                    ? `背景库已存在 [${res.filename}]，已归入角色背景库「${res.assignedFolder}」（未重复上传）`
                    : `背景库已存在 [${res.filename}]，无需重复上传`;
                window.toastr?.info(msg, 'ST Galgame Engine');
            } else {
                const msg = res.assignedFolder
                    ? `已上传到角色背景库「${res.assignedFolder}」: ${res.filename}`
                    : `已上传到全局背景库: ${res.filename}`;
                window.toastr?.success(msg, 'ST Galgame Engine');
            }
            onDone?.(res);
            if (res?.url && res.url !== url && isStgeUserFileUrl(url)) {
                await cleanupUnusedStgeFile(url);
            }
        } catch (err) {
            console.error('[ST-Galgame-Engine] Upload native background failed:', err);
            window.toastr?.error(`上传背景库失败: ${err.message}`, 'ST Galgame Engine');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        }
    }

    function switchBgBottomView(modal, view) {
        const next = view === 'preview' ? 'preview' : 'library';
        state.bottomView = next;
        if (!modal) return;
        for (const btn of modal.querySelectorAll('[data-bg-bottom-view]')) {
            btn.classList.toggle('is-active', btn.dataset.bgBottomView === next);
        }
        const previewTools = modal.querySelector('#stge-wb-bg-preview-tools');
        const libTools = modal.querySelector('#stge-wb-bg-lib-tools');
        const previewGrid = modal.querySelector('#stge-wb-bg-preview-grid');
        const libGrid = modal.querySelector('#stge-wb-bg-lib-grid');
        if (previewTools) previewTools.style.display = next === 'preview' ? '' : 'none';
        if (libTools) libTools.style.display = next === 'library' ? '' : 'none';
        if (previewGrid) previewGrid.style.display = next === 'preview' ? '' : 'none';
        if (libGrid) libGrid.style.display = next === 'library' ? '' : 'none';
        if (next === 'preview') renderBgPreviewGrid(modal);
        else renderBgLocalLibrary(modal);
    }

    function updateBgPreviewCount(modal) {
        const el = modal?.querySelector('#stge-wb-bg-preview-count');
        if (el) el.textContent = `(${state.previewResults.length})`;
    }

    function upsertPreviewItem(modal, item) {
        if (!item || !item.id) return null;
        const idx = state.previewResults.findIndex((x) => x.id === item.id);
        let target;
        if (idx >= 0) {
            target = { ...state.previewResults[idx], ...item };
            state.previewResults[idx] = target;
        } else {
            target = {
                id: String(item.id),
                tag: String(item.tag || '').trim() || `bg_${Date.now().toString(36)}`,
                prompt: String(item.prompt || ''),
                aspectRatio: String(item.aspectRatio || '16:9'),
                dataUrl: item.dataUrl || '',
                status: String(item.status || '生成中...'),
                savedUrl: item.savedUrl || '',
                refUrl: item.refUrl || '',
            };
            state.previewResults.unshift(target);
        }
        if (modal) {
            updateBgPreviewCount(modal);
            if (state.bottomView === 'preview') renderBgPreviewGrid(modal);
        }
        return target;
    }

    async function ensureLocalBgUrl(rawUrl, tag) {
        const clean = String(rawUrl || '').trim();
        if (!clean) return '';
        if (!/^data:/i.test(clean) && !/^https?:\/\//i.test(clean)) {
            return clean;
        }
        if (!tavernBridge?.uploadImageBlob) {
            throw new Error('当前环境不支持本地文件上传');
        }
        const resp = await fetch(clean);
        if (!resp.ok) throw new Error(`读取图片数据失败 (${resp.status})`);
        const blob = await resp.blob();
        const safeStem = String(tag || 'bg').split(/[,，]/)[0].trim().replace(/\s+/g, '_') || 'bg';
        const uploaded = await tavernBridge.uploadImageBlob(blob, `bg_${safeStem}`);
        if (!uploaded) throw new Error('本地保存未返回文件路径');
        return uploaded;
    }

    function getBgApiConfig() {
        const s = getSettings();
        const cgCfg = s.cgImageApi || {};
        const imgCfg = s.imageApi || {};
        const providerKey = cgCfg.provider || imgCfg.provider || 'openai_edit';
        const hasCgCfg = Boolean(cgCfg[providerKey === 'openai_edit' ? 'openai' : providerKey]?.apiKey || cgCfg[providerKey === 'openai_edit' ? 'openai' : providerKey]?.baseUrl);
        return hasCgCfg ? cgCfg : imgCfg;
    }

    async function savePreviewItemToMapping(modal, item, btn = null) {
        const imgUrl = item?.savedUrl || item?.dataUrl;
        if (!imgUrl) return false;
        const targetTag = String(item.tag || '').trim() || `bg_${Date.now().toString(36)}`;
        const origHtml = btn ? btn.innerHTML : '';
        if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>'; }
        try {
            const localUrl = await ensureLocalBgUrl(imgUrl, targetTag);
            if (!localUrl) return false;
            const existing = state.bgRows.find(r => (r.tag || '').trim().toLowerCase() === targetTag.toLowerCase());
            if (existing) {
                if (existing.url && existing.url !== localUrl && isStgeUserFileUrl(existing.url)) {
                    cleanupUnusedStgeFile(existing.url);
                }
                existing.url = localUrl;
            } else {
                state.bgRows.push({ tag: targetTag, url: localUrl });
            }
            item.savedUrl = localUrl;
            item.status = '已写入映射';
            renderBgList(modal);
            saveBgResourcesNow();
            renderBgPreviewGrid(modal);
            return true;
        } finally {
            if (btn) { btn.disabled = false; btn.innerHTML = origHtml; }
        }
    }

    async function regeneratePreviewItem(modal, item) {
        if (!item) return;
        const refImages = (item.refUrl || state.bgRefUrl) ? [item.refUrl || state.bgRefUrl] : [];
        item.status = '重绘中...';
        renderBgPreviewGrid(modal);
        try {
            const res = await generateWithReference({
                refImages,
                prompt: item.prompt || item.tag,
                aspectRatio: item.aspectRatio || '16:9',
                imageApiConfig: getBgApiConfig(),
            });
            item.dataUrl = res.dataUrl;
            item.savedUrl = '';
            item.status = '完成';
            window.toastr?.success(`已重绘背景 [${item.tag}]`, 'ST Galgame Engine');
        } catch (err) {
            item.status = `失败: ${err?.message || err}`;
            window.toastr?.error(`重绘失败: ${err?.message || err}`, 'ST Galgame Engine');
        }
        renderBgPreviewGrid(modal);
    }

    function renderBgPreviewGrid(modal) {
        if (!modal) return;
        updateBgPreviewCount(modal);
        const grid = modal.querySelector('#stge-wb-bg-preview-grid');
        if (!grid) return;
        if (!state.previewResults.length) {
            grid.innerHTML = '<div class="stge-empty">点击「生成背景」或由 AI 通过 MCP 批量生成后将在此展示预览（不自动落盘，需手动写入映射或图库）</div>';
            return;
        }
        grid.innerHTML = '';
        for (const item of state.previewResults) {
            const imgSrc = item.savedUrl || item.dataUrl || '';
            const hasImg = Boolean(imgSrc);
            const card = document.createElement('div');
            card.className = 'stge-result-card stge-bg-preview-card';
            card.innerHTML = `
                <button type="button" class="stge-result-del" data-op="remove" title="从预览移除">×</button>
                <div class="stge-result-thumb" style="aspect-ratio:16/9;">
                    ${hasImg
                        ? `<img src="${escapeHtml(imgSrc)}" alt="${escapeHtml(item.tag)}" class="is-zoomable" loading="lazy" title="点击放大查看" style="object-fit:cover;" />`
                        : `<span class="stge-empty" style="font-size:12px;">${escapeHtml(item.status || '生成中...')}</span>`}
                </div>
                <div class="stge-result-meta" style="display:flex;flex-direction:column;gap:4px;">
                    <input type="text" class="text_pole stge-bg-preview-tag-input" value="${escapeHtml(item.tag)}" placeholder="背景标签（逗号分隔多别名）" style="font-size:12px;padding:3px 6px;" />
                    <span class="stge-hint" style="margin:0;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(item.prompt || '')}">${escapeHtml(item.status || '')}${item.prompt ? ` · ${escapeHtml(item.prompt.slice(0, 32))}` : ''}</span>
                </div>
                <div class="stge-result-actions" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px;">
                    <button type="button" class="menu_button" data-op="save" ${hasImg ? '' : 'disabled'} title="保存到本地并写入当前作用域映射">写入映射</button>
                    <button type="button" class="menu_button" data-op="upload" ${hasImg ? '' : 'disabled'} title="上传到酒馆背景库并绑定映射">存酒馆库</button>
                    <button type="button" class="menu_button" data-op="regen" title="使用当前提示词与参考图重新生成">重绘</button>
                    <button type="button" class="menu_button" data-op="ref" ${hasImg ? '' : 'disabled'} title="设为上方图生图参考图">设为参考</button>
                    <button type="button" class="menu_button" data-op="stage" ${hasImg ? '' : 'disabled'} title="临时应用到舞台背景试看">试看</button>
                </div>
            `;
            card.querySelector('.stge-bg-preview-tag-input')?.addEventListener('input', (e) => {
                item.tag = e.target.value;
            });
            card.querySelector('.stge-result-thumb img')?.addEventListener('click', () => {
                if (imgSrc) openImageLightbox(imgSrc, item.tag || '背景预览');
            });
            card.querySelector('[data-op="remove"]')?.addEventListener('click', () => {
                state.previewResults = state.previewResults.filter((x) => x.id !== item.id);
                renderBgPreviewGrid(modal);
            });
            card.querySelector('[data-op="save"]')?.addEventListener('click', async (e) => {
                try {
                    const ok = await savePreviewItemToMapping(modal, item, e.currentTarget);
                    if (ok) window.toastr?.success(`已写入映射 [${item.tag}]`, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(`写入映射失败: ${err?.message || err}`, 'ST Galgame Engine');
                }
            });
            card.querySelector('[data-op="upload"]')?.addEventListener('click', (e) => {
                if (!imgSrc) return;
                const targetTag = String(item.tag || '').trim() || 'bg';
                uploadBgItemToLibrary(modal, {
                    url: imgSrc,
                    tag: targetTag.split(/[,，]/)[0].trim() || 'bg',
                    btn: e.currentTarget,
                    onDone: (res) => {
                        if (res?.url) {
                            const existing = state.bgRows.find(r => (r.tag || '').trim().toLowerCase() === targetTag.toLowerCase());
                            if (existing) existing.url = res.url;
                            else state.bgRows.push({ tag: targetTag, url: res.url });
                            item.savedUrl = res.url;
                            item.status = '已存酒馆库';
                            renderBgList(modal);
                            saveBgResourcesNow();
                            renderBgPreviewGrid(modal);
                        }
                    },
                });
            });
            card.querySelector('[data-op="regen"]')?.addEventListener('click', () => regeneratePreviewItem(modal, item));
            card.querySelector('[data-op="ref"]')?.addEventListener('click', () => {
                if (!imgSrc) return;
                setBgRefImage(modal, imgSrc, item.tag || '');
                window.toastr?.info('已设为图生图参考图', 'ST Galgame Engine');
            });
            card.querySelector('[data-op="stage"]')?.addEventListener('click', () => {
                if (!imgSrc) return;
                const cssUrl = `url("${imgSrc.replace(/"/g, '\\"')}")`;
                document.querySelectorAll('.stge-bg-buffer.is-active').forEach((el) => { el.style.backgroundImage = cssUrl; });
                const bg1 = document.getElementById('bg1');
                if (bg1) bg1.style.backgroundImage = cssUrl;
                window.toastr?.info('已临时应用到当前背景', 'ST Galgame Engine');
            });
            grid.appendChild(card);
        }
    }

    function setBgRefImage(modal, url) {
        state.bgRefUrl = String(url || '').trim();
        const img = modal.querySelector('#stge-wb-bg-ref-preview');
        const empty = modal.querySelector('#stge-wb-bg-ref-empty');
        const badge = modal.querySelector('#stge-wb-bg-gen-mode');
        if (img && empty) {
            if (state.bgRefUrl) {
                img.src = state.bgRefUrl;
                img.style.display = 'block';
                empty.style.display = 'none';
            } else {
                img.removeAttribute('src');
                img.style.display = 'none';
                empty.style.display = 'inline';
            }
        }
        if (badge) {
            const isI2I = Boolean(state.bgRefUrl);
            badge.textContent = isI2I ? '图生图' : '文生图';
            badge.classList.toggle('is-img2img', isI2I);
        }
    }

    function getAllBgStylePresets() {
        const s = getSettings();
        const custom = Array.isArray(s.customBgStylePresets) ? s.customBgStylePresets : [];
        const overrides = s.bgStylePromptOverrides || {};
        return [
            ...DEFAULT_BG_STYLE_PRESETS.map(p => ({
                ...p,
                defaultPrompt: p.prompt,
                prompt: Object.prototype.hasOwnProperty.call(overrides, p.id) ? overrides[p.id] : p.prompt,
                overridden: Object.prototype.hasOwnProperty.call(overrides, p.id),
                custom: false,
            })),
            ...custom.map(c => ({ ...c, custom: true })),
        ];
    }

    function renderBgStylePresets(modal) {
        const bar = modal.querySelector('#stge-wb-bg-style-presets');
        const addBtn = modal.querySelector('#stge-wb-bg-add-style-preset');
        if (!bar || !addBtn) return;
        bar.querySelectorAll('.stge-bg-style-chip').forEach(el => el.remove());

        const all = getAllBgStylePresets().filter(p => String(p.prompt || '').trim());
        const promptEl = modal.querySelector('#stge-wb-bg-gen-prompt');
        const curPrompt = promptEl?.value || '';

        for (const p of all) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'menu_button stge-bg-preset-chip stge-bg-style-chip';
            if (curPrompt.includes(p.prompt)) chip.classList.add('is-active');
            chip.dataset.styleId = p.id;
            chip.dataset.desc = p.prompt;
            chip.title = p.prompt;

            const labelSpan = document.createElement('span');
            labelSpan.textContent = p.name;
            chip.appendChild(labelSpan);

            if (p.custom) {
                const delSpan = document.createElement('span');
                delSpan.textContent = '×';
                delSpan.title = '删除此自定义画风';
                delSpan.style.cssText = 'margin-left:5px;opacity:0.65;font-weight:bold;';
                delSpan.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    const s = getSettings();
                    if (!Array.isArray(s.customBgStylePresets)) return;
                    s.customBgStylePresets = s.customBgStylePresets.filter(item => item.id !== p.id);
                    saveSettings();
                    renderBgStylePresets(modal);
                    window.toastr?.info(`已删除自定义画风: ${p.name}`, 'ST Galgame Engine');
                });
                chip.appendChild(delSpan);
            }

            chip.addEventListener('click', () => {
                const targetPromptEl = modal.querySelector('#stge-wb-bg-gen-prompt');
                if (!targetPromptEl) return;
                const allStyleChips = Array.from(bar.querySelectorAll('.stge-bg-style-chip'));
                const wasActive = chip.classList.contains('is-active');
                allStyleChips.forEach(c => c.classList.remove('is-active'));

                let nextPrompt = targetPromptEl.value || '';
                for (const item of all) {
                    if (item.prompt && nextPrompt.includes(item.prompt)) {
                        nextPrompt = nextPrompt.replace(item.prompt, '').replace(/^[，,；;\s]+|[，,；;\s]+$/g, '').replace(/[，,]{2,}/g, '，');
                    }
                }

                if (wasActive) {
                    targetPromptEl.value = nextPrompt;
                    return;
                }

                chip.classList.add('is-active');
                targetPromptEl.value = nextPrompt ? `${p.prompt}，${nextPrompt}` : p.prompt;
            });

            bar.insertBefore(chip, addBtn);
        }
    }


    function wire(modal) {

        const bgFileInput = modal.querySelector('#stge-wb-bg-file-input');
        modal.querySelector('#stge-wb-upload-bg')?.addEventListener('click', () => {
            if (bgFileInput) { bgFileInput.value = ''; bgFileInput.click(); }
        });
        bgFileInput?.addEventListener('change', async () => {
            const files = Array.from(bgFileInput.files || []);
            if (!files.length) return;
            let okCount = 0;
            for (const file of files) {
                try {
                    const stem = file.name.replace(/\.[^.]+$/, '') || 'bg';
                    const uploadedPath = await tavernBridge.uploadImageBlob(file, stem);
                    if (uploadedPath) {
                        state.bgRows.push({ tag: stem, url: uploadedPath });
                        okCount++;
                    }
                } catch (err) {
                    window.toastr?.error(`${file.name}: ${err.message}`, 'ST Galgame Engine');
                }
            }
            if (okCount > 0) {
                renderBgList(modal);
                saveBgResourcesNow();
                window.toastr?.success(`已上传并自动保存 ${okCount} 张本地图片`, 'ST Galgame Engine');
            }
        });

        modal.querySelector('#stge-wb-add-bg').addEventListener('click', () => {
            state.bgRows.push({ tag: '', url: '' });
            renderBgList(modal);
        });

        modal.querySelector('#stge-wb-clear-bg')?.addEventListener('click', async () => {
            if (!state.bgRows.length) {
                window.toastr?.info('当前没有可清空的背景映射', 'ST Galgame Engine');
                return;
            }
            const confirmed = Popup?.show?.confirm
                ? await Popup.show.confirm('清空背景标签映射', `确定要清空当前列表中的 ${state.bgRows.length} 条背景映射吗？`)
                : window.confirm(`确定要清空当前列表中的 ${state.bgRows.length} 条背景映射吗？`);
            if (!confirmed) return;
            const removedUrls = state.bgRows.map(r => r.url?.trim()).filter(Boolean);
            state.bgRows = [];
            renderBgList(modal);
            saveBgResourcesNow();
            for (const u of removedUrls) cleanupUnusedStgeFile(u);
            window.toastr?.info('已清空背景映射列表', 'ST Galgame Engine');
        });

        modal.querySelector('#stge-wb-bg-ref-preview')?.addEventListener('click', () => {
            if (state.bgRefUrl) openImageLightbox(state.bgRefUrl, '图生图参考图');
        });

        modal.querySelector('#stge-wb-bg-ref-file')?.addEventListener('change', (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            readBlobAsDataUrl(file, '读取参考图失败').then((url) => setBgRefImage(modal, url)).catch(() => {});
        });

        modal.querySelector('#stge-wb-bg-grab-cur')?.addEventListener('click', () => {
            const cur = tavernBridge?.getCurrentTavernBackgroundUrl?.();
            if (!cur) {
                window.toastr?.warning('未检测到当前酒馆背景图', 'ST Galgame Engine');
                return;
            }
            setBgRefImage(modal, cur);
            window.toastr?.info('已抓取当前酒馆背景作为参考图', 'ST Galgame Engine');
        });

        modal.querySelector('#stge-wb-bg-ref-clear')?.addEventListener('click', () => {
            setBgRefImage(modal, '');
        });

        const bgRefBox = modal.querySelector('#stge-wb-bg-ref-box');
        if (bgRefBox) {
            bgRefBox.addEventListener('click', (e) => {
                if (e.target?.id === 'stge-wb-bg-ref-preview' || state.bgRefUrl) return;
                modal.querySelector('#stge-wb-bg-ref-file')?.click();
            });
            bgRefBox.addEventListener('dragover', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bgRefBox.classList.add('is-dragover');
            });
            bgRefBox.addEventListener('dragleave', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bgRefBox.classList.remove('is-dragover');
            });
            bgRefBox.addEventListener('drop', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bgRefBox.classList.remove('is-dragover');
                const file = e.dataTransfer?.files?.[0];
                if (file && file.type?.startsWith('image/')) {
                    readBlobAsDataUrl(file, '读取参考图失败').then((url) => {
                        setBgRefImage(modal, url, file.name.replace(/\.[^.]+$/, ''));
                        window.toastr?.info('已拖入图生图参考图', 'ST Galgame Engine');
                    }).catch(() => {});
                    return;
                }
                const stgeRaw = e.dataTransfer?.getData('application/x-stge-bg');
                if (stgeRaw) {
                    try {
                        const parsed = JSON.parse(stgeRaw);
                        if (parsed?.url) {
                            setBgRefImage(modal, parsed.url, parsed.tag || '');
                            const tagEl = modal.querySelector('#stge-wb-bg-gen-tag');
                            if (tagEl && !tagEl.value.trim() && parsed.tag) tagEl.value = parsed.tag;
                            window.toastr?.info('已设为图生图参考图', 'ST Galgame Engine');
                            return;
                        }
                    } catch (_) {}
                }
                const droppedUrl = (e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '').trim();
                if (droppedUrl && (/^(https?:|data:image\/|\/)/i.test(droppedUrl))) {
                    setBgRefImage(modal, droppedUrl);
                    window.toastr?.info('已拖入参考图链接', 'ST Galgame Engine');
                }
            });
        }

        for (const btn of modal.querySelectorAll('[data-bg-bottom-view]')) {
            btn.addEventListener('click', () => {
                switchBgBottomView(modal, btn.dataset.bgBottomView);
            });
        }
        modal.querySelector('#stge-wb-bg-preview-clear')?.addEventListener('click', () => {
            state.previewResults = [];
            renderBgPreviewGrid(modal);
        });
        modal.querySelector('#stge-wb-bg-preview-save-all')?.addEventListener('click', async (e) => {
            const ready = state.previewResults.filter((x) => x.dataUrl && !x.savedUrl);
            if (!ready.length) {
                window.toastr?.info('没有待写入映射的已完成预览图', 'ST Galgame Engine');
                return;
            }
            const btn = e.currentTarget;
            const origHtml = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 写入中...';
            let okCount = 0;
            try {
                for (const item of ready) {
                    try {
                        if (await savePreviewItemToMapping(modal, item)) okCount++;
                    } catch (err) {
                        console.warn('[STGE] Batch save bg mapping failed:', item.tag, err);
                    }
                }
                window.toastr?.success(`已写入 ${okCount}/${ready.length} 张背景到当前作用域映射`, 'ST Galgame Engine');
            } finally {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        });
        modal.querySelector('#stge-wb-bg-preview-upload-all')?.addEventListener('click', async (e) => {
            const ready = state.previewResults.filter((x) => x.dataUrl && x.status !== '已存酒馆库');
            if (!ready.length) {
                window.toastr?.info('没有待上传酒馆图库的已完成预览图', 'ST Galgame Engine');
                return;
            }
            const btn = e.currentTarget;
            const origHtml = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 上传中...';
            let okCount = 0;
            try {
                for (const item of ready) {
                    const targetTag = String(item.tag || '').trim() || 'bg';
                    await new Promise((resolve) => {
                        uploadBgItemToLibrary(modal, {
                            url: item.savedUrl || item.dataUrl,
                            tag: targetTag.split(/[,，]/)[0].trim() || 'bg',
                            onDone: (res) => {
                                if (res?.url) {
                                    const existing = state.bgRows.find(r => (r.tag || '').trim().toLowerCase() === targetTag.toLowerCase());
                                    if (existing) existing.url = res.url;
                                    else state.bgRows.push({ tag: targetTag, url: res.url });
                                    item.savedUrl = res.url;
                                    item.status = '已存酒馆库';
                                    okCount++;
                                }
                                resolve();
                            },
                        }).catch(() => resolve());
                    });
                }
                renderBgList(modal);
                saveBgResourcesNow();
                renderBgPreviewGrid(modal);
                window.toastr?.success(`已上传并绑定 ${okCount}/${ready.length} 张背景到酒馆图库`, 'ST Galgame Engine');
            } finally {
                btn.disabled = false;
                btn.innerHTML = origHtml;
            }
        });

        modal.querySelector('#stge-wb-bg-add-style-preset')?.addEventListener('click', async () => {
            const promptEl = modal.querySelector('#stge-wb-bg-gen-prompt');
            let stylePrompt = promptEl?.value.trim() || '';
            if (!stylePrompt) {
                const rawPrompt = Popup?.show?.input
                    ? await Popup.show.input('新建画风预设', '请输入画风提示词内容：', '')
                    : window.prompt('请输入画风提示词内容：', '');
                stylePrompt = String(rawPrompt || '').trim();
                if (!stylePrompt) return;
                if (promptEl) promptEl.value = stylePrompt;
            }
            const rawName = Popup?.show?.input
                ? await Popup.show.input('保存画风预设', '请输入新画风预设名称（如：日系水彩）：', '')
                : window.prompt('请输入新画风预设名称：', '');
            const typedName = String(rawName || '').trim();
            if (!typedName) return;

            const s = getSettings();
            if (!Array.isArray(s.customBgStylePresets)) s.customBgStylePresets = [];
            const existing = s.customBgStylePresets.find(p => p.name === typedName);
            if (existing) {
                existing.prompt = stylePrompt;
            } else {
                s.customBgStylePresets.push({ id: `custom_${Date.now().toString(36)}`, name: typedName, prompt: stylePrompt });
            }
            saveSettings();
            renderBgStylePresets(modal);
            window.toastr?.success(`已保存画风预设: ${typedName}`, 'ST Galgame Engine');
        });

        const quickPresetsBar = modal.querySelector('#stge-wb-bg-quick-presets');
        const addQuickPresetBtn = modal.querySelector('#stge-wb-bg-add-quick-preset');
        const getBuiltinPresetChips = () => Array.from(modal.querySelectorAll('#stge-wb-bg-quick-presets .stge-bg-preset-chip[data-desc]'));
        const presetSuffixes = getBuiltinPresetChips().map(c => c.dataset.suffix).filter(Boolean);
        const stripSuffix = (tag) => {
            if (!presetSuffixes.length) return String(tag || '').trim();
            const re = new RegExp(`_(?:${presetSuffixes.join('|')})$`, 'i');
            return String(tag || '').trim().replace(re, '');
        };

        const togglePresetChip = (chip) => {
            const promptEl = modal.querySelector('#stge-wb-bg-gen-prompt');
            const tagEl = modal.querySelector('#stge-wb-bg-gen-tag');
            const suffix = chip.dataset.suffix || '';
            const desc = chip.dataset.desc || '';
            if (!desc) return;
            const isCustomChip = chip.classList.contains('stge-bg-custom-preset-chip');
            const wasActive = chip.classList.contains('is-active');

            if (isCustomChip) {
                let curPrompt = promptEl?.value || '';
                if (wasActive) {
                    chip.classList.remove('is-active');
                    if (curPrompt.includes(desc)) {
                        curPrompt = curPrompt.replace(desc, '').replace(/^[，,；;\s]+|[，,；;\s]+$/g, '').replace(/[，,]{2,}/g, '，');
                        if (promptEl) promptEl.value = curPrompt;
                    }
                } else {
                    chip.classList.add('is-active');
                    if (promptEl && !curPrompt.includes(desc)) {
                        promptEl.value = curPrompt ? `${curPrompt}，${desc}` : desc;
                    }
                }
                return;
            }

            const builtinChips = getBuiltinPresetChips().filter(c => !c.classList.contains('stge-bg-custom-preset-chip'));
            const builtinDescs = builtinChips.map(c => c.dataset.desc).filter(Boolean);
            builtinChips.forEach(c => c.classList.remove('is-active'));

            let curPrompt = promptEl?.value || '';
            for (const d of builtinDescs) {
                if (curPrompt.includes(d)) {
                    curPrompt = curPrompt.replace(d, '').replace(/^[，,；;\s]+|[，,；;\s]+$/g, '').replace(/[，,]{2,}/g, '，');
                }
            }

            if (wasActive) {
                state.bgActivePresetSuffix = '';
                state.bgActivePresetDesc = '';
                if (promptEl) promptEl.value = curPrompt;
                return;
            }

            chip.classList.add('is-active');
            state.bgActivePresetSuffix = suffix;
            state.bgActivePresetDesc = desc;
            if (promptEl) {
                promptEl.value = curPrompt ? `${curPrompt}，${desc}` : desc;
            }
            if (tagEl && suffix) {
                const curTag = tagEl.value.trim();
                const baseTag = stripSuffix(curTag || state.bgRefTag || state.bgPreviewTag);
                if (baseTag && (!curTag || curTag === state.bgRefTag || curTag === state.bgPreviewTag || new RegExp(`_(?:${presetSuffixes.join('|')})$`, 'i').test(curTag))) {
                    tagEl.value = `${baseTag}_${suffix}`;
                }
            }
        };

        getBuiltinPresetChips().forEach((chip) => {
            chip.addEventListener('click', () => togglePresetChip(chip));
        });

        const VARIANT_PROMPT_TEXT = '基于参考图生成场景差分，保持原有场景构图、视角、建筑与物体位置完全一致，仅调整时段、天气或光线氛围';
        const variantChip = modal.querySelector('#stge-wb-bg-variant-chip');
        variantChip?.addEventListener('click', () => {
            const promptEl = modal.querySelector('#stge-wb-bg-gen-prompt');
            if (!promptEl) return;
            const wasActive = variantChip.classList.contains('is-active');
            let curPrompt = promptEl.value || '';
            if (wasActive) {
                variantChip.classList.remove('is-active');
                if (curPrompt.includes(VARIANT_PROMPT_TEXT)) {
                    promptEl.value = curPrompt.replace(VARIANT_PROMPT_TEXT, '').replace(/^[，,；;\s]+|[，,；;\s]+$/g, '').replace(/[，,]{2,}/g, '，');
                }
                return;
            }
            if (!state.bgRefUrl && state.bgPreviewUrl) {
                setBgRefImage(modal, state.bgPreviewUrl, state.bgPreviewTag || '');
            }
            variantChip.classList.add('is-active');
            if (!curPrompt.includes(VARIANT_PROMPT_TEXT)) {
                promptEl.value = curPrompt ? `${VARIANT_PROMPT_TEXT}，${curPrompt}` : VARIANT_PROMPT_TEXT;
            }
        });

        const renderCustomQuickPresets = () => {
            if (!quickPresetsBar || !addQuickPresetBtn) return;
            quickPresetsBar.querySelectorAll('.stge-bg-custom-preset-chip').forEach(el => el.remove());
            const list = Array.isArray(getSettings().customBgQuickPresets) ? getSettings().customBgQuickPresets : [];
            const curPrompt = modal.querySelector('#stge-wb-bg-gen-prompt')?.value || '';
            for (const item of list) {
                if (!item?.name || !item?.desc) continue;
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'menu_button stge-bg-preset-chip stge-bg-custom-preset-chip';
                if (curPrompt.includes(item.desc)) chip.classList.add('is-active');
                chip.dataset.desc = item.desc;
                chip.title = item.desc;

                const labelSpan = document.createElement('span');
                labelSpan.textContent = item.name;
                const delSpan = document.createElement('span');
                delSpan.textContent = '×';
                delSpan.title = '删除此常用预设';
                delSpan.style.cssText = 'margin-left:5px;opacity:0.65;font-weight:bold;';
                delSpan.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    const s = getSettings();
                    if (!Array.isArray(s.customBgQuickPresets)) return;
                    s.customBgQuickPresets = s.customBgQuickPresets.filter(p => p.id !== item.id);
                    saveSettings();
                    renderCustomQuickPresets();
                    window.toastr?.info(`已删除常用预设: ${item.name}`, 'ST Galgame Engine');
                });

                chip.append(labelSpan, delSpan);
                chip.addEventListener('click', () => togglePresetChip(chip));
                quickPresetsBar.insertBefore(chip, addQuickPresetBtn);
            }
        };
        renderCustomQuickPresets();

        addQuickPresetBtn?.addEventListener('click', async () => {
            const promptEl = modal.querySelector('#stge-wb-bg-gen-prompt');
            let desc = promptEl?.value.trim() || '';
            if (!desc) {
                const rawDesc = Popup?.show?.input
                    ? await Popup.show.input('新建常用提示词预设', '请输入常用提示词内容（例如：帮我把图中的人物去除，只留下空镜）：', '')
                    : window.prompt('请输入常用提示词内容：', '');
                desc = String(rawDesc || '').trim();
                if (!desc) return;
                if (promptEl) promptEl.value = desc;
            }
            const rawName = Popup?.show?.input
                ? await Popup.show.input('保存常用提示词预设', '请为该提示词设置一个简短按钮名称（如：去人物空镜）：', '')
                : window.prompt('请为该提示词设置一个简短按钮名称（如：去人物空镜）：', '');
            const name = String(rawName || '').trim();
            if (!name) return;

            const s = getSettings();
            if (!Array.isArray(s.customBgQuickPresets)) s.customBgQuickPresets = [];
            const existing = s.customBgQuickPresets.find(p => p.name === name);
            if (existing) {
                existing.desc = desc;
            } else {
                s.customBgQuickPresets.push({ id: `qp_${Date.now().toString(36)}`, name, desc });
            }
            saveSettings();
            renderCustomQuickPresets();
            window.toastr?.success(`已保存常用预设: ${name}`, 'ST Galgame Engine');
        });

        async function runBgGeneration() {
            const genBtn = modal.querySelector('#stge-wb-gen-bg');
            const tagEl = modal.querySelector('#stge-wb-bg-gen-tag');
            const promptEl = modal.querySelector('#stge-wb-bg-gen-prompt');
            const aspectEl = modal.querySelector('#stge-wb-bg-gen-aspect');

            const rawTag = tagEl?.value.trim() || '';
            const customPrompt = promptEl?.value.trim() || '';
            const refImages = state.bgRefUrl ? [state.bgRefUrl] : [];
            if (!rawTag && !customPrompt && refImages.length === 0) {
                window.toastr?.warning('请填写画面描述、选择画风/常用预设，或提供参考图', 'ST Galgame Engine');
                return;
            }
            const finalTag = rawTag || `bg_${Date.now().toString(36)}`;
            const aspectRatio = aspectEl?.value || '16:9';
            const apiCfg = getBgApiConfig();
            const prompt = customPrompt || (rawTag ? finalTag.replace(/_/g, ' ') : '');

            const itemId = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
            const previewItem = upsertPreviewItem(modal, {
                id: itemId,
                tag: finalTag,
                prompt,
                aspectRatio,
                dataUrl: '',
                status: '生成中...',
                refUrl: state.bgRefUrl || '',
            });
            switchBgBottomView(modal, 'preview');

            const origHtml = genBtn ? genBtn.innerHTML : '';
            if (genBtn) {
                genBtn.disabled = true;
                genBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 生成中...';
            }

            try {
                const res = await generateWithReference({
                    refImages,
                    prompt,
                    aspectRatio,
                    imageApiConfig: apiCfg,
                });
                previewItem.dataUrl = res.dataUrl;
                previewItem.status = '完成';
                renderBgPreviewGrid(modal);
                window.toastr?.success(`已生成背景 [${finalTag}]，请在下方「生成预览」区手动写入映射或图库`, 'ST Galgame Engine');
            } catch (err) {
                previewItem.status = `失败: ${err.message}`;
                renderBgPreviewGrid(modal);
                console.error('[ST-Galgame-Engine] Background generation failed:', err);
                window.toastr?.error(`背景生成失败: ${err.message}`, 'ST Galgame Engine');
            } finally {
                if (genBtn) {
                    genBtn.disabled = false;
                    genBtn.innerHTML = origHtml;
                }
            }
        }

        modal.querySelector('#stge-wb-gen-bg')?.addEventListener('click', () => runBgGeneration());

        for (const btn of modal.querySelectorAll('[data-bg-lib-src]')) {
            btn.addEventListener('click', () => {
                const nextSrc = btn.dataset.bgLibSrc === 'proxy' ? 'proxy' : 'tavern';
                if (state.localBgSource === nextSrc) return;
                state.localBgSource = nextSrc;
                renderBgLocalLibrary(modal);
                if (nextSrc === 'proxy' && !state.localProxyFavsLoaded) {
                    refreshProxyBgFavorites(modal, { toast: false });
                }
            });
        }
        modal.querySelector('#stge-wb-bg-lib-provider')?.addEventListener('change', () => renderBgLocalLibrary(modal));
        modal.querySelector('#stge-wb-bg-lib-search')?.addEventListener('input', () => renderBgLocalLibrary(modal));
        modal.querySelector('#stge-wb-bg-lib-unbound-only')?.addEventListener('change', () => renderBgLocalLibrary(modal));
        modal.querySelector('#stge-wb-bg-lib-refresh')?.addEventListener('click', async () => {
            if (state.localBgSource === 'proxy') {
                await refreshProxyBgFavorites(modal, { toast: true });
                return;
            }
            const files = await tavernBridge.fetchBackgroundFiles(true);
            populateBgDatalist(modal, files);
            window.toastr?.info(`已刷新酒馆图库（${files.length} 张）`, 'ST Galgame Engine');
        });
        modal.querySelector('#stge-wb-bg-list')?.addEventListener('change', () => renderBgLocalLibrary(modal));

        modal.querySelector('#stge-wb-scan-bg').addEventListener('click', async () => {
            const files = await tavernBridge.fetchBackgroundFiles(true);
            if (!files.length) { window.toastr?.info('未扫描到酒馆背景文件'); return; }
            populateBgDatalist(modal, files);
            const existing = new Set(state.bgRows.map(r => r.tag.trim().toLowerCase()).filter(Boolean));
            let added = 0;
            for (const f of files) {
                const stem = String(f).replace(/\.[^.]+$/, '');
                if (!stem || existing.has(stem.toLowerCase())) continue;
                state.bgRows.push({ tag: stem, url: `/backgrounds/${encodeURIComponent(f)}` });
                existing.add(stem.toLowerCase());
                added++;
            }
            renderBgList(modal);
            if (added > 0) saveBgResourcesNow();
            window.toastr?.success(added > 0 ? `已导入并保存 ${added} 条背景映射` : '酒馆背景均已在列表中', 'ST Galgame Engine');
        });

        const bgModeSel = modal.querySelector('#stge-wb-bg-source-mode');
        const bgAutoEmptyChk = modal.querySelector('#stge-wb-bg-auto-empty-only');
        if (bgModeSel) {
            const sInit = getSettings();
            const curBgMode = ['wallhaven', 'safebooru', 'konachan', 'yandere'].includes(sInit.bgSourceMode) ? sInit.bgSourceMode : 'local';
            bgModeSel.value = curBgMode;
            bgModeSel.addEventListener('change', () => {
                const s = getSettings();
                const val = ['wallhaven', 'safebooru', 'konachan', 'yandere'].includes(bgModeSel.value) ? bgModeSel.value : 'local';
                s.bgSourceMode = val;
                saveSettings();
                const labelMap = {
                    local: '仅本地映射 / 酒馆背景',
                    wallhaven: '优先本地，缺失搜 Wallhaven',
                    safebooru: '优先本地，缺失搜 Safebooru',
                    konachan: '优先本地，缺失搜 Konachan',
                    yandere: '优先本地，缺失搜 Yande.re',
                };
                window.toastr?.info(`背景图模式已切换为：${labelMap[val]}`, 'ST Galgame Engine');
            });
        }
        if (bgAutoEmptyChk) {
            bgAutoEmptyChk.checked = getSettings().bgSearchEmptyOnly !== false;
            bgAutoEmptyChk.addEventListener('change', () => {
                const s = getSettings();
                s.bgSearchEmptyOnly = bgAutoEmptyChk.checked;
                saveSettings();
            });
        }



        const handleBgUnbind = async () => {
            const key = state.bgScopeKey;
            if (!key || key === 'global') return;
            const confirmed = Popup?.show?.confirm
                ? await Popup.show.confirm('恢复全局默认', '确定清除该角色/群聊的独立背景绑定，并恢复跟随全局默认吗？')
                : window.confirm('确定清除该角色/群聊的独立背景绑定，并恢复跟随全局默认吗？');
            if (!confirmed) return;
            scopeHelper.unbindScopedField(key, 'bgMappings');
            const s = getSettings();
            s.workbenchBgScope = 'global';
            saveSettings();
            loadScope(modal, 'global');
            window.toastr?.info('已解除背景独立绑定，已切换回全局默认配置', 'ST Galgame Engine');
        };

        modal.querySelector('#stge-wb-res-scope')?.addEventListener('change', (e) => {
            flushAutoSave();
            const nextScope = e.target.value || 'global';
            const s = getSettings(); s.workbenchBgScope = nextScope; saveSettings();
            loadScope(modal, nextScope);
        });
        modal.querySelector('#stge-wb-res-import')?.addEventListener('click', () => openImportScopeModal(modal, 'bg', {
            getCurrentBgScope: () => state.bgScopeKey || 'global',
            getCurrentAudioScope: () => 'global',
        }));
        modal.querySelector('#stge-wb-res-unbind')?.addEventListener('click', handleBgUnbind);

        saveBgResourcesNow = () => {
            const s = getSettings();
            const nextBg = {};
            for (const row of state.bgRows) {
                const k = String(row.tag || '').trim();
                const v = String(row.url || '').trim();
                if (k && v) nextBg[k] = v;
            }
            const scopeKey = state.bgScopeKey || 'global';
            if (scopeKey === 'global') {
                s.bgMappings = nextBg;
            } else {
                s.scopedConfigs = s.scopedConfigs || {};
                const meta = getAvailableScopes().find(sc => sc.key === scopeKey);
                s.scopedConfigs[scopeKey] = {
                    ...(s.scopedConfigs[scopeKey] || {}),
                    label: meta?.label || s.scopedConfigs[scopeKey]?.label || scopeKey,
                    type: meta?.type || s.scopedConfigs[scopeKey]?.type || (scopeKey.startsWith('group:') ? 'group' : 'char'),
                    bgMappings: nextBg,
                };
            }
            saveSettings();
            const badge = modal.querySelector('#stge-wb-res-scope-badge');
            if (badge) { badge.classList.toggle('is-scoped', scopeKey !== 'global'); badge.textContent = scopeKey === 'global' ? '全局默认' : '已独立绑定'; }
            const unbindBtn = modal.querySelector('#stge-wb-res-unbind');
            if (unbindBtn) unbindBtn.style.display = scopeKey !== 'global' ? '' : 'none';
        };

        const scheduleBgAutoSave = () => {
            clearTimeout(bgAutoSaveTimer);
            bgAutoSaveTimer = setTimeout(() => { bgAutoSaveTimer = null; saveBgResourcesNow(); }, 250);
        };
        modal.querySelector('#stge-wb-bg-list')?.addEventListener('input', scheduleBgAutoSave);
        modal.querySelector('#stge-wb-bg-list')?.addEventListener('change', () => { clearTimeout(bgAutoSaveTimer); bgAutoSaveTimer = null; saveBgResourcesNow(); });
    }

    function flushAutoSave() {
        if (bgAutoSaveTimer) {
            clearTimeout(bgAutoSaveTimer);
            bgAutoSaveTimer = null;
            saveBgResourcesNow();
        }
    }

    function loadScope(modal, scopeKey) {
        const s = getSettings();
        state.bgScopeKey = scopeKey || 'global';
        populateScopeSelect(modal.querySelector('#stge-wb-res-scope'), state.bgScopeKey);
        const isScoped = state.bgScopeKey !== 'global';
        const badge = modal.querySelector('#stge-wb-res-scope-badge');
        if (badge) {
            badge.classList.toggle('is-scoped', isScoped);
            badge.textContent = isScoped ? '已独立绑定' : '全局默认';
        }
        const unbindBtn = modal.querySelector('#stge-wb-res-unbind');
        if (unbindBtn) unbindBtn.style.display = isScoped ? '' : 'none';

        const bgSource = state.bgScopeKey === 'global'
            ? (s.bgMappings || {})
            : (s.scopedConfigs?.[state.bgScopeKey]?.bgMappings || s.bgMappings || {});
        state.bgRows = Object.entries(bgSource).map(([tag, url]) => ({ tag, url }));
        renderBgList(modal);
        updateBgPreviewCount(modal);
        if (state.bottomView === 'preview') renderBgPreviewGrid(modal);
        else renderBgLocalLibrary(modal);
        if (state.localBgSource === 'proxy' && !state.localProxyFavsLoaded) {
            refreshProxyBgFavorites(modal, { toast: false });
        }
    }

    function addBgMapping(modal, tag, url) {
        const cleanTag = String(tag || '').trim();
        const cleanUrl = String(url || '').trim();
        if (!cleanTag || !cleanUrl) return;
        const s = getSettings();
        const curScope = state.bgScopeKey || getChatScopeInfo(tavernBridge?.getContext?.()).key || 'global';
        if (modal) {
            state.bgRows = state.bgRows || [];
            if (!state.bgRows.some((r) => r.tag === cleanTag && r.url === cleanUrl)) {
                state.bgRows.push({ tag: cleanTag, url: cleanUrl });
            }
            renderBgList(modal);
            const nextBg = {};
            for (const r of state.bgRows) {
                const k = String(r.tag || '').trim(), u = String(r.url || '').trim();
                if (k && u) nextBg[k] = u;
            }
            if (curScope === 'global') s.bgMappings = nextBg;
            else {
                s.scopedConfigs = s.scopedConfigs || {};
                s.scopedConfigs[curScope] = s.scopedConfigs[curScope] || {};
                s.scopedConfigs[curScope].bgMappings = nextBg;
            }
        } else {
            if (curScope === 'global') {
                s.bgMappings = s.bgMappings || {};
                s.bgMappings[cleanTag] = cleanUrl;
            } else {
                s.scopedConfigs = s.scopedConfigs || {};
                s.scopedConfigs[curScope] = s.scopedConfigs[curScope] || {};
                s.scopedConfigs[curScope].bgMappings = s.scopedConfigs[curScope].bgMappings || {};
                s.scopedConfigs[curScope].bgMappings[cleanTag] = cleanUrl;
            }
        }
        saveSettings();
    }

    return {
        wire,
        loadScope,
        flushAutoSave,
        populateDatalist: populateBgDatalist,
        renderLocalLibrary: renderBgLocalLibrary,
        renderStylePresets: renderBgStylePresets,
        setBgRefImage,
        getBgRefUrl: () => state.bgRefUrl || '',
        getBgRows: () => state.bgRows || [],
        upsertPreviewItem,
        switchBottomView: switchBgBottomView,
        renderPreviewGrid: renderBgPreviewGrid,
        addBgMapping,
        getCurrentScope: () => state.bgScopeKey || 'global',
    };
}
