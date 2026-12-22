/**
 * Multi-character TTS Router with N+1 Silent Preloading Queue.
 * - Maintains `charName -> { provider, voiceId, speed, emotionMap }` bindings (including Narrator & User).
 * - Supports SillyTavern built-in TTS (`/speak` slash command fallback), OpenAI TTS, Fish Audio, and GPT-SoVITS.
 * - Preloads Cue N+1 audio silently into a Blob URL cache while Cue N is playing.
 * - Exposes `onEnded` promise/callback for Auto mode synchronization.
 */
import { getScopedVoiceBindings } from '../core/constants.js';

export class TtsRouter {
    constructor({ getContext, getSettings, saveSettings = null, tavernBridge = null, audioManager = null }) {
        this.getContext = getContext;
        this.getSettings = getSettings;
        this.saveSettings = saveSettings;
        this.tavernBridge = tavernBridge;
        this.audioManager = audioManager;

        this.currentAudio = null;
        this._audioCtx = null;
        this._activeNodes = [];
        this._currentGainNode = null;
        this._currentGainScale = 1.0;
        this.currentPlayingKey = null;
        this.loadingKeys = new Set();
        this._stateListeners = new Set();
        this.preloadCache = new Map();
        this.readyKeys = new Set();
        this.blobUrls = new Set();
        this.blobUrlMap = new Map();
        this.abortController = null;
        this._playToken = 0;
        this.lastError = '';
        this.lastSuperseded = false;
    }

    onStateChange(fn) {
        if (typeof fn !== 'function') return () => {};
        this._stateListeners.add(fn);
        return () => this._stateListeners.delete(fn);
    }

    _emitStateChange() {
        for (const fn of this._stateListeners) {
            try { fn(); } catch { /* ignore */ }
        }
    }

    getCacheKey(cue) {
        if (!cue?.text?.trim()) return '';
        return this._makeCacheKey(cue.speaker || 'Narrator', cue.text, cue.expression);
    }

    isPlayingCue(cue) {
        const key = this.getCacheKey(cue);
        return Boolean(key && this.currentPlayingKey === key);
    }

    _hasSpeakableText(text) {
        const s = String(text || '').trim();
        if (!s) return false;
        return /[\p{L}\p{N}]/u.test(s);
    }

    getKeyState(key) {
        if (!key) return 'idle';
        if (this.currentPlayingKey === key) return 'playing';
        if (this.loadingKeys.has(key)) return 'loading';
        const settings = this.getSettings?.() || {};
        if (this.readyKeys.has(key) || Boolean(settings.tts?.savedAudioMap?.[key])) return 'cached';
        return 'idle';
    }

    getCueState(cue) {
        if (!this._hasSpeakableText(cue?.text)) return 'idle';
        return this.getKeyState(this.getCacheKey(cue));
    }

    getBinding(speaker) {
        const settings = this.getSettings();
        const bindings = getScopedVoiceBindings(settings, this.getContext?.());
        const key = String(speaker || 'Narrator').trim() || 'Narrator';

        const lookup = (candidate) => {
            const c = String(candidate || '').trim();
            if (!c) return null;
            if (bindings[c]) return bindings[c];
            const lower = c.toLowerCase();
            const foundKey = Object.keys(bindings).find(k => k.toLowerCase() === lower);
            return foundKey ? bindings[foundKey] : null;
        };

        const direct = lookup(key);
        if (direct) return direct;

        const povResolved = this.tavernBridge?.resolvePovSpeaker?.(key);
        if (povResolved && povResolved !== key) {
            const povHit = lookup(povResolved);
            if (povHit) return povHit;
        }
        const charResolved = this.tavernBridge?.resolveCharacter?.(key)?.name;
        if (charResolved && charResolved !== key) {
            const charHit = lookup(charResolved);
            if (charHit) return charHit;
        }

        return null;
    }

    _makeCacheKey(speaker, text, expression) {
        return `${speaker || 'Narrator'}::${expression || 'neutral'}::${text}`;
    }

    _getBlobCacheLimit() {
        const raw = Number(this.getSettings?.()?.tts?.blobCacheLimit);
        if (!Number.isFinite(raw) || raw <= 0) return 40;
        return Math.max(5, Math.min(300, Math.round(raw)));
    }

    _touchCacheKey(key) {
        if (!key) return;
        if (this.blobUrlMap.has(key)) {
            const url = this.blobUrlMap.get(key);
            this.blobUrlMap.delete(key);
            this.blobUrlMap.set(key, url);
        }
        if (this.preloadCache.has(key)) {
            const p = this.preloadCache.get(key);
            this.preloadCache.delete(key);
            this.preloadCache.set(key, p);
        }
    }

    _enforceBlobCacheLimit() {
        const limit = this._getBlobCacheLimit();
        if (this.blobUrlMap.size <= limit) return;
        const activeSrc = this.currentAudio?.src || '';
        for (const [key, url] of [...this.blobUrlMap.entries()]) {
            if (this.blobUrlMap.size <= limit) break;
            if (activeSrc && url === activeSrc) continue;
            this.blobUrlMap.delete(key);
            this.blobUrls.delete(url);
            this.readyKeys.delete(key);
            this.preloadCache.delete(key);
            try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        }
    }

    /**
     * Synthesize speech for a cue and return a Blob URL (or null if using st_builtin / disabled).
     */
    _hashKey(str) {
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) {
            h ^= str.charCodeAt(i);
            h = Math.imul(h, 16777619);
        }
        return (h >>> 0).toString(36);
    }

    _persistAudioBlob(cacheKey, blob) {
        const settings = this.getSettings();
        if (!settings.tts?.persistAudio || !this.tavernBridge?.uploadAudioBlob || !blob) return;
        const hash = this._hashKey(cacheKey);
        this.tavernBridge.uploadAudioBlob(blob, hash).then((savedPath) => {
            if (!savedPath) return;
            const cur = this.getSettings();
            cur.tts = cur.tts || {};
            cur.tts.savedAudioMap = cur.tts.savedAudioMap || {};
            const keys = Object.keys(cur.tts.savedAudioMap);
            if (keys.length >= 1000 && !cur.tts.savedAudioMap[cacheKey]) {
                delete cur.tts.savedAudioMap[keys[0]];
            }
            const sep = savedPath.includes('?') ? '&' : '?';
            cur.tts.savedAudioMap[cacheKey] = `${savedPath}${sep}v=${Date.now()}`;
            this.saveSettings?.();
        }).catch((err) => {
            console.warn('[ST-Galgame-Engine] Failed to persist TTS audio:', err?.message || err);
        });
    }

    async _synthesizeToBlobUrl(speaker, text, expression, signal, cacheKey = '', { forceRegenerate = false } = {}) {
        const settings = this.getSettings();
        const tts = settings.tts || {};
        if (!tts.enabled || !this._hasSpeakableText(text)) return null;

        const key = cacheKey || this._makeCacheKey(speaker, text, expression);
        const savedUrl = forceRegenerate ? null : tts.savedAudioMap?.[key];
        if (savedUrl) {
            this.readyKeys.add(key);
            this._touchCacheKey(key);
            return savedUrl;
        }

        const binding = this.getBinding(speaker);
        if (!binding) return null;
        const provider = binding.provider || tts.defaultProvider || 'st_builtin';
        if (provider === 'st_builtin') return null;

        const mappedEmotion = binding.emotionMap?.[expression] || expression || 'neutral';
        const endpoints = tts.endpoints || {};

        let blob = null;

        if (provider === 'openai') {
            const cfg = endpoints.openai || {};
            if (!cfg.url || !cfg.apiKey) return null;
            const res = await fetch(cfg.url, {
                method: 'POST',
                signal,
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${cfg.apiKey}`,
                },
                body: JSON.stringify({
                    model: cfg.model || 'tts-1',
                    voice: binding.voiceId || 'alloy',
                    input: text,
                    speed: Number(binding.speed ?? 1.0),
                    instructions: mappedEmotion ? `Speak with a ${mappedEmotion} tone.` : undefined,
                }),
            });
            if (!res.ok) throw new Error(`OpenAI TTS error ${res.status}`);
            blob = await res.blob();
        } else if (provider === 'fish_audio') {
            const cfg = endpoints.fish_audio || {};
            if (!cfg.url || !cfg.apiKey) return null;
            const res = await fetch(cfg.url, {
                method: 'POST',
                signal,
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${cfg.apiKey}`,
                    model: cfg.model || 'speech-1.6',
                },
                body: JSON.stringify({
                    text,
                    reference_id: binding.voiceId || undefined,
                    format: 'mp3',
                    prosody: { speed: Number(binding.speed ?? 1.0) },
                }),
            });
            if (!res.ok) throw new Error(`Fish Audio TTS error ${res.status}`);
            blob = await res.blob();
        } else if (provider === 'gpt_sovits') {
            const cfg = endpoints.gpt_sovits || {};
            const rawUrl = String(cfg.url || '').trim().replace(/\/+$/, '');
            if (!rawUrl) return null;
            const ttsUrl = /\/tts$/i.test(rawUrl) ? rawUrl : `${rawUrl}/tts`;
            const refPath = String(binding.voiceId || '').trim() || String(cfg.refAudioPath || '').trim();
            if (!refPath) return null;
            const promptText = String(binding.promptText || '').trim() || cfg.promptText || '';
            const promptLang = String(binding.promptLang || '').trim() || cfg.promptLang || 'zh';
            const res = await fetch(ttsUrl, {
                method: 'POST',
                signal,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text,
                    text_lang: cfg.textLang || 'auto',
                    ref_audio_path: refPath,
                    prompt_text: promptText,
                    prompt_lang: promptLang,
                    text_split_method: 'cut0',
                    speed_factor: Number(binding.speed ?? 1.0),
                    cache_dit: 'off',
                    sample_steps: 4,
                    use_cuda_graph: false,
                    emotion: mappedEmotion,
                }),
            });
            if (!res.ok) {
                let detail = '';
                try {
                    const errJson = await res.json();
                    const msg = String(errJson?.message || '').trim();
                    const exc = String(errJson?.Exception || '').trim();
                    detail = exc && (!msg || msg === 'tts failed') ? exc : (exc && msg ? `${msg}: ${exc}` : (msg || exc));
                } catch { /* ignore */ }
                throw new Error(`GPT-SoVITS TTS error ${res.status}${detail ? ': ' + detail : ''}`);
            }
            blob = await res.blob();
        }

        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        const prevUrl = this.blobUrlMap.get(key);
        if (prevUrl && prevUrl !== url && prevUrl !== this.currentAudio?.src) {
            this.blobUrls.delete(prevUrl);
            try { URL.revokeObjectURL(prevUrl); } catch { /* ignore */ }
        }
        this.blobUrlMap.delete(key);
        this.blobUrlMap.set(key, url);
        this.blobUrls.add(url);
        this.readyKeys.add(key);
        this._enforceBlobCacheLimit();
        this._persistAudioBlob(key, blob);
        this._emitStateChange();
        return url;
    }

    isSpeakerConfigured(cueOrSpeaker) {
        const settings = this.getSettings();
        const tts = settings.tts || {};
        if (!tts.enabled) return false;
        const speaker = typeof cueOrSpeaker === 'string' ? cueOrSpeaker : (cueOrSpeaker?.speaker || 'Narrator');
        const binding = this.getBinding(speaker);
        if (!binding) return false;
        if (typeof cueOrSpeaker === 'object' && cueOrSpeaker?.text) {
            const key = this._makeCacheKey(speaker, cueOrSpeaker.text, cueOrSpeaker.expression);
            if (this.readyKeys.has(key) || tts.savedAudioMap?.[key]) return true;
        }
        const provider = binding.provider || tts.defaultProvider || 'st_builtin';
        if (provider === 'st_builtin') return true;
        const endpoints = tts.endpoints || {};
        if (provider === 'gpt_sovits') {
            const cfg = endpoints.gpt_sovits || {};
            const refPath = String(binding.voiceId || '').trim() || String(cfg.refAudioPath || '').trim();
            return Boolean(cfg.url && refPath);
        }
        if (provider === 'openai') {
            const cfg = endpoints.openai || {};
            return Boolean(cfg.url && cfg.apiKey);
        }
        if (provider === 'fish_audio') {
            const cfg = endpoints.fish_audio || {};
            return Boolean(cfg.url && cfg.apiKey);
        }
        return false;
    }

    hasCachedAudio(cue) {
        const settings = this.getSettings();
        if (!settings.tts?.enabled || !cue?.text?.trim()) return false;
        const speaker = cue.speaker || 'Narrator';
        const binding = this.getBinding(speaker);
        if (!binding) return false;
        const provider = binding.provider || settings.tts.defaultProvider || 'st_builtin';
        if (provider === 'st_builtin') return true;
        const key = this._makeCacheKey(speaker, cue.text, cue.expression);
        return this.readyKeys.has(key) || Boolean(settings.tts?.savedAudioMap?.[key]);
    }

    /**
     * Silently preload Cue N+1 in the background.
     */
    preload(cue) {
        const settings = this.getSettings();
        if (!settings.tts?.enabled || !this._hasSpeakableText(cue?.text)) return;

        const speaker = cue.speaker || 'Narrator';
        const binding = this.getBinding(speaker);
        if (!binding) return;
        if ((binding.provider || settings.tts.defaultProvider) === 'st_builtin') return;

        const key = this._makeCacheKey(speaker, cue.text, cue.expression);
        if (this.preloadCache.has(key)) return;

        if (!this.abortController || this.abortController.signal.aborted) {
            this.abortController = new AbortController();
        }
        this.loadingKeys.add(key);
        this._emitStateChange();
        const promise = this._synthesizeToBlobUrl(speaker, cue.text, cue.expression, this.abortController.signal, key)
            .then((url) => {
                if (!url && this.preloadCache.get(key) === promise) {
                    this.preloadCache.delete(key);
                }
                return url;
            })
            .catch((err) => {
                if (err?.name !== 'AbortError') {
                    console.warn('[ST-Galgame-Engine] TTS preload failed:', err?.message || err);
                }
                if (this.preloadCache.get(key) === promise) {
                    this.preloadCache.delete(key);
                }
                return null;
            })
            .finally(() => {
                this.loadingKeys.delete(key);
                this._emitStateChange();
            });
        this.preloadCache.set(key, promise);
    }

    /**
     * Play TTS for the current cue and optionally preload the next speakable cue.
     * @param {object} cue
     * @param {object|null} nextCue
     * @param {() => void} [onEnded]
     * @returns {Promise<boolean>} true if audio playback started
     */
    async speak(cue, nextCue = null, onEnded = null, { forceGenerate = false, forceRegenerate = false, cacheOnly = false } = {}) {
        this.stopCurrentAudio();
        const settings = this.getSettings();
        if (!settings.tts?.enabled) return false;

        const shouldForceGen = Boolean(forceGenerate || forceRegenerate);
        const genMode = settings.tts?.generationMode
            || (settings.tts?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
        if (genMode === 'manual' && !shouldForceGen) return false;

        const onlyCached = Boolean(cacheOnly && !shouldForceGen);
        if (!onlyCached && nextCue && (genMode === 'n_plus_1' || genMode === 'stream_preload')) {
            this.preload(nextCue);
        }
        if (!this._hasSpeakableText(cue?.text)) return false;

        this.lastError = '';
        this.lastSuperseded = false;
        const token = ++this._playToken;
        const speaker = cue.speaker || 'Narrator';
        const binding = this.getBinding(speaker);
        if (!binding) return false;
        const provider = binding.provider || settings.tts.defaultProvider || 'st_builtin';

        if (provider === 'st_builtin') {
            if (onlyCached) return false;
            return this._speakViaTavernBuiltin(speaker, cue.text, onEnded, token);
        }

        const key = this._makeCacheKey(speaker, cue.text, cue.expression);
        const prevPromise = this.preloadCache.get(key);
        let urlPromise = forceRegenerate ? null : prevPromise;
        if (urlPromise) this._touchCacheKey(key);
        if (!urlPromise) {
            if (onlyCached) {
                const savedUrl = settings.tts?.savedAudioMap?.[key];
                if (!savedUrl) return false;
                this.readyKeys.add(key);
                this._touchCacheKey(key);
                urlPromise = Promise.resolve(savedUrl);
            } else {
                if (!this.abortController || this.abortController.signal.aborted) {
                    this.abortController = new AbortController();
                }
                this.lastError = '';
                this.loadingKeys.add(key);
                this._emitStateChange();
                urlPromise = this._synthesizeToBlobUrl(speaker, cue.text, cue.expression, this.abortController.signal, key, { forceRegenerate })
                    .then((url) => {
                        if (url) {
                            this.preloadCache.set(key, Promise.resolve(url));
                        } else if (forceRegenerate && prevPromise) {
                            this.preloadCache.set(key, prevPromise);
                        } else if (!forceRegenerate && this.preloadCache.get(key) === urlPromise) {
                            this.preloadCache.delete(key);
                        }
                        return url;
                    })
                    .catch((err) => {
                        if (err?.name !== 'AbortError') {
                            this.lastError = err?.message || String(err || '');
                            console.warn('[ST-Galgame-Engine] TTS synthesize failed:', this.lastError);
                        }
                        if (forceRegenerate && prevPromise) {
                            this.preloadCache.set(key, prevPromise);
                        } else if (!forceRegenerate && this.preloadCache.get(key) === urlPromise) {
                            this.preloadCache.delete(key);
                        }
                        return null;
                    })
                    .finally(() => {
                        this.loadingKeys.delete(key);
                        this._emitStateChange();
                    });
                if (!forceRegenerate) {
                    this.preloadCache.set(key, urlPromise);
                }
            }
        }

        const blobUrl = await urlPromise;
        if (!blobUrl) return false;
        if (token !== this._playToken) {
            this.lastSuperseded = true;
            return false;
        }

        return new Promise((resolve) => {
            const audio = new Audio(blobUrl);
            this.currentAudio = audio;
            const targetGain = this._getTargetTtsGain();
            this._attachAudioGain(audio, targetGain);

            const finish = () => {
                if (this.currentAudio === audio) {
                    this._cleanupAudioNodes();
                    this.currentAudio = null;
                    this.currentPlayingKey = null;
                    this.audioManager?.setTtsDucking?.(false);
                    this._emitStateChange();
                }
                onEnded?.();
            };
            audio.onended = finish;
            audio.onerror = finish;
            audio.play().then(() => {
                if (this.currentAudio === audio) {
                    this.currentPlayingKey = key;
                    this.audioManager?.setTtsDucking?.(true);
                    this._emitStateChange();
                }
                resolve(true);
            }).catch(() => {
                if (this.currentAudio === audio) {
                    this._cleanupAudioNodes();
                    this.currentAudio = null;
                    this.currentPlayingKey = null;
                    this.audioManager?.setTtsDucking?.(false);
                    this._emitStateChange();
                }
                resolve(false);
            });
        });
    }

    async _speakViaTavernBuiltin(speaker, text, onEnded, token = this._playToken) {
        try {
            const ctx = this.getContext();
            if (typeof ctx.executeSlashCommandsWithOptions === 'function') {
                const safeText = text.replace(/\|/g, ' ');
                const voiceArg = speaker ? `voice="${speaker.replace(/"/g, '')}" ` : '';
                await ctx.executeSlashCommandsWithOptions(`/speak ${voiceArg}${safeText}`);
                if (token !== this._playToken) return false;
                const audioEl = document.getElementById('tts_audio');
                if (!audioEl || audioEl.ended) {
                    onEnded?.();
                    return true;
                }

                let settled = false;
                const attachEndListeners = () => {
                    const done = () => {
                        if (settled) return;
                        settled = true;
                        audioEl.removeEventListener('ended', done);
                        audioEl.removeEventListener('error', done);
                        if (token === this._playToken) onEnded?.();
                    };
                    audioEl.addEventListener('ended', done, { once: true });
                    audioEl.addEventListener('error', done, { once: true });
                };

                if (!audioEl.paused && !audioEl.ended) {
                    attachEndListeners();
                } else {
                    // Built-in /speak may load and start playback asynchronously shortly after command resolves
                    let waitTimer = null;
                    const cleanupWait = () => {
                        if (waitTimer) {
                            clearTimeout(waitTimer);
                            waitTimer = null;
                        }
                        audioEl.removeEventListener('play', onPlay);
                        audioEl.removeEventListener('playing', onPlay);
                        audioEl.removeEventListener('ended', onFinishEarly);
                        audioEl.removeEventListener('error', onFinishEarly);
                    };
                    const onPlay = () => {
                        cleanupWait();
                        if (token !== this._playToken || settled) return;
                        if (audioEl.ended) {
                            settled = true;
                            onEnded?.();
                        } else {
                            attachEndListeners();
                        }
                    };
                    const onFinishEarly = () => {
                        cleanupWait();
                        if (settled) return;
                        settled = true;
                        if (token === this._playToken) onEnded?.();
                    };
                    audioEl.addEventListener('play', onPlay, { once: true });
                    audioEl.addEventListener('playing', onPlay, { once: true });
                    audioEl.addEventListener('ended', onFinishEarly, { once: true });
                    audioEl.addEventListener('error', onFinishEarly, { once: true });
                    waitTimer = setTimeout(() => {
                        cleanupWait();
                        if (token !== this._playToken || settled) return;
                        if (!audioEl.paused && !audioEl.ended) {
                            attachEndListeners();
                        } else {
                            settled = true;
                            onEnded?.();
                        }
                    }, 2000);
                }
                return true;
            }
        } catch (err) {
            console.warn('[ST-Galgame-Engine] Built-in TTS invocation failed:', err);
        }
        return false;
    }

    _getTargetTtsGain() {
        const settings = this.getSettings?.() || {};
        if (settings.audioMuted) return 0;
        const vol = settings.audioVolume || {};
        const master = Number.isFinite(Number(vol.master)) ? Number(vol.master) : 0.85;
        const tts = Number.isFinite(Number(vol.tts)) ? Number(vol.tts) : 0.95;
        return Math.max(0, Math.min(3, master * tts));
    }

    _ensureAudioContext() {
        if (this._audioCtx) return this._audioCtx;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        try {
            this._audioCtx = new AudioCtx();
        } catch {
            this._audioCtx = null;
        }
        return this._audioCtx;
    }

    _cleanupAudioNodes() {
        for (const node of (this._activeNodes || [])) {
            try { node.disconnect(); } catch { /* ignore */ }
        }
        this._activeNodes = [];
        this._currentGainNode = null;
        this._currentGainScale = 1.0;
    }

    _attachAudioGain(audio, targetGain) {
        this._cleanupAudioNodes();
        const ctx = this._ensureAudioContext();
        const settings = this.getSettings?.() || {};
        const voiceEnhance = settings.ttsVoiceEnhance !== false;
        if (ctx) {
            try {
                if (ctx.state === 'suspended') {
                    ctx.resume().catch(() => {});
                }
                const source = ctx.createMediaElementSource(audio);
                if (voiceEnhance) {
                    const highpass = ctx.createBiquadFilter();
                    highpass.type = 'highpass';
                    highpass.frequency.value = 85;
                    highpass.Q.value = 0.7;

                    const presence = ctx.createBiquadFilter();
                    presence.type = 'peaking';
                    presence.frequency.value = 2800;
                    presence.Q.value = 1.0;
                    presence.gain.value = 3.0;

                    const preGain = ctx.createGain();
                    const scale = 1.45;
                    preGain.gain.value = targetGain * scale;

                    const compressor = ctx.createDynamicsCompressor();
                    compressor.threshold.value = -18;
                    compressor.knee.value = 14;
                    compressor.ratio.value = 4.5;
                    compressor.attack.value = 0.005;
                    compressor.release.value = 0.16;

                    const makeupGain = ctx.createGain();
                    makeupGain.gain.value = 1.15;

                    source.connect(highpass);
                    highpass.connect(presence);
                    presence.connect(preGain);
                    preGain.connect(compressor);
                    compressor.connect(makeupGain);
                    makeupGain.connect(ctx.destination);

                    audio.volume = 1;
                    this._activeNodes = [source, highpass, presence, preGain, compressor, makeupGain];
                    this._currentGainNode = preGain;
                    this._currentGainScale = scale;
                    return;
                }
                const gainNode = ctx.createGain();
                gainNode.gain.value = targetGain;
                source.connect(gainNode);
                gainNode.connect(ctx.destination);
                audio.volume = 1;
                this._activeNodes = [source, gainNode];
                this._currentGainNode = gainNode;
                this._currentGainScale = 1.0;
                return;
            } catch {
                this._cleanupAudioNodes();
            }
        }
        audio.volume = Math.max(0, Math.min(1, targetGain));
    }

    applyVolume() {
        const targetGain = this._getTargetTtsGain();
        if (this._currentGainNode && this._audioCtx) {
            const scaled = targetGain * (this._currentGainScale || 1.0);
            try {
                this._currentGainNode.gain.setTargetAtTime(scaled, this._audioCtx.currentTime, 0.03);
                return;
            } catch {
                try {
                    this._currentGainNode.gain.value = scaled;
                    return;
                } catch { /* ignore */ }
            }
        }
        if (this.currentAudio) {
            this.currentAudio.volume = Math.max(0, Math.min(1, targetGain));
        }
    }

    stopCurrentAudio() {
        const wasPlaying = Boolean(this.currentAudio || this.currentPlayingKey);
        this._playToken++;
        this._cleanupAudioNodes();
        this.currentPlayingKey = null;
        if (this.currentAudio) {
            try {
                this.currentAudio.onended = null;
                this.currentAudio.onerror = null;
                this.currentAudio.pause();
                this.currentAudio.currentTime = 0;
            } catch { /* ignore */ }
            this.currentAudio = null;
        }
        this.audioManager?.setTtsDucking?.(false);
        if (wasPlaying) this._emitStateChange();
    }

    /**
     * Abort all pending preload requests and release cached Blob URLs
     * (called on MESSAGE_SWIPED, MESSAGE_EDITED, CHAT_CHANGED).
     */
    abortAll() {
        this.stopCurrentAudio();
        if (this.abortController) {
            try { this.abortController.abort(); } catch { /* ignore */ }
            this.abortController = null;
        }
        this.preloadCache.clear();
        this.readyKeys.clear();
        for (const url of this.blobUrls) {
            try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        }
        this.blobUrls.clear();
        this.blobUrlMap.clear();
    }
}