import { resolvePositionPercent, STAGE_DISTANCES, STAGE_FRAMES } from '../constants.js';

const ALL_ENTER_EXIT = [
    'stge-actor-fade-in',
    'stge-stage-fade-in',
    'stge-enter-slide-left',
    'stge-enter-slide-right',
    'stge-exit-fade',
    'stge-exit-slide-left',
    'stge-exit-slide-right',
];

export const builtinStageMethods = {
    async _loadNativeExpressionsModule() {
        if (!this._expressionsModPromise) {
            this._expressionsModPromise = import('../../../../expressions/index.js').catch(() => null);
        }
        return this._expressionsModPromise;
    },

    _ensureStage() {
        if (typeof document === 'undefined') return null;
        let stage = document.getElementById('stge-stage');
        if (!stage) {
            stage = document.createElement('div');
            stage.id = 'stge-stage';
            stage.className = 'stge-stage-positioned';
            stage.setAttribute('aria-hidden', 'true');
            document.body.appendChild(stage);
        }
        return stage;
    },

    _getActorState(actorId) {
        if (!this._actorStateMap) this._actorStateMap = new Map();
        let st = this._actorStateMap.get(actorId);
        if (!st) {
            st = {
                actorId,
                name: '',
                visible: false,
                frame: 'bust',
                distance: 'normal',
                position: null,
                targetX: null,
                silhouette: false,
                currentUrl: '',
            };
            this._actorStateMap.set(actorId, st);
        }
        return st;
    },

    _resolveActorId(speaker) {
        if (!speaker) return null;
        const resolved = this.resolveCharacter(speaker);
        if (resolved?.isUser) return 'persona';
        if (resolved?.actorId) return resolved.actorId;
        const clean = String(speaker).trim();
        if (!clean) return null;
        const lower = clean.toLowerCase();
        const stage = document.getElementById('stge-stage');
        if (stage) {
            for (const slot of stage.querySelectorAll('.stge-actor-slot[data-actor-name]')) {
                if ((slot.dataset.actorName || '').trim().toLowerCase() === lower) {
                    return slot.dataset.actorId || null;
                }
            }
        }
        return `custom:${lower}`;
    },
    _findActorSlot(actorId) {
        if (!actorId || typeof document === 'undefined') return null;
        const stage = document.getElementById('stge-stage');
        if (!stage) return null;
        return stage.querySelector(`.stge-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`);
    },

    _getOrCreateActorSlot(actorId, speakerName = '') {
        if (!actorId || typeof document === 'undefined') return null;
        const stage = this._ensureStage();
        if (!stage) return null;
        let slot = this._findActorSlot(actorId);
        const st = this._getActorState(actorId);
        if (speakerName) st.name = speakerName;

        if (!slot) {
            slot = document.createElement('div');
            slot.className = 'stge-actor-slot stge-actor-hidden stge-actor-loading';
            slot.dataset.actorId = actorId;
            slot.dataset.actorName = st.name || speakerName || '';
            slot.dataset.stgeFrame = STAGE_FRAMES.includes(st.frame) ? st.frame : 'bust';
            if (STAGE_DISTANCES.includes(st.distance) && st.distance !== 'normal') {
                slot.dataset.stgeDist = st.distance;
            }
            if (st.position) slot.dataset.stgePos = st.position;
            if (st.targetX !== null && st.targetX !== undefined) {
                slot.dataset.stgeTargetX = String(st.targetX);
            }
            if (st.silhouette) slot.dataset.stgeSilhouette = 'on';

            const motion = document.createElement('div');
            motion.className = 'stge-actor-motion';
            slot.appendChild(motion);
            stage.appendChild(slot);
        } else if (speakerName && !slot.dataset.actorName) {
            slot.dataset.actorName = speakerName;
        }
        return slot;
    },

    _applyStateToSlot(slot, st) {
        if (!slot || !st) return;
        const frm = STAGE_FRAMES.includes(st.frame) ? st.frame : 'bust';
        slot.dataset.stgeFrame = frm;
        if (STAGE_DISTANCES.includes(st.distance) && st.distance !== 'normal') {
            slot.dataset.stgeDist = st.distance;
        } else {
            delete slot.dataset.stgeDist;
        }
        if (st.position && st.targetX !== null && st.targetX !== undefined) {
            slot.dataset.stgePos = st.position;
            slot.dataset.stgeTargetX = String(st.targetX);
        } else {
            delete slot.dataset.stgePos;
            delete slot.dataset.stgeTargetX;
        }
        if (st.silhouette) slot.dataset.stgeSilhouette = 'on';
        else delete slot.dataset.stgeSilhouette;
    },

    _isSlotVisible(slot) {
        if (!slot) return false;
        if (slot.classList.contains('stge-actor-hidden')) return false;
        return slot.classList.contains('stge-actor-visible');
    },
    _isActorIdShown(actorId) {
        if (!actorId) return false;
        if (this._hiddenActorIds.has(actorId)) return false;
        if (this._shownActorIds.has(actorId)) return true;
        if (actorId.startsWith('persona:') && this._shownActorIds.has('persona')) return true;
        return false;
    },

    clearHiddenSprites() {
        this._allSpritesHidden = false;
        this._hiddenActorIds.clear();
        this._shownActorIds.clear();
        this._focusedActorId = null;
    },

    hideAllSpritesImmediate() {
        this._allSpritesHidden = true;
        this._shownActorIds.clear();
        this._hiddenActorIds.clear();
        this._focusedActorId = null;
        const stage = document.getElementById('stge-stage');
        if (stage) {
            stage.querySelectorAll('.stge-actor-slot').forEach((slot) => {
                if (slot._stgeExitTimer) { clearTimeout(slot._stgeExitTimer); slot._stgeExitTimer = null; }
                if (slot._stgeEnterTimer) { clearTimeout(slot._stgeEnterTimer); slot._stgeEnterTimer = null; }
                slot._stgePendingEnterCls = null;
                slot.classList.remove('stge-actor-visible', 'stge-sprite-focus', 'stge-sprite-defocus', ...ALL_ENTER_EXIT);
                slot.classList.add('stge-actor-hidden');
                const aid = slot.dataset.actorId;
                if (aid) {
                    this._hiddenActorIds.add(aid);
                    if (this._actorStateMap?.has(aid)) this._actorStateMap.get(aid).visible = false;
                }
            });
        }
        this._syncStageLayout();
    },

    reapplyHiddenSprites() {
        this._ensureStage();
        this._syncStageLayout();
    },

    _playEnterAnimation(slot, enterCls) {
        if (!slot || !enterCls) return;
        const stage = document.getElementById('stge-stage');
        if (stage?.classList.contains('stge-no-transition')) return;
        slot.classList.remove(...ALL_ENTER_EXIT);
        void slot.offsetWidth;
        slot.classList.add(enterCls);
        if (slot._stgeEnterTimer) { clearTimeout(slot._stgeEnterTimer); slot._stgeEnterTimer = null; }
        const clearEnter = () => {
            if (slot._stgeEnterTimer) { clearTimeout(slot._stgeEnterTimer); slot._stgeEnterTimer = null; }
            slot.classList.remove(enterCls);
        };
        slot.addEventListener('animationend', clearEnter, { once: true });
        slot._stgeEnterTimer = setTimeout(clearEnter, 420);
    },

    _measureSpriteBottomTrimPct(img, spriteUrl) {
        if (!img || !img.naturalWidth || !img.naturalHeight || typeof document === 'undefined') return 0;
        if (!this._spriteBottomTrimCache) this._spriteBottomTrimCache = new Map();
        const key = String(spriteUrl || img.currentSrc || img.src || '');
        if (key && this._spriteBottomTrimCache.has(key)) return this._spriteBottomTrimCache.get(key);
        let pct = 0;
        try {
            const maxH = 160;
            const scale = Math.min(1, maxH / img.naturalHeight);
            const w = Math.max(1, Math.round(img.naturalWidth * scale));
            const h = Math.max(1, Math.round(img.naturalHeight * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
                ctx.drawImage(img, 0, 0, w, h);
                const data = ctx.getImageData(0, 0, w, h).data;
                let lastOpaqueRow = h - 1;
                outer: for (let y = h - 1; y >= 0; y--) {
                    const rowOff = y * w * 4;
                    for (let x = 0; x < w; x++) {
                        if (data[rowOff + x * 4 + 3] > 20) {
                            lastOpaqueRow = y;
                            break outer;
                        }
                    }
                }
                const emptyRows = Math.max(0, (h - 1) - lastOpaqueRow);
                pct = Math.min(22, Math.max(0, (emptyRows / h) * 100));
            }
        } catch {
            pct = 0;
        }
        if (key) this._spriteBottomTrimCache.set(key, pct);
        return pct;
    },

    _applySpriteBottomTrim(motion, img, spriteUrl) {
        if (!motion) return;
        const pct = this._measureSpriteBottomTrimPct(img, spriteUrl);
        motion.style.setProperty('--stge-trim-y', `${pct.toFixed(2)}%`);
    },

    async renderActorSprite(speaker, spriteUrl, { instant = false } = {}) {
        if (!speaker || !spriteUrl || typeof document === 'undefined') return false;
        const resolved = this.resolveCharacter(speaker);
        const actorId = this._resolveActorId(speaker);
        if (!actorId) return false;

        const slot = this._getOrCreateActorSlot(actorId, resolved?.name || speaker);
        const motion = slot?.querySelector('.stge-actor-motion');
        if (!slot || !motion) return false;

        const st = this._getActorState(actorId);
        if (!this._spriteRenderTokens) this._spriteRenderTokens = new WeakMap();
        const token = (this._spriteRenderTokens.get(slot) || 0) + 1;
        this._spriteRenderTokens.set(slot, token);

        const currentImg = motion.querySelector('.stge-actor-sprite:not(.stge-sprite-incoming)');
        const currentSrc = currentImg?.getAttribute('src') || '';

        if (currentImg && currentSrc === spriteUrl && currentImg.complete && currentImg.naturalWidth > 0) {
            st.currentUrl = spriteUrl;
            this._applySpriteBottomTrim(motion, currentImg, spriteUrl);
            slot.classList.remove('stge-actor-loading');
            if (slot._stgePendingEnterCls) {
                const pendingCls = slot._stgePendingEnterCls;
                slot._stgePendingEnterCls = null;
                this._playEnterAnimation(slot, pendingCls);
            }
            this._syncStageLayout();
            return true;
        }

        const nextImg = document.createElement('img');
        nextImg.className = 'stge-actor-sprite';
        nextImg.alt = st.name || resolved?.name || speaker;
        nextImg.draggable = false;
        nextImg.src = spriteUrl;

        try {
            await nextImg.decode();
        } catch {
            if (!nextImg.complete) {
                await new Promise((res) => {
                    nextImg.onload = res;
                    nextImg.onerror = res;
                    setTimeout(res, 600);
                });
            }
        }

        if (this._spriteRenderTokens.get(slot) !== token || !slot.isConnected) return false;

        this._applySpriteBottomTrim(motion, nextImg, spriteUrl);
        motion.querySelectorAll('.stge-sprite-incoming').forEach((el) => el.remove());

        const stage = document.getElementById('stge-stage');
        const reducedMotion = typeof window !== 'undefined'
            && typeof window.matchMedia === 'function'
            && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const noAnim = instant
            || reducedMotion
            || Boolean(stage?.classList.contains('stge-no-transition'))
            || !currentImg
            || !currentImg.naturalWidth
            || !this._isSlotVisible(slot);

        st.currentUrl = spriteUrl;

        if (noAnim) {
            motion.innerHTML = '';
            motion.appendChild(nextImg);
            slot.classList.remove('stge-actor-loading');
            this._syncStageLayout();
            if (slot._stgePendingEnterCls && this._isSlotVisible(slot)) {
                const pendingCls = slot._stgePendingEnterCls;
                slot._stgePendingEnterCls = null;
                this._playEnterAnimation(slot, pendingCls);
            }
            return true;
        }

        // Galgame-style top-layer fade-in: keep base sprite opaque at 100%,
        // fade incoming sprite 0 -> 1 over it, then swap cleanly (zero ghosting).
        nextImg.classList.add('stge-sprite-incoming');
        motion.appendChild(nextImg);
        slot.classList.remove('stge-actor-loading');

        const anim = typeof nextImg.animate === 'function'
            ? nextImg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out', fill: 'forwards' })
            : null;

        const finalize = () => {
            if (this._spriteRenderTokens.get(slot) !== token || !slot.isConnected) {
                nextImg.remove();
                return;
            }
            nextImg.classList.remove('stge-sprite-incoming');
            nextImg.style.removeProperty('opacity');
            if (anim) { try { anim.cancel(); } catch {} }
            if (currentImg && currentImg.isConnected) currentImg.remove();
            this._syncStageLayout();
        };

        if (anim) {
            anim.finished.then(finalize, finalize);
        } else {
            finalize();
        }
        return true;
    },

    async focusStageSpeaker(speaker) {
        const stage = document.getElementById('stge-stage');
        if (!stage) return false;
        const slots = [...stage.querySelectorAll('.stge-actor-slot')].filter(s => this._isSlotVisible(s));

        if (!speaker) {
            this._focusedActorId = null;
            slots.forEach((slot) => {
                slot.classList.remove('stge-sprite-focus', 'stge-sprite-defocus');
            });
            return true;
        }

        const actorId = this._resolveActorId(speaker);
        if (!actorId) return false;
        this._focusedActorId = actorId;

        const multiVisible = slots.length > 1;
        let matched = false;
        slots.forEach((slot) => {
            const isTarget = slot.dataset.actorId === actorId;
            if (isTarget) {
                matched = true;
                slot.classList.add('stge-sprite-focus');
                slot.classList.remove('stge-sprite-defocus');
            } else {
                slot.classList.remove('stge-sprite-focus');
                slot.classList.toggle('stge-sprite-defocus', multiVisible);
            }
        });
        return matched;
    },

    _syncStageLayout() {
        const stage = document.getElementById('stge-stage');
        if (!stage) return;
        const visibleSlots = [...stage.querySelectorAll('.stge-actor-slot')]
            .filter(s => this._isSlotVisible(s));

        stage.classList.add('stge-stage-positioned');
        if (visibleSlots.length === 0) return;

        if (visibleSlots.length === 1) {
            visibleSlots[0].classList.remove('stge-sprite-defocus');
        }

        const stageWidth = stage.clientWidth || window.innerWidth || 1280;
        const fallbackHeight = (stage.clientHeight || window.innerHeight || 720) * 0.9;
        const fallbackWidth = fallbackHeight * 0.45;

        const defaultSpreadByCount = {
            1: [50],
            2: [28, 72],
            3: [20, 50, 80],
            4: [14, 38, 62, 86],
        };
        const usedDefaults = new Set();

        const items = visibleSlots.map((slot, idx) => {
            let targetPct = slot.dataset.stgeTargetX !== undefined
                ? Number(slot.dataset.stgeTargetX)
                : resolvePositionPercent(slot.dataset.stgePos);

            if (targetPct === null || Number.isNaN(targetPct)) {
                const spread = defaultSpreadByCount[visibleSlots.length] ||
                    visibleSlots.map((_, i) => 14 + (72 * i) / Math.max(1, visibleSlots.length - 1));
                let bestPct = spread[Math.min(idx, spread.length - 1)];
                let bestScore = -1;
                for (const cand of spread) {
                    if (usedDefaults.has(cand)) continue;
                    const minOtherDist = visibleSlots.reduce((minD, other) => {
                        const ox = other.dataset.stgeTargetX !== undefined ? Number(other.dataset.stgeTargetX) : null;
                        return ox !== null ? Math.min(minD, Math.abs(ox - cand)) : minD;
                    }, 999);
                    if (minOtherDist > bestScore) {
                        bestScore = minOtherDist;
                        bestPct = cand;
                    }
                }
                usedDefaults.add(bestPct);
                targetPct = bestPct;
            }

            const img = slot.querySelector('.stge-actor-sprite:not(.stge-sprite-incoming)');
            let pxW = 0;
            if (img?.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
                pxW = img.offsetWidth || fallbackHeight * (img.naturalWidth / img.naturalHeight);
            }
            if (!pxW) pxW = slot.offsetWidth > 80 ? slot.offsetWidth : fallbackWidth;
            const distScale = slot.dataset.stgeDist === 'close' ? 1.14 : (slot.dataset.stgeDist === 'far' ? 0.84 : 1.0);
            const widthPct = Math.min(58, ((pxW * distScale) / stageWidth) * 100);

            return { slot, idx, targetPct, x: targetPct, widthPct };
        });

        items.sort((a, b) => (a.targetPct - b.targetPct) || (a.idx - b.idx));
        const minEdge = 11;
        const maxEdge = 89;

        for (let i = 0; i < items.length; i++) {
            const halfW = items[i].widthPct * 0.42;
            items[i].x = Math.max(minEdge + halfW * 0.35, Math.min(maxEdge - halfW * 0.35, items[i].x));
        }
        for (let i = 1; i < items.length; i++) {
            const prev = items[i - 1];
            const curr = items[i];
            const requiredGap = Math.max(15, (prev.widthPct + curr.widthPct) * 0.36);
            if (curr.x - prev.x < requiredGap) {
                curr.x = prev.x + requiredGap;
            }
        }
        if (items.length > 0 && items[items.length - 1].x > maxEdge) {
            const overflow = items[items.length - 1].x - maxEdge;
            items[items.length - 1].x = maxEdge;
            for (let i = items.length - 2; i >= 0; i--) {
                const next = items[i + 1];
                const curr = items[i];
                const requiredGap = Math.max(15, (curr.widthPct + next.widthPct) * 0.36);
                curr.x = Math.min(curr.x, Math.max(minEdge, next.x - requiredGap));
            }
            if (overflow > 0 && items[0].x < minEdge) {
                const span = maxEdge - minEdge;
                items.forEach((it, i) => {
                    it.x = items.length === 1 ? 50 : minEdge + (span * i) / (items.length - 1);
                });
            }
        }

        for (const it of items) {
            it.slot.style.setProperty('--stge-pos-x', `${it.x.toFixed(1)}%`);
        }
    },

    setSpritePosition(speaker, position) {
        const pct = resolvePositionPercent(position);
        if (pct === null) return false;
        const posLabel = String(position || '').trim().toLowerCase();
        const who = String(speaker || '').trim();
        if (!who) return false;
        const actorId = this._resolveActorId(who);
        if (!actorId) return false;
        const st = this._getActorState(actorId);
        st.position = posLabel;
        st.targetX = pct;
        const slot = this._findActorSlot(actorId);
        if (slot) {
            slot.dataset.stgePos = posLabel;
            slot.dataset.stgeTargetX = String(pct);
            this._syncStageLayout();
        }
        return true;
    },

    setSpriteFrame(speaker, frame) {
        const frm = String(frame || '').trim().toLowerCase();
        if (!STAGE_FRAMES.includes(frm)) return false;
        const who = String(speaker || '').trim();
        if (!who) return false;
        if (/^(all|\*|全部|全员)$/i.test(who)) {
            if (this._actorStateMap) {
                for (const st of this._actorStateMap.values()) st.frame = frm;
            }
            const stage = document.getElementById('stge-stage');
            if (stage) {
                stage.querySelectorAll('.stge-actor-slot').forEach((slot) => {
                    slot.dataset.stgeFrame = frm;
                });
            }
            return true;
        }
        const actorId = this._resolveActorId(who);
        if (!actorId) return false;
        const st = this._getActorState(actorId);
        st.frame = frm;
        const slot = this._findActorSlot(actorId);
        if (slot) slot.dataset.stgeFrame = frm;
        return true;
    },

    setSpriteDistance(speaker, distance) {
        const dist = String(distance || '').trim().toLowerCase();
        if (!STAGE_DISTANCES.includes(dist)) return false;
        const who = String(speaker || '').trim();
        if (!who) return false;
        const actorId = this._resolveActorId(who);
        if (!actorId) return false;
        const st = this._getActorState(actorId);
        st.distance = dist;
        const slot = this._findActorSlot(actorId);
        if (slot) {
            if (dist === 'normal') delete slot.dataset.stgeDist;
            else slot.dataset.stgeDist = dist;
            this._syncStageLayout();
        }
        return true;
    },

    setSpriteSilhouette(speaker, enabled = true) {
        const who = String(speaker || '').trim();
        if (!who) return false;
        const flag = Boolean(enabled);
        if (/^(all|\*|全部|全员)$/i.test(who)) {
            if (this._actorStateMap) {
                for (const st of this._actorStateMap.values()) st.silhouette = flag;
            }
            const stage = document.getElementById('stge-stage');
            if (stage) {
                stage.querySelectorAll('.stge-actor-slot').forEach((slot) => {
                    if (flag) slot.dataset.stgeSilhouette = 'on';
                    else delete slot.dataset.stgeSilhouette;
                });
            }
            return true;
        }
        const actorId = this._resolveActorId(who);
        if (!actorId) return false;
        const st = this._getActorState(actorId);
        st.silhouette = flag;
        const slot = this._findActorSlot(actorId);
        if (slot) {
            if (flag) slot.dataset.stgeSilhouette = 'on';
            else delete slot.dataset.stgeSilhouette;
        }
        return true;
    },

    getSpritePositionPercent(speaker) {
        const who = String(speaker || '').trim();
        if (!who) return null;
        const actorId = this._resolveActorId(who);
        if (!actorId) return null;
        const slot = this._findActorSlot(actorId);
        if (!slot) {
            const st = this._actorStateMap?.get(actorId);
            return st?.targetX ?? 50;
        }
        const rawCss = slot.style.getPropertyValue('--stge-pos-x');
        if (rawCss && rawCss.endsWith('%')) {
            const n = Number(rawCss.slice(0, -1));
            if (Number.isFinite(n)) return n;
        }
        if (slot.dataset.stgeTargetX !== undefined) {
            const n = Number(slot.dataset.stgeTargetX);
            if (Number.isFinite(n)) return n;
        }
        const rect = slot.getBoundingClientRect();
        const stage = document.getElementById('stge-stage');
        const sw = stage?.clientWidth || window.innerWidth || 1280;
        if (rect.width > 0 && sw > 0) {
            return ((rect.left + rect.width / 2) / sw) * 100;
        }
        return 50;
    },

    async playSpriteAnim(speaker, anim) {
        const cleanAnim = String(anim || '').trim().toLowerCase();
        if (!cleanAnim) return false;
        const stage = document.getElementById('stge-stage');
        if (!stage) return false;
        const targets = [];
        const who = String(speaker || '').trim();
        if (/^(all|\*|全部|全员)$/i.test(who)) {
            targets.push(...[...stage.querySelectorAll('.stge-actor-slot')].filter(s => this._isSlotVisible(s)));
        } else {
            const actorId = this._resolveActorId(who);
            const slot = actorId ? this._findActorSlot(actorId) : null;
            if (slot) targets.push(slot);
        }
        if (targets.length === 0) return false;
        const animClasses = [
            'stge-anim-tremble', 'stge-anim-flinch', 'stge-anim-lean_in',
            'stge-anim-nod', 'stge-anim-breath', 'stge-anim-jump',
            'stge-anim-slump', 'stge-anim-step_back', 'stge-anim-bounce',
            'stge-anim-sway', 'stge-anim-collapse',
        ];
        const cls = `stge-anim-${cleanAnim}`;
        const durationMs = cleanAnim === 'breath' ? 2000 : (cleanAnim === 'lean_in' ? 1400 : (cleanAnim === 'sway' || cleanAnim === 'collapse' ? 1200 : 850));
        for (const el of targets) {
            el.classList.remove(...animClasses, ...ALL_ENTER_EXIT);
            void el.offsetWidth;
            el.classList.add(cls);
            if (el._stgeAnimTimer) clearTimeout(el._stgeAnimTimer);
            el._stgeAnimTimer = setTimeout(() => {
                el.classList.remove(cls);
                el._stgeAnimTimer = null;
            }, durationMs);
        }
        return true;
    },

    clearStageLayout() {
        const stage = document.getElementById('stge-stage');
        if (stage) {
            stage.querySelectorAll('.stge-actor-slot').forEach((slot) => {
                delete slot.dataset.stgePos;
                delete slot.dataset.stgeTargetX;
                delete slot.dataset.stgeDist;
                slot.dataset.stgeFrame = 'bust';
                delete slot.dataset.stgeSilhouette;
                slot.style.removeProperty('--stge-pos-x');
            });
        }
        if (this._actorStateMap) {
            for (const st of this._actorStateMap.values()) {
                st.position = null;
                st.targetX = null;
                st.distance = 'normal';
                st.frame = 'bust';
                st.silhouette = false;
            }
        }
    },

    async setSpriteVisibility(speaker, visible, expression = null, position = null, distance = null, { transition = 'fade', silhouette = null, frame = null, instant = false } = {}) {
        const who = String(speaker || '').trim();
        if (!who) return false;

        if (!visible && /^(all|\*|全部|全员)$/i.test(who)) {
            this.hideAllSpritesImmediate();
            return true;
        }

        const resolved = this.resolveCharacter(who);
        const actorId = this._resolveActorId(who);
        if (!actorId) return false;

        const enterCls = (transition === 'none' || instant)
            ? null
            : (transition === 'slide_left'
                ? 'stge-enter-slide-left'
                : (transition === 'slide_right' ? 'stge-enter-slide-right' : 'stge-actor-fade-in'));

        const st = this._getActorState(actorId);
        st.name = resolved?.name || who;

        if (visible) {
            const available = await this.getAvailableExpressionLabels(resolved?.name || who);
            if (!available.length) return false;

            this._hiddenActorIds.delete(actorId);
            this._shownActorIds.add(actorId);
            st.visible = true;

            const slot = this._getOrCreateActorSlot(actorId, st.name);
            if (!slot) return false;

            if (slot._stgeExitTimer) {
                clearTimeout(slot._stgeExitTimer);
                slot._stgeExitTimer = null;
            }
            const wasHidden = !this._isSlotVisible(slot);

            if (silhouette === true) st.silhouette = true;
            else if (silhouette === false) st.silhouette = false;

            if (position) {
                const pct = resolvePositionPercent(position);
                if (pct !== null) {
                    st.position = String(position).trim().toLowerCase();
                    st.targetX = pct;
                }
            }
            if (distance && STAGE_DISTANCES.includes(String(distance).trim().toLowerCase())) {
                st.distance = String(distance).trim().toLowerCase();
            }
            if (frame && STAGE_FRAMES.includes(String(frame).trim().toLowerCase())) {
                st.frame = String(frame).trim().toLowerCase();
            } else if (wasHidden || !st.frame) {
                st.frame = 'bust';
            }

            this._applyStateToSlot(slot, st);
            slot.classList.remove('stge-actor-hidden', 'stge-exit-fade', 'stge-exit-slide-left', 'stge-exit-slide-right');
            slot.classList.add('stge-actor-visible');
            this._syncStageLayout();

            const hasExistingImg = Boolean(slot.querySelector('.stge-actor-sprite[src]'));
            if (wasHidden && enterCls) {
                if (hasExistingImg) {
                    this._playEnterAnimation(slot, enterCls);
                } else {
                    slot._stgePendingEnterCls = enterCls;
                }
            }

            const targetExpr = expression || (!hasExistingImg ? (this._lastAppliedExpression.get(actorId)?.expression || 'neutral') : null);
            if (targetExpr) {
                await this.triggerExternalExpression(who, targetExpr, { force: !hasExistingImg, instant: instant || !hasExistingImg });
            }
            await this.focusStageSpeaker(who);
            return true;
        }

        // Hide path
        this._shownActorIds.delete(actorId);
        this._hiddenActorIds.add(actorId);
        st.visible = false;

        const slot = this._findActorSlot(actorId);
        if (!slot) return true;

        if (slot._stgeExitTimer) {
            clearTimeout(slot._stgeExitTimer);
            slot._stgeExitTimer = null;
        }
        if (slot._stgeEnterTimer) {
            clearTimeout(slot._stgeEnterTimer);
            slot._stgeEnterTimer = null;
        }
        slot._stgePendingEnterCls = null;

        const stage = document.getElementById('stge-stage');
        const noAnim = instant || transition === 'none' || Boolean(stage?.classList.contains('stge-no-transition')) || !this._isSlotVisible(slot);

        if (noAnim) {
            slot.classList.remove('stge-actor-visible', 'stge-sprite-focus', 'stge-sprite-defocus', ...ALL_ENTER_EXIT);
            slot.classList.add('stge-actor-hidden');
            this._syncStageLayout();
            return true;
        }

        const exitCls = transition === 'slide_left'
            ? 'stge-exit-slide-left'
            : (transition === 'slide_right' ? 'stge-exit-slide-right' : 'stge-exit-fade');
        const exitDuration = exitCls === 'stge-exit-fade' ? 220 : 260;

        slot.classList.remove(...ALL_ENTER_EXIT);
        void slot.offsetWidth;
        slot.classList.add(exitCls);
        slot._stgeExitTimer = setTimeout(() => {
            slot._stgeExitTimer = null;
            slot.classList.remove('stge-actor-visible', 'stge-sprite-focus', 'stge-sprite-defocus', exitCls);
            slot.classList.add('stge-actor-hidden');
            this._syncStageLayout();
        }, exitDuration);
        return true;
    },
};
