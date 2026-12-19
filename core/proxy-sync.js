import { getProxyRoot } from './proxy-config.js';
import { getRequestHeaders } from './st-context.js';

export function applyStgePatchToSettings(settings, patch) {
    if (!settings || typeof settings !== 'object' || !patch || typeof patch !== 'object') {
        return { changed: false, bgAdded: 0, audioAdded: 0, directivesUpserted: 0, togglesUpdated: 0 };
    }
    const scope = String(patch.scope || 'global').trim() || 'global';
    let target = settings;
    if (scope !== 'global') {
        if (!settings.scopedConfigs || typeof settings.scopedConfigs !== 'object') settings.scopedConfigs = {};
        if (!settings.scopedConfigs[scope] || typeof settings.scopedConfigs[scope] !== 'object') {
            settings.scopedConfigs[scope] = {};
        }
        target = settings.scopedConfigs[scope];
    }

    let bgAdded = 0;
    let bgRenamed = 0;
    let audioAdded = 0;
    let audioRenamed = 0;
    let directivesUpserted = 0;
    let togglesUpdated = 0;
    let templatesUpdated = 0;

    if (patch.bgRenames && typeof patch.bgRenames === 'object' && target.bgMappings && typeof target.bgMappings === 'object') {
        for (const [oldTag, newTag] of Object.entries(patch.bgRenames)) {
            const oldK = String(oldTag || '').trim();
            const newK = String(newTag || '').trim();
            if (!oldK || !newK || oldK === newK) continue;
            if (Object.prototype.hasOwnProperty.call(target.bgMappings, oldK)) {
                const url = target.bgMappings[oldK];
                delete target.bgMappings[oldK];
                if (url) target.bgMappings[newK] = url;
                bgRenamed++;
            }
        }
    }

    if (patch.bgMappings && typeof patch.bgMappings === 'object') {
        if (!target.bgMappings || typeof target.bgMappings !== 'object') target.bgMappings = {};
        for (const [tag, url] of Object.entries(patch.bgMappings)) {
            const k = String(tag || '').trim();
            const v = String(url || '').trim();
            if (!k || !v) continue;
            if (target.bgMappings[k] !== v) {
                target.bgMappings[k] = v;
                bgAdded++;
            }
        }
    }

    if (patch.audioRenames && typeof patch.audioRenames === 'object' && target.audioPools && typeof target.audioPools === 'object') {
        for (const ch of ['bgm', 'amb', 'sfx']) {
            const map = patch.audioRenames[ch];
            const pool = target.audioPools[ch];
            if (!map || typeof map !== 'object' || !pool || typeof pool !== 'object') continue;
            for (const [oldTag, newTag] of Object.entries(map)) {
                const oldK = String(oldTag || '').trim();
                const newK = String(newTag || '').trim();
                if (!oldK || !newK || oldK === newK) continue;
                if (!Object.prototype.hasOwnProperty.call(pool, oldK)) continue;
                const oldList = Array.isArray(pool[oldK]) ? pool[oldK] : (pool[oldK] ? [pool[oldK]] : []);
                const existingNew = Array.isArray(pool[newK]) ? [...pool[newK]] : (pool[newK] ? [pool[newK]] : []);
                for (const u of oldList) {
                    if (u && !existingNew.includes(u)) existingNew.push(u);
                }
                delete pool[oldK];
                if (existingNew.length) pool[newK] = existingNew;
                audioRenamed++;
            }
        }
    }

    if (patch.audioPools && typeof patch.audioPools === 'object') {
        if (!target.audioPools || typeof target.audioPools !== 'object') target.audioPools = { bgm: {}, amb: {}, sfx: {} };
        for (const ch of ['bgm', 'amb', 'sfx']) {
            const incoming = patch.audioPools[ch];
            if (!incoming || typeof incoming !== 'object') continue;
            if (!target.audioPools[ch] || typeof target.audioPools[ch] !== 'object') target.audioPools[ch] = {};
            for (const [tag, urls] of Object.entries(incoming)) {
                const k = String(tag || '').trim();
                if (!k) continue;
                const list = Array.isArray(urls) ? urls : [urls];
                const existing = Array.isArray(target.audioPools[ch][k])
                    ? [...target.audioPools[ch][k]]
                    : (target.audioPools[ch][k] ? [target.audioPools[ch][k]] : []);
                let added = false;
                for (const rawU of list) {
                    const u = String(rawU || '').trim();
                    if (u && !existing.includes(u)) {
                        existing.push(u);
                        audioAdded++;
                        added = true;
                    }
                }
                if (added) target.audioPools[ch][k] = existing;
            }
        }
    }

    if (Array.isArray(patch.customDirectives) && patch.customDirectives.length) {
        if (!Array.isArray(target.customDirectives)) target.customDirectives = [];
        for (const rawDef of patch.customDirectives) {
            const name = String(rawDef?.name || '').trim();
            if (!name) continue;
            const lower = name.toLowerCase();
            const idx = target.customDirectives.findIndex((d) => String(d?.name || '').trim().toLowerCase() === lower);
            const entry = { ...rawDef, scope };
            if (idx >= 0) target.customDirectives[idx] = entry;
            else target.customDirectives.push(entry);
            directivesUpserted++;
        }
    }

    if (patch.enabledDirectives && typeof patch.enabledDirectives === 'object') {
        if (!target.enabledDirectives || typeof target.enabledDirectives !== 'object') target.enabledDirectives = {};
        for (const [k, v] of Object.entries(patch.enabledDirectives)) {
            const key = String(k || '').trim();
            if (!key) continue;
            const boolVal = Boolean(v);
            if (target.enabledDirectives[key] !== boolVal) {
                target.enabledDirectives[key] = boolVal;
                togglesUpdated++;
            }
        }
    }

    const ALLOWED_PROMPT_TEMPLATES = [
        'directorPromptTemplate',
        'stageStateTemplate',
        'takeoverContinuePrompt',
        'takeoverBranchPrompt',
        'choiceNudgeSoftTemplate',
        'choiceNudgeHardTemplate',
    ];
    if (patch.promptTemplates && typeof patch.promptTemplates === 'object') {
        if (scope === 'global') {
            for (const [k, v] of Object.entries(patch.promptTemplates)) {
                if (!ALLOWED_PROMPT_TEMPLATES.includes(k)) continue;
                const val = String(v ?? '');
                if (target[k] !== val) { target[k] = val; templatesUpdated++; }
            }
        } else {
            if (!target.promptTemplates || typeof target.promptTemplates !== 'object') target.promptTemplates = {};
            for (const [k, v] of Object.entries(patch.promptTemplates)) {
                if (!ALLOWED_PROMPT_TEMPLATES.includes(k)) continue;
                const val = String(v ?? '');
                if (target.promptTemplates[k] !== val) { target.promptTemplates[k] = val; templatesUpdated++; }
            }
        }
    }


    const changed = (bgAdded + bgRenamed + audioAdded + audioRenamed + directivesUpserted + togglesUpdated + templatesUpdated) > 0;
    return { changed, scope, bgAdded, bgRenamed, audioAdded, audioRenamed, directivesUpserted, togglesUpdated, templatesUpdated };
}

let _eventSource = null;
let _opts = null;
const _appliedIds = new Set();

async function ackPatchRemote(base, id) {
    try {
        await fetch(`${base}/mcp/patches/${encodeURIComponent(id)}/ack`, {
            method: 'POST',
            headers: getRequestHeaders(),
        });
    } catch { /* ignore */ }
}


export async function executeStReload(stReload, deps = {}) {
    if (!stReload || typeof stReload !== 'object') return { ok: false, skipped: true };
    const type = String(stReload.type || '').trim();
    const name = String(stReload.name || '').trim();
    const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
    const importModule = deps.importModule || ((p) => import(`${origin}${p}`));
    const getContext = deps.getContext || (() => (typeof window !== 'undefined' ? window.SillyTavern?.getContext?.() : null));
    const getHeaders = deps.getHeaders || (() => getRequestHeaders());
    const fetchFn = deps.fetchFn || ((...a) => fetch(...a));
    const toastr = deps.toastr !== undefined ? deps.toastr : (typeof window !== 'undefined' ? window.toastr : null);
    const getEditorWorldbookName = deps.getEditorWorldbookName || (() => {
        try {
            const $ = typeof window !== 'undefined' ? window.jQuery : null;
            if (!$) return '';
            const $sel = $('#world_editor_select');
            const v = $sel.val();
            return v !== '' && v != null ? $sel.find(':selected').text().trim() : '';
        } catch { return ''; }
    });

    try {
        if (type === 'worldbook') {
            const wi = await importModule('/scripts/world-info.js');
            if (name && typeof wi?.worldInfoCache?.delete === 'function') {
                wi.worldInfoCache.delete(name);
            } else {
                wi?.worldInfoCache?.clear?.();
            }
            await wi?.updateWorldInfoList?.();
            const editorName = getEditorWorldbookName();
            const editorReloaded = Boolean(editorName && (!name || editorName === name) && typeof wi?.reloadEditor === 'function');
            if (editorReloaded) {
                wi.reloadEditor(editorName, true);
            }
            if (name && typeof wi?.loadWorldInfo === 'function') {
                if (!Array.isArray(wi.selected_world_info) || wi.selected_world_info.includes(name)) {
                    await wi.loadWorldInfo(name).catch(() => null);
                }
            } else if (!name && Array.isArray(wi?.selected_world_info) && typeof wi?.loadWorldInfo === 'function') {
                await Promise.all(wi.selected_world_info.map((n) => wi.loadWorldInfo(n).catch(() => null)));
            }
            toastr?.success(name ? `世界书「${name}」已热重载` : '世界书已热重载', 'ST Galgame Engine');
            return { ok: true, type, name, editorReloaded };
        }

        if (type === 'preset') {
            const pmMod = await importModule('/scripts/preset-manager.js');
            const pm = pmMod?.getPresetManager?.('openai');
            const cur = pm?.getSelectedPresetName?.() || '';
            const targetName = name || cur;
            let listUpdated = false;
            let reselected = false;
            if (pm && targetName) {
                const res = await fetchFn(`${origin}/api/settings/get`, {
                    method: 'POST',
                    headers: getHeaders(),
                    cache: 'no-cache',
                });
                if (res?.ok) {
                    const data = await res.json();
                    const namesMap = data?.openai_settings?.preset_names;
                    const presetsArr = data?.openai_settings?.presets;
                    if (namesMap && Array.isArray(presetsArr)) {
                        const idx = namesMap[targetName];
                        const presetObj = idx !== undefined ? presetsArr[idx] : undefined;
                        if (presetObj && typeof pm.updateList === 'function') {
                            pm.updateList(targetName, presetObj);
                            listUpdated = true;
                        }
                    }
                }
                if (cur && cur === targetName && typeof pm.selectPreset === 'function') {
                    const val = typeof pm.findPreset === 'function' ? pm.findPreset(targetName) : targetName;
                    if (val !== undefined && val !== null) {
                        await pm.selectPreset(val);
                        reselected = true;
                    }
                }
            }
            toastr?.success(
                reselected ? `预设「${targetName}」已热重载并生效` : (targetName ? `预设「${targetName}」已同步到列表` : '预设已同步'),
                'ST Galgame Engine',
            );
            return { ok: true, type, name: targetName, listUpdated, reselected };
        }

        if (type === 'character') {
            const ctx = getContext();
            if (typeof ctx?.getCharacters === 'function') {
                await ctx.getCharacters();
            }
            toastr?.success(name ? `角色卡「${name}」已刷新` : '角色卡列表已刷新', 'ST Galgame Engine');
            return { ok: true, type, name };
        }

        if (type === 'theme') {
            const customCss = typeof stReload.customCss === 'string' ? stReload.customCss : undefined;
            const doc = deps.document !== undefined ? deps.document : (typeof document !== 'undefined' ? document : null);
            let pu = null;
            try { pu = await importModule('/scripts/power-user.js'); } catch { /* ignore */ }
            const activeTheme = String(pu?.power_user?.theme || '').trim();
            const isActive = !activeTheme || !name || activeTheme === name;
            let cssApplied = false;
            if (isActive && customCss !== undefined) {
                if (pu?.power_user) pu.power_user.custom_css = customCss;
                if (doc) {
                    const textarea = doc.getElementById('customCSS');
                    if (textarea) textarea.value = customCss;
                    let style = doc.getElementById('custom-style');
                    if (!style && doc.head) {
                        style = doc.createElement('style');
                        style.setAttribute('type', 'text/css');
                        style.setAttribute('id', 'custom-style');
                        doc.head.appendChild(style);
                    }
                    if (style) {
                        style.textContent = customCss;
                        cssApplied = true;
                    }
                }
                const ctx = getContext();
                try { ctx?.saveSettingsDebounced?.(); } catch { /* ignore */ }
            }
            if (cssApplied) {
                toastr?.success(name ? `主题「${name}」CSS 已实时生效` : '主题 CSS 已实时生效', 'ST Galgame Engine');
            } else {
                toastr?.info(
                    name ? `主题「${name}」已写入磁盘（非当前激活主题，切换后生效）` : '主题已写入磁盘，切换后生效',
                    'ST Galgame Engine',
                );
            }
            return { ok: true, type, name, isActive, cssApplied };
        }


        if (type === 'qr') {
            const label = String(stReload.label || stReload.qr?.label || '').trim();
            const qr = stReload.qr && typeof stReload.qr === 'object' ? stReload.qr : null;
            const api = deps.quickReplyApi !== undefined ? deps.quickReplyApi : (typeof globalThis !== 'undefined' ? globalThis.quickReplyApi : null);
            let liveUpdated = false;
            if (api && name && label && qr) {
                if (typeof api.getSetByName === 'function' && !api.getSetByName(name) && typeof api.createSet === 'function') {
                    await api.createSet(name, {});
                }
                const props = {
                    icon: qr.icon,
                    showLabel: qr.showLabel,
                    message: qr.message,
                    title: qr.title,
                    isHidden: qr.isHidden,
                    executeOnStartup: qr.executeOnStartup,
                    executeOnUser: qr.executeOnUser,
                    executeOnAi: qr.executeOnAi,
                    executeOnChatChange: qr.executeOnChatChange,
                    executeOnGroupMemberDraft: qr.executeOnGroupMemberDraft,
                    executeOnNewChat: qr.executeOnNewChat,
                    executeBeforeGeneration: qr.executeBeforeGeneration,
                    automationId: qr.automationId,
                };
                const existing = typeof api.getQrByLabel === 'function' ? api.getQrByLabel(name, label) : null;
                if (existing && typeof api.updateQuickReply === 'function') {
                    api.updateQuickReply(name, label, props);
                    liveUpdated = true;
                } else if (typeof api.createQuickReply === 'function') {
                    api.createQuickReply(name, label, props);
                    liveUpdated = true;
                }
            }
            if (liveUpdated) {
                toastr?.success(`快捷回复「${name} / ${label}」已热更新`, 'ST Galgame Engine');
            } else {
                toastr?.info(`快捷回复「${name}${label ? ' / ' + label : ''}」已写入磁盘，刷新页面后生效`, 'ST Galgame Engine');
            }
            return { ok: true, type, name, label, liveUpdated };
        }

        return { ok: false, skipped: true, type, name };
    } catch (err) {
        console.warn('[STGE] stReload failed:', type, name, err);
        return { ok: false, type, name, error: err?.message || String(err) };
    }
}

async function handleIncomingPatches(patches) {
    if (!Array.isArray(patches) || !patches.length || !_opts) return;
    const base = getProxyRoot();
    for (const patch of patches) {
        if (!patch?.id || _appliedIds.has(patch.id)) continue;
        _appliedIds.add(patch.id);
        const s = _opts.getSettings?.();
        const summary = applyStgePatchToSettings(s, patch);
        if (summary.changed) {
            _opts.saveSettings?.();
            try { _opts.onApplied?.(patch, summary); } catch { /* ignore */ }
            const parts = [];
            if (summary.bgAdded) parts.push(`背景+${summary.bgAdded}`);
            if (summary.bgRenamed) parts.push(`背景标签优化${summary.bgRenamed}`);
            if (summary.audioAdded) parts.push(`音频+${summary.audioAdded}`);
            if (summary.audioRenamed) parts.push(`音频标签优化${summary.audioRenamed}`);
            if (summary.directivesUpserted) parts.push(`自定义指令+${summary.directivesUpserted}`);
            if (summary.togglesUpdated) parts.push(`开关+${summary.togglesUpdated}`);
            if (summary.templatesUpdated) parts.push(`模板+${summary.templatesUpdated}`);
            const label = patch.note || `热同步 (${summary.scope})`;
            window.toastr?.success(`${label}：${parts.join('，')}`, 'ST Galgame Engine');
        }
        if (patch.stReload && typeof patch.stReload === 'object') {
            await executeStReload(patch.stReload);
        }
        await ackPatchRemote(base, patch.id);
    }
}


let _slashSyncTimer = null;
async function syncSlashCommandsToProxy(base) {
    try {
        const origin = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
        const mod = await import(`${origin}/scripts/slash-commands/SlashCommandParser.js`);
        const rawMap = mod?.SlashCommandParser?.commands;
        if (!rawMap || typeof rawMap !== 'object') return;
        const seen = new Set();
        const commands = [];
        for (const cmd of Object.values(rawMap)) {
            if (!cmd || !cmd.name || seen.has(cmd.name)) continue;
            seen.add(cmd.name);
            commands.push({
                name: String(cmd.name),
                aliases: Array.isArray(cmd.aliases) ? cmd.aliases.map(String) : [],
                helpString: String(cmd.helpString || ''),
                namedArgs: Array.isArray(cmd.namedArgumentList)
                    ? cmd.namedArgumentList.map((a) => ({ name: String(a.name || ''), required: Boolean(a.isRequired) })).filter((a) => a.name)
                    : [],
                unnamedArgs: Array.isArray(cmd.unnamedArgumentList)
                    ? cmd.unnamedArgumentList.map((a) => ({ description: String(a.description || '').slice(0, 80), required: Boolean(a.isRequired) }))
                    : [],
            });
        }
        if (!commands.length) return;
        await fetch(`${base}/mcp/slash-commands`, {
            method: 'POST',
            headers: { ...getRequestHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ commands }),
        });
    } catch { /* silent */ }
}

export function stopProxyHotSync() {
    if (_eventSource) {
        try { _eventSource.close(); } catch { /* ignore */ }
        _eventSource = null;
    }
}

export function startProxyHotSync(opts) {
    _opts = opts || _opts;
    stopProxyHotSync();
    if (!_opts || typeof window === 'undefined') return;
    const base = getProxyRoot();

    // 1. Pull any patches queued while SillyTavern was closed
    fetch(`${base}/mcp/patches/pending`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => { if (data?.ok && Array.isArray(data.patches)) return handleIncomingPatches(data.patches); })
        .catch(() => {});

    // 2. Subscribe to live SSE updates
    if (typeof EventSource === 'function') {
        try {
            const es = new EventSource(`${base}/mcp/events`);
            es.addEventListener('patch', (ev) => {
                try {
                    const data = JSON.parse(ev.data || '{}');
                    if (Array.isArray(data.patches)) handleIncomingPatches(data.patches);
                } catch { /* ignore */ }
            });
            es.onerror = () => { /* EventSource auto-retries silently */ };
            _eventSource = es;
        } catch { /* ignore */ }
    }

    // 3. Push live SlashCommandParser registry snapshot for MCP command validation & lookup
    if (_slashSyncTimer) clearTimeout(_slashSyncTimer);
    _slashSyncTimer = setTimeout(() => { syncSlashCommandsToProxy(base); }, 1500);
}

export function restartProxyHotSync() {
    if (_opts) startProxyHotSync(_opts);
}

