import { Popup } from '../../../../../popup.js';
import { escapeHtml, readBlobAsDataUrl } from '../../core/utils.js';
import { splitMultiTags } from '../../core/tag-matcher.js';
import { bindSpriteToneActions } from './sprite-tone-actions.js';

export function extractSpriteName(sp) {
    const rawPath = String(sp?.path || '');
    const rawFile = rawPath.split('/').pop()?.split('?')[0] || '';
    let fileName = rawFile;
    try { fileName = decodeURIComponent(rawFile); } catch { /* keep raw */ }
    const stem = fileName.replace(/\.[^.]+$/, '');
    return stem || sp?.label || 'neutral';
}

function deriveSpriteLabel(spriteName) {
    const clean = String(spriteName || '').trim();
    if (!clean) return 'neutral';
    return clean.match(/^(.+?)(?:[-.].*?)?$/)?.[1]?.trim() || clean;
}

function sanitizeSpriteName(raw) {
    return String(raw || '').trim().replace(/[\\/:*?"<>|]+/g, '_').replace(/^\.+|\.+$/g, '').trim();
}

export function createSpriteLibrary({
    getSettings = null,
    saveSettings = null,
    runtime,
    openImageLightbox,
    setWorkbenchRefImage,
    addExistingSpriteToPreview,
    renderWorkbenchResults,
    convertFileToPngBlob,
    registerCostumeFolderIfNeeded,
}) {
    const state = {
        activeView: 'preview',
        sprites: [],
        folder: '',
        multiSelect: false,
        selectedNames: new Set(),
        loadSeq: 0,
    };

    function getFolder(modal) {
        return String(modal.querySelector('#stge-wb-char-folder')?.value || '').trim();
    }

    function getFolderTagMap(folder, { create = false } = {}) {
        const s = typeof getSettings === 'function' ? getSettings() : null;
        if (!s || !folder) return null;
        if (!s.spriteTagMap || typeof s.spriteTagMap !== 'object') {
            if (!create) return null;
            s.spriteTagMap = {};
        }
        if (!s.spriteTagMap[folder] || typeof s.spriteTagMap[folder] !== 'object') {
            if (!create) return null;
            s.spriteTagMap[folder] = {};
        }
        return s.spriteTagMap[folder];
    }

    function persistTagChanges() {
        runtime?.tavernBridge?.clearAppliedExpressionCache?.();
        if (typeof saveSettings === 'function') saveSettings();
    }

    function updatePreviewCount(modal) {
        const el = modal.querySelector('#stge-wb-preview-count');
        if (el) el.textContent = `(${runtime.workbenchState.results.size})`;
    }

    function updateLibraryCount(modal, count) {
        const el = modal.querySelector('#stge-wb-library-count');
        if (el) el.textContent = typeof count === 'number' ? `(${count})` : '';
    }

    function syncMultiSelectButtons(modal) {
        const msBtn = modal.querySelector('#stge-wb-lib-multiselect');
        const selAllBtn = modal.querySelector('#stge-wb-lib-select-all');
        const sendBtn = modal.querySelector('#stge-wb-lib-send-selected');
        const delBtn = modal.querySelector('#stge-wb-lib-delete-selected');
        if (msBtn) msBtn.classList.toggle('is-active', state.multiSelect);
        const show = state.multiSelect ? '' : 'none';
        if (selAllBtn) selAllBtn.style.display = show;
        if (sendBtn) sendBtn.style.display = show;
        if (delBtn) delBtn.style.display = show;
        const count = state.selectedNames.size;
        if (sendBtn) sendBtn.innerHTML = `<i class="fa-solid fa-share-from-square"></i> 送去预览${count ? ` (${count})` : ''}`;
        if (delBtn) delBtn.innerHTML = `<i class="fa-solid fa-trash-can"></i> 批量删除${count ? ` (${count})` : ''}`;
    }

    function getFilteredSprites(modal) {
        const q = String(modal.querySelector('#stge-wb-lib-search')?.value || '').trim().toLowerCase();
        if (!q) return state.sprites;
        const folderTagMap = getFolderTagMap(getFolder(modal));
        return state.sprites.filter((sp) => {
            const spriteName = extractSpriteName(sp);
            const name = spriteName.toLowerCase();
            const label = String(sp?.label || '').toLowerCase();
            const customTags = Array.isArray(folderTagMap?.[spriteName]?.tags)
                ? folderTagMap[spriteName].tags.join(' ').toLowerCase()
                : '';
            return name.includes(q) || label.includes(q) || customTags.includes(q);
        });
    }

    async function fetchSpritePngBlob(path) {
        const res = await fetch(path, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const dataUrl = await readBlobAsDataUrl(blob, '读取立绘失败');
        const pngBlob = await convertFileToPngBlob(blob, dataUrl);
        return { blob, pngBlob, dataUrl };
    }

    function renderLibraryGrid(modal) {
        const grid = modal.querySelector('#stge-wb-library-grid');
        if (!grid) return;
        const folder = getFolder(modal);
        syncMultiSelectButtons(modal);
        if (!folder) {
            grid.innerHTML = '<div class="stge-empty">请先在上方选择或填写目标角色目录名</div>';
            return;
        }
        const list = getFilteredSprites(modal);
        if (!list.length) {
            const hasSearch = Boolean(modal.querySelector('#stge-wb-lib-search')?.value.trim());
            grid.innerHTML = hasSearch
                ? '<div class="stge-empty">没有匹配筛选条件的立绘</div>'
                : `<div class="stge-empty">目录 “${escapeHtml(folder)}” 暂无已入库立绘，可点击上方“上传入库”或生成差分后写入</div>`;
            return;
        }
        grid.innerHTML = '';
        for (const sp of list) {
            const spriteName = extractSpriteName(sp);
            const label = sp?.label || deriveSpriteLabel(spriteName);
            const isSelected = state.selectedNames.has(spriteName);
            const card = document.createElement('div');
            card.className = `stge-result-card stge-lib-card${isSelected ? ' is-selected' : ''}`;
            const tagCfg = getFolderTagMap(folder)?.[spriteName] || null;
            const customTags = Array.isArray(tagCfg?.tags)
                ? tagCfg.tags.map(t => String(t || '').trim()).filter(Boolean)
                : [];
            const isDefaultFallback = Boolean(tagCfg?.isDefault);
            const hasCustomTags = customTags.length > 0;
            const displayTags = hasCustomTags ? customTags : (label ? [label] : []);
            const metaTagsText = hasCustomTags
                ? displayTags.join(', ')
                : (spriteName === label ? '主图' : label);
            card.innerHTML = `
                ${state.multiSelect ? `<label class="stge-lib-check" title="勾选此立绘"><input type="checkbox" ${isSelected ? 'checked' : ''} /></label>` : ''}
                <button type="button" class="stge-result-del" data-op="delete" title="删除此立绘文件">×</button>
                <div class="stge-result-thumb">
                    <img src="${escapeHtml(sp.path)}" alt="${escapeHtml(spriteName)}" class="is-zoomable" loading="lazy" title="点击放大查看" />
                    <button type="button" class="stge-lib-default-btn${isDefaultFallback ? ' is-active' : ''}" data-op="default" title="${isDefaultFallback ? '当前为缺失表情的默认回退图（点击取消）' : '设为缺失表情时的默认回退图'}"><i class="fa-solid fa-star"></i></button>
                </div>
                <div class="stge-result-meta stge-lib-meta"><span class="stge-lib-name" title="${escapeHtml(spriteName)}">${escapeHtml(spriteName)}</span><span class="stge-lib-tags-inline${hasCustomTags ? '' : ' is-auto'}" title="匹配标签：${escapeHtml(displayTags.join(', '))}">${escapeHtml(metaTagsText)}</span></div>
                <div class="stge-result-actions stge-lib-actions">
                    <button type="button" class="menu_button" data-op="tags" title="编辑此立绘用于匹配的表情标签（逗号分隔）">标签</button>
                    <button type="button" class="menu_button" data-op="ref" title="设为基准图">基准</button>
                    <button type="button" class="menu_button" data-op="rename" title="重命名立绘文件名/表情标签">改名</button>
                    <button type="button" class="menu_button" data-op="replace" title="用本地图片替换此立绘">替换</button>
                </div>
            `;
            if (state.multiSelect) {
                const cb = card.querySelector('.stge-lib-check input');
                const toggleSel = (checked) => {
                    if (checked) state.selectedNames.add(spriteName);
                    else state.selectedNames.delete(spriteName);
                    card.classList.toggle('is-selected', checked);
                    if (cb) cb.checked = checked;
                    syncMultiSelectButtons(modal);
                };
                cb?.addEventListener('change', (e) => { e.stopPropagation(); toggleSel(Boolean(cb.checked)); });
                card.querySelector('.stge-result-thumb')?.addEventListener('click', () => toggleSel(!state.selectedNames.has(spriteName)));
            } else {
                card.querySelector('.stge-result-thumb img')?.addEventListener('click', () => {
                    const capParts = [`${spriteName}${isDefaultFallback ? ' [默认回退]' : ''}`];
                    if (displayTags.length) capParts.push(`映射标签：${displayTags.join(', ')}`);
                    openImageLightbox(sp.path, capParts.join(' — '));
                });
            }
            card.querySelector('[data-op="default"]')?.addEventListener('click', (e) => {
                e.stopPropagation();
                const map = getFolderTagMap(folder, { create: true });
                if (!map) return;
                const nextActive = !Boolean(map[spriteName]?.isDefault);
                for (const key of Object.keys(map)) {
                    if (map[key] && typeof map[key] === 'object' && map[key].isDefault) delete map[key].isDefault;
                }
                if (nextActive) {
                    if (!map[spriteName] || typeof map[spriteName] !== 'object') map[spriteName] = {};
                    map[spriteName].isDefault = true;
                }
                persistTagChanges();
                renderLibraryGrid(modal);
                window.toastr?.success(nextActive ? `已将 [${spriteName}] 设为默认回退图` : '已取消自定义默认回退图', 'ST Galgame Engine');
            });
            card.querySelector('[data-op="tags"]')?.addEventListener('click', async (e) => {
                e.stopPropagation();
                const map = getFolderTagMap(folder, { create: true });
                if (!map) return;
                const curTags = Array.isArray(map[spriteName]?.tags) && map[spriteName].tags.length > 0
                    ? map[spriteName].tags
                    : (label ? [label] : []);
                const rawInput = Popup?.show?.input
                    ? await Popup.show.input('编辑匹配标签', `设置立绘 “${spriteName}” 的匹配表情标签（中英文逗号分隔；留空并确认将恢复使用文件名标签 “${label}”）：`, curTags.join(', '))
                    : window.prompt(`设置立绘 “${spriteName}” 的匹配表情标签（逗号分隔，留空恢复默认）：`, curTags.join(', '));
                if (rawInput === null || rawInput === undefined) return;
                const parsedTags = [...new Set(splitMultiTags(rawInput).map(t => String(t || '').trim()).filter(Boolean))];
                if (!map[spriteName] || typeof map[spriteName] !== 'object') map[spriteName] = {};
                if (parsedTags.length > 0) map[spriteName].tags = parsedTags;
                else {
                    delete map[spriteName].tags;
                    if (Object.keys(map[spriteName]).length === 0) delete map[spriteName];
                }
                persistTagChanges();
                renderLibraryGrid(modal);
                window.toastr?.success(parsedTags.length > 0 ? `已更新 [${spriteName}] 标签（${parsedTags.length} 个）` : `已恢复 [${spriteName}] 默认文件名标签`, 'ST Galgame Engine');
            });
            card.querySelector('[data-op="delete"]').onclick = async (e) => {
                e.stopPropagation();
                const ok = Popup?.show?.confirm
                    ? await Popup.show.confirm('删除立绘', `确定永久删除目录 “${folder}” 中的立绘 “${spriteName}” 吗？`)
                    : window.confirm(`确定永久删除目录 “${folder}” 中的立绘 “${spriteName}” 吗？`);
                if (!ok) return;
                try {
                    await runtime.tavernBridge.deleteSprite(folder, label, spriteName);
                    const map = getFolderTagMap(folder);
                    if (map && Object.prototype.hasOwnProperty.call(map, spriteName)) {
                        delete map[spriteName];
                        persistTagChanges();
                    }
                    state.selectedNames.delete(spriteName);
                    await refreshSpriteLibrary(modal, { force: true });
                    window.toastr?.success(`已删除立绘 ${spriteName}`, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(err.message || '删除失败', 'ST Galgame Engine');
                }
            };
            card.querySelector('[data-op="ref"]').onclick = async (e) => {
                e.stopPropagation();
                try {
                    const { dataUrl } = await fetchSpritePngBlob(sp.path);
                    setWorkbenchRefImage(modal, dataUrl);
                    window.toastr?.success(`已将 [${spriteName}] 设为基准图`, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(err.message || '读取立绘失败', 'ST Galgame Engine');
                }
            };
            card.querySelector('[data-op="rename"]').onclick = async (e) => {
                e.stopPropagation();
                const rawNew = Popup?.show?.input
                    ? await Popup.show.input('重命名立绘', '输入新的立绘名称（可带变体后缀如 开心-1；留空取消）：', spriteName)
                    : window.prompt('输入新的立绘名称（可带变体后缀如 开心-1）：', spriteName);
                const nextName = sanitizeSpriteName(rawNew);
                if (!nextName || nextName === spriteName) return;
                const exists = state.sprites.some((s) => extractSpriteName(s) === nextName);
                if (exists) {
                    const overwrite = Popup?.show?.confirm
                        ? await Popup.show.confirm('覆盖同名立绘', `目录中已存在 “${nextName}”，确定覆盖它吗？`)
                        : window.confirm(`目录中已存在 “${nextName}”，确定覆盖它吗？`);
                    if (!overwrite) return;
                }
                try {
                    const { pngBlob } = await fetchSpritePngBlob(sp.path);
                    const nextLabel = deriveSpriteLabel(nextName);
                    await runtime.tavernBridge.renameSprite(folder, pngBlob, label, spriteName, nextLabel, nextName);
                    const map = getFolderTagMap(folder);
                    if (map && map[spriteName] && nextName !== spriteName) {
                        map[nextName] = map[spriteName];
                        delete map[spriteName];
                        persistTagChanges();
                    }
                    state.selectedNames.delete(spriteName);
                    await refreshSpriteLibrary(modal, { force: true });
                    window.toastr?.success(`已重命名为 ${nextName}`, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(err.message || '重命名失败', 'ST Galgame Engine');
                }
            };
            card.querySelector('[data-op="replace"]').onclick = (e) => {
                e.stopPropagation();
                const picker = document.createElement('input');
                picker.type = 'file';
                picker.accept = 'image/*';
                picker.onchange = async () => {
                    const file = picker.files?.[0];
                    if (!file) return;
                    try {
                        const dataUrl = await readBlobAsDataUrl(file, '读取图片失败');
                        const pngBlob = await convertFileToPngBlob(file, dataUrl);
                        await runtime.tavernBridge.uploadSprite(folder, label, pngBlob, spriteName);
                        registerCostumeFolderIfNeeded(modal, folder);
                        await refreshSpriteLibrary(modal, { force: true });
                        window.toastr?.success(`已替换立绘 ${spriteName}`, 'ST Galgame Engine');
                    } catch (err) {
                        window.toastr?.error(err.message || '替换失败', 'ST Galgame Engine');
                    }
                };
                picker.click();
            };
            grid.appendChild(card);
        }
    }

    async function refreshSpriteLibrary(modal, { force = false, renderIfHidden = false } = {}) {
        const folder = getFolder(modal);
        const seq = ++state.loadSeq;
        if (!folder) {
            state.folder = '';
            state.sprites = [];
            state.selectedNames.clear();
            updateLibraryCount(modal, 0);
            if (state.activeView === 'library' || renderIfHidden) renderLibraryGrid(modal);
            return;
        }
        if (state.folder !== folder) state.selectedNames.clear();
        const grid = modal.querySelector('#stge-wb-library-grid');
        if (state.activeView === 'library' && grid && (!state.sprites.length || state.folder !== folder)) {
            grid.innerHTML = '<div class="stge-empty">正在读取目录立绘...</div>';
        }
        const sprites = await runtime.tavernBridge.getSpritesForFolder(folder, force);
        if (seq !== state.loadSeq) return;
        state.folder = folder;
        state.sprites = Array.isArray(sprites) ? sprites : [];
        const validNames = new Set(state.sprites.map(extractSpriteName));
        for (const name of [...state.selectedNames]) {
            if (!validNames.has(name)) state.selectedNames.delete(name);
        }
        updateLibraryCount(modal, state.sprites.length);
        if (state.activeView === 'library' || renderIfHidden) renderLibraryGrid(modal);
    }

    function setSpriteBottomView(modal, view) {
        const nextView = view === 'library' ? 'library' : 'preview';
        state.activeView = nextView;
        modal.querySelector('#stge-wb-view-preview')?.classList.toggle('is-active', nextView === 'preview');
        modal.querySelector('#stge-wb-view-library')?.classList.toggle('is-active', nextView === 'library');
        const previewTools = modal.querySelector('#stge-wb-preview-tools');
        const libraryTools = modal.querySelector('#stge-wb-library-tools');
        const resultsGrid = modal.querySelector('#stge-wb-results-grid');
        const libraryGrid = modal.querySelector('#stge-wb-library-grid');
        if (previewTools) previewTools.style.display = nextView === 'preview' ? '' : 'none';
        if (libraryTools) libraryTools.style.display = nextView === 'library' ? '' : 'none';
        if (resultsGrid) resultsGrid.style.display = nextView === 'preview' ? '' : 'none';
        if (libraryGrid) libraryGrid.style.display = nextView === 'library' ? '' : 'none';
        if (nextView === 'library') refreshSpriteLibrary(modal, { force: true });
    }

    function bindSpriteLibraryEvents(modal) {
        modal.querySelector('#stge-wb-view-preview')?.addEventListener('click', () => setSpriteBottomView(modal, 'preview'));
        modal.querySelector('#stge-wb-view-library')?.addEventListener('click', () => setSpriteBottomView(modal, 'library'));
        modal.querySelector('#stge-wb-lib-search')?.addEventListener('input', () => renderLibraryGrid(modal));
        modal.querySelector('#stge-wb-lib-refresh')?.addEventListener('click', () => refreshSpriteLibrary(modal, { force: true }));
        modal.querySelector('#stge-wb-lib-multiselect')?.addEventListener('click', () => {
            state.multiSelect = !state.multiSelect;
            if (!state.multiSelect) state.selectedNames.clear();
            renderLibraryGrid(modal);
        });
        modal.querySelector('#stge-wb-lib-select-all')?.addEventListener('click', () => {
            const visible = getFilteredSprites(modal).map(extractSpriteName);
            const allSelected = visible.length > 0 && visible.every((n) => state.selectedNames.has(n));
            for (const n of visible) {
                if (allSelected) state.selectedNames.delete(n);
                else state.selectedNames.add(n);
            }
            renderLibraryGrid(modal);
        });
        modal.querySelector('#stge-wb-lib-send-selected')?.addEventListener('click', async () => {
            if (!state.selectedNames.size) { window.toastr?.info('请先勾选要送去预览的立绘', 'ST Galgame Engine'); return; }
            const picked = state.sprites.filter((sp) => state.selectedNames.has(extractSpriteName(sp)));
            let sent = 0;
            for (const sp of picked) {
                try { await addExistingSpriteToPreview(sp); sent++; } catch { /* skip */ }
            }
            state.multiSelect = false;
            state.selectedNames.clear();
            renderWorkbenchResults(modal);
            setSpriteBottomView(modal, 'preview');
            window.toastr?.success(`已将 ${sent} 张立绘送到差分预览`, 'ST Galgame Engine');
        });
        modal.querySelector('#stge-wb-lib-delete-selected')?.addEventListener('click', async () => {
            const folder = getFolder(modal);
            if (!folder || !state.selectedNames.size) { window.toastr?.info('请先勾选要删除的立绘', 'ST Galgame Engine'); return; }
            const picked = state.sprites.filter((sp) => state.selectedNames.has(extractSpriteName(sp)));
            const ok = Popup?.show?.confirm
                ? await Popup.show.confirm('批量删除立绘', `确定永久删除目录 “${folder}” 中选中的 ${picked.length} 张立绘吗？`)
                : window.confirm(`确定永久删除目录 “${folder}” 中选中的 ${picked.length} 张立绘吗？`);
            if (!ok) return;
            let deleted = 0;
            for (const sp of picked) {
                const spriteName = extractSpriteName(sp);
                try {
                    await runtime.tavernBridge.deleteSprite(folder, sp.label || deriveSpriteLabel(spriteName), spriteName);
                    deleted++;
                } catch { /* continue */ }
            }
            state.selectedNames.clear();
            await refreshSpriteLibrary(modal, { force: true });
            window.toastr?.success(`已删除 ${deleted} 张立绘`, 'ST Galgame Engine');
        });
        modal.querySelector('#stge-wb-lib-upload')?.addEventListener('change', async (e) => {
            const files = [...(e.target.files || [])];
            e.target.value = '';
            if (!files.length) return;
            const folder = getFolder(modal);
            if (!folder) { window.toastr?.warning('请先选择或填写目标角色目录名', 'ST Galgame Engine'); return; }
            let uploaded = 0;
            for (const file of files) {
                try {
                    const stem = sanitizeSpriteName(file.name.replace(/\.[^.]+$/, ''));
                    const spriteName = stem || `sprite_${Date.now()}`;
                    const label = deriveSpriteLabel(spriteName);
                    const dataUrl = await readBlobAsDataUrl(file, '读取图片失败');
                    const pngBlob = await convertFileToPngBlob(file, dataUrl);
                    await runtime.tavernBridge.uploadSprite(folder, label, pngBlob, spriteName);
                    uploaded++;
                } catch (err) {
                    console.warn('[ST-Galgame-Engine] Library upload failed:', file.name, err);
                }
            }
            if (uploaded > 0) registerCostumeFolderIfNeeded(modal, folder);
            await refreshSpriteLibrary(modal, { force: true });
            window.toastr?.success(`已上传 ${uploaded} 张立绘到 ${folder}`, 'ST Galgame Engine');
        });
        bindSpriteToneActions({
            modal,
            runtime,
            state,
            getFolder,
            extractSpriteName,
            deriveSpriteLabel,
            fetchSpritePngBlob,
            refreshSpriteLibrary,
            renderWorkbenchResults,
        });
    }

    return {
        bindSpriteLibraryEvents,
        setSpriteBottomView,
        refreshSpriteLibrary,
        updatePreviewCount,
    };
}
