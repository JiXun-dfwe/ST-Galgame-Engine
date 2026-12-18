import { getChatScopeInfo, getScopedCgAlbum } from '../core/constants.js';
import { generateWithReference } from './image-api-adapter.js';

/**
 * Dynamic Event CG Orchestrator:
 * - Streaming early-start ("流式抢跑"): starts CG generation as soon as a complete
 *   `@cg(chars, desc)` line is streamed (subject to `auto`/`confirm` mode & cooldown).
 * - Automatically resolves local reference sprites for each character in `chars`.
 * - Non-blocking display: when playback reaches the CG cue, shows finished CG immediately,
 *   or shows a non-blocking loading badge and smoothly fades in upon completion.
 * - Persists generated CGs via `/api/images/upload` and records them into the CG Album.
 */
export const DEFAULT_CG_PROMPT_TEMPLATE = '{{style}}。{{chars}}。{{bg}}。场景画面：{{desc}}';

export function buildCgPrompt({ template, style = '', chars = [], bgRefUrl = '', bgTag = '', desc = '' } = {}) {
    const tpl = String(template ?? DEFAULT_CG_PROMPT_TEMPLATE);
    const charList = Array.isArray(chars) ? chars.filter(Boolean) : [];
    const charNames = charList.join('、');
    const charBlock = charNames ? `登场角色：${charNames}` : '';
    const bgBlock = bgRefUrl
        ? (bgTag ? `参考当前场景背景（${bgTag}）的环境与光影` : '参考提供的场景背景图环境与光影')
        : '';
    const rendered = tpl
        .replace(/\{\{style\}\}/g, String(style || '').trim())
        .replace(/\{\{chars_names\}\}/g, charNames)
        .replace(/\{\{chars\}\}/g, charBlock)
        .replace(/\{\{bg_tag\}\}/g, String(bgTag || '').trim())
        .replace(/\{\{bg\}\}/g, bgBlock)
        .replace(/\{\{desc\}\}/g, String(desc || '').trim());
    return rendered
        .replace(/[。，,；;\s]*[。]/g, '。')
        .replace(/^[。，,；;\s]+|[。，,；;\s]+$/g, '')
        .trim();
}

export class CgOrchestrator {
    constructor({ getContext, getSettings, onSaveSettings, tavernBridge, stageRenderer }) {
        this.getContext = getContext;
        this.getSettings = getSettings;
        this.onSaveSettings = onSaveSettings;
        this.tavernBridge = tavernBridge;
        this.stageRenderer = stageRenderer;

        this.jobs = new Map(); // jobKey -> { status: 'pending'|'ready'|'error', url, promise, controller, cue, displayOnReady }
        this._resolvedUrlCache = new Map(); // jobKey -> url (survives abortAll)
        this._lastTriggeredAt = 0;
        this._prevTriggeredAt = 0;
        this._lastCgCue = null;
        this._lastCgMesId = null;
        if (this.stageRenderer) {
            this.stageRenderer.onCgRetryRequested = () => this.retryCg();
        }
    }

    _makeKey(cue) {
        const chars = [...new Set((Array.isArray(cue?.chars) ? cue.chars : []).map(c => String(c || '').trim().toLowerCase()).filter(Boolean))].sort().join(',');
        const desc = String(cue?.desc || '').trim();
        return `${chars}::${desc}`;
    }

    _makeSlotKey(mesId, slotIndex) {
        if (mesId === null || mesId === undefined || slotIndex === null || slotIndex === undefined) return null;
        const m = Number(mesId), s = Number(slotIndex);
        return (Number.isFinite(m) && Number.isFinite(s)) ? `slot:${m}:${s}` : null;
    }

    _getSlotBinding(mesId, slotIndex) {
        if (mesId === null || mesId === undefined || slotIndex === null || slotIndex === undefined) return null;
        const entry = this.getContext?.()?.chat?.[Number(mesId)]?.extra?.galgameCgSlots?.[String(Number(slotIndex))];
        return entry?.url ? entry : null;
    }

    _setSlotBinding(mesId, slotIndex, { url, chars = [], desc = '' } = {}) {
        if (mesId === null || mesId === undefined || slotIndex === null || slotIndex === undefined || !url) return;
        const ctx = this.getContext?.();
        const msg = ctx?.chat?.[Number(mesId)];
        if (!msg) return;
        if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
        if (!msg.extra.galgameCgSlots || typeof msg.extra.galgameCgSlots !== 'object') msg.extra.galgameCgSlots = {};
        msg.extra.galgameCgSlots[String(Number(slotIndex))] = {
            url, chars: Array.isArray(chars) ? [...chars] : [], desc: String(desc || ''), updatedAt: Date.now(),
        };
        const snapCg = msg.extra.galgameSnapshot?.activeCg;
        if (snapCg && (snapCg.slotIndex === slotIndex || snapCg.slotIndex === undefined || snapCg.slotIndex === null)) {
            snapCg.url = url;
            snapCg.slotIndex = slotIndex;
        }
        Promise.resolve(ctx.saveChatConditional?.()).catch(() => {});
    }

    resolveCachedCgUrl(cue, { mesId = null } = {}) {
        if (!cue || cue.action === 'close') return null;
        const slotHit = this._getSlotBinding(mesId, cue.slotIndex);
        if (slotHit?.url) return slotHit.url;
        if (cue.url) return cue.url;

        const slotKey = this._makeSlotKey(mesId, cue.slotIndex);
        const descKey = this._makeKey(cue);
        for (const k of [slotKey, descKey].filter(Boolean)) {
            const existing = this.jobs.get(k);
            if (existing?.status === 'ready' && existing.url) return existing.url;
            const cachedUrl = this._resolvedUrlCache.get(k);
            if (cachedUrl) return cachedUrl;
        }

        const ctx = this.getContext?.();
        const chat = ctx?.chat || [];
        const targetDesc = String(cue.desc || '').trim();
        if (mesId !== null && mesId !== undefined && chat[Number(mesId)]) {
            const snapCg = chat[Number(mesId)]?.extra?.galgameSnapshot?.activeCg;
            if (snapCg?.url && ((cue.slotIndex !== null && cue.slotIndex !== undefined && snapCg.slotIndex === cue.slotIndex) || !snapCg.desc || String(snapCg.desc).trim() === targetDesc)) {
                return snapCg.url;
            }
        }

        const normChars = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map(c => String(c || '').trim().toLowerCase()).filter(Boolean))].sort().join(',');
        const targetCharsKey = normChars(cue.chars);
        const albums = [...(this.getAlbum() || []), ...(this.getAlbum('global') || [])];
        const savedAlbumHit = albums.find(
            item => item?.url && String(item.desc || '').trim() === targetDesc && normChars(item.chars) === targetCharsKey
        );
        if (savedAlbumHit?.url) {
            if (mesId !== null && mesId !== undefined && cue.slotIndex !== null && cue.slotIndex !== undefined) {
                this._setSlotBinding(mesId, cue.slotIndex, { url: savedAlbumHit.url, chars: cue.chars || [], desc: cue.desc || '' });
            }
            return savedAlbumHit.url;
        }
        return null;
    }

    _isInCooldown() {
        const cooldownMs = Math.max(0, Number(this.getSettings().cg?.cooldownSeconds ?? 45)) * 1000;
        if (cooldownMs === 0) return false;
        return (Date.now() - this._lastTriggeredAt) < cooldownMs;
    }

    /**
     * Called during token streaming when a complete `@cg(chars, desc)` line is detected.
     */
    onStreamingCgCue(cue) {
        if (!cue || cue.action === 'close') return;
        const cgCfg = this.getSettings().cg || {};
        if (!cgCfg.enabled) return;
        if (cgCfg.mode !== 'auto') return; // In 'confirm' mode, wait for user confirmation at cue time
        if (this._isInCooldown()) return;

        const key = this._makeKey(cue);
        if (this.jobs.has(key)) return;
        this._startGenerationJob(cue, { displayOnReady: false });
    }

    /**
     * Called when the dialogue player reaches a `@cg(...)` cue.
     */
    async handleCgCue(cue, { mesId = null } = {}) {
        if (cue?.action === 'close') {
            for (const job of this.jobs.values()) {
                if (job.status === 'pending') {
                    job.displayOnReady = false;
                }
            }
            this.stageRenderer.setCgGeneratingBadge(false);
            this.stageRenderer.hideCgConfirmBanner();
            this.stageRenderer.hideCg();
            return;
        }
        const cgCfg = this.getSettings().cg || {};
        this._lastCgCue = cue;
        this._lastCgMesId = mesId;

        const slotKey = this._makeSlotKey(mesId, cue.slotIndex);
        const descKey = this._makeKey(cue);
        const jobKey = slotKey || descKey;

        const resolvedUrl = this.resolveCachedCgUrl(cue, { mesId });
        if (resolvedUrl) {
            cue.url = resolvedUrl;
            if (slotKey) this._resolvedUrlCache.set(slotKey, resolvedUrl);
            this._resolvedUrlCache.set(descKey, resolvedUrl);
            await this.stageRenderer.showCg(resolvedUrl, cue.desc, { transition: cue.transition });
            return;
        }

        const existing = this.jobs.get(jobKey) || (slotKey ? this.jobs.get(descKey) : null);
        if (existing && existing.status !== 'error') {
            if (existing.status === 'ready' && existing.url) {
                cue.url = existing.url;
                await this.stageRenderer.showCg(existing.url, cue.desc, { transition: cue.transition });
            } else if (existing.status === 'pending') {
                existing.displayOnReady = true;
                this.stageRenderer.setCgGeneratingBadge(true, '正在绘制剧情 CG...');
            }
            return;
        }

        if (!cgCfg.enabled) return;

        if (cgCfg.mode === 'confirm') {
            this.stageRenderer.showCgConfirmBanner(
                cue.desc,
                () => this._startGenerationJob(cue, { displayOnReady: true, mesId }),
                () => {}
            );
            return;
        }

        if (this._isInCooldown()) return;
        this._startGenerationJob(cue, { displayOnReady: true, mesId });
    }

    retryCg(cue = this._lastCgCue, { mesId = this._lastCgMesId } = {}) {
        if (!cue) return;
        const slotKey = this._makeSlotKey(mesId, cue.slotIndex);
        const descKey = this._makeKey(cue);
        for (const k of [slotKey, descKey].filter(Boolean)) {
            const existing = this.jobs.get(k);
            if (existing?.status === 'pending' && existing.controller) existing.controller.abort();
            this.jobs.delete(k);
            this._resolvedUrlCache.delete(k);
        }
        this._lastTriggeredAt = 0;
        const freshCue = { ...cue, url: null };
        this._lastCgCue = freshCue;
        this._lastCgMesId = mesId;
        return this._startGenerationJob(freshCue, { displayOnReady: true, mesId });
    }

    _startGenerationJob(cue, { displayOnReady = true, mesId = null } = {}) {
        const slotKey = this._makeSlotKey(mesId, cue.slotIndex);
        const descKey = this._makeKey(cue);
        const key = slotKey || descKey;
        const controller = new AbortController();
        this._prevTriggeredAt = this._lastTriggeredAt;
        this._lastTriggeredAt = Date.now();
        this._lastCgCue = cue;

        const job = {
            status: 'pending',
            url: null,
            controller,
            cue,
            displayOnReady,
            promise: null,
        };
        if (this.jobs.size >= 24) {
            for (const [oldKey, oldJob] of this.jobs.entries()) {
                if (oldJob.status !== 'pending') {
                    this.jobs.delete(oldKey);
                    if (this.jobs.size < 20) break;
                }
            }
        }
        this.jobs.set(key, job);

        if (displayOnReady) {
            this.stageRenderer.setCgGeneratingBadge(true, '正在绘制剧情 CG...');
        }

        job.promise = (async () => {
            try {
                const settings = this.getSettings();
                const refImages = [];
                for (const charName of (cue.chars || [])) {
                    const spriteUrl = await this.tavernBridge.resolveSpriteUrl(charName, 'neutral');
                    if (spriteUrl && !refImages.includes(spriteUrl)) refImages.push(spriteUrl);
                }

                let bgRefUrl = this.stageRenderer?.currentBgUrl || null;
                if (!bgRefUrl) {
                    const rawBg = document.getElementById('bg1')?.style?.backgroundImage || '';
                    const m = rawBg.match(/^url\(["']?(.+?)["']?\)$/i);
                    if (m && m[1] && m[1] !== 'none') bgRefUrl = m[1];
                }
                if (bgRefUrl && !refImages.includes(bgRefUrl)) {
                    refImages.push(bgRefUrl);
                }

                const stylePrefix = settings.cg?.stylePrompt ?? '';
                const bgTag = this.stageRenderer?.currentBgTag;
                const fullPrompt = buildCgPrompt({
                    template: settings.cg?.promptTemplate ?? DEFAULT_CG_PROMPT_TEMPLATE,
                    style: stylePrefix,
                    chars: cue.chars,
                    bgRefUrl,
                    bgTag,
                    desc: cue.desc,
                });

                const result = await generateWithReference({
                    refImages,
                    prompt: fullPrompt,
                    aspectRatio: settings.cg?.aspectRatio || '16:9',
                    imageApiConfig: settings.cgImageApi,
                    signal: controller.signal,
                });

                if (controller.signal.aborted) return;

                let finalUrl = result.dataUrl;
                try {
                    const savedPath = await this.tavernBridge.saveUserImage(result.base64, {
                        format: 'png',
                        chName: 'GalgameCG',
                        filename: `cg_${Date.now()}`,
                    });
                    if (savedPath) finalUrl = savedPath;
                } catch (saveErr) {
                    console.warn('[ST-Galgame-Engine] CG local save failed, using data URL:', saveErr);
                }

                job.status = 'ready';
                job.url = finalUrl;
                cue.url = finalUrl;
                if (slotKey) this._resolvedUrlCache.set(slotKey, finalUrl);
                this._resolvedUrlCache.set(descKey, finalUrl);
                if (mesId !== null && mesId !== undefined) {
                    if (cue.slotIndex !== null && cue.slotIndex !== undefined) {
                        this._setSlotBinding(mesId, cue.slotIndex, { url: finalUrl, chars: cue.chars || [], desc: cue.desc || '' });
                    } else {
                        const ctx = this.getContext?.();
                        const msg = ctx?.chat?.[Number(mesId)];
                        const snapCg = msg?.extra?.galgameSnapshot?.activeCg;
                        if (snapCg && (!snapCg.desc || String(snapCg.desc).trim() === String(cue.desc || '').trim())) {
                            snapCg.url = finalUrl;
                            Promise.resolve(ctx.saveChatConditional?.()).catch(() => {});
                        }
                    }
                }
                this._recordToAlbum({ chars: cue.chars || [], desc: cue.desc || '', prompt: fullPrompt, url: finalUrl });

                this.stageRenderer.setCgGeneratingBadge(false);
                if (job.displayOnReady) {
                    await this.stageRenderer.showCg(finalUrl, cue.desc, { transition: cue.transition });
                }
            } catch (err) {
                job.status = 'error';
                if (err?.name === 'AbortError') {
                    this._lastTriggeredAt = this._prevTriggeredAt;
                } else {
                    console.error('[ST-Galgame-Engine] CG generation failed:', err);
                    this.stageRenderer.setCgGeneratingBadge(false);
                    if (job.displayOnReady) {
                        this.stageRenderer.showCgRetryBanner(
                            cue.desc,
                            err?.message || String(err),
                            () => this.retryCg(cue, { mesId }),
                            () => {}
                        );
                    }
                    if (typeof window.toastr?.warning === 'function') {
                        window.toastr.warning(`CG 生成失败: ${err?.message || err}`, 'ST Galgame Engine');
                    }
                }
            }
        })();

        return job;
    }

    _resolveAlbumScopeKey(scopeKey = null) {
        if (scopeKey) return scopeKey;
        return getChatScopeInfo(this.getContext()).key;
    }

    _recordToAlbum({ chars, desc, url }) {
        if (!url || String(url).startsWith('data:')) return;
        const settings = this.getSettings();
        const ctx = this.getContext();
        const scope = getChatScopeInfo(ctx);
        const entry = {
            id: `cg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            chars,
            desc,
            url,
            chatId: typeof ctx.getCurrentChatId === 'function' ? ctx.getCurrentChatId() : '',
            timestamp: Date.now(),
        };

        if (scope.key !== 'global') {
            settings.scopedConfigs = settings.scopedConfigs || {};
            const cur = settings.scopedConfigs[scope.key] || {};
            const album = Array.isArray(cur.cgAlbum) ? [...cur.cgAlbum] : [];
            album.unshift(entry);
            if (album.length > 100) album.length = 100;
            settings.scopedConfigs[scope.key] = {
                ...cur,
                label: scope.label || cur.label || scope.key,
                type: scope.type || cur.type,
                cgAlbum: album,
            };
        } else {
            if (!settings.cg) settings.cg = {};
            if (!Array.isArray(settings.cg.album)) settings.cg.album = [];
            settings.cg.album.unshift(entry);
            if (settings.cg.album.length > 100) settings.cg.album.length = 100;
        }
        this.onSaveSettings?.();
    }

    getAlbum(scopeKey = null) {
        const settings = this.getSettings();
        if (scopeKey === 'global') return settings.cg?.album || [];
        if (scopeKey) return settings.scopedConfigs?.[scopeKey]?.cgAlbum || [];
        return getScopedCgAlbum(settings, this.getContext());
    }

    deleteAlbumItem(id, scopeKey = null) {
        const settings = this.getSettings();
        const targetKey = this._resolveAlbumScopeKey(scopeKey);
        if (targetKey === 'global') {
            if (!Array.isArray(settings.cg?.album)) return;
            settings.cg.album = settings.cg.album.filter(item => item.id !== id);
        } else {
            const cur = settings.scopedConfigs?.[targetKey];
            if (!Array.isArray(cur?.cgAlbum)) return;
            cur.cgAlbum = cur.cgAlbum.filter(item => item.id !== id);
        }
        this.onSaveSettings?.();
    }
    abortAll() {
        let abortedPending = false;
        for (const job of this.jobs.values()) {
            if (job.status === 'pending') abortedPending = true;
            try { job.controller.abort(); } catch { /* ignore */ }
        }
        if (abortedPending) {
            this._lastTriggeredAt = this._prevTriggeredAt;
        }
        this.jobs.clear();
        this.stageRenderer.setCgGeneratingBadge(false);
        this.stageRenderer.hideCgConfirmBanner();
    }
}