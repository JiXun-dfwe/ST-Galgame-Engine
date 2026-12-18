import { getChatScopeInfo } from '../../core/constants.js';
import { escHtml, openModalDialog, closeModalDialog, bindBackdropClose } from '../../ui/floor-controls.js';

const KIND_META = Object.freeze({
    bg: { title: '导入背景映射', field: 'bgMappings', unit: '项' },
    audio: { title: '导入音频池', field: 'audioPools', unit: '项' },
    tts: { title: '导入语音与配色绑定', field: 'voiceBindings', unit: '项' },
    directives: { title: '导入指令库配置', field: 'customDirectives', unit: '项' },
    takeover: { title: '导入接管预热模板', field: 'takeoverPrompts', unit: '项' },
    prompt: { title: '导入脚本提示词配置', field: 'promptTemplates', unit: '项' },
});

const PROMPT_TEMPLATE_KEYS = [
    'directorPromptTemplate',
    'thoughtRuleTemplate',
    'cgRulePrompt',
    'audioRuleTemplate',
    'stageStateTemplate',
    'takeoverContinuePrompt',
    'takeoverBranchPrompt',
];

const SCOPED_FIELDS = ['bgMappings', 'audioPools', 'voiceBindings', 'cgAlbum', 'customDirectives', 'enabledDirectives', 'directivePromptOverrides', 'takeoverPrompts', 'promptTemplates'];

export function createScopeHelper({ getSettings, saveSettings, tavernBridge, onReloadBg, onReloadAudio }) {
    function getCurrentChatScope() {
        return getChatScopeInfo(tavernBridge?.getContext?.());
    }

    function getAvailableScopes() {
        const cur = getCurrentChatScope();
        const scopes = [{ key: 'global', type: 'global', label: '🌐 全局默认' }];
        if (cur && cur.key !== 'global') {
            const icon = cur.type === 'group' ? '👥' : '👤';
            scopes.push({
                key: cur.key,
                type: cur.type || 'char',
                label: `${icon} 当前：${cur.label || cur.key}`,
                rawLabel: cur.label || cur.key,
            });
        }
        return scopes;
    }

    function populateScopeSelect(sel, selectedKey, { extraOptions = [] } = {}) {
        if (!sel) return 'global';
        const scopes = [...extraOptions, ...getAvailableScopes()];
        sel.innerHTML = scopes.map(sc => `<option value="${escHtml(sc.key)}">${escHtml(sc.label)}</option>`).join('');
        const nextKey = scopes.some(sc => sc.key === selectedKey) ? selectedKey : (scopes[0]?.key || 'global');
        sel.value = nextKey;
        return nextKey;
    }

    function readPromptTemplates(settings, entry) {
        if (settings) {
            return {
                directorPromptTemplate: settings.directorPromptTemplate || '',
                thoughtRuleTemplate: settings.thoughtRuleTemplate || '',
                cgRulePrompt: settings.cg?.rulePrompt || '',
                audioRuleTemplate: settings.audioRuleTemplate || '',
                stageStateTemplate: settings.stageStateTemplate || '',
                takeoverContinuePrompt: settings.takeoverContinuePrompt || '',
                takeoverBranchPrompt: settings.takeoverBranchPrompt || '',
            };
        }
        const pt = entry?.promptTemplates || {};
        const legacy = entry?.takeoverPrompts || {};
        return {
            directorPromptTemplate: pt.directorPromptTemplate || '',
            thoughtRuleTemplate: pt.thoughtRuleTemplate || '',
            cgRulePrompt: pt.cgRulePrompt || '',
            audioRuleTemplate: pt.audioRuleTemplate || '',
            stageStateTemplate: pt.stageStateTemplate || '',
            takeoverContinuePrompt: pt.takeoverContinuePrompt ?? legacy.continuePrompt ?? '',
            takeoverBranchPrompt: pt.takeoverBranchPrompt ?? legacy.branchPrompt ?? '',
        };
    }

    function countKindInEntry(targetKind, entry, isGlobal = false, settings = null) {
        if (targetKind === 'bg') {
            const map = isGlobal ? settings?.bgMappings : entry?.bgMappings;
            return map && typeof map === 'object' ? Object.keys(map).length : 0;
        }
        if (targetKind === 'audio') {
            const pools = isGlobal ? settings?.audioPools : entry?.audioPools;
            if (!pools || typeof pools !== 'object') return 0;
            let n = 0;
            for (const ch of ['bgm', 'amb', 'sfx']) n += Object.keys(pools[ch] || {}).length;
            return n;
        }
        if (targetKind === 'tts') {
            const vb = isGlobal ? settings?.tts?.voiceBindings : entry?.voiceBindings;
            return vb && typeof vb === 'object' ? Object.keys(vb).length : 0;
        }
        if (targetKind === 'directives') {
            const arr = isGlobal ? settings?.customDirectives : entry?.customDirectives;
            const ov = isGlobal ? settings?.directivePromptOverrides : entry?.directivePromptOverrides;
            const en = isGlobal ? settings?.enabledDirectives : entry?.enabledDirectives;
            const customN = Array.isArray(arr) ? arr.length : 0;
            const ovN = ov && typeof ov === 'object' ? Object.keys(ov).length : 0;
            const hasEn = en && typeof en === 'object' && Object.keys(en).length > 0 ? 1 : 0;
            return customN + ovN + hasEn;
        }
        if (targetKind === 'takeover') {
            const tp = isGlobal
                ? { continuePrompt: settings?.takeoverContinuePrompt, branchPrompt: settings?.takeoverBranchPrompt }
                : entry?.takeoverPrompts;
            if (!tp || typeof tp !== 'object') return 0;
            return (String(tp.continuePrompt || '').trim() ? 1 : 0) + (String(tp.branchPrompt || '').trim() ? 1 : 0);
        }
        if (targetKind === 'prompt') {
            const pt = readPromptTemplates(isGlobal ? settings : null, isGlobal ? null : entry);
            return PROMPT_TEMPLATE_KEYS.reduce((acc, k) => acc + (String(pt[k] || '').trim() ? 1 : 0), 0);
        }
        return 0;
    }

    function countScopedResources(entry) {
        return {
            bgCount: countKindInEntry('bg', entry),
            audioCount: countKindInEntry('audio', entry),
            ttsCount: countKindInEntry('tts', entry),
            directivesCount: countKindInEntry('directives', entry),
            takeoverCount: countKindInEntry('takeover', entry),
            promptCount: countKindInEntry('prompt', entry),
        };
    }

    function ensureScopedEntry(settings, scopeKey) {
        settings.scopedConfigs = settings.scopedConfigs || {};
        const cur = getCurrentChatScope();
        const isCurrent = cur.key === scopeKey;
        const prev = settings.scopedConfigs[scopeKey] || {};
        settings.scopedConfigs[scopeKey] = {
            ...prev,
            label: prev.label || (isCurrent ? cur.label : scopeKey),
            type: prev.type || (isCurrent ? cur.type : (scopeKey.startsWith('group:') ? 'group' : 'char')),
        };
        return settings.scopedConfigs[scopeKey];
    }

    function unbindScopedField(scopeKey, fieldName) {
        if (!scopeKey || scopeKey === 'global') return false;
        const s = getSettings();
        const sc = s?.scopedConfigs?.[scopeKey];
        if (!sc || sc[fieldName] === undefined) return false;
        delete sc[fieldName];
        if (SCOPED_FIELDS.every(f => sc[f] === undefined)) {
            delete s.scopedConfigs[scopeKey];
        }
        saveSettings();
        return true;
    }

    function openImportScopeModal(modal, targetKind, opts = {}) {
        const meta = KIND_META[targetKind] || KIND_META.bg;
        const s = getSettings();
        const curScopeKey = typeof opts.getCurrentScope === 'function'
            ? opts.getCurrentScope()
            : (targetKind === 'bg' ? (opts.getCurrentBgScope?.() || 'global') : (opts.getCurrentAudioScope?.() || 'global'));
        const candidates = [];

        const globalN = countKindInEntry(targetKind, null, true, s);
        if (curScopeKey !== 'global' && globalN > 0) {
            candidates.push({ key: 'global', label: '🌐 全局默认', count: globalN });
        }
        for (const [k, entry] of Object.entries(s.scopedConfigs || {})) {
            if (k === curScopeKey || !entry) continue;
            const n = countKindInEntry(targetKind, entry, false, s);
            if (n > 0) {
                const icon = (entry.type === 'group' || k.startsWith('group:')) ? '👥' : '👤';
                candidates.push({ key: k, label: `${icon} ${entry.label || k}`, count: n });
            }
        }

        let dialog = document.getElementById('stge-import-scope-modal');
        if (!dialog) {
            dialog = document.createElement('dialog');
            dialog.id = 'stge-import-scope-modal';
            dialog.className = 'stge-sub-modal';
            dialog.innerHTML = `
                <div class="stge-sub-modal-box">
                    <div class="stge-sub-modal-head">
                        <span class="stge-sub-modal-title">导入其他作用域配置</span>
                        <button type="button" class="stge-sub-modal-close" data-close title="关闭" aria-label="关闭">×</button>
                    </div>
                    <div class="stge-sub-modal-body">
                        <div id="stge-imp-empty" class="stge-empty" style="display:none;padding:14px 8px;">暂无其他包含该类配置的角色、群聊或全局作用域可供导入。</div>
                        <div id="stge-imp-form">
                            <label class="stge-field"><span>选择来源作用域</span><select id="stge-imp-source" class="text_pole"></select></label>
                            <div class="stge-field" style="margin-top:8px;">
                                <span>导入方式</span>
                                <label style="display:flex;align-items:center;gap:6px;margin-top:4px;font-weight:normal;">
                                    <input type="radio" name="stge-imp-mode" value="merge" checked />
                                    合并（保留当前已有条目，仅补充或覆盖同名项）
                                </label>
                                <label style="display:flex;align-items:center;gap:6px;margin-top:4px;font-weight:normal;">
                                    <input type="radio" name="stge-imp-mode" value="replace" />
                                    覆盖（完全替换为来源的配置）
                                </label>
                            </div>
                        </div>
                    </div>
                    <div class="stge-sub-modal-foot">
                        <button type="button" class="menu_button" id="stge-imp-confirm">确认导入</button>
                    </div>
                </div>
            `;
            dialog.querySelectorAll('[data-close]').forEach(el => el.addEventListener('click', () => closeModalDialog(dialog)));
            bindBackdropClose(dialog);
            document.body.appendChild(dialog);
        }

        const titleEl = dialog.querySelector('.stge-sub-modal-title');
        const emptyEl = dialog.querySelector('#stge-imp-empty');
        const formEl = dialog.querySelector('#stge-imp-form');
        const sel = dialog.querySelector('#stge-imp-source');
        const confirmBtn = dialog.querySelector('#stge-imp-confirm');
        if (titleEl) titleEl.textContent = meta.title;

        const hasCandidates = candidates.length > 0;
        if (emptyEl) emptyEl.style.display = hasCandidates ? 'none' : 'block';
        if (formEl) formEl.style.display = hasCandidates ? 'block' : 'none';
        if (sel) {
            sel.innerHTML = candidates.map(c => `<option value="${escHtml(c.key)}">${escHtml(c.label)}（${c.count} ${meta.unit}）</option>`).join('');
        }

        const newConfirmBtn = confirmBtn.cloneNode(true);
        newConfirmBtn.disabled = !hasCandidates;
        confirmBtn.replaceWith(newConfirmBtn);
        newConfirmBtn.addEventListener('click', () => {
            if (!hasCandidates) return;
            const srcKey = sel.value;
            const mode = dialog.querySelector('input[name="stge-imp-mode"]:checked')?.value || 'merge';
            const st = getSettings();
            const isDstGlobal = curScopeKey === 'global';
            const dstEntry = isDstGlobal ? null : ensureScopedEntry(st, curScopeKey);

            if (targetKind === 'bg') {
                const src = structuredClone((srcKey === 'global' ? st.bgMappings : st.scopedConfigs?.[srcKey]?.bgMappings) || {});
                const cur = (isDstGlobal ? st.bgMappings : dstEntry.bgMappings) || {};
                const next = mode === 'replace' ? src : { ...cur, ...src };
                if (isDstGlobal) st.bgMappings = next; else dstEntry.bgMappings = next;
                saveSettings();
                (opts.onReload || onReloadBg)?.(modal, curScopeKey);
            } else if (targetKind === 'audio') {
                const src = structuredClone((srcKey === 'global' ? st.audioPools : st.scopedConfigs?.[srcKey]?.audioPools) || { bgm: {}, amb: {}, sfx: {} });
                const cur = (isDstGlobal ? st.audioPools : dstEntry.audioPools) || { bgm: {}, amb: {}, sfx: {} };
                let next;
                if (mode === 'replace') {
                    next = src;
                } else {
                    next = { bgm: { ...(cur.bgm || {}) }, amb: { ...(cur.amb || {}) }, sfx: { ...(cur.sfx || {}) } };
                    for (const ch of ['bgm', 'amb', 'sfx']) {
                        for (const [tag, arr] of Object.entries(src[ch] || {})) {
                            const existing = Array.isArray(next[ch][tag]) ? next[ch][tag] : (next[ch][tag] ? [next[ch][tag]] : []);
                            const incoming = Array.isArray(arr) ? arr : [arr];
                            next[ch][tag] = [...new Set([...existing, ...incoming])];
                        }
                    }
                }
                if (isDstGlobal) st.audioPools = next; else dstEntry.audioPools = next;
                saveSettings();
                (opts.onReload || onReloadAudio)?.(modal, curScopeKey);
            } else if (targetKind === 'tts') {
                st.tts = st.tts || {};
                const src = structuredClone((srcKey === 'global' ? st.tts.voiceBindings : st.scopedConfigs?.[srcKey]?.voiceBindings) || {});
                const cur = (isDstGlobal ? st.tts.voiceBindings : dstEntry.voiceBindings) || {};
                const next = mode === 'replace' ? src : { ...cur, ...src };
                if (isDstGlobal) st.tts.voiceBindings = next; else dstEntry.voiceBindings = next;
                saveSettings();
                opts.onReload?.(modal, curScopeKey);
            } else if (targetKind === 'directives') {
                const src = structuredClone((srcKey === 'global' ? st.customDirectives : st.scopedConfigs?.[srcKey]?.customDirectives) || []);
                const cur = (isDstGlobal ? st.customDirectives : dstEntry.customDirectives) || [];
                let next;
                if (mode === 'replace') {
                    next = src;
                } else {
                    const byName = new Map(cur.map(d => [String(d?.name || '').toLowerCase(), d]));
                    for (const item of src) byName.set(String(item?.name || '').toLowerCase(), item);
                    next = [...byName.values()];
                }
                const srcEn = structuredClone((srcKey === 'global' ? st.enabledDirectives : st.scopedConfigs?.[srcKey]?.enabledDirectives) || st.enabledDirectives || {});
                const srcOv = structuredClone((srcKey === 'global' ? st.directivePromptOverrides : st.scopedConfigs?.[srcKey]?.directivePromptOverrides) || {});
                if (isDstGlobal) {
                    st.customDirectives = next;
                    if (mode === 'replace') {
                        st.enabledDirectives = srcEn;
                        st.directivePromptOverrides = srcOv;
                    } else {
                        st.directivePromptOverrides = { ...(st.directivePromptOverrides || {}), ...srcOv };
                    }
                } else {
                    dstEntry.customDirectives = next;
                    if (mode === 'replace' || dstEntry.enabledDirectives === undefined) {
                        dstEntry.enabledDirectives = srcEn;
                    }
                    dstEntry.directivePromptOverrides = mode === 'replace'
                        ? srcOv
                        : { ...(dstEntry.directivePromptOverrides || {}), ...srcOv };
                }
                saveSettings();
                opts.onReload?.(modal, curScopeKey);
            } else if (targetKind === 'takeover') {
                const src = srcKey === 'global'
                    ? { continuePrompt: st.takeoverContinuePrompt || '', branchPrompt: st.takeoverBranchPrompt || '' }
                    : structuredClone(st.scopedConfigs?.[srcKey]?.takeoverPrompts || { continuePrompt: '', branchPrompt: '' });
                const cur = isDstGlobal
                    ? { continuePrompt: st.takeoverContinuePrompt || '', branchPrompt: st.takeoverBranchPrompt || '' }
                    : (dstEntry.takeoverPrompts || { continuePrompt: '', branchPrompt: '' });
                const next = mode === 'replace'
                    ? { continuePrompt: src.continuePrompt || '', branchPrompt: src.branchPrompt || '' }
                    : {
                        continuePrompt: src.continuePrompt?.trim() ? src.continuePrompt : (cur.continuePrompt || ''),
                        branchPrompt: src.branchPrompt?.trim() ? src.branchPrompt : (cur.branchPrompt || ''),
                    };
                if (isDstGlobal) {
                    st.takeoverContinuePrompt = next.continuePrompt;
                    st.takeoverBranchPrompt = next.branchPrompt;
                } else {
                    dstEntry.takeoverPrompts = next;
                }
                saveSettings();
                opts.onReload?.(modal, curScopeKey);
            } else if (targetKind === 'prompt') {
                const src = readPromptTemplates(srcKey === 'global' ? st : null, srcKey === 'global' ? null : st.scopedConfigs?.[srcKey]);
                const cur = readPromptTemplates(isDstGlobal ? st : null, isDstGlobal ? null : dstEntry);
                const next = {};
                for (const k of PROMPT_TEMPLATE_KEYS) {
                    next[k] = mode === 'replace'
                        ? (src[k] || '')
                        : (String(src[k] || '').trim() ? src[k] : (cur[k] || ''));
                }
                if (isDstGlobal) {
                    st.directorPromptTemplate = next.directorPromptTemplate;
                    st.thoughtRuleTemplate = next.thoughtRuleTemplate;
                    st.cg = st.cg || {};
                    st.cg.rulePrompt = next.cgRulePrompt;
                    st.audioRuleTemplate = next.audioRuleTemplate;
                    st.stageStateTemplate = next.stageStateTemplate;
                    st.takeoverContinuePrompt = next.takeoverContinuePrompt;
                    st.takeoverBranchPrompt = next.takeoverBranchPrompt;
                } else {
                    dstEntry.promptTemplates = next;
                    delete dstEntry.takeoverPrompts;
                }
                saveSettings();
                opts.onReload?.(modal, curScopeKey);
            }

            closeModalDialog(dialog);
            window.toastr?.success('配置导入完成', 'ST Galgame Engine');
        });

        openModalDialog(dialog);
    }

    return {
        getAvailableScopes,
        populateScopeSelect,
        countScopedResources,
        unbindScopedField,
        openImportScopeModal,
        getCurrentChatScope,
    };
}
