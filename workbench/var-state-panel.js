import { getChatScopeInfo } from '../core/constants.js';
import { parseGalDataCues } from '../core/script-parser.js';
import { resolveLatestSnapshot } from '../core/state-snapshot.js';
import {
    DEFAULT_VAR_STATE_TEMPLATE,
    normalizeVarSchemaEntry,
    normalizeVarSchemaList,
    mergeVarSchemas,
    buildVarSchemaMap,
    loadWorldInfoVarConfig,
    saveWorldInfoVarConfig,
    ensureChatVarsInitialized,
    resetChatVarsToInitial,
    replayChatVars,
    resolveEffectiveVariableState,
    collectInitialVarEntries,
    STGE_INITVAR_COMMENT,
    STGE_VAR_RULE_COMMENT,
} from '../core/variable-manager.js';
import { escapeHtml } from '../core/utils.js';

export function bindVarStatePanel({ modal, getSettings, saveSettings, runtime, getPromptScopeKey }) {
    const pane = modal.querySelector('[data-subrule-pane="vars"]');
    if (!pane) return;

    const listEl = pane.querySelector('#stge-wb-var-schema-list');
    const worldStatusEl = pane.querySelector('#stge-wb-var-world-status');
    const liveStripEl = pane.querySelector('#stge-wb-var-live-strip');
    const rulesEl = pane.querySelector('#stge-wb-var-rules');
    const tplEl = pane.querySelector('#stge-wb-var-state-template');
    const mvuBridgeCb = pane.querySelector('#stge-wb-var-bridge-mvu');
    const mvuStatusEl = pane.querySelector('#stge-wb-var-mvu-status');
    const injectCb = pane.querySelector('#stge-wb-inject-var-state');
    const posSel = pane.querySelector('#stge-wb-var-position');
    const depthWrap = pane.querySelector('#stge-wb-var-depth-wrap');
    const depthInput = pane.querySelector('#stge-wb-var-depth');
    const roleWrap = pane.querySelector('#stge-wb-var-role-wrap');
    const roleSel = pane.querySelector('#stge-wb-var-role');
    const localCb = pane.querySelector('#stge-wb-include-local-vars');

    let currentEntries = [];
    let currentPrimaryWorld = '';

    const syncVisibility = () => {
        const pos = posSel?.value || 'follow_stage';
        if (depthWrap) depthWrap.style.display = pos === 'in_chat' ? '' : 'none';
        if (roleWrap) roleWrap.style.display = pos === 'follow_stage' ? 'none' : '';
    };

    const savePluginVars = () => {
        const s = getSettings();
        s.varBridgeMvu = mvuBridgeCb ? Boolean(mvuBridgeCb.checked) : true;
        s.injectVarState = injectCb ? Boolean(injectCb.checked) : true;
        const pos = posSel?.value || 'follow_stage';
        s.varStatePosition = (pos === 'in_chat' || pos === 'before_chat' || pos === 'system_top') ? pos : 'follow_stage';
        const role = roleSel?.value || 'system';
        s.varStateRole = (role === 'user' || role === 'assistant') ? role : 'system';
        s.varStateDepth = Math.max(0, Math.floor(Number(depthInput?.value ?? 1) || 0));
        s.includeNativeLocalVars = localCb ? Boolean(localCb.checked) : true;

        const cleanEntries = normalizeVarSchemaList(currentEntries);
        const rulesText = String(rulesEl?.value || '').trim();
        const scopeKey = getPromptScopeKey();
        if (scopeKey !== 'global') {
            const scopeInfo = getChatScopeInfo(runtime?.tavernBridge?.getContext?.());
            s.scopedConfigs = s.scopedConfigs || {};
            const prev = s.scopedConfigs[scopeKey] || {};
            s.scopedConfigs[scopeKey] = {
                ...prev,
                label: scopeInfo.key === scopeKey ? scopeInfo.label : (prev.label || scopeKey),
                type: scopeInfo.key === scopeKey ? scopeInfo.type : (prev.type || (scopeKey.startsWith('group:') ? 'group' : 'char')),
                varSchemaEntries: cleanEntries,
                varRulesText: rulesText,
            };
        } else {
            s.varSchemaEntries = cleanEntries;
            s.varRulesText = rulesText;
        }
        runtime?.tavernBridge?.setVarSchemaMap?.(buildVarSchemaMap(cleanEntries));
        saveSettings();
        syncVisibility();
        renderLiveStrip();
    };

    const readRowsFromDom = () => {
        if (!listEl) return;
        const rows = [...listEl.querySelectorAll('.stge-var-row')];
        currentEntries = rows.map((row) => normalizeVarSchemaEntry({
            scope: row.querySelector('[data-f="scope"]')?.value || 'floor',
            path: row.querySelector('[data-f="key"]')?.value || '',
            initial: row.querySelector('[data-f="initial"]')?.value ?? '',
            min: row.querySelector('[data-f="min"]')?.value ?? '',
            max: row.querySelector('[data-f="max"]')?.value ?? '',
            description: row.querySelector('[data-f="desc"]')?.value || '',
        })).filter(Boolean);
    };

    const renderRows = () => {
        if (!listEl) return;
        if (currentEntries.length === 0) {
            listEl.innerHTML = '<div class="stge-var-empty">尚未定义变量。点击「新增变量」添加，或点「保存到世界书」随角色卡一起导出。</div>';
            return;
        }
        listEl.innerHTML = currentEntries.map((e, idx) => `
            <div class="stge-var-row" data-idx="${idx}">
                <select class="text_pole stge-var-scope" data-f="scope" title="作用域">
                    <option value="floor" ${e.scope === 'floor' ? 'selected' : ''}>楼层</option>
                    <option value="local" ${e.scope === 'local' ? 'selected' : ''}>local:</option>
                    <option value="global" ${e.scope === 'global' ? 'selected' : ''}>global:</option>
                </select>
                <input type="text" class="text_pole stge-var-key" data-f="key" value="${escapeHtml(e.key)}" placeholder="如 Alice.好感度" />
                <input type="text" class="text_pole stge-var-init" data-f="initial" value="${escapeHtml(String(e.initial ?? ''))}" placeholder="初始值" />
                <input type="number" class="text_pole stge-var-bound" data-f="min" value="${e.min !== null && e.min !== undefined ? escapeHtml(String(e.min)) : ''}" placeholder="最小" />
                <input type="number" class="text_pole stge-var-bound" data-f="max" value="${e.max !== null && e.max !== undefined ? escapeHtml(String(e.max)) : ''}" placeholder="最大" />
                <input type="text" class="text_pole stge-var-desc" data-f="desc" value="${escapeHtml(e.description || '')}" placeholder="说明/触发条件（发给 AI）" />
                <button type="button" class="menu_button stge-var-del" data-del="${idx}" title="删除此变量"><i class="fa-solid fa-trash-can"></i></button>
            </div>
        `).join('');
    };

    const flattenStatData = (obj, prefix = '', outMap = {}) => {
        if (!obj || typeof obj !== 'object') return outMap;
        for (const [k, v] of Object.entries(obj)) {
            if (k.startsWith('$') || k === '_meta') continue;
            const nextKey = prefix ? `${prefix}.${k}` : k;
            if (Array.isArray(v)) {
                outMap[nextKey] = v.length > 0 ? v[0] : '';
            } else if (v && typeof v === 'object') {
                flattenStatData(v, nextKey, outMap);
            } else {
                outMap[nextKey] = v;
            }
        }
        return outMap;
    };

    const renderMvuStatus = () => {
        if (!mvuStatusEl) return;
        const s = getSettings();
        const bridgeOn = s.varBridgeMvu !== false;
        const mvuApi = runtime?.tavernBridge?.getMvuApi?.();
        const mvuCtx = bridgeOn ? runtime?.tavernBridge?.readMvuData?.() : null;
        if (!bridgeOn) {
            mvuStatusEl.textContent = '当前使用 STGE 独立变量模式';
            mvuStatusEl.style.color = '';
        } else if (mvuCtx) {
            mvuStatusEl.textContent = '已桥接 MVU：@var 读写当前楼层 stat_data，并自动跳过 STGE 重复注入';
            mvuStatusEl.style.color = '#7fd8a6';
        } else if (mvuApi) {
            mvuStatusEl.textContent = '已检测到 MVU，但当前对话无 stat_data（暂回退 STGE 独立模式）';
            mvuStatusEl.style.color = '#e6c57a';
        } else {
            mvuStatusEl.textContent = '未检测到 window.Mvu（自动回退 STGE 独立模式）';
            mvuStatusEl.style.color = '#e6c57a';
        }
    };

    const renderLiveStrip = () => {
        if (!liveStripEl) return;
        const ctx = runtime?.tavernBridge?.getContext?.() || {};
        const s = getSettings();
        renderMvuStatus();
        if (s.varBridgeMvu !== false) {
            const mvuCtx = runtime?.tavernBridge?.readMvuData?.();
            if (mvuCtx?.data?.stat_data) {
                const flat = flattenStatData(mvuCtx.data.stat_data);
                const entries = Object.entries(flat);
                if (entries.length === 0) {
                    liveStripEl.innerHTML = '<span style="opacity:0.7;">MVU stat_data 为空</span>';
                } else {
                    liveStripEl.innerHTML = entries.slice(0, 60)
                        .map(([k, v]) => `<span class="stge-dir-pill">[MVU] ${escapeHtml(k)} = ${escapeHtml(String(v))}</span>`)
                        .join('');
                }
                return;
            }
        }
        const snap = resolveLatestSnapshot(
            ctx.chat,
            (ctx.chat?.length || 1) - 1,
            (raw) => parseGalDataCues(raw, {
                preSanitizePatterns: s.preSanitizePatterns,
                statusDrawerPatterns: s.statusDrawerPatterns,
            })
        );
        const effSchema = collectInitialVarEntries(currentEntries, ctx.chat || []);
        const { valuesObj, hasVars } = resolveEffectiveVariableState({
            schemaEntries: effSchema,
            snapshotVars: snap?.vars || null,
            chatMetadata: ctx.chatMetadata || null,
            globalVars: ctx.extensionSettings?.variables?.global || null,
            includeNativeLocalVars: s.includeNativeLocalVars !== false,
        });
        if (!hasVars) {
            liveStripEl.innerHTML = '<span style="opacity:0.7;">当前聊天尚无运行态变量值</span>';
            return;
        }
        liveStripEl.innerHTML = Object.entries(valuesObj)
            .map(([k, v]) => `<span class="stge-dir-pill">${escapeHtml(k)} = ${escapeHtml(String(v))}</span>`)
            .join('');
    };

    const refreshPanel = async () => {
        const s = getSettings();
        const ctx = runtime?.tavernBridge?.getContext?.() || {};
        const scopeKey = getPromptScopeKey();
        const scoped = scopeKey !== 'global' ? s.scopedConfigs?.[scopeKey] : null;

        if (mvuBridgeCb) mvuBridgeCb.checked = s.varBridgeMvu !== false;
        if (injectCb) injectCb.checked = s.injectVarState !== false;
        if (posSel) posSel.value = s.varStatePosition || 'follow_stage';
        if (depthInput) depthInput.value = String(s.varStateDepth ?? 1);
        if (roleSel) roleSel.value = s.varStateRole || 'system';
        if (localCb) localCb.checked = s.includeNativeLocalVars !== false;
        syncVisibility();

        const wiCfg = await loadWorldInfoVarConfig(ctx);
        currentPrimaryWorld = wiCfg.primaryWorld || '';
        const pluginEntries = Array.isArray(scoped?.varSchemaEntries) && scoped.varSchemaEntries.length > 0
            ? scoped.varSchemaEntries
            : (Array.isArray(s.varSchemaEntries) ? s.varSchemaEntries : []);
        const pluginRules = (typeof scoped?.varRulesText === 'string' && scoped.varRulesText.trim())
            ? scoped.varRulesText
            : String(s.varRulesText || '');

        currentEntries = mergeVarSchemas(pluginEntries, wiCfg.entries);
        if (rulesEl) rulesEl.value = wiCfg.rulesText || pluginRules || '';
        if (tplEl && !tplEl.value.trim()) {
            const scopedTpl = scoped?.promptTemplates?.varStateTemplate;
            tplEl.value = (scopedTpl && scopedTpl.trim()) ? scopedTpl : (s.varStateTemplate || DEFAULT_VAR_STATE_TEMPLATE);
        }

        if (worldStatusEl) {
            if (currentPrimaryWorld) {
                const srcNote = wiCfg.sourceWorld
                    ? `已读取世界书「${currentPrimaryWorld}」（条目 ${STGE_INITVAR_COMMENT} / ${STGE_VAR_RULE_COMMENT}）`
                    : `已绑定世界书「${currentPrimaryWorld}」（点击「保存到世界书」即可写入，随角色卡导出）`;
                worldStatusEl.textContent = srcNote;
            } else {
                worldStatusEl.textContent = '当前角色未绑定世界书（暂存于插件配置作用域；绑定世界书后可一键写回随卡导出）';
            }
        }
        renderRows();
        renderLiveStrip();
    };

    listEl?.addEventListener('input', () => {
        readRowsFromDom();
        savePluginVars();
    });
    listEl?.addEventListener('change', () => {
        readRowsFromDom();
        savePluginVars();
    });
    listEl?.addEventListener('click', (e) => {
        const delBtn = e.target.closest('[data-del]');
        if (!delBtn) return;
        const idx = Number(delBtn.dataset.del);
        if (Number.isInteger(idx) && idx >= 0 && idx < currentEntries.length) {
            currentEntries.splice(idx, 1);
            renderRows();
            savePluginVars();
        }
    });

    pane.querySelector('#stge-wb-var-add')?.addEventListener('click', () => {
        currentEntries.push({ scope: 'floor', key: '', fullPath: '', initial: 0, min: null, max: null, description: '' });
        renderRows();
        const inputs = listEl?.querySelectorAll('.stge-var-key');
        inputs?.[inputs.length - 1]?.focus();
    });

    [mvuBridgeCb, injectCb, posSel, depthInput, roleSel, localCb, rulesEl].forEach((el) => {
        el?.addEventListener('change', savePluginVars);
    });
    rulesEl?.addEventListener('input', savePluginVars);

    pane.querySelector('#stge-wb-var-save-wi')?.addEventListener('click', async () => {
        readRowsFromDom();
        savePluginVars();
        const ctx = runtime?.tavernBridge?.getContext?.() || {};
        const res = await saveWorldInfoVarConfig(ctx, {
            entries: currentEntries,
            rulesText: rulesEl?.value || '',
            targetWorldName: currentPrimaryWorld,
        });
        if (res.ok) {
            window.toastr?.success(`已写入世界书「${res.worldName}」的 ${STGE_INITVAR_COMMENT} 与 ${STGE_VAR_RULE_COMMENT}（默认禁用避免重复注入）`, 'ST Galgame Engine');
            await refreshPanel();
        } else if (res.reason === 'no_bound_world') {
            window.toastr?.warning('当前角色或聊天未绑定世界书，请先在角色卡绑定一本世界书后再点写入。', 'ST Galgame Engine');
        } else {
            window.toastr?.error(`写入世界书失败：${res.reason || '未知错误'}`, 'ST Galgame Engine');
        }
    });

    pane.querySelector('#stge-wb-var-reload-wi')?.addEventListener('click', async () => {
        await refreshPanel();
        const ctx = runtime?.tavernBridge?.getContext?.() || {};
        const res = ensureChatVarsInitialized(ctx, currentEntries);
        try { if (res.initialized && typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch {}
        renderLiveStrip();
        window.toastr?.info(`已重新读取初始变量（共 ${currentEntries.length} 项）并补全首楼快照`, 'ST Galgame Engine');
    });

    pane.querySelector('#stge-wb-var-replay')?.addEventListener('click', async () => {
        readRowsFromDom();
        const ctx = runtime?.tavernBridge?.getContext?.() || {};
        const s = getSettings();
        const res = replayChatVars(ctx, currentEntries, (raw) => parseGalDataCues(raw, {
            preSanitizePatterns: s.preSanitizePatterns,
            statusDrawerPatterns: s.statusDrawerPatterns,
        }));
        try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch {}
        renderLiveStrip();
        window.toastr?.success(`已从第 0 楼重演 ${res.replayedFloors} 层演出变量快照`, 'ST Galgame Engine');
    });

    pane.querySelector('#stge-wb-var-reset-chat')?.addEventListener('click', async () => {
        readRowsFromDom();
        const ctx = runtime?.tavernBridge?.getContext?.() || {};
        resetChatVarsToInitial(ctx, currentEntries);
        try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch {}
        renderLiveStrip();
        window.toastr?.info('已将当前聊天变量重置为初始值', 'ST Galgame Engine');
    });

    modal._refreshVarStatePanel = refreshPanel;
    refreshPanel();
}
