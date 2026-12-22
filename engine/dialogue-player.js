import { getStContext } from '../core/st-context.js';
import { CUE_TYPE, SNAPSHOT_KEY } from '../core/constants.js';
import { applySingleCueToSnapshot, createEmptySnapshot, isFullStageSnapshot } from '../core/state-snapshot.js';
import { getScopedStoryGraph, isStoryGraphActive, isValidStoryTransition, findAutoTriggerEdge } from '../core/story-graph.js';
import { isTimelinesModalOpen } from '../core/timelines-bridge.js';
import { evaluateCondition } from '../core/condition-eval.js';
import { stageAndAudioCueHandlers } from './cues/stage-and-audio-cues.js';
import { flowAndChoiceCueHandlers } from './cues/flow-and-choice-cues.js';
import { metaCueHandlers } from './cues/meta-cues.js';
import { speechCueHandlers, handleDefaultCue } from './cues/speech-cues.js';

const CUE_HANDLERS = {
    ...stageAndAudioCueHandlers,
    ...flowAndChoiceCueHandlers,
    ...metaCueHandlers,
    ...speechCueHandlers,
};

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
        isBranchTreeModalOpen = null,
        onStoryGraphChanged = null,
    }) {
        this.stageRenderer = stageRenderer;
        this.audioManager = audioManager;
        this.ttsRouter = ttsRouter;
        this.tavernBridge = tavernBridge;
        this.cgOrchestrator = cgOrchestrator;
        this.metaEffects = metaEffects;
        this.getSettings = getSettings;
        this.onBranchSelected = onBranchSelected;
        this._isBranchTreeModalOpen = typeof isBranchTreeModalOpen === 'function' ? isBranchTreeModalOpen : (() => false);
        this._onStoryGraphChanged = typeof onStoryGraphChanged === 'function' ? onStoryGraphChanged : (() => {});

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

        this._onDocumentClick = (e) => {
            if (this.stageRenderer.pureView) {
                if (!e.target.closest('.stge-pure-restore-btn, #stge-workbench-modal, #stge-btn-pure-view, [data-stge-action="pure"]')) {
                    this.stageRenderer.togglePureView(false);
                }
            }
        };
        document.addEventListener('click', this._onDocumentClick);

        this._onKeyDown = (e) => {
            const wbEl = document.getElementById('stge-workbench-modal');
            const logEl = document.getElementById('stge-log-modal');
            const errEl = document.getElementById('stge-error-modal');
            const wbOpen = Boolean(wbEl && (wbEl.open || wbEl.style.display === 'flex'));
            const logOpen = Boolean(logEl && (logEl.open || logEl.style.display === 'flex'));
            const errOpen = Boolean(errEl && (errEl.open || errEl.style.display === 'flex'));
            const stPopupOpen = Boolean(document.querySelector('.popup:not([style*="display: none"]), #dialogue_popup[style*="display: block"], #dialogue_popup.open'));
            if (wbOpen || logOpen || errOpen || (isTimelinesModalOpen() || this._isBranchTreeModalOpen()) || stPopupOpen) return;

            if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.code === 'Backquote' && !e.repeat) {
                const s = this.getSettings();
                if (!s.enabled) return;
                e.preventDefault();
                window.STGalgameEngine?.setImmersiveMode?.(!s.immersiveMode);
                return;
            }

            const activeTag = document.activeElement?.tagName;
            if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(activeTag) || document.activeElement?.isContentEditable) return;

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
        this._ctrlSkipTimer = null;
        const cancelCtrlSkip = () => {
            if (this._ctrlSkipTimer) {
                clearTimeout(this._ctrlSkipTimer);
                this._ctrlSkipTimer = null;
            }
            if (this._ctrlSkipActive) {
                this._ctrlSkipActive = false;
                this.toggleSkip(false);
            }
        };
        const isCtrlSkipBlocked = () => {
            const activeTag = document.activeElement?.tagName;
            if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A'].includes(activeTag) || document.activeElement?.isContentEditable) return true;
            if (window.getSelection?.()?.toString?.()?.trim()) return true;
            const wbEl = document.getElementById('stge-workbench-modal');
            const logEl = document.getElementById('stge-log-modal');
            const errEl = document.getElementById('stge-error-modal');
            const wbOpen = Boolean(wbEl && (wbEl.open || wbEl.style.display === 'flex'));
            const logOpen = Boolean(logEl && (logEl.open || logEl.style.display === 'flex'));
            const errOpen = Boolean(errEl && (errEl.open || errEl.style.display === 'flex'));
            const stPopupOpen = Boolean(document.querySelector('.popup:not([style*="display: none"]), #dialogue_popup[style*="display: block"], #dialogue_popup.open'));
            return wbOpen || logOpen || errOpen || isTimelinesModalOpen() || this._isBranchTreeModalOpen() || stPopupOpen || !this.getSettings().enabled;
        };
        this._onKeyDownCtrl = (e) => {
            if (e.key !== 'Control') {
                if (this._ctrlSkipTimer || this._ctrlSkipActive) cancelCtrlSkip();
                return;
            }
            if (e.repeat || e.altKey || e.metaKey || e.shiftKey) return;
            if (isCtrlSkipBlocked()) return;
            if (this._ctrlSkipTimer) clearTimeout(this._ctrlSkipTimer);
            this._ctrlSkipTimer = setTimeout(() => {
                this._ctrlSkipTimer = null;
                if (isCtrlSkipBlocked()) return;
                this._ctrlSkipActive = true;
                this.toggleSkip(true);
            }, 300);
        };
        this._onKeyUpCtrl = (e) => {
            if (e.key === 'Control') cancelCtrlSkip();
        };
        this._onBlurCtrl = () => {
            cancelCtrlSkip();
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
        } else if (command === 'prev' || command === 'jump_end') {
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
            else if (command === 'jump_end') this.streamingPlayer.jumpToLastBlocking?.();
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
            await this.tavernBridge?.focusStageSpeaker(speaker);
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
        const existingSnap = msg.extra[SNAPSHOT_KEY];
        const baseSnap = isFullStageSnapshot(existingSnap)
            ? existingSnap
            : ((typeof window !== 'undefined' ? window.STGalgameEngine?.resolveSnapshotUpTo?.(idx) : null) || existingSnap || {});
        const snap = createEmptySnapshot(baseSnap);
        const storyGraph = getScopedStoryGraph(this.getSettings(), ctx);
        applySingleCueToSnapshot(snap, cue, { storyGraph: isStoryGraphActive(storyGraph) ? storyGraph : null });
        msg.extra[SNAPSHOT_KEY] = snap;
        if (typeof ctx.saveChatConditional === 'function') {
            if (this._branchSaveTimer) clearTimeout(this._branchSaveTimer);
            this._branchSaveTimer = setTimeout(() => {
                this._branchSaveTimer = null;
                Promise.resolve(ctx.saveChatConditional()).catch(() => {});
            }, 300);
        }
    }

    _persistStoryNodeToSnapshot(targetNodeId, mesId = null, resolveVar = null) {
        const ctx = getStContext();
        const storyGraph = getScopedStoryGraph(this.getSettings(), ctx);
        if (!isStoryGraphActive(storyGraph) || !targetNodeId) return false;
        const chat = ctx?.chat;
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : this.activeMesId;
        if (!Array.isArray(chat) || idx === null || idx < 0 || idx >= chat.length) return false;
        const msg = chat[idx];
        if (!msg) return false;
        if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
        const existingSnap = msg.extra[SNAPSHOT_KEY];
        const baseSnap = isFullStageSnapshot(existingSnap)
            ? existingSnap
            : ((typeof window !== 'undefined' ? window.STGalgameEngine?.resolveSnapshotUpTo?.(idx) : null) || existingSnap || {});
        const snap = createEmptySnapshot(baseSnap);
        const fromId = snap.storyNodeId || storyGraph.startNodeId;
        if (snap.storyNodeId === targetNodeId) return false;
        if (!isValidStoryTransition(storyGraph, fromId, targetNodeId, { resolveVar, turns: snap.storyNodeTurns })) {
            console.warn(`[ST-Galgame-Engine] Ignored invalid story node transition "${fromId || ''}" -> "${targetNodeId}"`);
            return false;
        }
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.NODE, nodeId: targetNodeId }, { storyGraph, resolveVar });
        msg.extra[SNAPSHOT_KEY] = snap;
        if (typeof ctx.saveChatConditional === 'function') {
            if (this._branchSaveTimer) clearTimeout(this._branchSaveTimer);
            this._branchSaveTimer = setTimeout(() => {
                this._branchSaveTimer = null;
                Promise.resolve(ctx.saveChatConditional()).catch(() => {});
            }, 300);
        }
        this._onStoryGraphChanged();
        return true;
    }

    _checkAutoTriggerStoryNode(mesId = null, resolveVar = null) {
        if (!resolveVar) return false;
        const ctx = getStContext();
        const storyGraph = getScopedStoryGraph(this.getSettings(), ctx);
        if (!isStoryGraphActive(storyGraph)) return false;
        const chat = ctx?.chat;
        const idx = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : this.activeMesId;
        if (!Array.isArray(chat) || idx === null || idx < 0 || idx >= chat.length) return false;
        const snap = chat[idx]?.extra?.[SNAPSHOT_KEY] || null;
        const fromId = snap?.storyNodeId || storyGraph.startNodeId;
        const turns = Number(snap?.storyNodeTurns) || 0;
        const autoEdge = findAutoTriggerEdge(storyGraph, fromId, { resolveVar, turns });
        if (!autoEdge || !autoEdge.to || autoEdge.to === fromId) return false;
        const ok = this._persistStoryNodeToSnapshot(autoEdge.to, idx, resolveVar);
        if (ok) {
            const targetNode = storyGraph.nodes.find(n => n.id === autoEdge.to);
            this.stageRenderer?.showToast?.(`剧情推进 → ${targetNode?.title || autoEdge.to}`);
        }
        return ok;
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

        const ctx = { cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr };
        const handler = CUE_HANDLERS[cue.type] || handleDefaultCue;
        await handler.call(this, ctx);
    }

    async _continueReadingAfterChoice(floorIdx, nextAiFloorIdx = null, { waitForChatRender = false } = {}) {
        const api = typeof window !== 'undefined' ? window.STGalgameEngine : null;
        const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const tryAdvance = () => Boolean(api?.advanceToNextFloor?.(floorIdx));

        if (!waitForChatRender) {
            if (tryAdvance()) return true;
        } else {
            // Wait for CHAT_CHANGED DOM rendering & single-floor view timers (120ms/140ms) to settle
            await sleep(220);
            for (let attempt = 0; attempt < 12; attempt++) {
                if (tryAdvance()) return true;
                await sleep(100);
            }
        }

        const targetIdx = (Number.isInteger(nextAiFloorIdx) && nextAiFloorIdx >= 0)
            ? nextAiFloorIdx
            : (Number.isInteger(Number(floorIdx)) ? Number(floorIdx) + 1 : -1);
        if (targetIdx >= 0) {
            await api?.setActiveViewFloor?.(targetIdx, { waitFrame: false });
            if (typeof document !== 'undefined') {
                const el = document.querySelector(`#chat .mes[mesid="${targetIdx}"]`);
                el?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
            }
            return true;
        }
        return false;
    }

    destroy() {
        if (this._onWindowMessage) { window.removeEventListener('message', this._onWindowMessage); this._onWindowMessage = null; }
        if (this._onExternalCue) { window.removeEventListener('stge:cue', this._onExternalCue); this._onExternalCue = null; }
        if (this._onDocumentClick) { document.removeEventListener('click', this._onDocumentClick); this._onDocumentClick = null; }
        if (this._onKeyDown) { window.removeEventListener('keydown', this._onKeyDown); this._onKeyDown = null; }
        if (this._onKeyDownCtrl) { window.removeEventListener('keydown', this._onKeyDownCtrl); this._onKeyDownCtrl = null; }
        if (this._onKeyUpCtrl) { window.removeEventListener('keyup', this._onKeyUpCtrl); this._onKeyUpCtrl = null; }
        if (this._ctrlSkipTimer) { clearTimeout(this._ctrlSkipTimer); this._ctrlSkipTimer = null; }
        if (this._onBlurCtrl) { window.removeEventListener('blur', this._onBlurCtrl); this._onBlurCtrl = null; }
        if (this._branchSaveTimer) { clearTimeout(this._branchSaveTimer); this._branchSaveTimer = null; }
    }
}
