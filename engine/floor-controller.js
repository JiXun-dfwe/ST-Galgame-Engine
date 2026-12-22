import { CUE_TYPE, getAutoResetMeta } from '../core/constants.js';

/**
 * Shared Typewriter & Pagination State Machine.
 * Reused by both:
 * 1. Native DOM `StreamingPlayer` (incremental token streaming)
 * 2. Steady-state Regex `<iframe>` floors (via `window.parent.STGalgameEngine.createFloorController`)
 */
export class FloorController {
    constructor(adapter = {}) {
        this.adapter = adapter;
        this.cues = [];
        this.cueIdx = -1;
        this.streaming = false;
        this.waitingForMore = false;
        this.awaitingChoice = false;
        this._selectedBranchKey = null;
        this._inBranch = false;

        this.typing = false;
        this.fullText = '';
        this.pendingInline = [];
        this.inlineCursor = 0;
        this.suppressInline = false;

        this.autoOn = false;
        this.autoTimer = null;
        this.autoNextTimer = null;
        this.speedMultiplier = 1;
        this.pendingSpeed = null;
        this.pendingAutoNext = null;
        this.pendingTextStyle = null;
        this._activeAutoNext = null;
        this._instantRequested = false;
        this.skipOn = false;
        this.skipTimer = null;
        this._skippedDirty = false;
        this.waitTimer = null;
        this.waitingDelay = false;
        this.cutsceneTimer = null;
        this.waitingCutscene = false;
        this.ttsPending = false;
        this.ttsCompleted = false;
        this.typeRaf = null;
        this.typeStart = 0;
        this.currentCueMeta = { type: 'narration', speaker: '', expression: '' };
        this._destroyed = false;
        this._pendingTrailingIdx = -1;
        this._highestPlayedIdx = -1;
        this._forceCacheOnlyTts = false;
        this._autoResets = new Map();
    }

    _raf(cb) {
        if (typeof this.adapter.requestFrame === 'function') return this.adapter.requestFrame(cb);
        return requestAnimationFrame(cb);
    }

    _caf(id) {
        if (typeof this.adapter.cancelFrame === 'function') return this.adapter.cancelFrame(id);
        return cancelAnimationFrame(id);
    }

    _getSpeed() {
        const raw = typeof this.adapter.getTypewriterSpeed === 'function'
            ? this.adapter.getTypewriterSpeed()
            : 36;
        return Math.max(8, Number(raw) || 36);
    }

    _isTtsEnabled() {
        return typeof this.adapter.isTtsEnabled === 'function'
            ? Boolean(this.adapter.isTtsEnabled())
            : false;
    }

    setCues(cues, { streaming = false } = {}) {
        this.stopTimers();
        this.cues = Array.isArray(cues) ? cues : [];
        this.cueIdx = -1;
        this.streaming = Boolean(streaming);
        this.waitingForMore = false;
        this.awaitingChoice = false;
        this._autoResets.clear();
        this._selectedBranchKey = null;
        this._inBranch = false;
        this.fullText = '';
        this.pendingInline = [];
        this.inlineCursor = 0;
        this.suppressInline = false;
        this.ttsPending = false;
        this.ttsCompleted = false;
        this._skippedDirty = false;
        this.speedMultiplier = 1;
        this.pendingSpeed = null;
        this.pendingAutoNext = null;
        this.pendingTextStyle = null;
        this._activeAutoNext = null;
        this._instantRequested = false;
        this._highestPlayedIdx = -1;
        this._forceCacheOnlyTts = false;
        this._autoResets = new Map();
    }

    appendCues(newCues) {
        if (this._destroyed || !Array.isArray(newCues) || newCues.length === 0) return;
        for (const cue of newCues) {
            cue.index = this.cues.length;
            this.cues.push(cue);
        }
        this.emitProgress(!this.typing && (this.hasMore() || this._canContinueToNextFloor()));
        if (this.cueIdx === -1) {
            this.advance(false);
        } else if (this.waitingForMore && !this.typing && !this.waitingCutscene) {
            this.waitingForMore = false;
            this.advance(false);
        }
    }

    finishStreaming() {
        this.streaming = false;
        this.emitProgress(!this.typing && (this.hasMore() || this._canContinueToNextFloor()));
        if (this.waitingForMore && !this.typing && !this.awaitingChoice && !this.waitingCutscene) {
            this.waitingForMore = false;
            this.advance(false);
        }
    }

    stopTimers() {
        if (this.autoTimer) {
            clearTimeout(this.autoTimer);
            this.autoTimer = null;
        }
        if (this.autoNextTimer) {
            clearTimeout(this.autoNextTimer);
            this.autoNextTimer = null;
        }
        if (this.skipTimer) {
            clearTimeout(this.skipTimer);
            this.skipTimer = null;
        }
        if (this.waitTimer) {
            clearTimeout(this.waitTimer);
            this.waitTimer = null;
        }
        this.waitingDelay = false;
        if (this.cutsceneTimer) {
            clearTimeout(this.cutsceneTimer);
            this.cutsceneTimer = null;
        }
        this.waitingCutscene = false;
        if (this.typeRaf) {
            this._caf(this.typeRaf);
            this.typeRaf = null;
        }
        this.typing = false;
    }

    destroy() {
        this._destroyed = true;
        this.stopTimers();
    }

    hasMore() {
        for (let i = this.cueIdx + 1; i < this.cues.length; i++) {
            if (this.cues[i]?.blocking) return true;
        }
        return false;
    }

    _canContinueToNextFloor() {
        if (this.streaming) return false;
        const isLatest = this.adapter.isLatestFloor ? Boolean(this.adapter.isLatestFloor()) : true;
        if (isLatest && !(typeof this.adapter.canTakeoverContinue === 'function' && this.adapter.canTakeoverContinue())) return false;
        return typeof this.adapter.onReachEnd === 'function';
    }

    getProgressText() {
        let total = 0;
        let done = 0;
        for (let i = 0; i < this.cues.length; i++) {
            if (this.cues[i]?.blocking) {
                total++;
                if (i <= this.cueIdx) done++;
            }
        }
        const suffix = this.streaming ? '…' : '';
        return total > 0 ? `${done} / ${total}${suffix}` : suffix;
    }

    getBlockingIndex() {
        let idx = -1;
        for (let i = 0; i <= this.cueIdx && i < this.cues.length; i++) {
            if (this.cues[i]?.blocking) idx++;
        }
        return idx;
    }

    emitProgress(hasMore) {
        if (this._destroyed) return;
        this.adapter.onProgress?.(this.getProgressText(), Boolean(hasMore));
        const isFloorEnd = !this.streaming
            && !this.typing
            && !this.awaitingChoice
            && !this.waitingCutscene
            && !this.waitingDelay
            && this.cueIdx >= 0
            && !this.hasMore();
        this.adapter.onFloorEndStateChange?.(isFloorEnd);
    }

    _trackAutoResetCue(cue) {
        const meta = getAutoResetMeta(cue);
        if (!meta) return;
        if (meta.cancelOnly || !(cue.lines > 0)) {
            this._autoResets.delete(meta.slotKey);
        } else {
            this._autoResets.set(meta.slotKey, {
                remaining: Math.max(1, Math.round(cue.lines)),
                resetCue: meta.resetCue,
            });
        }
    }

    _tickAutoResets(emit = true) {
        if (!this._autoResets || this._autoResets.size === 0) return;
        for (const [slotKey, entry] of this._autoResets.entries()) {
            entry.remaining -= 1;
            if (entry.remaining <= 0) {
                this._autoResets.delete(slotKey);
                if (emit && entry.resetCue) {
                    this.adapter.onCue?.(entry.resetCue, null);
                }
            }
        }
    }

    _flushAllAutoResets(emit = true) {
        if (!this._autoResets || this._autoResets.size === 0) return;
        for (const entry of this._autoResets.values()) {
            if (emit && entry.resetCue) {
                this.adapter.onCue?.(entry.resetCue, null);
            }
        }
        this._autoResets.clear();
    }

    _flushInlineUpTo(charCount) {
        if (this.suppressInline) {
            this.inlineCursor = this.pendingInline.length;
            return 0;
        }
        while (
            this.inlineCursor < this.pendingInline.length &&
            this.pendingInline[this.inlineCursor].offset <= charCount
        ) {
            const ic = this.pendingInline[this.inlineCursor++];
            if (!ic?.cue) continue;
            if (ic.cue.type === CUE_TYPE.WAIT || ic.cue.type === 'wait') {
                const ms = Math.max(0, Number(ic.cue.durationMs) || 0);
                if (ms > 0) return ms;
                continue;
            }
            if (ic.cue.type === CUE_TYPE.SPEED || ic.cue.type === 'speed') {
                if (ic.cue.instant) {
                    this._instantRequested = true;
                } else {
                    this.speedMultiplier = Math.max(0.08, Math.min(5.0, Number(ic.cue.multiplier) || 1));
                }
                continue;
            }
            if (ic.cue.type === CUE_TYPE.AUTONEXT || ic.cue.type === 'autonext') {
                this._activeAutoNext = ic.cue.enabled === false ? null : (ic.cue.delayMs || 160);
                continue;
            }
            if (ic.cue.type === CUE_TYPE.TEXTSTYLE || ic.cue.type === 'textstyle') {
                this.adapter.setTextStyle?.(ic.cue.style || 'normal');
                continue;
            }
            this.adapter.onCue?.(ic.cue, null);
            this._trackAutoResetCue(ic.cue);
        }
        return 0;
    }

    _scheduleAutoAdvance(delayMs = 420) {
        if (this.autoTimer) {
            clearTimeout(this.autoTimer);
            this.autoTimer = null;
        }
        if (this.autoNextTimer) {
            clearTimeout(this.autoNextTimer);
            this.autoNextTimer = null;
        }
        if (this.skipTimer) {
            clearTimeout(this.skipTimer);
            this.skipTimer = null;
        }
        if (this._destroyed || !this.autoOn || this.typing || (!this.hasMore() && !this._canContinueToNextFloor())) return;
        this.autoTimer = setTimeout(() => {
            this.autoTimer = null;
            this.advance(false);
        }, Math.max(80, delayMs));
    }

    _scheduleSkipAdvance(delayMs = 70) {
        if (this.skipTimer) {
            clearTimeout(this.skipTimer);
            this.skipTimer = null;
        }
        if (!this.skipOn || this._destroyed || this.awaitingChoice || this.waitingCutscene) return;
        this.skipTimer = setTimeout(() => {
            this.skipTimer = null;
            this.advance(false);
        }, Math.max(30, delayMs));
    }

    _isPunctuationPauseEnabled() {
        if (typeof this.adapter.isPunctuationPauseEnabled === 'function') {
            return Boolean(this.adapter.isPunctuationPauseEnabled());
        }
        return true;
    }

    _getPunctuationPauseMs(ch, nextCh = '') {
        if (!ch || !this._isPunctuationPauseEnabled()) return 0;
        if (ch === '\n') return 140;
        if ('。！？!?'.includes(ch)) {
            if ('。！？!?」』”"）)'.includes(nextCh)) return 0;
            return 165;
        }
        if ('…—'.includes(ch)) return 95;
        if ('，、；;：:'.includes(ch)) return 75;
        return 0;
    }

    _finishTypewriter() {
        this.stopTimers();
        this.adapter.onTypingStateChange?.(false);
        this._flushInlineUpTo(this.fullText.length);
        this.adapter.setText?.(this.fullText);
        this.adapter.onAfterTextUpdate?.();

        const more = this.hasMore();
        const canContinue = more || this._canContinueToNextFloor();
        if (this._pendingTrailingIdx >= 0 && !this.streaming && !more) {
            const startIdx = this._pendingTrailingIdx;
            this._pendingTrailingIdx = -1;
            for (let i = startIdx + 1; i < this.cues.length; i++) {
                const c = this.cues[i];
                if (c?.blocking || c?.type === CUE_TYPE.BRANCH || c?.type === CUE_TYPE.ENDBRANCH) break;
                this.cueIdx = i;
                if (c) {
                    this.adapter.onCue?.(c, null);
                    this._trackAutoResetCue(c);
                }
            }
        }
        this.emitProgress(canContinue);
        if (!this.skipOn) {
            let autoNextDelay = this._activeAutoNext;
            this._activeAutoNext = null;
            if (autoNextDelay === null && this.cues[this.cueIdx + 1]?.type === CUE_TYPE.AUTONEXT) {
                const nxt = this.cues[++this.cueIdx];
                autoNextDelay = nxt.enabled === false ? null : (nxt.delayMs || 160);
            }
            if (autoNextDelay !== null && (canContinue || this.streaming)) {
                this.autoNextTimer = setTimeout(() => {
                    this.autoNextTimer = null;
                    if (!this._destroyed && !this.awaitingChoice && !this.waitingCutscene) {
                        this.advance(false);
                    }
                }, Math.max(30, autoNextDelay));
                return;
            }
        } else {
            this._activeAutoNext = null;
        }
        if (this.skipOn) {
            if (canContinue) {
                this._scheduleSkipAdvance(70);
                return;
            }
            if (!this.streaming) {
                this.setSkip(false);
            }
        }
        if (this.autoOn && canContinue) {
            if (this.ttsPending && !this.ttsCompleted) {
                // Wait for onTtsEnded(), with a generous safety fallback timeout
                const fallbackMs = Math.max(30000, 12000 + this.fullText.length * 400);
                this._scheduleAutoAdvance(fallbackMs);
            } else if (this.ttsCompleted && this._isTtsEnabled()) {
                this._scheduleAutoAdvance(420);
            } else {
                const baseDelay = Math.min(6000, 1400 + this.fullText.length * 70);
                this._scheduleAutoAdvance(baseDelay);
            }
        }
    }

    _renderText(text, { instant = false, inlineCues = [], prefixOffset = 0, silent = false } = {}) {
        this.stopTimers();
        this.fullText = text || '';
        this.suppressInline = Boolean(silent);
        this.pendingInline = (inlineCues || [])
            .map(ic => ({ offset: (ic.offset || 0) + (prefixOffset || 0), cue: ic.cue }))
            .sort((a, b) => a.offset - b.offset);
        this.inlineCursor = 0;
        this._instantRequested = false;

        if (instant || this.skipOn || !this.fullText) {
            this._finishTypewriter();
            return;
        }

        this.adapter.setText?.('');
        this.typing = true;
        this.adapter.onTypingStateChange?.(true);
        this.adapter.onAfterTextUpdate?.();
        this.emitProgress(false);

        const speed = this._getSpeed();
        // Anchor delta time to rAF timestamps so cross-iframe DocumentTimeline
        // differences never produce negative elapsed time and @wait() pauses cleanly.
        this.typeStart = null;
        let lastTs = null;
        let typedFloat = 0;
        let pauseRemainingMs = 0;
        let lastTypedCount = 0;

        // Flush any offset === 0 inline cues before revealing the first character.
        const initWaitMs = this._flushInlineUpTo(0);
        if (this._instantRequested) {
            this._instantRequested = false;
            this._finishTypewriter();
            return;
        }
        if (initWaitMs > 0) {
            pauseRemainingMs = initWaitMs;
        }

        const step = (now) => {
            if (!this.typing || this._destroyed) return;
            const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
            if (lastTs === null) {
                lastTs = ts;
                this.typeStart = ts;
            }
            const dt = Math.min(120, Math.max(0, ts - lastTs));
            lastTs = ts;

            if (pauseRemainingMs > 0) {
                pauseRemainingMs -= dt;
                if (pauseRemainingMs > 0) {
                    this.typeRaf = this._raf(step);
                    return;
                }
                pauseRemainingMs = 0;
                const moreWaitMs = this._flushInlineUpTo(lastTypedCount);
                if (this._instantRequested) {
                    this._instantRequested = false;
                    this._finishTypewriter();
                    return;
                }
                if (moreWaitMs > 0) {
                    pauseRemainingMs = moreWaitMs;
                    this.typeRaf = this._raf(step);
                    return;
                }
                // Advance cleanly to the next character right after a pause ends.
                typedFloat = Math.max(typedFloat, lastTypedCount);
            } else {
                typedFloat += (dt / 1000) * speed * (this.speedMultiplier || 1);
            }

            const rawN = Math.min(this.fullText.length, Math.max(1, Math.floor(typedFloat) + 1));
            const nextInline = this.inlineCursor < this.pendingInline.length
                ? this.pendingInline[this.inlineCursor]
                : null;
            const clampedToInline = Boolean(
                nextInline && nextInline.offset <= rawN && nextInline.offset >= lastTypedCount
            );
            const n = clampedToInline ? nextInline.offset : rawN;

            if (n > lastTypedCount) {
                this.adapter.setText?.(this.fullText.slice(0, n));
                this.adapter.onAfterTextUpdate?.();
            }

            const waitMs = this._flushInlineUpTo(n);
            if (this._instantRequested) {
                this._instantRequested = false;
                this._finishTypewriter();
                return;
            }

            if (n > lastTypedCount) {
                const newlyTypedChar = this.fullText[n - 1];
                if (!silent && newlyTypedChar && !/[\s「」『』（）()，。！？、；：…—,.!?;:]/.test(newlyTypedChar)) {
                    this.adapter.onTypeChar?.(newlyTypedChar, n, this.currentCueMeta);
                }
                lastTypedCount = n;
                if (waitMs <= 0 && !clampedToInline && n < this.fullText.length) {
                    const punctPause = this._getPunctuationPauseMs(newlyTypedChar, this.fullText[n] || '');
                    if (punctPause > 0) {
                        pauseRemainingMs = punctPause;
                        typedFloat = Math.max(0, n - 1);
                        this.typeRaf = this._raf(step);
                        return;
                    }
                }
            }
            if (waitMs > 0) {
                pauseRemainingMs = waitMs;
                typedFloat = Math.max(0, n - 1);
                this.typeRaf = this._raf(step);
                return;
            }
            if (clampedToInline) {
                typedFloat = Math.max(0, n - 1);
            }
            if (n >= this.fullText.length) {
                this._finishTypewriter();
                return;
            }
            this.typeRaf = this._raf(step);
        };
        this.typeRaf = this._raf(step);
    }

    showBlockingCue(idx, { silent = false, instant = false } = {}) {
        const cue = this.cues[idx];
        if (!cue || this._destroyed) return;
        this.adapter.onBeforeShowCue?.();

        const isLatestFloor = this.adapter.isLatestFloor ? Boolean(this.adapter.isLatestFloor()) : true;
        const isBacktrack = this._forceCacheOnlyTts || !isLatestFloor || idx <= this._highestPlayedIdx;
        if (!silent && idx > this._highestPlayedIdx) {
            this._highestPlayedIdx = idx;
        }
        const expectsTts = !silent && this._isTtsEnabled() && Boolean(cue?.text?.trim());
        this.ttsPending = expectsTts;
        this.ttsCompleted = !expectsTts;

        if (!silent) {
            const bIdx = this.getBlockingIndex();
            if (bIdx >= 0) this.adapter.onSaveProgress?.(bIdx);
            let nextSpeakable = null;
            for (let i = idx + 1; i < this.cues.length; i++) {
                if (this.cues[i]?.blocking && this.cues[i]?.text) {
                    nextSpeakable = this.cues[i];
                    break;
                }
            }
            const emittedCue = isBacktrack ? { ...cue, _ttsCacheOnly: true } : cue;
            this.adapter.onCue?.(emittedCue, nextSpeakable);
        }

        const isDlg = cue.type === CUE_TYPE.DIALOGUE || cue.type === 'dialogue';
        const isThought = cue.type === CUE_TYPE.THOUGHT || cue.type === 'thought';
        this.currentCueMeta = {
            type: isThought ? 'thought' : (isDlg ? 'dialogue' : 'narration'),
            speaker: cue.speaker || '',
            expression: cue.expression || '',
        };
        this.adapter.setCueMeta?.(this.currentCueMeta);
        const startSpeed = !silent ? this.pendingSpeed : null;
        this.pendingSpeed = null;
        this.speedMultiplier = startSpeed ? (startSpeed.multiplier || 1) : 1;
        this._activeAutoNext = !silent ? this.pendingAutoNext : null;
        this.pendingAutoNext = null;
        const startStyle = !silent ? (this.pendingTextStyle || 'normal') : 'normal';
        this.pendingTextStyle = null;
        this.adapter.setTextStyle?.(startStyle);

        const prefix = isDlg ? '「' : '';
        const display = isDlg
            ? `${prefix}${cue.text || ''}」`
            : (cue.text || '');
        this._renderText(display, {
            instant: Boolean(instant || startSpeed?.instant),
            inlineCues: cue.inlineCues || [],
            prefixOffset: prefix.length,
            silent: Boolean(silent),
        });
        // Only flush trailing non-blocking cues when this is the final blocking cue (no next blocking cue to advance() through).
        // Otherwise advance() will execute intermediate non-blocking cues (e.g. @cutscene) exactly once on the way to the next line.
        const hasNextBlocking = this.cues.slice(idx + 1).some(c => c?.blocking);
        if (!silent && !instant && !this.streaming && !hasNextBlocking) {
            this._pendingTrailingIdx = idx;
        } else {
            this._pendingTrailingIdx = -1;
        }
    }

    _replayStageUpTo(targetIdx) {
        if (typeof this.adapter.onRewindBase === 'function') {
            this.adapter.onRewindBase();
        }
        const skipTypes = new Set([
            CUE_TYPE.CG, CUE_TYPE.SFX, CUE_TYPE.CUTSCENE, CUE_TYPE.WAIT,
            CUE_TYPE.BANNER, CUE_TYPE.SHAKE, CUE_TYPE.FLASH, CUE_TYPE.ANIM,
        ]);
        const speakerMeta = new Map();
        const trackMeta = (cue) => {
            if (!cue) return;
            const who = String(cue.speaker || '').trim();
            if (cue.type === CUE_TYPE.FRAME) {
                if (/^(all|\*|全部|全员)$/i.test(who)) {
                    for (const st of speakerMeta.values()) st.frame = cue.frame || 'bust';
                } else if (who) {
                    const st = speakerMeta.get(who) || {};
                    st.frame = cue.frame || 'bust';
                    speakerMeta.set(who, st);
                }
            } else if (cue.type === CUE_TYPE.MOVE && who && cue.frame) {
                const st = speakerMeta.get(who) || {};
                st.frame = cue.frame;
                speakerMeta.set(who, st);
            } else if (cue.type === CUE_TYPE.COSTUME && who) {
                const st = speakerMeta.get(who) || {};
                st.costume = cue.folder || '';
                speakerMeta.set(who, st);
            }
        };
        this._autoResets.clear();
        for (let i = 0; i <= targetIdx && i < this.cues.length; i++) {
            const c = this.cues[i];
            if (!c || skipTypes.has(c.type)) continue;
            if (!c.blocking) {
                trackMeta(c);
                this.adapter.onCue?.(c.type === CUE_TYPE.BG ? { ...c, _skipCutscene: true } : c, null);
                this._trackAutoResetCue(c);
            } else {
                if ((c.type === CUE_TYPE.DIALOGUE || c.type === CUE_TYPE.THOUGHT) && c.speaker) {
                    const meta = speakerMeta.get(String(c.speaker).trim());
                    if (meta?.costume !== undefined) {
                        this.adapter.onCue?.({ type: CUE_TYPE.COSTUME, speaker: c.speaker, folder: meta.costume, blocking: false }, null);
                    }
                    this.adapter.onCue?.({ type: CUE_TYPE.SHOW, speaker: c.speaker, expression: c.expression || null, position: c.position || null, blocking: false }, null);
                    if (meta?.frame) {
                        this.adapter.onCue?.({ type: CUE_TYPE.FRAME, speaker: c.speaker, frame: meta.frame, blocking: false }, null);
                    }
                }
                for (const ic of (c.inlineCues || [])) {
                    const icue = ic?.cue;
                    if (!icue || skipTypes.has(icue.type)) continue;
                    trackMeta(icue);
                    this.adapter.onCue?.(icue.type === CUE_TYPE.BG ? { ...icue, _skipCutscene: true } : icue, null);
                    this._trackAutoResetCue(icue);
                }
                if (c.type !== CUE_TYPE.CHOICE && i < targetIdx) {
                    this._tickAutoResets(true);
                }
            }
        }
    }

    _restoreStageTo(targetIdx, { includeTarget = false } = {}) {
        const endExclusive = includeTarget ? targetIdx + 1 : targetIdx;
        if (typeof this.adapter.onRestoreToCue === 'function') {
            this.adapter.onRestoreToCue(this.cues.slice(0, Math.max(0, endExclusive)));
            return;
        }
        this._replayStageUpTo(Math.max(-1, endExclusive - 1));
    }

    jumpToBlockingCue(idx, { silent = true, instant = true, autoOn = false, replay = 'snapshot' } = {}) {
        if (idx < 0 || idx >= this.cues.length) return false;
        this.stopTimers();
        this.awaitingChoice = false;
        this._autoResets.clear();
        this.waitingDelay = false;
        this.waitingCutscene = false;
        this.skipOn = false;
        this.speedMultiplier = 1;
        this.pendingSpeed = null;
        this.pendingAutoNext = null;
        this.pendingTextStyle = null;
        this._activeAutoNext = null;
        this.adapter.setTextStyle?.('normal');
        this.cueIdx = idx;
        this.autoOn = Boolean(autoOn);
        const includeTarget = Boolean(silent);
        if (replay === 'snapshot') {
            this._restoreStageTo(idx, { includeTarget });
        } else if (replay === 'full' || replay === true) {
            this._replayStageUpTo(includeTarget ? idx : idx - 1);
        }
        this.showBlockingCue(idx, { silent, instant });
        return true;
    }

    jumpToBlockingIndex(bIdx) {
        const target = Number(bIdx);
        if (!Number.isFinite(target) || target < 0) return false;
        let seen = -1;
        for (let i = 0; i < this.cues.length; i++) {
            if (this.cues[i]?.blocking) {
                seen++;
                if (seen === target) {
                    this._highestPlayedIdx = Math.max(this._highestPlayedIdx, i);
                    return this.jumpToBlockingCue(i, { silent: false, instant: false });
                }
            }
        }
        return false;
    }

    jumpToLastBlocking() {
        if (this._destroyed || !Array.isArray(this.cues) || this.cues.length === 0) return false;
        let lastMainIdx = -1;
        let lastAnyIdx = -1;
        let inBranchBlock = false;
        for (let i = 0; i < this.cues.length; i++) {
            const c = this.cues[i];
            if (!c) continue;
            if (c.type === CUE_TYPE.BRANCH) {
                inBranchBlock = true;
                continue;
            }
            if (c.type === CUE_TYPE.ENDBRANCH) {
                inBranchBlock = false;
                continue;
            }
            if (c.blocking) {
                lastAnyIdx = i;
                if (!inBranchBlock) lastMainIdx = i;
            }
        }
        const targetIdx = lastMainIdx >= 0 ? lastMainIdx : lastAnyIdx;
        if (targetIdx < 0) return false;
        this._highestPlayedIdx = Math.max(this._highestPlayedIdx, targetIdx);
        return this.jumpToBlockingCue(targetIdx, { silent: false, instant: true });
    }

    resolveChoice(key, label = '') {
        if (this._destroyed || !this.awaitingChoice) return;
        this.awaitingChoice = false;
        this._selectedBranchKey = String(key || label || '').trim() || null;
        this.advance(false);
    }

    advance(silent = false) {
        if (this._destroyed || this.awaitingChoice) return;
        if (this.waitingDelay) {
            if (this.waitTimer) {
                clearTimeout(this.waitTimer);
                this.waitTimer = null;
            }
            this.waitingDelay = false;
        }
        if (this.waitingCutscene) {
            return;
        }
        if (this.typing) {
            this._finishTypewriter();
            return;
        }
        const allowCg = !silent;
        const leavingCue = (this.cueIdx >= 0 && this.cueIdx < this.cues.length) ? this.cues[this.cueIdx] : null;
        if (leavingCue && leavingCue.blocking && leavingCue.type !== CUE_TYPE.CHOICE) {
            this._tickAutoResets(!silent);
        }
        while (this.cueIdx + 1 < this.cues.length) {
            this.cueIdx++;
            const cue = this.cues[this.cueIdx];
            if (cue.type === CUE_TYPE.CHOICE) {
                if (silent) {
                    let j = this.cueIdx + 1;
                    let sawBranch = false;
                    while (j < this.cues.length) {
                        if (this.cues[j]?.type === CUE_TYPE.BRANCH) sawBranch = true;
                        if (this.cues[j]?.type === CUE_TYPE.ENDBRANCH) { this.cueIdx = j; break; }
                        j++;
                    }
                    continue;
                }
                const branchKeySet = new Set();
                for (let j = this.cueIdx + 1; j < this.cues.length; j++) {
                    const nextCue = this.cues[j];
                    if (nextCue?.type === CUE_TYPE.CHOICE) break;
                    if (nextCue?.type === CUE_TYPE.BRANCH) {
                        const bk = String(nextCue.key || '').trim().toLowerCase();
                        if (bk) branchKeySet.add(bk);
                    }
                }
                const branchKeys = Array.from(branchKeySet);
                const hasBranch = branchKeys.length > 0;
                const optionCount = Array.isArray(cue.options) ? cue.options.length : 0;
                if (this.streaming && (!hasBranch || branchKeys.length < optionCount)) {
                    this.cueIdx--;
                    this.waitingForMore = true;
                    return;
                }
                if (this.skipOn) {
                    this.setSkip(false);
                } else {
                    this.adapter.onSkipStateChange?.(false);
                }
                this.awaitingChoice = true;
                this.stopTimers();
                this.adapter.onFloorEndStateChange?.(false);
                this.adapter.onCue?.({ ...cue, hasBranch, branchKeys }, null);
                return;
            }
            if (cue.type === CUE_TYPE.BRANCH) {
                const want = String(this._selectedBranchKey || '').trim().toLowerCase();
                const got = String(cue.key || '').trim().toLowerCase();
                if (!want || want !== got) {
                    this._inBranch = false;
                    while (this.cueIdx + 1 < this.cues.length) {
                        const nxt = this.cues[this.cueIdx + 1];
                        if (nxt?.type === CUE_TYPE.BRANCH || nxt?.type === CUE_TYPE.ENDBRANCH) break;
                        this.cueIdx++;
                    }
                } else {
                    this._inBranch = true;
                }
                continue;
            }
            if (cue.type === CUE_TYPE.ENDBRANCH) {
                const nextIsBranch = this.cues[this.cueIdx + 1]?.type === CUE_TYPE.BRANCH;
                if (this._inBranch || !nextIsBranch) {
                    this._selectedBranchKey = null;
                }
                this._inBranch = false;
                continue;
            }
            if (!cue.blocking) {
                if (cue.type === CUE_TYPE.SPEED) {
                    if (!silent && !this.skipOn) {
                        this.pendingSpeed = { multiplier: cue.multiplier ?? 1, instant: Boolean(cue.instant) };
                    }
                    continue;
                }
                if (cue.type === CUE_TYPE.AUTONEXT) {
                    if (!silent && !this.skipOn) {
                        this.pendingAutoNext = cue.enabled === false ? null : (cue.delayMs || 160);
                    }
                    continue;
                }
                if (cue.type === CUE_TYPE.TEXTSTYLE) {
                    if (!silent && !this.skipOn) {
                        this.pendingTextStyle = cue.style || 'normal';
                    }
                    continue;
                }
                if (this.skipOn) {
                    this._skippedDirty = true;
                    continue;
                }
                if (!silent && (cue.type === CUE_TYPE.WAIT || cue.type === 'wait') && cue.durationMs > 0) {
                    this.waitingDelay = true;
                    this.waitTimer = setTimeout(() => {
                        this.waitTimer = null;
                        this.waitingDelay = false;
                        this.advance(false);
                    }, cue.durationMs);
                    return;
                }
                const isCaptionCue = !silent && !this.skipOn && !cue._skipCutscene &&
                    cue.type === CUE_TYPE.CAPTION && Boolean(String(cue.text || '').trim());
                const isTitleCue = !silent && !this.skipOn && !cue._skipCutscene &&
                    cue.type === CUE_TYPE.TITLE && Boolean(String(cue.title || '').trim());
                const isCutsceneCue = !silent && !this.skipOn && !cue._skipCutscene && (
                    (cue.type === CUE_TYPE.CUTSCENE && String(cue.title || '').trim()) ||
                    (cue.type === CUE_TYPE.BG && String(cue.subtitle || '').trim())
                );
                if (isCutsceneCue || isCaptionCue || isTitleCue) {
                    this.waitingCutscene = true;
                    if (this.cutsceneTimer) clearTimeout(this.cutsceneTimer);
                    if (!isCaptionCue && !isTitleCue) {
                        this.cutsceneTimer = setTimeout(() => {
                            this.cutsceneTimer = null;
                            if (!this._destroyed && this.waitingCutscene) {
                                this.waitingCutscene = false;
                                this.advance(false);
                            }
                        }, 6500);
                    }
                    this.adapter.onCue?.(cue, null);
                    return;
                }
                if (!silent && (allowCg || cue.type !== CUE_TYPE.CG || cue.action === 'close')) {
                    this.adapter.onCue?.(this._inBranch ? { ...cue, _inBranch: true } : cue, null);
                    this._trackAutoResetCue(cue);
                }
                continue;
            }
            this.waitingForMore = false;
            if (this.skipOn) {
                this._skippedDirty = true;
                this.showBlockingCue(this.cueIdx, { silent: true, instant: true });
            } else {
                this.showBlockingCue(this.cueIdx, { silent, instant: silent });
            }
            return;
        }
        if (!this.streaming) {
            this._flushAllAutoResets(!silent);
        }
        if (this.streaming) {
            this.waitingForMore = true;
        } else if (!silent && this._canContinueToNextFloor()) {
            const carryAuto = this.autoOn;
            const carrySkip = this.skipOn;
            this.stopTimers();
            this.autoOn = false;
            this.skipOn = false;
            const moved = this.adapter.onReachEnd({ autoOn: carryAuto, skipOn: carrySkip });
            if (moved) return;
            if (carrySkip) {
                this._settleAfterSkip();
                this.adapter.onSkipStateChange?.(false);
            }
        }
        this.emitProgress(false);
    }

    goPrev() {
        if (this._destroyed) return;
        this.stopTimers();
        this.awaitingChoice = false;
        this.waitingDelay = false;
        this.waitingCutscene = false;
        this.speedMultiplier = 1;
        this.pendingSpeed = null;
        this.pendingAutoNext = null;
        this.pendingTextStyle = null;
        this._activeAutoNext = null;
        this.adapter.setTextStyle?.('normal');
        let p = this.cueIdx - 1;
        while (p >= 0 && !this.cues[p]?.blocking) p--;
        if (p < 0) {
            if (typeof this.adapter.onReachStart === 'function') {
                this.adapter.onReachStart();
            }
            return;
        }
        this.cueIdx = p;
        this._restoreStageTo(this.cueIdx, { includeTarget: false });
        this.showBlockingCue(this.cueIdx, { silent: false, instant: false });
    }

    replay() {
        if (this._destroyed) return;
        this.stopTimers();
        this.waitingForMore = false;
        this.awaitingChoice = false;
        this._autoResets.clear();
        this._selectedBranchKey = null;
        this._inBranch = false;
        this._skippedDirty = false;
        this._forceCacheOnlyTts = true;
        this.autoOn = false;
        this.speedMultiplier = 1;
        this.pendingSpeed = null;
        this.pendingAutoNext = null;
        this.pendingTextStyle = null;
        this._activeAutoNext = null;
        this.adapter.setTextStyle?.('normal');
        if (this.skipOn) {
            this.skipOn = false;
            this.adapter.onSkipStateChange?.(false);
        }
        const firstBlockingIdx = this.cues.findIndex(c => c?.blocking);
        const hasLeadingOverlay = firstBlockingIdx > 0 && this.cues.slice(0, firstBlockingIdx).some(c =>
            c && (c.type === CUE_TYPE.CAPTION || c.type === CUE_TYPE.TITLE || c.type === CUE_TYPE.CUTSCENE || (c.type === CUE_TYPE.CG && c.action !== 'close'))
        );
        if (!hasLeadingOverlay && this.jumpToBlockingIndex(0)) {
            return;
        }
        this.cueIdx = -1;
        if (typeof this.adapter.onRewindBase === 'function') {
            this.adapter.onRewindBase();
        }
        this.advance(false);
    }

    setAuto(enabled) {
        this.autoOn = Boolean(enabled);
        if (this.autoOn && !this.typing && !this.waitingCutscene && (this.hasMore() || this._canContinueToNextFloor())) {
            if (!this.ttsPending || this.ttsCompleted) {
                this.advance(false);
            }
        } else if (!this.autoOn && this.autoTimer) {
            clearTimeout(this.autoTimer);
            this.autoTimer = null;
        }
    }

    onCutsceneDone() {
        if (this._destroyed || !this.waitingCutscene) return;
        if (this.cutsceneTimer) {
            clearTimeout(this.cutsceneTimer);
            this.cutsceneTimer = null;
        }
        this.waitingCutscene = false;
        this.advance(false);
    }

    _settleAfterSkip() {
        if (!this._skippedDirty || this._destroyed) return;
        this._skippedDirty = false;
        if (this.cueIdx >= 0 && this.cueIdx < this.cues.length) {
            this._restoreStageTo(this.cueIdx, { includeTarget: true });
            const cur = this.cues[this.cueIdx];
            if (cur?.blocking) {
                this.showBlockingCue(this.cueIdx, { silent: false, instant: true });
            }
        }
    }

    setSkip(enabled) {
        const next = Boolean(enabled);
        if (next === this.skipOn) return;
        this.skipOn = next;
        this.adapter.onSkipStateChange?.(this.skipOn);
        if (this.skipOn) {
            if (this.awaitingChoice) {
                this.skipOn = false;
                this.adapter.onSkipStateChange?.(false);
                return;
            }
            if (this.typing || this.waitingDelay || this.waitingCutscene) {
                this.advance(false);
            } else if (this.hasMore() || this._canContinueToNextFloor()) {
                this._scheduleSkipAdvance(45);
            } else if (!this.streaming) {
                this.skipOn = false;
                this.adapter.onSkipStateChange?.(false);
            }
        } else {
            if (this.skipTimer) {
                clearTimeout(this.skipTimer);
                this.skipTimer = null;
            }
            this._settleAfterSkip();
        }
    }

    onTtsEnded() {
        if (this._destroyed) return;
        this.ttsPending = false;
        this.ttsCompleted = true;
        if (!this.autoOn || this.typing || (!this.hasMore() && !this._canContinueToNextFloor())) return;
        this._scheduleAutoAdvance(420);
    }
}
