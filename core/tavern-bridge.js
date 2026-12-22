import { EXTENSION_NAME } from './constants.js';
import { logDebug } from './utils.js';
import { getExtensionStore, getRequestHeaders } from './st-context.js';
import { isFullStageSnapshot } from './state-snapshot.js';
import {
    doesChatSelectChoiceAtFloor,
    findNextAiFloorIdx,
    findLatestMatchingChoiceBranch,
} from './choice-branch-resolver.js';
import { builtinStageMethods } from './bridge/builtin-stage-adapter.js';
import { characterSpriteMethods } from './bridge/character-sprites.js';
import { mediaStorageMethods } from './bridge/media-storage.js';

export class TavernBridge {
    constructor({ getContext }) {
        this.getContext = getContext;
        this.spriteCache = new Map();
        this.backgroundListCache = null;
        this._costumeOverrides = new Map();
        this._lastAppliedExpression = new Map(); // actorKey -> { folder, expression }
        this._expressionsModPromise = null;
        this._hiddenActorIds = new Set();
        this._shownActorIds = new Set();
        this._allSpritesHidden = false;
        this._actorStateMap = new Map();
        this._spriteRenderTokens = new WeakMap();
        this._focusedActorId = null;
        this._activePov = null;
        this._preloadedUrls = new Set();
        this._executedSlashes = new Set();
        this._executedVars = new Set();
        this._executedJumps = new Set();
        this._remoteBgCache = new Map();
        this._remoteBgInFlight = new Map();
        this._persistentBgCacheKey = 'stge_remote_bg_cache_v1';
        this._loadPersistentBgCache();
        if (typeof window !== 'undefined') {
            this._onStageResize = () => this._syncStageLayout();
            window.addEventListener('resize', this._onStageResize);
        }
    }

    _getExtensionSettings() {
        return getExtensionStore(this.getContext());
    }

    _getMsgSwipeKey(msg) { return String(msg?.swipe_id ?? 0); }
    _readExecutedBucket(msg, field) {
        const raw = msg?.extra?.[field];
        const sk = this._getMsgSwipeKey(msg);
        return (raw && typeof raw === 'object' && Array.isArray(raw[sk])) ? raw[sk] : [];
    }
    _pushExecutedBucket(msg, field, token) {
        if (!msg) return;
        if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
        const sk = this._getMsgSwipeKey(msg);
        if (!msg.extra[field] || typeof msg.extra[field] !== 'object' || Array.isArray(msg.extra[field])) {
            msg.extra[field] = {};
        }
        if (!Array.isArray(msg.extra[field][sk])) msg.extra[field][sk] = [];
        if (!msg.extra[field][sk].includes(token)) msg.extra[field][sk].push(token);
    }
    clearExecutedMarks(mesId, swipeId = null) {
        const chat = this.getContext?.()?.chat;
        const idx = Number(mesId);
        const msg = (Array.isArray(chat) && !Number.isNaN(idx) && idx >= 0 && idx < chat.length) ? chat[idx] : null;
        const sk = swipeId !== null && swipeId !== undefined ? String(swipeId) : this._getMsgSwipeKey(msg);
        const prefix = `${idx}:${sk}:`;
        for (const set of [this._executedVars, this._executedSlashes, this._executedJumps]) {
            if (!set) continue;
            for (const k of [...set]) if (k.startsWith(prefix)) set.delete(k);
        }
        if (msg?.extra) {
            for (const f of ['stgeExecutedVars', 'stgeExecutedSlashes', 'stgeExecutedJumps']) {
                const raw = msg.extra[f];
                if (raw && typeof raw === 'object' && !Array.isArray(raw)) delete raw[sk];
                else if (Array.isArray(raw)) delete msg.extra[f];
            }
        }
    }

    getMvuApi() {
        const api = typeof globalThis !== 'undefined' ? globalThis.Mvu : null;
        if (api && typeof api.getMvuData === 'function' && typeof api.replaceMvuData === 'function') return api;
        return null;
    }

    _computeNextVarValue(op, value, oldVal) {
        if (op === 'add') {
            const base = Number(oldVal);
            const delta = Number(value);
            return (Number.isFinite(base) ? base : 0) + (Number.isFinite(delta) ? delta : 0);
        }
        return value;
    }

    readMvuData(mesId = null) {
        const mvu = this.getMvuApi();
        if (!mvu) return null;
        const candidates = [];
        if (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)) && Number(mesId) >= 0) {
            candidates.push({ type: 'message', message_id: Number(mesId) });
        }
        candidates.push({ type: 'message', message_id: 'latest' });
        for (const opt of candidates) {
            try {
                const data = mvu.getMvuData(opt);
                if (data && typeof data === 'object' && data.stat_data && typeof data.stat_data === 'object') {
                    return { mvu, data, readOption: opt };
                }
            } catch {}
        }
        return null;
    }

    hasActiveMvuData(mesId = null) {
        return Boolean(this.readMvuData(mesId));
    }

    _getNestedMvuValue(statData, dotPath) {
        if (!statData || typeof statData !== 'object') return { found: false, value: undefined, isTuple: false };
        const parts = String(dotPath || '').split('.').filter(Boolean);
        let cur = statData;
        for (const part of parts) {
            if (cur === null || cur === undefined || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, part)) {
                return { found: false, value: undefined, isTuple: false };
            }
            cur = cur[part];
        }
        if (Array.isArray(cur) && cur.length >= 1) {
            return { found: true, value: cur[0], isTuple: true };
        }
        return { found: true, value: cur, isTuple: false };
    }

    _setNestedMvuValue(statData, dotPath, newVal) {
        if (!statData || typeof statData !== 'object') return;
        const parts = String(dotPath || '').split('.').filter(Boolean);
        if (parts.length === 0) return;
        let cur = statData;
        for (let i = 0; i < parts.length - 1; i++) {
            const p = parts[i];
            if (!cur[p] || typeof cur[p] !== 'object' || Array.isArray(cur[p])) cur[p] = {};
            cur = cur[p];
        }
        const last = parts[parts.length - 1];
        if (Array.isArray(cur[last]) && cur[last].length >= 1) {
            cur[last] = [newVal, ...cur[last].slice(1)];
        } else {
            cur[last] = newVal;
        }
    }

    _applyNestedMvuOp(statData, dotPath, { op, key = '', value }) {
        if (!statData || typeof statData !== 'object') return undefined;
        const parts = String(dotPath || '').split('.').filter(Boolean);
        if (parts.length === 0) return undefined;
        if (op === 'remove') {
            let parent = statData;
            for (let i = 0; i < parts.length - 1; i++) {
                if (!parent || typeof parent !== 'object') return undefined;
                parent = parent[parts[i]];
            }
            if (!parent || typeof parent !== 'object') return undefined;
            const last = parts[parts.length - 1];
            const target = parent[last];
            if (value === undefined) { delete parent[last]; return undefined; }
            if (Array.isArray(target)) { parent[last] = target.filter((item) => item !== value); return parent[last]; }
            if (target && typeof target === 'object') { delete target[String(value)]; return target; }
            return target;
        }
        let cur = statData;
        for (let i = 0; i < parts.length - 1; i++) {
            const p = parts[i];
            if (!cur[p] || typeof cur[p] !== 'object' || Array.isArray(cur[p])) cur[p] = {};
            cur = cur[p];
        }
        const last = parts[parts.length - 1];
        if (key) {
            if (!cur[last] || typeof cur[last] !== 'object' || Array.isArray(cur[last])) cur[last] = {};
            cur[last][key] = value;
            return cur[last];
        }
        if (Array.isArray(cur[last])) { cur[last].push(value); return cur[last]; }
        if (cur[last] && typeof cur[last] === 'object' && value && typeof value === 'object' && !Array.isArray(value)) {
            Object.assign(cur[last], value);
            return cur[last];
        }
        cur[last] = cur[last] === undefined ? ((value && typeof value === 'object') ? value : [value]) : value;
        return cur[last];
    }

    async applyVariableMutation({ path, op = 'add', key = '', value = undefined, once = true, cueKey = '', cueIndex = -1, force = false }, mesId = null) {
        const cleanPath = String(path || '').trim();
        if (!cleanPath) return null;
        const cleanKey = String(key || '').trim();
        const ctx = this.getContext?.() || {};
        const chat = ctx.chat;
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId))) ? Number(mesId) : (Array.isArray(chat) ? chat.length - 1 : -1);
        const msg = (Array.isArray(chat) && idx >= 0 && idx < chat.length) ? chat[idx] : null;
        const sk = this._getMsgSwipeKey(msg);
        const idxTag = Number.isInteger(cueIndex) && cueIndex >= 0 ? `#${cueIndex}` : '_';
        const valToken = typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value ?? '');
        const token = String(cueKey || `${idxTag}:${cleanPath}:${op}:${cleanKey}:${valToken}`);
        const dedupKey = `${idx}:${sk}:${token}`;
        if (once && !force) {
            if (this._executedVars.has(dedupKey) || this._readExecutedBucket(msg, 'stgeExecutedVars').includes(token)) {
                return { path: cleanPath, op, key: cleanKey, value, skipped: true, reason: 'already_executed' };
            }
            this._executedVars.add(dedupKey);
            this._pushExecutedBucket(msg, 'stgeExecutedVars', token);
        }
        const isGlobal = /^global:/i.test(cleanPath);
        const isLocal = /^local:/i.test(cleanPath);
        let oldVal = 0, newVal = value, scope = 'mvu';
        if (isGlobal || isLocal) {
            scope = isGlobal ? 'global' : 'local';
            const stKey = cleanPath.replace(/^(global|local):/i, '').trim();
            const stApi = isGlobal ? ctx.variables?.global : ctx.variables?.local;
            if (stKey && typeof stApi?.get === 'function') {
                try { const p = stApi.get(stKey); if (p !== undefined && p !== '' && !Number.isNaN(Number(p))) oldVal = Number(p); } catch {}
            }
            if (op === 'remove') {
                newVal = '';
                if (stKey && typeof stApi?.set === 'function') { try { stApi.set(stKey, ''); } catch {} }
            } else {
                newVal = this._computeNextVarValue(op === 'add' ? 'add' : 'set', value, oldVal);
                if (stKey && typeof stApi?.set === 'function') { try { stApi.set(stKey, newVal); } catch {} }
            }
            try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch (err) { logDebug('tavern-bridge', 'saveChatConditional failed:', err); }
            return { path: cleanPath, op, key: cleanKey, value, oldVal, newVal, scope, syncedNativeVar: true };
        }
        const mvuCtx = this.readMvuData(idx >= 0 ? idx : null);
        if (!mvuCtx) {
            logDebug('tavern-bridge', 'MVU unavailable, skipping @var:', cleanPath);
            return { path: cleanPath, op, key: cleanKey, value, scope: 'mvu', usedMvu: false, skipped: true, reason: 'mvu_unavailable' };
        }

        const { mvu, data: oldMvuData } = mvuCtx;
        const existing = this._getNestedMvuValue(oldMvuData.stat_data, cleanPath);
        oldVal = existing.found ? existing.value : (op === 'assign' || op === 'insert' || op === 'remove' ? undefined : 0);
        const writeOpt = idx >= 0 ? { type: 'message', message_id: idx } : { type: 'message', message_id: 'latest' };
        let cmd = '';
        if (op === 'assign' || op === 'insert') {
            const fnName = op === 'insert' ? '_.insert' : '_.assign';
            cmd = cleanKey
                ? `${fnName}(${JSON.stringify(cleanPath)}, ${JSON.stringify(cleanKey)}, ${JSON.stringify(value)}); // STGE @var`
                : `${fnName}(${JSON.stringify(cleanPath)}, ${JSON.stringify(value)}); // STGE @var`;
            newVal = value;
        } else if (op === 'remove') {
            cmd = value !== undefined
                ? `_.remove(${JSON.stringify(cleanPath)}, ${JSON.stringify(value)}); // STGE @var`
                : `_.remove(${JSON.stringify(cleanPath)}); // STGE @var`;
            newVal = undefined;
        } else {
            newVal = this._computeNextVarValue(op, value, oldVal);
            cmd = `_.set(${JSON.stringify(cleanPath)}, ${JSON.stringify(newVal)}); // STGE @var`;
        }
        let nextMvuData = null;
        if (typeof mvu.parseMessage === 'function') {
            try {
                const parsed = await mvu.parseMessage(cmd, oldMvuData);
                if (parsed && typeof parsed === 'object' && parsed.stat_data && typeof parsed.stat_data === 'object') nextMvuData = parsed;
            } catch (err) {
                logDebug('tavern-bridge', 'mvu.parseMessage failed:', err);
            }
        }
        if (!nextMvuData) {
            nextMvuData = JSON.parse(JSON.stringify(oldMvuData));
            if (op === 'assign' || op === 'insert' || op === 'remove') this._applyNestedMvuOp(nextMvuData.stat_data, cleanPath, { op, key: cleanKey, value });
            else this._setNestedMvuValue(nextMvuData.stat_data, cleanPath, newVal);
        }
        await mvu.replaceMvuData(nextMvuData, writeOpt);
        return { path: cleanPath, op, key: cleanKey, value, oldVal, newVal, scope: 'mvu', usedMvu: true, syncedNativeVar: false };
    }

    async executeSlashCommand(command, { mesId = null, once = true, cueKey = '', cueIndex = -1, force = false } = {}) {
        const rawCmd = String(command || '').trim();
        if (!rawCmd) return { ok: false, skipped: true, reason: 'empty', command: '' };
        const cmd = rawCmd.startsWith('/') ? rawCmd : `/${rawCmd}`;
        const ctx = this.getContext?.() || {};
        const chat = ctx.chat;
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId))) ? Number(mesId) : (Array.isArray(chat) ? chat.length - 1 : -1);
        const msg = (Array.isArray(chat) && idx >= 0 && idx < chat.length) ? chat[idx] : null;
        const sk = this._getMsgSwipeKey(msg);
        const idxTag = Number.isInteger(cueIndex) && cueIndex >= 0 ? `#${cueIndex}` : '_';
        const token = String(cueKey || `${idxTag}:${cmd}`);
        const dedupKey = `${idx}:${sk}:${token}`;
        if (once && !force) {
            if (this._executedSlashes.has(dedupKey) || this._readExecutedBucket(msg, 'stgeExecutedSlashes').includes(token)) {
                return { ok: true, skipped: true, reason: 'already_executed', command: cmd };
            }
            this._executedSlashes.add(dedupKey);
            this._pushExecutedBucket(msg, 'stgeExecutedSlashes', token);
            try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch (err) { logDebug('tavern-bridge', 'saveChatConditional failed:', err); }
        }
        const execWithOpts = typeof ctx.executeSlashCommandsWithOptions === 'function' ? ctx.executeSlashCommandsWithOptions : null;
        const execLegacy = typeof ctx.executeSlashCommands === 'function' ? ctx.executeSlashCommands : null;
        if (!execWithOpts && !execLegacy) return { ok: false, skipped: false, reason: 'unavailable', command: cmd };
        try {
            const result = execWithOpts ? await execWithOpts(cmd, { handleExecutionErrors: true, handleParserErrors: true }) : await execLegacy(cmd);
            return { ok: true, skipped: false, command: cmd, pipe: result?.pipe ?? result ?? '' };
        } catch (err) {
            return { ok: false, skipped: false, reason: err?.message || String(err), command: cmd };
        }
    }

    _getBranchTreeScopeKey(ctx) {
        if (ctx?.groupId) return `group:${ctx.groupId}`;
        const ch = (ctx?.characterId !== undefined && Array.isArray(ctx?.characters)) ? ctx.characters[ctx.characterId] : null;
        return ch?.name ? `char:${ch.name}` : 'global';
    }
    _ensureAnchorMeta(ctx, anchor, mesId = null, options = []) {
        const name = String(anchor || '').trim();
        if (!name) return null;
        if (!ctx.chatMetadata || typeof ctx.chatMetadata !== 'object') ctx.chatMetadata = {};
        if (!ctx.chatMetadata.stgeAnchors || typeof ctx.chatMetadata.stgeAnchors !== 'object') ctx.chatMetadata.stgeAnchors = {};
        if (!ctx.chatMetadata.stgeAnchors[name]) ctx.chatMetadata.stgeAnchors[name] = { mesId: Number.isInteger(mesId) ? mesId : null, options: [], chosen: [] };
        const entry = ctx.chatMetadata.stgeAnchors[name];
        if (Number.isInteger(mesId)) entry.mesId = mesId;
        if (Array.isArray(options) && options.length > 0) entry.options = options.map(o => String(o?.label || o?.raw || o || '').trim()).filter(Boolean);
        return entry;
    }
    getChoiceAnchorInfo(anchor) {
        const name = String(anchor || '').trim();
        return name ? (this.getContext?.()?.chatMetadata?.stgeAnchors?.[name] || null) : null;
    }
    getChosenLabelsForFloor(mesId, { anchor = '', options = [] } = {}) {
        const chosen = new Set();
        const add = (val) => {
            const clean = String(val || '').trim();
            if (clean) chosen.add(clean);
        };
        const anchorName = String(anchor || '').trim();
        if (anchorName) {
            const info = this.getChoiceAnchorInfo(anchorName);
            if (Array.isArray(info?.chosen)) info.chosen.forEach(add);
        }
        const ctx = this.getContext?.() || {};
        const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId))) ? Number(mesId) : -1;
        if (idx >= 0 && idx < chat.length) {
            add(chat[idx]?.extra?.galgameSnapshot?.selectedChoice);
            const nextMsg = chat[idx + 1];
            if (nextMsg?.is_user && Array.isArray(options) && options.length > 0) {
                const userText = String(nextMsg.mes || '').trim();
                if (userText) {
                    const matched = options.some((o) => {
                        const lbl = String(o?.label || '').trim();
                        const raw = String(o?.raw || '').trim();
                        return userText === lbl || userText === raw;
                    });
                    if (matched) add(userText);
                }
            }
        }
        const store = this._getExtensionSettings?.();
        const scopeKey = this._getBranchTreeScopeKey?.(ctx);
        const edges = (store?.branchTreeIndex && scopeKey && Array.isArray(store.branchTreeIndex[scopeKey]))
            ? store.branchTreeIndex[scopeKey]
            : [];
        for (const edge of edges) {
            if (!edge) continue;
            const sameMes = idx >= 0 && Number(edge.mesId) === idx;
            const sameAnchor = Boolean(anchorName) && String(edge.anchor || '').trim() === anchorName;
            if (sameMes || sameAnchor) add(edge.option);
        }
        return Array.from(chosen);
    }
    async registerChoiceAnchor(anchor, mesId, options = []) {
        const ctx = this.getContext?.() || {};
        const entry = this._ensureAnchorMeta(ctx, anchor, Number(mesId), options);
        if (!entry) return null;
        try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch (err) { logDebug('tavern-bridge', 'saveChatConditional failed:', err); }
        return entry;
    }
    async recordChoiceAnchor(anchor, mesId, optionLabel, { options = [], branchName = '' } = {}) {
        const ctx = this.getContext?.() || {};
        const name = String(anchor || '').trim();
        const label = String(optionLabel || '').trim();
        if (!name) return null;
        const entry = this._ensureAnchorMeta(ctx, name, Number(mesId), options);
        if (label && !entry.chosen.includes(label)) entry.chosen.push(label);
        if (branchName) this._recordBranchTreeEdge(ctx, { anchor: name, mesId: Number(mesId), option: label, branchName });
        try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch (err) { logDebug('tavern-bridge', 'saveChatConditional failed:', err); }
        return entry;
    }
    _recordBranchTreeEdge(ctx, edge) {
        const store = this._getExtensionSettings();
        if (!store) return;
        if (!store.branchTreeIndex || typeof store.branchTreeIndex !== 'object') store.branchTreeIndex = {};
        const sk = this._getBranchTreeScopeKey(ctx);
        if (!Array.isArray(store.branchTreeIndex[sk])) store.branchTreeIndex[sk] = [];
        store.branchTreeIndex[sk].push({ ...edge, ts: Date.now() });
        if (typeof ctx.saveSettingsDebounced === 'function') ctx.saveSettingsDebounced();
    }
    recordBranchChoiceEdge(mesId, optionLabel, branchName, { anchor = '' } = {}) {
        const ctx = this.getContext?.() || {};
        const cleanBranch = String(branchName || '').trim();
        if (!cleanBranch) return;
        this._recordBranchTreeEdge(ctx, {
            anchor: String(anchor || '').trim(),
            mesId: Number(mesId),
            option: String(optionLabel || '').trim(),
            branchName: cleanBranch,
        });
    }
    getCurrentChatName(ctxOverride = null) {
        const ctx = ctxOverride || this.getContext?.() || {};
        if (ctx?.groupId) {
            const group = (ctx.groups || []).find(g => String(g.id) === String(ctx.groupId));
            return String(group?.chat_id || '').replace(/.jsonl$/i, '').trim();
        }
        const ch = (ctx?.characterId !== undefined && Array.isArray(ctx?.characters))
            ? ctx.characters[ctx.characterId]
            : null;
        return String(ch?.chat || ctx?.chatId || '').replace(/.jsonl$/i, '').trim();
    }
    async fetchAllScopeChats(ctxOverride = null) {
        const ctx = ctxOverride || this.getContext?.() || {};
        const isGroup = Boolean(ctx?.groupId);
        const headers = getRequestHeaders();
        const liveChat = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const liveMeta = ctx?.chatMetadata || {};
        const currentChatName = this.getCurrentChatName(ctx);
        const chatList = [];

        if (isGroup) {
            const group = (ctx.groups || []).find(g => String(g.id) === String(ctx.groupId));
            const ids = Array.isArray(group?.chats) ? group.chats : (currentChatName ? [currentChatName] : []);
            for (const rawId of ids.slice(0, 40)) {
                const id = String(rawId || '').replace(/.jsonl$/i, '').trim();
                if (!id) continue;
                if (id === currentChatName) {
                    chatList.push({ chatName: id, messages: liveChat, metadata: liveMeta, lastMes: null });
                    continue;
                }
                try {
                    const resp = await fetch('/api/chats/group/get', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ id }),
                    });
                    if (!resp.ok) continue;
                    const data = await resp.json();
                    if (Array.isArray(data) && data.length > 0) {
                        const hasHeader = data[0] && (data[0].chat_metadata || data[0].user_name !== undefined);
                        chatList.push({
                            chatName: id,
                            messages: hasHeader ? data.slice(1) : data,
                            metadata: hasHeader ? (data[0].chat_metadata || {}) : {},
                            lastMes: null,
                        });
                    }
                } catch { /* ignore */ }
            }
        } else {
            const ch = (ctx?.characterId !== undefined && Array.isArray(ctx?.characters))
                ? ctx.characters[ctx.characterId]
                : null;
            if (!ch?.avatar) {
                return { currentChatName, chats: [{ chatName: currentChatName, messages: liveChat, metadata: liveMeta, lastMes: null }] };
            }
            let fileEntries = [];
            try {
                const resp = await fetch('/api/characters/chats', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ avatar_url: ch.avatar }),
                });
                if (resp.ok) {
                    const raw = await resp.json();
                    fileEntries = Array.isArray(raw) ? raw : Object.values(raw || {});
                }
            } catch { /* ignore */ }

            const entryByName = new Map();
            const names = [];
            for (const e of fileEntries) {
                const name = String(e?.file_name || e || '').replace(/.jsonl$/i, '').trim();
                if (!name || entryByName.has(name)) continue;
                entryByName.set(name, e && typeof e === 'object' ? e : null);
                names.push(name);
            }
            if (currentChatName && !entryByName.has(currentChatName)) {
                names.unshift(currentChatName);
                entryByName.set(currentChatName, null);
            }

            for (const name of names.slice(0, 40)) {
                const entry = entryByName.get(name);
                const lastMes = entry?.last_mes ?? null;
                if (name === currentChatName) {
                    chatList.push({ chatName: name, messages: liveChat, metadata: liveMeta, lastMes });
                    continue;
                }
                try {
                    const resp = await fetch('/api/chats/get', {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({ ch_name: ch.name, file_name: name, avatar_url: ch.avatar }),
                    });
                    if (!resp.ok) continue;
                    const data = await resp.json();
                    if (Array.isArray(data) && data.length > 0) {
                        const hasHeader = data[0] && (data[0].chat_metadata || data[0].user_name !== undefined);
                        chatList.push({
                            chatName: name,
                            messages: hasHeader ? data.slice(1) : data,
                            metadata: hasHeader ? (data[0].chat_metadata || {}) : {},
                            lastMes,
                        });
                    }
                } catch { /* ignore */ }
            }
        }

        if (chatList.length === 0 && liveChat.length > 0) {
            chatList.push({ chatName: currentChatName || '当前对话', messages: liveChat, metadata: liveMeta, lastMes: null });
        }
        return { currentChatName, chats: chatList };
    }
    async openChatByName(chatName, ctxOverride = null) {
        const target = String(chatName || '').trim();
        if (!target) return false;
        const ctx = ctxOverride || this.getContext?.() || {};
        const curName = this.getCurrentChatName(ctx);
        if (curName && target === curName) return true;
        try {
            if (ctx?.groupId && typeof ctx.openGroupChat === 'function') {
                await ctx.openGroupChat(ctx.groupId, target);
                return true;
            }
            if (typeof ctx?.openCharacterChat === 'function') {
                await ctx.openCharacterChat(target);
                return true;
            }
        } catch (err) {
            logDebug('tavern-bridge', 'openChatByName failed:', err);
        }
        return false;
    }
    async resolveExistingChoiceBranch(floorIdx, picked) {
        const ctx = this.getContext?.() || {};
        const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
        const idx = Number(floorIdx);
        if (!Number.isInteger(idx) || idx < 0 || idx >= chat.length) {
            return { action: 'create_branch' };
        }
        const currentChatName = this.getCurrentChatName(ctx);
        // Fast path: already in the matching branch -> no network calls needed
        if (doesChatSelectChoiceAtFloor(chat, idx, picked)) {
            return {
                action: 'continue_current',
                chatName: currentChatName,
                nextAiFloorIdx: findNextAiFloorIdx(chat, idx),
            };
        }
        const { currentChatName: resolvedCurName, chats } = await this.fetchAllScopeChats(ctx);
        const store = this._getExtensionSettings();
        const sk = this._getBranchTreeScopeKey(ctx);
        const branchTreeIndex = Array.isArray(store?.branchTreeIndex?.[sk]) ? store.branchTreeIndex[sk] : [];
        return findLatestMatchingChoiceBranch({
            chats,
            currentChatName: resolvedCurName || currentChatName,
            currentMessages: chat,
            floorIdx: idx,
            picked,
            branchTreeIndex,
        });
    }
    async jumpToAnchor(anchor, { mesId = null, once = true, cueKey = '', cueIndex = -1, force = false } = {}) {
        const name = String(anchor || '').trim();
        if (!name) return { ok: false, skipped: true, reason: 'empty_anchor' };
        const ctx = this.getContext?.() || {};
        const chat = ctx.chat || [];
        const curIdx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId))) ? Number(mesId) : (chat.length - 1);
        const msg = (curIdx >= 0 && curIdx < chat.length) ? chat[curIdx] : null;
        const sk = this._getMsgSwipeKey(msg);
        const idxTag = Number.isInteger(cueIndex) && cueIndex >= 0 ? `#${cueIndex}` : '_';
        const token = String(cueKey || `${idxTag}:jump:${name}`);
        const dedupKey = `${curIdx}:${sk}:${token}`;
        if (once && !force) {
            if (this._executedJumps.has(dedupKey) || this._readExecutedBucket(msg, 'stgeExecutedJumps').includes(token)) {
                return { ok: true, skipped: true, reason: 'already_executed', anchor: name };
            }
            this._executedJumps.add(dedupKey);
            this._pushExecutedBucket(msg, 'stgeExecutedJumps', token);
            try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch (err) { logDebug('tavern-bridge', 'saveChatConditional failed:', err); }
        }
        const info = this.getChoiceAnchorInfo(name);
        const targetMesId = info && Number.isInteger(info.mesId) ? info.mesId : -1;
        if (targetMesId < 0 || targetMesId >= chat.length) return { ok: false, skipped: false, reason: `未找到锚点：${name}`, anchor: name };
        if (targetMesId === curIdx) return { ok: true, mode: 'same_floor', anchor: name, mesId: targetMesId };
        const slashRes = await this.executeSlashCommand(`/branch-create ${targetMesId}`, { mesId: curIdx, once: false, force: true });
        const branchName = String(slashRes?.pipe || '').trim();
        if (slashRes.ok && branchName) this._recordBranchTreeEdge(ctx, { anchor: name, mesId: targetMesId, fromMesId: curIdx, branchName });
        return { ok: slashRes.ok, mode: 'branch', anchor: name, mesId: targetMesId, branchName, reason: slashRes.reason };
    }
    getLatestAnchorName() {
        const anchors = this.getContext?.()?.chatMetadata?.stgeAnchors;
        if (!anchors || typeof anchors !== 'object') return '';
        let bestName = '';
        let bestMes = -1;
        for (const [name, info] of Object.entries(anchors)) {
            const m = Number.isInteger(info?.mesId) ? info.mesId : -1;
            if (m >= bestMes) { bestMes = m; bestName = name; }
        }
        return bestName;
    }

    async recordUnlockedEnding({ endType = 'normal', title = '', subtitle = '', mesId = null } = {}) {
        const ctx = this.getContext?.() || {};
        const cleanTitle = String(title || '').trim();
        const type = String(endType || 'normal').trim().toLowerCase();
        const sub = String(subtitle || '').trim();
        const chat = ctx.chat;
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : (Array.isArray(chat) ? chat.length - 1 : -1);
        const msg = (Array.isArray(chat) && idx >= 0 && idx < chat.length) ? chat[idx] : null;
        if (msg) {
            if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
            if (!isFullStageSnapshot(msg.extra.galgameSnapshot)) {
                const hydrated = typeof window !== 'undefined' ? window.STGalgameEngine?.resolveSnapshotUpTo?.(idx) : null;
                msg.extra.galgameSnapshot = hydrated
                    ? { ...hydrated, ...(msg.extra.galgameSnapshot || {}) }
                    : { ...(msg.extra.galgameSnapshot || {}), version: 1, _partial: true };
                if (hydrated) delete msg.extra.galgameSnapshot._partial;
            }
            msg.extra.galgameSnapshot.ending = { type, title: cleanTitle, subtitle: sub };
            try { if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional(); } catch (err) { logDebug('tavern-bridge', 'saveChatConditional failed:', err); }
        }
        const store = this._getExtensionSettings();
        if (store && cleanTitle) {
            if (!store.unlockedEndings || typeof store.unlockedEndings !== 'object') store.unlockedEndings = {};
            const sk = this._getBranchTreeScopeKey(ctx);
            if (!Array.isArray(store.unlockedEndings[sk])) store.unlockedEndings[sk] = [];
            const exists = store.unlockedEndings[sk].some(e => e.title === cleanTitle && e.type === type);
            if (!exists) {
                store.unlockedEndings[sk].push({ type, title: cleanTitle, subtitle: sub, ts: Date.now() });
                if (typeof ctx.saveSettingsDebounced === 'function') ctx.saveSettingsDebounced();
            }
        }
        return { type, title: cleanTitle, subtitle: sub };
    }

    async recordSelectedChoice(choiceText, mesId = null) {
        const ctx = this.getContext?.() || {};
        const chat = ctx.chat;
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : (Array.isArray(chat) ? chat.length - 1 : -1);
        const msg = (Array.isArray(chat) && idx >= 0 && idx < chat.length) ? chat[idx] : null;
        if (!msg) return;
        if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
        if (!isFullStageSnapshot(msg.extra.galgameSnapshot)) {
            const hydrated = typeof window !== 'undefined' ? window.STGalgameEngine?.resolveSnapshotUpTo?.(idx) : null;
            msg.extra.galgameSnapshot = hydrated
                ? { ...hydrated, ...(msg.extra.galgameSnapshot || {}) }
                : { ...(msg.extra.galgameSnapshot || {}), version: 1, _partial: true };
            if (hydrated) delete msg.extra.galgameSnapshot._partial;
        }
        msg.extra.galgameSnapshot.selectedChoice = String(choiceText || '').trim();
        try {
            if (typeof ctx.saveChatConditional === 'function') await ctx.saveChatConditional();
        } catch (err) { logDebug('tavern-bridge', 'saveChatConditional failed:', err); }
    }

    submitChoiceText(text, mode = 'auto') {
        const clean = String(text || '').trim();
        if (!clean) return false;
        const textarea = document.getElementById('send_textarea');
        if (!textarea) return false;
        textarea.value = clean;
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
        textarea.dispatchEvent(new Event('change', { bubbles: true }));
        if (mode !== 'fill') {
            const sendBtn = document.getElementById('send_but');
            if (sendBtn) {
                setTimeout(() => sendBtn.click(), 30);
            }
        } else {
            const inputHidden = document.body?.classList?.contains('stge-immersive')
                || document.body?.classList?.contains('stge-ai-takeover');
            if (inputHidden && !document.body.classList.contains('stge-immersive-input-open')) {
                window.STGalgameEngine?.toggleImmersiveInput?.(true);
            } else {
                textarea.focus();
            }
        }
        return true;
    }
}

Object.assign(
    TavernBridge.prototype,
    builtinStageMethods,
    characterSpriteMethods,
    mediaStorageMethods,
);
