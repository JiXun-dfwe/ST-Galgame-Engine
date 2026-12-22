import { WORKBENCH_CORE_EXPRESSIONS } from '../../core/constants.js';
import { escapeHtml } from '../../core/utils.js';
import { generateWithReference } from '../image-api-adapter.js';
import { removeBackground } from '../bg-remover.js';
import { openImageLightbox } from '../../ui/modal.js';
import { Popup } from '../../../../../popup.js';

export function createExprAndResults({
    getSettings,
    saveSettings,
    runtime,
    normalizeHexColor,
    syncEmoMacroUI,
    buildSpriteFullPrompt,
    registerCostumeFolderIfNeeded,
}) {
function sanitizeExprName(raw) {
    return String(raw || '').trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '');
}

function getAllWorkbenchExpressions() {
    const s = getSettings();
    const custom = Array.isArray(s.customExpressions) ? s.customExpressions : [];
    const overrides = s.expressionPromptOverrides || {};
    const nameOverrides = s.expressionNameOverrides || {};
    return [
        ...WORKBENCH_CORE_EXPRESSIONS.map(e => {
            const displayName = nameOverrides[e.id] || e.id;
            const hasPromptOverride = Object.prototype.hasOwnProperty.call(overrides, e.id);
            const promptVal = overrides[e.id] ?? e.prompt;
            const hasNameOverride = Object.prototype.hasOwnProperty.call(nameOverrides, e.id);
            return {
                ...e,
                baseKey: e.id,
                id: displayName,
                label: displayName,
                defaultPrompt: e.prompt,
                prompt: promptVal,
                overridden: hasPromptOverride || hasNameOverride,
                custom: false,
            };
        }),
        ...custom.map(e => ({
            ...e,
            baseKey: e.id,
            label: e.id,
            defaultPrompt: e.prompt,
            prompt: overrides[e.id] ?? e.prompt,
            overridden: Object.prototype.hasOwnProperty.call(overrides, e.id),
            custom: true,
        })),
    ];
}

function renderWorkbenchExprChecklist(modal, preserveChecked = true, forceCheckIds = [], renameMap = null) {
    const checklist = modal.querySelector('#stge-wb-expr-checklist');
    if (!checklist) return;
    const s = getSettings();
    const all = getAllWorkbenchExpressions();
    const hasDomInputs = checklist.querySelectorAll('input[type="checkbox"]').length > 0;
    const rawSavedList = Array.isArray(s.selectedWorkbenchExpressions)
        ? s.selectedWorkbenchExpressions
        : ['平静', '开心', '害羞', '惊讶', '生气', '悲伤'];
    const normalizeSavedId = (val) => {
        const coreMatch = all.find(e => !e.custom && e.baseKey === val);
        return coreMatch ? coreMatch.id : val;
    };
    const prevChecked = (preserveChecked && hasDomInputs)
        ? new Set([...checklist.querySelectorAll('input:checked')].map(i => (renameMap && renameMap[i.value]) || i.value))
        : new Set(rawSavedList.map(normalizeSavedId));
    for (const id of forceCheckIds) prevChecked.add(id);
    if (forceCheckIds.length > 0 || renameMap) {
        s.selectedWorkbenchExpressions = [...prevChecked];
        saveSettings();
    }    checklist.innerHTML = all.map(exp => `
        <label class="stge-expr-check" title="${escapeHtml(exp.prompt || exp.id)}">
            <span class="stge-expr-check-main">
                <input type="checkbox" value="${escapeHtml(exp.id)}" ${prevChecked.has(exp.id) ? 'checked' : ''} />
                <span>${escapeHtml(exp.id)}</span>
            </span>
            <span class="stge-expr-actions">
                <button type="button" class="stge-expr-edit ${exp.overridden ? 'is-edited' : ''}" data-edit-expr="${escapeHtml(exp.baseKey)}" title="编辑名称与生图提示词"><i class="fa-solid fa-pen"></i></button>
                ${exp.custom ? `<button type="button" class="stge-expr-del" data-del-expr="${escapeHtml(exp.baseKey)}" title="删除此自定义表情">×</button>` : ''}
            </span>
        </label>
    `).join('');

    checklist.querySelectorAll('input[type="checkbox"]').forEach((chk) => {
        chk.addEventListener('change', () => {
            const st = getSettings();
            st.selectedWorkbenchExpressions = [...checklist.querySelectorAll('input:checked')].map(i => i.value);
            saveSettings();
            syncEmoMacroUI(modal);
        });
    });

    const datalist = modal.querySelector('#stge-wb-expr-datalist');
    if (datalist) {
        datalist.innerHTML = all.map(exp => `<option value="${escapeHtml(exp.id)}">${escapeHtml(exp.id)}</option>`).join('');
    }

    checklist.querySelectorAll('[data-edit-expr]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const baseKey = btn.getAttribute('data-edit-expr');
            const exp = getAllWorkbenchExpressions().find(item => item.baseKey === baseKey);
            const editor = modal.querySelector('#stge-wb-expr-editor');
            const idEl = modal.querySelector('#stge-wb-edit-expr-id');
            const nameEl = modal.querySelector('#stge-wb-edit-expr-name');
            const inputEl = modal.querySelector('#stge-wb-edit-expr-prompt');
            const resetBtn = modal.querySelector('#stge-wb-reset-expr-prompt');
            if (!exp || !editor || !idEl || !inputEl) return;
            editor.dataset.exprKey = exp.baseKey;
            editor.dataset.exprId = exp.id;
            idEl.textContent = exp.id;
            if (nameEl) nameEl.value = exp.id;
            inputEl.value = exp.prompt || '';
            if (resetBtn) resetBtn.style.display = exp.custom ? 'none' : '';
            editor.style.display = 'flex';
            (nameEl || inputEl).focus();
        });
    });

    checklist.querySelectorAll('[data-del-expr]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const targetId = btn.getAttribute('data-del-expr');
            const s = getSettings();
            s.customExpressions = (s.customExpressions || []).filter(item => item.id !== targetId);
            saveSettings();
            renderWorkbenchExprChecklist(modal, true);
            syncEmoMacroUI(modal);
        });
    });
}

function setWorkbenchRefImage(modal, dataUrl) {
    runtime.workbenchState.refImageDataUrl = dataUrl;
    const img = modal.querySelector('#stge-wb-ref-preview');
    const ph = modal.querySelector('#stge-wb-ref-placeholder');
    img.src = dataUrl;
    img.style.display = '';
    ph.style.display = 'none';
}

function clearWorkbenchRefImage(modal) {
    runtime.workbenchState.refImageDataUrl = null;
    const img = modal.querySelector('#stge-wb-ref-preview');
    const ph = modal.querySelector('#stge-wb-ref-placeholder');
    const fileInput = modal.querySelector('#stge-wb-ref-file');
    if (img) { img.removeAttribute('src'); img.style.display = 'none'; }
    if (ph) ph.style.display = '';
    if (fileInput) fileInput.value = '';
}

function allocateUniqueResultSlot(baseLabel) {
    const results = runtime.workbenchState.results;
    const hasName = (cand) => {
        if (results.has(cand)) return true;
        for (const it of results.values()) {
            if ((it?.spriteName || '') === cand) return true;
        }
        return false;
    };
    if (!hasName(baseLabel)) {
        return { key: baseLabel, label: baseLabel, spriteName: baseLabel };
    }
    let idx = 2;
    while (hasName(`${baseLabel}_${idx}`)) {
        idx++;
    }
    const cand = `${baseLabel}_${idx}`;
    return { key: cand, label: baseLabel, spriteName: cand };
}

function compactResultSlots(targetLabel) {
    if (!targetLabel) return;
    const escaped = targetLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const numberedRe = new RegExp(`^${escaped}_\\d+$`);
    const results = runtime.workbenchState.results;

    let seq = 0;
    const rebuilt = new Map();
    for (const [k, item] of results.entries()) {
        const lbl = item?.label || k;
        const spName = item?.spriteName || k;
        if (lbl === targetLabel && (spName === targetLabel || numberedRe.test(spName))) {
            seq++;
            const nextName = seq === 1 ? targetLabel : `${targetLabel}_${seq}`;
            rebuilt.set(nextName, { ...item, label: targetLabel, spriteName: nextName });
        } else {
            rebuilt.set(k, item);
        }
    }
    runtime.workbenchState.results = rebuilt;
}

async function generateSingleSpriteExpr(modal, targetKey) {
    const expDef = getAllWorkbenchExpressions().find(e => e.id === targetKey);
    const poseName = sanitizeExprName(modal.dataset.selectedPoseName || '');
    const slotBase = poseName ? `${targetKey}_${poseName}` : targetKey;
    const slot = allocateUniqueResultSlot(slotBase);

    const basePrompt = modal.querySelector('#stge-wb-base-prompt').value.trim();
    const exprPrompt = expDef ? expDef.prompt : `${targetKey} expression`;
    const fullPrompt = buildSpriteFullPrompt(basePrompt, exprPrompt);
    const refImages = runtime.workbenchState.refImageDataUrl ? [runtime.workbenchState.refImageDataUrl] : [];

    runtime.workbenchState.results.set(slot.key, {
        label: slot.label,
        spriteName: slot.spriteName,
        rawDataUrl: null,
        processedDataUrl: null,
        processedBlob: null,
        status: '生成中...',
    });
    renderWorkbenchResults(modal);

    try {
        const res = await generateWithReference({
            refImages, prompt: fullPrompt, aspectRatio: '2:3', imageApiConfig: getSettings().imageApi,
        });
        runtime.workbenchState.results.set(slot.key, {
            label: slot.label,
            spriteName: slot.spriteName,
            rawDataUrl: res.dataUrl,
            processedDataUrl: null,
            processedBlob: null,
            status: '完成',
        });
    } catch (err) {
        runtime.workbenchState.results.set(slot.key, {
            label: slot.label,
            spriteName: slot.spriteName,
            rawDataUrl: null,
            processedDataUrl: null,
            processedBlob: null,
            status: `失败: ${err.message}`,
        });
    }
    renderWorkbenchResults(modal);
}

async function runBgRemoveForExpr(modal, exprId) {
    const item = runtime.workbenchState.results.get(exprId);
    if (!item?.rawDataUrl) return;
    const bgCfg = getSettings().bgRemover || {};
    if ((bgCfg.mode || 'chromakey') !== 'external' && String(bgCfg.keyColor || 'transparent').toLowerCase() === 'transparent') {
        window.toastr?.info('当前为「透明底直出」模式，无需色键去背；如需手动抠纯色底，请先选择抠图背景色或切换外部抠图接口', 'ST Galgame Engine');
        return;
    }
    try {
        const out = await removeBackground(item.rawDataUrl, bgCfg);
        item.processedDataUrl = out.dataUrl;
        item.processedBlob = out.blob;
        item.status = '已去背';
    } catch (err) {
        item.status = `去背失败: ${err.message}`;
    }
    renderWorkbenchResults(modal);
}

async function uploadSingleSpriteExpr(modal, folder, exprId) {
    const item = runtime.workbenchState.results.get(exprId);
    if (!item) return;
    let blob = item.processedBlob || item.rawBlob;
    if (!blob && item.rawDataUrl) blob = await (await fetch(item.rawDataUrl)).blob();
    if (!blob) return;
    const label = item.label || exprId;
    const spriteName = item.spriteName || exprId;
    await runtime.tavernBridge.uploadSprite(folder, label, blob, spriteName);
    registerCostumeFolderIfNeeded(modal, folder);
    item.status = '已写入';
    renderWorkbenchResults(modal);
    modal._refreshSpriteLibrary?.({ force: true });
}

function ensurePreviewSelectState() {
    if (!(runtime.workbenchState.previewSelectedKeys instanceof Set)) {
        runtime.workbenchState.previewSelectedKeys = new Set();
    }
    if (typeof runtime.workbenchState.previewMultiSelect !== 'boolean') {
        runtime.workbenchState.previewMultiSelect = false;
    }
    return {
        multiSelect: runtime.workbenchState.previewMultiSelect,
        selectedKeys: runtime.workbenchState.previewSelectedKeys,
    };
}

function getTargetPreviewEntries() {
    const { multiSelect, selectedKeys } = ensurePreviewSelectState();
    const all = [...runtime.workbenchState.results.entries()];
    if (multiSelect && selectedKeys.size > 0) {
        return all.filter(([key]) => selectedKeys.has(key));
    }
    return all;
}

function syncPreviewMultiSelectButtons(modal) {
    const { multiSelect, selectedKeys } = ensurePreviewSelectState();
    const msBtn = modal.querySelector('#stge-wb-preview-multiselect');
    const selAllBtn = modal.querySelector('#stge-wb-preview-select-all');
    const delBtn = modal.querySelector('#stge-wb-preview-delete-selected');
    const uploadBtn = modal.querySelector('#stge-wb-upload-all');
    if (msBtn) msBtn.classList.toggle('is-active', multiSelect);
    const show = multiSelect ? '' : 'none';
    if (selAllBtn) selAllBtn.style.display = show;
    if (delBtn) delBtn.style.display = show;
    const count = selectedKeys.size;
    if (delBtn) delBtn.innerHTML = `<i class="fa-solid fa-trash-can"></i> 批量删除${count ? ` (${count})` : ''}`;
    if (uploadBtn) uploadBtn.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> 写入目录${multiSelect && count ? ` (${count})` : ''}`;
}

function renderWorkbenchResults(modal) {
    const grid = modal.querySelector('#stge-wb-results-grid');
    const countEl = modal.querySelector('#stge-wb-preview-count');
    const { multiSelect, selectedKeys } = ensurePreviewSelectState();
    for (const k of [...selectedKeys]) {
        if (!runtime.workbenchState.results.has(k)) selectedKeys.delete(k);
    }
    if (countEl) countEl.textContent = `(${runtime.workbenchState.results.size})`;
    syncPreviewMultiSelectButtons(modal);
    if (runtime.workbenchState.results.size === 0) {
        grid.innerHTML = '<div class="stge-empty">点击“批量生成”或导入本地立绘后将在此展示差分预览</div>';
        return;
    }
    grid.innerHTML = '';
    for (const [exprId, item] of runtime.workbenchState.results.entries()) {
        const isSelected = multiSelect && selectedKeys.has(exprId);
        const card = document.createElement('div');
        card.className = `stge-result-card${isSelected ? ' is-selected' : ''}`;
        const previewSrc = item.processedDataUrl || item.rawDataUrl;
        const displayTitle = item.spriteName && item.spriteName !== (item.label || exprId) ? `${item.label} (${item.spriteName})` : (item.label || exprId);
        card.innerHTML = `
            ${multiSelect ? `<label class="stge-lib-check" title="勾选此立绘"><input type="checkbox" ${isSelected ? 'checked' : ''} /></label>` : ''}
            <button type="button" class="stge-result-del" data-op="remove" title="从预览移除">×</button>
            <div class="stge-result-thumb">
                ${previewSrc ? `<img src="${escapeHtml(previewSrc)}" alt="${escapeHtml(exprId)}" class="is-zoomable" title="${multiSelect ? '点击勾选/取消勾选' : '点击放大查看'}" />` : `<span class="stge-hint">${escapeHtml(item.status)}</span>`}
            </div>
            <div class="stge-result-meta"><span>${escapeHtml(displayTitle)}</span><span>${escapeHtml(item.status)}</span></div>
            <div class="stge-result-actions">
                <button class="menu_button" data-op="ref" title="设为基准图">基准</button>
                <button class="menu_button" data-op="cut">去背</button>
                <button class="menu_button" data-op="save">写入</button>
            </div>
        `;
        if (multiSelect) {
            const cb = card.querySelector('.stge-lib-check input');
            const toggleSel = (checked) => {
                if (checked) selectedKeys.add(exprId);
                else selectedKeys.delete(exprId);
                card.classList.toggle('is-selected', checked);
                if (cb) cb.checked = checked;
                syncPreviewMultiSelectButtons(modal);
            };
            cb?.addEventListener('change', (e) => { e.stopPropagation(); toggleSel(Boolean(cb.checked)); });
            card.querySelector('.stge-result-thumb')?.addEventListener('click', () => toggleSel(!selectedKeys.has(exprId)));
        } else {
            const thumbImg = card.querySelector('.stge-result-thumb img');
            if (thumbImg && previewSrc) {
                thumbImg.addEventListener('click', () => openImageLightbox(previewSrc, displayTitle));
            }
        }
        card.querySelector('[data-op="remove"]').onclick = (e) => {
            e.stopPropagation();
            const targetLabel = item.label || exprId;
            runtime.workbenchState.results.delete(exprId);
            selectedKeys.delete(exprId);
            compactResultSlots(targetLabel);
            renderWorkbenchResults(modal);
        };
        card.querySelector('[data-op="ref"]').onclick = () => {
            const src = item.processedDataUrl || item.rawDataUrl;
            if (!src) { window.toastr?.warning('当前图片尚未就绪'); return; }
            setWorkbenchRefImage(modal, src);
            window.toastr?.success(`已将 [${displayTitle}] 设为基准图`, 'ST Galgame Engine');
        };
        card.querySelector('[data-op="cut"]').onclick = () => runBgRemoveForExpr(modal, exprId);
        card.querySelector('[data-op="save"]').onclick = async () => {
            const folder = modal.querySelector('#stge-wb-char-folder').value.trim();
            if (!folder) { window.toastr?.warning('请填写目标角色目录名'); return; }
            await uploadSingleSpriteExpr(modal, folder, exprId);
            const cur = runtime.workbenchState.results.get(exprId);
            window.toastr?.success(`已写入 ${folder}/${cur?.spriteName || exprId}.png`);
        };
        grid.appendChild(card);
    }
}

async function convertFileToPngBlob(file, dataUrl) {
    if (file?.type === 'image/png') return file;
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width;
            canvas.height = img.naturalHeight || img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            canvas.toBlob((blob) => {
                if (blob) resolve(blob);
                else reject(new Error('PNG 转换失败'));
            }, 'image/png');
        };
        img.onerror = () => reject(new Error('图片解码失败'));
        img.src = dataUrl;
    });
}


    return {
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
        syncPreviewMultiSelectButtons,
        getTargetPreviewEntries,
        convertFileToPngBlob,
    };
}
