import { CUE_TYPE, SNAPSHOT_KEY, getScopedTakeoverPrompts, renderTakeoverPromptTemplate } from '../core/constants.js';
import { extractGalDataBlock, parseGalDataCues } from '../core/script-parser.js';
import { resolveScopedCustomDirectives } from '../core/directive-registry.js';
import { stripUnselectedBranches } from '../core/prompt-injector.js';
import { getScopedStoryGraph, isStoryGraphActive, findAutoTriggerEdge } from '../core/story-graph.js';

function normChoice(str) {
    return String(str || '').trim().toLowerCase();
}

export function extractBranchVarCues(cues, pickedChoice) {
    if (!Array.isArray(cues) || !pickedChoice) return [];
    const want = normChoice(pickedChoice);
    const wantKey = want.split(/[:：]/)[0]?.trim() || want;
    const wantLabel = want.includes(':') || want.includes('：')
        ? want.replace(/^[^:：]+[:：]\s*/, '').trim()
        : want;

    const vars = [];
    let inMatchedBranch = false;
    for (const cue of cues) {
        if (!cue) continue;
        if (cue.type === CUE_TYPE.BRANCH) {
            const k = normChoice(cue.key);
            inMatchedBranch = Boolean(k && (k === want || k === wantKey || k === wantLabel));
            continue;
        }
        if (cue.type === CUE_TYPE.ENDBRANCH) {
            inMatchedBranch = false;
            continue;
        }
        if (inMatchedBranch && cue.type === CUE_TYPE.VAR) {
            vars.push(cue);
        }
    }
    return vars;
}

export function extractBranchNodeCue(cues, pickedChoice) {
    if (!Array.isArray(cues) || !pickedChoice) return null;
    const want = normChoice(pickedChoice);
    const wantKey = want.split(/[:：]/)[0]?.trim() || want;
    const wantLabel = want.includes(':') || want.includes('：')
        ? want.replace(/^[^:：]+[:：]\s*/, '').trim()
        : want;

    // 1. Check direct @choice(... -> targetNodeId) binding first
    for (const cue of cues) {
        if (cue?.type !== CUE_TYPE.CHOICE || !Array.isArray(cue.options)) continue;
        for (const opt of cue.options) {
            if (!opt?.nodeTarget) continue;
            const ok = normChoice(opt.key);
            const ol = normChoice(opt.label);
            const oraw = normChoice(opt.raw);
            if (
                (ok && (ok === want || ok === wantKey)) ||
                (ol && (ol === want || ol === wantLabel)) ||
                (oraw && oraw === want)
            ) {
                return { type: CUE_TYPE.NODE, nodeId: opt.nodeTarget, blocking: false };
            }
        }
    }

    // 2. Fallback to @node(...) inside matching @branch(...)
    let inMatchedBranch = false;
    for (const cue of cues) {
        if (!cue) continue;
        if (cue.type === CUE_TYPE.BRANCH) {
            const k = normChoice(cue.key);
            inMatchedBranch = Boolean(k && (k === want || k === wantKey || k === wantLabel));
            continue;
        }
        if (cue.type === CUE_TYPE.ENDBRANCH) {
            inMatchedBranch = false;
            continue;
        }
        if (inMatchedBranch && cue.type === CUE_TYPE.NODE && cue.nodeId) {
            return cue;
        }
    }
    return null;
}

export function simulateVarMutations(baseVars = {}, varCues = []) {
    const out = { ...(baseVars && typeof baseVars === 'object' ? baseVars : {}) };
    const changes = [];
    for (const cue of (varCues || [])) {
        const rawPath = String(cue?.path || '').trim();
        if (!rawPath) continue;
        const cleanPath = rawPath.replace(/^(local|global):/i, '').trim();
        if (!cleanPath) continue;
        const op = String(cue.op || 'set').toLowerCase();
        const prev = out[cleanPath];
        let nextVal;
        if (op === 'add') {
            const baseNum = Number(prev ?? 0);
            const delta = Number(cue.value ?? 0);
            nextVal = (Number.isFinite(baseNum) ? baseNum : 0) + (Number.isFinite(delta) ? delta : 0);
        } else {
            nextVal = cue.value;
        }
        out[cleanPath] = nextVal;
        changes.push({ path: cleanPath, rawPath, op, prev, next: nextVal });
    }
    return { vars: out, changes };
}

function analyzeFloorForTakeover(cues = []) {
    let hasChoice = false;
    let hasBranch = false;
    let hasEnding = false;
    let anchor = '';
    for (const c of (cues || [])) {
        if (!c) continue;
        if (c.type === CUE_TYPE.CHOICE) {
            hasChoice = true;
            if (!anchor && c.anchor) anchor = String(c.anchor).trim();
        } else if (c.type === CUE_TYPE.BRANCH) {
            hasBranch = true;
        } else if (c.type === CUE_TYPE.ENDING) {
            hasEnding = true;
        }
    }
    return { hasChoice, hasBranch, hasEnding, anchor };
}
export class TakeoverPrefetcher {
    constructor({
        getContext,
        getSettings,
        tavernBridge,
        stageRenderer,
        audioManager,
        ttsRouter,
        cgOrchestrator,
        onCommitFloor,
        generateQuiet = null,
    }) {
        this.getContext = getContext;
        this.getSettings = getSettings;
        this.tavernBridge = tavernBridge;
        this.stageRenderer = stageRenderer;
        this.audioManager = audioManager;
        this.ttsRouter = ttsRouter;
        this.cgOrchestrator = cgOrchestrator;
        this.onCommitFloor = onCommitFloor;
        this._generateQuietOverride = generateQuiet;

        this._token = 0;
        this._job = null;
        this._quietRunning = false;
        this._commitWhenReady = null;
    }

    isQuietRunning() {
        return Boolean(this._quietRunning);
    }

    getStatus() {
        if (!this._job) return { status: 'idle', parentMesId: null };
        return {
            status: this._job.status,
            parentMesId: this._job.parentMesId,
            reason: this._job.reason,
            selectedChoice: this._job.selectedChoice || '',
            hasText: Boolean(this._job.text && this._job.text.trim()),
        };
    }

    invalidate(_reason = '', { keepBadge = false } = {}) {
        const hadJob = Boolean(this._job);
        this._token++;
        this._job = null;
        this._commitWhenReady = null;
        if (!keepBadge && hadJob) {
            this.stageRenderer?.setPrefetchBadge?.('idle');
        }
    }

    _isLatestAiFloor(mesId, ctx) {
        const chat = ctx?.chat || [];
        const target = Number(mesId);
        if (!Number.isFinite(target) || target < 0 || target >= chat.length) return false;
        for (let i = chat.length - 1; i >= 0; i--) {
            if (!chat[i]?.is_user) return i === target;
        }
        return false;
    }

    _parseCues(rawText, settings, ctx) {
        if (!rawText) return [];
        try {
            const block = extractGalDataBlock(rawText);
            const body = block?.found ? block.content : rawText;
            return parseGalDataCues(body, {
                preSanitizePatterns: settings?.preSanitizePatterns,
                statusDrawerPatterns: settings?.statusDrawerPatterns,
                customDirectives: resolveScopedCustomDirectives(settings, ctx),
            });
        } catch {
            return [];
        }
    }

    scheduleForFloor(mesId, rawText = null) {
        const settings = this.getSettings?.() || {};
        if (!settings.enabled || !settings.aiTakeoverMode) return false;
        const ctx = this.getContext?.() || {};
        if (!this._isLatestAiFloor(mesId, ctx)) return false;

        const text = rawText ?? ctx.chat?.[Number(mesId)]?.mes ?? '';
        if (!/<vn_script>/i.test(text)) return false;
        const cues = this._parseCues(text, settings, ctx);
        const info = analyzeFloorForTakeover(cues);
        if (info.hasEnding || info.hasChoice) return false;

        if (this._job && this._job.parentMesId === Number(mesId) && this._job.chatLen === (ctx.chat?.length || 0) && this._job.status !== 'error') {
            return true;
        }

        const prompts = getScopedTakeoverPrompts(settings, ctx);
        this._startJob({
            parentMesId: Number(mesId),
            chatLen: ctx.chat?.length || 0,
            reason: 'no_choice',
            quietPrompt: prompts.continuePrompt,
            varCues: [],
        });
        return true;
    }

    scheduleForBranch(mesId, { pickedChoice = '', pickedLabel = '', anchor = '', rawText = null } = {}) {
        const settings = this.getSettings?.() || {};
        if (!settings.enabled || !settings.aiTakeoverMode) return false;
        const ctx = this.getContext?.() || {};
        if (!this._isLatestAiFloor(mesId, ctx)) return false;

        const text = rawText ?? ctx.chat?.[Number(mesId)]?.mes ?? '';
        const cues = this._parseCues(text, settings, ctx);
        const info = analyzeFloorForTakeover(cues);
        if (info.hasEnding) return false;

        const varCues = extractBranchVarCues(cues, pickedChoice || pickedLabel);
        const nodeCue = extractBranchNodeCue(cues, pickedChoice || pickedLabel);
        let nextStoryNodeId = nodeCue?.nodeId || null;
        if (!nextStoryNodeId) {
            const storyGraph = getScopedStoryGraph(settings, ctx);
            if (isStoryGraphActive(storyGraph)) {
                const curSnap = ctx.chat?.[Number(mesId)]?.extra?.[SNAPSHOT_KEY] || null;
                const fromId = curSnap?.storyNodeId || storyGraph.startNodeId;
                const turns = Number(curSnap?.storyNodeTurns) || 0;
                const baseVars = {};
                for (const vc of varCues) {
                    const p = String(vc?.path || '').replace(/^(local|global):/i, '').trim();
                    if (p && typeof window !== 'undefined' && typeof window.STGalgameEngine?.resolveVarValue === 'function') {
                        baseVars[p] = window.STGalgameEngine.resolveVarValue(p, mesId);
                    }
                }
                const sim = simulateVarMutations(baseVars, varCues);
                const simResolve = (path) => {
                    const clean = String(path || '').trim();
                    if (Object.prototype.hasOwnProperty.call(sim.vars, clean)) return sim.vars[clean];
                    return typeof window !== 'undefined' ? window.STGalgameEngine?.resolveVarValue?.(clean, mesId) : undefined;
                };
                const autoEdge = findAutoTriggerEdge(storyGraph, fromId, { resolveVar: simResolve, turns });
                if (autoEdge?.to) nextStoryNodeId = autoEdge.to;
            }
        }
        const prompts = getScopedTakeoverPrompts(settings, ctx);
        const quietPrompt = renderTakeoverPromptTemplate(prompts.branchPrompt, {
            pickedOption: pickedLabel || pickedChoice,
            anchor: anchor || info.anchor || '当前场景',
        });

        this._startJob({
            parentMesId: Number(mesId),
            chatLen: ctx.chat?.length || 0,
            reason: 'branch_picked',
            selectedChoice: pickedChoice || pickedLabel,
            anchor: anchor || info.anchor || '',
            quietPrompt,
            varCues,
            nextStoryNodeId,
        });
        return true;
    }
    _applyTempSimulatedVars(ctx, varCues) {
        if (!Array.isArray(varCues) || varCues.length === 0) return () => {};
        const meta = ctx?.chatMetadata;
        if (!meta || typeof meta !== 'object') return () => {};
        const hadVars = Object.prototype.hasOwnProperty.call(meta, 'variables');
        const target = (meta.variables && typeof meta.variables === 'object') ? meta.variables : (meta.variables = {});
        const { changes } = simulateVarMutations(target, varCues);
        if (changes.length === 0) return () => {};

        const saved = new Map();
        for (const ch of changes) {
            if (!saved.has(ch.path)) {
                saved.set(ch.path, {
                    existed: Object.prototype.hasOwnProperty.call(target, ch.path),
                    value: target[ch.path],
                });
            }
            target[ch.path] = ch.next;
        }
        let restored = false;
        return () => {
            if (restored) return;
            restored = true;
            for (const [k, snap] of saved.entries()) {
                if (snap.existed) target[k] = snap.value;
                else delete target[k];
            }
            if (!hadVars && Object.keys(target).length === 0) {
                delete meta.variables;
            }
        };
    }

    _warmMediaForText(text) {
        const settings = this.getSettings?.() || {};
        const ctx = this.getContext?.() || {};
        const cues = this._parseCues(text, settings, ctx);
        if (!cues.length) return cues;

        try {
            this.tavernBridge?.preloadExpressionsForCues?.(cues);
        } catch { /* ignore */ }

        const ttsEnabled = Boolean(settings.tts?.enabled);
        let ttsPreloaded = 0;
        let bgPreloaded = false;
        for (const cue of cues) {
            if (!cue) continue;
            if (cue.type === CUE_TYPE.CG && cue.action !== 'close') {
                try { this.cgOrchestrator?.onStreamingCgCue?.(cue); } catch { /* ignore */ }
            }
            if (cue.type === CUE_TYPE.BGM || cue.type === CUE_TYPE.AMB || cue.type === CUE_TYPE.SFX || cue.type === CUE_TYPE.SFX_LOOP) {
                try { this.audioManager?.prefetchAudio?.(cue.type, cue.tag); } catch { /* ignore */ }
            }
            if (!bgPreloaded && cue.type === CUE_TYPE.BG && cue.tag) {
                bgPreloaded = true;
                try { this.stageRenderer?.prefetchBackground?.(cue.tag); } catch { /* ignore */ }
            }
            if (ttsEnabled && ttsPreloaded < 3 && cue.blocking && cue.text) {
                if (cue.type === CUE_TYPE.DIALOGUE || cue.type === CUE_TYPE.THOUGHT || cue.type === CUE_TYPE.NARRATION) {
                    ttsPreloaded++;
                    try { this.ttsRouter?.preload?.(cue); } catch { /* ignore */ }
                }
            }
        }
        return cues;
    }

    async _startJob({ parentMesId, chatLen, reason, selectedChoice = '', anchor = '', quietPrompt = '', varCues = [], nextStoryNodeId = null }) {
        const token = ++this._token;
        const job = {
            token,
            parentMesId,
            chatLen,
            reason,
            selectedChoice,
            anchor,
            quietPrompt,
            status: 'pending',
            text: '',
            cues: [],
            startedAt: Date.now(),
        };
        this._job = job;
        this.stageRenderer?.setPrefetchBadge?.('loading', '预热下一楼...');

        const ctx = this.getContext?.() || {};
        const genFn = this._generateQuietOverride || ctx.generateQuietPrompt;
        if (typeof genFn !== 'function') {
            job.status = 'error';
            this.stageRenderer?.setPrefetchBadge?.('idle');
            return;
        }

        const restoreVars = this._applyTempSimulatedVars(ctx, varCues);
        const hadPrevNodeOverride = typeof window !== 'undefined' && Boolean(window.STGalgameEngine);
        const prevNodeOverride = hadPrevNodeOverride ? window.STGalgameEngine._prefetchStoryNodeOverride : undefined;
        if (nextStoryNodeId && hadPrevNodeOverride) {
            window.STGalgameEngine._prefetchStoryNodeOverride = nextStoryNodeId;
        }
        const restoreAll = () => {
            restoreVars();
            if (nextStoryNodeId && hadPrevNodeOverride) {
                if (prevNodeOverride === undefined) delete window.STGalgameEngine._prefetchStoryNodeOverride;
                else window.STGalgameEngine._prefetchStoryNodeOverride = prevNodeOverride;
            }
        };
        const eventSource = ctx.eventSource;
        const promptReadyEvt = ctx.event_types?.CHAT_COMPLETION_PROMPT_READY;
        const onPromptReady = () => { restoreAll(); };
        if (eventSource && promptReadyEvt) {
            try { eventSource.once?.(promptReadyEvt, onPromptReady); } catch { /* ignore */ }
        }

        this._quietRunning = true;
        try {
            const raw = await genFn({
                quietPrompt,
                quietToLoud: false,
                skipWIAN: false,
                removeReasoning: true,
            });
            restoreAll();
            if (token !== this._token || this._job !== job) return;

            const text = String(raw || '').trim();
            if (!text) {
                job.status = 'error';
                this.stageRenderer?.setPrefetchBadge?.('idle');
                return;
            }
            job.text = text;
            job.cues = this._warmMediaForText(text);
            job.status = 'ready';
            this.stageRenderer?.setPrefetchBadge?.('ready', '下一楼已就绪');

            if (this._commitWhenReady && this._commitWhenReady.parentMesId === parentMesId) {
                const pending = this._commitWhenReady;
                this._commitWhenReady = null;
                await this._commitReadyJob(job, pending);
            }
        } catch (err) {
            restoreAll();
            if (token === this._token && this._job === job) {
                job.status = 'error';
                this.stageRenderer?.setPrefetchBadge?.('idle');
                console.warn('[ST-Galgame-Engine] Takeover prefetch failed:', err);
            }
        } finally {
            this._quietRunning = false;
            restoreAll();
            if (eventSource && promptReadyEvt && typeof eventSource.removeListener === 'function') {
                try { eventSource.removeListener(promptReadyEvt, onPromptReady); } catch { /* ignore */ }
            }
        }
    }
    async _commitReadyJob(job, { autoOn = false, skipOn = false } = {}) {
        const ctx = this.getContext?.() || {};
        const chat = ctx.chat;
        if (!Array.isArray(chat)) return false;
        if (chat.length !== job.chatLen) {
            this.invalidate('chat_length_changed');
            return false;
        }
        const prevAi = chat[job.parentMesId] || [...chat].reverse().find(m => m && !m.is_user) || {};
        const activeChar = ctx.characters?.[ctx.characterId];
        const charName = prevAi.name || activeChar?.name || ctx.name2 || 'Assistant';
        const msg = {
            name: charName,
            is_user: false,
            is_system: false,
            send_date: new Date().toLocaleString(),
            mes: job.text,
            swipe_id: 0,
            swipes: [job.text],
            extra: {
                galgamePrefetched: true,
            },
        };
        if (prevAi.original_avatar) msg.original_avatar = prevAi.original_avatar;
        if (prevAi.force_avatar) msg.force_avatar = prevAi.force_avatar;

        this._job = null;
        this._commitWhenReady = null;
        this.stageRenderer?.setPrefetchBadge?.('idle');

        chat.push(msg);
        const newIdx = chat.length - 1;
        if (typeof ctx.addOneMessage === 'function') {
            ctx.addOneMessage(msg, { forceId: newIdx, scroll: true });
        }
        if (ctx.eventSource?.emit && ctx.event_types?.CHARACTER_MESSAGE_RENDERED) {
            try { await ctx.eventSource.emit(ctx.event_types.CHARACTER_MESSAGE_RENDERED, newIdx); } catch { /* ignore */ }
        }
        try { await ctx.saveChat?.(); } catch { /* ignore */ }
        if (typeof this.onCommitFloor === 'function') {
            await this.onCommitFloor(newIdx, { autoOn, skipOn });
        }
        return true;
    }

    consumeOrWait(parentMesId, { autoOn = false, skipOn = false } = {}) {
        const settings = this.getSettings?.() || {};
        if (!settings.enabled || !settings.aiTakeoverMode) return false;
        const ctx = this.getContext?.() || {};
        const pid = Number(parentMesId);
        if (!this._isLatestAiFloor(pid, ctx)) return false;

        if (this._job && this._job.parentMesId === pid && this._job.chatLen === (ctx.chat?.length || 0)) {
            if (this._job.status === 'ready' && this._job.text.trim()) {
                this._commitReadyJob(this._job, { autoOn, skipOn });
                return true;
            }
            if (this._job.status === 'pending') {
                this._commitWhenReady = { parentMesId: pid, autoOn, skipOn };
                this.stageRenderer?.showToast?.('下一楼仍在预热中，完成后将自动衔接...');
                return true;
            }
        }

        const rawText = ctx.chat?.[pid]?.mes || '';
        const cues = this._parseCues(rawText, settings, ctx);
        const info = analyzeFloorForTakeover(cues);
        if (info.hasEnding) return false;

        const selected = ctx.chat?.[pid]?.extra?.galgameSnapshot?.selectedChoice || '';
        if (info.hasChoice && !selected) return false;

        this._commitWhenReady = { parentMesId: pid, autoOn, skipOn };
        if (selected && info.hasBranch) {
            const label = String(selected).replace(/^[^:：]+[:：]\s*/, '').trim() || selected;
            this.scheduleForBranch(pid, { pickedChoice: selected, pickedLabel: label, anchor: info.anchor, rawText });
        } else {
            this.scheduleForFloor(pid, rawText);
        }
        this.stageRenderer?.showToast?.('正在后台生成下一楼...');
        return true;
    }

    buildPrefetchPreview() {
        const settings = this.getSettings?.() || {};
        const ctx = this.getContext?.() || {};
        const prompts = getScopedTakeoverPrompts(settings, ctx);
        const chat = ctx.chat || [];
        let latestIdx = -1;
        for (let i = chat.length - 1; i >= 0; i--) {
            if (chat[i] && !chat[i].is_user) { latestIdx = i; break; }
        }
        const latestMsg = latestIdx >= 0 ? chat[latestIdx] : null;
        const rawText = latestMsg?.mes || '';
        const cues = this._parseCues(rawText, settings, ctx);
        const info = analyzeFloorForTakeover(cues);
        const selected = latestMsg?.extra?.galgameSnapshot?.selectedChoice || '';
        const varCues = selected ? extractBranchVarCues(cues, selected) : [];
        const sim = simulateVarMutations(ctx.chatMetadata?.variables || {}, varCues);
        const pruned = selected ? stripUnselectedBranches(rawText, selected) : rawText;

        const lines = [
            `[接管预热状态] ${settings.aiTakeoverMode ? '已开启' : '未开启'} · 作用域：${prompts.isScoped ? prompts.scopeLabel : '全局默认'}`,
            `[当前缓冲池] ${this._job ? `${this._job.status} (父楼层 #${this._job.parentMesId})` : '空闲'}`,
            '',
            '=== 无选项楼层 · 自动推进模板 ===',
            prompts.continuePrompt,
            '',
            '=== 楼中分支 · 选完承接模板 ===',
            selected
                ? renderTakeoverPromptTemplate(prompts.branchPrompt, {
                    pickedOption: String(selected).replace(/^[^:：]+[:：]\s*/, '').trim() || selected,
                    anchor: info.anchor || '当前场景',
                })
                : prompts.branchPrompt,
        ];
        if (latestIdx >= 0) {
            lines.push(
                '',
                `=== 当前最新 AI 楼层 (#${latestIdx}) 剪枝与变量预演 ===`,
                `已选选项：${selected || '（尚未选择）'}`,
                sim.changes.length > 0
                    ? `预演变量改动：${sim.changes.map(c => `${c.path}: ${c.prev ?? '∅'} → ${c.next}`).join(' | ')}`
                    : '预演变量改动：（无）',
                '',
                '--- 剪枝后正文片段（发给 AI 的视图）---',
                pruned.slice(0, 900) + (pruned.length > 900 ? '\n...(已截断)' : ''),
            );
        }
        return {
            meta: `${settings.aiTakeoverMode ? 'AI 接管已开启' : 'AI 接管未开启'} · ${prompts.isScoped ? prompts.scopeLabel : '全局默认'}`,
            text: lines.join('\n'),
        };
    }
}