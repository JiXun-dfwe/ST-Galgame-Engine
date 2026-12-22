import { getProxyRoot } from './proxy-config.js';
import { getRequestHeaders } from './st-context.js';
import { DEFAULT_SPRITE_BASE_PROMPT } from './constants.js';
import { readBlobAsDataUrl, escapeHtml as escapeBannerHtml } from './utils.js';
import { autoLayoutStoryGraph, normalizeStoryGraph } from './story-graph.js';
let _injectedGenerateWithRef = null;
async function runGenerateWithReference(args) {
    if (typeof _injectedGenerateWithRef === 'function') return _injectedGenerateWithRef(args);
    const mod = await import('../workbench/image-api-adapter.js');
    return mod.generateWithReference(args);
}

function cleanTagKey(raw) {
    let k = String(raw ?? '').trim();
    while (
        k.length >= 2 &&
        ((k.startsWith('"') && k.endsWith('"')) ||
            (k.startsWith("'") && k.endsWith("'")) ||
            (k.startsWith('“') && k.endsWith('”')))
    ) {
        k = k.slice(1, -1).trim();
    }
    return k;
}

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
    let spriteTagsUpdated = 0;
    let storyGraphUpdated = 0;

    if (patch.bgRenames && typeof patch.bgRenames === 'object' && target.bgMappings && typeof target.bgMappings === 'object') {
        for (const [oldTag, newTag] of Object.entries(patch.bgRenames)) {
            const rawOldK = String(oldTag || '').trim();
            const oldK = Object.prototype.hasOwnProperty.call(target.bgMappings, rawOldK) ? rawOldK : cleanTagKey(rawOldK);
            const newK = cleanTagKey(newTag);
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
            const k = cleanTagKey(tag);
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
                const rawOldK = String(oldTag || '').trim();
                const oldK = Object.prototype.hasOwnProperty.call(pool, rawOldK) ? rawOldK : cleanTagKey(rawOldK);
                const newK = cleanTagKey(newTag);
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
                const k = cleanTagKey(tag);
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
        'storyExitPromptTemplate',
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


    if (patch.spriteTagMap && typeof patch.spriteTagMap === 'object' && !Array.isArray(patch.spriteTagMap)) {
        if (!settings.spriteTagMap || typeof settings.spriteTagMap !== 'object' || Array.isArray(settings.spriteTagMap)) {
            settings.spriteTagMap = {};
        }
        for (const [rawFolder, folderPatch] of Object.entries(patch.spriteTagMap)) {
            const folder = String(rawFolder ?? '').trim();
            if (!folder || !folderPatch || typeof folderPatch !== 'object' || Array.isArray(folderPatch)) continue;
            if (!settings.spriteTagMap[folder] || typeof settings.spriteTagMap[folder] !== 'object') {
                settings.spriteTagMap[folder] = {};
            }
            const folderTarget = settings.spriteTagMap[folder];
            for (const [rawName, cfg] of Object.entries(folderPatch)) {
                const spriteName = String(rawName ?? '').trim();
                if (!spriteName || !cfg || typeof cfg !== 'object' || Array.isArray(cfg)) continue;
                const prev = (folderTarget[spriteName] && typeof folderTarget[spriteName] === 'object') ? folderTarget[spriteName] : null;
                const next = prev ? { ...prev } : {};
                let entryChanged = false;

                if (Object.prototype.hasOwnProperty.call(cfg, 'tags') && Array.isArray(cfg.tags)) {
                    const seen = new Set();
                    const cleaned = [];
                    for (const rawTag of cfg.tags) {
                        const t = cleanTagKey(rawTag);
                        if (!t) continue;
                        const lower = t.toLowerCase();
                        if (seen.has(lower)) continue;
                        seen.add(lower);
                        cleaned.push(t);
                    }
                    const prevTags = Array.isArray(prev?.tags) ? prev.tags : null;
                    if (cleaned.length > 0) {
                        const same = prevTags && prevTags.length === cleaned.length && prevTags.every((v, i) => v === cleaned[i]);
                        if (!same) {
                            next.tags = cleaned;
                            entryChanged = true;
                        }
                    } else if (prev && Object.prototype.hasOwnProperty.call(prev, 'tags')) {
                        delete next.tags;
                        entryChanged = true;
                    }
                }

                if (typeof cfg.isDefault === 'boolean') {
                    if (cfg.isDefault) {
                        for (const k of Object.keys(folderTarget)) {
                            if (k !== spriteName && folderTarget[k] && typeof folderTarget[k] === 'object' && folderTarget[k].isDefault) {
                                delete folderTarget[k].isDefault;
                                if (Object.keys(folderTarget[k]).length === 0) delete folderTarget[k];
                                spriteTagsUpdated++;
                            }
                        }
                        if (!prev?.isDefault) {
                            next.isDefault = true;
                            entryChanged = true;
                        }
                    } else if (prev?.isDefault) {
                        delete next.isDefault;
                        entryChanged = true;
                    }
                }

                if (entryChanged) {
                    if (Object.keys(next).length > 0) folderTarget[spriteName] = next;
                    else delete folderTarget[spriteName];
                    spriteTagsUpdated++;
                }
            }
            if (Object.keys(folderTarget).length === 0) delete settings.spriteTagMap[folder];
        }
    }

    if (patch.storyGraph && typeof patch.storyGraph === 'object') {
        target.storyGraph = autoLayoutStoryGraph(normalizeStoryGraph(patch.storyGraph), { force: false });
        storyGraphUpdated = 1;
    }

    const changed = (bgAdded + bgRenamed + audioAdded + audioRenamed + directivesUpserted + togglesUpdated + templatesUpdated + spriteTagsUpdated + storyGraphUpdated) > 0;
    return { changed, scope, bgAdded, bgRenamed, audioAdded, audioRenamed, directivesUpserted, togglesUpdated, templatesUpdated, spriteTagsUpdated, storyGraphUpdated };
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

        if (type === 'group') {
            const ctx = getContext();
            if (typeof ctx?.getCharacters === 'function') {
                await ctx.getCharacters();
            }
            toastr?.success(name ? `群聊「${name}」已刷新` : '群聊列表已刷新', 'ST Galgame Engine');
            return { ok: true, type, id: String(stReload.id || ''), name };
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

        if (type === 'persona') {
            const avatar = String(stReload.avatar || '').trim();
            const personaName = String(stReload.name || '').trim();
            let puMod = null;
            let personasMod = null;
            let scriptMod = null;
            try { puMod = await importModule('/scripts/power-user.js'); } catch { /* ignore */ }
            try { personasMod = await importModule('/scripts/personas.js'); } catch { /* ignore */ }
            try { scriptMod = await importModule('/script.js'); } catch { /* ignore */ }

            let liveUpdated = false;
            const pu = puMod?.power_user;
            if (pu && avatar) {
                if (!pu.personas || typeof pu.personas !== 'object') pu.personas = {};
                if (!pu.persona_descriptions || typeof pu.persona_descriptions !== 'object') pu.persona_descriptions = {};
                if (personaName) pu.personas[avatar] = personaName;
                const prev = pu.persona_descriptions[avatar] || {};
                const nextDesc = {
                    description: stReload.description !== undefined ? String(stReload.description) : String(prev.description || ''),
                    position: stReload.position !== undefined ? Number(stReload.position) : (prev.position ?? 0),
                    depth: stReload.depth !== undefined ? Number(stReload.depth) : (prev.depth ?? 2),
                    role: stReload.role !== undefined ? Number(stReload.role) : (prev.role ?? 0),
                    lorebook: stReload.lorebook !== undefined ? String(stReload.lorebook) : String(prev.lorebook || ''),
                    title: stReload.title !== undefined ? String(stReload.title) : String(prev.title || ''),
                };
                pu.persona_descriptions[avatar] = nextDesc;
                if (stReload.isDefault) pu.default_persona = avatar;

                const curAvatar = String(personasMod?.user_avatar || pu.default_persona || '').trim();
                const isActiveTarget = Boolean(stReload.setActive) || (curAvatar && curAvatar === avatar);
                if (isActiveTarget) {
                    pu.persona_description = nextDesc.description;
                    pu.persona_description_position = nextDesc.position;
                    pu.persona_description_depth = nextDesc.depth;
                    pu.persona_description_role = nextDesc.role;
                    pu.persona_description_lorebook = nextDesc.lorebook;
                    if (personaName && typeof scriptMod?.setUserName === 'function') {
                        scriptMod.setUserName(personaName);
                    }
                    if (stReload.setActive && typeof personasMod?.setUserAvatar === 'function' && personasMod.user_avatar !== avatar) {
                        await personasMod.setUserAvatar(avatar, { toastPersonaNameChange: false });
                    }
                    if (typeof personasMod?.setPersonaDescription === 'function') {
                        personasMod.setPersonaDescription();
                    }
                }
                if (typeof personasMod?.getUserAvatars === 'function') {
                    await personasMod.getUserAvatars(true).catch(() => {});
                }
                const ctx = getContext();
                try { ctx?.saveSettingsDebounced?.(); } catch { /* ignore */ }
                liveUpdated = true;
            }
            if (liveUpdated) {
                toastr?.success(`User 人设「${personaName || avatar}」已热更新`, 'ST Galgame Engine');
            } else {
                toastr?.info(`User 人设「${personaName || avatar}」已写入磁盘，刷新页面后生效`, 'ST Galgame Engine');
            }
            return { ok: true, type, avatar, name: personaName, liveUpdated };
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
            if (summary.spriteTagsUpdated) parts.push(`立绘标签更新${summary.spriteTagsUpdated}`);
            if (summary.storyGraphUpdated) parts.push('剧情节点图已更新');
            const label = patch.note || `热同步 (${summary.scope})`;
            window.toastr?.success(`${label}：${parts.join('，')}`, 'ST Galgame Engine');
        }
        if (patch.stReload && typeof patch.stReload === 'object') {
            await executeStReload(patch.stReload);
        }
        await ackPatchRemote(base, patch.id);
        if (patch.genJob && typeof patch.genJob === 'object') {
            enqueueFrontendGenJob(patch.genJob, base);
        }
    }
}

let _genJobChain = Promise.resolve();

function enqueueFrontendGenJob(job, base) {
    _genJobChain = _genJobChain
        .then(() => executeGenJob(job, base))
        .catch((err) => console.warn('[STGE] executeGenJob failed:', err));
}

async function reportGenJobStatus(base, jobId, payload) {
    if (!base || !jobId) return;
    try {
        await fetch(`${base}/mcp/jobs/${encodeURIComponent(jobId)}/status`, {
            method: 'POST',
            headers: { ...getRequestHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify(payload || {}),
        });
    } catch { /* silent */ }
}

async function urlToDataUrl(url) {
    const raw = String(url || '').trim();
    if (!raw) return null;
    if (raw.startsWith('data:')) return raw;
    const res = await fetch(raw, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    return await readBlobAsDataUrl(blob, '读取基准图失败');
}

function createJobBanner(job, runtime) {
    if (typeof document === 'undefined') {
        return {
            isAborted: () => false,
            update: () => {},
            finish: () => {},
        };
    }
    const existing = document.getElementById('stge-ai-job-banner');
    if (existing) existing.remove();

    const isSprite = job.kind === 'sprites';
    const title = isSprite
        ? `AI 正在为「${job.character}」生成立绘`
        : `AI 正在批量生成背景${job.scope && job.scope !== 'global' ? ` (${job.scope})` : ''}`;

    const el = document.createElement('div');
    el.id = 'stge-ai-job-banner';
    el.className = 'stge-ai-job-banner';
    el.innerHTML = `
        <div class="stge-ai-job-head">
            <span class="stge-ai-job-title"><i class="fa-solid fa-wand-magic-sparkles"></i> ${escapeBannerHtml(title)}</span>
            <button type="button" class="stge-ai-job-close" title="隐藏通知"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="stge-ai-job-status">正在准备基准图...</div>
        <div class="stge-ai-job-bar"><div class="stge-ai-job-bar-fill" style="width:0%"></div></div>
        <div class="stge-ai-job-meta">仅写入预览区，不会自动落盘</div>
        <div class="stge-ai-job-actions">
            <button type="button" class="menu_button stge-ai-job-open"><i class="fa-solid fa-eye"></i> 打开工作台查看</button>
            <button type="button" class="menu_button stge-ai-job-abort"><i class="fa-solid fa-stop"></i> 中止</button>
        </div>
    `;
    document.body.appendChild(el);

    let aborted = false;
    const statusEl = el.querySelector('.stge-ai-job-status');
    const fillEl = el.querySelector('.stge-ai-job-bar-fill');
    const metaEl = el.querySelector('.stge-ai-job-meta');
    const abortBtn = el.querySelector('.stge-ai-job-abort');
    const openBtn = el.querySelector('.stge-ai-job-open');
    const closeBtn = el.querySelector('.stge-ai-job-close');

    abortBtn?.addEventListener('click', () => {
        aborted = true;
        if (abortBtn) {
            abortBtn.disabled = true;
            abortBtn.textContent = '正在中止...';
        }
        if (statusEl) statusEl.textContent = '正在中止剩余任务...';
    });

    openBtn?.addEventListener('click', async () => {
        const targetTab = isSprite ? 'sprites' : 'backgrounds';
        await runtime?.spriteWorkbench?.openWorkbench?.(targetTab);
        const modal = document.getElementById('stge-workbench-modal');
        if (isSprite) {
            runtime?.spriteWorkbench?.setSpriteBottomView?.('preview');
        } else if (modal) {
            runtime?.resourceEditors?.switchBgBottomView?.(modal, 'preview');
        }
    });

    closeBtn?.addEventListener('click', () => el.remove());

    return {
        isAborted: () => aborted,
        update({ text, done, total, okCount, failCount, refLabel }) {
            if (statusEl && text) statusEl.textContent = text;
            const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
            if (fillEl) fillEl.style.width = `${pct}%`;
            if (metaEl) {
                const parts = [`成功 ${okCount || 0}`];
                if (failCount) parts.push(`失败 ${failCount}`);
                if (refLabel) parts.push(`基准: ${refLabel}`);
                parts.push('仅预览未落盘');
                metaEl.textContent = parts.join(' · ');
            }
        },
        finish({ status, text, okCount, failCount, errorHint }) {
            if (abortBtn) abortBtn.style.display = 'none';
            if (statusEl && text) statusEl.textContent = text;
            if (fillEl && (status === 'completed' || status === 'partial' || status === 'failed')) fillEl.style.width = '100%';
            el.classList.toggle('is-done', status === 'completed');
            el.classList.toggle('is-partial', status === 'partial');
            el.classList.toggle('is-error', status === 'failed' || status === 'aborted');
            if (metaEl) {
                if (status === 'failed') {
                    const baseMsg = `成功 ${okCount || 0} · 失败 ${failCount || 0}`;
                    metaEl.textContent = errorHint ? `${baseMsg} · ${errorHint.slice(0, 90)}` : '任务未完成，请检查上方提示或工作台预览区';
                } else {
                    metaEl.textContent = `成功 ${okCount || 0}${failCount ? ` · 失败 ${failCount}` : ''} · 请在工作台预览区手动写入库`;
                }
            }
        },
    };
}

async function resolveSpriteRefImage(job, runtime) {
    if (job.ignoreRef) return { dataUrl: null, refSource: 'text-only', chainFromFirst: false };
    const bridge = runtime?.tavernBridge;
    const character = String(job.character || '').trim();
    const refSprite = String(job.refSprite || '').trim();

    if (refSprite) {
        const sprites = bridge?.getSpritesForFolder ? await bridge.getSpritesForFolder(character, true) : [];
        const needle = refSprite.replace(/\.[^.]+$/, '').toLowerCase();
        const found = sprites.find((sp) => {
            const label = String(sp?.label || '').toLowerCase();
            const fileStem = String(sp?.path || '').split('/').pop().replace(/\.[^.]+$/, '').toLowerCase();
            return label === needle || fileStem === needle;
        });
        if (!found?.path) {
            const avail = sprites.map((s) => s.label).filter(Boolean).slice(0, 12).join(', ');
            throw new Error(`未在角色「${character}」立绘库中找到指定基准图 "${refSprite}"${avail ? `（可用: ${avail}）` : '（目录暂无立绘）'}`);
        }
        return { dataUrl: await urlToDataUrl(found.path), refSource: `existing-sprite:${found.label || refSprite}` };
    }

    const memRef = runtime?.workbenchState?.refImageDataUrl;
    if (memRef) {
        return { dataUrl: memRef, refSource: 'workbench-memory' };
    }

    const sprites = bridge?.getSpritesForFolder ? await bridge.getSpritesForFolder(character, true) : [];
    if (sprites.length) {
        const preferred = sprites.find((sp) => /^(neutral|平静|default|normal)$/i.test(String(sp?.label || ''))) || sprites[0];
        if (preferred?.path) {
            return { dataUrl: await urlToDataUrl(preferred.path), refSource: `existing-sprite:${preferred.label || 'first'}` };
        }
    }

    return { dataUrl: null, refSource: 'text-only-auto-chain', chainFromFirst: true };
}

async function resolveBgRefImage(job, runtime, settings) {
    if (job.ignoreRef) return { dataUrl: null, refSource: 'text-only', chainFromFirst: false };
    const scope = String(job.scope || 'global').trim() || 'global';
    const scopedMappings = (scope !== 'global' ? settings?.scopedConfigs?.[scope]?.bgMappings : null) || {};
    const globalMappings = settings?.bgMappings || {};
    const allMappings = { ...globalMappings, ...scopedMappings };
    const refBg = String(job.refBg || '').trim();

    if (refBg) {
        if (/^(https?:\/\/|\/|data:)/i.test(refBg)) {
            return { dataUrl: await urlToDataUrl(refBg), refSource: `url:${refBg.slice(0, 48)}` };
        }
        const needle = refBg.replace(/\.[^.]+$/, '').toLowerCase();
        for (const [tag, url] of Object.entries(allMappings)) {
            if (tag.toLowerCase() === needle && url) {
                return { dataUrl: await urlToDataUrl(url), refSource: `existing-bg:${tag}` };
            }
        }
        const files = runtime?.tavernBridge?.fetchBackgroundFiles
            ? await runtime.tavernBridge.fetchBackgroundFiles(true)
            : [];
        const matchedFile = files.find((f) => {
            const lower = String(f).toLowerCase();
            return lower === refBg.toLowerCase() || lower.replace(/\.[^.]+$/, '') === needle;
        });
        if (matchedFile) {
            return {
                dataUrl: await urlToDataUrl(`/backgrounds/${encodeURIComponent(matchedFile)}`),
                refSource: `bg-file:${matchedFile}`,
            };
        }
        throw new Error(`未找到指定背景基准图 "${refBg}"：请检查背景映射标签或酒馆背景库文件名`);
    }

    const memRef = runtime?.resourceEditors?.getBgRefUrl?.();
    if (memRef) {
        return { dataUrl: await urlToDataUrl(memRef), refSource: 'workbench-memory' };
    }

    const fallbackEntries = Object.entries(scope !== 'global' && Object.keys(scopedMappings).length ? scopedMappings : globalMappings)
        .filter(([, url]) => Boolean(url));
    if (fallbackEntries.length) {
        const [firstTag, firstUrl] = fallbackEntries[0];
        return { dataUrl: await urlToDataUrl(firstUrl), refSource: `existing-bg:${firstTag}` };
    }

    return { dataUrl: null, refSource: 'text-only-auto-chain', chainFromFirst: true };
}

async function executeGenJob(job, base) {
    const runtime = _opts?.runtime;
    const settings = _opts?.getSettings?.();
    const jobId = String(job?.jobId || '').trim();
    const items = Array.isArray(job?.items) ? job.items : [];
    if (!jobId || !items.length || !runtime || !settings) return;

    const banner = createJobBanner(job, runtime);
    const results = [];
    let okCount = 0;
    let failCount = 0;

    try {
        const modal = await runtime.spriteWorkbench?.ensureMounted?.();
        let refInfo;
        if (job.kind === 'sprites') {
            refInfo = await resolveSpriteRefImage(job, runtime);
        } else if (job.kind === 'backgrounds') {
            refInfo = await resolveBgRefImage(job, runtime, settings);
        } else {
            throw new Error(`Unknown genJob kind: ${job.kind}`);
        }

        let activeRefDataUrl = refInfo.dataUrl || null;
        let activeRefSource = refInfo.refSource || 'text-only';
        const chainFromFirst = Boolean(refInfo.chainFromFirst);

        await reportGenJobStatus(base, jobId, {
            status: 'running',
            total: items.length,
            completed: 0,
            failed: 0,
            currentItem: '',
            refSource: activeRefSource,
            results,
        });

        if (job.kind === 'sprites') {
            runtime.spriteWorkbench?.setSpriteTargetFolder?.(job.character);
            const basePrompt = job.basePrompt || settings.spriteBasePrompt || DEFAULT_SPRITE_BASE_PROMPT;
            const aspectRatio = job.aspectRatio || '2:3';

            for (let i = 0; i < items.length; i++) {
                if (banner.isAborted()) break;
                const item = items[i];
                const rawName = String(item.name || `expr_${i + 1}`).trim();
                const cleanName = runtime.spriteWorkbench?.sanitizeExprName?.(rawName) || rawName;
                const slot = runtime.spriteWorkbench?.allocateSpriteSlot?.(cleanName) || {
                    key: cleanName,
                    label: cleanName,
                    spriteName: cleanName,
                };

                banner.update({
                    text: `正在生成立绘 (${i + 1}/${items.length})：${slot.spriteName}`,
                    done: i,
                    total: items.length,
                    okCount,
                    failCount,
                    refLabel: activeRefSource,
                });
                await reportGenJobStatus(base, jobId, {
                    status: 'running',
                    completed: okCount,
                    failed: failCount,
                    currentItem: slot.spriteName,
                    refSource: activeRefSource,
                    results,
                });

                runtime.workbenchState.results.set(slot.key, {
                    label: slot.label,
                    spriteName: slot.spriteName,
                    rawDataUrl: null,
                    processedDataUrl: null,
                    processedBlob: null,
                    status: 'AI 生成中...',
                });
                runtime.spriteWorkbench?.renderSpriteResults?.();
                runtime.spriteWorkbench?.setSpriteBottomView?.('preview');

                try {
                    const fullPrompt = job.rawPrompt
                        ? String(item.prompt || '').trim()
                        : (runtime.spriteWorkbench?.buildSpritePrompt?.(basePrompt, item.prompt)
                            || `${basePrompt}, ${item.prompt}`);
                    const gen = await runGenerateWithReference({
                        refImages: activeRefDataUrl ? [activeRefDataUrl] : [],
                        prompt: fullPrompt,
                        aspectRatio,
                        imageApiConfig: settings.imageApi,
                    });
                    if (chainFromFirst && !activeRefDataUrl && gen?.dataUrl) {
                        activeRefDataUrl = gen.dataUrl;
                        activeRefSource = `auto-chain:${slot.spriteName}`;
                    }
                    runtime.workbenchState.results.set(slot.key, {
                        label: slot.label,
                        spriteName: slot.spriteName,
                        rawDataUrl: gen.dataUrl,
                        processedDataUrl: null,
                        processedBlob: null,
                        status: 'AI 预览',
                    });
                    okCount++;
                    results.push({ name: slot.spriteName, status: 'ok' });
                } catch (err) {
                    const msg = err?.message || String(err);
                    runtime.workbenchState.results.set(slot.key, {
                        label: slot.label,
                        spriteName: slot.spriteName,
                        rawDataUrl: null,
                        processedDataUrl: null,
                        processedBlob: null,
                        status: `失败: ${msg}`,
                    });
                    failCount++;
                    results.push({ name: slot.spriteName, status: 'failed', error: msg });
                }
                runtime.spriteWorkbench?.renderSpriteResults?.();
            }
        } else if (job.kind === 'backgrounds') {
            const stylePrompt = job.stylePrompt || '保持参考图画风、笔触与色彩质感一致，无人物，空镜，不要复制参考图构图';
            const aspectRatio = job.aspectRatio || '16:9';
            const cgCfg = settings.cgImageApi || {};
            const imgCfg = settings.imageApi || {};
            const pKey = cgCfg.provider || imgCfg.provider || 'openai_edit';
            const subKey = pKey === 'openai_edit' ? 'openai' : pKey;
            const apiCfg = (cgCfg[subKey]?.apiKey || cgCfg[subKey]?.baseUrl) ? cgCfg : imgCfg;

            for (let i = 0; i < items.length; i++) {
                if (banner.isAborted()) break;
                const item = items[i];
                const tag = String(item.tag || `bg_${i + 1}`).trim();
                const previewId = `${jobId}_${i}_${tag}`;

                banner.update({
                    text: `正在生成背景 (${i + 1}/${items.length})：${tag}`,
                    done: i,
                    total: items.length,
                    okCount,
                    failCount,
                    refLabel: activeRefSource,
                });
                await reportGenJobStatus(base, jobId, {
                    status: 'running',
                    completed: okCount,
                    failed: failCount,
                    currentItem: tag,
                    refSource: activeRefSource,
                    results,
                });

                runtime.resourceEditors?.upsertBgPreviewItem?.(modal, {
                    id: previewId,
                    tag,
                    prompt: item.prompt,
                    aspectRatio,
                    status: 'AI 生成中...',
                    dataUrl: '',
                    refUrl: activeRefDataUrl || '',
                });
                if (modal) runtime.resourceEditors?.switchBgBottomView?.(modal, 'preview');

                try {
                    const effectiveStylePrompt = job.stylePrompt || (activeRefDataUrl ? stylePrompt : '无人物，空镜，统一细腻动漫插画画风');
                    const fullPrompt = job.rawPrompt
                        ? String(item.prompt || '').trim()
                        : [effectiveStylePrompt, item.prompt].filter(Boolean).join(', ');
                    const gen = await runGenerateWithReference({
                        refImages: activeRefDataUrl ? [activeRefDataUrl] : [],
                        prompt: fullPrompt,
                        aspectRatio,
                        imageApiConfig: apiCfg,
                    });
                    if (chainFromFirst && !activeRefDataUrl && gen?.dataUrl) {
                        activeRefDataUrl = gen.dataUrl;
                        activeRefSource = `auto-chain:${tag}`;
                    }
                    runtime.resourceEditors?.upsertBgPreviewItem?.(modal, {
                        id: previewId,
                        tag,
                        prompt: item.prompt,
                        aspectRatio,
                        status: 'AI 预览',
                        dataUrl: gen.dataUrl,
                        refUrl: activeRefDataUrl || '',
                    });
                    okCount++;
                    results.push({ tag, status: 'ok' });
                } catch (err) {
                    const msg = err?.message || String(err);
                    runtime.resourceEditors?.upsertBgPreviewItem?.(modal, {
                        id: previewId,
                        tag,
                        prompt: item.prompt,
                        aspectRatio,
                        status: `失败: ${msg}`,
                        dataUrl: '',
                        refUrl: activeRefDataUrl || '',
                    });
                    failCount++;
                    results.push({ tag, status: 'failed', error: msg });
                }
            }
        }

        const firstErr = results.find((r) => r.status === 'failed' && r.error)?.error || '';
        const finalStatus = banner.isAborted()
            ? 'aborted'
            : (okCount === 0 && failCount > 0 ? 'failed' : 'completed');
        const bannerStatus = banner.isAborted()
            ? 'aborted'
            : (okCount === 0 && failCount > 0 ? 'failed' : (failCount > 0 ? 'partial' : 'completed'));
        const finalText = bannerStatus === 'aborted'
            ? `已中止（已完成 ${okCount}/${items.length}）`
            : (bannerStatus === 'failed'
                ? `生成失败：共 ${okCount}/${items.length} 张成功`
                : (bannerStatus === 'partial'
                    ? `部分完成：共 ${okCount}/${items.length} 张已进入预览区（失败 ${failCount}）`
                    : `全部完成：共 ${okCount}/${items.length} 张已进入预览区`));
        banner.finish({ status: bannerStatus, text: finalText, okCount, failCount, errorHint: firstErr });
        await reportGenJobStatus(base, jobId, {
            status: finalStatus,
            completed: okCount,
            failed: failCount,
            currentItem: '',
            refSource: activeRefSource,
            results,
        });
    } catch (err) {
        const msg = err?.message || String(err);
        banner.finish({ status: 'failed', text: msg, okCount, failCount });
        window.toastr?.warning(msg, 'ST Galgame Engine');
        await reportGenJobStatus(base, jobId, {
            status: 'failed',
            completed: okCount,
            failed: failCount,
            currentItem: '',
            error: msg,
            results,
        });
    }
}


let _slashSyncTimer = null;
let _syncEpoch = 0;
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
    _syncEpoch += 1;
    if (_slashSyncTimer) { clearTimeout(_slashSyncTimer); _slashSyncTimer = null; }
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

    const myEpoch = _syncEpoch;
    if (typeof _opts.generateWithReference === 'function') _injectedGenerateWithRef = _opts.generateWithReference;

    // 1. Pull any patches queued while SillyTavern was closed
    fetch(`${base}/mcp/patches/pending`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => { if (myEpoch === _syncEpoch && data?.ok && Array.isArray(data.patches)) return handleIncomingPatches(data.patches); })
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

