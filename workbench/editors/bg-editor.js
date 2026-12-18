import { getChatScopeInfo } from '../../core/constants.js';
import { generateWithReference } from '../image-api-adapter.js';
import { escapeHtml, readBlobAsDataUrl } from '../../core/utils.js';
import { escHtml, openImageLightbox } from '../../ui/floor-controls.js';
import { getRequestHeaders } from '../../core/st-context.js';
import { Popup } from '../../../../../popup.js';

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
        bgPreviewUrl: '',
        bgPreviewTag: '',
        bgActivePresetSuffix: '',
        bgActivePresetDesc: '',
    };
    let bgAutoSaveTimer = null;
    let saveBgResourcesNow = () => {};
    const { getAvailableScopes, populateScopeSelect, openImportScopeModal } = scopeHelper;

    function populateBgDatalist(modal, files) {
        const dl = modal.querySelector('#stge-wb-bg-files-list');
        if (!dl) return;
        const esc = escapeHtml;
        dl.innerHTML = (files || []).map(f => `<option value="/backgrounds/${encodeURIComponent(f)}">${esc(f)}</option>`).join('');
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
                    thumb.src = row.url.trim();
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
                const isPicFav = /^\/api\/plugins\/picture-proxy\/(wallhaven|safebooru|konachan|yandere)\/favorite\/([a-zA-Z0-9_-]+)/.exec(cleanUrl);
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
                        const resp = await fetch(`/api/plugins/picture-proxy/${isPicFav[1]}/favorite/${isPicFav[2]}`, { method: 'DELETE', headers });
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
        const picFavMatch = /^\/api\/plugins\/picture-proxy\/(wallhaven|safebooru|konachan|yandere)\/favorite\/([a-zA-Z0-9_-]+)/.exec(cleanTarget);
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
            return fetch(`/api/plugins/picture-proxy/${picFavMatch[1]}/favorite/${picFavMatch[2]}`, { method: 'DELETE', headers }).then(r => r.ok).catch(() => false);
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

    function setBgResultPreview(modal, url, tag = '') {
        state.bgPreviewUrl = String(url || '').trim();
        state.bgPreviewTag = String(tag || '').trim();
        const img = modal.querySelector('#stge-wb-bg-result-preview');
        const empty = modal.querySelector('#stge-wb-bg-result-empty');
        const addMappingBtn = modal.querySelector('#stge-wb-bg-add-mapping');
        const useRefBtn = modal.querySelector('#stge-wb-bg-use-result-ref');
        const stageBtn = modal.querySelector('#stge-wb-bg-apply-stage');
        const uploadResultBtn = modal.querySelector('#stge-wb-bg-upload-result');
        const hasImg = Boolean(state.bgPreviewUrl);
        if (img && empty) {
            if (hasImg) {
                img.src = state.bgPreviewUrl;
                img.style.display = 'block';
                empty.style.display = 'none';
            } else {
                img.removeAttribute('src');
                img.style.display = 'none';
                empty.style.display = 'inline';
            }
        }
        if (addMappingBtn) addMappingBtn.disabled = !hasImg;
        if (useRefBtn) useRefBtn.disabled = !hasImg;
        if (stageBtn) stageBtn.disabled = !hasImg;
        if (uploadResultBtn) uploadResultBtn.disabled = !hasImg;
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

        modal.querySelector('#stge-wb-bg-result-preview')?.addEventListener('click', () => {
            if (state.bgPreviewUrl) openImageLightbox(state.bgPreviewUrl, state.bgPreviewTag || '背景预览');
        });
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
            const uploaded = await tavernBridge.uploadImageBlob(blob, `bg_${tag || 'bg'}`);
            if (!uploaded) throw new Error('本地保存未返回文件路径');
            return uploaded;
        }

        modal.querySelector('#stge-wb-bg-add-mapping')?.addEventListener('click', async (e) => {
            if (!state.bgPreviewUrl) return;
            const btn = e.currentTarget;
            const tagEl = modal.querySelector('#stge-wb-bg-gen-tag');
            const rawTag = tagEl?.value.trim() || state.bgPreviewTag || `bg_${Date.now().toString(36)}`;
            const targetTag = rawTag.replace(/\s+/g, '_');
            const origHtml = btn ? btn.innerHTML : '';
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
            }
            try {
                const localUrl = await ensureLocalBgUrl(state.bgPreviewUrl, targetTag);
                if (!localUrl) return;
                const existing = state.bgRows.find(r => (r.tag || '').trim().toLowerCase() === targetTag.toLowerCase());
                if (existing) {
                    if (existing.url && existing.url !== localUrl && isStgeUserFileUrl(existing.url)) {
                        cleanupUnusedStgeFile(existing.url);
                    }
                    existing.url = localUrl;
                } else {
                    state.bgRows.push({ tag: targetTag, url: localUrl });
                }
                setBgResultPreview(modal, localUrl, targetTag);
                renderBgList(modal);
                saveBgResourcesNow();
                window.toastr?.success(`已保存到本地并添加到标签映射 [${targetTag}]`, 'ST Galgame Engine');
            } catch (err) {
                console.error('[ST-Galgame-Engine] Add background mapping failed:', err);
                window.toastr?.error(`添加到标签映射失败: ${err.message}`, 'ST Galgame Engine');
            } finally {
                if (btn) {
                    btn.disabled = !state.bgPreviewUrl;
                    btn.innerHTML = origHtml;
                }
            }
        });
        modal.querySelector('#stge-wb-bg-use-result-ref')?.addEventListener('click', () => {
            if (!state.bgPreviewUrl) return;
            setBgRefImage(modal, state.bgPreviewUrl, state.bgPreviewTag || '');
            const tagEl = modal.querySelector('#stge-wb-bg-gen-tag');
            if (tagEl && !tagEl.value.trim() && state.bgPreviewTag) tagEl.value = state.bgPreviewTag;
            window.toastr?.info('已设为图生图参考图', 'ST Galgame Engine');
        });
        modal.querySelector('#stge-wb-bg-upload-result')?.addEventListener('click', (e) => {
            if (!state.bgPreviewUrl) return;
            const tagEl = modal.querySelector('#stge-wb-bg-gen-tag');
            const targetTag = state.bgPreviewTag || tagEl?.value.trim() || 'bg';
            uploadBgItemToLibrary(modal, {
                url: state.bgPreviewUrl,
                tag: targetTag,
                btn: e.currentTarget,
                onDone: (res) => {
                    if (res?.url) {
                        const row = state.bgRows.find(r => (r.tag || '').trim().toLowerCase() === targetTag.toLowerCase());
                        if (row) {
                            row.url = res.url;
                            renderBgList(modal);
                        }
                        setBgResultPreview(modal, res.url, targetTag);
                    }
                },
            });
        });
        modal.querySelector('#stge-wb-bg-apply-stage')?.addEventListener('click', () => {
            if (!state.bgPreviewUrl) return;
            const cssUrl = `url("${state.bgPreviewUrl.replace(/"/g, '\\"')}")`;
            document.querySelectorAll('.stge-bg-buffer.is-active').forEach((el) => {
                el.style.backgroundImage = cssUrl;
            });
            const bg1 = document.getElementById('bg1');
            if (bg1) bg1.style.backgroundImage = cssUrl;
            window.toastr?.info('已临时应用到当前背景', 'ST Galgame Engine');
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

        const aspectSel = modal.querySelector('#stge-wb-bg-gen-aspect');
        const resultBox = modal.querySelector('#stge-wb-bg-result-box');
        if (aspectSel && resultBox) {
            const syncResultAspect = () => {
                const [w, h] = String(aspectSel.value || '16:9').split(':');
                if (w && h) resultBox.style.aspectRatio = `${w} / ${h}`;
            };
            syncResultAspect();
            aspectSel.addEventListener('change', syncResultAspect);
        }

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
            const finalTag = (rawTag || `bg_${Date.now().toString(36)}`).replace(/\s+/g, '_');
            const aspectRatio = aspectEl?.value || '16:9';
            const s = getSettings();
            const cgCfg = s.cgImageApi || {};
            const imgCfg = s.imageApi || {};
            const providerKey = cgCfg.provider || imgCfg.provider || 'openai_edit';
            const hasCgCfg = Boolean(cgCfg[providerKey === 'openai_edit' ? 'openai' : providerKey]?.apiKey || cgCfg[providerKey === 'openai_edit' ? 'openai' : providerKey]?.baseUrl);
            const apiCfg = hasCgCfg ? cgCfg : imgCfg;

            const prompt = customPrompt || (rawTag ? finalTag.replace(/_/g, ' ') : '');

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
                setBgResultPreview(modal, res.dataUrl, finalTag);
                window.toastr?.success(`已生成背景 [${finalTag}]，请在预览区点击「+」添加到标签映射`, 'ST Galgame Engine');
            } catch (err) {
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


        const picProviderSel = modal.querySelector('#stge-wb-pic-provider');
        const picSearchInput = modal.querySelector('#stge-wb-pic-search-input');
        const picCatSel = modal.querySelector('#stge-wb-pic-cat');
        const picRatioSel = modal.querySelector('#stge-wb-pic-ratio');
        const picSortSel = modal.querySelector('#stge-wb-pic-sort');
        const picEmptyChk = modal.querySelector('#stge-wb-pic-empty-only');
        const picTagInput = modal.querySelector('#stge-wb-pic-search-tag');
        const picSearchBtn = modal.querySelector('#stge-wb-pic-search-btn');
        const picResultsEl = modal.querySelector('#stge-wb-pic-search-results');
        const syncPicFilterVisibility = () => {
            const isSb = picProviderSel?.value !== 'wallhaven';
            if (picCatSel) picCatSel.style.display = isSb ? 'none' : '';
            if (picRatioSel) picRatioSel.style.display = isSb ? 'none' : '';
            if (picSortSel) picSortSel.style.display = isSb ? 'none' : '';
            if (picSearchInput) {
                picSearchInput.placeholder = isSb
                    ? '输入英文标签(多个空格分隔)，如 classroom, living_room, school_hallway...'
                    : '输入英文场景词，如 classroom, cafe, street, sunset...';
            }
        };
        syncPicFilterVisibility();
        picProviderSel?.addEventListener('change', syncPicFilterVisibility);
        const persistBgMappingsNow = () => {
            const s = getSettings();
            const nextBg = {};
            for (const r of (state.bgRows || [])) {
                const k = String(r.tag || '').trim(), u = String(r.url || '').trim();
                if (k && u) nextBg[k] = u;
            }
            const curScope = state.bgScopeKey || 'global';
            if (curScope === 'global') s.bgMappings = nextBg;
            else { s.scopedConfigs = s.scopedConfigs || {}; s.scopedConfigs[curScope] = s.scopedConfigs[curScope] || {}; s.scopedConfigs[curScope].bgMappings = nextBg; }
            saveSettings();
        };
        const runPicSearch = async (targetPage = 1) => {
            if (!picSearchInput || !picResultsEl) return;
            const q = picSearchInput.value.trim();
            if (!q) { window.toastr?.info('请输入英文场景关键词', 'ST Galgame Engine'); return; }
            const rawProv = picProviderSel?.value || 'wallhaven';
            const provider = ['wallhaven', 'safebooru', 'konachan', 'yandere'].includes(rawProv) ? rawProv : 'wallhaven';
            const apiBase = `/api/plugins/picture-proxy/${provider}`;
            const page = Math.max(1, Number(targetPage) || 1);
            const params = new URLSearchParams({
                q, page: String(page),
                emptyOnly: picEmptyChk?.checked === false ? '0' : '1',
            });
            if (provider === 'wallhaven') {
                params.set('categories', picCatSel?.value || '010');
                params.set('ratios', picRatioSel?.value || '16x9,16x10');
                params.set('sorting', picSortSel?.value || 'favorites');
            }
            picResultsEl.innerHTML = '<div class="stge-empty">搜索中...</div>';
            try {
                const resp = await fetch(`${apiBase}/search?${params.toString()}`);
                const data = await resp.json().catch(() => null);
                if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
                const items = Array.isArray(data.results) ? data.results : [];
                const curPage = Math.max(1, Number(data.page || page));
                const lastPage = Math.max(curPage, Number(data.lastPage || curPage));
                const total = Number(data.total || 0);
                if (!items.length) {
                    picResultsEl.innerHTML = '<div class="stge-empty">未找到匹配的横屏空镜，可尝试更换英文关键词或取消「只看空镜」</div>';
                    return;
                }
                picResultsEl.innerHTML = ''; picResultsEl.scrollTop = 0;
                const grid = document.createElement('div');
                grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;padding:4px;';
                for (const item of items) {
                    const card = document.createElement('div');
                    card.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding:6px;border-radius:6px;border:1px solid var(--SmartThemeBorderColor,rgba(255,255,255,0.12));background:rgba(0,0,0,0.18);';
                    const resolvedThumb = `${item.proxyThumbUrl}?url=${encodeURIComponent(item.thumbUrl || '')}`;
                    const resolvedStream = `${item.streamUrl}?url=${encodeURIComponent(item.imageUrl || '')}&ext=${encodeURIComponent(item.ext || 'jpg')}`;
                    const targetTag = (picTagInput?.value || '').trim() || q.replace(/\s+/g, '_');

                    const img = document.createElement('img');
                    img.src = resolvedThumb; img.alt = item.id; img.loading = 'lazy';
                    img.style.cssText = 'width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:4px;cursor:zoom-in;background:#111;';
                    img.title = '点击查看大图';
                    const provLabel = { wallhaven: 'Wallhaven', safebooru: 'Safebooru', konachan: 'Konachan', yandere: 'Yande.re' }[provider] || provider;
                    img.addEventListener('click', () => openImageLightbox(resolvedStream, `${provLabel} #${item.id} (${item.resolution})`));

                    const metaDiv = document.createElement('div');
                    metaDiv.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-size:11px;opacity:0.8;';
                    metaDiv.textContent = `${item.resolution} · ★ ${item.favorites}`;

                    const actRow = document.createElement('div');
                    actRow.style.cssText = 'display:flex;gap:4px;flex-wrap:nowrap;align-items:center;';

                    const refBtn = document.createElement('button');
                    refBtn.type = 'button'; refBtn.className = 'menu_button';
                    refBtn.style.cssText = 'flex:1;padding:4px 5px;font-size:11px;white-space:nowrap;';
                    refBtn.title = '设为 AI 图生图参考图';
                    refBtn.innerHTML = '<i class="fa-solid fa-image"></i> 参考';
                    refBtn.addEventListener('click', () => {
                        setBgRefImage(modal, resolvedStream, targetTag);
                        window.toastr?.info('已设为 AI 图生图参考图', 'ST Galgame Engine');
                    });

                    const favBtn = document.createElement('button');
                    favBtn.type = 'button'; favBtn.className = 'menu_button';
                    favBtn.style.cssText = 'flex:1;padding:4px 5px;font-size:11px;white-space:nowrap;';
                    favBtn.title = '永久收藏到本地并绑定到背景标签映射';
                    favBtn.innerHTML = '<i class="fa-solid fa-star"></i> 收藏';
                    favBtn.addEventListener('click', async () => {
                        favBtn.disabled = true;
                        try {
                            const favResp = await fetch(`${apiBase}/favorite`, {
                                method: 'POST',
                                headers: getRequestHeaders({ 'Content-Type': 'application/json' }),
                                body: JSON.stringify({ id: item.id, imageUrl: item.imageUrl || '', ext: item.ext || 'jpg' }),
                            });
                            const favData = await favResp.json().catch(() => null);
                            if (!favResp.ok || !favData?.ok || !favData.favoriteUrl) throw new Error(favData?.error || '收藏失败');
                            const finalTag = (picTagInput?.value || '').trim() || `${q.replace(/\s+/g, '_')}_${item.id}`;
                            state.bgRows = state.bgRows || [];
                            if (!state.bgRows.some(r => r.tag === finalTag && r.url === favData.favoriteUrl)) state.bgRows.push({ tag: finalTag, url: favData.favoriteUrl });
                            renderBgList(modal); persistBgMappingsNow();
                            favBtn.innerHTML = '<i class="fa-solid fa-check"></i> 已收藏';
                            window.toastr?.success(`已永久收藏并绑定到 [${finalTag}]`, 'ST Galgame Engine');
                        } catch (err) { favBtn.disabled = false; window.toastr?.error(err?.message || '收藏失败', 'ST Galgame Engine'); }
                    });

                    const dlBtn = document.createElement('button');
                    dlBtn.type = 'button'; dlBtn.className = 'menu_button';
                    dlBtn.style.cssText = 'width:auto;flex-shrink:0;padding:4px 7px;font-size:11px;';
                    dlBtn.title = '下载原图'; dlBtn.innerHTML = '<i class="fa-solid fa-download"></i>';
                    dlBtn.addEventListener('click', async () => {
                        dlBtn.disabled = true; dlBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
                        try {
                            const headers = getRequestHeaders();
                            const r = await fetch(resolvedStream, { headers });
                            if (!r.ok) { const e = await r.json().catch(() => null); throw new Error(e?.error || `HTTP ${r.status}`); }
                            const blobUrl = URL.createObjectURL(await r.blob());
                            const a = document.createElement('a'); a.href = blobUrl; a.download = `${provider}_${item.id}.${item.ext || 'jpg'}`;
                            document.body.appendChild(a); a.click(); a.remove();
                            setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
                        } catch (err) { window.toastr?.error('下载失败: ' + (err?.message || '网络错误'), 'ST Galgame Engine'); }
                        finally { dlBtn.disabled = false; dlBtn.innerHTML = '<i class="fa-solid fa-download"></i>'; }
                    });

                    const applyBtn = document.createElement('button');
                    applyBtn.type = 'button'; applyBtn.className = 'menu_button';
                    applyBtn.style.cssText = 'flex:1;padding:4px 5px;font-size:11px;white-space:nowrap;';
                    applyBtn.title = '直接应用为当前舞台背景';
                    applyBtn.innerHTML = '<i class="fa-solid fa-check"></i> 应用';
                    applyBtn.addEventListener('click', () => {
                        onApplyCurrentBg?.(modal, resolvedStream);
                    });

                    actRow.append(applyBtn, refBtn, favBtn, dlBtn); card.append(img, metaDiv, actRow); grid.appendChild(card);
                }
                picResultsEl.appendChild(grid);
                const pager = document.createElement('div');
                pager.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-top:1px solid var(--SmartThemeBorderColor,rgba(255,255,255,0.12));margin-top:4px;';
                const prevBtn = document.createElement('button'); prevBtn.type = 'button'; prevBtn.className = 'menu_button'; prevBtn.innerHTML = '<i class="fa-solid fa-chevron-left"></i> 上一页';
                prevBtn.disabled = curPage <= 1; prevBtn.addEventListener('click', () => runPicSearch(curPage - 1));
                const pageInfo = document.createElement('span'); pageInfo.style.cssText = 'font-size:12px;opacity:0.8;';
                pageInfo.textContent = total > 0 ? `第 ${curPage} / ${lastPage} 页 (共 ${total} 张)` : `第 ${curPage} 页`;
                const nextBtn = document.createElement('button'); nextBtn.type = 'button'; nextBtn.className = 'menu_button'; nextBtn.innerHTML = '下一页 <i class="fa-solid fa-chevron-right"></i>';
                nextBtn.disabled = !data.hasMore; nextBtn.addEventListener('click', () => runPicSearch(curPage + 1));
                pager.append(prevBtn, pageInfo, nextBtn); picResultsEl.appendChild(pager);
            } catch (err) { picResultsEl.innerHTML = `<div class="stge-empty">搜索失败：${escHtml(err?.message || '请确认 picture-proxy 服务端插件已启动')}</div>`; }
        };
        picSearchBtn?.addEventListener('click', () => runPicSearch(1));
        picSearchInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runPicSearch(1); } });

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
    }

    return {
        wire,
        loadScope,
        flushAutoSave,
        populateDatalist: populateBgDatalist,
        renderStylePresets: renderBgStylePresets,
        getCurrentScope: () => state.bgScopeKey || 'global',
    };
}
