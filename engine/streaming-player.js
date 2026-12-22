import { FloorController } from './floor-controller.js';

/**
 * Native DOM Streaming Player (active during LLM token streaming).
 * Delegates typewriter, inline cue timing, auto-advance, and pagination
 * to the shared `FloorController` state machine.
 */
export class StreamingPlayer {
    constructor({ onCue, onProgress, onFloorEndStateChange, getSettings }) {
        this.onFloorEndStateChange = onFloorEndStateChange;
        this.onCue = onCue;
        this.onProgress = onProgress;
        this.getSettings = getSettings;

        this.active = false;
        this.mesId = null;
        this.rootEl = null;
        this.textEl = null;
        this._hostMesEl = null;

        this.controller = new FloorController({
            setText: (text) => {
                if (this.textEl) this.textEl.textContent = text;
            },
            setCueMeta: (meta) => {
                if (this.textEl) this.textEl.dataset.cueType = meta?.type || 'narration';
            },
            setTextStyle: (style) => {
                if (this.textEl) this.textEl.dataset.textStyle = style || 'normal';
            },
            onTypingStateChange: (typing) => {
                if (this.textEl) this.textEl.classList.toggle('is-typing', Boolean(typing));
            },
            onTypeChar: (_ch, _n, meta) => {
                window.STGalgameEngine?.playTypeBlip?.(meta?.type, meta?.speaker);
            },
            isPunctuationPauseEnabled: () => this.getSettings()?.typewriterPunctuationPause !== false,
            onCue: (cue, nextSpeakable) => {
                this.onCue?.(cue, nextSpeakable);
            },
            onProgress: (text, hasMore) => {
                if (this.mesId !== null) {
                    this.onProgress?.(this.mesId, text, hasMore);
                }
            },
            getTypewriterSpeed: () => this.getSettings()?.typewriterSpeed || 36,
            onFloorEndStateChange: (isEnd) => {
                if (this.mesId !== null) {
                    this.onFloorEndStateChange?.(this.mesId, Boolean(isEnd));
                }
            },
            isTtsEnabled: () => {
                const tts = this.getSettings()?.tts;
                const mode = tts?.generationMode || (tts?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
                return Boolean(tts?.enabled) && mode !== 'manual';
            },
            isLatestFloor: () => window.STGalgameEngine?.isLatestFloor?.(this.mesId) ?? true,
            onReachStart: () => window.STGalgameEngine?.retreatToPrevFloor?.(this.mesId) ?? false,
            onRewindBase: () => window.STGalgameEngine?.rewindFloorBase?.(this.mesId),
            onSkipStateChange: (enabled) => window.STGalgameEngine?.syncSkipState?.(enabled),
        });
    }

    get cues() { return this.controller.cues; }
    get cueIdx() { return this.controller.cueIdx; }
    get streaming() { return this.controller.streaming; }
    get typing() { return this.controller.typing; }
    get autoOn() { return this.controller.autoOn; }

    _ensureDom() {
        if (this.rootEl) return this.rootEl;
        const wrap = document.createElement('div');
        wrap.className = 'stge-stream-box';
        wrap.innerHTML = '<div class="stge-floor-text"></div>';
        wrap.addEventListener('click', (e) => {
            e.stopPropagation();
            this.advance();
        });

        this.rootEl = wrap;
        this.textEl = wrap.querySelector('.stge-floor-text');
        return wrap;
    }

    start(mesId = null) {
        this.active = true;
        this.mesId = mesId;
        this.controller.setCues([], { streaming: true });

        this._ensureDom();
        this.textEl.textContent = '';
        this.controller.emitProgress(false);
    }

    attachToLatestFloor(mesId = null) {
        if (!this.active) return;
        if (mesId !== null && mesId !== undefined) this.mesId = mesId;

        const mesEl = this.mesId !== null
            ? document.querySelector(`#chat .mes[mesid="${this.mesId}"]`)
            : document.querySelector('#chat .mes:not([is_user="true"]):last-of-type');
        if (!mesEl) return;
        if (this.mesId === null) {
            const rawId = mesEl.getAttribute('mesid');
            if (rawId !== null && rawId !== undefined && !Number.isNaN(Number(rawId))) {
                this.mesId = Number(rawId);
            }
        }

        const mesText = mesEl.querySelector('.mes_text');
        if (!mesText) return;

        const root = this._ensureDom();
        const isNewHost = root.parentElement !== mesText;
        if (this._hostMesEl && this._hostMesEl !== mesEl) {
            this._hostMesEl.classList.remove('stge-is-streaming');
        }
        if (!mesEl.classList.contains('stge-is-streaming')) {
            const cs = getComputedStyle(mesText);
            if (cs.fontSize && parseFloat(cs.fontSize) > 0) {
                root.style.setProperty('--stge-stream-font-size', cs.fontSize);
            }
            if (cs.lineHeight && cs.lineHeight !== 'normal') {
                root.style.setProperty('--stge-stream-line-height', cs.lineHeight);
                if (this.textEl) {
                    this.textEl.style.lineHeight = cs.lineHeight;
                    this.textEl.style.minHeight = cs.lineHeight;
                }
            }
            mesEl.classList.add('stge-is-streaming');
        }
        this._hostMesEl = mesEl;
        for (const child of Array.from(mesText.childNodes)) {
            if (child === root) continue;
            if (child.nodeType === Node.ELEMENT_NODE) {
                if (child.dataset.stgeHiddenRaw !== '1') {
                    child.style.display = 'none';
                    child.dataset.stgeHiddenRaw = '1';
                }
            } else if (child.nodeType === Node.TEXT_NODE && child.textContent.trim()) {
                const span = document.createElement('span');
                span.style.display = 'none';
                span.dataset.stgeHiddenRaw = '1';
                span.textContent = child.textContent;
                mesText.replaceChild(span, child);
            }
        }
        if (isNewHost) {
            const cs = getComputedStyle(mesText);
            if (cs.lineHeight && cs.lineHeight !== 'normal' && this.textEl) {
                this.textEl.style.lineHeight = cs.lineHeight;
                this.textEl.style.minHeight = cs.lineHeight;
            }
            mesText.appendChild(root);
        }
        this.controller.emitProgress(!this.controller.typing && this.controller.hasMore());
    }

    appendCues(newCues) {
        if (!this.active) return;
        this.controller.appendCues(newCues);
    }

    finish() {
        this.controller.finishStreaming();
        return this.getHandoffState();
    }

    getHandoffState() {
        if (!this.active || this.controller.cues.length === 0) return null;
        return {
            mesId: this.mesId,
            cueIdx: this.controller.cueIdx,
            autoOn: this.controller.autoOn,
            timestamp: Date.now(),
        };
    }

    teardown() {
        this.controller.stopTimers();
        this.controller.streaming = false;
        if (this._hostMesEl) {
            this._hostMesEl.classList.remove('stge-is-streaming');
            this._hostMesEl = null;
        }
        this.active = false;
        if (this.rootEl && this.rootEl.parentElement) {
            this.rootEl.parentElement.removeChild(this.rootEl);
        }
    }

    advance() {
        if (!this.active) return;
        this.controller.advance(false);
    }

    goPrev() {
        if (!this.active) return;
        this.controller.goPrev();
    }

    jumpToLastBlocking() {
        if (!this.active) return false;
        return this.controller.jumpToLastBlocking();
    }

    resolveChoice(key, label) {
        if (!this.active) return;
        this.controller.resolveChoice?.(key, label);
    }

    replay() {
        if (!this.active) return;
        this.controller.replay();
    }

    onTtsEnded() {
        if (!this.active) return;
        this.controller.onTtsEnded();
    }

    setAuto(enabled) {
        this.controller.setAuto(enabled);
    }

    onCutsceneDone() {
        this.controller.onCutsceneDone?.();
    }

    jumpToBlockingIndex(bIdx) {
        this.controller.jumpToBlockingIndex?.(bIdx);
    }

    setSkip(enabled) {
        this.controller.setSkip?.(enabled);
    }
}
