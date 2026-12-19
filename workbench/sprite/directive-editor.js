import { DIRECTIVE_TOGGLE_DEFS, DEFAULT_ENABLED_DIRECTIVES } from '../../core/constants.js';
import { DIRECTIVE_SPEC_MAP } from '../../core/prompt-injector.js';
import { resolveScopedCustomDirectives, DIRECTIVE_CATEGORY_LABELS } from '../../core/directive-registry.js';
import { escapeHtml } from '../../core/utils.js';
import { openModalDialog, closeModalDialog, bindBackdropClose } from '../../ui/floor-controls.js';

export function createDirectiveEditor({ getSettings, saveSettings }) {
function openDirectiveEditorModal(dirKey, onUpdated = null) {
    const def = DIRECTIVE_TOGGLE_DEFS.find(d => d.key === dirKey);
    const defaultSpec = dirKey === 'slide'
        ? '@show(..., fade/slide_left/slide_right) / @hide(..., fade/slide_left/slide_right)（此项通过 {{slide_param}} 自动拼入 @show / @hide 规则中）'
        : (DIRECTIVE_SPEC_MAP[dirKey] || '');
    const isReadonlyMeta = dirKey === 'slide';

    let dialog = document.getElementById('stge-directive-editor-modal');
    if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'stge-directive-editor-modal';
        dialog.className = 'stge-wb-dialog';
        dialog.innerHTML = `
            <div class="stge-wb-window" style="width:min(560px,92vw);height:auto;max-height:80vh;">
                <div class="stge-wb-header">
                    <div class="stge-wb-title" id="stge-dir-ed-title"></div>
                    <button type="button" class="menu_button stge-wb-close" id="stge-dir-ed-close"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="stge-wb-body" style="padding:14px 16px;display:flex;flex-direction:column;gap:10px;">
                    <div class="stge-hint" id="stge-dir-ed-hint" style="margin:0;"></div>
                    <textarea id="stge-dir-ed-text" class="text_pole" rows="4" style="font-family:monospace;font-size:0.86em;width:100%;box-sizing:border-box;"></textarea>
                    <div class="stge-row-gap" style="justify-content:flex-end;">
                        <button type="button" class="menu_button" id="stge-dir-ed-reset"><i class="fa-solid fa-rotate-left"></i> 恢复默认</button>
                        <button type="button" class="menu_button" id="stge-dir-ed-save"><i class="fa-solid fa-check"></i> 保存修改</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(dialog);
        bindBackdropClose(dialog);
        dialog.querySelector('#stge-dir-ed-close').addEventListener('click', () => closeModalDialog(dialog));
    }

    const s = getSettings();
    const curOverride = typeof s.directivePromptOverrides?.[dirKey] === 'string'
        ? s.directivePromptOverrides[dirKey].trim()
        : '';

    dialog.querySelector('#stge-dir-ed-title').textContent = `指令提示词 · ${def?.label || dirKey}`;
    dialog.querySelector('#stge-dir-ed-hint').textContent = isReadonlyMeta
        ? '该开关控制 @show / @hide 的滑入滑出参数注入（如需修改句式，请直接编辑主模板）。'
        : `分组：${DIRECTIVE_CATEGORY_LABELS[def?.category] || '演出指令'} · 可直接修改注入给 AI 的该条规则文本`;

    const textEl = dialog.querySelector('#stge-dir-ed-text');
    const saveBtn = dialog.querySelector('#stge-dir-ed-save');
    const resetBtn = dialog.querySelector('#stge-dir-ed-reset');
    textEl.value = curOverride || defaultSpec;
    textEl.readOnly = isReadonlyMeta;
    saveBtn.style.display = isReadonlyMeta ? 'none' : '';
    resetBtn.style.display = isReadonlyMeta ? 'none' : '';

    saveBtn.onclick = () => {
        const cur = getSettings();
        cur.directivePromptOverrides = cur.directivePromptOverrides || {};
        const val = textEl.value.trim();
        if (!val || val === defaultSpec) {
            delete cur.directivePromptOverrides[dirKey];
        } else {
            cur.directivePromptOverrides[dirKey] = val;
        }
        saveSettings();
        onUpdated?.();
        closeModalDialog(dialog);
        window.toastr?.success(`已保存 ${def?.label || dirKey} 提示词`, 'ST Galgame Engine');
    };

    resetBtn.onclick = () => {
        const cur = getSettings();
        if (cur.directivePromptOverrides) {
            delete cur.directivePromptOverrides[dirKey];
        }
        textEl.value = defaultSpec;
        saveSettings();
        onUpdated?.();
    };

    openModalDialog(dialog);
    if (!isReadonlyMeta) textEl.focus();
}

function renderDirectiveToggles(modal) {
    const box = modal?.querySelector('#stge-wb-directive-toggles');
    if (!box) return;
    const s = getSettings();
    const active = { ...DEFAULT_ENABLED_DIRECTIVES, ...(s.enabledDirectives || {}) };
    const toggleKeys = Object.keys(DIRECTIVE_SPEC_MAP);
    const enabledBuiltin = toggleKeys.filter(k => active[k] !== false).length;
    const ctx = typeof window.SillyTavern?.getContext === 'function' ? window.SillyTavern.getContext() : {};
    const customList = resolveScopedCustomDirectives(s, ctx);
    const enabledCustom = customList.filter(d => d.injectToPrompt).length;

    box.innerHTML = `
        <div class="stge-dir-prompt-bridge">
            <span class="stge-hint" style="margin:0;">
                当前已注入 <strong>${enabledBuiltin}/${toggleKeys.length}</strong> 条内置演出指令${enabledCustom > 0 ? ` + <strong>${enabledCustom}</strong> 条自定义指令` : ''}。
            </span>
            <button type="button" class="menu_button stge-goto-directives-btn"><i class="fa-solid fa-terminal"></i> 前往指令库</button>
        </div>
    `;
    box.querySelector('.stge-goto-directives-btn')?.addEventListener('click', () => {
        modal.querySelector('.stge-wb-tab[data-tab="directives"]')?.click();
    });
}

    return { openDirectiveEditorModal, renderDirectiveToggles };
}
