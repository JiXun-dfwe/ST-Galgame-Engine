import { getRequestHeaders } from '../core/st-context.js';
import { getProxyBase, resolveProxyUrl } from '../core/proxy-config.js';
/**
 * 3-Track Web Audio API Manager (BGM + Ambience + SFX).
 * - BGM: looping track with 1.5s linear/exponential crossfade; identical tag does not restart.
 * - Ambience: independent looping ambient bed with smooth fade-in/fade-out.
 * - SFX: one-shot sound effects that never interrupt BGM or Ambience.
 * - Auto-unlocks AudioContext on the user's first click/keydown gesture.
 * - Supports tag-pool mapping (multiple tracks per tag with non-repeating random rotation).
 */
import { getScopedAudioPools } from '../core/constants.js';
import { fuzzyMatchTag, hasExactTagAlias } from '../core/tag-matcher.js';
import { logDebug } from '../core/utils.js';

const BUILTIN_SYNTH_LOOP_PERIODS = Object.freeze({
    tick: 1000,
    heartbeat: 850,
    beep: 1100,
    footsteps: 900,
    tinnitus: 2200,
});

export class AudioManager {
    constructor({ getSettings, getContext = null }) {
        this.getSettings = getSettings;
        this.getContext = getContext;
        this.ctx = null;
        this.masterGain = null;
        this.bgmBusGain = null;
        this.bgmFilterNode = null;
        this.bgmDuckGain = null;
        this.ttsDuckGain = null;
        this.ambBusGain = null;
        this.sfxBusGain = null;
        this.currentBgmFilter = 'off';
        this._bgmDuckVolume = 1.0;
        this._ttsDuckActive = false;
        this._ttsDuckVolume = 1.0;
        this.currentSfxLoopTag = null;
        this._sfxLoopNode = null;
        this._sfxLoopInterval = null;
        this._pendingSfxLoopTag = null;
        this._noiseBuffer = null;

        this.currentBgmTag = null;
        this.currentBgmNode = null; // { audio, source, gain }
        this.currentAmbTag = null;
        this.currentAmbNode = null; // { audio, source, gain }

        this._lastPoolPick = new Map(); // "bgm:tag" -> url
        this._pendingBgmTag = null;
        this._pendingAmbTag = null;
        this._unlocked = false;
        this._sfxBufferCache = new Map(); // url -> Promise<AudioBuffer|null>
        this._missingTagCache = new Set();
        this._lastBlipAt = 0;
        this._remoteResolveCache = new Map();
        this._resolvedMetaMap = new Map();
        this._remoteInFlight = new Map();
        try { localStorage.removeItem('stge_remote_audio_cache_v1'); } catch {}
    }

    clearRemoteCache(channel = null, tag = null) {
        const ch = channel ? (String(channel).toLowerCase() === 'sfx_loop' ? 'sfx' : String(channel).toLowerCase()) : '';
        const cleanTag = tag ? String(tag).trim().toLowerCase() : '';
        if (!ch && !cleanTag) {
            this._remoteResolveCache.clear();
            this._resolvedMetaMap.clear();
            return;
        }
        for (const key of Array.from(this._remoteResolveCache.keys())) {
            const parts = key.split(':');
            const keyCh = parts[1] || '';
            const keyTag = parts.slice(3).join(':');
            if ((!ch || keyCh === ch) && (!cleanTag || keyTag === cleanTag)) this._remoteResolveCache.delete(key);
        }
        for (const key of Array.from(this._resolvedMetaMap.keys())) {
            const idx = key.indexOf(':');
            const keyCh = idx >= 0 ? key.slice(0, idx) : '';
            const keyTag = idx >= 0 ? key.slice(idx + 1) : '';
            if ((!ch || keyCh === ch) && (!cleanTag || keyTag === cleanTag)) this._resolvedMetaMap.delete(key);
        }
    }

    _invalidateRemoteCache(channel, tag, { loop = false, failedUrl = null } = {}) {
        const ch = String(channel || '').toLowerCase() === 'sfx_loop' ? 'sfx' : String(channel || '').toLowerCase();
        const clean = String(tag || '').trim();
        if (!ch || !clean) return;
        const mode = this._getAudioSourceMode(ch);
        if (mode !== 'netease' && mode !== 'freesound') return;
        const sub = loop ? 'loop' : 'oneshot';
        const cacheKey = `${mode}:${ch}:${sub}:${clean.toLowerCase()}`;
        const cur = this._remoteResolveCache.get(cacheKey);
        if (failedUrl && cur && cur !== failedUrl) return;
        this._remoteResolveCache.delete(cacheKey);
        if (failedUrl) this._sfxBufferCache.delete(failedUrl);
        this._resolvedMetaMap.delete(`${ch}:${clean.toLowerCase()}`);
    }

    _ensureContext() {
        if (this.ctx) return this.ctx;
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;

        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.bgmBusGain = this.ctx.createGain();
        this.ambBusGain = this.ctx.createGain();
        this.sfxBusGain = this.ctx.createGain();

        this.bgmFilterNode = this.ctx.createBiquadFilter();
        this.bgmFilterNode.type = 'lowpass';
        this.bgmFilterNode.frequency.value = 22000;
        this.bgmFilterNode.Q.value = 0.7;
        this.bgmDuckGain = this.ctx.createGain();
        this.bgmDuckGain.gain.value = this._bgmDuckVolume;
        this.ttsDuckGain = this.ctx.createGain();
        this.ttsDuckGain.gain.value = this._ttsDuckVolume;
        this.bgmBusGain.connect(this.bgmFilterNode);
        this.bgmFilterNode.connect(this.bgmDuckGain);
        this.bgmDuckGain.connect(this.ttsDuckGain);
        this.ambBusGain.connect(this.ttsDuckGain);
        this.ttsDuckGain.connect(this.masterGain);
        this.sfxBusGain.connect(this.masterGain);
        this.masterGain.connect(this.ctx.destination);

        this.applyVolumes();
        return this.ctx;
    }

    /**
     * Call inside any user click / keydown gesture to unlock Web Audio.
     */
    async unlock() {
        const ctx = this._ensureContext();
        if (!ctx) return;
        if (ctx.state === 'suspended') {
            try { await ctx.resume(); } catch { return; }
        }
        if (ctx.state === 'running') {
            this._unlocked = true;
            if (this._pendingBgmTag) {
                const tag = this._pendingBgmTag;
                this._pendingBgmTag = null;
                this.playBgm(tag);
            }
            if (this._pendingAmbTag) {
                const tag = this._pendingAmbTag;
                this._pendingAmbTag = null;
                this.playAmbience(tag);
            }
            if (this._pendingSfxLoopTag) {
                const tag = this._pendingSfxLoopTag;
                this._pendingSfxLoopTag = null;
                this.playSfxLoop(tag);
            }
        }
    }

    applyVolumes() {
        if (!this.ctx) return;
        const settings = this.getSettings();
        const v = settings.audioVolume || {};
        const muted = Boolean(settings.audioMuted);
        const now = this.ctx.currentTime;

        this.masterGain.gain.setTargetAtTime(muted ? 0 : (v.master ?? 0.85), now, 0.05);
        this.bgmBusGain.gain.setTargetAtTime(v.bgm ?? 0.45, now, 0.05);
        this.ambBusGain.gain.setTargetAtTime(v.amb ?? 0.35, now, 0.05);
        this.sfxBusGain.gain.setTargetAtTime(v.sfx ?? 0.8, now, 0.05);
        if (this.currentBgmNode?.isFallback && this.currentBgmNode.audio) {
            this.currentBgmNode.audio.volume = this._getFallbackVolume('bgm');
        }
        this.setTtsDucking(this._ttsDuckActive);
        if (this.currentAmbNode?.isFallback && this.currentAmbNode.audio) {
            this.currentAmbNode.audio.volume = this._getFallbackVolume('amb');
        }
    }

    _pickFromPool(channel, tag) {
        if (!tag) return null;
        if (/^(https?:|\/|data:audio)/i.test(tag)) return tag;
        const pools = getScopedAudioPools(this.getSettings(), this.getContext?.());
        const poolMap = pools?.[channel] || {};
        const cleanTag = String(tag).trim();
        const keys = Object.keys(poolMap);
        let key = keys.find(k => hasExactTagAlias(cleanTag, k));
        if (!key && channel !== 'bgm' && this.getSettings?.()?.fuzzyTagMatch !== false && keys.length > 0) {
            const hit = fuzzyMatchTag(cleanTag, keys, { threshold: 0.48 });
            if (hit) key = hit.key;
        }
        const raw = key ? poolMap[key] : null;
        const urls = Array.isArray(raw) ? raw.filter(Boolean) : (typeof raw === 'string' && raw.trim() ? [raw.trim()] : []);
        if (urls.length === 0) return null;
        if (urls.length === 1) return urls[0];

        const cacheKey = `${channel}:${tag.toLowerCase()}`;
        const prev = this._lastPoolPick.get(cacheKey);
        const candidates = urls.filter(u => u !== prev);
        const picked = candidates[Math.floor(Math.random() * candidates.length)] || urls[0];
        this._lastPoolPick.set(cacheKey, picked);
        return picked;
    }

    _getAudioSourceMode(channel) {
        const s = this.getSettings();
        const per = s?.audioSourceModes?.[channel];
        if (per) return per;
        if (channel === 'bgm' || channel === 'amb') {
            return s?.audioSourceMode || 'pool';
        }
        return 'pool';
    }

    _isRemoteMode(channel) {
        const mode = this._getAudioSourceMode(channel);
        return mode === 'netease' || mode === 'freesound';
    }

    async _resolveAudioUrl(channel, tag, { loop = false, forceRefresh = false } = {}) {
        const clean = String(tag || '').trim();
        if (!clean || clean.toLowerCase() === 'stop') return null;
        if (/^(https?:|\/|data:audio)/i.test(clean)) return clean;

        const poolUrl = this._pickFromPool(channel, clean);
        if (poolUrl) return poolUrl;

        const mode = this._getAudioSourceMode(channel);
        if (mode === 'netease' || mode === 'freesound') {
            const sub = loop ? 'loop' : 'oneshot';
            const cacheKey = `${mode}:${channel}:${sub}:${clean.toLowerCase()}`;
            if (!forceRefresh && this._remoteResolveCache.has(cacheKey)) {
                return this._remoteResolveCache.get(cacheKey);
            }
            if (this._remoteInFlight.has(cacheKey)) {
                return this._remoteInFlight.get(cacheKey);
            }
            const task = (async () => {
                try {
                    let data = null;
                    if (mode === 'netease') {
                        const resolver = window.NeteaseBgmProxy?.resolveBgm;
                        data = resolver
                            ? await resolver(clean)
                            : await fetch(`${getProxyBase('audio')}/netease/resolve?q=${encodeURIComponent(clean)}`).then(r => (r.ok ? r.json() : null));
                    } else if (mode === 'freesound') {
                        const fsKey = String(this.getSettings()?.freesoundApiKey || '').trim();
                        data = await fetch(`${getProxyBase('audio')}/sfx/resolve?q=${encodeURIComponent(clean)}&mode=${sub}${fsKey ? '&token=' + encodeURIComponent(fsKey) : ''}`).then(r => (r.ok ? r.json() : null));
                    }
                    if (data?.ok && data.streamUrl) {
                        const meta = {
                            provider: mode,
                            id: String(data.id || ''),
                            name: data.name || clean,
                            artist: data.artist || '',
                            duration: Number(data.duration || (data.durationMs ? data.durationMs / 1000 : 0)),
                            ext: data.ext || 'mp3',
                            previewUrl: data.previewUrl || '',
                            streamUrl: data.streamUrl,
                        };
                        this._remoteResolveCache.set(cacheKey, data.streamUrl);
                        this._resolvedMetaMap.set(`${channel}:${clean.toLowerCase()}`, meta);
                        return data.streamUrl;
                    }
                } catch {
                    // ignore proxy error and fall back to pool
                }
                const poolFallback = this._pickFromPool(channel, clean);
                if (poolFallback) return poolFallback;
                return null;
            })().finally(() => {
                this._remoteInFlight.delete(cacheKey);
            });
            this._remoteInFlight.set(cacheKey, task);
            return task;
        }

        return this._pickFromPool(channel, clean);
    }

    getResolvedAudioMeta(channel, tag) {
        const ch = String(channel || '').toLowerCase() === 'sfx_loop' ? 'sfx' : String(channel || '').toLowerCase();
        const clean = String(tag || '').trim().toLowerCase();
        if (!ch || !clean) return null;
        return this._resolvedMetaMap.get(`${ch}:${clean}`) || null;
    }

    _metaMatchesAudioUrl(meta, url) {
        if (!meta) return false;
        const cleanUrl = String(url || '').trim();
        if (!cleanUrl) return true;
        const extractId = (u) => {
            const m = String(u || '').match(/(?:\/api\/plugins\/(?:stge-proxy\/audio|audio-proxy)|\/audio)\/(netease|sfx|freesound)\/(?:stream|favorite|favorites|file|play)\/(\d+)/i);
            return m ? `${m[1].toLowerCase() === 'netease' ? 'netease' : 'freesound'}:${m[2]}` : '';
        };
        const urlId = extractId(cleanUrl);
        const metaId = (meta.id && (meta.provider === 'netease' || meta.provider === 'freesound'))
            ? `${meta.provider}:${String(meta.id).replace(/[^\d]/g, '')}`
            : (extractId(meta.favoriteUrl) || extractId(meta.streamUrl));
        if (urlId && metaId) return urlId === metaId;
        const normPath = (u) => {
            try { return decodeURIComponent(new URL(u, 'http://local').pathname); } catch { return String(u || '').split('?')[0]; }
        };
        const uPath = normPath(cleanUrl);
        const mPaths = [meta.favoriteUrl, meta.streamUrl].filter(Boolean).map(normPath);
        if (mPaths.length) return mPaths.includes(uPath);
        return true;
    }

    getCurrentState() {
        const bgmTag = this.currentBgmTag || this._pendingBgmTag || '';
        const ambTag = this.currentAmbTag || this._pendingAmbTag || '';
        const bgmUrl = this.currentBgmNode?.favoritedUrl || this.currentBgmNode?.audio?.src || '';
        const ambUrl = this.currentAmbNode?.favoritedUrl || this.currentAmbNode?.audio?.src || '';
        const rawBgmMeta = this.currentBgmNode?.trackMeta || (bgmTag ? this.getResolvedAudioMeta('bgm', bgmTag) : null);
        const rawAmbMeta = this.currentAmbNode?.trackMeta || (ambTag ? this.getResolvedAudioMeta('amb', ambTag) : null);
        return {
            bgmTag,
            bgmPlaying: Boolean(this.currentBgmNode && !this.currentBgmNode.audio?.paused),
            bgmPending: Boolean(!this.currentBgmNode && this._pendingBgmTag),
            bgmUrl,
            bgmMeta: this._metaMatchesAudioUrl(rawBgmMeta, bgmUrl) ? rawBgmMeta : null,
            bgmLastStopped: this._lastStoppedBgm || null,
            ambTag,
            ambPlaying: Boolean(this.currentAmbNode && !this.currentAmbNode.audio?.paused),
            ambPending: Boolean(!this.currentAmbNode && this._pendingAmbTag),
            ambUrl,
            ambMeta: this._metaMatchesAudioUrl(rawAmbMeta, ambUrl) ? rawAmbMeta : null,
            ambLastStopped: this._lastStoppedAmb || null,
        };
    }

    resumeLastTrack(channel) {
        const ch = String(channel || '').toLowerCase() === 'amb' ? 'amb' : 'bgm';
        this.unlock?.();
        if (ch === 'bgm') {
            if (this._pendingBgmTag) {
                const tag = this._pendingBgmTag;
                this._pendingBgmTag = null;
                this.playBgm(tag, 0.5);
                return true;
            }
            const last = this._lastStoppedBgm;
            if (!last) return false;
            if (last.tag && this._pickFromPool('bgm', last.tag)) { this.playBgm(last.tag, 0.5); return true; }
            if (last.url) return this.applyManualTrack('bgm', last.tag || last.url, { url: last.url, meta: last.meta || null });
            if (last.tag) { this.playBgm(last.tag, 0.5); return true; }
            return false;
        }
        if (this._pendingAmbTag) {
            const tag = this._pendingAmbTag;
            this._pendingAmbTag = null;
            this.playAmbience(tag, 0.5);
            return true;
        }
        const last = this._lastStoppedAmb;
        if (!last) return false;
        if (last.tag && this._pickFromPool('amb', last.tag)) { this.playAmbience(last.tag, 0.5); return true; }
        if (last.url) return this.applyManualTrack('amb', last.tag || last.url, { url: last.url, meta: last.meta || null });
        if (last.tag) { this.playAmbience(last.tag, 0.5); return true; }
        return false;
    }

    applyManualTrack(channel, tag, { url, meta = null } = {}) {
        const ch = String(channel || '').toLowerCase() === 'amb' ? 'amb' : 'bgm';
        const cleanUrl = String(url || '').trim();
        const cleanTag = String(tag || '').trim() || cleanUrl;
        if (!cleanUrl) return false;

        // Manual replacement only updates the active node; never pollutes remote cache.

        const ctx = this._ensureContext();
        if (ctx && ctx.state === 'suspended') {
            ctx.resume?.().catch(() => {});
        }
        if (ch === 'bgm') {
            if (this.currentBgmNode) {
                this._fadeOutAndStop(this.currentBgmNode, 0.4);
                this.currentBgmNode = null;
            }
            this._pendingBgmTag = null;
            this.currentBgmTag = cleanTag;
            this.currentBgmNode = this._createLoopTrack(cleanUrl, this.bgmBusGain, 'bgm', 0.6);
            if (this.currentBgmNode && meta) this.currentBgmNode.trackMeta = meta;
        } else {
            if (this.currentAmbNode) {
                this._fadeOutAndStop(this.currentAmbNode, 0.4);
                this.currentAmbNode = null;
            }
            this._pendingAmbTag = null;
            this.currentAmbTag = cleanTag;
            this.currentAmbNode = this._createLoopTrack(cleanUrl, this.ambBusGain, 'amb', 0.6);
            if (this.currentAmbNode && meta) this.currentAmbNode.trackMeta = meta;
        }
        return true;
    }

        async refreshAudioTag(channel, tag, { loop = false } = {}) {
        const ch = String(channel || '').toLowerCase() === 'sfx_loop' ? 'sfx' : String(channel || '').toLowerCase();
        const clean = String(tag || '').trim();
        if (!clean) return null;
        const mode = this._getAudioSourceMode(ch);
        if (mode !== 'netease' && mode !== 'freesound') return null;
        const prevMeta = this.getResolvedAudioMeta(ch, clean);
        const exclude = prevMeta?.id ? `&exclude=${encodeURIComponent(prevMeta.id)}` : '';
        const sub = loop ? 'loop' : 'oneshot';
        const apiBase = `${getProxyBase('audio')}/${mode === 'netease' ? 'netease' : 'sfx'}`;
        const fsKey = String(this.getSettings()?.freesoundApiKey || '').trim();
        const extra = mode === 'freesound' ? `&mode=${sub}${fsKey ? '&token=' + encodeURIComponent(fsKey) : ''}` : '';
        const resp = await fetch(`${apiBase}/resolve?q=${encodeURIComponent(clean)}&refresh=1${extra}${exclude}`);
        if (!resp.ok) return null;
        const data = await resp.json();
        if (!data?.ok || !data.streamUrl) return null;
        const cacheKey = `${mode}:${ch}:${sub}:${clean.toLowerCase()}`;
        this._remoteResolveCache.set(cacheKey, data.streamUrl);
        const meta = {
            provider: mode,
            id: String(data.id || ''),
            name: data.name || clean,
            artist: data.artist || '',
            duration: Number(data.duration || (data.durationMs ? data.durationMs / 1000 : 0)),
            ext: data.ext || 'mp3',
            previewUrl: data.previewUrl || '',
            streamUrl: data.streamUrl,
        };
        this._resolvedMetaMap.set(`${ch}:${clean.toLowerCase()}`, meta);
        if (ch === 'sfx') this._getSfxBuffer(data.streamUrl).catch(() => {});
        return meta;
    }

    async favoriteAudioItem({ provider, id, previewUrl = '', ext = 'mp3', name = '', artist = '' }) {
        const cleanId = String(id || '').replace(/[^\d]/g, '');
        if (!cleanId) return null;
        const apiBase = `${getProxyBase('audio')}/${provider === 'netease' ? 'netease' : 'sfx'}`;
        const resp = await fetch(`${apiBase}/favorite`, {
            method: 'POST',
            headers: getRequestHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ id: cleanId, previewUrl, ext, name: String(name || '').trim(), artist: String(artist || '').trim() }),
        });
        if (!resp.ok) return null;
        const data = await resp.json();
        return data?.ok ? data : null;
    }

    syncFavoritedTrackUrl(channel, tag, favoriteUrl, meta = null) {
        const ch = String(channel || '').toLowerCase() === 'amb' ? 'amb' : 'bgm';
        const cleanUrl = String(favoriteUrl || '').trim();
        const cleanTag = String(tag || '').trim();
        if (!cleanUrl) return;
        const tagKey = cleanTag ? `${ch}:${cleanTag.toLowerCase()}` : '';
        const prevMeta = (tagKey ? this._resolvedMetaMap.get(tagKey) : null) || meta || null;
        const nextMeta = prevMeta
            ? { ...prevMeta, streamUrl: cleanUrl, favoriteUrl: cleanUrl }
            : { provider: 'pool', name: cleanTag || cleanUrl, streamUrl: cleanUrl, favoriteUrl: cleanUrl };
        if (cleanTag) this.clearRemoteCache(ch, cleanTag);
        if (ch === 'bgm') {
            if (this.currentBgmNode) {
                this.currentBgmNode.favoritedUrl = cleanUrl;
                this.currentBgmNode.trackMeta = nextMeta;
            }
            if (this._lastStoppedBgm && (!cleanTag || String(this._lastStoppedBgm.tag || '').toLowerCase() === cleanTag.toLowerCase())) {
                this._lastStoppedBgm = { ...this._lastStoppedBgm, url: cleanUrl, meta: nextMeta };
            }
        } else {
            if (this.currentAmbNode) {
                this.currentAmbNode.favoritedUrl = cleanUrl;
                this.currentAmbNode.trackMeta = nextMeta;
            }
            if (this._lastStoppedAmb && (!cleanTag || String(this._lastStoppedAmb.tag || '').toLowerCase() === cleanTag.toLowerCase())) {
                this._lastStoppedAmb = { ...this._lastStoppedAmb, url: cleanUrl, meta: nextMeta };
            }
        }
    }

    prefetchAudio(channel, tag) {
        const rawCh = String(channel || '').trim().toLowerCase();
        const loop = rawCh === 'sfx_loop';
        const ch = loop ? 'sfx' : rawCh;
        if (ch !== 'bgm' && ch !== 'amb' && ch !== 'sfx') return;
        const clean = String(tag || '').trim();
        if (!clean || /^(off|stop|none|clear|关闭|停止|无)$/i.test(clean)) return;

        if (ch === 'sfx') {
            const directOrPool = this._pickFromPool('sfx', clean);
            if (directOrPool) {
                this._getSfxBuffer(directOrPool).catch(() => {});
                return;
            }
            if (this._isRemoteMode('sfx')) {
                this._resolveAudioUrl('sfx', clean, { loop }).then((resolvedUrl) => {
                    if (resolvedUrl) this._getSfxBuffer(resolvedUrl).catch(() => {});
                }).catch(() => {});
            }
            return;
        }

        if (this._pickFromPool(ch, clean)) return;
        if (this._isRemoteMode(ch)) {
            this._resolveAudioUrl(ch, clean).catch(() => {});
        }
    }

    _getFallbackVolume(channel) {
        const s = this.getSettings();
        if (s.audioMuted) return 0;
        const v = s.audioVolume || {};
        const bgmDuck = channel === 'bgm' ? this._bgmDuckVolume : 1;
        const ttsDuck = (channel === 'bgm' || channel === 'amb') ? this._ttsDuckVolume : 1;
        return Math.max(0, Math.min(1, (v.master ?? 0.85) * (v[channel] ?? 0.5) * bgmDuck * ttsDuck));
    }

    setTtsDucking(active) {
        this._ttsDuckActive = Boolean(active);
        const s = this.getSettings?.() || {};
        const enabled = s.audioDuckingEnabled !== false;
        const rawLevel = Number(s.audioDuckingLevel);
        const duckLevel = Number.isFinite(rawLevel) ? Math.max(0.05, Math.min(1, rawLevel)) : 0.3;
        const target = (this._ttsDuckActive && enabled) ? duckLevel : 1.0;
        this._ttsDuckVolume = target;
        const tau = target < 1 ? 0.05 : 0.2;
        if (this.ctx && this.ttsDuckGain) {
            this.ttsDuckGain.gain.setTargetAtTime(target, this.ctx.currentTime, tau);
        }
        if (this.currentBgmNode?.isFallback && this.currentBgmNode.audio) {
            this.currentBgmNode.audio.volume = this._getFallbackVolume('bgm');
        }
        if (this.currentAmbNode?.isFallback && this.currentAmbNode.audio) {
            this.currentAmbNode.audio.volume = this._getFallbackVolume('amb');
        }
    }

    _createLoopTrack(url, busGain, channel, fadeSeconds = 1.5, onFatalError = null) {
        const ctx = this._ensureContext();
        const audio = new Audio();
        audio.crossOrigin = 'anonymous';
        audio.loop = true;
        audio.src = resolveProxyUrl(url);

        const source = ctx.createMediaElementSource(audio);
        const gain = ctx.createGain();
        const now = ctx.currentTime;
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(1.0, now + fadeSeconds);

        source.connect(gain);
        gain.connect(busGain);

        const node = { audio, source, gain, channel, isFallback: false, failed: false, stopped: false, cleanup: null };
        const triggerFatal = () => {
            if (node.stopped || node.failed) return;
            node.failed = true;
            onFatalError?.();
        };
        const fallbackNoCors = () => {
            if (node.stopped || node.isFallback) return;
            node.isFallback = true;
            audio.removeEventListener('error', fallbackNoCors);
            try { audio.pause(); audio.removeAttribute('src'); audio.load(); source.disconnect(); gain.disconnect(); } catch { /* ignore */ }
            const plain = new Audio();
            plain.loop = true;
            plain.src = resolveProxyUrl(url);
            plain.volume = this._getFallbackVolume(channel);
            node.audio = plain;
            node.source = null;
            node.gain = null;
            plain.addEventListener('error', triggerFatal, { once: true });
            plain.play().catch((err) => {
                if (node.stopped) return;
                if (err?.name === 'NotSupportedError') triggerFatal();
                else console.warn('[ST-Galgame-Engine] Fallback audio play blocked:', url, err?.message || err);
            });
        };
        node.cleanup = () => {
            audio.removeEventListener('error', fallbackNoCors);
            if (node.audio && node.audio !== audio) {
                node.audio.removeEventListener('error', triggerFatal);
            }
        };

        audio.addEventListener('error', fallbackNoCors, { once: true });
        audio.play().catch((err) => {
            if (node.stopped) return;
            if (err?.name === 'NotSupportedError' || String(err?.message || '').toLowerCase().includes('cors')) {
                fallbackNoCors();
            } else {
                console.warn('[ST-Galgame-Engine] Audio play deferred/blocked:', url, err?.message || err);
            }
        });
        return node;
    }

    _disposeAudioElement(el) {
        if (!el) return;
        try {
            el.pause();
            el.removeAttribute('src');
            el.load();
        } catch { /* ignore */ }
    }

    _fadeOutAndStop(node, fadeSeconds = 1.5) {
        if (!node) return;
        node.stopped = true;
        try { node.cleanup?.(); } catch { /* ignore */ }
        if (node.isFallback || !node.gain || !this.ctx || fadeSeconds <= 0) {
            this._disposeAudioElement(node.audio);
            try { node.source?.disconnect(); node.gain?.disconnect(); } catch { /* ignore */ }
            return;
        }
        const now = this.ctx.currentTime;
        try {
            node.gain.gain.cancelScheduledValues(now);
            node.gain.gain.setValueAtTime(Math.max(0.0001, node.gain.gain.value), now);
            node.gain.gain.linearRampToValueAtTime(0.0001, now + fadeSeconds);
        } catch { /* ignore */ }
        setTimeout(() => {
            this._disposeAudioElement(node.audio);
            try {
                node.source?.disconnect();
                node.gain?.disconnect();
            } catch { /* ignore */ }
        }, Math.round(fadeSeconds * 1000) + 120);
    }

    playBgm(tag, crossfadeSeconds = 1.5) {
        const cleanTag = (tag || '').trim();
        if (!cleanTag || cleanTag.toLowerCase() === 'stop') {
            this.stopBgm(crossfadeSeconds);
            return;
        }
        // Same tag does not restart
        if (this.currentBgmTag && this.currentBgmTag.toLowerCase() === cleanTag.toLowerCase() && this.currentBgmNode) {
            return;
        }

        const ctx = this._ensureContext();
        if (!ctx || ctx.state === 'suspended') {
            this._pendingBgmTag = cleanTag;
            return;
        }

        const url = this._pickFromPool('bgm', cleanTag);
        if (this.currentBgmNode) {
            this._fadeOutAndStop(this.currentBgmNode, crossfadeSeconds);
            this.currentBgmNode = null;
        }
        this.currentBgmTag = cleanTag;
        if (url) {
            this.currentBgmNode = this._createLoopTrack(url, this.bgmBusGain, 'bgm', crossfadeSeconds);
            return true;
        }
        if (!this._isRemoteMode('bgm')) return false;
        const startRemoteBgm = (resolvedUrl, allowRetry) => {
            if (!resolvedUrl) return;
            if (!this.currentBgmTag || this.currentBgmTag.toLowerCase() !== cleanTag.toLowerCase()) return;
            if (this.currentBgmNode) this._fadeOutAndStop(this.currentBgmNode, 0.4);
            this.currentBgmNode = this._createLoopTrack(resolvedUrl, this.bgmBusGain, 'bgm', crossfadeSeconds, allowRetry ? () => {
                if (!this.currentBgmTag || this.currentBgmTag.toLowerCase() !== cleanTag.toLowerCase()) return;
                this._invalidateRemoteCache('bgm', cleanTag, { failedUrl: resolvedUrl });
                this._resolveAudioUrl('bgm', cleanTag, { forceRefresh: true }).then((freshUrl) => {
                    startRemoteBgm(freshUrl, false);
                }).catch(() => {});
            } : null);
        };
        this._resolveAudioUrl('bgm', cleanTag).then((resolvedUrl) => startRemoteBgm(resolvedUrl, true));
        return true;
    }

    stopBgm(fadeSeconds = 1.5) {
        const prevTag = this.currentBgmTag || this._pendingBgmTag || '';
        const prevUrl = this.currentBgmNode?.favoritedUrl || this.currentBgmNode?.audio?.src || '';
        if (prevTag || prevUrl) {
            this._lastStoppedBgm = {
                tag: prevTag,
                url: prevUrl,
                meta: this.currentBgmNode?.trackMeta || (prevTag ? this.getResolvedAudioMeta('bgm', prevTag) : null),
            };
        }
        this._pendingBgmTag = null;
        this.currentBgmTag = null;
        if (typeof window.TavernHelper?.pauseAudio === 'function') {
            try { window.TavernHelper.pauseAudio('bgm'); } catch {}
        }
        if (this.currentBgmNode) {
            this._fadeOutAndStop(this.currentBgmNode, fadeSeconds);
            this.currentBgmNode = null;
        }
    }

    playAmbience(tag, fadeSeconds = 1.2) {
        const cleanTag = (tag || '').trim();
        if (!cleanTag || cleanTag.toLowerCase() === 'stop') {
            this.stopAmbience(fadeSeconds);
            return;
        }
        if (this.currentAmbTag && this.currentAmbTag.toLowerCase() === cleanTag.toLowerCase() && this.currentAmbNode) {
            return;
        }

        const ctx = this._ensureContext();
        if (!ctx || ctx.state === 'suspended') {
            this._pendingAmbTag = cleanTag;
            return;
        }

        const url = this._pickFromPool('amb', cleanTag);
        if (this.currentAmbNode) {
            this._fadeOutAndStop(this.currentAmbNode, fadeSeconds);
            this.currentAmbNode = null;
        }
        this.currentAmbTag = cleanTag;
        if (url) {
            this.currentAmbNode = this._createLoopTrack(url, this.ambBusGain, 'amb', fadeSeconds);
            return true;
        }
        if (!this._isRemoteMode('amb')) return false;
        const startRemoteAmb = (resolvedUrl, allowRetry) => {
            if (!resolvedUrl) return;
            if (!this.currentAmbTag || this.currentAmbTag.toLowerCase() !== cleanTag.toLowerCase()) return;
            if (this.currentAmbNode) this._fadeOutAndStop(this.currentAmbNode, 0.4);
            this.currentAmbNode = this._createLoopTrack(resolvedUrl, this.ambBusGain, 'amb', fadeSeconds, allowRetry ? () => {
                if (!this.currentAmbTag || this.currentAmbTag.toLowerCase() !== cleanTag.toLowerCase()) return;
                this._invalidateRemoteCache('amb', cleanTag, { failedUrl: resolvedUrl });
                this._resolveAudioUrl('amb', cleanTag, { forceRefresh: true }).then((freshUrl) => {
                    startRemoteAmb(freshUrl, false);
                }).catch(() => {});
            } : null);
        };
        this._resolveAudioUrl('amb', cleanTag).then((resolvedUrl) => startRemoteAmb(resolvedUrl, true));
        return true;
    }

    stopAmbience(fadeSeconds = 1.2) {
        const prevTag = this.currentAmbTag || this._pendingAmbTag || '';
        const prevUrl = this.currentAmbNode?.favoritedUrl || this.currentAmbNode?.audio?.src || '';
        if (prevTag || prevUrl) {
            this._lastStoppedAmb = {
                tag: prevTag,
                url: prevUrl,
                meta: this.currentAmbNode?.trackMeta || (prevTag ? this.getResolvedAudioMeta('amb', prevTag) : null),
            };
        }
        this._pendingAmbTag = null;
        this.currentAmbTag = null;
        if (typeof window.TavernHelper?.pauseAudio === 'function') {
            try { window.TavernHelper.pauseAudio('ambient'); } catch {}
        }
        if (this.currentAmbNode) {
            this._fadeOutAndStop(this.currentAmbNode, fadeSeconds);
            this.currentAmbNode = null;
        }
    }

    _getSfxBuffer(url) {
        if (this._sfxBufferCache.has(url)) return this._sfxBufferCache.get(url);
        const ctx = this._ensureContext();
        if (!ctx) return Promise.resolve(null);
        const p = fetch(resolveProxyUrl(url), { mode: 'cors' })
            .then(res => (res.ok ? res.arrayBuffer() : null))
            .then(buf => (buf ? ctx.decodeAudioData(buf) : null))
            .then((decoded) => {
                if (!decoded && this._sfxBufferCache.get(url) === p) {
                    this._sfxBufferCache.delete(url);
                }
                return decoded;
            })
            .catch(() => {
                if (this._sfxBufferCache.get(url) === p) {
                    this._sfxBufferCache.delete(url);
                }
                return null;
            });
        if (this._sfxBufferCache.size >= 48) {
            const firstKey = this._sfxBufferCache.keys().next().value;
            if (firstKey) this._sfxBufferCache.delete(firstKey);
        }
        this._sfxBufferCache.set(url, p);
        return p;
    }

    _playSfxFallback(url, onError = null) {
        const plain = new Audio(resolveProxyUrl(url));
        plain.volume = this._getFallbackVolume('sfx');
        let handled = false;
        const fail = () => {
            if (handled) return;
            handled = true;
            onError?.();
        };
        if (onError) plain.addEventListener('error', fail, { once: true });
        plain.play().catch((err) => {
            if (err?.name === 'NotSupportedError') fail();
        });
    }

    playSfx(tag) {
        const cleanTag = (tag || '').trim();
        if (!cleanTag) return;
        const ctx = this._ensureContext();
        if (!ctx || ctx.state === 'suspended') return;

        const playUrl = (u, allowRetry = false) => {
            this._getSfxBuffer(u).then((audioBuffer) => {
                if (audioBuffer && this.ctx && this.ctx.state === 'running') {
                    try {
                        const srcNode = this.ctx.createBufferSource();
                        srcNode.buffer = audioBuffer;
                        srcNode.connect(this.sfxBusGain);
                        srcNode.start(0);
                        return;
                    } catch { /* fall through to HTMLAudio */ }
                }
                this._playSfxFallback(u, allowRetry ? () => {
                    this._invalidateRemoteCache('sfx', cleanTag, { loop: false, failedUrl: u });
                    this._resolveAudioUrl('sfx', cleanTag, { loop: false, forceRefresh: true }).then((freshUrl) => {
                        if (freshUrl) playUrl(freshUrl, false);
                        else this._playBuiltinSynthSfx(cleanTag);
                    }).catch(() => this._playBuiltinSynthSfx(cleanTag));
                } : null);
            });
        };
        const url = this._pickFromPool('sfx', cleanTag);
        if (!url && this._isRemoteMode('sfx')) {
            this._resolveAudioUrl('sfx', cleanTag).then((resolvedUrl) => {
                if (resolvedUrl) { playUrl(resolvedUrl, true); return; }
                this._playBuiltinSynthSfx(cleanTag);
            });
            return true;
        }
        if (!url) {
            if (this._playBuiltinSynthSfx(cleanTag)) return true;
            const missKey = `sfx:${cleanTag.toLowerCase()}`;
            if (!this._missingTagCache.has(missKey)) {
                this._missingTagCache.add(missKey);
            }
            return false;
        }

        this._getSfxBuffer(url).then((audioBuffer) => {
            if (audioBuffer && this.ctx && this.ctx.state === 'running') {
                try {
                    const srcNode = this.ctx.createBufferSource();
                    srcNode.buffer = audioBuffer;
                    srcNode.connect(this.sfxBusGain);
                    srcNode.start(0);
                    return;
                } catch { /* fall through to HTMLAudio */ }
            }
            this._playSfxFallback(url);
        });
        return true;
    }

    setBgmFilter(preset = 'off') {
        const clean = String(preset || 'off').trim().toLowerCase() || 'off';
        this.currentBgmFilter = clean;
        if (!this.ctx || !this.bgmFilterNode) return;
        const now = this.ctx.currentTime;
        let type = 'lowpass', freq = 22000, q = 0.7;
        if (clean === 'muffled') { type = 'lowpass'; freq = 520; q = 1.1; }
        else if (clean === 'underwater') { type = 'lowpass'; freq = 260; q = 3.2; }
        else if (clean === 'radio') { type = 'bandpass'; freq = 1350; q = 1.8; }
        this.bgmFilterNode.type = type;
        this.bgmFilterNode.frequency.setTargetAtTime(freq, now, 0.12);
        this.bgmFilterNode.Q.setTargetAtTime(q, now, 0.12);
    }

    setBgmDuckVolume(volume = 1.0, fadeSeconds = 0.5) {
        const v = Math.max(0, Math.min(1, Number(volume) || 0));
        this._bgmDuckVolume = v;
        const tau = Math.max(0.03, (Number(fadeSeconds) || 0.5) / 3);
        if (this.ctx && this.bgmDuckGain) {
            this.bgmDuckGain.gain.setTargetAtTime(v, this.ctx.currentTime, tau);
        }
        if (this.currentBgmNode?.isFallback && this.currentBgmNode.audio) {
            this.currentBgmNode.audio.volume = this._getFallbackVolume('bgm');
        }
    }

    stopSfxLoop() {
        this._pendingSfxLoopTag = null;
        this.currentSfxLoopTag = null;
        if (this._sfxLoopInterval) { clearInterval(this._sfxLoopInterval); this._sfxLoopInterval = null; }
        if (this._sfxLoopNode) {
            try {
                if (this._sfxLoopNode.stop) this._sfxLoopNode.stop();
                if (this._sfxLoopNode.disconnect) this._sfxLoopNode.disconnect();
                if (this._sfxLoopNode.pause) { this._disposeAudioElement(this._sfxLoopNode); }
            } catch (err) {
                logDebug('audio-manager', 'Failed to dispose sfx loop node:', err);
            }
            this._sfxLoopNode = null;
        }
    }

    _startBuiltinSynthLoop(tag) {
        const loopPeriod = BUILTIN_SYNTH_LOOP_PERIODS[String(tag || '').toLowerCase()];
        if (!loopPeriod || !this._playBuiltinSynthSfx(tag)) return false;
        if (this._sfxLoopInterval) {
            clearInterval(this._sfxLoopInterval);
            this._sfxLoopInterval = null;
        }
        this._sfxLoopInterval = setInterval(() => {
            if (this.currentSfxLoopTag !== tag) return;
            this._playBuiltinSynthSfx(tag);
        }, loopPeriod);
        return true;
    }

    playSfxLoop(tag) {
        const cleanTag = (tag || '').trim();
        if (!cleanTag || /^(off|stop|none|clear|关闭|停止|无)$/i.test(cleanTag)) { this.stopSfxLoop(); return true; }
        if (this.currentSfxLoopTag && this.currentSfxLoopTag.toLowerCase() === cleanTag.toLowerCase()) return true;
        const ctx = this._ensureContext();
        if (!ctx || ctx.state === 'suspended') { this._pendingSfxLoopTag = cleanTag; return true; }
        this.stopSfxLoop();
        this.currentSfxLoopTag = cleanTag;
        const startLoopUrl = (targetUrl, myTag, allowRetry = false) => {
            this._getSfxBuffer(targetUrl).then((audioBuffer) => {
                if (this.currentSfxLoopTag !== myTag) return;
                if (audioBuffer && this.ctx && this.ctx.state === 'running') {
                    try {
                        const src = this.ctx.createBufferSource();
                        src.buffer = audioBuffer; src.loop = true; src.connect(this.sfxBusGain); src.start(0);
                        this._sfxLoopNode = src; return;
                    } catch (err) {
                        logDebug('audio-manager', 'WebAudio sfx loop start failed, falling back to Audio element:', err);
                    }
                }
                const plain = new Audio(resolveProxyUrl(targetUrl)); plain.loop = true; plain.volume = this._getFallbackVolume('sfx');
                let failed = false;
                const onFail = () => {
                    if (!allowRetry || failed) return;
                    failed = true;
                    if (this.currentSfxLoopTag !== myTag) return;
                    this._invalidateRemoteCache('sfx', myTag, { loop: true, failedUrl: targetUrl });
                    this._resolveAudioUrl('sfx', myTag, { loop: true, forceRefresh: true }).then((freshUrl) => {
                        if (this.currentSfxLoopTag !== myTag) return;
                        if (freshUrl) startLoopUrl(freshUrl, myTag, false);
                    }).catch(() => {});
                };
                if (allowRetry) plain.addEventListener('error', onFail, { once: true });
                plain.play().catch((err) => {
                    if (err?.name === 'NotSupportedError') onFail();
                });
                this._sfxLoopNode = plain;
            });
        };
        const url = this._pickFromPool('sfx', cleanTag);
        if (url) {
            startLoopUrl(url, cleanTag, false);
            return true;
        }
        if (this._isRemoteMode('sfx')) {
            const myTag = cleanTag;
            this._resolveAudioUrl('sfx', cleanTag, { loop: true }).then((resolvedUrl) => {
                if (this.currentSfxLoopTag !== myTag) return;
                if (resolvedUrl) { startLoopUrl(resolvedUrl, myTag, true); return; }
                this._startBuiltinSynthLoop(myTag);
            });
            return true;
        }
        if (this._startBuiltinSynthLoop(cleanTag)) return true;
        this.currentSfxLoopTag = null;
        return false;
    }

    restoreFromSnapshot(snapshot) {
        if (!snapshot) {
            this.stopBgm(0.6); this.stopAmbience(0.6);
            this.setBgmFilter('off'); this.setBgmDuckVolume(1.0, 0.4); this.stopSfxLoop();
            return;
        }
        if (snapshot.bgm) this.playBgm(snapshot.bgm, 1.0); else this.stopBgm(0.8);
        if (snapshot.amb) this.playAmbience(snapshot.amb, 1.0); else this.stopAmbience(0.8);
        this.setBgmFilter(snapshot.bgmFilter || 'off');
        this.setBgmDuckVolume(snapshot.bgmVol ?? 1.0, 0.4);
        if (snapshot.sfxLoop) this.playSfxLoop(snapshot.sfxLoop); else this.stopSfxLoop();
    }

    captureAudioState() {
        return {
            bgm: this.currentBgmTag,
            amb: this.currentAmbTag,
        };
    }

    stopAll() {
        this.stopBgm(0.4);
        this.stopAmbience(0.4);
        this.stopSfxLoop();
        this.setBgmFilter('off');
        this.setBgmDuckVolume(1.0, 0.3);
    }

    /**
     * Synthesize a subtle, zero-asset typewriter blip via Web Audio API.
     */
    playTypeBlip(cueType = 'narration', speaker = '') {
        const s = this.getSettings();
        if (s.audioMuted || s.typewriterBlip === false) return;
        const ctx = this.ctx;
        if (!ctx || ctx.state !== 'running' || !this.sfxBusGain) return;

        const nowMs = performance.now();
        if (nowMs - this._lastBlipAt < 48) return;
        this._lastBlipAt = nowMs;

        const type = String(cueType || 'narration').toLowerCase();
        let baseFreq = 520;
        let oscType = 'sine';
        let peakGain = 0.045;
        let dur = 0.022;

        if (type === 'thought') {
            baseFreq = 310;
            oscType = 'sine';
            peakGain = 0.032;
            dur = 0.028;
        } else if (type === 'dialogue') {
            baseFreq = 600;
            oscType = 'triangle';
            peakGain = 0.042;
            dur = 0.02;
        }

        if (speaker) {
            let hash = 0;
            for (let i = 0; i < speaker.length; i++) {
                hash = ((hash << 5) - hash) + speaker.charCodeAt(i);
                hash |= 0;
            }
            const shift = ((Math.abs(hash) % 17) - 8) * 10;
            baseFreq = Math.max(220, Math.min(880, baseFreq + shift));
        }

        const jitter = 0.97 + Math.random() * 0.06;
        const t0 = ctx.currentTime;
        try {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = oscType;
            osc.frequency.setValueAtTime(baseFreq * jitter, t0);
            osc.frequency.exponentialRampToValueAtTime(Math.max(120, baseFreq * 0.82), t0 + dur);

            gain.gain.setValueAtTime(0.0001, t0);
            gain.gain.linearRampToValueAtTime(peakGain, t0 + 0.003);
            gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

            osc.connect(gain);
            gain.connect(this.sfxBusGain);
            osc.start(t0);
            osc.stop(t0 + dur + 0.005);
        } catch { /* ignore */ }
    }

    _playBuiltinSynthSfx(tag) {
        const key = String(tag || '').trim().toLowerCase();
        const ctx = this.ctx;
        if (!ctx || ctx.state !== 'running' || !this.sfxBusGain || this.getSettings().audioMuted) return false;
        const t = ctx.currentTime;

        const playTone = (freqStart, freqEnd, dur, type = 'sine', peak = 0.16, delay = 0) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = type;
            osc.frequency.setValueAtTime(freqStart, t + delay);
            if (freqEnd !== freqStart) {
                osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), t + delay + dur);
            }
            gain.gain.setValueAtTime(0.0001, t + delay);
            gain.gain.linearRampToValueAtTime(peak, t + delay + 0.008);
            gain.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
            osc.connect(gain);
            gain.connect(this.sfxBusGain);
            osc.start(t + delay);
            osc.stop(t + delay + dur + 0.02);
        };

        if (key === 'message_ding' || key === 'chime') {
            playTone(880, 880, 0.14, 'sine', 0.14, 0);
            playTone(1318.5, 1318.5, 0.28, 'sine', 0.12, 0.09);
            return true;
        }
        if (key === 'phone_ring') {
            playTone(740, 740, 0.12, 'triangle', 0.12, 0);
            playTone(987, 987, 0.12, 'triangle', 0.12, 0.13);
            playTone(740, 740, 0.12, 'triangle', 0.12, 0.28);
            playTone(987, 987, 0.16, 'triangle', 0.12, 0.41);
            return true;
        }
        if (key === 'heartbeat') {
            playTone(95, 42, 0.14, 'sine', 0.28, 0);
            playTone(82, 38, 0.18, 'sine', 0.2, 0.22);
            return true;
        }
        if (key === 'knock') {
            playTone(180, 70, 0.07, 'triangle', 0.22, 0);
            playTone(175, 68, 0.07, 'triangle', 0.2, 0.16);
            playTone(180, 70, 0.08, 'triangle', 0.22, 0.32);
            return true;
        }
        const playNoise = (dur, filterType, freqStart, freqEnd, peak = 0.16, delay = 0, q = 1.2) => {
            if (!this._noiseBuffer || this._noiseBuffer.sampleRate !== ctx.sampleRate) {
                const len = Math.floor(ctx.sampleRate * 1.5);
                const buf = ctx.createBuffer(1, len, ctx.sampleRate);
                const ch = buf.getChannelData(0);
                for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
                this._noiseBuffer = buf;
            }
            const src = ctx.createBufferSource(); src.buffer = this._noiseBuffer;
            const flt = ctx.createBiquadFilter(); flt.type = filterType; flt.Q.value = q;
            flt.frequency.setValueAtTime(freqStart, t + delay);
            if (freqEnd !== freqStart) flt.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t + delay + dur);
            const g = ctx.createGain();
            g.gain.setValueAtTime(0.0001, t + delay);
            g.gain.linearRampToValueAtTime(peak, t + delay + 0.01);
            g.gain.exponentialRampToValueAtTime(0.0001, t + delay + dur);
            src.connect(flt); flt.connect(g); g.connect(this.sfxBusGain);
            src.start(t + delay); src.stop(t + delay + dur + 0.02);
        };
        if (key === 'impact' || key === 'slap') {
            playTone(150, 35, 0.16, 'sawtooth', 0.22, 0);
            playNoise(0.1, 'lowpass', 1400, 300, 0.18, 0);
            return true;
        }
        if (key === 'beep') { playTone(1046.5, 1046.5, 0.11, 'sine', 0.14, 0); return true; }
        if (key === 'tick') { playTone(2200, 1100, 0.022, 'triangle', 0.13, 0); playNoise(0.018, 'highpass', 3200, 3200, 0.08, 0); return true; }
        if (key === 'tinnitus') {
            const osc = ctx.createOscillator(); const g = ctx.createGain();
            osc.type = 'sine'; osc.frequency.setValueAtTime(3850, t);
            g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.075, t + 0.12);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 1.9);
            osc.connect(g); g.connect(this.sfxBusGain); osc.start(t); osc.stop(t + 1.95);
            return true;
        }
        if (key === 'camera_shutter') {
            playNoise(0.045, 'bandpass', 2600, 1200, 0.22, 0, 1.5);
            playNoise(0.055, 'bandpass', 3100, 1500, 0.2, 0.075, 1.5);
            return true;
        }
        if (key === 'page_turn') { playNoise(0.22, 'bandpass', 900, 2400, 0.14, 0, 1.4); return true; }
        if (key === 'footsteps') {
            playTone(115, 42, 0.09, 'sine', 0.22, 0); playNoise(0.07, 'lowpass', 650, 220, 0.1, 0);
            playTone(108, 40, 0.09, 'sine', 0.19, 0.38); playNoise(0.07, 'lowpass', 620, 200, 0.09, 0.38);
            return true;
        }
        if (key === 'whoosh') {
            playNoise(0.16, 'bandpass', 280, 1600, 0.18, 0, 1.1);
            playNoise(0.16, 'bandpass', 1600, 320, 0.14, 0.14, 1.1);
            return true;
        }
        if (key === 'glitch_noise') {
            playTone(420, 180, 0.04, 'sawtooth', 0.14, 0);
            playNoise(0.045, 'highpass', 2400, 4800, 0.16, 0.035);
            playTone(860, 220, 0.04, 'square', 0.12, 0.085);
            return true;
        }
        return false;
    }
}