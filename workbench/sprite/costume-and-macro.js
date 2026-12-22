import { DEFAULT_SPRITE_BASE_PROMPT } from '../../core/constants.js';

const KEY_COLOR_PROMPT_MAP = {
    'transparent': '透明背景（PNG 透明底，已完整抠图无背景）',
    '#00FF00': '纯亮绿色色键背景（#00FF00）',
    '#FF00FF': '纯品红色色键背景（#FF00FF）',
    '#0000FF': '纯蓝色色键背景（#0000FF）',
    '#FF0000': '纯红色色键背景（#FF0000）',
    '#00FFFF': '纯青色色键背景（#00FFFF）',
    '#FFFFFF': '纯白色背景（#FFFFFF）',
};

export function createCostumeAndMacro({ getSettings, saveSettings, runtime, getAllWorkbenchExpressions }) {
function normalizeHexColor(val) {
    const raw = String(val || '').trim();
    if (!raw || raw.toLowerCase() === 'transparent') return 'transparent';
    const m = raw.match(/^#?([0-9a-fA-F]{6})$/);
    return m ? `#${m[1].toUpperCase()}` : 'transparent';
}

function syncKeyColorUI(modal, hex, { updatePrompt = false, persist = false } = {}) {
    const color = normalizeHexColor(hex);
    const isTransparent = color === 'transparent';
    const presetEl = modal.querySelector('#stge-wb-key-color-preset');
    const pickerEl = modal.querySelector('#stge-wb-key-color');
    const hexEl = modal.querySelector('#stge-wb-key-color-hex');
    if (pickerEl) {
        if (!isTransparent) pickerEl.value = color.toLowerCase();
        pickerEl.style.opacity = isTransparent ? '0.35' : '';
    }
    if (hexEl) hexEl.textContent = isTransparent ? '透明' : color;
    if (presetEl) {
        presetEl.value = KEY_COLOR_PROMPT_MAP[color] ? color : 'custom';
    }
    if (persist) {
        const s = getSettings();
        s.bgRemover = s.bgRemover || {};
        s.bgRemover.keyColor = color;
        saveSettings();
    }
    if (updatePrompt) {
        const promptEl = modal.querySelector('#stge-wb-base-prompt');
        if (promptEl && promptEl.value) {
            const phrase = KEY_COLOR_PROMPT_MAP[color] || `纯色色键背景（${color}）`;
            const bgPattern = /(?:透明背景(?:[（(][^）)\n]*[)）])?|纯[^，,。；;\n]*?(?:色键)?背景[（(]#[0-9a-fA-F]{6}[)）])/;
            if (bgPattern.test(promptEl.value)) {
                promptEl.value = promptEl.value.replace(bgPattern, phrase);
            } else if (!isTransparent && /#[0-9a-fA-F]{6}/.test(promptEl.value)) {
                promptEl.value = promptEl.value.replace(/#[0-9a-fA-F]{6}/, color);
            }
            if (persist) {
                const s = getSettings();
                s.spriteBasePrompt = promptEl.value;
                saveSettings();
            }
        }
    }
}

const EMO_MACRO_RE = /\{\{\s*emo\s*\}\}/i;

function stripEmoMacro(text) {
    return String(text || '')
        .replace(/\s*[，,]\s*\{\{\s*emo\s*\}\}(?=\s*[，,]|$)/gi, '')
        .replace(/\{\{\s*emo\s*\}\}\s*[，,]\s*/gi, '')
        .replace(/\{\{\s*emo\s*\}\}/gi, '')
        .replace(/^[，,\s]+|[，,\s]+$/g, '')
        .replace(/([，,])\s*[，,]+/g, '$1');
}

function syncEmoMacroUI(modal, { persist = true } = {}) {
    const promptEl = modal.querySelector('#stge-wb-base-prompt');
    const checklist = modal.querySelector('#stge-wb-expr-checklist');
    if (!promptEl || !checklist) return;

    const checkedCount = checklist.querySelectorAll('input[type="checkbox"]:checked').length;
    const curVal = promptEl.value || '';
    const hasEmo = EMO_MACRO_RE.test(curVal);
    let nextVal = curVal;

    if (checkedCount > 0) {
        if (!hasEmo) {
            const trimmed = curVal.replace(/[，,\s]+$/, '');
            nextVal = trimmed ? `${trimmed}，{{emo}}` : '{{emo}}';
        }
    } else if (hasEmo) {
        nextVal = stripEmoMacro(curVal);
    }

    if (nextVal !== curVal) {
        promptEl.value = nextVal;
        if (persist) {
            const s = getSettings();
            s.spriteBasePrompt = nextVal;
            saveSettings();
        }
    }
}

function buildSpriteFullPrompt(basePrompt, exprPrompt) {
    const base = String(basePrompt || '').trim();
    const expr = String(exprPrompt || '').trim();
    if (!base) return expr;
    if (EMO_MACRO_RE.test(base)) {
        if (!expr) return stripEmoMacro(base);
        return base.replace(/\{\{\s*emo\s*\}\}/gi, expr);
    }
    return [base, expr].filter(Boolean).join(', ');
}

function sanitizeCostumeName(raw) {
    return String(raw || '').trim().replace(/[\\/:*?"<>|\s]+/g, '_');
}

function syncCostumeUI(modal) {
    const folderInput = modal.querySelector('#stge-wb-char-folder');
    const charSelect = modal.querySelector('#stge-wb-char-select');
    const promptEl = modal.querySelector('#stge-wb-base-prompt');
    const costume = sanitizeCostumeName(modal?.dataset?.selectedCostume);

    modal.querySelectorAll('.stge-costume-chip').forEach((chip) => {
        chip.classList.toggle('is-active', (chip.dataset.costume || '') === costume);
    });

    const baseFolder = (charSelect?.value || modal.dataset.baseCharFolder || folderInput?.value || '').trim();
    if (baseFolder && !costume && !charSelect?.value) {
        modal.dataset.baseCharFolder = baseFolder;
    }
    if (folderInput && baseFolder) {
        folderInput.value = costume ? `${baseFolder}_${costume}` : baseFolder;
    }

    if (promptEl) {
        const costumePhraseRe = /保持角色五官与发型一致，更换服装为[^，,。\n]*/;
        const curVal = promptEl.value || '';
        if (costume) {
            const nextPhrase = `保持角色五官与发型一致，更换服装为${costume}`;
            if (costumePhraseRe.test(curVal)) {
                promptEl.value = curVal.replace(costumePhraseRe, nextPhrase);
            } else if (curVal.includes('服装与发型完全相同')) {
                promptEl.value = curVal.replace('服装与发型完全相同', nextPhrase);
            } else {
                promptEl.value = curVal.trim() ? `${curVal.trim()}，${nextPhrase}` : nextPhrase;
            }
        } else if (costumePhraseRe.test(curVal)) {
            promptEl.value = curVal.replace(costumePhraseRe, '服装与发型完全相同');
        }
        const st = getSettings();
        st.spriteBasePrompt = promptEl.value;
        saveSettings();
    }
    modal._refreshSpriteLibrary?.({ force: false });
}

function registerCostumeFolderIfNeeded(modal, folder) {
    const cleanFolder = String(folder || '').trim();
    if (!cleanFolder) return;
    const costume = sanitizeCostumeName(modal?.dataset?.selectedCostume);
    const active = runtime.tavernBridge?.getActiveCharacters?.() || [];
    const baseFromDataset = (modal?.dataset?.baseCharFolder || modal?.querySelector('#stge-wb-char-select')?.value || '').trim();
    const matchedChar = active.find(c =>
        (c.folderName || c.name) === baseFromDataset ||
        cleanFolder.startsWith(`${c.name}_`) ||
        (c.folderName && cleanFolder.startsWith(`${c.folderName}_`) )
    );
    const baseName = matchedChar?.folderName || matchedChar?.name || baseFromDataset;
    const isCostumeFolder = Boolean(costume) || (baseName && cleanFolder !== baseName && cleanFolder.startsWith(`${baseName}_`));
    if (!isCostumeFolder) return;

    const ownerKey = matchedChar?.name || baseName;
    if (!ownerKey || cleanFolder === ownerKey) return;

    const s = getSettings();
    s.characterCostumes = s.characterCostumes || {};
    const list = Array.isArray(s.characterCostumes[ownerKey]) ? s.characterCostumes[ownerKey] : [];
    if (!list.includes(cleanFolder)) {
        s.characterCostumes[ownerKey] = [...list, cleanFolder];
        saveSettings();
    }
}

    return {
        normalizeHexColor,
        syncKeyColorUI,
        stripEmoMacro,
        syncEmoMacroUI,
        buildSpriteFullPrompt,
        sanitizeCostumeName,
        syncCostumeUI,
        registerCostumeFolderIfNeeded,
    };
}
