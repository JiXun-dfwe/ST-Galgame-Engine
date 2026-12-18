// ST-Galgame-Engine 独立变量管理系统（参考 MVU / GVU 世界书初始化与楼层快照思路）

export const STGE_INITVAR_COMMENT = '[stge_initvar]';
export const STGE_VAR_RULE_COMMENT = '[stge_var_rule]';

export const DEFAULT_VAR_STATE_TEMPLATE = [
    '<当前变量状态>',
    '{{vars_json}}',
    '{{vars_rules}}',
    '</当前变量状态>',
].join('\n');

export function normalizeVarStatePosition(raw) {
    if (raw === 'follow_stage' || raw === 'in_chat' || raw === 'before_chat' || raw === 'system_top') return raw;
    return 'follow_stage';
}

export function normalizeVarScope(rawScope, rawPath = '') {
    const p = String(rawPath || '').trim();
    if (/^global:/i.test(p)) return 'global';
    if (/^local:/i.test(p)) return 'local';
    if (rawScope === 'local' || rawScope === 'global') return rawScope;
    return 'floor';
}

export function stripVarScopePrefix(rawPath = '') {
    return String(rawPath || '').trim().replace(/^(?:global|local):/i, '').trim();
}

export function buildFullVarPath(scope, key) {
    const cleanKey = stripVarScopePrefix(key);
    if (!cleanKey) return '';
    if (scope === 'local') return `local:${cleanKey}`;
    if (scope === 'global') return `global:${cleanKey}`;
    return cleanKey;
}

export function coerceScalarValue(raw) {
    if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
    if (raw === null || raw === undefined) return '';
    if (typeof raw === 'string') {
        const s = raw.trim();
        if (s === '') return '';
        if (s === 'true') return true;
        if (s === 'false') return false;
        if (/^[+-]?\d+(?:\.\d+)?$/.test(s)) {
            const n = Number(s);
            if (Number.isFinite(n)) return n;
        }
        return raw;
    }
    return raw;
}

function parseOptionalBound(raw) {
    if (raw === '' || raw === null || raw === undefined) return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : null;
}

export function normalizeVarSchemaEntry(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const rawPath = String(raw.path ?? raw.name ?? raw.key ?? '').trim();
    if (!rawPath) return null;
    const scope = normalizeVarScope(raw.scope, rawPath);
    const key = stripVarScopePrefix(rawPath);
    if (!key) return null;
    const fullPath = buildFullVarPath(scope, key);
    const initial = coerceScalarValue(raw.initial ?? raw.value ?? raw.default ?? 0);
    const min = parseOptionalBound(raw.min);
    const max = parseOptionalBound(raw.max);
    const description = String(raw.description ?? raw.desc ?? raw.rule ?? '').trim();
    return { scope, key, fullPath, initial, min, max, description };
}

function flattenInitObject(obj, prefix = '', out = []) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    for (const [rawK, v] of Object.entries(obj)) {
        const k = String(rawK || '').trim();
        if (!k || k.startsWith('$')) continue;
        const nextPath = prefix ? `${prefix}.${k}` : k;
        if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
            const hasMetaKeys = Object.prototype.hasOwnProperty.call(v, 'value')
                || Object.prototype.hasOwnProperty.call(v, 'initial')
                || Object.prototype.hasOwnProperty.call(v, 'default');
            const onlyMetaKeys = Object.keys(v).every(kk => ['value', 'initial', 'default', 'min', 'max', 'desc', 'description', 'rule', 'scope'].includes(kk));
            if (hasMetaKeys && onlyMetaKeys) {
                const entry = normalizeVarSchemaEntry({ ...v, path: nextPath });
                if (entry) out.push(entry);
            } else {
                flattenInitObject(v, nextPath, out);
            }
        } else if (Array.isArray(v) && v.length === 2 && typeof v[1] === 'string' && (typeof v[0] === 'number' || typeof v[0] === 'string' || typeof v[0] === 'boolean')) {
            // 兼容类似 [初始值, "说明"] 简写
            const entry = normalizeVarSchemaEntry({ path: nextPath, initial: v[0], description: v[1] });
            if (entry) out.push(entry);
        } else {
            const entry = normalizeVarSchemaEntry({ path: nextPath, initial: v });
            if (entry) out.push(entry);
        }
    }
    return out;
}

export function normalizeVarSchemaList(raw) {
    const rawList = Array.isArray(raw)
        ? raw.map(normalizeVarSchemaEntry).filter(Boolean)
        : (raw && typeof raw === 'object' ? flattenInitObject(raw) : []);
    const map = new Map();
    for (const entry of rawList) {
        map.set(entry.fullPath, entry);
    }
    return [...map.values()];
}

export function mergeVarSchemas(...lists) {
    const map = new Map();
    for (const list of lists) {
        for (const entry of normalizeVarSchemaList(list)) {
            const prev = map.get(entry.fullPath);
            if (!prev) {
                map.set(entry.fullPath, { ...entry });
            } else {
                map.set(entry.fullPath, {
                    ...prev,
                    ...entry,
                    min: entry.min !== null ? entry.min : prev.min,
                    max: entry.max !== null ? entry.max : prev.max,
                    description: entry.description || prev.description,
                });
            }
        }
    }
    return [...map.values()];
}

export function buildVarSchemaMap(entries) {
    const map = new Map();
    for (const entry of normalizeVarSchemaList(entries)) {
        map.set(entry.fullPath, entry);
    }
    return map;
}

export function parseInitVarContent(rawText) {
    const src = String(rawText || '').trim();
    if (!src) return [];
    const unfenced = src
        .replace(/^\s*```(?:json5?|json|yaml)?\s*/i, '')
        .replace(/\s*```\s*$/i, '')
        .trim();
    if (!unfenced) return [];

    // 1. 优先尝试 JSON 解析（允许行尾 // 注释与尾逗号）
    if (unfenced.startsWith('{') || unfenced.startsWith('[')) {
        try {
            const parsed = JSON.parse(unfenced);
            return normalizeVarSchemaList(parsed);
        } catch {
            try {
                const cleaned = unfenced
                    .replace(/(^|\s)\/\/.*$/gm, '')
                    .replace(/,\s*([}\]])/g, '$1');
                const parsed = JSON.parse(cleaned);
                return normalizeVarSchemaList(parsed);
            } catch {}
        }
    }

    // 2. 回退：逐行 key = value (# 说明) 格式
    const entries = [];
    for (const rawLine of unfenced.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('//')) continue;
        const m = line.match(/^([^=:：]+?)\s*[=:：]\s*(.+)$/);
        if (!m) continue;
        const rawKey = m[1].trim().replace(/^[-*]\s*/, '');
        let rhs = m[2].trim();
        let desc = '';
        const commentIdx = rhs.search(/\s+(?:#|\/\/)\s*/);
        if (commentIdx >= 0) {
            desc = rhs.slice(commentIdx).replace(/^\s*(?:#|\/\/)\s*/, '').trim();
            rhs = rhs.slice(0, commentIdx).trim();
        }
        const entry = normalizeVarSchemaEntry({ path: rawKey, initial: rhs, description: desc });
        if (entry) entries.push(entry);
    }
    return normalizeVarSchemaList(entries);
}

export function serializeInitVarToJson(entries) {
    const list = normalizeVarSchemaList(entries);
    const obj = {};
    for (const e of list) {
        const hasMeta = e.min !== null || e.max !== null || Boolean(e.description);
        if (hasMeta) {
            const item = { value: e.initial };
            if (e.min !== null) item.min = e.min;
            if (e.max !== null) item.max = e.max;
            if (e.description) item.desc = e.description;
            obj[e.fullPath] = item;
        } else {
            obj[e.fullPath] = e.initial;
        }
    }
    return JSON.stringify(obj, null, 2);
}

export function extractOpeningInitVars(text) {
    const src = String(text || '');
    if (!src || !/<initvar\b/i.test(src)) return [];
    const results = [];
    const re = /<initvar\b[^>]*>([\s\S]*?)<\/initvar>/gi;
    let m;
    while ((m = re.exec(src)) !== null) {
        results.push(...parseInitVarContent(m[1]));
    }
    return normalizeVarSchemaList(results);
}

export function clampVariableValue(fullPath, rawValue, op = 'set', prevVal = 0, schemaMap = null) {
    const map = schemaMap instanceof Map ? schemaMap : buildVarSchemaMap(schemaMap);
    const spec = map.get(String(fullPath || '').trim());
    let nextVal;
    if (op === 'add') {
        const base = typeof prevVal === 'number' && Number.isFinite(prevVal) ? prevVal : (Number(prevVal) || 0);
        nextVal = base + (Number(rawValue) || 0);
    } else {
        nextVal = coerceScalarValue(rawValue);
    }
    if (spec && typeof nextVal === 'number' && Number.isFinite(nextVal)) {
        if (spec.min !== null && nextVal < spec.min) nextVal = spec.min;
        if (spec.max !== null && nextVal > spec.max) nextVal = spec.max;
    }
    return nextVal;
}

// ── SillyTavern 世界书动态桥接 ──
let _wiModPromise = null;
async function loadWorldInfoModule() {
    if (_wiModPromise) return _wiModPromise;
    _wiModPromise = import('../../../../world-info.js').catch(() => null);
    return _wiModPromise;
}

export function getBoundWorldNames(ctx, wiMod = null) {
    const names = [];
    const push = (n) => {
        const clean = String(n || '').trim();
        if (clean && !names.includes(clean)) names.push(clean);
    };
    // 1. 角色主绑定世界书
    const charId = ctx?.characterId;
    const ch = (charId !== undefined && charId !== null && Array.isArray(ctx?.characters))
        ? ctx.characters[charId]
        : null;
    push(ch?.data?.extensions?.world);
    // 2. 聊天绑定世界书
    push(ctx?.chatMetadata?.world_info);
    // 3. 已启用的全局世界书（用于支持类似 GVU 的全局世界书变量）
    try {
        const wiSettings = typeof wiMod?.getWorldInfoSettings === 'function' ? wiMod.getWorldInfoSettings() : null;
        const selected = wiSettings?.selected_world_info || wiMod?.selected_world_info || [];
        if (Array.isArray(selected)) {
            for (const w of selected) push(w);
        }
    } catch {}
    return {
        primaryWorld: String(ch?.data?.extensions?.world || ctx?.chatMetadata?.world_info || '').trim(),
        allWorlds: names,
    };
}

function findEntryByMarker(entriesObj, marker) {
    if (!entriesObj || typeof entriesObj !== 'object') return null;
    const needle = String(marker || '').toLowerCase();
    for (const entry of Object.values(entriesObj)) {
        if (!entry || typeof entry !== 'object') continue;
        const comment = String(entry.comment || '').toLowerCase();
        if (comment.includes(needle)) return entry;
    }
    return null;
}

export async function loadWorldInfoVarConfig(ctx, { worldLoader = null, worldNamesOverride = null } = {}) {
    const wiMod = worldLoader ? null : await loadWorldInfoModule();
    const loader = worldLoader || wiMod?.loadWorldInfo;
    const { primaryWorld, allWorlds } = worldNamesOverride
        ? { primaryWorld: worldNamesOverride[0] || '', allWorlds: worldNamesOverride }
        : getBoundWorldNames(ctx, wiMod);

    const out = {
        primaryWorld,
        scannedWorlds: [],
        sourceWorld: '',
        entries: [],
        rulesText: '',
    };
    if (typeof loader !== 'function' || allWorlds.length === 0) return out;

    const mergedLists = [];
    const ruleParts = [];
    // 全局世界书先读，角色/聊天主世界书后读（优先级更高）
    const ordered = [...allWorlds].reverse();
    for (const worldName of ordered) {
        let data = null;
        try { data = await loader(worldName); } catch { continue; }
        if (!data || typeof data.entries !== 'object') continue;
        out.scannedWorlds.push(worldName);
        const initEntry = findEntryByMarker(data.entries, STGE_INITVAR_COMMENT);
        if (initEntry?.content) {
            const parsed = parseInitVarContent(initEntry.content);
            if (parsed.length > 0) {
                mergedLists.push(parsed);
                out.sourceWorld = worldName;
            }
        }
        const ruleEntry = findEntryByMarker(data.entries, STGE_VAR_RULE_COMMENT);
        if (ruleEntry?.content && String(ruleEntry.content).trim()) {
            ruleParts.push(String(ruleEntry.content).trim());
            if (!out.sourceWorld) out.sourceWorld = worldName;
        }
    }
    out.entries = mergeVarSchemas(...mergedLists);
    out.rulesText = ruleParts.join('\n').trim();
    return out;
}

export async function saveWorldInfoVarConfig(ctx, { entries = [], rulesText = '', targetWorldName = '' } = {}, { wiApi = null } = {}) {
    const wiMod = wiApi || await loadWorldInfoModule();
    if (!wiMod || typeof wiMod.loadWorldInfo !== 'function' || typeof wiMod.saveWorldInfo !== 'function') {
        return { ok: false, reason: 'world_info_unavailable' };
    }
    const { primaryWorld } = getBoundWorldNames(ctx, wiMod);
    const worldName = String(targetWorldName || primaryWorld || '').trim();
    if (!worldName) {
        return { ok: false, reason: 'no_bound_world' };
    }
    let data = await wiMod.loadWorldInfo(worldName);
    if (!data || typeof data !== 'object') {
        return { ok: false, reason: 'world_load_failed', worldName };
    }
    if (!data.entries || typeof data.entries !== 'object') data.entries = {};

    const upsertDisabledEntry = (marker, title, content) => {
        let entry = findEntryByMarker(data.entries, marker);
        if (!entry) {
            if (typeof wiMod.createWorldInfoEntry === 'function') {
                entry = wiMod.createWorldInfoEntry(worldName, data);
            } else {
                const nextUid = Object.keys(data.entries).reduce((m, k) => Math.max(m, Number(k) || 0), -1) + 1;
                entry = { uid: nextUid, key: [], keysecondary: [], comment: '', content: '', constant: false, disable: true };
                data.entries[String(nextUid)] = entry;
            }
            entry.comment = title;
        }
        entry.content = content;
        entry.disable = true;
        entry.constant = false;
        return entry;
    };

    const jsonContent = serializeInitVarToJson(entries);
    upsertDisabledEntry(STGE_INITVAR_COMMENT, `${STGE_INITVAR_COMMENT} 演出变量初始定义`, jsonContent);
    if (String(rulesText || '').trim() || findEntryByMarker(data.entries, STGE_VAR_RULE_COMMENT)) {
        upsertDisabledEntry(STGE_VAR_RULE_COMMENT, `${STGE_VAR_RULE_COMMENT} 演出变量更新规则`, String(rulesText || '').trim());
    }

    await wiMod.saveWorldInfo(worldName, data, true);
    return { ok: true, worldName };
}

// ── 首楼初始化 / 重置 / 楼层重演 ──
export function collectInitialVarEntries(schemaEntries = [], chat = []) {
    const openingText = Array.isArray(chat) && chat[0] ? String(chat[0].mes || '') : '';
    const openingEntries = extractOpeningInitVars(openingText);
    return mergeVarSchemas(schemaEntries, openingEntries);
}

export function ensureChatVarsInitialized(ctx, schemaEntries = []) {
    const chat = ctx?.chat;
    const allEntries = collectInitialVarEntries(schemaEntries, chat);
    if (allEntries.length === 0) return { initialized: false, count: 0 };

    let changed = false;
    // 1. floor 变量写入第 0 楼快照（仅补全缺失键，绝不覆盖已有进度）
    if (Array.isArray(chat) && chat.length > 0 && chat[0]) {
        const firstMsg = chat[0];
        const floorEntries = allEntries.filter(e => e.scope === 'floor');
        if (floorEntries.length > 0) {
            if (!firstMsg.extra || typeof firstMsg.extra !== 'object') firstMsg.extra = {};
            if (!firstMsg.extra.galgameSnapshot || typeof firstMsg.extra.galgameSnapshot !== 'object') {
                firstMsg.extra.galgameSnapshot = { version: 1, vars: {} };
            }
            if (!firstMsg.extra.galgameSnapshot.vars || typeof firstMsg.extra.galgameSnapshot.vars !== 'object') {
                firstMsg.extra.galgameSnapshot.vars = {};
            }
            const targetVars = firstMsg.extra.galgameSnapshot.vars;
            for (const e of floorEntries) {
                if (!Object.prototype.hasOwnProperty.call(targetVars, e.key)) {
                    targetVars[e.key] = e.initial;
                    changed = true;
                }
            }
        }
    }

    // 2. local / global 变量仅在当前未定义时写入初始值
    for (const e of allEntries) {
        if (e.scope !== 'local' && e.scope !== 'global') continue;
        const stApi = e.scope === 'global' ? ctx?.variables?.global : ctx?.variables?.local;
        if (typeof stApi?.get === 'function' && typeof stApi?.set === 'function') {
            try {
                const cur = stApi.get(e.key);
                if (cur === undefined || cur === '') {
                    stApi.set(e.key, e.initial);
                    changed = true;
                }
            } catch {}
        } else if (e.scope === 'local' && ctx?.chatMetadata) {
            if (!ctx.chatMetadata.variables || typeof ctx.chatMetadata.variables !== 'object') {
                ctx.chatMetadata.variables = {};
            }
            if (!Object.prototype.hasOwnProperty.call(ctx.chatMetadata.variables, e.key)) {
                ctx.chatMetadata.variables[e.key] = e.initial;
                changed = true;
            }
        }
    }

    return { initialized: changed, count: allEntries.length };
}

export function resetChatVarsToInitial(ctx, schemaEntries = []) {
    const chat = ctx?.chat;
    const allEntries = collectInitialVarEntries(schemaEntries, chat);
    const floorDefaults = {};
    for (const e of allEntries) {
        if (e.scope === 'floor') {
            floorDefaults[e.key] = e.initial;
        } else if (e.scope === 'local') {
            const stApi = ctx?.variables?.local;
            if (typeof stApi?.set === 'function') {
                try { stApi.set(e.key, e.initial); } catch {}
            } else if (ctx?.chatMetadata) {
                ctx.chatMetadata.variables = ctx.chatMetadata.variables || {};
                ctx.chatMetadata.variables[e.key] = e.initial;
            }
        }
    }
    if (Array.isArray(chat)) {
        for (let i = 0; i < chat.length; i++) {
            const msg = chat[i];
            if (!msg) continue;
            if (i === 0) {
                if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
                if (!msg.extra.galgameSnapshot || typeof msg.extra.galgameSnapshot !== 'object') {
                    msg.extra.galgameSnapshot = { version: 1 };
                }
                msg.extra.galgameSnapshot.vars = { ...floorDefaults };
            } else if (msg.extra?.galgameSnapshot?.vars) {
                msg.extra.galgameSnapshot.vars = { ...floorDefaults };
            }
        }
    }
    return { floorVars: floorDefaults, count: allEntries.length };
}

export function replayChatVars(ctx, schemaEntries = [], parseCuesFn = null) {
    const chat = ctx?.chat;
    if (!Array.isArray(chat) || chat.length === 0) return { replayedFloors: 0, vars: {} };
    const allEntries = collectInitialVarEntries(schemaEntries, chat);
    const schemaMap = buildVarSchemaMap(allEntries);

    const runningFloor = {};
    const runningLocal = {};
    for (const e of allEntries) {
        if (e.scope === 'floor') runningFloor[e.key] = e.initial;
        if (e.scope === 'local') runningLocal[e.key] = e.initial;
    }

    let replayedFloors = 0;
    for (let i = 0; i < chat.length; i++) {
        const msg = chat[i];
        if (!msg) continue;
        if (!msg.is_user && !msg.is_system && typeof parseCuesFn === 'function' && msg.mes) {
            const parsed = parseCuesFn(String(msg.mes));
            const cues = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.cues) ? parsed.cues : []);
            for (const cue of cues) {
                if (cue?.type !== 'var' || !cue.path) continue;
                const cleanPath = String(cue.path).trim();
                const scope = normalizeVarScope('', cleanPath);
                const key = stripVarScopePrefix(cleanPath);
                const fullPath = buildFullVarPath(scope, key);
                if (scope === 'floor') {
                    runningFloor[key] = clampVariableValue(fullPath, cue.value, cue.op || 'add', runningFloor[key] ?? 0, schemaMap);
                } else if (scope === 'local') {
                    runningLocal[key] = clampVariableValue(fullPath, cue.value, cue.op || 'add', runningLocal[key] ?? 0, schemaMap);
                }
            }
            replayedFloors++;
        }
        if (i === 0 || (!msg.is_user && !msg.is_system)) {
            if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
            if (!msg.extra.galgameSnapshot || typeof msg.extra.galgameSnapshot !== 'object') {
                msg.extra.galgameSnapshot = { version: 1 };
            }
            msg.extra.galgameSnapshot.vars = { ...runningFloor };
        }
    }

    for (const [k, v] of Object.entries(runningLocal)) {
        const stApi = ctx?.variables?.local;
        if (typeof stApi?.set === 'function') {
            try { stApi.set(k, v); } catch {}
        } else if (ctx?.chatMetadata) {
            ctx.chatMetadata.variables = ctx.chatMetadata.variables || {};
            ctx.chatMetadata.variables[k] = v;
        }
    }

    return { replayedFloors, vars: { ...runningFloor }, localVars: { ...runningLocal } };
}

// ── 合并实时状态并格式化注入块 ──
export function resolveEffectiveVariableState({
    schemaEntries = [],
    snapshotVars = null,
    chatMetadata = null,
    globalVars = null,
    includeNativeLocalVars = true,
} = {}) {
    const schema = normalizeVarSchemaList(schemaEntries);
    const snap = (snapshotVars && typeof snapshotVars === 'object') ? snapshotVars : {};
    const localMap = (chatMetadata?.variables && typeof chatMetadata.variables === 'object') ? chatMetadata.variables : {};
    const globalMap = (globalVars && typeof globalVars === 'object') ? globalVars : {};

    const valuesObj = {};
    const ruleLines = [];
    const seen = new Set();

    for (const e of schema) {
        let val = e.initial;
        if (e.scope === 'floor' && Object.prototype.hasOwnProperty.call(snap, e.key)) {
            val = coerceScalarValue(snap[e.key]);
        } else if (e.scope === 'local' && Object.prototype.hasOwnProperty.call(localMap, e.key)) {
            val = coerceScalarValue(localMap[e.key]);
        } else if (e.scope === 'global' && Object.prototype.hasOwnProperty.call(globalMap, e.key)) {
            val = coerceScalarValue(globalMap[e.key]);
        }
        valuesObj[e.fullPath] = val;
        seen.add(e.fullPath);

        const hints = [];
        if (e.min !== null || e.max !== null) {
            hints.push(`范围 ${e.min !== null ? e.min : '-∞'}~${e.max !== null ? e.max : '+∞'}`);
        }
        if (e.description) hints.push(e.description);
        if (hints.length > 0) {
            ruleLines.push(`- ${e.fullPath}：${hints.join('；')}`);
        }
    }

    // 补充运行态产生的未登记 floor 变量
    for (const [k, v] of Object.entries(snap)) {
        const full = buildFullVarPath('floor', k);
        if (!full || seen.has(full)) continue;
        valuesObj[full] = coerceScalarValue(v);
        seen.add(full);
    }

    // 补充本聊天原生 local: 变量（global: 严格只注入已登记白名单，防其他插件污染）
    if (includeNativeLocalVars) {
        for (const [k, v] of Object.entries(localMap)) {
            const full = buildFullVarPath('local', k);
            if (!full || seen.has(full)) continue;
            valuesObj[full] = coerceScalarValue(v);
            seen.add(full);
        }
    }

    return {
        valuesObj,
        ruleLines,
        hasVars: Object.keys(valuesObj).length > 0,
    };
}

export function formatVariableStateBlock({
    schemaEntries = [],
    rulesText = '',
    snapshotVars = null,
    chatMetadata = null,
    globalVars = null,
    includeNativeLocalVars = true,
    template = '',
    varDirectiveEnabled = true,
} = {}) {
    if (!varDirectiveEnabled) return '';
    const { valuesObj, ruleLines, hasVars } = resolveEffectiveVariableState({
        schemaEntries,
        snapshotVars,
        chatMetadata,
        globalVars,
        includeNativeLocalVars,
    });
    const cleanRules = String(rulesText || '').trim();
    if (!hasVars && !cleanRules) return '';

    const varsJson = hasVars ? JSON.stringify(valuesObj, null, 2) : '{}';
    const varsLines = hasVars
        ? Object.entries(valuesObj).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`).join(', ')
        : '无';

    const combinedRuleParts = [];
    if (ruleLines.length > 0) {
        combinedRuleParts.push('变量说明：\n' + ruleLines.join('\n'));
    }
    if (cleanRules) {
        combinedRuleParts.push('更新规则：\n' + cleanRules);
    }
    const varsRules = combinedRuleParts.join('\n');

    const tpl = (template && String(template).trim()) ? String(template) : DEFAULT_VAR_STATE_TEMPLATE;
    let out = tpl
        .split('{{vars_json}}').join(varsJson)
        .split('{{vars_rules}}').join(varsRules)
        .split('{{vars_lines}}').join(varsLines);

    return out
        .split('\n')
        .filter((line, idx, arr) => !(line.trim() === '' && (idx === 0 || arr[idx - 1].trim() === '')))
        .join('\n')
        .trim();
}
