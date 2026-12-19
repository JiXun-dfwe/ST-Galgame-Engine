import { escapeHtml } from '../core/utils.js';
import { Popup } from '../../../../popup.js';
import { DEFAULT_ENABLED_DIRECTIVES, getChatScopeInfo } from '../core/constants.js';
import {
    BUILTIN_DIRECTIVE_REGISTRY,
    isBuiltinPromptEditable,
    compileDirectivesPrompt,
    formatBuiltinPromptSpec,
    normalizeCustomDirectiveDef,
    resolveScopedCustomDirectives,
    searchDirectiveSpecs,
} from '../core/directive-registry.js';

const CAT_OPTIONS = [
    { key: 'all', label: '全部' },
    { key: 'custom', label: '自定义' },
    { key: 'scene', label: '场景' },
    { key: 'character', label: '角色' },
    { key: 'camera', label: '镜头' },
    { key: 'fx', label: '特效' },
    { key: 'audio', label: '音频' },
    { key: 'ui', label: '界面' },
    { key: 'text', label: '文字' },
    { key: 'flow', label: '流程' },
    { key: 'meta', label: '入侵' },
];

const CAT_LABEL_MAP = Object.fromEntries(CAT_OPTIONS.map(c => [c.key, c.label]));

export function createDirectivesPanel({ getSettings, saveSettings, runtime, closeWorkbench }) {
    let activeCategory = 'all';
    let activeScope = '';
    let onlyInjected = false;
    let searchQuery = '';
    let editingTarget = null;
    let lastFocusedTplEl = null;

    const getCtx = () => (typeof window.SillyTavern?.getContext === 'function' ? window.SillyTavern.getContext() : {});

    const hasScopedDirectiveData = (settings, scopeKey) => {
        if (!scopeKey || scopeKey === 'global') return false;
        const sc = settings?.scopedConfigs?.[scopeKey];
        return Boolean(
            sc && (
                sc.enabledDirectives !== undefined
                || sc.directivePromptOverrides !== undefined
                || sc.customDirectives !== undefined
            )
        );
    };

    const ensureScopedDirectiveEntry = (settings, scopeKey) => {
        if (!scopeKey || scopeKey === 'global') return null;
        if (!settings.scopedConfigs || typeof settings.scopedConfigs !== 'object') settings.scopedConfigs = {};
        if (!settings.scopedConfigs[scopeKey]) {
            const info = getChatScopeInfo(getCtx());
            settings.scopedConfigs[scopeKey] = {
                label: info.key === scopeKey ? (info.label || scopeKey) : scopeKey,
                type: scopeKey.startsWith('group:') ? 'group' : 'char',
            };
        }
        const entry = settings.scopedConfigs[scopeKey];
        if (entry.enabledDirectives === undefined) {
            entry.enabledDirectives = { ...DEFAULT_ENABLED_DIRECTIVES, ...(settings.enabledDirectives || {}) };
        }
        if (entry.directivePromptOverrides === undefined) {
            entry.directivePromptOverrides = structuredClone(settings.directivePromptOverrides || {});
        }
        if (!Array.isArray(entry.customDirectives)) {
            entry.customDirectives = structuredClone(Array.isArray(settings.customDirectives) ? settings.customDirectives : []);
        }
        return entry;
    };

    const readDirectiveScopeState = (settings, scopeKey) => {
        if (!scopeKey || scopeKey === 'global' || !hasScopedDirectiveData(settings, scopeKey)) {
            return {
                enabledDirectives: { ...DEFAULT_ENABLED_DIRECTIVES, ...(settings.enabledDirectives || {}) },
                directivePromptOverrides: settings.directivePromptOverrides || {},
                customDirectives: Array.isArray(settings.customDirectives) ? settings.customDirectives : [],
                isScoped: false,
            };
        }
        const sc = settings.scopedConfigs[scopeKey];
        return {
            enabledDirectives: {
                ...DEFAULT_ENABLED_DIRECTIVES,
                ...(sc.enabledDirectives !== undefined ? sc.enabledDirectives : (settings.enabledDirectives || {})),
            },
            directivePromptOverrides: sc.directivePromptOverrides !== undefined
                ? (sc.directivePromptOverrides || {})
                : (settings.directivePromptOverrides || {}),
            customDirectives: Array.isArray(sc.customDirectives) ? sc.customDirectives : [],
            isScoped: true,
        };
    };

    const getScopeListRef = (settings, scopeKey, { create = false } = {}) => {
        if (!scopeKey || scopeKey === 'global') {
            if (create && !Array.isArray(settings.customDirectives)) settings.customDirectives = [];
            return Array.isArray(settings.customDirectives) ? settings.customDirectives : [];
        }
        if (create) return ensureScopedDirectiveEntry(settings, scopeKey).customDirectives;
        return readDirectiveScopeState(settings, scopeKey).customDirectives;
    };

    const isPromptInjected = (spec, settings, activeDirsOverride = null) => {
        if (!spec.isBuiltin) return Boolean(spec.injectToPrompt);
        if (spec.promptMode !== 'toggle' || !spec.promptKey) return false;
        const active = activeDirsOverride || readDirectiveScopeState(settings, activeScope).enabledDirectives;
        return active[spec.promptKey] !== false;
    };

    const getCustomDirectivesForView = (settings) => {
        const state = readDirectiveScopeState(settings, activeScope);
        const effScope = state.isScoped ? activeScope : 'global';
        return state.customDirectives.map(item => normalizeCustomDirectiveDef(item, effScope)).filter(Boolean);
    };

    const syncScopeSelect = (pane, settings, ctx) => {
        const sel = pane.querySelector('#stge-dir-scope-select');
        const hint = pane.querySelector('#stge-dir-scope-badge');
        const curScope = getChatScopeInfo(ctx);
        const scopeHelper = runtime.resourceEditors?.scopeHelper;

        const availKeys = new Set(['global']);
        if (curScope.key !== 'global') availKeys.add(curScope.key);
        const pref = String(settings.workbenchDirectivesScope || '').trim();
        if (!activeScope || !availKeys.has(activeScope)) {
            if (pref && availKeys.has(pref)) activeScope = pref;
            else activeScope = curScope.key !== 'global' && hasScopedDirectiveData(settings, curScope.key) ? curScope.key : 'global';
        }

        if (sel) {
            if (scopeHelper?.populateScopeSelect) {
                activeScope = scopeHelper.populateScopeSelect(sel, activeScope);
            } else {
                const opts = [{ key: 'global', label: '🌐 全局默认' }];
                if (curScope.key !== 'global') {
                    const icon = curScope.type === 'group' ? '👥' : '👤';
                    opts.push({ key: curScope.key, label: `${icon} 当前：${curScope.label}` });
                }
                sel.innerHTML = opts.map(o => `<option value="${escapeHtml(o.key)}">${escapeHtml(o.label)}</option>`).join('');
                sel.value = activeScope;
            }
        }
        const isScopedNow = hasScopedDirectiveData(settings, activeScope);
        if (hint) {
            if (activeScope === 'global') {
                hint.textContent = '所有角色/群聊共享的全局指令库配置';
            } else if (isScopedNow) {
                hint.textContent = '已启用当前角色/群聊独立指令库配置';
            } else {
                hint.textContent = '当前未单独配置，沿用全局默认；任意修改将自动复制全局并创建专属配置';
            }
        }
        const unbindBtn = pane.querySelector('#stge-dir-scope-unbind');
        if (unbindBtn) {
            unbindBtn.style.display = (activeScope !== 'global' && isScopedNow) ? '' : 'none';
        }
    };

    const renderParamsTable = (spec) => {
        const list = Array.isArray(spec.params) ? spec.params : [];
        if (list.length === 0) {
            return '<div class="stge-dir-meta-line">参数：无参数</div>';
        }
        const rows = list.map((param) => {
            const label = param.kw ? `${param.name}=` : param.name;
            const reqMark = param.required ? '<span class="stge-dir-req">*</span>' : '';
            const valText = param.values || (param.defaultValue ? `默认：${param.defaultValue}` : '');
            return `<div class="stge-dir-param-row">
                <code class="stge-dir-param-name">${escapeHtml(label)}${reqMark}</code>
                ${valText ? `<span class="stge-dir-param-vals">${escapeHtml(valText)}</span>` : ''}
                ${param.desc ? `<span class="stge-dir-param-desc">${escapeHtml(param.desc)}</span>` : ''}
            </div>`;
        }).join('');
        return `<div class="stge-dir-params">${rows}</div>`;
    };

    const renderList = (modal) => {
        const pane = modal.querySelector('.stge-wb-pane[data-pane="directives"]');
        if (!pane) return;
        const s = getSettings();
        const ctx = getCtx();
        syncScopeSelect(pane, s, ctx);

        const scopeState = readDirectiveScopeState(s, activeScope);
        const customList = getCustomDirectivesForView(s);
        const allMatches = searchDirectiveSpecs(searchQuery, customList).filter(spec => {
            if (activeCategory !== 'all' && spec.category !== activeCategory) return false;
            if (onlyInjected && !isPromptInjected(spec, s, scopeState.enabledDirectives)) return false;
            return true;
        });

        const listEl = pane.querySelector('#stge-dir-list');
        if (!listEl) return;

        const alwaysChk = pane.querySelector('#stge-dir-ac-always');
        if (alwaysChk) alwaysChk.checked = s.atAutocompleteAlways !== false;

        const onlyInjChk = pane.querySelector('#stge-dir-only-injected');
        if (onlyInjChk) onlyInjChk.checked = onlyInjected;

        const dbgBtn = pane.querySelector('#stge-dir-toggle-debug');
        if (dbgBtn) {
            const active = Boolean(runtime.directiveConsole?.isDebugMode?.());
            dbgBtn.innerHTML = active
                ? '<i class="fa-solid fa-stop"></i> 退出调试模式'
                : '<i class="fa-solid fa-terminal"></i> 舞台调试模式';
            dbgBtn.classList.toggle('is-active', active);
        }

        if (allMatches.length === 0) {
            listEl.innerHTML = '<div class="stge-dir-empty">当前筛选条件下没有匹配的指令。</div>';
            return;
        }

        const overrides = scopeState.directivePromptOverrides || {};
        const activeDirs = scopeState.enabledDirectives;
        const { sharedEnumSet } = compileDirectivesPrompt({
            enabledDirectives: activeDirs,
            directivePromptOverrides: overrides,
            includeCore: true,
            includeAudio: true,
            includeCg: true,
            includeThought: true,
        });
        listEl.innerHTML = allMatches.map(spec => {
            const catLabel = CAT_LABEL_MAP[spec.category] || spec.category;
            const summaryBadge = spec.isBuiltin ? catLabel : '自定义';
            const canToggleAi = !spec.isBuiltin || (spec.promptMode === 'toggle' && Boolean(spec.promptKey));
            const aiOn = isPromptInjected(spec, s, activeDirs);

            const isEffectiveInjected = aiOn || (spec.isBuiltin && (spec.promptMode === 'core' || spec.promptMode === 'companion'));
            const linkedCondMap = {
                thought: '随「心声模式」开关注入',
                cg: '随「启用剧情 CG」开关注入',
                bgm: '随音频资源或代理设置注入',
                amb: '随音频资源或代理设置注入',
                sfx: '随音频资源或代理设置注入',
            };
            const linkedCond = spec.isBuiltin ? (linkedCondMap[spec.name] || '') : '';
            const aiToggleHtml = canToggleAi
                ? `<label class="stge-dir-ai-toggle" data-no-toggle="1" title="勾选后将该指令规则注入 AI 脚本提示词">
                    <input type="checkbox" data-act="toggle-ai" data-builtin="${spec.isBuiltin ? '1' : '0'}" data-key="${escapeHtml(spec.isBuiltin ? spec.promptKey : spec.name)}" data-scope="${escapeHtml(spec.scope || 'global')}" ${aiOn ? 'checked' : ''} />
                    <span>AI</span>
                   </label>`
                : (spec.promptMode === 'companion'
                    ? `<span class="stge-dir-pill stge-dir-ai-slot" title="附属指令：归属 @${escapeHtml(spec.companionOf || 'choice')} 分流规则一起注入">附属</span>`
                    : (linkedCond
                        ? `<span class="stge-dir-pill stge-dir-ai-slot is-core" title="${escapeHtml(linkedCond)}；展开可自定义发给 AI 的规则文本">联动</span>`
                        : '<span class="stge-dir-pill stge-dir-ai-slot is-core" title="核心指令：常驻注入 AI，展开可自定义其规则文本">核心</span>'));

            // Non-duplicated attribute pills inside expanded body (never repeats summaryBadge)
            const detailPills = [
                spec.isBuiltin ? '内置指令' : (spec.scope === 'global' ? '全局作用域' : '当前专属作用域'),
                linkedCond,
                spec.inlineAllowed ? '可句内触发' : '仅独立行',
                spec.supportsLines ? '支持 lines=N 自动复原' : '',
                (!spec.isBuiltin && spec.templates?.length > 1) ? `随机池 ${spec.templates.length} 组` : '',
            ].filter(Boolean).map(t => `<span class="stge-dir-pill">${escapeHtml(t)}</span>`).join('');
            const aliasLine = (spec.aliases?.length > 0) ? `别名：${spec.aliases.join(' / ')}` : '';

            let promptBlockHtml = '';
            if (spec.isBuiltin && isBuiltinPromptEditable(spec)) {
                const defaultRule = formatBuiltinPromptSpec(spec, { activeDirectives: activeDirs, sharedEnums: sharedEnumSet });
                const curOverride = typeof overrides[spec.promptKey] === 'string' ? overrides[spec.promptKey].trim() : '';
                const hasCustom = Boolean(curOverride && curOverride !== defaultRule);
                const slideExtra = spec.name === 'show'
                    ? `<div class="stge-dir-core-note" style="margin-bottom:6px;"><label class="checkbox_label stge-dir-check"><input type="checkbox" data-act="toggle-slide" ${(s.enabledDirectives?.slide !== false) ? 'checked' : ''} /><span>同时向 AI 注入滑入/滑出动画参数（anim=fade/slide_left/slide_right）</span></label></div>`
                    : '';
                promptBlockHtml = `${slideExtra}<div class="stge-dir-prompt-box">
                    <div class="stge-dir-prompt-head">
                        <span>发给 AI 的规则文本${hasCustom ? '（已自定义覆盖）' : '（自动由注册表与公共参数生成）'}</span>
                        <div class="stge-row-gap">
                            ${hasCustom ? `<button type="button" class="menu_button stge-dir-mini-btn" data-act="reset-prompt" data-key="${escapeHtml(spec.promptKey)}">恢复默认</button>` : ''}
                            <button type="button" class="menu_button stge-dir-mini-btn" data-act="save-prompt" data-key="${escapeHtml(spec.promptKey)}">保存规则</button>
                        </div>
                    </div>
                    <textarea class="text_pole stge-dir-prompt-ta" rows="2" data-prompt-key="${escapeHtml(spec.promptKey)}">${escapeHtml(curOverride || defaultRule)}</textarea>
                </div>`;
            } else if (spec.isBuiltin && spec.promptMode === 'companion') {
                promptBlockHtml = `<div class="stge-dir-core-note">该指令归属 <code>@${escapeHtml(spec.companionOf || 'choice')}</code> 分流规则，如需自定义发给 AI 的写法请直接编辑 <code>@${escapeHtml(spec.companionOf || 'choice')}</code>。</div>`;
            } else if (!spec.isBuiltin && Array.isArray(spec.templates) && spec.templates.length > 0) {
                const multi = spec.templates.length > 1;
                const tplRows = spec.templates.map((t, i) => `<div class="stge-dir-tpl-row">
                    ${multi ? `<div class="stge-dir-tpl-idx">随机备选 ${i + 1}</div>` : ''}
                    <pre class="stge-dir-tpl-code">${escapeHtml(t)}</pre>
                </div>`).join('');
                promptBlockHtml = `<div class="stge-dir-tpl-preview"><div class="stge-dir-tpl-head">${multi ? `展开脚本（随机池，共 ${spec.templates.length} 组）` : '展开脚本'}</div>${tplRows}</div>`;
            }

            const customActions = spec.isBuiltin ? '' : `
                <button type="button" class="menu_button stge-dir-btn" data-act="edit" data-name="${escapeHtml(spec.name)}" data-scope="${escapeHtml(spec.scope || 'global')}"><i class="fa-solid fa-pen"></i> 编辑</button>
                <button type="button" class="menu_button stge-dir-btn" data-act="delete" data-name="${escapeHtml(spec.name)}" data-scope="${escapeHtml(spec.scope || 'global')}"><i class="fa-solid fa-trash"></i> 删除</button>
            `;

            return `<details class="stge-dir-item ${spec.isBuiltin ? '' : 'is-custom'} ${isEffectiveInjected ? 'is-injected' : ''}">
                <summary class="stge-dir-summary">
                    <span class="stge-dir-chevron"><i class="fa-solid fa-chevron-right"></i></span>
                    <code class="stge-dir-name">@${escapeHtml(spec.displayName || spec.name)}</code>
                    <span class="stge-dir-brief">${escapeHtml(spec.description)}</span>
                    <span class="stge-dir-summary-right">
                        <span class="stge-dir-pill">${escapeHtml(summaryBadge)}</span>
                        <button type="button" class="menu_button stge-dir-mini-btn" data-act="try" data-example="${escapeHtml(spec.example)}" title="舞台试跑"><i class="fa-solid fa-play"></i></button>
                        ${aiToggleHtml}
                    </span>
                </summary>
                <div class="stge-dir-body">
                    <div class="stge-dir-body-top">
                        <code class="stge-dir-sig">${escapeHtml(spec.signature)}</code>
                        <div class="stge-dir-pills">${detailPills}</div>
                    </div>
                    <div class="stge-dir-desc">${escapeHtml(spec.description)}</div>
                    ${renderParamsTable(spec)}
                    ${aliasLine ? `<div class="stge-dir-meta-line">${escapeHtml(aliasLine)}</div>` : ''}
                    ${promptBlockHtml}
                    <div class="stge-dir-foot">
                        <span class="stge-dir-example">示例：<code>${escapeHtml(spec.example)}</code></span>
                        <div class="stge-dir-card-acts">
                            <button type="button" class="menu_button stge-dir-btn" data-act="copy" data-example="${escapeHtml(spec.example)}"><i class="fa-regular fa-copy"></i> 复制</button>
                            <button type="button" class="menu_button stge-dir-btn" data-act="try" data-example="${escapeHtml(spec.example)}"><i class="fa-solid fa-play"></i> 试跑</button>
                            ${customActions}
                        </div>
                    </div>
                </div>
            </details>`;
        }).join('');
    };

    const syncVariantHeaders = (editorEl) => {
        const rows = Array.from(editorEl.querySelectorAll('.stge-de-variant'));
        const multi = rows.length > 1;

        rows.forEach((row, idx) => {
            const titleEl = row.querySelector('.stge-de-variant-title');
            if (titleEl) titleEl.textContent = multi ? `随机备选 ${idx + 1}` : '执行脚本';
            const rmBtn = row.querySelector('.stge-de-rm-var');
            if (rmBtn) rmBtn.style.display = multi ? '' : 'none';
        });
    };

    const syncParamChips = (editorEl) => {
        const box = editorEl.querySelector('#stge-de-param-chips');
        const inp = editorEl.querySelector('#stge-de-params');
        if (!box || !inp) return;
        const raw = inp.value.trim();
        const names = raw
            ? raw.split(/[,，]/).map(s => s.trim().split('=')[0].trim()).filter(Boolean)
            : [];
        const chips = [];
        names.forEach((nm, i) => {
            chips.push({ token: `{{${nm}}}`, label: `{{${nm}}}` });
            chips.push({ token: `$${i + 1}`, label: `$${i + 1} (${nm})` });
        });
        if (names.length === 0) {
            chips.push({ token: '$1', label: '$1' }, { token: '$2', label: '$2' });
        }
        chips.push({ token: '$*', label: '$* (全部参数)' });
        box.innerHTML = '<span class="stge-hint" style="margin:0;">点击插入占位符：</span>' + chips.map(c =>
            `<button type="button" class="menu_button stge-dir-mini-btn stge-de-chip" data-token="${escapeHtml(c.token)}">${escapeHtml(c.label)}</button>`
        ).join('');
    };

    const createVariantRowHtml = (tpl = '') => `
        <div class="stge-de-variant">
            <div class="stge-de-variant-head">
                <span class="stge-de-variant-title">执行脚本</span>
                <button type="button" class="menu_button stge-dir-mini-btn stge-de-rm-var" title="删除此备选脚本"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <textarea class="text_pole stge-de-tpl" rows="3" placeholder="例如：@shake(heavy) @textstyle(shout)&#10;{{speaker}}(angry)：「{{text}}」">${escapeHtml(tpl)}</textarea>
        </div>
    `;

    const openEditor = (modal, def = null, scopeOverride = null) => {
        const pane = modal.querySelector('.stge-wb-pane[data-pane="directives"]');
        if (!pane) return;
        const editorEl = pane.querySelector('#stge-dir-editor');
        if (!editorEl) return;

        const s = getSettings();
        const scopeInfo = getChatScopeInfo(getCtx());
        const defaultScope = activeScope || (scopeInfo.key !== 'global' ? scopeInfo.key : 'global');
        const targetScope = def?.scope || scopeOverride || defaultScope || 'global';
        editingTarget = { scope: targetScope, origName: def?.name || null };

        const scopeSel = editorEl.querySelector('#stge-de-scope');
        if (scopeSel) {
            if (runtime.resourceEditors?.scopeHelper?.populateScopeSelect) {
                runtime.resourceEditors.scopeHelper.populateScopeSelect(scopeSel, targetScope);
            } else {
                const opts = [{ key: 'global', label: '🌐 全局默认' }];
                if (scopeInfo.key !== 'global') {
                    const icon = scopeInfo.type === 'group' ? '👥' : '👤';
                    opts.push({ key: scopeInfo.key, label: `${icon} 当前：${scopeInfo.label}` });
                }
                scopeSel.innerHTML = opts.map(o => `<option value="${escapeHtml(o.key)}">${escapeHtml(o.label)}</option>`).join('');
                scopeSel.value = opts.some(o => o.key === targetScope) ? targetScope : 'global';
            }
        }

        editorEl.querySelector('#stge-de-name').value = def?.displayName || def?.name || '';
        editorEl.querySelector('#stge-de-desc').value = def?.description || '';
        editorEl.querySelector('#stge-de-example').value = def?.example || '';
        editorEl.querySelector('#stge-de-params').value = (def?.params || [])
            .map(item => (item.defaultValue !== '' ? `${item.name}=${item.defaultValue}` : item.name))
            .join(', ');
        editorEl.querySelector('#stge-de-inject').checked = Boolean(def?.injectToPrompt);

        const variantsBox = editorEl.querySelector('#stge-de-variants');
        const templates = (def?.templates && def.templates.length > 0) ? def.templates : [''];
        variantsBox.innerHTML = templates.map(tpl => createVariantRowHtml(tpl)).join('');
        lastFocusedTplEl = variantsBox.querySelector('.stge-de-tpl');
        syncVariantHeaders(editorEl);
        syncParamChips(editorEl);

        editorEl.classList.add('is-open');
        editorEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        setTimeout(() => editorEl.querySelector('#stge-de-name')?.focus(), 40);
    };

    const closeEditor = (modal) => {
        const editorEl = modal.querySelector('#stge-dir-editor');
        if (editorEl) editorEl.classList.remove('is-open');
        editingTarget = null;
        lastFocusedTplEl = null;
    };

    const saveFromEditor = (modal) => {
        const editorEl = modal.querySelector('#stge-dir-editor');
        if (!editorEl) return;
        const rawName = editorEl.querySelector('#stge-de-name').value.trim().replace(/^@+/, '');
        const scopeKey = editorEl.querySelector('#stge-de-scope').value || 'global';
        const description = editorEl.querySelector('#stge-de-desc').value.trim();
        const example = editorEl.querySelector('#stge-de-example').value.trim();
        const injectToPrompt = editorEl.querySelector('#stge-de-inject').checked;

        const rawParams = editorEl.querySelector('#stge-de-params').value.trim();
        const params = rawParams
            ? rawParams.split(/[,，]/).map(s => s.trim()).filter(Boolean).map(tok => {
                const eq = tok.indexOf('=');
                return eq > 0
                    ? { name: tok.slice(0, eq).trim(), defaultValue: tok.slice(eq + 1).trim() }
                    : { name: tok, defaultValue: '' };
            })
            : [];

        const templates = Array.from(editorEl.querySelectorAll('.stge-de-tpl')).map(ta => ta.value.trim()).filter(Boolean);
        const normalized = normalizeCustomDirectiveDef({
            name: rawName, description, example, params, templates, injectToPrompt, scope: scopeKey,
        }, scopeKey);

        if (!normalized) {
            window.toastr?.warning('请填写合法的指令名（不能与内置指令重名）以及至少一条执行脚本', '自定义指令');
            return;
        }

        const s = getSettings();
        if (editingTarget?.origName) {
            const oldList = getScopeListRef(s, editingTarget.scope, { create: false });
            const oldIdx = oldList.findIndex(item => String(item?.name || '').toLowerCase() === editingTarget.origName);
            if (oldIdx >= 0) oldList.splice(oldIdx, 1);
        }

        const targetList = getScopeListRef(s, scopeKey, { create: true });
        const existIdx = targetList.findIndex(item => String(item?.name || '').toLowerCase() === normalized.name);
        const storedRecord = {
            id: normalized.id, name: normalized.displayName || normalized.name, description: normalized.description,
            example: normalized.example, params: normalized.params, templates: normalized.templates,
            injectToPrompt: normalized.injectToPrompt,
        };
        if (existIdx >= 0) targetList[existIdx] = storedRecord;
        else targetList.push(storedRecord);

        saveSettings();
        closeEditor(modal);
        renderList(modal);
        window.toastr?.success(`已保存自定义指令 @${normalized.displayName || normalized.name}`, '指令库');
    };

    const wire = (modal) => {
        const pane = modal.querySelector('.stge-wb-pane[data-pane="directives"]');
        if (!pane || pane.dataset.wired === '1') return;
        pane.dataset.wired = '1';

        pane.innerHTML = `
            <div class="stge-wb-block stge-dir-head-block">
                <div class="stge-dir-toolbar">
                    <div class="stge-row-gap">
                        <button type="button" id="stge-dir-toggle-debug" class="menu_button"><i class="fa-solid fa-terminal"></i> 舞台调试模式</button>
                        <button type="button" id="stge-dir-new" class="menu_button"><i class="fa-solid fa-plus"></i> 自定义指令</button>
                        <button type="button" id="stge-dir-export" class="menu_button"><i class="fa-solid fa-download"></i> 导出</button>
                        <button type="button" id="stge-dir-import" class="menu_button"><i class="fa-solid fa-upload"></i> 导入</button>
                        <input type="file" id="stge-dir-import-file" accept=".json" style="display:none" />
                    </div>
                    <div class="stge-row-gap">
                        <label class="checkbox_label stge-dir-check"><input type="checkbox" id="stge-dir-only-injected" /><span>仅看已注入 AI</span></label>
                        <label class="checkbox_label stge-dir-check"><input type="checkbox" id="stge-dir-ac-always" /><span>聊天框 @ 补全</span></label>
                    </div>
                </div>
                <div class="stge-dir-scope-row">
                    <span class="stge-hint" style="margin:0;">配置作用域：</span>
                    <select id="stge-dir-scope-select" class="text_pole"></select>
                    <button type="button" class="menu_button" id="stge-dir-scope-import" title="从其他角色、群聊或全局导入自定义指令"><i class="fa-solid fa-file-import"></i> 导入其他配置</button>
                    <button type="button" class="menu_button" id="stge-dir-scope-unbind" title="清空当前角色/群聊专属自定义指令，恢复仅使用全局指令" style="display:none;"><i class="fa-solid fa-rotate-left"></i> 恢复全局默认</button>
                    <span id="stge-dir-scope-badge" class="stge-hint stge-dir-scope-hint"></span>
                </div>
                <div class="stge-dir-filterbar">
                    <input type="text" id="stge-dir-search" class="text_pole" placeholder="搜索指令名、中文别名或说明（如 镜头 / lines / rand）..." />
                    <div class="stge-dir-cats">
                        ${CAT_OPTIONS.map(c => `<button type="button" class="menu_button stge-dir-cat ${c.key === 'all' ? 'is-active' : ''}" data-cat="${c.key}">${c.label}</button>`).join('')}
                    </div>
                </div>
            </div>

            <div id="stge-dir-editor" class="stge-wb-block stge-dir-editor">
                <div class="stge-block-title stge-de-title-row">
                    <span><i class="fa-solid fa-code"></i> 自定义指令编辑器</span>
                    <button type="button" id="stge-de-guide-toggle" class="stge-de-guide-sum" aria-expanded="false" aria-controls="stge-de-guide-body"><i class="fa-regular fa-circle-question"></i> 自定义指令写法说明</button>
                </div>
                <div id="stge-de-guide-body" class="stge-de-guide-body" hidden>
                    <div><strong>1. 无参指令</strong>：参数定义留空，调用时直接写 <code>@指令名</code> 或 <code>@指令名()</code>。</div>
                            <div><strong>2. 位置参数（$1 / $2 / $*）</strong>：按调用顺序替换，例如 <code>@怒吼(Alice, "站住")</code> 中 <code>$1</code>=Alice、<code>$2</code>=站住、<code>$*</code>=全部参数。</div>
                            <div><strong>3. 命名参数与默认值（{{参数名}}）</strong>：参数定义写 <code>lines=2, tone=sepia</code>，脚本里写 <code>{{lines}}</code>；调用时可省略有默认值的参数，或写 <code>@回忆杀(tone=noir)</code> 局部覆盖。</div>
                            <div><strong>4. 嵌套与台词</strong>：脚本中可混写多行 <code>@指令</code> 与角色台词，调用参数里也可嵌套行内指令（如 <code>@怒吼(Alice, "你@wait(0.3)站住！")</code>）。</div>
                            <div><strong>5. 多组随机备选</strong>：点击「+ 随机脚本」配置多套演出，每次触发按楼层种子随机抽 1 套执行，刷新不重摇。</div>
                            <div><strong>6. 联动酒馆斜杠命令 / 快速回复</strong>：脚本里可写 <code>@slash(/run 你的QR名)</code> 或 <code>@slash(/go {{target}})</code> 调用酒馆任意命令与快速回复；默认每楼层仅执行 1 次防重复（需要每次重跑可加 <code>, once=false</code>）。</div>
                </div>
                <div class="stge-de-grid">
                    <div class="stge-field"><label for="stge-de-name">指令名（不含 @）</label><input type="text" id="stge-de-name" class="text_pole" placeholder="如 怒吼 或 回忆杀" /></div>
                    <div class="stge-field"><label for="stge-de-scope">作用域</label><select id="stge-de-scope" class="text_pole"></select></div>
                    <div class="stge-field"><label for="stge-de-params">参数定义（逗号分隔，支持 默认值）</label><input type="text" id="stge-de-params" class="text_pole" placeholder="如 speaker, text 或 lines=2, tone=sepia" /></div>
                    <div class="stge-field"><label for="stge-de-example">调用示例</label><input type="text" id="stge-de-example" class="text_pole" placeholder='如 @怒吼(Alice, "你@wait(0.3)给我站住！")' /></div>
                </div>
                <div class="stge-field"><label for="stge-de-desc" title="显示在 @ 补全、指令库与 AI 提示词中">效果说明</label><input type="text" id="stge-de-desc" class="text_pole" placeholder="简述该自定义指令的演出效果" /></div>
                <div id="stge-de-param-chips" class="stge-de-param-chips"></div>
                <div id="stge-de-variants" class="stge-de-variants"></div>
                <div class="stge-de-foot">
                    <div class="stge-row-gap">
                        <button type="button" id="stge-de-add-variant" class="menu_button" title="添加多组备选脚本后，每次触发该指令会按楼层种子随机抽取 1 组执行（同楼层固定）；仅 1 组时固定执行"><i class="fa-solid fa-shuffle"></i> + 随机脚本</button>
                        <label class="checkbox_label stge-dir-check"><input type="checkbox" id="stge-de-inject" /><span>注入 AI 脚本提示词</span></label>
                    </div>
                    <div class="stge-row-gap">
                        <button type="button" id="stge-de-try" class="menu_button" title="在当前舞台试跑输入框里的执行脚本，返回指令库后草稿保留不丢失"><i class="fa-solid fa-play"></i> 试跑</button>
                        <button type="button" id="stge-de-save" class="menu_button"><i class="fa-solid fa-check"></i> 保存指令</button>
                    </div>
                </div>
            </div>

            <div id="stge-dir-list" class="stge-dir-list"></div>
        `;

        const editorEl = pane.querySelector('#stge-dir-editor');
        pane.querySelector('#stge-dir-scope-select').addEventListener('change', (e) => {
            activeScope = e.target.value || 'global';
            const s = getSettings();
            s.workbenchDirectivesScope = activeScope;
            saveSettings();
            renderList(modal);
        });
        pane.querySelector('#stge-dir-scope-import')?.addEventListener('click', () => {
            const targetKey = activeScope || 'global';
            runtime.resourceEditors?.scopeHelper?.openImportScopeModal?.(modal, 'directives', {
                getCurrentScope: () => targetKey,
                onReload: () => renderList(modal),
            });
        });
        pane.querySelector('#stge-dir-scope-unbind')?.addEventListener('click', async () => {
            if (!activeScope || activeScope === 'global') return;
            const ok = Popup?.show?.confirm
                ? await Popup.show.confirm('恢复全局默认', '确定解除当前角色/群聊的专属指令库配置（含内置开关、规则覆盖与自定义指令），恢复使用全局默认吗？')
                : window.confirm('确定解除当前角色/群聊的专属指令库配置（含内置开关、规则覆盖与自定义指令），恢复使用全局默认吗？');
            if (!ok) return;
            const sh = runtime.resourceEditors?.scopeHelper;
            sh?.unbindScopedField?.(activeScope, 'enabledDirectives');
            sh?.unbindScopedField?.(activeScope, 'directivePromptOverrides');
            sh?.unbindScopedField?.(activeScope, 'customDirectives');
            const s = getSettings();
            s.workbenchDirectivesScope = 'global';
            saveSettings();
            activeScope = 'global';
            renderList(modal);
            window.toastr?.info('已解除专属指令库绑定，恢复使用全局默认', 'ST Galgame Engine');
        });
        pane.querySelector('#stge-dir-only-injected').addEventListener('change', (e) => { onlyInjected = Boolean(e.target.checked); renderList(modal); });
        pane.querySelector('#stge-dir-search').addEventListener('input', (e) => { searchQuery = e.target.value || ''; renderList(modal); });
        pane.querySelector('.stge-dir-cats').addEventListener('click', (e) => {
            const btn = e.target.closest('.stge-dir-cat');
            if (!btn) return;
            activeCategory = btn.dataset.cat || 'all';
            pane.querySelectorAll('.stge-dir-cat').forEach(b => b.classList.toggle('is-active', b === btn));
            renderList(modal);
        });
        pane.querySelector('#stge-dir-ac-always').addEventListener('change', (e) => { getSettings().atAutocompleteAlways = Boolean(e.target.checked); saveSettings(); });
        pane.querySelector('#stge-dir-toggle-debug').addEventListener('click', () => {
            const wasActive = Boolean(runtime.directiveConsole?.isDebugMode?.());
            if (!wasActive) closeWorkbench?.();
            runtime.directiveConsole?.toggleDebugMode?.();
            renderList(modal);
        });
        pane.querySelector('#stge-dir-new').addEventListener('click', () => {
            if (editorEl.classList.contains('is-open') && !editingTarget?.origName) {
                closeEditor(modal);
            } else {
                openEditor(modal, null, null);
            }
        });
        pane.querySelector('#stge-de-save').addEventListener('click', () => saveFromEditor(modal));
        pane.querySelector('#stge-de-try').addEventListener('click', () => {
            const ta = (lastFocusedTplEl && editorEl.contains(lastFocusedTplEl) && lastFocusedTplEl.value.trim())
                ? lastFocusedTplEl
                : Array.from(editorEl.querySelectorAll('.stge-de-tpl')).find(el => el.value.trim());
            const rawTpl = ta?.value?.trim() || '';
            if (!rawTpl) {
                window.toastr?.warning('请先填写执行脚本再试跑', '自定义指令');
                return;
            }
            const rawParams = editorEl.querySelector('#stge-de-params').value.trim();
            const parsedParams = rawParams
                ? rawParams.split(/[,，]/).map(x => x.trim()).filter(Boolean).map(tok => {
                    const eq = tok.indexOf('=');
                    return eq > 0
                        ? { name: tok.slice(0, eq).trim(), val: tok.slice(eq + 1).trim() }
                        : { name: tok, val: tok };
                })
                : [];
            let previewScript = rawTpl;
            parsedParams.forEach((item, idx) => {
                const escName = item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                previewScript = previewScript.replace(new RegExp(`\\{\\{\\s*${escName}\\s*\\}\\}`, 'g'), item.val);
                previewScript = previewScript.replace(new RegExp(`\\${idx + 1}(?!\\d)`, 'g'), item.val);
            });
            previewScript = previewScript.replace(/\$\*/g, parsedParams.map(x => x.val).join(', '));
            closeWorkbench?.();
            runtime.directiveConsole?.enterDebugMode?.(previewScript);
            runtime.directiveConsole?.executeDebugInput?.(previewScript);
        });
        pane.querySelector('#stge-de-params').addEventListener('input', () => syncParamChips(editorEl));
        pane.querySelector('#stge-de-param-chips').addEventListener('click', (e) => {
            const chip = e.target.closest('.stge-de-chip');
            if (!chip) return;
            const token = chip.dataset.token || '';
            const ta = (lastFocusedTplEl && editorEl.contains(lastFocusedTplEl))
                ? lastFocusedTplEl
                : editorEl.querySelector('.stge-de-tpl');
            if (!ta || !token) return;
            const start = ta.selectionStart ?? ta.value.length;
            const end = ta.selectionEnd ?? ta.value.length;
            ta.value = ta.value.slice(0, start) + token + ta.value.slice(end);
            ta.focus();
            ta.setSelectionRange(start + token.length, start + token.length);
        });
        const guideToggleBtn = pane.querySelector('#stge-de-guide-toggle');
        const guideBodyEl = pane.querySelector('#stge-de-guide-body');
        guideToggleBtn?.addEventListener('click', () => {
            if (!guideBodyEl) return;
            const willOpen = guideBodyEl.hidden;
            guideBodyEl.hidden = !willOpen;
            guideToggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
            guideToggleBtn.classList.toggle('is-open', willOpen);
        });
        pane.querySelector('#stge-de-add-variant').addEventListener('click', () => {
            const box = pane.querySelector('#stge-de-variants');
            box.insertAdjacentHTML('beforeend', createVariantRowHtml(''));
            syncVariantHeaders(editorEl);
            const all = box.querySelectorAll('.stge-de-tpl');
            lastFocusedTplEl = all[all.length - 1] || null;
            lastFocusedTplEl?.focus();
        });
        pane.querySelector('#stge-de-variants').addEventListener('focusin', (e) => {
            if (e.target.classList?.contains('stge-de-tpl')) lastFocusedTplEl = e.target;
        });
        pane.querySelector('#stge-de-variants').addEventListener('click', (e) => {
            if (e.target.closest('.stge-de-rm-var')) {
                e.target.closest('.stge-de-variant')?.remove();
                syncVariantHeaders(editorEl);
            }
        });
        pane.querySelector('#stge-dir-export').addEventListener('click', () => {
            const s = getSettings();
            const targetScope = activeScope || 'global';
            const state = readDirectiveScopeState(s, targetScope);
            const payload = { version: 1, scope: targetScope, items: state.customDirectives };
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = 'stge-custom-directives.json'; a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        });
        const fileInput = pane.querySelector('#stge-dir-import-file');
        pane.querySelector('#stge-dir-import').addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', async () => {
            const file = fileInput.files?.[0]; fileInput.value = '';
            if (!file) return;
            try {
                const parsed = JSON.parse(await file.text());
                const items = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.items) ? parsed.items : [...(parsed.global || []), ...(parsed.scoped || [])]);
                const targetScope = activeScope || 'global';
                const s = getSettings(); const list = getScopeListRef(s, targetScope, { create: true });
                let count = 0;
                for (const item of items) {
                    const norm = normalizeCustomDirectiveDef(item, targetScope);
                    if (!norm) continue;
                    const rec = { id: norm.id, name: norm.displayName || norm.name, description: norm.description, example: norm.example, params: norm.params, templates: norm.templates, injectToPrompt: norm.injectToPrompt };
                    const idx = list.findIndex(x => String(x?.name || '').toLowerCase() === norm.name);
                    if (idx >= 0) list[idx] = rec; else list.push(rec);
                    count++;
                }
                saveSettings(); renderList(modal);
                window.toastr?.success(`成功导入 ${count} 条自定义指令`, '指令库');
            } catch (err) { window.toastr?.error(`导入失败：${err?.message || err}`, '指令库'); }
        });

        const listEl = pane.querySelector('#stge-dir-list');
        listEl.addEventListener('click', (e) => {
            if (e.target.closest('[data-no-toggle="1"]')) { e.stopPropagation(); return; }
            const btn = e.target.closest('button[data-act]');
            if (!btn) return;
            e.preventDefault();
            e.stopPropagation();
            const act = btn.dataset.act;
            if (act === 'copy') {
                const txt = btn.dataset.example || '';
                if (navigator.clipboard?.writeText) navigator.clipboard.writeText(txt).catch(() => {});
                else {
                    const tmp = document.createElement('textarea');
                    tmp.value = txt; document.body.appendChild(tmp); tmp.select();
                    try { document.execCommand('copy'); } catch (_) {}
                    tmp.remove();
                }
                window.toastr?.info('已复制指令示例', '指令库');
            } else if (act === 'try') {
                closeWorkbench?.();
                runtime.directiveConsole?.enterDebugMode?.(btn.dataset.example || '');
            } else if (act === 'edit') {
                const scopeKey = btn.dataset.scope || 'global';
                const rawList = getScopeListRef(getSettings(), scopeKey, { create: false });
                const raw = rawList.find(d => String(d?.name || '').toLowerCase() === btn.dataset.name);
                const found = raw ? normalizeCustomDirectiveDef(raw, scopeKey) : null;
                if (found) openEditor(modal, found, scopeKey);
            } else if (act === 'delete') {
                const s = getSettings();
                const targetScope = activeScope || btn.dataset.scope || 'global';
                const list = getScopeListRef(s, targetScope, { create: targetScope !== 'global' });
                const idx = list.findIndex(d => String(d?.name || '').toLowerCase() === btn.dataset.name);
                if (idx >= 0) { list.splice(idx, 1); saveSettings(); renderList(modal); window.toastr?.info(`已删除自定义指令 @${btn.dataset.name}`, '指令库'); }
            } else if (act === 'save-prompt') {
                const key = btn.dataset.key;
                const ta = listEl.querySelector(`textarea[data-prompt-key="${key}"]`);
                if (!ta || !key) return;
                const s = getSettings();
                const targetObj = (activeScope && activeScope !== 'global') ? ensureScopedDirectiveEntry(s, activeScope) : s;
                targetObj.directivePromptOverrides = targetObj.directivePromptOverrides || {};
                const val = ta.value.trim();
                const spec = BUILTIN_DIRECTIVE_REGISTRY.find(x => x.promptKey === key);
                const activeDirs = { ...DEFAULT_ENABLED_DIRECTIVES, ...(targetObj.enabledDirectives || {}) };
                const { sharedEnumSet } = compileDirectivesPrompt({ enabledDirectives: activeDirs, directivePromptOverrides: targetObj.directivePromptOverrides, includeCore: true, includeAudio: true, includeCg: true, includeThought: true });
                const defRule = spec ? formatBuiltinPromptSpec(spec, { activeDirectives: activeDirs, sharedEnums: sharedEnumSet }) : '';
                if (!val || val === defRule) delete targetObj.directivePromptOverrides[key];
                else targetObj.directivePromptOverrides[key] = val;
                saveSettings();
                renderList(modal);
                window.toastr?.success(`已保存 @${key} 的 AI 提示词规则`, '指令库');
            } else if (act === 'reset-prompt') {
                const key = btn.dataset.key;
                const s = getSettings();
                const targetObj = (activeScope && activeScope !== 'global') ? ensureScopedDirectiveEntry(s, activeScope) : s;
                if (targetObj.directivePromptOverrides) delete targetObj.directivePromptOverrides[key];
                saveSettings();
                renderList(modal);
                window.toastr?.info(`已恢复 @${key} 默认 AI 提示词规则`, '指令库');
            }
        });

        listEl.addEventListener('change', (e) => {
            const inp = e.target;
            if (!inp?.dataset?.act) return;
            const s = getSettings();
            if (inp.dataset.act === 'toggle-ai') {
                const isBuiltin = inp.dataset.builtin === '1';
                const key = inp.dataset.key;
                const targetScope = activeScope || 'global';
                if (isBuiltin) {
                    const targetObj = targetScope !== 'global' ? ensureScopedDirectiveEntry(s, targetScope) : s;
                    targetObj.enabledDirectives = { ...DEFAULT_ENABLED_DIRECTIVES, ...(targetObj.enabledDirectives || {}) };
                    targetObj.enabledDirectives[key] = Boolean(inp.checked);
                } else {
                    const list = getScopeListRef(s, targetScope, { create: targetScope !== 'global' });
                    const target = list.find(d => String(d?.name || '').toLowerCase() === key);
                    if (target) target.injectToPrompt = Boolean(inp.checked);
                }
                saveSettings();
                renderList(modal);
            } else if (inp.dataset.act === 'toggle-slide') {
                const targetScope = activeScope || 'global';
                const targetObj = targetScope !== 'global' ? ensureScopedDirectiveEntry(s, targetScope) : s;
                targetObj.enabledDirectives = { ...DEFAULT_ENABLED_DIRECTIVES, ...(targetObj.enabledDirectives || {}) };
                targetObj.enabledDirectives.slide = Boolean(inp.checked);
                saveSettings();
                renderList(modal);
            }
        });

        window.addEventListener('stge-debug-mode-changed', () => { if (document.body.contains(modal)) renderList(modal); });
    };

    return { wire, refresh: renderList, builtinCount: BUILTIN_DIRECTIVE_REGISTRY.length };
}
