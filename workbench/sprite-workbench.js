import { DEFAULT_SPRITE_BASE_PROMPT, DEFAULT_ILLUST_TO_SPRITE_PROMPT, DEFAULT_ENABLED_DIRECTIVES, DEFAULT_TAKEOVER_CONTINUE_PROMPT, DEFAULT_TAKEOVER_BRANCH_PROMPT, DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE, DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE, DEFAULT_STORY_EXIT_PROMPT_TEMPLATE, getChatScopeInfo, getScopedDirectiveConfig, getScopedPromptTemplates } from '../core/constants.js';
import { Popup } from '../../../../popup.js';
import { DEFAULT_DIRECTOR_PROMPT_TEMPLATE, DEFAULT_THOUGHT_RULE_TEMPLATE, DEFAULT_CG_RULE_TEMPLATE, DEFAULT_AUDIO_RULE_TEMPLATE, DEFAULT_STAGE_STATE_TEMPLATE, buildChoiceNudgeBlock } from '../core/prompt-injector.js';
import { readBlobAsDataUrl } from '../core/utils.js';
import { getProxyBase } from '../core/proxy-config.js';
import { createResourceEditors } from './resource-editors.js';
import { createStageManagerPanel } from './stage-manager-panel.js';
import { buildCgPrompt, DEFAULT_CG_PROMPT_TEMPLATE } from './cg-orchestrator.js';
import { openImageLightbox, openModalDialog, closeModalDialog, bindBackdropClose } from '../ui/modal.js';
import { createDirectiveEditor } from './sprite/directive-editor.js';
import { createCostumeAndMacro } from './sprite/costume-and-macro.js';
import { createHelpModals } from './sprite/help-modals.js';
import { createExprAndResults } from './sprite/expr-and-results.js';
import { createSpriteLibrary, extractSpriteName } from './sprite/sprite-library.js';
import { createAlbumPanel } from './sprite/album-panel.js';
import { createDirectivesPanel } from './directives-panel.js';

export function createSpriteWorkbench({ getSettings, saveSettings, runtime }) {
    const { openDirectiveEditorModal, renderDirectiveToggles } = createDirectiveEditor({ getSettings, saveSettings });

    let exprAndResults = null;
    const costumeAndMacro = createCostumeAndMacro({
        getSettings,
        saveSettings,
        runtime,
        getAllWorkbenchExpressions: () => exprAndResults.getAllWorkbenchExpressions(),
    });
    const {
        normalizeHexColor,
        syncKeyColorUI,
        stripEmoMacro,
        syncEmoMacroUI,
        buildSpriteFullPrompt,
        sanitizeCostumeName,
        syncCostumeUI,
        registerCostumeFolderIfNeeded,
    } = costumeAndMacro;

    exprAndResults = createExprAndResults({
        getSettings,
        saveSettings,
        runtime,
        normalizeHexColor,
        syncEmoMacroUI,
        buildSpriteFullPrompt,
        registerCostumeFolderIfNeeded,
    });
    const {
        sanitizeExprName,
        getAllWorkbenchExpressions,
        renderWorkbenchExprChecklist,
        setWorkbenchRefImage,
        clearWorkbenchRefImage,
        allocateUniqueResultSlot,
        compactResultSlots,
        generateSingleSpriteExpr,
        runBgRemoveForExpr,
        uploadSingleSpriteExpr,
        renderWorkbenchResults,
        getTargetPreviewEntries,
        convertFileToPngBlob,
    } = exprAndResults;

    const { openMacroHelpModal, openPromptPreviewModal } = createHelpModals({ getSettings, runtime });
    const { renderAlbumGrid } = createAlbumPanel({ getSettings, saveSettings, runtime });

async function mountWorkbenchIfNeeded() {
    if (runtime.workbenchMounted) return;
    const htmlUrl = new URL(`./workbench-ui.html?v=${Date.now()}`, import.meta.url);
    const res = await fetch(htmlUrl, { cache: 'no-store' });
    const html = await res.text();
    const wrapper = document.createElement('div');
    wrapper.innerHTML = html;
    const modal = wrapper.firstElementChild;
    document.body.appendChild(modal);
    try {
        wireWorkbenchEvents(modal);
        runtime.workbenchMounted = true;
    } catch (err) {
        modal.remove();
        runtime.workbenchMounted = false;
        throw err;
    }
}

function wireWorkbenchEvents(modal) {
    runtime.resourceEditors = createResourceEditors({ getSettings, saveSettings, tavernBridge: runtime.tavernBridge, onApplyCurrentBg: (m, url, opts) => runtime.stageManagerPanel?.applyBackgroundUrl?.(m, url, opts), onApplyCurrentAudio: (m, ch, url, opts) => runtime.stageManagerPanel?.applyAudioUrl?.(m, ch, url, opts) });
    runtime.resourceEditors.wire(modal);
    runtime.stageManagerPanel = createStageManagerPanel({ getSettings, saveSettings, runtime });
    runtime.stageManagerPanel.wire(modal);
    runtime.directivesPanel = createDirectivesPanel({ getSettings, saveSettings, runtime, closeWorkbench: () => closeModalDialog(modal) });
    runtime.directivesPanel.wire(modal);
    modal.querySelector('.stge-wb-close').addEventListener('click', () => { modal._flushAutoSave?.(); runtime.resourceEditors?.stopPreview(); runtime.stageManagerPanel?.stopPreview(); closeModalDialog(modal); });
    bindBackdropClose(modal, () => { modal._flushAutoSave?.(); runtime.resourceEditors?.stopPreview(); runtime.stageManagerPanel?.stopPreview(); closeModalDialog(modal); });
    modal.addEventListener('cancel', () => { modal._flushAutoSave?.(); runtime.resourceEditors?.stopPreview(); runtime.stageManagerPanel?.stopPreview(); });
    window.addEventListener('beforeunload', () => modal._flushAutoSave?.());
    window.addEventListener('pagehide', () => modal._flushAutoSave?.());

    modal.querySelectorAll('.stge-wb-tab').forEach((tab) => {
        tab.addEventListener('click', () => {
            modal.querySelectorAll('.stge-wb-tab').forEach(t => t.classList.remove('is-active'));
            modal.querySelectorAll('.stge-wb-pane').forEach(p => p.classList.remove('is-active'));
            tab.classList.add('is-active');
            modal.querySelector(`[data-pane="${tab.dataset.tab}"]`)?.classList.add('is-active');
            if (tab.dataset.tab === 'album') renderAlbumGrid(modal);
            if (tab.dataset.tab === 'directives') runtime.directivesPanel?.refresh(modal);
            if (tab.dataset.tab === 'prompt') renderDirectiveToggles(modal);
            if (tab.dataset.tab === 'tts' || tab.dataset.tab === 'api') syncProviderFields(modal);
            if (tab.dataset.tab === 'backgrounds' || tab.dataset.tab === 'audio' || tab.dataset.tab === 'api') {
                runtime.stageManagerPanel?.refresh(modal);
            }
        });
    });

    renderWorkbenchExprChecklist(modal, false);
    modal.querySelector('#stge-wb-album-scope')?.addEventListener('change', (e) => renderAlbumGrid(modal, e.target.value));

    modal.querySelector('#stge-wb-expr-select-all')?.addEventListener('click', () => {
        const inputs = [...modal.querySelectorAll('#stge-wb-expr-checklist input[type="checkbox"]')];
        inputs.forEach(i => { i.checked = true; });
        const s = getSettings();
        s.selectedWorkbenchExpressions = inputs.map(i => i.value);
        saveSettings();
        syncEmoMacroUI(modal);
    });

    modal.querySelector('#stge-wb-expr-deselect-all')?.addEventListener('click', () => {
        const inputs = [...modal.querySelectorAll('#stge-wb-expr-checklist input[type="checkbox"]')];
        inputs.forEach(i => { i.checked = false; });
        const s = getSettings();
        s.selectedWorkbenchExpressions = [];
        saveSettings();
        syncEmoMacroUI(modal);
    });

    modal.querySelector('#stge-wb-clear-results')?.addEventListener('click', () => {
        if (runtime.workbenchState.results.size === 0) return;
        runtime.workbenchState.results.clear();
        runtime.workbenchState.previewMultiSelect = false;
        runtime.workbenchState.previewSelectedKeys?.clear?.();
        renderWorkbenchResults(modal);
        window.toastr?.info('已清空差分预览', 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-preview-multiselect')?.addEventListener('click', () => {
        runtime.workbenchState.previewMultiSelect = !runtime.workbenchState.previewMultiSelect;
        if (!runtime.workbenchState.previewMultiSelect) {
            runtime.workbenchState.previewSelectedKeys?.clear?.();
        }
        renderWorkbenchResults(modal);
    });

    modal.querySelector('#stge-wb-preview-select-all')?.addEventListener('click', () => {
        if (!(runtime.workbenchState.previewSelectedKeys instanceof Set)) {
            runtime.workbenchState.previewSelectedKeys = new Set();
        }
        const allKeys = [...runtime.workbenchState.results.keys()];
        if (!allKeys.length) return;
        const allSelected = allKeys.every((k) => runtime.workbenchState.previewSelectedKeys.has(k));
        if (allSelected) {
            runtime.workbenchState.previewSelectedKeys.clear();
        } else {
            allKeys.forEach((k) => runtime.workbenchState.previewSelectedKeys.add(k));
        }
        renderWorkbenchResults(modal);
    });

    modal.querySelector('#stge-wb-preview-delete-selected')?.addEventListener('click', () => {
        const selected = runtime.workbenchState.previewSelectedKeys;
        if (!selected || !selected.size) {
            window.toastr?.info('请先勾选要移除的预览立绘', 'ST Galgame Engine');
            return;
        }
        const keys = [...selected];
        const affectedLabels = new Set();
        for (const k of keys) {
            const it = runtime.workbenchState.results.get(k);
            if (it) affectedLabels.add(it.label || k);
            runtime.workbenchState.results.delete(k);
            selected.delete(k);
        }
        for (const lbl of affectedLabels) compactResultSlots(lbl);
        renderWorkbenchResults(modal);
        window.toastr?.info(`已从预览移除 ${keys.length} 张立绘`, 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-cancel-expr-prompt')?.addEventListener('click', () => {
        const editor = modal.querySelector('#stge-wb-expr-editor');
        if (editor) editor.style.display = 'none';
    });

    modal.querySelector('#stge-wb-save-expr-prompt')?.addEventListener('click', () => {
        const editor = modal.querySelector('#stge-wb-expr-editor');
        const baseKey = editor?.dataset.exprKey || '';
        const oldName = editor?.dataset.exprId || baseKey;
        const rawNewName = modal.querySelector('#stge-wb-edit-expr-name')?.value.trim() || '';
        const val = modal.querySelector('#stge-wb-edit-expr-prompt')?.value.trim() || '';
        if (!baseKey) return;
        const cleanName = sanitizeExprName(rawNewName);
        if (!cleanName) { window.toastr?.warning('表情名称不能为空', 'ST Galgame Engine'); return; }
        if (!val) { window.toastr?.warning('提示词不能为空', 'ST Galgame Engine'); return; }
        const all = getAllWorkbenchExpressions();
        if (all.some(e => e.baseKey !== baseKey && e.id.toLowerCase() === cleanName.toLowerCase())) {
            window.toastr?.warning(`表情名称 "${cleanName}" 已存在`, 'ST Galgame Engine');
            return;
        }
        const s = getSettings();
        const customIdx = Array.isArray(s.customExpressions) ? s.customExpressions.findIndex(x => x.id === baseKey) : -1;
        if (customIdx !== -1) {
            s.customExpressions[customIdx].id = cleanName;
            s.customExpressions[customIdx].label = cleanName;
            s.customExpressions[customIdx].prompt = val;
            if (s.expressionPromptOverrides && baseKey !== cleanName) delete s.expressionPromptOverrides[baseKey];
        } else {
            s.expressionPromptOverrides = s.expressionPromptOverrides || {};
            s.expressionPromptOverrides[baseKey] = val;
            s.expressionNameOverrides = s.expressionNameOverrides || {};
            if (cleanName === baseKey) delete s.expressionNameOverrides[baseKey];
            else s.expressionNameOverrides[baseKey] = cleanName;
        }
        if (Array.isArray(s.selectedWorkbenchExpressions) && oldName !== cleanName) {
            s.selectedWorkbenchExpressions = s.selectedWorkbenchExpressions.map(v => v === oldName ? cleanName : v);
        }
        saveSettings();
        editor.style.display = 'none';
        renderWorkbenchExprChecklist(modal, true, [], oldName !== cleanName ? { [oldName]: cleanName } : null);
        window.toastr?.success(`已保存表情 [${cleanName}]`, 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-reset-expr-prompt')?.addEventListener('click', () => {
        const editor = modal.querySelector('#stge-wb-expr-editor');
        const baseKey = editor?.dataset.exprKey || '';
        const oldName = editor?.dataset.exprId || baseKey;
        if (!baseKey) return;
        const s = getSettings();
        if (s.expressionPromptOverrides) delete s.expressionPromptOverrides[baseKey];
        if (s.expressionNameOverrides) delete s.expressionNameOverrides[baseKey];
        if (Array.isArray(s.selectedWorkbenchExpressions) && oldName !== baseKey) {
            s.selectedWorkbenchExpressions = s.selectedWorkbenchExpressions.map(v => v === oldName ? baseKey : v);
        }
        saveSettings();
        editor.style.display = 'none';
        renderWorkbenchExprChecklist(modal, true, [], oldName !== baseKey ? { [oldName]: baseKey } : null);
        window.toastr?.info(`已恢复 [${baseKey}] 的默认名称与提示词`, 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-add-expr').addEventListener('click', () => {
        const idInput = modal.querySelector('#stge-wb-new-expr-id');
        const promptInput = modal.querySelector('#stge-wb-new-expr-prompt');
        const rawId = idInput.value.trim();
        if (!rawId) { window.toastr?.warning('请输入表情名称（如 歪头 / wink）'); return; }
        const cleanId = sanitizeExprName(rawId);
        if (!cleanId) { window.toastr?.warning('表情名称无效'); return; }
        const all = getAllWorkbenchExpressions();
        if (all.some(e => e.id.toLowerCase() === cleanId.toLowerCase())) {
            window.toastr?.warning(`表情 "${cleanId}" 已存在`);
            return;
        }
        const s = getSettings();
        if (!Array.isArray(s.customExpressions)) s.customExpressions = [];
        const customPrompt = promptInput.value.trim() || `${cleanId} 表情立绘`;
        s.customExpressions.push({ id: cleanId, label: cleanId, prompt: customPrompt, custom: true });
        saveSettings();
        idInput.value = '';
        promptInput.value = '';
        renderWorkbenchExprChecklist(modal, true, [cleanId]);
        syncEmoMacroUI(modal);
        window.toastr?.success(`已添加自定义表情: ${cleanId}`, 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-char-select')?.addEventListener('change', (e) => {
        if (e.target.value) {
            modal.dataset.baseCharFolder = e.target.value;
            syncCostumeUI(modal);
        }
    });

    let libFolderRefreshTimer = null;
    modal.querySelector('#stge-wb-char-folder')?.addEventListener('input', (e) => {
        clearTimeout(libFolderRefreshTimer);
        libFolderRefreshTimer = setTimeout(() => modal._refreshSpriteLibrary?.({ force: false }), 280);
        const sel = modal.querySelector('#stge-wb-char-select');
        const val = e.target.value.trim();
        const costume = sanitizeCostumeName(modal.dataset.selectedCostume);
        if (!costume) {
            modal.dataset.baseCharFolder = val;
        }
        if (!sel) return;
        const baseMatch = costume && val.endsWith(`_${costume}`) ? val.slice(0, -(costume.length + 1)) : val;
        const matched = [...sel.options].some(o => o.value && o.value === baseMatch);
        sel.value = matched ? baseMatch : '';
    });

    modal.querySelectorAll('.stge-costume-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
            const target = chip.dataset.costume || '';
            const cur = sanitizeCostumeName(modal.dataset.selectedCostume);
            modal.dataset.selectedCostume = (cur && cur === target) ? '' : target;
            syncCostumeUI(modal);
        });
    });

    modal.querySelector('#stge-wb-grab-avatar').addEventListener('click', async () => {
        const active = runtime.tavernBridge.getActiveCharacters();
        const baseFolder = (modal.dataset.baseCharFolder || modal.querySelector('#stge-wb-char-folder')?.value || '').trim();
        const ch = active.find(c => (c.folderName || c.name) === baseFolder) || active[0];
        if (!ch) { window.toastr?.warning('当前未选中任何角色'); return; }
        const targetBase = ch.folderName || ch.name;
        modal.dataset.baseCharFolder = targetBase;
        const sel = modal.querySelector('#stge-wb-char-select');
        if (sel) sel.value = targetBase;
        syncCostumeUI(modal);
        const avatarUrl = runtime.tavernBridge.getCharacterAvatarUrl(ch.name);
        if (!avatarUrl) { window.toastr?.warning('无法获取当前角色头像'); return; }
        const blob = await (await fetch(avatarUrl)).blob();
        setWorkbenchRefImage(modal, await readBlobAsDataUrl(blob, '读取头像失败'));
    });

    modal.querySelector('#stge-wb-ref-file').addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        readBlobAsDataUrl(file, '读取图片失败').then((url) => setWorkbenchRefImage(modal, url)).catch(() => {});
    });

    modal.querySelector('#stge-wb-clear-ref').addEventListener('click', () => {
        clearWorkbenchRefImage(modal);
    });

    async function loadExistingSpriteAsDataUrl(path) {
        const res = await fetch(path, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const dataUrl = await readBlobAsDataUrl(blob, '读取立绘失败');
        return { blob, dataUrl };
    }

    async function addExistingSpriteToPreview(sp) {
        const label = sp?.label || 'neutral';
        const spriteName = extractSpriteName(sp);
        const key = spriteName === label ? label : spriteName;
        const { blob, dataUrl } = await loadExistingSpriteAsDataUrl(sp.path);
        runtime.workbenchState.results.set(key, {
            label,
            spriteName,
            rawDataUrl: dataUrl,
            rawBlob: blob,
            processedDataUrl: null,
            processedBlob: null,
            status: '已有立绘',
        });
    }

    const spriteLibrary = createSpriteLibrary({
        getSettings,
        saveSettings,
        runtime,
        openImageLightbox,
        setWorkbenchRefImage,
        addExistingSpriteToPreview,
        renderWorkbenchResults,
        convertFileToPngBlob,
        registerCostumeFolderIfNeeded,
    });
    spriteLibrary.bindSpriteLibraryEvents(modal);
    modal._refreshSpriteLibrary = (opts) => spriteLibrary.refreshSpriteLibrary(modal, opts);
    modal._setSpriteBottomView = (view) => spriteLibrary.setSpriteBottomView(modal, view);


    // Prevent dragged images inside workbench from bubbling to SillyTavern's character card PNG importer
    const refPreviewBox = modal.querySelector('.stge-ref-preview-box');
    const handleDroppedImageUrl = async (url, pixivId = '') => {
        try {
            let targetUrl = url;
            if (pixivId) {
                const pr = await fetch(`${getProxyBase('pixiv')}/illust/${encodeURIComponent(pixivId)}/pages`);
                const pd = await pr.json().catch(() => null);
                const first = Array.isArray(pd?.pages) ? pd.pages[0] : null;
                const rawUrl = first?.original || first?.regular || first?.small || first?.urls?.original || first?.urls?.regular || first?.urls?.small || '';
                if (rawUrl) targetUrl = `${getProxyBase('pixiv')}/img?url=${encodeURIComponent(rawUrl)}`;
            }
            const resp = await fetch(targetUrl);
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const dataUrl = await readBlobAsDataUrl(await resp.blob(), '读取图片失败');
            setWorkbenchRefImage(modal, dataUrl);
            window.toastr?.success('已载入拖入的图片', 'ST Galgame Engine');
        } catch (err) {
            window.toastr?.error(`载入拖入图片失败: ${err.message}`, 'ST Galgame Engine');
        }
    };
    const handleDroppedImageFile = (file) => {
        if (!file || !file.type?.startsWith('image/')) {
            window.toastr?.warning('请拖入图片文件', 'ST Galgame Engine');
            return;
        }
        readBlobAsDataUrl(file, '读取图片失败').then((url) => {
            setWorkbenchRefImage(modal, url);
            window.toastr?.success('已载入拖入的基准图', 'ST Galgame Engine');
        }).catch(() => {});
    };

    if (refPreviewBox) {
        refPreviewBox.addEventListener('dragenter', (e) => {
            e.preventDefault();
            e.stopPropagation();
            refPreviewBox.classList.add('is-dragover');
        });
        refPreviewBox.addEventListener('dragover', (e) => {
            e.preventDefault();
            e.stopPropagation();
            refPreviewBox.classList.add('is-dragover');
        });
        refPreviewBox.addEventListener('dragleave', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!refPreviewBox.contains(e.relatedTarget)) {
                refPreviewBox.classList.remove('is-dragover');
            }
        });
        refPreviewBox.addEventListener('drop', (e) => {
            e.preventDefault();
            e.stopPropagation();
            refPreviewBox.classList.remove('is-dragover');
            const file = e.dataTransfer?.files?.[0];
            if (file) { handleDroppedImageFile(file); return; }
            const uri = (e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '').trim();
            if (uri && (uri.startsWith('/') || uri.startsWith('http'))) {
                handleDroppedImageUrl(uri, e.dataTransfer?.getData('application/x-stge-pixiv-id') || '');
            }
        });
    }

    modal.addEventListener('dragover', (e) => {
        e.preventDefault();
        e.stopPropagation();
    });
    modal.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!modal.querySelector('[data-pane="sprites"]')?.classList.contains('is-active')) return;
        const file = e.dataTransfer?.files?.[0];
        if (file && file.type?.startsWith('image/')) {
            handleDroppedImageFile(file);
            return;
        }
        const uri = (e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '').trim();
        if (uri && (uri.startsWith('/') || uri.startsWith('http'))) {
            handleDroppedImageUrl(uri, e.dataTransfer?.getData('application/x-stge-pixiv-id') || '');
        }
    });

    modal.querySelector('#stge-wb-manual-files').addEventListener('change', async (e) => {
        const files = [...(e.target.files || [])];
        e.target.value = '';
        if (!files.length) return;
        const rawLabel = modal.querySelector('#stge-wb-manual-expr').value.trim();
        if (!rawLabel) {
            window.toastr?.warning('请先填写或选择目标表情标签（如 neutral、joy）', 'ST Galgame Engine');
            return;
        }
        const label = rawLabel.replace(/[\\/:*?"<>|\s]+/g, '_');
        const mode = modal.querySelector('#stge-wb-manual-mode').value;
        const batchStamp = Date.now().toString(36);
        let imported = 0;
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const useVariant = mode === 'variant' || files.length > 1;
            const spriteName = useVariant ? `${label}_${batchStamp}_${i + 1}` : label;
            const key = useVariant ? spriteName : label;
            try {
                const dataUrl = await readBlobAsDataUrl(file);
                const pngBlob = await convertFileToPngBlob(file, dataUrl);
                runtime.workbenchState.results.set(key, {
                    label,
                    spriteName,
                    rawDataUrl: dataUrl,
                    rawBlob: pngBlob,
                    processedDataUrl: null,
                    processedBlob: null,
                    status: '本地导入',
                });
                imported++;
            } catch (err) {
                console.error('[ST-Galgame-Engine] Manual sprite import failed:', err);
                window.toastr?.error(`导入 ${file.name} 失败: ${err.message}`, 'ST Galgame Engine');
            }
        }
        renderWorkbenchResults(modal);
        if (imported > 0) {
            modal._setSpriteBottomView?.('preview');
            window.toastr?.success(`已导入 ${imported} 张 [${label}] 到差分预览`, 'ST Galgame Engine');
        }
    });

    modal.querySelector('#stge-wb-key-color-preset')?.addEventListener('change', (e) => {
        const val = e.target.value;
        if (val === 'custom') {
            modal.querySelector('#stge-wb-key-color')?.click();
            return;
        }
        syncKeyColorUI(modal, val, { updatePrompt: true, persist: true });
    });

    modal.querySelector('#stge-wb-key-color')?.addEventListener('input', (e) => {
        syncKeyColorUI(modal, e.target.value, { updatePrompt: true, persist: true });
    });

    modal.querySelector('#stge-wb-base-prompt')?.addEventListener('input', (e) => {
        const s = getSettings();
        s.spriteBasePrompt = e.target.value;
        saveSettings();
    });

    const toSpriteBtn = modal.querySelector('#stge-wb-preset-to-sprite');
    toSpriteBtn?.addEventListener('click', () => {
        const promptEl = modal.querySelector('#stge-wb-base-prompt');
        if (!promptEl) return;
        const alreadyActive = toSpriteBtn.classList.contains('is-active');
        const s = getSettings();
        if (alreadyActive) {
            toSpriteBtn.classList.remove('is-active');
            s.spritePromptMode = 'default';
            const prevPrompt = (typeof s.spritePrevBasePrompt === 'string' && s.spritePrevBasePrompt.trim())
                ? s.spritePrevBasePrompt
                : DEFAULT_SPRITE_BASE_PROMPT;
            promptEl.value = prevPrompt;
            delete s.spritePrevBasePrompt;
            syncKeyColorUI(modal, s.bgRemover?.keyColor || 'transparent', { updatePrompt: true, persist: false });
            syncEmoMacroUI(modal, { persist: true });
            s.spriteBasePrompt = promptEl.value;
            saveSettings();
            window.toastr?.info('已取消「插画转立绘」，已还原切换前的提示词', 'ST Galgame Engine');
            return;
        }
        s.spritePrevBasePrompt = promptEl.value;
        toSpriteBtn.classList.add('is-active');
        s.spritePromptMode = 'illust_to_sprite';
        promptEl.value = DEFAULT_ILLUST_TO_SPRITE_PROMPT;
        syncKeyColorUI(modal, s.bgRemover?.keyColor || 'transparent', { updatePrompt: true, persist: false });
        syncEmoMacroUI(modal, { persist: true });
        s.spriteBasePrompt = promptEl.value;
        saveSettings();
        window.toastr?.info('已切换为「插画转立绘」提示词（透明底直出）：建议先只勾选 1 个基础表情生成标准立绘，再将其设为基准图做后续差分', 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-reset-base-prompt')?.addEventListener('click', () => {
        const promptEl = modal.querySelector('#stge-wb-base-prompt');
        if (!promptEl) return;
        const isIllustMode = Boolean(toSpriteBtn?.classList.contains('is-active'));
        promptEl.value = isIllustMode ? DEFAULT_ILLUST_TO_SPRITE_PROMPT : DEFAULT_SPRITE_BASE_PROMPT;
        const s = getSettings();
        s.spritePromptMode = isIllustMode ? 'illust_to_sprite' : 'default';
        syncKeyColorUI(modal, s.bgRemover?.keyColor || 'transparent', { updatePrompt: true, persist: false });
        syncEmoMacroUI(modal, { persist: true });
        s.spriteBasePrompt = promptEl.value;
        saveSettings();
        syncEmoMacroUI(modal, { persist: true });
        window.toastr?.info(isIllustMode ? '已恢复默认「插画转立绘」提示词' : '已恢复默认画风与景别锁定提示词', 'ST Galgame Engine');
    });

    const startBatchBtn = modal.querySelector('#stge-wb-start-batch');
    const stopBatchBtn = modal.querySelector('#stge-wb-stop-batch');

    stopBatchBtn?.addEventListener('click', () => {
        if (!runtime.workbenchState.batchRunning || runtime.workbenchState.batchStopRequested) return;
        runtime.workbenchState.batchStopRequested = true;
        stopBatchBtn.disabled = true;
        stopBatchBtn.innerHTML = '<i class="fa-solid fa-hourglass-half"></i> 当前张完成后停止...';
        window.toastr?.info('当前正在生成的立绘将继续完成，下一张自动停止', 'ST Galgame Engine');
    });

    startBatchBtn.addEventListener('click', async () => {
        if (runtime.workbenchState.batchRunning) {
            window.toastr?.warning('正在批量生成中，请稍候或点击停止生成', 'ST Galgame Engine');
            return;
        }
        const selected = [...modal.querySelectorAll('#stge-wb-expr-checklist input:checked')].map(i => i.value);
        if (!selected.length) { window.toastr?.warning('请至少勾选一个表情'); return; }
        modal._setSpriteBottomView?.('preview');

        runtime.workbenchState.batchRunning = true;
        runtime.workbenchState.batchStopRequested = false;
        startBatchBtn.disabled = true;
        if (stopBatchBtn) {
            stopBatchBtn.style.display = '';
            stopBatchBtn.disabled = false;
            stopBatchBtn.innerHTML = '<i class="fa-solid fa-stop"></i> 停止生成';
        }

        let completed = 0;
        let stopped = false;
        try {
            for (let i = 0; i < selected.length; i++) {
                if (runtime.workbenchState.batchStopRequested) {
                    stopped = true;
                    break;
                }
                await generateSingleSpriteExpr(modal, selected[i]);
                completed++;
            }
        } finally {
            runtime.workbenchState.batchRunning = false;
            runtime.workbenchState.batchStopRequested = false;
            startBatchBtn.disabled = false;
            if (stopBatchBtn) {
                stopBatchBtn.style.display = 'none';
                stopBatchBtn.disabled = false;
                stopBatchBtn.innerHTML = '<i class="fa-solid fa-stop"></i> 停止生成';
            }
        }

        if (stopped) {
            window.toastr?.info(`已停止后续生成（已完成 ${completed}/${selected.length} 张）`, 'ST Galgame Engine');
        } else {
            window.toastr?.success(`已完成 ${completed} 张差分生成`, 'ST Galgame Engine');
        }
    });

    modal.querySelector('#stge-wb-apply-bgremove').addEventListener('click', async () => {
        if (modal.querySelector('#stge-wb-view-library')?.classList.contains('is-active')) {
            window.toastr?.warning('去背仅支持在「差分预览」中操作，请先切换到差分预览（立绘管理不会直接改图）', 'ST Galgame Engine');
            return;
        }
        const entries = getTargetPreviewEntries();
        if (!entries.length) {
            window.toastr?.warning('差分预览中暂无可去背的立绘，请先生成或在「立绘管理」中送去预览', 'ST Galgame Engine');
            return;
        }
        for (let i = 0; i < entries.length; i++) {
            await runBgRemoveForExpr(modal, entries[i][0]);
        }
        window.toastr?.success(`已完成 ${entries.length} 张预览立绘去背`, 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-upload-all').addEventListener('click', async () => {
        const folder = modal.querySelector('#stge-wb-char-folder').value.trim();
        if (!folder) { window.toastr?.warning('请填写目标角色目录名'); return; }
        const entries = getTargetPreviewEntries();
        if (!entries.length) {
            window.toastr?.warning('差分预览中暂无可写入的立绘', 'ST Galgame Engine');
            return;
        }
        let uploaded = 0;
        for (const [exprId, item] of entries) {
            if (!item.rawDataUrl && !item.processedBlob && !item.rawBlob) continue;
            await uploadSingleSpriteExpr(modal, folder, exprId);
            uploaded++;
        }
        window.toastr?.success(`已写入 ${uploaded} 张立绘至 ${folder}`, 'ST Galgame Engine');
    });



    let apiAutoSaveTimer = null;
    const saveApiSettings = () => {
        const s = getSettings();
        const val = (sel, fallback = '') => modal.querySelector(sel)?.value ?? fallback;
        const trimVal = (sel, fallback = '') => { const el = modal.querySelector(sel); return el ? el.value.trim() : fallback; };
        s.imageApi.provider = val('#stge-wb-img-provider', s.imageApi.provider);
        s.imageApi.openai.baseUrl = trimVal('#stge-wb-oai-base', s.imageApi.openai.baseUrl);
        s.imageApi.openai.model = trimVal('#stge-wb-oai-model', s.imageApi.openai.model);
        s.imageApi.openai.apiKey = trimVal('#stge-wb-oai-key', s.imageApi.openai.apiKey);
        s.imageApi.gemini.model = trimVal('#stge-wb-gem-model', s.imageApi.gemini.model);
        s.imageApi.gemini.apiKey = trimVal('#stge-wb-gem-key', s.imageApi.gemini.apiKey);
        s.imageApi.sdWebui.baseUrl = trimVal('#stge-wb-sd-url', s.imageApi.sdWebui.baseUrl);
        s.imageApi.comfyui.baseUrl = trimVal('#stge-wb-comfy-url', s.imageApi.comfyui.baseUrl);
        s.imageApi.comfyui.workflowJson = val('#stge-wb-comfy-wf', s.imageApi.comfyui.workflowJson);

        s.bgRemover.mode = val('#stge-wb-bg-mode', s.bgRemover.mode);
        const extRow = modal.querySelector('#stge-wb-bg-ext-row');
        if (extRow) extRow.style.display = s.bgRemover.mode === 'external' ? '' : 'none';
        s.bgRemover.tolerance = Number(val('#stge-wb-bg-tol', 42) || 42);
        s.bgRemover.feather = Number(val('#stge-wb-bg-feather', 14) || 14);
        s.bgRemover.externalUrl = trimVal('#stge-wb-bg-ext-url', s.bgRemover.externalUrl);
        s.bgRemover.externalApiKey = trimVal('#stge-wb-bg-ext-key', s.bgRemover.externalApiKey);

        s.cg.enabled = Boolean(modal.querySelector('#stge-wb-cg-enabled')?.checked);
        s.cg.mode = val('#stge-wb-cg-mode', s.cg.mode);
        s.cg.cooldownSeconds = Number(val('#stge-wb-cg-cd', 45) || 45);
        s.cg.stylePrompt = trimVal('#stge-wb-cg-style', s.cg.stylePrompt);
        s.cg.promptTemplate = val('#stge-wb-cg-prompt-template', DEFAULT_CG_PROMPT_TEMPLATE);
        s.cg.rulePrompt = '';
        s.cgImageApi = s.cgImageApi || {};
        s.cgImageApi.openai = s.cgImageApi.openai || {};
        s.cgImageApi.gemini = s.cgImageApi.gemini || {};
        s.cgImageApi.sdWebui = s.cgImageApi.sdWebui || {};
        s.cgImageApi.comfyui = s.cgImageApi.comfyui || {};
        s.cgImageApi.provider = val('#stge-wb-cg-img-provider', s.cgImageApi.provider);
        s.cgImageApi.openai.baseUrl = trimVal('#stge-wb-cg-oai-base', s.cgImageApi.openai.baseUrl);
        s.cgImageApi.openai.model = trimVal('#stge-wb-cg-oai-model', s.cgImageApi.openai.model);
        s.cgImageApi.openai.apiKey = trimVal('#stge-wb-cg-oai-key', s.cgImageApi.openai.apiKey);
        s.cgImageApi.gemini.model = trimVal('#stge-wb-cg-gem-model', s.cgImageApi.gemini.model);
        s.cgImageApi.gemini.apiKey = trimVal('#stge-wb-cg-gem-key', s.cgImageApi.gemini.apiKey);
        s.cgImageApi.sdWebui.baseUrl = trimVal('#stge-wb-cg-sd-url', s.cgImageApi.sdWebui.baseUrl);
        s.cgImageApi.comfyui.baseUrl = trimVal('#stge-wb-cg-comfy-url', s.cgImageApi.comfyui.baseUrl);
        s.cgImageApi.comfyui.workflowJson = val('#stge-wb-cg-comfy-wf', s.cgImageApi.comfyui.workflowJson);
        saveSettings();
    };
    const scheduleApiAutoSave = () => {
        clearTimeout(apiAutoSaveTimer);
        apiAutoSaveTimer = setTimeout(() => { apiAutoSaveTimer = null; saveApiSettings(); }, 250);
    };
    const saveApiNow = () => {
        clearTimeout(apiAutoSaveTimer);
        apiAutoSaveTimer = null;
        saveApiSettings();
    };
    const apiPane = modal.querySelector('[data-pane="api"]');
    apiPane?.addEventListener('input', scheduleApiAutoSave);
    apiPane?.addEventListener('change', saveApiNow);
    for (const sel of ['#stge-wb-bg-mode', '#stge-wb-bg-tol', '#stge-wb-bg-feather', '#stge-wb-bg-ext-url', '#stge-wb-bg-ext-key']) {
        const el = modal.querySelector(sel);
        el?.addEventListener('input', scheduleApiAutoSave);
        el?.addEventListener('change', saveApiNow);
    }

    modal.querySelector('#stge-wb-img-provider')?.addEventListener('change', () => syncProviderFields(modal));
    modal.querySelector('#stge-wb-cg-img-provider')?.addEventListener('change', () => syncProviderFields(modal));
    modal.querySelector('#stge-wb-tts-provider')?.addEventListener('change', (e) => {
        const s = getSettings();
        s.tts = s.tts || {};
        s.tts.defaultProvider = e.target?.value || 'st_builtin';
        saveSettings();
        syncProviderFields(modal);
    });

    const wireFetchImageModels = ({ btnSel, baseSel, keySel, modelSel, selectSel, kind }) => {
        const btn = modal.querySelector(btnSel);
        const modelInput = modal.querySelector(modelSel);
        const sel = modal.querySelector(selectSel);
        if (!btn || !modelInput || !sel) return;
        sel.addEventListener('change', () => {
            if (!sel.value) return;
            modelInput.value = sel.value;
            modelInput.dispatchEvent(new Event('input', { bubbles: true }));
        });
        btn.addEventListener('click', async () => {
            const apiKey = (modal.querySelector(keySel)?.value || '').trim();
            const rawBase = baseSel ? (modal.querySelector(baseSel)?.value || '').trim() : '';
            if (kind === 'gemini' && !apiKey) {
                window.toastr?.warning('请先填写 Gemini API Key', 'ST Galgame Engine');
                return;
            }
            const prevHtml = btn.innerHTML;
            btn.disabled = true;
            btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 拉取中';
            try {
                let models = [];
                if (kind === 'gemini') {
                    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}&pageSize=100`);
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    models = (data.models || []).map(m => String(m.name || '').replace(/^models\//, '')).filter(Boolean);
                } else {
                    const baseUrl = (rawBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
                    const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
                    let res = await fetch(`${baseUrl}/models`, { headers });
                    if (!res.ok && !/\/v\d+$/.test(baseUrl)) {
                        res = await fetch(`${baseUrl}/v1/models`, { headers });
                    }
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    const data = await res.json();
                    const list = Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []);
                    models = list.map(m => typeof m === 'string' ? m : (m.id || m.name || '')).filter(Boolean);
                }
                const imgRe = /(image|imagen|dall-e|flux|sd|stable|midjourney|grok.*image|flash-image|pro-image)/i;
                models = [...new Set(models)].sort((a, b) => {
                    const ai = imgRe.test(a) ? 0 : 1;
                    const bi = imgRe.test(b) ? 0 : 1;
                    return ai !== bi ? ai - bi : a.localeCompare(b);
                });
                if (models.length === 0) throw new Error('接口未返回任何模型');
                sel.innerHTML = `<option value="">-- 选择已拉取模型 (共 ${models.length} 个) --</option>`;
                for (const id of models) {
                    const opt = document.createElement('option');
                    opt.value = id;
                    opt.textContent = id;
                    sel.appendChild(opt);
                }
                sel.style.display = '';
                if (modelInput.value && models.includes(modelInput.value.trim())) {
                    sel.value = modelInput.value.trim();
                } else if (!modelInput.value.trim()) {
                    modelInput.value = models[0];
                    sel.value = models[0];
                    modelInput.dispatchEvent(new Event('input', { bubbles: true }));
                }
                window.toastr?.success(`已拉取 ${models.length} 个模型`, 'ST Galgame Engine');
            } catch (err) {
                window.toastr?.error(`拉取模型失败：${err?.message || err}`, 'ST Galgame Engine');
            } finally {
                btn.disabled = false;
                btn.innerHTML = prevHtml;
            }
        });
    };
    wireFetchImageModels({ btnSel: '#stge-wb-oai-fetch-models', baseSel: '#stge-wb-oai-base', keySel: '#stge-wb-oai-key', modelSel: '#stge-wb-oai-model', selectSel: '#stge-wb-oai-model-select', kind: 'openai' });
    wireFetchImageModels({ btnSel: '#stge-wb-gem-fetch-models', baseSel: null, keySel: '#stge-wb-gem-key', modelSel: '#stge-wb-gem-model', selectSel: '#stge-wb-gem-model-select', kind: 'gemini' });
    wireFetchImageModels({ btnSel: '#stge-wb-cg-oai-fetch-models', baseSel: '#stge-wb-cg-oai-base', keySel: '#stge-wb-cg-oai-key', modelSel: '#stge-wb-cg-oai-model', selectSel: '#stge-wb-cg-oai-model-select', kind: 'openai' });
    wireFetchImageModels({ btnSel: '#stge-wb-cg-gem-fetch-models', baseSel: null, keySel: '#stge-wb-cg-gem-key', modelSel: '#stge-wb-cg-gem-model', selectSel: '#stge-wb-cg-gem-model-select', kind: 'gemini' });

    let promptAutoSaveTimer = null;
    const getPromptScopeKey = () => modal.querySelector('#stge-wb-prompt-scope')?.value || 'global';
    const updatePromptScopeUi = () => {
        const s = getSettings();
        const key = getPromptScopeKey();
        const sc = key !== 'global' ? s.scopedConfigs?.[key] : null;
        const isScoped = Boolean(sc?.promptTemplates);
        const badge = modal.querySelector('#stge-wb-prompt-scope-badge');
        if (badge) { badge.classList.toggle('is-scoped', isScoped); badge.textContent = isScoped ? '已独立绑定' : '全局默认'; }
        const unbindBtn = modal.querySelector('#stge-wb-prompt-unbind');
        if (unbindBtn) unbindBtn.style.display = isScoped ? '' : 'none';
    };
    const loadPromptScopeFields = (preferredKey = null) => {
        const s = getSettings();
        const sel = modal.querySelector('#stge-wb-prompt-scope');
        const key = runtime.resourceEditors?.scopeHelper?.populateScopeSelect
            ? runtime.resourceEditors.scopeHelper.populateScopeSelect(sel, preferredKey || sel?.value || 'global')
            : 'global';
        const pt = key !== 'global' ? (s.scopedConfigs?.[key]?.promptTemplates || null) : null;
        const pick = (sv, gv, dv) => (key !== 'global' && typeof sv === 'string' && sv.trim()) ? sv : ((typeof gv === 'string' && gv.trim()) ? gv : dv);
        const setEl = (q, v) => { const el = modal.querySelector(q); if (el) el.value = v; };
        setEl('#stge-wb-prompt-template', pick(pt?.directorPromptTemplate, s.directorPromptTemplate, DEFAULT_DIRECTOR_PROMPT_TEMPLATE));
        setEl('#stge-wb-stage-state-template', pick(pt?.stageStateTemplate, s.stageStateTemplate, DEFAULT_STAGE_STATE_TEMPLATE));
        setEl('#stge-wb-takeover-continue-tpl', pick(pt?.takeoverContinuePrompt, s.takeoverContinuePrompt, DEFAULT_TAKEOVER_CONTINUE_PROMPT));
        setEl('#stge-wb-takeover-branch-tpl', pick(pt?.takeoverBranchPrompt, s.takeoverBranchPrompt, DEFAULT_TAKEOVER_BRANCH_PROMPT));
        setEl('#stge-wb-choice-nudge-soft-tpl', pick(pt?.choiceNudgeSoftTemplate, s.choiceNudgeSoftTemplate, DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE));
        setEl('#stge-wb-choice-nudge-hard-tpl', pick(pt?.choiceNudgeHardTemplate, s.choiceNudgeHardTemplate, DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE));
        setEl('#stge-wb-story-exit-tpl', pick(pt?.storyExitPromptTemplate, s.storyExitPromptTemplate, DEFAULT_STORY_EXIT_PROMPT_TEMPLATE));
        updatePromptScopeUi();
        refreshChoiceNudgeStatus();
    };
    modal._loadPromptScopeFields = loadPromptScopeFields;
    const refreshChoiceNudgeStatus = () => {
        const el = modal.querySelector('#stge-wb-choice-nudge-status');
        if (!el) return;
        const s = getSettings();
        const ctx = runtime?.tavernBridge?.getContext?.() || {};
        const scopedDirCfg = getScopedDirectiveConfig(s, ctx);
        const scopedPrompts = getScopedPromptTemplates(s, ctx);
        const res = buildChoiceNudgeBlock({ settings: s, ctx, scopedPrompts, enabledDirectives: scopedDirCfg.enabledDirectives });
        const levelText = res.level === 'hard'
            ? '下次生成将触发：硬提醒'
            : (res.level === 'soft' ? '下次生成将触发：软提醒' : '下次生成：暂不提醒');
        const extra = s.choiceNudgeEnabled === false
            ? '（已关闭）'
            : (scopedDirCfg.enabledDirectives?.choice === false ? '（@choice 指令未启用，不会提醒）' : '');
        el.textContent = `当前聊天连续无选项 AI 楼层：${res.streak} 楼 · ${levelText}${extra}`;
    };
    modal._refreshChoiceNudgeStatus = refreshChoiceNudgeStatus;
    const savePromptSettings = () => {
        const s = getSettings();
        const valOf = (q) => modal.querySelector(q)?.value ?? '';
        const normTpl = (v, def, trimOut = false) => (v.trim() === def.trim() ? '' : (trimOut ? v.trim() : v));
        s.injectPrompt = Boolean(modal.querySelector('#stge-wb-inject-prompt')?.checked);
        s.injectStageState = true;
        const posVal = modal.querySelector('#stge-wb-inject-position')?.value || 'in_chat';
        s.injectPosition = (posVal === 'before_chat' || posVal === 'system_top') ? posVal : 'in_chat';
        const roleVal = modal.querySelector('#stge-wb-inject-role')?.value || 'system';
        s.injectRole = (roleVal === 'user' || roleVal === 'assistant') ? roleVal : 'system';
        s.injectDepth = Math.max(0, Math.floor(Number(modal.querySelector('#stge-wb-inject-depth')?.value) || 0));
        const stageEnabledEl = modal.querySelector('#stge-wb-inject-stage-state');
        if (stageEnabledEl) s.injectStageState = Boolean(stageEnabledEl.checked);
        const stagePosVal = modal.querySelector('#stge-wb-stage-position')?.value || 'follow';
        s.stageStatePosition = (stagePosVal === 'in_chat' || stagePosVal === 'before_chat' || stagePosVal === 'system_top') ? stagePosVal : 'follow';
        const stageRoleVal = modal.querySelector('#stge-wb-stage-role')?.value || 'system';
        s.stageStateRole = (stageRoleVal === 'user' || stageRoleVal === 'assistant') ? stageRoleVal : 'system';
        s.stageStateDepth = Math.max(0, Math.floor(Number(modal.querySelector('#stge-wb-stage-depth')?.value ?? 1) || 0));
        const cnEnEl = modal.querySelector('#stge-wb-choice-nudge-enabled');
        if (cnEnEl) s.choiceNudgeEnabled = Boolean(cnEnEl.checked);
        const cnSoftEl = modal.querySelector('#stge-wb-choice-nudge-soft');
        if (cnSoftEl) s.choiceNudgeSoftThreshold = Math.max(0, Math.floor(Number(cnSoftEl.value ?? 2) || 0));
        const cnHardEl = modal.querySelector('#stge-wb-choice-nudge-hard');
        if (cnHardEl) s.choiceNudgeHardThreshold = Math.max(0, Math.floor(Number(cnHardEl.value ?? 3) || 0));
        const cnPosVal = modal.querySelector('#stge-wb-choice-nudge-position')?.value || 'in_chat';
        s.choiceNudgePosition = (cnPosVal === 'before_chat' || cnPosVal === 'system_top') ? cnPosVal : 'in_chat';
        const cnRoleVal = modal.querySelector('#stge-wb-choice-nudge-role')?.value || 'system';
        s.choiceNudgeRole = (cnRoleVal === 'user' || cnRoleVal === 'assistant') ? cnRoleVal : 'system';
        const cnDepthEl = modal.querySelector('#stge-wb-choice-nudge-depth');
        if (cnDepthEl) s.choiceNudgeDepth = Math.max(0, Math.floor(Number(cnDepthEl.value ?? 0) || 0));
        s.fuzzyTagMatch = modal.querySelector('#stge-wb-fuzzy-tag-match')?.checked !== false;
        s.omitPromptBgTags = Boolean(modal.querySelector('#stge-wb-omit-bg-tags')?.checked);
        s.omitPromptAudioTags = Boolean(modal.querySelector('#stge-wb-omit-audio-tags')?.checked);
        s.omitPromptResourceTags = s.omitPromptBgTags && s.omitPromptAudioTags;
        s.omitPromptExpressions = Boolean(modal.querySelector('#stge-wb-omit-prompt-exprs')?.checked);
        const payload = {
            directorPromptTemplate: normTpl(valOf('#stge-wb-prompt-template'), DEFAULT_DIRECTOR_PROMPT_TEMPLATE),
            stageStateTemplate: normTpl(valOf('#stge-wb-stage-state-template'), DEFAULT_STAGE_STATE_TEMPLATE, true),
            takeoverContinuePrompt: normTpl(valOf('#stge-wb-takeover-continue-tpl'), DEFAULT_TAKEOVER_CONTINUE_PROMPT),
            takeoverBranchPrompt: normTpl(valOf('#stge-wb-takeover-branch-tpl'), DEFAULT_TAKEOVER_BRANCH_PROMPT),
            choiceNudgeSoftTemplate: normTpl(valOf('#stge-wb-choice-nudge-soft-tpl'), DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE),
            choiceNudgeHardTemplate: normTpl(valOf('#stge-wb-choice-nudge-hard-tpl'), DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE),
            storyExitPromptTemplate: normTpl(valOf('#stge-wb-story-exit-tpl'), DEFAULT_STORY_EXIT_PROMPT_TEMPLATE),
        };
        const scopeKey = getPromptScopeKey();
        if (scopeKey !== 'global') {
            if (!Object.values(payload).some(v => Boolean(v && v.trim()))) {
                runtime.resourceEditors?.scopeHelper?.unbindScopedField?.(scopeKey, 'promptTemplates');
            } else {
                const scopeInfo = getChatScopeInfo(runtime?.tavernBridge?.getContext?.());
                s.scopedConfigs = s.scopedConfigs || {};
                const prev = s.scopedConfigs[scopeKey] || {};
                const nextEntry = {
                    ...prev,
                    label: scopeInfo.key === scopeKey ? scopeInfo.label : (prev.label || scopeKey),
                    type: scopeInfo.key === scopeKey ? scopeInfo.type : (prev.type || (scopeKey.startsWith('group:') ? 'group' : 'char')),
                    promptTemplates: payload,
                };
                s.scopedConfigs[scopeKey] = nextEntry;
            }
        } else {
            s.directorPromptTemplate = payload.directorPromptTemplate;
            s.stageStateTemplate = payload.stageStateTemplate;
            s.takeoverContinuePrompt = payload.takeoverContinuePrompt;
            s.takeoverBranchPrompt = payload.takeoverBranchPrompt;
            s.choiceNudgeSoftTemplate = payload.choiceNudgeSoftTemplate;
            s.choiceNudgeHardTemplate = payload.choiceNudgeHardTemplate;
            s.storyExitPromptTemplate = payload.storyExitPromptTemplate;
        }
        saveSettings();
        updatePromptScopeUi();
        refreshChoiceNudgeStatus();
    };
    modal.querySelector('#stge-wb-prompt-scope')?.addEventListener('change', (e) => {
        e.stopPropagation();
        if (promptAutoSaveTimer) { clearTimeout(promptAutoSaveTimer); promptAutoSaveTimer = null; }
        const nextScope = e.target.value || 'global';
        const s = getSettings(); s.workbenchPromptScope = nextScope; saveSettings();
        loadPromptScopeFields(nextScope);
    });
    modal.querySelector('#stge-wb-prompt-import')?.addEventListener('click', () => {
        runtime.resourceEditors?.scopeHelper?.openImportScopeModal?.(modal, 'prompt', {
            getCurrentScope: () => getPromptScopeKey(),
            onReload: (_m, key) => loadPromptScopeFields(key),
        });
    });
    modal.querySelector('#stge-wb-prompt-unbind')?.addEventListener('click', async () => {
        const key = getPromptScopeKey();
        if (key === 'global') return;
        const ok = Popup?.show?.confirm
            ? await Popup.show.confirm('恢复全局默认', '确定清除当前角色/群聊的独立脚本提示词配置，并恢复跟随全局默认吗？')
            : window.confirm('确定清除当前角色/群聊的独立脚本提示词配置，并恢复跟随全局默认吗？');
        if (!ok) return;
        runtime.resourceEditors?.scopeHelper?.unbindScopedField?.(key, 'promptTemplates');
        const s = getSettings(); s.workbenchPromptScope = 'global'; saveSettings();
        loadPromptScopeFields('global');
        window.toastr?.info('已解除脚本提示词独立绑定，已恢复跟随全局默认', 'ST Galgame Engine');
    });
    const schedulePromptAutoSave = () => {
        clearTimeout(promptAutoSaveTimer);
        promptAutoSaveTimer = setTimeout(() => { promptAutoSaveTimer = null; savePromptSettings(); }, 250);
    };
    const promptPane = modal.querySelector('[data-pane="prompt"]');
    promptPane?.addEventListener('input', schedulePromptAutoSave);
    promptPane?.addEventListener('change', (e) => {
        if (e.target?.id === 'stge-wb-prompt-scope') return;
        clearTimeout(promptAutoSaveTimer);
        promptAutoSaveTimer = null;
        savePromptSettings();
    });
    modal._flushAutoSave = () => {
        runtime.resourceEditors?.flushAutoSave?.();
        if (apiAutoSaveTimer) { clearTimeout(apiAutoSaveTimer); apiAutoSaveTimer = null; saveApiSettings(); }
        if (promptAutoSaveTimer) { clearTimeout(promptAutoSaveTimer); promptAutoSaveTimer = null; savePromptSettings(); }
    };
    modal.querySelector('#stge-wb-choice-send-mode')?.addEventListener('change', (e) => {
        const cur = getSettings();
        cur.choiceSendMode = e.target.value === 'fill' ? 'fill' : 'auto';
        saveSettings();
    });
    modal.querySelector('#stge-wb-reset-prompt').addEventListener('click', () => {
        const s = getSettings();
        const scopeKey = getPromptScopeKey();
        if (scopeKey !== 'global') {
            runtime.resourceEditors?.scopeHelper?.unbindScopedField?.(scopeKey, 'promptTemplates');
            loadPromptScopeFields(scopeKey);
            window.toastr?.info('已清除当前作用域的独立脚本提示词，恢复跟随全局默认', 'ST Galgame Engine');
            return;
        }
        s.directorPromptTemplate = '';
        s.thoughtRuleTemplate = '';
        s.audioRuleTemplate = '';
        s.stageStateTemplate = '';
        s.takeoverContinuePrompt = '';
        s.takeoverBranchPrompt = '';
        s.choiceNudgeSoftTemplate = '';
        s.choiceNudgeHardTemplate = '';
        s.storyExitPromptTemplate = '';
        s.enabledDirectives = { ...DEFAULT_ENABLED_DIRECTIVES };
        s.directivePromptOverrides = {};
        s.choiceSendMode = 'auto';
        const cm = modal.querySelector('#stge-wb-choice-send-mode');
        if (cm) cm.value = 'auto';
        renderDirectiveToggles(modal);
        if (s.cg) s.cg.rulePrompt = '';
        saveSettings();
        loadPromptScopeFields('global');
        window.toastr?.info('已恢复默认演出脚本规范提示词', 'ST Galgame Engine');
    });

    modal.querySelector('#stge-wb-preview-prompt')?.addEventListener('click', async () => {
        await openPromptPreviewModal();
    });

    modal.querySelectorAll('.stge-subrule-btn[data-subrule]').forEach((btn) => {
        btn.addEventListener('click', () => {
            const key = btn.dataset.subrule;
            const drawer = modal.querySelector('#stge-wb-subrule-drawer');
            if (!drawer) return;
            const wasActive = btn.classList.contains('is-active');
            modal.querySelectorAll('.stge-subrule-btn[data-subrule]').forEach(b => b.classList.remove('is-active'));
            modal.querySelectorAll('.stge-subrule-pane').forEach(p => { p.style.display = 'none'; });
            if (wasActive) {
                drawer.style.display = 'none';
                return;
            }
            btn.classList.add('is-active');
            drawer.style.display = 'block';
            const pane = modal.querySelector(`.stge-subrule-pane[data-subrule-pane="${key}"]`);
            if (pane) {
                pane.style.display = 'block';
                if (key === 'choice_nudge') modal._refreshChoiceNudgeStatus?.();
                else pane.querySelector('textarea')?.focus();
            }
        });
    });


    modal.querySelector('#stge-wb-macro-help').addEventListener('click', () => {
        openMacroHelpModal();
    });
}

function syncProviderFields(modal) {
    const imgProvider = modal.querySelector('#stge-wb-img-provider')?.value || 'openai_edit';
    modal.querySelectorAll('[data-img-provider]').forEach((el) => {
        el.style.display = el.dataset.imgProvider === imgProvider ? '' : 'none';
    });
    const cgProvider = modal.querySelector('#stge-wb-cg-img-provider')?.value || 'openai_edit';
    modal.querySelectorAll('[data-cg-img-provider]').forEach((el) => {
        el.style.display = el.dataset.cgImgProvider === cgProvider ? '' : 'none';
    });
    const ttsSel = modal.querySelector('#stge-wb-tts-provider');
    const ttsProvider = ttsSel?.value || 'st_builtin';
    modal.querySelectorAll('[data-tts-provider]').forEach((el) => {
        el.style.display = el.dataset.ttsProvider === ttsProvider ? '' : 'none';
    });
    const ttsBadge = modal.querySelector('#stge-wb-tts-provider-badge');
    if (ttsBadge && ttsSel) {
        const optText = ttsSel.options[ttsSel.selectedIndex]?.textContent?.trim() || ttsProvider;
        ttsBadge.textContent = `当前：${optText}`;
    }
}

async function openWorkbench(initialTab = null) {
    try {
        await mountWorkbenchIfNeeded();
    } catch (err) {
        console.error('[ST-Galgame-Engine] mountWorkbenchIfNeeded error:', err);
        window.toastr?.error(err.message || '工作台加载失败', 'ST Galgame Engine');
        return;
    }
    const modal = document.getElementById('stge-workbench-modal');
    if (!modal) return;
    const s = getSettings();
    const setVal = (sel, val) => { const el = modal.querySelector(sel); if (el) el.value = val; };
    const setChk = (sel, val) => { const el = modal.querySelector(sel); if (el) el.checked = Boolean(val); };

    try {
        const active = runtime.tavernBridge.getActiveCharacters();
        const currentActorKey = active[0] ? (active[0].actorId || active[0].name) : null;
        const charSelect = modal.querySelector('#stge-wb-char-select');
        if (charSelect) {
            const escOpt = (str) => String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            const opts = active.map((ch) => {
                const f = ch.folderName || ch.name;
                const label = f !== ch.name ? `${ch.name} (${f})` : ch.name;
                return `<option value="${escOpt(f)}">${escOpt(label)}</option>`;
            });
            opts.push('<option value="">手动输入...</option>');
            charSelect.innerHTML = opts.join('');
        }
        const folderInput = modal.querySelector('#stge-wb-char-folder');
        if (folderInput && active[0] && (runtime.workbenchState.lastActorKey !== currentActorKey || !folderInput.value)) {
            const baseFolder = active[0].folderName || active[0].name;
            modal.dataset.baseCharFolder = baseFolder;
            modal.dataset.selectedCostume = '';
            folderInput.value = baseFolder;
            if (runtime.workbenchState.lastActorKey && runtime.workbenchState.lastActorKey !== currentActorKey) {
                runtime.workbenchState.results.clear();
                clearWorkbenchRefImage(modal);
                renderWorkbenchResults(modal);
            }
            runtime.workbenchState.lastActorKey = currentActorKey;
        } else if (folderInput && !modal.dataset.baseCharFolder && active[0]) {
            modal.dataset.baseCharFolder = active[0].folderName || active[0].name;
        }
        if (charSelect && folderInput) {
            const cur = folderInput.value.trim();
            const matched = [...charSelect.options].some(o => o.value && o.value === cur);
            charSelect.value = matched ? cur : '';
        }
        modal._refreshSpriteLibrary?.({ force: true });

        setChk('#stge-wb-tts-enabled', s.tts?.enabled);
        setChk('#stge-wb-dialogue-color-enabled', Boolean(s.dialogueColorEnabled));
        setVal('#stge-wb-thought-color', /^#[0-9a-fA-F]{6}$/.test(String(s.thoughtTextColor || '').trim()) ? String(s.thoughtTextColor).trim() : '#9fb3c8');
        const ttsGenMode = s.tts?.generationMode || (s.tts?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
        setVal('#stge-wb-tts-gen-mode', ttsGenMode);
        setChk('#stge-wb-tts-persist', Boolean(s.tts?.persistAudio));
        setVal('#stge-wb-tts-provider', s.tts?.defaultProvider || 'st_builtin');
        setVal('#stge-wb-tts-cache-limit', Math.max(5, Math.min(300, Math.round(Number(s.tts?.blobCacheLimit) || 40))));
        setVal('#stge-wb-tts-oai-url', s.tts?.endpoints?.openai?.url || '');
        setVal('#stge-wb-tts-oai-key', s.tts?.endpoints?.openai?.apiKey || '');
        setVal('#stge-wb-tts-fish-url', s.tts?.endpoints?.fish_audio?.url || '');
        setVal('#stge-wb-tts-fish-key', s.tts?.endpoints?.fish_audio?.apiKey || '');
        setVal('#stge-wb-tts-sovits-url', s.tts?.endpoints?.gpt_sovits?.url || '');
        setVal('#stge-wb-tts-sovits-ref-audio', s.tts?.endpoints?.gpt_sovits?.refAudioPath || '');
        setVal('#stge-wb-tts-sovits-prompt-text', s.tts?.endpoints?.gpt_sovits?.promptText || '');
        setVal('#stge-wb-tts-sovits-prompt-lang', s.tts?.endpoints?.gpt_sovits?.promptLang || 'zh');
        setVal('#stge-wb-tts-sovits-text-lang', s.tts?.endpoints?.gpt_sovits?.textLang || 'auto');
        syncProviderFields(modal);

        runtime.resourceEditors?.load(modal);

        setVal('#stge-wb-img-provider', s.imageApi?.provider || 'openai_edit');
        setVal('#stge-wb-oai-base', s.imageApi?.openai?.baseUrl || '');
        setVal('#stge-wb-oai-model', s.imageApi?.openai?.model || '');
        setVal('#stge-wb-oai-key', s.imageApi?.openai?.apiKey || '');
        setVal('#stge-wb-gem-model', s.imageApi?.gemini?.model || '');
        setVal('#stge-wb-gem-key', s.imageApi?.gemini?.apiKey || '');
        setVal('#stge-wb-sd-url', s.imageApi?.sdWebui?.baseUrl || '');
        setVal('#stge-wb-comfy-url', s.imageApi?.comfyui?.baseUrl || '');
        setVal('#stge-wb-comfy-wf', s.imageApi?.comfyui?.workflowJson || '');

        setVal('#stge-wb-base-prompt', s.spriteBasePrompt ?? DEFAULT_SPRITE_BASE_PROMPT);
        const isIllustMode = s.spritePromptMode === 'illust_to_sprite'
            || String(s.spriteBasePrompt || '').includes('将参考插画中的主要角色提取并重绘');
        modal.querySelector('#stge-wb-preset-to-sprite')?.classList.toggle('is-active', isIllustMode);
        const poseChipsBar = modal.querySelector('#stge-wb-pose-chips');
        const addPoseBtn = modal.querySelector('#stge-wb-add-pose-preset');
        const basePromptEl = modal.querySelector('#stge-wb-base-prompt');
        const getPoseChipName = (chip) => {
            if (!chip) return '';
            if (chip.dataset.poseName) return chip.dataset.poseName.trim();
            const span = chip.querySelector('span');
            return (span ? span.textContent : chip.textContent || '').replace(/×$/, '').trim();
        };
        const syncPoseChipActive = () => {
            if (!poseChipsBar) return;
            const cur = basePromptEl?.value || '';
            let activeName = '';
            poseChipsBar.querySelectorAll('.stge-pose-chip[data-pose]').forEach(c => {
                const pText = c.dataset.pose || '';
                const matched = Boolean(pText && cur.includes(pText));
                c.classList.toggle('is-active', matched);
                if (matched && !activeName) activeName = getPoseChipName(c);
            });
            modal.dataset.selectedPoseName = activeName;
        };
        const togglePoseInBasePrompt = (chip) => {
            if (!basePromptEl || !poseChipsBar) return;
            const pText = chip.dataset.pose || '';
            if (!pText) return;
            const allPoseChips = Array.from(poseChipsBar.querySelectorAll('.stge-pose-chip[data-pose]'));
            const wasActive = chip.classList.contains('is-active');
            allPoseChips.forEach(c => c.classList.remove('is-active'));

            let curVal = basePromptEl.value || '';
            for (const c of allPoseChips) {
                const d = c.dataset.pose || '';
                if (d && curVal.includes(d)) {
                    curVal = curVal.replace(d, '').replace(/^[，,；;\s]+|[，,；;\s]+$/g, '').replace(/[，,]{2,}/g, '，');
                }
            }

            if (wasActive) {
                curVal = curVal.replace(/仅修改角色面部表情与动作/g, '仅修改角色面部表情');
                basePromptEl.value = curVal;
                modal.dataset.selectedPoseName = '';
            } else {
                chip.classList.add('is-active');
                curVal = curVal.replace(/仅修改角色面部表情(?!与动作)/g, '仅修改角色面部表情与动作');
                basePromptEl.value = curVal ? `${curVal}，${pText}` : pText;
                modal.dataset.selectedPoseName = getPoseChipName(chip);
            }
            const st = getSettings();
            st.spriteBasePrompt = basePromptEl.value;
            saveSettings();
        };
        const renderCustomPosePresets = () => {
            if (!poseChipsBar || !addPoseBtn) return;
            poseChipsBar.querySelectorAll('.stge-custom-pose-chip').forEach(el => el.remove());
            const list = Array.isArray(getSettings().customSpritePosePresets) ? getSettings().customSpritePosePresets : [];
            for (const item of list) {
                if (!item?.name || !item?.pose) continue;
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'menu_button stge-bg-preset-chip stge-pose-chip stge-custom-pose-chip';
                chip.dataset.pose = item.pose;
                chip.dataset.poseName = item.name;
                chip.title = item.pose;
                const lbl = document.createElement('span');
                lbl.textContent = item.name;
                const del = document.createElement('span');
                del.textContent = '×';
                del.title = '删除此动作预设';
                del.style.cssText = 'margin-left:5px;opacity:0.65;font-weight:bold;';
                del.addEventListener('click', (ev) => {
                    ev.stopPropagation();
                    const st = getSettings();
                    if (!Array.isArray(st.customSpritePosePresets)) return;
                    st.customSpritePosePresets = st.customSpritePosePresets.filter(p => p.id !== item.id);
                    saveSettings();
                    renderCustomPosePresets();
                });
                chip.append(lbl, del);
                chip.addEventListener('click', () => togglePoseInBasePrompt(chip));
                poseChipsBar.insertBefore(chip, addPoseBtn);
            }
            syncPoseChipActive();
        };
        renderCustomPosePresets();
        if (!modal.dataset.posePresetsWired) {
            modal.dataset.posePresetsWired = '1';
            modal.querySelector('#stge-wb-toggle-add-expr')?.addEventListener('click', (e) => {
                const box = modal.querySelector('#stge-wb-add-expr-box');
                if (!box) return;
                const willShow = box.style.display === 'none';
                box.style.display = willShow ? 'flex' : 'none';
                e.currentTarget.classList.toggle('is-active', willShow);
                if (willShow) setTimeout(() => modal.querySelector('#stge-wb-new-expr-id')?.focus(), 20);
            });
            const costumeChipsBar = modal.querySelector('#stge-wb-costume-chips');
            const addCostumeBtn = modal.querySelector('#stge-wb-add-costume-preset');
            const renderCustomCostumePresets = () => {
                if (!costumeChipsBar || !addCostumeBtn) return;
                costumeChipsBar.querySelectorAll('.stge-custom-costume-chip').forEach(el => el.remove());
                const list = Array.isArray(getSettings().customSpriteCostumePresets) ? getSettings().customSpriteCostumePresets : [];
                for (const item of list) {
                    if (!item?.name) continue;
                    const chip = document.createElement('button');
                    chip.type = 'button';
                    chip.className = 'menu_button stge-bg-preset-chip stge-costume-chip stge-custom-costume-chip';
                    chip.dataset.costume = item.name;
                    const lbl = document.createElement('span');
                    lbl.textContent = item.name;
                    const del = document.createElement('span');
                    del.textContent = '×';
                    del.title = '删除此服装预设';
                    del.style.cssText = 'margin-left:5px;opacity:0.65;font-weight:bold;';
                    del.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        const st = getSettings();
                        if (!Array.isArray(st.customSpriteCostumePresets)) return;
                        st.customSpriteCostumePresets = st.customSpriteCostumePresets.filter(p => p.id !== item.id);
                        saveSettings();
                        renderCustomCostumePresets();
                    });
                    chip.append(lbl, del);
                    chip.addEventListener('click', () => {
                        const cur = sanitizeCostumeName(modal.dataset.selectedCostume);
                        modal.dataset.selectedCostume = (cur && cur === item.name) ? '' : item.name;
                        syncCostumeUI(modal);
                    });
                    costumeChipsBar.insertBefore(chip, addCostumeBtn);
                }
                syncCostumeUI(modal);
            };
            renderCustomCostumePresets();
            addCostumeBtn?.addEventListener('click', async () => {
                const rawName = Popup?.show?.input
                    ? await Popup.show.input('新建服装预设', '请输入服装名称（例如：女仆装、和服）：', '')
                    : window.prompt('请输入服装名称（例如：女仆装、和服）：', '');
                const costumeName = sanitizeCostumeName(rawName);
                if (!costumeName) return;
                const st = getSettings();
                if (!Array.isArray(st.customSpriteCostumePresets)) st.customSpriteCostumePresets = [];
                if (!st.customSpriteCostumePresets.some(p => p.name === costumeName)) {
                    st.customSpriteCostumePresets.push({ id: `costume_${Date.now().toString(36)}`, name: costumeName });
                    saveSettings();
                }
                renderCustomCostumePresets();
                window.toastr?.success(`已保存服装预设: ${costumeName}`, 'ST Galgame Engine');
            });
            poseChipsBar?.querySelectorAll('.stge-pose-chip[data-pose]:not(.stge-custom-pose-chip)').forEach((chip) => {
                chip.addEventListener('click', () => togglePoseInBasePrompt(chip));
            });
            basePromptEl?.addEventListener('input', syncPoseChipActive);
            const addPoseBox = modal.querySelector('#stge-wb-add-pose-box');
            const newPoseNameEl = modal.querySelector('#stge-wb-new-pose-name');
            const newPoseDescEl = modal.querySelector('#stge-wb-new-pose-desc');
            const savePosePresetBtn = modal.querySelector('#stge-wb-save-pose-preset');
            const cancelPosePresetBtn = modal.querySelector('#stge-wb-cancel-pose-preset');
            const closeAddPoseBox = () => {
                if (addPoseBox) addPoseBox.style.display = 'none';
                addPoseBtn?.classList.remove('is-active');
                if (newPoseNameEl) newPoseNameEl.value = '';
                if (newPoseDescEl) newPoseDescEl.value = '';
            };
            const submitNewPosePreset = () => {
                const name = String(newPoseNameEl?.value || '').trim();
                const poseDesc = String(newPoseDescEl?.value || '').trim();
                if (!name || !poseDesc) {
                    window.toastr?.warning('请同时填写预设名称和动作描述', 'ST Galgame Engine');
                    return;
                }
                const st = getSettings();
                if (!Array.isArray(st.customSpritePosePresets)) st.customSpritePosePresets = [];
                const existing = st.customSpritePosePresets.find(p => p.name === name);
                if (existing) existing.pose = poseDesc;
                else st.customSpritePosePresets.push({ id: `pose_${Date.now().toString(36)}`, name, pose: poseDesc });
                saveSettings();
                renderCustomPosePresets();
                closeAddPoseBox();
                window.toastr?.success(`已保存动作预设: ${name}`, 'ST Galgame Engine');
            };
            addPoseBtn?.addEventListener('click', () => {
                if (!addPoseBox) return;
                const willShow = addPoseBox.style.display === 'none';
                addPoseBox.style.display = willShow ? 'flex' : 'none';
                addPoseBtn.classList.toggle('is-active', willShow);
                if (willShow) setTimeout(() => newPoseNameEl?.focus(), 20);
            });
            savePosePresetBtn?.addEventListener('click', submitNewPosePreset);
            cancelPosePresetBtn?.addEventListener('click', closeAddPoseBox);
            [newPoseNameEl, newPoseDescEl].forEach((inp) => {
                inp?.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') { e.preventDefault(); submitNewPosePreset(); }
                    else if (e.key === 'Escape') { e.preventDefault(); closeAddPoseBox(); }
                });
            });
        }
        syncCostumeUI(modal);
        setVal('#stge-wb-bg-mode', s.bgRemover?.mode || 'chromakey');
        const extRow = modal.querySelector('#stge-wb-bg-ext-row');
        if (extRow) extRow.style.display = (s.bgRemover?.mode || 'chromakey') === 'external' ? '' : 'none';
        syncKeyColorUI(modal, s.bgRemover?.keyColor || 'transparent', { updatePrompt: true, persist: false });
        setVal('#stge-wb-bg-tol', s.bgRemover?.tolerance ?? 42);
        setVal('#stge-wb-bg-feather', s.bgRemover?.feather ?? 14);
        setVal('#stge-wb-bg-ext-url', s.bgRemover?.externalUrl || '');
        setVal('#stge-wb-bg-ext-key', s.bgRemover?.externalApiKey || '');

        setChk('#stge-wb-cg-enabled', s.cg?.enabled);
        setVal('#stge-wb-cg-mode', s.cg?.mode || 'auto');
        setVal('#stge-wb-cg-cd', s.cg?.cooldownSeconds ?? 45);
        const getCgPreviewText = () => {
            const styleVal = modal.querySelector('#stge-wb-cg-style')?.value.trim() || '';
            const tplVal = modal.querySelector('#stge-wb-cg-prompt-template')?.value ?? DEFAULT_CG_PROMPT_TEMPLATE;
            return buildCgPrompt({
                template: tplVal,
                style: styleVal,
                chars: ['角色A', '角色B'],
                bgRefUrl: '/backgrounds/example.jpg',
                bgTag: 'school_rooftop',
                desc: '夕阳下两人在天台并肩站立，微风吹动发丝',
            });
        };
        const openCgPromptPreviewModal = () => {
            let dlg = document.getElementById('stge-cg-prompt-preview-modal');
            if (!dlg) {
                dlg = document.createElement('dialog');
                dlg.id = 'stge-cg-prompt-preview-modal';
                dlg.className = 'stge-wb-dialog';
                dlg.innerHTML = `
                    <div class="stge-wb-window" style="width:min(680px,92vw);height:auto;max-height:80vh;">
                        <div class="stge-wb-header">
                            <div class="stge-wb-title"><i class="fa-solid fa-eye"></i> 剧情 CG 完整提示词预览（示例）</div>
                            <div style="margin-left:auto;display:flex;align-items:center;gap:6px;flex-shrink:0;">
                                <button type="button" class="menu_button" id="stge-cg-preview-copy" style="width:auto;white-space:nowrap;display:inline-flex;align-items:center;gap:5px;padding:4px 10px;margin:0;" title="复制到剪贴板"><i class="fa-solid fa-copy"></i><span>复制</span></button>
                                <button type="button" class="menu_button stge-wb-close" id="stge-cg-preview-close" style="margin-left:0 !important;" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                            </div>
                        </div>
                        <div class="stge-wb-body" style="padding:12px 14px;display:flex;flex-direction:column;gap:8px;">
                            <div class="stge-hint" style="margin:0;">以下为使用示例角色、背景标签与画面描述拼接后的最终生图提示词：</div>
                            <textarea id="stge-cg-preview-modal-text" class="text_pole" readonly rows="8" style="width:100%;font-size:0.9em;line-height:1.5;resize:vertical;"></textarea>
                        </div>
                    </div>
                `;
                bindBackdropClose(dlg);
                dlg.querySelector('#stge-cg-preview-close')?.addEventListener('click', () => closeModalDialog(dlg));
                dlg.querySelector('#stge-cg-preview-copy')?.addEventListener('click', async () => {
                    const text = dlg.querySelector('#stge-cg-preview-modal-text')?.value || '';
                    try {
                        await navigator.clipboard.writeText(text);
                        window.toastr?.success('已复制到剪贴板', 'ST Galgame Engine');
                    } catch {
                        window.toastr?.warning('复制失败，请手动选中复制', 'ST Galgame Engine');
                    }
                });
                document.body.appendChild(dlg);
            }
            const textEl = dlg.querySelector('#stge-cg-preview-modal-text');
            if (textEl) textEl.value = getCgPreviewText();
            openModalDialog(dlg);
        };
        setVal('#stge-wb-cg-style', s.cg?.stylePrompt ?? '');
        setVal('#stge-wb-cg-prompt-template', s.cg?.promptTemplate ?? DEFAULT_CG_PROMPT_TEMPLATE);
        if (!modal.dataset.cgTplWired) {
            modal.dataset.cgTplWired = '1';
            modal.querySelector('#stge-wb-cg-reset-tpl')?.addEventListener('click', () => {
                setVal('#stge-wb-cg-prompt-template', DEFAULT_CG_PROMPT_TEMPLATE);
                modal.querySelector('#stge-wb-cg-prompt-template')?.dispatchEvent(new Event('change', { bubbles: true }));
            });
            modal.querySelector('#stge-wb-cg-preview-prompt-btn')?.addEventListener('click', openCgPromptPreviewModal);
        }
        setVal('#stge-wb-cg-img-provider', s.cgImageApi?.provider || 'openai_edit');
        setVal('#stge-wb-cg-oai-base', s.cgImageApi?.openai?.baseUrl || '');
        setVal('#stge-wb-cg-oai-model', s.cgImageApi?.openai?.model || '');
        setVal('#stge-wb-cg-oai-key', s.cgImageApi?.openai?.apiKey || '');
        setVal('#stge-wb-cg-gem-model', s.cgImageApi?.gemini?.model || '');
        setVal('#stge-wb-cg-gem-key', s.cgImageApi?.gemini?.apiKey || '');
        setVal('#stge-wb-cg-sd-url', s.cgImageApi?.sdWebui?.baseUrl || '');
        setVal('#stge-wb-cg-comfy-url', s.cgImageApi?.comfyui?.baseUrl || '');
        setVal('#stge-wb-cg-comfy-wf', s.cgImageApi?.comfyui?.workflowJson || '');
        syncProviderFields(modal);

        renderDirectiveToggles(modal);
        setVal('#stge-wb-choice-send-mode', s.choiceSendMode || 'auto');
        setChk('#stge-wb-inject-prompt', s.injectPrompt);
        setChk('#stge-wb-fuzzy-tag-match', s.fuzzyTagMatch !== false);
        setChk('#stge-wb-omit-bg-tags', typeof s.omitPromptBgTags === 'boolean' ? s.omitPromptBgTags : Boolean(s.omitPromptResourceTags));
        setChk('#stge-wb-omit-audio-tags', typeof s.omitPromptAudioTags === 'boolean' ? s.omitPromptAudioTags : Boolean(s.omitPromptResourceTags));
        setChk('#stge-wb-omit-prompt-exprs', Boolean(s.omitPromptExpressions));
        const curPos = (s.injectPosition === 'before_chat' || s.injectPosition === 'system_top') ? s.injectPosition : 'in_chat';
        setVal('#stge-wb-inject-position', curPos);
        const curRole = (s.injectRole === 'user' || s.injectRole === 'assistant') ? s.injectRole : 'system';
        setVal('#stge-wb-inject-role', curRole);
        setVal('#stge-wb-inject-depth', String(Math.max(0, Math.floor(Number(s.injectDepth ?? 1) || 0))));
        const depthWrap = modal.querySelector('#stge-wb-inject-depth-wrap');
        if (depthWrap) depthWrap.style.display = curPos === 'in_chat' ? '' : 'none';
        const posSel = modal.querySelector('#stge-wb-inject-position');
        if (posSel && !posSel.dataset.stgeBound) {
            posSel.dataset.stgeBound = '1';
            posSel.addEventListener('change', () => {
                const dw = modal.querySelector('#stge-wb-inject-depth-wrap');
                if (dw) dw.style.display = posSel.value === 'in_chat' ? '' : 'none';
            });
        }
        setChk('#stge-wb-inject-stage-state', s.injectStageState !== false);
        const curStagePos = (s.stageStatePosition === 'in_chat' || s.stageStatePosition === 'before_chat' || s.stageStatePosition === 'system_top') ? s.stageStatePosition : 'follow';
        setVal('#stge-wb-stage-position', curStagePos);
        const curStageRole = (s.stageStateRole === 'user' || s.stageStateRole === 'assistant') ? s.stageStateRole : 'system';
        setVal('#stge-wb-stage-role', curStageRole);
        setVal('#stge-wb-stage-depth', String(Math.max(0, Math.floor(Number(s.stageStateDepth ?? 1) || 0))));
        const syncStageVis = (val) => {
            const sdw = modal.querySelector('#stge-wb-stage-depth-wrap');
            const srw = modal.querySelector('#stge-wb-stage-role-wrap');
            if (sdw) sdw.style.display = val === 'in_chat' ? '' : 'none';
            if (srw) srw.style.display = val === 'follow' ? 'none' : '';
        };
        syncStageVis(curStagePos);
        const stagePosSel = modal.querySelector('#stge-wb-stage-position');
        if (stagePosSel && !stagePosSel.dataset.stgeBound) {
            stagePosSel.dataset.stgeBound = '1';
            stagePosSel.addEventListener('change', () => syncStageVis(stagePosSel.value));
        }
        setChk('#stge-wb-choice-nudge-enabled', s.choiceNudgeEnabled !== false);
        setVal('#stge-wb-choice-nudge-soft', String(Math.max(0, Math.floor(Number(s.choiceNudgeSoftThreshold ?? 2) || 0))));
        setVal('#stge-wb-choice-nudge-hard', String(Math.max(0, Math.floor(Number(s.choiceNudgeHardThreshold ?? 3) || 0))));
        const curCnPos = (s.choiceNudgePosition === 'before_chat' || s.choiceNudgePosition === 'system_top') ? s.choiceNudgePosition : 'in_chat';
        setVal('#stge-wb-choice-nudge-position', curCnPos);
        const curCnRole = (s.choiceNudgeRole === 'user' || s.choiceNudgeRole === 'assistant') ? s.choiceNudgeRole : 'system';
        setVal('#stge-wb-choice-nudge-role', curCnRole);
        setVal('#stge-wb-choice-nudge-depth', String(Math.max(0, Math.floor(Number(s.choiceNudgeDepth ?? 0) || 0))));
        const syncCnVis = (val) => {
            const dw = modal.querySelector('#stge-wb-choice-nudge-depth-wrap');
            if (dw) dw.style.display = val === 'in_chat' ? '' : 'none';
        };
        syncCnVis(curCnPos);
        const cnPosSel = modal.querySelector('#stge-wb-choice-nudge-position');
        if (cnPosSel && !cnPosSel.dataset.stgeBound) {
            cnPosSel.dataset.stgeBound = '1';
            cnPosSel.addEventListener('change', () => syncCnVis(cnPosSel.value));
        }
        const initScope = getChatScopeInfo(runtime?.tavernBridge?.getContext?.());
        const initScEntry = initScope.key !== 'global' ? s.scopedConfigs?.[initScope.key] : null;
        const hasScopedPrompt = Boolean(initScEntry?.promptTemplates);
        const availPromptScopes = new Set((runtime.resourceEditors?.scopeHelper?.getAvailableScopes?.() || []).map(sc => sc.key));
        const initPromptScope = (s.workbenchPromptScope && availPromptScopes.has(s.workbenchPromptScope))
            ? s.workbenchPromptScope
            : (hasScopedPrompt ? initScope.key : 'global');
        modal._loadPromptScopeFields?.(initPromptScope);
        renderWorkbenchExprChecklist(modal, false);
        renderAlbumGrid(modal);
        runtime.stageManagerPanel?.refresh(modal);
        runtime.directivesPanel?.refresh(modal);
        if (initialTab) {
            const targetTab = modal.querySelector(`.stge-wb-tab[data-tab="${initialTab}"]`);
            if (targetTab) targetTab.click();
        }
    } catch (err) {
        console.error('[ST-Galgame-Engine] openWorkbench error:', err);
    }
    openModalDialog(modal);
}

    async function ensureWorkbenchModal() {
        await mountWorkbenchIfNeeded();
        return document.getElementById('stge-workbench-modal');
    }

    async function setRefImageFromDataUrl(dataUrl) {
        const modal = await ensureWorkbenchModal();
        setWorkbenchRefImage(modal, dataUrl);
    }

    async function addSpriteToPreview({ dataUrl, blob, spriteNameHint, status = '搜图导入' } = {}) {
        const modal = await ensureWorkbenchModal();
        const pngBlob = await convertFileToPngBlob(blob, dataUrl);
        const rawLabel = modal.querySelector('#stge-wb-manual-expr')?.value?.trim() || 'neutral';
        const label = rawLabel.replace(/[\\/:*?"<>|\s]+/g, '_') || 'neutral';
        const spriteName = `${label}_${spriteNameHint || Date.now().toString(36)}`;
        runtime.workbenchState.results.set(spriteName, {
            label,
            spriteName,
            rawDataUrl: dataUrl,
            rawBlob: pngBlob,
            processedDataUrl: null,
            processedBlob: null,
            status,
        });
        renderWorkbenchResults(modal);
        modal._setSpriteBottomView?.('preview');
    }

    async function setBgRefImageUrl(url, tag = '') {
        const modal = await ensureWorkbenchModal();
        runtime.resourceEditors?.setBgRefImage?.(modal, url, tag);
    }

    async function addBgMapping(tag, url) {
        const modal = document.getElementById('stge-workbench-modal');
        runtime.resourceEditors?.addBgMapping?.(modal, tag, url);
    }

    async function ensureMounted() {
        return await ensureWorkbenchModal();
    }

    function renderSpriteResults() {
        const modal = document.getElementById('stge-workbench-modal');
        if (modal) renderWorkbenchResults(modal);
    }

    function setSpriteBottomView(view) {
        const modal = document.getElementById('stge-workbench-modal');
        modal?._setSpriteBottomView?.(view);
    }

    function setSpriteTargetFolder(folder) {
        const modal = document.getElementById('stge-workbench-modal');
        const val = String(folder || '').trim();
        if (!modal || !val) return;
        modal.dataset.baseCharFolder = val;
        const inp = modal.querySelector('#stge-wb-char-folder');
        if (inp) inp.value = val;
        const sel = modal.querySelector('#stge-wb-char-select');
        if (sel && [...sel.options].some(o => o.value === val)) sel.value = val;
    }

    return {
        openWorkbench,
        ensureMounted,
        setRefImageFromDataUrl,
        addSpriteToPreview,
        setBgRefImageUrl,
        addBgMapping,
        renderSpriteResults,
        setSpriteBottomView,
        setSpriteTargetFolder,
        allocateSpriteSlot: allocateUniqueResultSlot,
        buildSpritePrompt: buildSpriteFullPrompt,
        sanitizeExprName,
    };
}

