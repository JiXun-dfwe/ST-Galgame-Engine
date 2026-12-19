import { getStContext } from '../core/st-context.js';
import { CUE_TYPE, SNAPSHOT_KEY, getScopedCgAlbum } from '../core/constants.js';
import { applySingleCueToSnapshot, createEmptySnapshot, collectEndingCgSlides } from '../core/state-snapshot.js';
import { isTimelinesModalOpen } from '../core/timelines-bridge.js';
import { isBranchTreeModalOpen } from '../ui/branch-tree-modal.js';
import { applyChoiceLocksToOverlay } from '../core/lock-system.js';
import { computeTimerChoiceId, attachChoiceTimer } from '../core/timer-system.js';
import { evaluateCondition, applyChoiceVisibilityToOverlay, rollDiceExpression, applyRuntimeVarMutation } from '../core/condition-eval.js';

/**
 * Unified Event-Driven Stage / Audio / TTS Controller.
 * Coordinates both:
 * 1. Native DOM `StreamingPlayer` (during LLM token streaming)
 * 2. Steady-state Regex iframes (after generation finishes / on chat reload)
 */
export class DialoguePlayer {
    constructor({
        stageRenderer,
        audioManager,
        ttsRouter,
        tavernBridge,
        cgOrchestrator,
        metaEffects = null,
        getSettings,
        onBranchSelected = null,
    }) {
        this.stageRenderer = stageRenderer;
        this.audioManager = audioManager;
        this.ttsRouter = ttsRouter;
        this.tavernBridge = tavernBridge;
        this.cgOrchestrator = cgOrchestrator;
        this.metaEffects = metaEffects;
        this.getSettings = getSettings;
        this.onBranchSelected = onBranchSelected;

        this.streamingPlayer = null;
        this.activeMesId = null;
        this.autoMode = false;
        this._sessionId = 0;
        this._dialogueSeq = 0;
        this._exprSeq = new Map();
        this._floorCurrentCue = new Map();
        this._floorErrors = new Map();
        this._floorErrorKeys = new Map();
        this._lastDialogueCue = null;
        this._cueQueue = Promise.resolve();
        this._branchSaveTimer = null;
        this._pendingChoiceLocks = [];
        this._pendingChoiceTimer = null;
        this._pendingChoiceVisibility = [];
        this._ifStack = [];
        this._pipe = '';
        this._floorRuntimeVars = new Map();
        this._anchorRuntimeVars = new Map();

        this._bindGlobalEvents();
    }

    setStreamingPlayer(sp) {
        this.streamingPlayer = sp;
    }

    setActiveFloor(mesId) {
        if (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId))) {
            const nextId = Number(mesId);
            if (this.activeMesId !== nextId) {
                this._floorRuntimeVars.clear();
                this._anchorRuntimeVars.clear();
                this._ifStack = [];
                this._pipe = '';
            }
            this.activeMesId = nextId;
        }
    }

    getCurrentCueForFloor(mesId) {
        if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return null;
        return this._floorCurrentCue.get(Number(mesId)) || null;
    }

    _normalizeErrorMesId(mesId) {
        const raw = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : this.activeMesId;
        return (raw !== null && raw !== undefined && Number.isFinite(Number(raw)) && Number(raw) >= 0)
            ? Number(raw)
            : null;
    }

    _notifyFloorErrors(mesId) {
        const list = this.getFloorErrors(mesId);
        window.STGalgameEngine?.updateFloorErrors?.(mesId, list);
    }

    getFloorErrors(mesId) {
        const idx = this._normalizeErrorMesId(mesId);
        if (idx === null) return [];
        const list = this._floorErrors.get(idx);
        return Array.isArray(list) ? list.slice() : [];
    }

    setParseErrors(mesId, errors = []) {
        const idx = this._normalizeErrorMesId(mesId);
        if (idx === null) return;
        const existingRuntime = (this._floorErrors.get(idx) || []).filter(e => e.source === 'runtime');
        const nextList = [];
        const nextKeys = new Set();
        const pushUnique = (item) => {
            const raw = String(item?.raw || '').trim();
            const reason = String(item?.reason || '').trim();
            if (!raw && !reason) return;
            const key = `${raw}\u0000${reason}`;
            if (nextKeys.has(key)) return;
            nextKeys.add(key);
            nextList.push({
                raw: raw || '(未知指令)',
                reason: reason || '指令无效',
                source: item.source || 'parse',
                line: Number.isFinite(Number(item.line)) ? Number(item.line) : null,
            });
        };
        for (const err of (Array.isArray(errors) ? errors : [])) {
            pushUnique({ ...err, source: 'parse' });
        }
        for (const err of existingRuntime) {
            pushUnique(err);
        }
        if (nextList.length > 0) {
            this._floorErrors.set(idx, nextList);
            this._floorErrorKeys.set(idx, nextKeys);
        } else {
            this._floorErrors.delete(idx);
            this._floorErrorKeys.delete(idx);
        }
        this._notifyFloorErrors(idx);
    }

    recordFloorError(mesId, raw, reason, { source = 'runtime', line = null } = {}) {
        const idx = this._normalizeErrorMesId(mesId);
        if (idx === null) return;
        const cleanRaw = String(raw || '').trim() || '(未知指令)';
        const cleanReason = String(reason || '').trim() || '执行失败';
        const key = `${cleanRaw}\u0000${cleanReason}`;
        let keys = this._floorErrorKeys.get(idx);
        let list = this._floorErrors.get(idx);
        if (!keys) {
            keys = new Set();
            this._floorErrorKeys.set(idx, keys);
        }
        if (!list) {
            list = [];
            this._floorErrors.set(idx, list);
        }
        if (keys.has(key)) return;
        keys.add(key);
        list.push({
            raw: cleanRaw,
            reason: cleanReason,
            source,
            line: Number.isFinite(Number(line)) ? Number(line) : null,
        });
        this._notifyFloorErrors(idx);
    }

    clearFloorErrors(mesId, { keepParse = false } = {}) {
        const idx = this._normalizeErrorMesId(mesId);
        if (idx === null) return;
        if (keepParse) {
            const parseOnly = (this._floorErrors.get(idx) || []).filter(e => e.source === 'parse');
            if (parseOnly.length > 0) {
                const keys = new Set(parseOnly.map(e => `${e.raw}\u0000${e.reason}`));
                this._floorErrors.set(idx, parseOnly);
                this._floorErrorKeys.set(idx, keys);
            } else {
                this._floorErrors.delete(idx);
                this._floorErrorKeys.delete(idx);
            }
        } else {
            this._floorErrors.delete(idx);
            this._floorErrorKeys.delete(idx);
        }
        this._notifyFloorErrors(idx);
    }

    clearAllFloorErrors() {
        const ids = [...this._floorErrors.keys()];
        this._floorErrors.clear();
        this._floorErrorKeys.clear();
        for (const id of ids) {
            window.STGalgameEngine?.updateFloorErrors?.(id, []);
        }
    }

    _formatCueRaw(cue) {
        if (!cue?.type) return '@unknown()';
        if (cue.raw && String(cue.raw).trim()) return String(cue.raw).trim();
        const join = (arr) => arr.filter(v => v !== null && v !== undefined && String(v).trim() !== '').join(', ');
        switch (cue.type) {
            case CUE_TYPE.BG: return `@bg(${join([cue.tag, cue.transition && cue.transition !== 'crossfade' ? cue.transition : '', cue.subtitle])})`;
            case CUE_TYPE.BGM: return `@bgm(${cue.tag || ''})`;
            case CUE_TYPE.AMB: return `@amb(${cue.tag || ''})`;
            case CUE_TYPE.SFX: return `@sfx(${cue.tag || ''})`;
            case CUE_TYPE.BGM_FILTER: return `@bgm_filter(${cue.preset || 'off'})`;
            case CUE_TYPE.BGM_VOL: return `@bgm_vol(${join([cue.volume, cue.fadeSeconds])})`;
            case CUE_TYPE.SFX_LOOP: return `@sfx_loop(${cue.tag || ''})`;
            case CUE_TYPE.CG_MOTION: return `@cg_motion(${cue.motion || 'off'})`;
            case CUE_TYPE.OVERLAY: return `@overlay(${cue.preset || 'off'})`;
            case CUE_TYPE.COSTUME: return `@costume(${join([cue.speaker, cue.folder || 'default'])})`;
            case CUE_TYPE.SHOW: return `@show(${join([cue.speaker, cue.expression, cue.position, cue.distance, cue.transition && cue.transition !== 'fade' ? cue.transition : '', cue.silhouette ? 'silhouette' : ''])})`;
            case CUE_TYPE.MOVE: return `@move(${join([cue.speaker, cue.position, cue.distance, cue.frame])})`;
            case CUE_TYPE.DISTANCE: return `@distance(${join([cue.speaker, cue.distance])})`;
            case CUE_TYPE.FRAME: return `@frame(${join([cue.speaker, cue.frame])})`;
            case CUE_TYPE.SILHOUETTE: return `@silhouette(${join([cue.speaker, cue.enabled ? 'on' : 'off'])})`;
            case CUE_TYPE.PORTRAIT: return cue.visible ? `@portrait(${join([cue.speaker, cue.expression, cue.silhouette ? 'silhouette' : ''])})` : '@portrait(off)';
            case CUE_TYPE.ANIM: return `@anim(${join([cue.speaker, cue.anim])})`;
            case CUE_TYPE.EXPRESSION: return `@expr(${join([cue.speaker, cue.expression])})`;
            default: return `@${cue.type}()`;
        }
    }

    _bindGlobalEvents() {
        this._onWindowMessage = (e) => {
            const data = e?.data;
            if (!data || data.source !== 'stge-regex') return;
            if (!this.getSettings().enabled) return;

            if (data.event === 'stge:ready' && e.source) {
                e.source.postMessage(this._buildConfigPayload(), '*');
            } else if (data.event === 'stge:cue' && data.detail?.type) {
                this.handleCue(data.detail, data.nextSpeakable || null, data.mesId ?? null);
            } else if (data.event === 'stge:progress') {
                window.STGalgameEngine?.updateFloorProgress?.(data.mesId, data.text, data.hasMore);
            } else if (data.event === 'stge:slash' && data.command) {
                const ctx = getStContext();
                ctx?.executeSlashCommandsWithOptions?.(data.command);
            }
        };
        window.addEventListener('message', this._onWindowMessage);

        this._onExternalCue = (e) => {
            if (!this.getSettings().enabled) return;
            const detail = e?.detail;
            if (!detail || !detail.type) return;
            this.handleCue(detail, null, null);
        };
        window.addEventListener('stge:cue', this._onExternalCue);

        document.addEventListener('click', (e) => {
            if (this.stageRenderer.pureView) {
                if (!e.target.closest('.stge-pure-restore-btn, #stge-workbench-modal, #stge-btn-pure-view, [data-stge-action="pure"]')) {
                    this.stageRenderer.togglePureView(false);
                }
            }
        });

        this._onKeyDown = (e) => {
            const activeTag = document.activeElement?.tagName;
            if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(activeTag) || document.activeElement?.isContentEditable) return;

            const wbEl = document.getElementById('stge-workbench-modal');
            const logEl = document.getElementById('stge-log-modal');
            const errEl = document.getElementById('stge-error-modal');
            const wbOpen = Boolean(wbEl && (wbEl.open || wbEl.style.display === 'flex'));
            const logOpen = Boolean(logEl && (logEl.open || logEl.style.display === 'flex'));
            const errOpen = Boolean(errEl && (errEl.open || errEl.style.display === 'flex'));
            const stPopupOpen = Boolean(document.querySelector('.popup:not([style*="display: none"]), #dialogue_popup[style*="display: block"], #dialogue_popup.open'));
            if (wbOpen || logOpen || errOpen || (isTimelinesModalOpen() || isBranchTreeModalOpen()) || stPopupOpen) return;

            if (this.stageRenderer?.isTitleActive?.()) {
                if (e.code === 'Space' || e.code === 'ArrowRight' || e.code === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    this.stageRenderer.hideTitle();
                    return;
                }
            }
            if (this.stageRenderer?.isCaptionActive?.()) {
                if (e.code === 'Space' || e.code === 'ArrowRight' || e.code === 'Enter') {
                    e.preventDefault();
                    this.stageRenderer.advanceCaption();
                    return;
                }
                if (e.key === 'Escape') {
                    e.preventDefault();
                    this.stageRenderer.hideCaption();
                    return;
                }
            }
            if (this.stageRenderer?.isEyelidClosed?.()) {
                if (e.code === 'Space' || e.code === 'ArrowRight' || e.code === 'Enter' || e.key === 'Escape') {
                    e.preventDefault();
                    this.stageRenderer.setEyelid('open');
                    return;
                }
            }
            if (e.key === 'Escape' && document.body.classList.contains('stge-script-ui-hidden')) {
                this.stageRenderer?.setUiHidden(false);
                return;
            }
            if (e.key === 'Escape' && this.stageRenderer.pureView) {
                this.stageRenderer.togglePureView(false);
                return;
            }
            if (e.key === 'Escape' && this.getSettings().immersiveMode) {
                window.STGalgameEngine?.setImmersiveMode?.(false);
                return;
            }
            if (!this.getSettings().enabled) return;
            if (e.code === 'Space' || e.code === 'ArrowRight') {
                if (this.streamingPlayer?.active && this.streamingPlayer.rootEl?.isConnected) {
                    e.preventDefault();
                    this.streamingPlayer.advance();
                    return;
                }
                const targetIframe = this._getActiveOrLatestIframe();
                if (targetIframe) {
                    e.preventDefault();
                    targetIframe.contentWindow?.postMessage({ source: 'stge-plugin', command: 'next' }, '*');
                }
            } else if (e.code === 'ArrowLeft' || e.code === 'Backspace') {
                if (this.streamingPlayer?.active && this.streamingPlayer.rootEl?.isConnected) {
                    e.preventDefault();
                    this.streamingPlayer.goPrev();
                    return;
                }
                const targetIframe = this._getActiveOrLatestIframe();
                if (targetIframe) {
                    e.preventDefault();
                    targetIframe.contentWindow?.postMessage({ source: 'stge-plugin', command: 'prev' }, '*');
                }
            }
        };
        window.addEventListener('keydown', this._onKeyDown);

        this._ctrlSkipActive = false;
        this._onKeyDownCtrl = (e) => {
            if (e.key !== 'Control' || e.repeat) return;
            const activeTag = document.activeElement?.tagName;
            if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(activeTag) || document.activeElement?.isContentEditable) return;
            const wbEl = document.getElementById('stge-workbench-modal');
            const logEl = document.getElementById('stge-log-modal');
            const wbOpen = Boolean(wbEl && (wbEl.open || wbEl.style.display === 'flex'));
            const logOpen = Boolean(logEl && (logEl.open || logEl.style.display === 'flex'));
            if (wbOpen || logOpen || (isTimelinesModalOpen() || isBranchTreeModalOpen()) || !this.getSettings().enabled) return;
            this._ctrlSkipActive = true;
            this.toggleSkip(true);
        };
        this._onKeyUpCtrl = (e) => {
            if (e.key === 'Control' && this._ctrlSkipActive) {
                this._ctrlSkipActive = false;
                this.toggleSkip(false);
            }
        };
        this._onBlurCtrl = () => {
            if (this._ctrlSkipActive) {
                this._ctrlSkipActive = false;
                this.toggleSkip(false);
            }
        };
        window.addEventListener('keydown', this._onKeyDownCtrl);
        window.addEventListener('keyup', this._onKeyUpCtrl);
        window.addEventListener('blur', this._onBlurCtrl);
    }

    _buildConfigPayload() {
        const s = this.getSettings();
        const host = document.querySelector('#chat .mes_text') || document.body;
        const cs = host ? getComputedStyle(host) : null;
        return {
            source: 'stge-plugin',
            command: 'config',
            typewriterSpeed: Math.max(8, Number(s.typewriterSpeed || 36)),
            typewriterPunctuationPause: s.typewriterPunctuationPause !== false,
            typewriterBlip: s.typewriterBlip !== false,
            ttsEnabled: Boolean(s.tts?.enabled) && (s.tts?.generationMode || (s.tts?.streamPreload === false ? 'n_plus_1' : 'stream_preload')) !== 'manual',
            style: cs ? {
                color: cs.color,
                fontFamily: cs.fontFamily,
                fontSize: cs.fontSize,
                lineHeight: cs.lineHeight && cs.lineHeight !== 'normal' ? cs.lineHeight : '1.6',
            } : null,
        };
    }

    broadcastConfig() {
        const payload = this._buildConfigPayload();
        document.querySelectorAll('#chat .mes:not([is_user="true"]) .mes_text iframe').forEach((iframe) => {
            iframe.contentWindow?.postMessage(payload, '*');
        });
    }

    _getActiveOrLatestIframe() {
        if (this.activeMesId !== null) {
            const active = document.querySelector(`#chat .mes[mesid="${this.activeMesId}"] .mes_text iframe`);
            if (active) return active;
        }
        const iframes = document.querySelectorAll('#chat .mes:not([is_user="true"]) .mes_text iframe');
        return iframes.length ? iframes[iframes.length - 1] : null;
    }

    _isStreamingMes(mesEl) {
        if (!mesEl || !this.streamingPlayer?.active || !this.streamingPlayer.rootEl?.isConnected) return false;
        return mesEl.contains(this.streamingPlayer.rootEl);
    }

    sendCommandToMessage(mesEl, command, extra = {}) {
        if (!mesEl) return false;
        const idx = Number(mesEl.getAttribute('mesid'));
        if (!Number.isNaN(idx)) this.activeMesId = idx;
        if (command === 'replay') {
            this.abortPlayback();
        } else if (command === 'prev') {
            this._sessionId++;
            this._dialogueSeq++;
            this._exprSeq.clear();
            this._cueQueue = Promise.resolve();
            this.stageRenderer?.hideChoices?.();
            this.ttsRouter?.stopCurrentAudio();
        }

        if (this._isStreamingMes(mesEl)) {
            if (command === 'next') this.streamingPlayer.advance();
            else if (command === 'prev') this.streamingPlayer.goPrev();
            else if (command === 'replay') this.streamingPlayer.replay();
            else if (command === 'auto') this.streamingPlayer.setAuto(Boolean(extra.enabled));
            else if (command === 'skip') this.streamingPlayer.setSkip(Boolean(extra.enabled));
            else if (command === 'cutscene_done') this.streamingPlayer.onCutsceneDone?.();
            else if (command === 'jump_to') this.streamingPlayer.jumpToBlockingIndex?.(extra.blockingIdx);
        else if (command === 'resolve_choice') this.streamingPlayer.resolveChoice(extra.key, extra.label);
            return true;
        }

        const iframe = mesEl.querySelector('.mes_text iframe');
        if (!iframe?.contentWindow) return false;
        iframe.contentWindow.postMessage({ source: 'stge-plugin', command, ...extra }, '*');
        return true;
    }

    toggleAuto(force = null, targetMesEl = null) {
        this.autoMode = force !== null ? Boolean(force) : !this.autoMode;
        if (targetMesEl && this._isStreamingMes(targetMesEl)) {
            this.streamingPlayer.setAuto(this.autoMode);
            return this.autoMode;
        }
        if (!targetMesEl && this.streamingPlayer?.active && this.streamingPlayer.rootEl?.isConnected) {
            this.streamingPlayer.setAuto(this.autoMode);
            return this.autoMode;
        }
        const targetIframe = targetMesEl?.querySelector?.('.mes_text iframe') || this._getActiveOrLatestIframe();
        if (targetIframe?.contentWindow) {
            targetIframe.contentWindow.postMessage({
                source: 'stge-plugin',
                command: 'auto',
                enabled: this.autoMode,
            }, '*');
        }
        return this.autoMode;
    }

    syncSkipState(enabled) {
        this.skipMode = Boolean(enabled);
        document.querySelectorAll('.stge-mes-btn[data-stge-action="skip"]').forEach((b) => {
            b.classList.toggle('is-active', this.skipMode);
        });
    }

    toggleSkip(force = null, targetMesEl = null) {
        this.skipMode = force !== null ? Boolean(force) : !this.skipMode;
        if (this.skipMode) {
            this.ttsRouter?.stopCurrentAudio();
        }
        document.querySelectorAll('.stge-mes-btn[data-stge-action="skip"]').forEach((b) => {
            b.classList.toggle('is-active', this.skipMode);
        });
        if (targetMesEl && this._isStreamingMes(targetMesEl)) {
            this.streamingPlayer.setSkip(this.skipMode);
            return this.skipMode;
        }
        if (!targetMesEl && this.streamingPlayer?.active && this.streamingPlayer.rootEl?.isConnected) {
            this.streamingPlayer.setSkip(this.skipMode);
            return this.skipMode;
        }
        const targetIframe = targetMesEl?.querySelector?.('.mes_text iframe') || this._getActiveOrLatestIframe();
        if (targetIframe?.contentWindow) {
            targetIframe.contentWindow.postMessage({
                source: 'stge-plugin',
                command: 'skip',
                enabled: this.skipMode,
            }, '*');
        }
        return this.skipMode;
    }

    async reassertCurrentExpression(expectedMesId = null) {
        if (!this.getSettings().enabled || !this._lastDialogueCue) return;
        if (expectedMesId !== null && this._lastDialogueCue.mesId !== null && Number(this._lastDialogueCue.mesId) !== Number(expectedMesId)) {
            return;
        }
        this.tavernBridge?.reapplyHiddenSprites?.();
        const { speaker, expression } = this._lastDialogueCue;
        const targetMesId = expectedMesId ?? this._lastDialogueCue.mesId ?? this.activeMesId;
        if (targetMesId !== null && targetMesId !== undefined) {
            this.tavernBridge?.syncFloorAvatar(targetMesId, speaker || null, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
        }
        if (speaker) {
            await this.tavernBridge?.focusPromeSpeaker(speaker);
        }
        if (expression) {
            await this.tavernBridge?.triggerExternalExpression(speaker, expression, { force: true });
        }
    }

    _nextExprToken(speaker) {
        const key = String(speaker || '__default__').trim().toLowerCase();
        const next = (this._exprSeq.get(key) || 0) + 1;
        this._exprSeq.set(key, next);
        return { key, token: next };
    }

    _isExprTokenCurrent({ key, token }) {
        return this._exprSeq.get(key) === token;
    }

    _notifyTtsEnded(session, mesId) {
        if (session !== this._sessionId) return;
        if (this.streamingPlayer?.active && this.streamingPlayer.rootEl?.isConnected) {
            this.streamingPlayer.onTtsEnded();
            return;
        }
        const targetIframe = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? document.querySelector(`#chat .mes[mesid="${Number(mesId)}"] .mes_text iframe`)
            : this._getActiveOrLatestIframe();
        targetIframe?.contentWindow?.postMessage({ source: 'stge-plugin', command: 'tts_ended' }, '*');
    }

    abortPlayback() {
        this._sessionId++;
        this._lastDialogueCue = null;
        this._dialogueSeq++;
        this._exprSeq.clear();
        this._cueQueue = Promise.resolve();
        this.stageRenderer?.hideChoices?.();
        this.metaEffects?.resetTransient?.();
        this._pendingChoiceLocks = [];
        this._pendingChoiceTimer = null;
        this._pendingChoiceVisibility = [];
        this._ifStack = [];
        this._pipe = '';
        this._floorRuntimeVars.clear();
        this._anchorRuntimeVars.clear();
        this.ttsRouter?.abortAll();
        this.streamingPlayer?.teardown();
    }

    trackRewind(promise) {
        const p = Promise.resolve(promise).catch(() => {}).finally(() => {
            if (this._rewindPromise === p) this._rewindPromise = null;
        });
        this._rewindPromise = p;
        return p;
    }

    _syncBranchCueToSnapshot(cue, mesId) {
        if (!cue?._inBranch) return;
        const ctx = getStContext();
        const chat = ctx?.chat;
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : this.activeMesId;
        if (!Array.isArray(chat) || idx === null || idx < 0 || idx >= chat.length) return;
        const msg = chat[idx];
        if (!msg) return;
        if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
        const snap = msg.extra[SNAPSHOT_KEY]
            ? createEmptySnapshot(msg.extra[SNAPSHOT_KEY])
            : createEmptySnapshot();
        applySingleCueToSnapshot(snap, cue);
        msg.extra[SNAPSHOT_KEY] = snap;
        if (typeof ctx.saveChatConditional === 'function') {
            if (this._branchSaveTimer) clearTimeout(this._branchSaveTimer);
            this._branchSaveTimer = setTimeout(() => {
                this._branchSaveTimer = null;
                Promise.resolve(ctx.saveChatConditional()).catch(() => {});
            }, 300);
        }
    }

    handleCue(cue, nextSpeakable = null, mesId = null) {
        if (!cue?.type || !this.getSettings().enabled) return Promise.resolve();
        const session = this._sessionId;
        if (cue.type === CUE_TYPE.CHOICE || cue.type === CUE_TYPE.SFX || cue.type === CUE_TYPE.SHAKE || cue.type === CUE_TYPE.FLASH) {
            return this._executeCue(cue, nextSpeakable, mesId, session);
        }
        const task = this._cueQueue.then(() => {
            if (session !== this._sessionId) return;
            return this._executeCue(cue, nextSpeakable, mesId, session);
        }).catch(() => {});
        this._cueQueue = task;
        return task;
    }

    async _executeCue(cue, nextSpeakable = null, mesId = null, session = this._sessionId) {
        if (!cue?.type || !this.getSettings().enabled || session !== this._sessionId) return;
        if (this._rewindPromise) await this._rewindPromise;
        if (session !== this._sessionId) return;
        // Conditional flow control: @if / @else / @endif
        const isIfActive = () => !this._ifStack.length || (this._ifStack[this._ifStack.length - 1].parentActive && (this._ifStack[this._ifStack.length - 1].inElse ? !this._ifStack[this._ifStack.length - 1].condMet : this._ifStack[this._ifStack.length - 1].condMet));
        const resolveBaseVar = (path) => window.STGalgameEngine?.resolveVarValue?.(path, mesId, { includeCurrentFloor: false });
        const resolveVar = (path) => {
            const clean = String(path || '').trim();
            if (!clean) return undefined;
            if (clean === '$pipe') return this._pipe;
            if (/^(local|global):/i.test(clean)) return window.STGalgameEngine?.resolveVarValue?.(clean, mesId);
            if (this._floorRuntimeVars.has(clean)) return this._floorRuntimeVars.get(clean);
            return resolveBaseVar(clean);
        };
        if (cue.type === CUE_TYPE.IF) {
            const parentActive = isIfActive();
            const condMet = parentActive ? evaluateCondition(cue.expr, resolveVar) : false;
            this._ifStack.push({ parentActive, condMet, inElse: false });
            return;
        }
        if (cue.type === CUE_TYPE.ELSE) {
            if (this._ifStack.length) this._ifStack[this._ifStack.length - 1].inElse = true;
            return;
        }
        if (cue.type === CUE_TYPE.ENDIF) {
            if (this._ifStack.length) this._ifStack.pop();
            return;
        }
        if (!isIfActive()) return;
        this._syncBranchCueToSnapshot(cue, mesId);
        if (mesId !== null && mesId !== undefined) this.setActiveFloor(mesId);
        this.audioManager?.unlock();
        const trackRuntimeErr = !this.skipMode && !cue._skipCutscene;
        const reportRuntimeErr = (reason) => {
            if (!trackRuntimeErr) return;
            this.recordFloorError(mesId, this._formatCueRaw(cue), reason, { source: 'runtime' });
        };

        switch (cue.type) {
            case CUE_TYPE.BG: {
                if (!cue._skipCutscene) this.audioManager?.stopSfxLoop?.();
                const hasCutscene = Boolean(!cue._skipCutscene && String(cue.subtitle || '').trim());
                let bgOk = true;
                try {
                    bgOk = await this.stageRenderer.setBackground(cue.tag, cue.transition || 'crossfade', {
                        subtitle: cue.subtitle || '',
                        skipCutscene: Boolean(cue._skipCutscene),
                    });
                } finally {
                    if (hasCutscene && mesId !== null && mesId !== undefined) {
                        const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                        if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
                    }
                }
                if (bgOk === false) {
                    reportRuntimeErr(`背景 "${cue.tag}" 在映射表与酒馆背景库中均未找到`);
                }
                break;
            }
            case CUE_TYPE.BGM: {
                const ok = this.audioManager?.playBgm(cue.tag);
                if (ok === false) reportRuntimeErr(`BGM 标签 "${cue.tag}" 未在音频池中绑定`);
                break;
            }
            case CUE_TYPE.AMB: {
                const ok = this.audioManager?.playAmbience(cue.tag);
                if (ok === false) reportRuntimeErr(`环境音标签 "${cue.tag}" 未在音频池中绑定`);
                break;
            }
            case CUE_TYPE.SFX: {
                const ok = this.audioManager?.playSfx(cue.tag);
                if (ok === false) reportRuntimeErr(`音效标签 "${cue.tag}" 未在音频池中绑定`);
                break;
            }
            case CUE_TYPE.BGM_FILTER:
                this.audioManager?.setBgmFilter?.(cue.preset || 'off');
                break;
            case CUE_TYPE.BGM_VOL:
                this.audioManager?.setBgmDuckVolume?.(cue.volume ?? 1.0, cue.fadeSeconds ?? 0.5);
                break;
            case CUE_TYPE.SFX_LOOP: {
                const ok = this.audioManager?.playSfxLoop?.(cue.tag);
                if (ok === false) reportRuntimeErr(`循环音效标签 "${cue.tag}" 未在音频池中绑定`);
                break;
            }
            case CUE_TYPE.COSTUME: {
                const ok = await this.tavernBridge?.setCostumeOverride(cue.speaker, cue.folder || null);
                if (ok === false) reportRuntimeErr(`角色 "${cue.speaker}" 切换服装目录 "${cue.folder || 'default'}" 失败`);
                break;
            }
            case CUE_TYPE.SHOW: {
                const tok = this._nextExprToken(cue.speaker);
                const ok = await this.tavernBridge?.setSpriteVisibility(
                    cue.speaker,
                    true,
                    cue.expression || null,
                    cue.position || null,
                    cue.distance || null,
                    { transition: cue.transition || 'fade', silhouette: cue.silhouette ?? null, frame: cue.frame || null }
                );
                if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘或舞台槽位`);
                if (!this._isExprTokenCurrent(tok)) return;
                break;
            }
            case CUE_TYPE.MOVE: {
                const okPos = this.tavernBridge?.setSpritePosition(cue.speaker, cue.position);
                const okDist = cue.distance ? this.tavernBridge?.setSpriteDistance(cue.speaker, cue.distance) : true;
                const okFrame = cue.frame ? this.tavernBridge?.setSpriteFrame(cue.speaker, cue.frame) : true;
                if (okPos === false || okDist === false || okFrame === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法调整站位`);
                break;
            }
            case CUE_TYPE.DISTANCE: {
                const ok = this.tavernBridge?.setSpriteDistance(cue.speaker, cue.distance);
                if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法调整景深`);
                break;
            }
            case CUE_TYPE.FRAME: {
                const ok = this.tavernBridge?.setSpriteFrame(cue.speaker, cue.frame);
                if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法切换取景 "${cue.frame}"`);
                break;
            }
            case CUE_TYPE.SILHOUETTE: {
                const ok = this.tavernBridge?.setSpriteSilhouette(cue.speaker, cue.enabled);
                if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法切换剪影`);
                break;
            }
            case CUE_TYPE.PORTRAIT:
                if (cue.visible && cue.speaker) {
                    const ok = await this.stageRenderer?.showPortrait(cue.speaker, cue.expression || 'neutral', {
                        silhouette: Boolean(cue.silhouette),
                    });
                    if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的特写立绘或头像`);
                } else {
                    this.stageRenderer?.hidePortrait();
                }
                break;
            case CUE_TYPE.CAMERA:
                this.stageRenderer?.setCamera({
                    zoom: cue.zoom,
                    pan: cue.pan,
                    vpan: cue.vpan,
                    panX: cue.panX,
                    panY: cue.panY,
                    dutch: cue.dutch ?? 0,
                    motion: cue.motion || null,
                    focusSpeaker: cue.focusSpeaker || null,
                });
                break;
            case CUE_TYPE.SHAKE:
                this.stageRenderer?.playShake(cue.intensity || 'medium', cue.target || 'all');
                break;
            case CUE_TYPE.FLASH:
                this.stageRenderer?.playFlash(cue.color || 'white', cue.durationMs || 250);
                break;
            case CUE_TYPE.FILTER:
                this.stageRenderer?.setFilter(cue.preset || 'off');
                break;
            case CUE_TYPE.WEATHER:
                this.stageRenderer?.setWeather(cue.weather || 'off', cue.intensity || 'medium');
                break;
            case CUE_TYPE.CINEMA:
                this.stageRenderer?.setCinema(Boolean(cue.enabled));
                break;
            case CUE_TYPE.VIGNETTE:
                this.stageRenderer?.setVignette(cue.preset || 'off');
                break;
            case CUE_TYPE.EYELID:
                this.stageRenderer?.setEyelid(cue.action || 'open');
                break;
            case CUE_TYPE.UI:
                this.stageRenderer?.setUiHidden(cue.action === 'hide');
                break;
            case CUE_TYPE.TITLE: {
                const hasTitle = Boolean(!cue._skipCutscene && String(cue.title || '').trim());
                try {
                    if (hasTitle) {
                        await this.stageRenderer?.playTitle({
                            title: cue.title,
                            subtitle: cue.subtitle || '',
                        });
                    }
                } finally {
                    if (hasTitle && mesId !== null && mesId !== undefined) {
                        const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                        if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
                    }
                }
                break;
            }
            case CUE_TYPE.CAPTION: {
                const hasCap = Boolean(!cue._skipCutscene && String(cue.text || '').trim());
                try {
                    if (hasCap) {
                        await this.stageRenderer?.playCaption({
                            text: cue.text,
                            style: cue.style || 'dim',
                            speed: this.getSettings().typewriterSpeed || 36,
                        });
                    }
                } finally {
                    if (hasCap && mesId !== null && mesId !== undefined) {
                        const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                        if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
                    }
                }
                break;
            }
            case CUE_TYPE.ANIM: {
                const ok = this.tavernBridge?.playSpriteAnim?.(cue.speaker, cue.anim);
                if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法播放动作 "${cue.anim}"`);
                break;
            }
            case CUE_TYPE.BANNER:
                if (!cue._skipCutscene) {
                    this.stageRenderer?.playBanner({
                        title: cue.title,
                        subtitle: cue.subtitle || '',
                    });
                }
                break;
            case CUE_TYPE.CUTSCENE: {
                const hasCutscene = Boolean(!cue._skipCutscene && String(cue.title || '').trim());
                try {
                    if (hasCutscene) {
                        await this.stageRenderer?.playCutscene({
                            title: cue.title,
                            subtitle: cue.subtitle || '',
                            theme: cue.theme || 'dark',
                        });
                    }
                } finally {
                    if (hasCutscene && mesId !== null && mesId !== undefined) {
                        const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                        if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
                    }
                }
                break;
            }
            case CUE_TYPE.HIDE:
                this._nextExprToken(cue.speaker);
                if (/^(all|\*|全部|全员)$/i.test(String(cue.speaker || '').trim())) {
                    this.stageRenderer?.hidePortrait();
                }
                await this.tavernBridge?.setSpriteVisibility(cue.speaker, false, null, null, null, {
                    transition: cue.transition || 'fade',
                });
                break;
            case CUE_TYPE.EXPRESSION: {
                const tok = this._nextExprToken(cue.speaker);
                this._lastDialogueCue = { speaker: cue.speaker, expression: cue.expression, mesId };
                const ok = await this.tavernBridge?.triggerExternalExpression(cue.speaker, cue.expression);
                if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的表情 "${cue.expression}" 或对应立绘`);
                if (!this._isExprTokenCurrent(tok)) return;
                break;
            }
            case CUE_TYPE.CG:
                await this.cgOrchestrator?.handleCgCue(cue, { mesId });
                break;
            case CUE_TYPE.CG_MOTION:
                this.stageRenderer?.setCgMotion?.(cue.motion || 'off');
                break;
            case CUE_TYPE.CHOICE: {
                const anchorName = String(cue.anchor || '').trim();
                if (anchorName) {
                    this._anchorRuntimeVars.set(anchorName, new Map(this._floorRuntimeVars));
                    await this.tavernBridge?.registerChoiceAnchor(anchorName, mesId, cue.options || []);
                }
                const anchorInfo = anchorName ? this.tavernBridge?.getChoiceAnchorInfo(anchorName) : null;
                const chosenLabels = Array.isArray(anchorInfo?.chosen) ? anchorInfo.chosen : [];
                const tamper = this.metaEffects?.consumeChoiceTamper?.() || null;
                const locks = this._pendingChoiceLocks.splice(0, this._pendingChoiceLocks.length);
                const visRules = this._pendingChoiceVisibility.splice(0, this._pendingChoiceVisibility.length);
                const applyVisibility = visRules.length ? (el) => applyChoiceVisibilityToOverlay(el, visRules, resolveVar) : null;
                window.STGalgameEngine?.prunePendingLocks?.();
                const localKeys = window.STGalgameEngine?.getLocalKeys?.() || [];
                const applyLocks = locks.length ? (el) => applyChoiceLocksToOverlay(el, locks, localKeys) : null;
                const timerCfg = this._pendingChoiceTimer;
                this._pendingChoiceTimer = null;
                const timerChoiceId = timerCfg ? computeTimerChoiceId({ anchor: anchorName, options: cue.options || [] }) : '';
                const expiredTarget = timerChoiceId ? (window.STGalgameEngine?.getExpiredTimerTarget?.(timerChoiceId) ?? null) : null;
                const attachTimer = timerCfg
                    ? (el, opts, onPick) => attachChoiceTimer(el, opts, timerCfg, {
                        expiredTarget,
                        onExpire: (timeoutTarget) => window.STGalgameEngine?.markTimerExpired?.(timerChoiceId, timeoutTarget),
                        onPick,
                    })
                    : null;
                const picked = await this.stageRenderer?.showChoices(cue.options || [], { chosenLabels, tamper, attachTamper: this.metaEffects?.attachChoiceTamper, applyLocks, applyVisibility, attachTimer });
                if (!picked || session !== this._sessionId) break;
                const settings = this.getSettings();
                const pickedLabel = picked.label || picked.raw;
                const ctx = this.getContext?.() || {};
                const chat = ctx.chat || [];
                const isHistoryFloor = !cue.hasBranch && mesId !== null && mesId !== undefined && Number(mesId) >= 0 && Number(mesId) < chat.length - 1;
                if (isHistoryFloor) {
                    let ok = false;
                    if (ctx?.Popup?.show?.confirm) {
                        const res = await ctx.Popup.show.confirm('开启新分支', `从第 ${Number(mesId)} 楼新建分支并选择【${pickedLabel}】吗？`);
                        ok = res === (ctx.POPUP_RESULT?.AFFIRMATIVE ?? 1) || res === true;
                    } else if (typeof ctx?.callGenericPopup === 'function') {
                        const res = await ctx.callGenericPopup(`<h3>开启新分支</h3><p>从第 ${Number(mesId)} 楼新建分支并选择【${pickedLabel}】吗？</p>`, ctx.POPUP_TYPE?.CONFIRM ?? 2);
                        ok = res === (ctx.POPUP_RESULT?.AFFIRMATIVE ?? 1) || res === true;
                    }
                    if (!ok) break;
                    const brRes = await this.tavernBridge?.executeSlashCommand(`/branch-create ${Number(mesId)}`, { mesId, once: false, force: true });
                    const branchName = String(brRes?.pipe || '').trim();
                    if (anchorName) await this.tavernBridge?.recordChoiceAnchor(anchorName, mesId, pickedLabel, { options: cue.options || [], branchName });
                    await this.tavernBridge?.recordSelectedChoice(picked.raw || pickedLabel, mesId);
                    this.tavernBridge?.submitChoiceText(pickedLabel, settings.choiceSendMode || 'auto');
                    break;
                }
                if (anchorName) await this.tavernBridge?.recordChoiceAnchor(anchorName, mesId, pickedLabel, { options: cue.options || [] });
                await this.tavernBridge?.recordSelectedChoice(picked.raw || pickedLabel, mesId);
                if (cue.hasBranch) {
                    const mesEl = (mesId !== null && mesId !== undefined)
                        ? document.querySelector(`#chat .mes[mesid="${mesId}"]`)
                        : null;
                    this.sendCommandToMessage(mesEl, 'resolve_choice', { key: picked.key, label: picked.label });
                    this.onBranchSelected?.(mesId, { pickedChoice: picked.raw || pickedLabel, pickedLabel, anchor: anchorName });
                } else {
                    this.tavernBridge?.submitChoiceText(pickedLabel, settings.choiceSendMode || 'auto');
                }
                break;
            }
            case CUE_TYPE.VAR: {
                const resolvedValue = cue.value === '$pipe' ? this._pipe : (typeof cue.value === 'string' && cue.value.includes('$pipe') ? cue.value.replaceAll('$pipe', String(this._pipe ?? '')) : cue.value);
                const effCue = resolvedValue === cue.value ? cue : { ...cue, value: resolvedValue };
                const res = await this.tavernBridge?.applyVariableMutation(effCue, mesId);
                const cleanVarPath = String(cue.path || '').trim();
                if (cleanVarPath && !/^(local|global):/i.test(cleanVarPath)) {
                    if (res && !res.skipped) this._floorRuntimeVars.set(cleanVarPath, res.newVal);
                    else if (res && res.skipped) applyRuntimeVarMutation(this._floorRuntimeVars, effCue, resolveBaseVar);
                }
                if (res && !res.skipped) {
                    const fmtVal = (v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''));
                    let deltaText = `= ${fmtVal(res.newVal)}`;
                    if (res.op === 'add') deltaText = `${res.value >= 0 ? '+' : ''}${res.value} (当前: ${res.newVal})`;
                    else if (res.op === 'assign' || res.op === 'insert') deltaText = res.key ? `+ ${res.key}: ${fmtVal(res.value)}` : `+ ${fmtVal(res.value)}`;
                    else if (res.op === 'remove') deltaText = res.value !== undefined ? `- ${fmtVal(res.value)}` : '已删除';
                    this.stageRenderer?.showToast(`${res.path} ${deltaText}`);
                }
                break;
            }
            case CUE_TYPE.SLASH: {
                const rawCmd = String(cue.command || '').trim();
                if (!rawCmd) break;
                const displayCmd = rawCmd.startsWith('/') ? rawCmd : `/${rawCmd}`;
                if (cue._debugDryRun) {
                    this.stageRenderer?.showToast(`[调试空跑] ${displayCmd}`);
                    break;
                }
                const res = await this.tavernBridge?.executeSlashCommand(displayCmd, {
                    mesId,
                    once: cue.once !== false,
                    force: Boolean(cue._debugForceSlash),
                });
                if (res && res.ok && !res.skipped) {
                    this._pipe = res.pipe ?? '';
                } else if (res && !res.ok && !res.skipped) {
                    this.stageRenderer?.showToast(`斜杠命令失败：${res.reason || displayCmd}`);
                }
                break;
            }
            case CUE_TYPE.JUMP: {
                const anchorName = String(cue.anchor || '').trim();
                if (!anchorName) break;
                if (cue._debugDryRun) {
                    this.stageRenderer?.showToast(`[调试空跑] @jump(${anchorName})`);
                    break;
                }
                const res = await this.tavernBridge?.jumpToAnchor(anchorName, {
                    mesId,
                    once: cue.once !== false,
                    force: Boolean(cue._debugForceSlash),
                });
                if (res?.skipped) break;
                if (!res?.ok) {
                    this.stageRenderer?.showToast(`跳跃失败：${res?.reason || anchorName}`);
                } else if (res.mode === 'same_floor') {
                    const saved = this._anchorRuntimeVars.get(anchorName);
                    this._floorRuntimeVars = saved ? new Map(saved) : new Map();
                    this._ifStack = [];
                    this.stageRenderer?.showToast(`已回到锚点：${anchorName}`);
                } else if (res.mode === 'branch') {
                    this.stageRenderer?.showToast(`已跃迁至锚点「${anchorName}」新分支`);
                }
                break;
            }
            case CUE_TYPE.GHOST_TYPE: {
                this.metaEffects?.ghostType({
                    text: cue.text || '',
                    lock: Boolean(cue.lock),
                    sendLabel: cue.sendLabel || '',
                    speed: cue.speed || 55,
                });
                break;
            }
            case CUE_TYPE.UI_HIJACK: {
                this.metaEffects?.applyUiHijack({
                    target: cue.target || 'title',
                    text: cue.text || '',
                });
                break;
            }
            case CUE_TYPE.FAKE_ALERT: {
                await this.metaEffects?.showFakeAlert({
                    title: cue.title || '系统提示',
                    body: cue.body || '',
                    buttons: cue.buttons || ['确定'],
                    style: cue.style || 'native',
                });
                break;
            }
            case CUE_TYPE.SPOTLIGHT:
                this.stageRenderer?.setSpotlight?.(cue.speaker || 'off', cue.mode || 'normal');
                break;
            case CUE_TYPE.BG_BLUR:
                this.stageRenderer?.setBgBlur?.(cue.strength || 0);
                break;
            case CUE_TYPE.SPEEDLINES:
                this.stageRenderer?.setSpeedlines?.(cue.style || 'off');
                break;
            case CUE_TYPE.PARALLAX:
                this.stageRenderer?.setParallax?.(cue.strength || 0);
                break;
            case CUE_TYPE.TIMER: {
                this._pendingChoiceTimer = { seconds: cue.seconds || 10, target: cue.target || 0 };
                break;
            }
            case CUE_TYPE.SHOW_IF:
            case CUE_TYPE.HIDE_IF: {
                if (cue.expr) {
                    this._pendingChoiceVisibility.push({
                        mode: cue.type === CUE_TYPE.SHOW_IF ? 'show' : 'hide',
                        target: cue.target || 1,
                        expr: cue.expr,
                    });
                }
                break;
            }
            case CUE_TYPE.ROLL: {
                const rolled = rollDiceExpression(cue.expr || '1d100');
                this._pipe = rolled.total;
                if (cue.varPath) {
                    const isOnce = cue.once !== false;
                    const rollRes = await this.tavernBridge?.applyVariableMutation?.({
                        path: cue.varPath,
                        op: 'assign',
                        value: rolled.total,
                        once: isOnce,
                        force: !isOnce,
                        cueKey: `roll:${cue.expr}:${cue.varPath}`,
                    }, mesId);
                    if (!/^(local|global):/i.test(cue.varPath)) {
                        if (rollRes && !rollRes.skipped) this._floorRuntimeVars.set(cue.varPath, rollRes.newVal);
                        else if (rollRes && rollRes.skipped) {
                            const persisted = window.STGalgameEngine?.resolveVarValue?.(cue.varPath, mesId, { includeCurrentFloor: true });
                            if (persisted !== undefined) { this._floorRuntimeVars.set(cue.varPath, persisted); this._pipe = persisted; }
                        }
                    }
                }
                break;
            }
            case CUE_TYPE.LOCK: {
                const lockEntry = { target: cue.target || 1, key: cue.key || '', desc: cue.desc || '' };
                if (lockEntry.key) {
                    this._pendingChoiceLocks.push(lockEntry);
                    window.STGalgameEngine?.registerPendingLock?.({ key: lockEntry.key, desc: lockEntry.desc, mesId });
                }
                break;
            }
            case CUE_TYPE.CHOICE_TAMPER: {
                this.metaEffects?.setChoiceTamper({
                    mode: cue.mode || 'off',
                    target: cue.target || 1,
                    text: cue.text || '',
                    delay: cue.delay || 2200,
                });
                break;
            }
            case CUE_TYPE.CURSOR: {
                this.metaEffects?.setCursorStyle(cue.style || 'off');
                break;
            }
            case CUE_TYPE.TOAST_WHISPER: {
                this.metaEffects?.showToastWhisper({
                    text: cue.text || '',
                    sender: cue.sender || '',
                    notify: Boolean(cue.notify),
                });
                break;
            }
            case CUE_TYPE.BACKLOG_GLITCH: {
                this.metaEffects?.setBacklogGlitch({
                    mode: cue.mode || 'off',
                    text: cue.text || '',
                });
                break;
            }
            case CUE_TYPE.ENDING: {
                const settings = this.getSettings();
                await this.tavernBridge?.recordUnlockedEnding({
                    endType: cue.endType || 'normal',
                    title: cue.title || '',
                    subtitle: cue.subtitle || '',
                    mesId,
                });
                const latestAnchor = this.tavernBridge?.getLatestAnchorName?.() || '';
                const endTypeNorm = String(cue.endType || 'normal').toLowerCase();
                const ctx = getStContext();
                const cgSlides = (endTypeNorm === 'true' || endTypeNorm === 'good')
                    ? collectEndingCgSlides(ctx?.chat, {
                        maxMesId: mesId,
                        fallbackAlbum: getScopedCgAlbum(settings, ctx),
                    })
                    : [];
                await this.stageRenderer?.showEndingCard?.({
                    endType: endTypeNorm,
                    title: cue.title || 'THE END',
                    subtitle: cue.subtitle || '',
                    latestAnchor,
                    cgSlides,
                    onRewind: latestAnchor
                        ? () => this.tavernBridge?.jumpToAnchor(latestAnchor, { mesId, once: false, force: true })
                        : null,
                    onEpilogue: () => this.tavernBridge?.submitChoiceText('（进入本结局的日后谈 Epilogue）', settings.choiceSendMode || 'auto'),
                    onOpenTree: () => window.STGalgameEngine?.openBranchTree?.(),
                });
                break;
            }
            case CUE_TYPE.THOUGHT:
            case CUE_TYPE.DIALOGUE: {
                if (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)) && cue.text) {
                    this._floorCurrentCue.set(Number(mesId), cue);
                window.STGalgameEngine?.syncFloorTtsButton?.(Number(mesId));
                }
                const dlgSeq = ++this._dialogueSeq;
                const hasSpeaker = Boolean(cue.speaker);
                const exprTok = hasSpeaker ? this._nextExprToken(cue.speaker) : null;
                if (hasSpeaker) {
                    this._lastDialogueCue = { speaker: cue.speaker, expression: cue.expression || 'neutral', mesId };
                    this.tavernBridge?.syncFloorAvatar(mesId, cue.speaker, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
                    await this.tavernBridge?.setSpriteVisibility(cue.speaker, true);
                    if (dlgSeq !== this._dialogueSeq || session !== this._sessionId) return;
                    await this.tavernBridge?.focusPromeSpeaker(cue.speaker);
                    if (dlgSeq !== this._dialogueSeq || session !== this._sessionId) return;
                    if (cue.expression && exprTok && this._isExprTokenCurrent(exprTok)) {
                        await this.tavernBridge?.triggerExternalExpression(cue.speaker, cue.expression);
                    }
                } else {
                    this.tavernBridge?.syncFloorAvatar(mesId, null, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
                }
                const ttsCfg = this.getSettings().tts;
                const ttsMode = ttsCfg?.generationMode || (ttsCfg?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
                if (dlgSeq === this._dialogueSeq && session === this._sessionId && ttsCfg?.enabled && ttsMode !== 'manual' && cue.text) {
                    this.ttsRouter.speak(cue, nextSpeakable, () => {
                        if (dlgSeq === this._dialogueSeq) this._notifyTtsEnded(session, mesId);
                    }, { cacheOnly: Boolean(cue._ttsCacheOnly) })
                        .then((started) => {
                            if (!started && dlgSeq === this._dialogueSeq && session === this._sessionId) {
                                this._notifyTtsEnded(session, mesId);
                            }
                        })
                        .catch(() => {
                            if (dlgSeq === this._dialogueSeq && session === this._sessionId) {
                                this._notifyTtsEnded(session, mesId);
                            }
                        });
                }
                break;
            }
            case CUE_TYPE.NARRATION: {
                if (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)) && cue.text) {
                    this._floorCurrentCue.set(Number(mesId), cue);
                window.STGalgameEngine?.syncFloorTtsButton?.(Number(mesId));
                }
                const dlgSeq = ++this._dialogueSeq;
                this.tavernBridge?.syncFloorAvatar(mesId, null, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
                const ttsCfg = this.getSettings().tts;
                const ttsMode = ttsCfg?.generationMode || (ttsCfg?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
                if (dlgSeq === this._dialogueSeq && session === this._sessionId && ttsCfg?.enabled && ttsMode !== 'manual' && cue.text) {
                    this.ttsRouter.speak(cue, nextSpeakable, () => {
                        if (dlgSeq === this._dialogueSeq) this._notifyTtsEnded(session, mesId);
                    }, { cacheOnly: Boolean(cue._ttsCacheOnly) })
                        .then((started) => {
                            if (!started && dlgSeq === this._dialogueSeq && session === this._sessionId) {
                                this._notifyTtsEnded(session, mesId);
                            }
                        })
                        .catch(() => {
                            if (dlgSeq === this._dialogueSeq && session === this._sessionId) {
                                this._notifyTtsEnded(session, mesId);
                            }
                        });
                }
                break;
            }
            default:
                break;
        }
    }
}
