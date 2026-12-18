import { resolvePositionPercent, STAGE_DISTANCES, STAGE_FRAMES } from '../constants.js';

export const promeStageMethods = {
    _isPromeActive() {
        const settings = this._getExtensionSettings()['Prome-VN-Extension'];
        return Boolean(settings?.enableVN_UI && document.body.classList.contains('prome-vn-active'));
    },

    async _loadNativeExpressionsModule() {
        if (!this._expressionsModPromise) {
            this._expressionsModPromise = import('../../expressions/index.js').catch(() => null);
        }
        return this._expressionsModPromise;
    },

    async _loadPromeBusModule() {
        if (!this._promeBusPromise) {
            this._promeBusPromise = import('../../Prome-VN-Extension/core/bus.js').catch(() => null);
        }
        return this._promeBusPromise;
    },

    clearHiddenSprites() {
        this._allSpritesHidden = false;
        this._hiddenActorIds.clear();
        this._shownActorIds.clear();
    },

    hideAllSpritesImmediate() {
        const allEnterExit = ['stge-prome-fade-in', 'stge-enter-slide-left', 'stge-enter-slide-right', 'stge-exit-slide-left', 'stge-exit-slide-right'];
        this._allSpritesHidden = true;
        this._shownActorIds.clear();
        this._hiddenActorIds.clear();
        this._ensurePromeStageObserver();
        document.querySelectorAll('#prome-stage .prome-actor-slot').forEach((slot) => {
            if (slot._stgeExitTimer) { clearTimeout(slot._stgeExitTimer); slot._stgeExitTimer = null; }
            slot.classList.remove('stge-prome-visible', ...allEnterExit);
            slot.classList.add('stge-prome-hidden');
            if (slot.dataset.actorId) this._hiddenActorIds.add(slot.dataset.actorId);
        });
        this._syncPromeStageLayout();
        const holder = document.querySelector('#expression-holder, .expression-holder');
        if (holder) holder.style.display = 'none';
    },

    _isActorIdShown(actorId) {
        if (!actorId) return false;
        if (this._hiddenActorIds.has(actorId)) return false;
        if (this._shownActorIds.has(actorId)) return true;
        if (actorId.startsWith('persona:') && this._shownActorIds.has('persona')) return true;
        return false;
    },

    _isPromeSlotVisible(slot) {
        if (!slot || slot.style.display === 'none') return false;
        if (slot.classList.contains('stge-prome-hidden')) return false;
        if (typeof document !== 'undefined' && document.body?.classList.contains('stge-enabled')) {
            return slot.classList.contains('stge-prome-visible');
        }
        return true;
    },

    _syncPromeSlotVisibility(slot) {
        if (!slot) return false;
        const actorId = slot.dataset.actorId || '';
        const shouldShow = this._isActorIdShown(actorId);
        let changed = false;
        if (shouldShow) {
            if (slot.classList.contains('stge-prome-hidden')) {
                slot.classList.remove('stge-prome-hidden');
                changed = true;
            }
            if (!slot.classList.contains('stge-prome-visible')) {
                slot.classList.add('stge-prome-visible');
                changed = true;
            }
        } else if (this._hiddenActorIds.has(actorId) || this._allSpritesHidden || document.body?.classList.contains('stge-enabled')) {
            if (slot.classList.contains('stge-prome-visible')) {
                slot.classList.remove('stge-prome-visible', 'stge-prome-fade-in');
                changed = true;
            }
            if (!slot.classList.contains('stge-prome-hidden')) {
                slot.classList.add('stge-prome-hidden');
                changed = true;
            }
        }
        return changed;
    },

    _ensurePromeStageObserver() {
        if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return;
        const stage = document.getElementById('prome-stage');
        const desiredTarget = stage || document.body;
        if (!desiredTarget) return;
        if (this._promeStageObserver && this._promeStageObservedEl === desiredTarget) return;
        if (this._promeStageObserver) {
            this._promeStageObserver.disconnect();
            this._promeStageObserver = null;
        }
        this._promeStageObservedEl = desiredTarget;
        this._promeStageObserver = new MutationObserver((mutations) => {
            const liveStage = document.getElementById('prome-stage');
            if (liveStage && this._promeStageObservedEl !== liveStage) {
                this._ensurePromeStageObserver();
                this.reapplyHiddenSprites();
                return;
            }
            if (!document.body?.classList.contains('stge-enabled') && !this._allSpritesHidden && this._hiddenActorIds.size === 0) return;
            let changed = false;
            for (const m of mutations) {
                if (m.type === 'attributes' && m.target instanceof Element && m.target.matches?.('.prome-actor-slot')) {
                    if (this._syncPromeSlotVisibility(m.target)) changed = true;
                    continue;
                }
                for (const node of m.addedNodes) {
                    if (!(node instanceof Element)) continue;
                    const slots = node.matches?.('.prome-actor-slot')
                        ? [node]
                        : [...(node.querySelectorAll?.('.prome-actor-slot') || [])];
                    for (const slot of slots) {
                        if (this._syncPromeSlotVisibility(slot)) changed = true;
                    }
                }
            }
            if (changed) this._syncPromeStageLayout();
        });
        this._promeStageObserver.observe(desiredTarget, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
    },

    _resolvePromeActorId(speaker) {
        if (!speaker) return null;
        const resolved = this.resolveCharacter(speaker);
        if (resolved?.isUser) {
            const userSlot = document.querySelector('#prome-stage .prome-actor-slot[data-actor-id^="persona:"]');
            return userSlot?.getAttribute('data-actor-id') || null;
        }
        if (resolved?.actorId) return resolved.actorId;
        const target = String(speaker).trim().toLowerCase();
        for (const slot of document.querySelectorAll('#prome-stage .prome-actor-slot[data-actor-name]')) {
            if ((slot.dataset.actorName || '').trim().toLowerCase() === target) return slot.dataset.actorId || null;
        }
        return null;
    },

    async focusPromeSpeaker(speaker) {
        if (!this._isPromeActive() || !speaker) return false;
        const actorId = this._resolvePromeActorId(speaker);
        if (!actorId) return false;
        const bus = await this._loadPromeBusModule();
        if (typeof bus?.emitPromeEvent !== 'function') return false;
        bus.emitPromeEvent(bus.PROME_SPEAKER_CHANGED || 'PROME_SPEAKER_CHANGED', { actorId });
        return true;
    },

    reapplyHiddenSprites() {
        if (this._allSpritesHidden && this._shownActorIds.size === 0) {
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (holder && holder.style.display !== 'none') holder.style.display = 'none';
        }
        this._ensurePromeStageObserver();
        for (const slot of document.querySelectorAll('#prome-stage .prome-actor-slot')) {
            this._syncPromeSlotVisibility(slot);
        }
        this._syncPromeStageLayout();
    },

    _syncPromeStageLayout() {
        const stage = document.getElementById('prome-stage');
        if (!stage) return;
        const visibleSlots = [...stage.querySelectorAll('.prome-actor-slot')]
            .filter(s => this._isPromeSlotVisible(s));
        const hasExplicit = visibleSlots.some(s => s.dataset.stgeTargetX !== undefined || s.dataset.stgePos);
        stage.classList.toggle('stge-stage-positioned', hasExplicit);
        if (!hasExplicit || visibleSlots.length === 0) {
            visibleSlots.forEach(s => s.style.removeProperty('--stge-pos-x'));
            return;
        }

        const stageWidth = stage.clientWidth || window.innerWidth || 1280;
        const fallbackHeight = (stage.clientHeight || window.innerHeight || 720) * 0.9;
        const fallbackWidth = fallbackHeight * 0.45;

        const defaultSpreadByCount = {
            1: [50],
            2: [26, 74],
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

            const img = slot.querySelector('.prome-actor-sprite:not(.prome-sprite-outgoing)');
            let pxW = 0;
            if (img?.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
                pxW = img.offsetWidth || fallbackHeight * (img.naturalWidth / img.naturalHeight);
            }
            if (!pxW) pxW = slot.offsetWidth > 80 ? slot.offsetWidth : fallbackWidth;
            const distScale = slot.dataset.stgeDist === 'close' ? 1.14 : (slot.dataset.stgeDist === 'far' ? 0.84 : 1.0);
            const widthPct = Math.min(58, ((pxW * distScale) / stageWidth) * 100);

            return { slot, idx, targetPct, x: targetPct, widthPct };
        });

        // Sort left-to-right preserving original DOM order on ties, then enforce minimum non-overlapping gap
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
        if (this._isPromeActive()) {
            const actorId = this._resolvePromeActorId(who);
            const slot = actorId ? document.querySelector(`#prome-stage .prome-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`) : null;
            if (!slot) return false;
            slot.dataset.stgePos = posLabel;
            slot.dataset.stgeTargetX = String(pct);
            this._syncPromeStageLayout();
            return true;
        }
        const resolved = this.resolveCharacter(who);
        if (!resolved?.isUser) {
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (!holder) return false;
            holder.dataset.stgePos = posLabel;
            holder.style.setProperty('--stge-pos-x', `${pct}%`);
            return true;
        }
        return false;
    },

    setSpriteFrame(speaker, frame) {
        const frm = String(frame || '').trim().toLowerCase();
        if (!STAGE_FRAMES.includes(frm)) return false;
        const who = String(speaker || '').trim();
        if (!who) return false;
        if (/^(all|\*|全部|全员)$/i.test(who)) {
            if (this._isPromeActive()) {
                document.querySelectorAll('#prome-stage .prome-actor-slot').forEach((slot) => {
                    slot.dataset.stgeFrame = frm;
                });
            }
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (holder) {
                holder.dataset.stgeFrame = frm;
            }
            return true;
        }
        if (this._isPromeActive()) {
            const actorId = this._resolvePromeActorId(who);
            const slot = actorId ? document.querySelector(`#prome-stage .prome-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`) : null;
            if (!slot) return false;
            slot.dataset.stgeFrame = frm;
            return true;
        }
        const resolved = this.resolveCharacter(who);
        if (!resolved?.isUser) {
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (!holder) return false;
            holder.dataset.stgeFrame = frm;
            return true;
        }
        return false;
    },

    setSpriteDistance(speaker, distance) {
        const dist = String(distance || '').trim().toLowerCase();
        if (!STAGE_DISTANCES.includes(dist)) return false;
        const who = String(speaker || '').trim();
        if (!who) return false;
        if (this._isPromeActive()) {
            const actorId = this._resolvePromeActorId(who);
            const slot = actorId ? document.querySelector(`#prome-stage .prome-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`) : null;
            if (!slot) return false;
            slot.dataset.stgeDist = dist;
            this._syncPromeStageLayout();
            return true;
        }
        const resolved = this.resolveCharacter(who);
        if (!resolved?.isUser) {
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (!holder) return false;
            holder.dataset.stgeDist = dist;
            return true;
        }
        return false;
    },

    setSpriteSilhouette(speaker, enabled = true) {
        const who = String(speaker || '').trim();
        if (!who) return false;
        const flag = Boolean(enabled);
        if (/^(all|\*|全部|全员)$/i.test(who)) {
            if (this._isPromeActive()) {
                document.querySelectorAll('#prome-stage .prome-actor-slot').forEach((slot) => {
                    if (flag) slot.dataset.stgeSilhouette = 'on';
                    else delete slot.dataset.stgeSilhouette;
                });
            }
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (holder) {
                if (flag) holder.dataset.stgeSilhouette = 'on';
                else delete holder.dataset.stgeSilhouette;
            }
            return true;
        }
        if (this._isPromeActive()) {
            const actorId = this._resolvePromeActorId(who);
            const slot = actorId ? document.querySelector(`#prome-stage .prome-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`) : null;
            if (!slot) return false;
            if (flag) slot.dataset.stgeSilhouette = 'on';
            else delete slot.dataset.stgeSilhouette;
            return true;
        }
        const resolved = this.resolveCharacter(who);
        if (!resolved?.isUser) {
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (!holder) return false;
            if (flag) holder.dataset.stgeSilhouette = 'on';
            else delete holder.dataset.stgeSilhouette;
            return true;
        }
        return false;
    },

    getSpritePositionPercent(speaker) {
        const who = String(speaker || '').trim();
        if (!who) return null;
        if (this._isPromeActive()) {
            const actorId = this._resolvePromeActorId(who);
            const slot = actorId ? document.querySelector(`#prome-stage .prome-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`) : null;
            if (!slot) return null;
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
            const stage = document.getElementById('prome-stage');
            const sw = stage?.clientWidth || window.innerWidth || 1280;
            if (rect.width > 0 && sw > 0) {
                return ((rect.left + rect.width / 2) / sw) * 100;
            }
            return 50;
        }
        const holder = document.querySelector('#expression-holder, .expression-holder');
        if (!holder) return null;
        const rawCss = holder.style.getPropertyValue('--stge-pos-x');
        if (rawCss && rawCss.endsWith('%')) {
            const n = Number(rawCss.slice(0, -1));
            if (Number.isFinite(n)) return n;
        }
        return resolvePositionPercent(holder.dataset.stgePos) ?? 50;
    },

    playSpriteAnim(speaker, anim) {
        const cleanAnim = String(anim || '').trim().toLowerCase();
        if (!cleanAnim) return false;
        const targets = [];
        const who = String(speaker || '').trim();
        if (/^(all|\*|全部|全员)$/i.test(who)) {
            if (this._isPromeActive()) {
                targets.push(...[...document.querySelectorAll('#prome-stage .prome-actor-slot')].filter(s => this._isPromeSlotVisible(s)));
            } else {
                const holder = document.querySelector('#expression-holder, .expression-holder');
                if (holder) targets.push(holder);
            }
        } else if (this._isPromeActive()) {
            const actorId = this._resolvePromeActorId(who);
            const slot = actorId ? document.querySelector(`#prome-stage .prome-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`) : null;
            if (slot) targets.push(slot);
        } else {
            const resolved = this.resolveCharacter(who);
            if (!resolved?.isUser) {
                const holder = document.querySelector('#expression-holder, .expression-holder');
                if (holder) targets.push(holder);
            }
        }
        if (targets.length === 0) return false;
        const animClasses = ['stge-anim-tremble', 'stge-anim-flinch', 'stge-anim-lean_in', 'stge-anim-nod', 'stge-anim-breath', 'stge-anim-jump', 'stge-anim-slump', 'stge-anim-step_back', 'stge-anim-bounce', 'stge-anim-sway', 'stge-anim-collapse'];
        const enterClasses = ['stge-prome-fade-in', 'stge-enter-slide-left', 'stge-enter-slide-right'];
        const cls = `stge-anim-${cleanAnim}`;
        const durationMs = cleanAnim === 'breath' ? 2000 : (cleanAnim === 'lean_in' ? 1400 : (cleanAnim === 'sway' || cleanAnim === 'collapse' ? 1200 : 850));
        for (const el of targets) {
            el.classList.remove(...animClasses, ...enterClasses);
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
        const stage = document.getElementById('prome-stage');
        if (stage) {
            stage.classList.remove('stge-stage-positioned');
            stage.querySelectorAll('.prome-actor-slot').forEach((slot) => {
                delete slot.dataset.stgePos;
                delete slot.dataset.stgeTargetX;
                delete slot.dataset.stgeDist;
                delete slot.dataset.stgeFrame;
                delete slot.dataset.stgeSilhouette;
                slot.style.removeProperty('--stge-pos-x');
            });
        }
        const holder = document.querySelector('#expression-holder, .expression-holder');
        if (holder) {
            delete holder.dataset.stgePos;
            delete holder.dataset.stgeDist;
            delete holder.dataset.stgeFrame;
            delete holder.dataset.stgeSilhouette;
            holder.style.removeProperty('--stge-pos-x');
        }
    },

    async setSpriteVisibility(speaker, visible, expression = null, position = null, distance = null, { transition = 'fade', silhouette = null, frame = null } = {}) {
        const who = String(speaker || '').trim();
        if (!who) return false;
        const enterCls = transition === 'none'
            ? null
            : (transition === 'slide_left'
                ? 'stge-enter-slide-left'
                : (transition === 'slide_right' ? 'stge-enter-slide-right' : 'stge-prome-fade-in'));
        const allEnterExit = ['stge-prome-fade-in', 'stge-enter-slide-left', 'stge-enter-slide-right', 'stge-exit-slide-left', 'stge-exit-slide-right'];

        if (!visible && /^(all|\*|全部|全员)$/i.test(who)) {
            this.hideAllSpritesImmediate();
            return true;
        }
        const resolved = this.resolveCharacter(who);
        const actorId = this._resolvePromeActorId(who);
        const effectiveActorId = actorId || (resolved?.isUser ? 'persona' : null);
        if (effectiveActorId) {
            if (visible) {
                this._hiddenActorIds.delete(effectiveActorId);
                this._shownActorIds.add(effectiveActorId);
            } else {
                this._shownActorIds.delete(effectiveActorId);
                this._hiddenActorIds.add(effectiveActorId);
            }
            this._ensurePromeStageObserver();
        }
        if (this._isPromeActive()) {
            this._ensurePromeStageObserver();
            const slot = actorId ? document.querySelector(`#prome-stage .prome-actor-slot[data-actor-id="${CSS.escape(actorId)}"]`) : null;
            if (visible) {
                let wasHidden = false;
                if (slot) {
                    if (slot._stgeExitTimer) { clearTimeout(slot._stgeExitTimer); slot._stgeExitTimer = null; }
                    if (silhouette === true) slot.dataset.stgeSilhouette = 'on';
                    else if (silhouette === false) delete slot.dataset.stgeSilhouette;
                    wasHidden = !this._isPromeSlotVisible(slot);
                    slot.classList.remove('stge-prome-hidden');
                    slot.classList.add('stge-prome-visible');
                }
                if (position) this.setSpritePosition(who, position);
                if (distance) this.setSpriteDistance(who, distance);
                if (frame) this.setSpriteFrame(who, frame);
                else if (wasHidden || (slot && !slot.dataset.stgeFrame)) this.setSpriteFrame(who, 'bust');
                this._syncPromeStageLayout();
                if (slot && wasHidden && enterCls) {
                    slot.classList.remove(...allEnterExit);
                    void slot.offsetWidth;
                    slot.classList.add(enterCls);
                    if (slot._stgeEnterTimer) { clearTimeout(slot._stgeEnterTimer); slot._stgeEnterTimer = null; }
                    const clearEnter = () => {
                        if (slot._stgeEnterTimer) { clearTimeout(slot._stgeEnterTimer); slot._stgeEnterTimer = null; }
                        slot.classList.remove(enterCls);
                    };
                    slot.addEventListener('animationend', clearEnter, { once: true });
                    slot._stgeEnterTimer = setTimeout(clearEnter, 450);
                }
                if (expression) await this.triggerExternalExpression(who, expression);
                await this.focusPromeSpeaker(who);
            } else {
                if (slot) {
                    if (slot._stgeExitTimer) { clearTimeout(slot._stgeExitTimer); slot._stgeExitTimer = null; }
                    slot.classList.remove(...allEnterExit);
                    if (transition === 'slide_left' || transition === 'slide_right') {
                        const exitCls = transition === 'slide_left' ? 'stge-exit-slide-left' : 'stge-exit-slide-right';
                        void slot.offsetWidth;
                        slot.classList.add(exitCls);
                        slot._stgeExitTimer = setTimeout(() => {
                            slot._stgeExitTimer = null;
                            slot.classList.remove('stge-prome-visible', exitCls);
                            slot.classList.add('stge-prome-hidden');
                            this._syncPromeStageLayout();
                        }, 260);
                    } else {
                        slot.classList.remove('stge-prome-visible');
                        slot.classList.add('stge-prome-hidden');
                    }
                }
                this._syncPromeStageLayout();
            }
            return Boolean(slot || effectiveActorId);
        }
        if (!resolved?.isUser) {
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (holder) {
                if (holder._stgeExitTimer) { clearTimeout(holder._stgeExitTimer); holder._stgeExitTimer = null; }
                holder.classList.remove(...allEnterExit);
                if (visible) {
                    const wasHidden = holder.style.display === 'none' || getComputedStyle(holder).display === 'none';
                    if (silhouette === true) holder.dataset.stgeSilhouette = 'on';
                    else if (silhouette === false) delete holder.dataset.stgeSilhouette;
                    if (position) this.setSpritePosition(who, position);
                    if (distance) this.setSpriteDistance(who, distance);
                    if (frame) this.setSpriteFrame(who, frame);
                    else if (wasHidden || !holder.dataset.stgeFrame) this.setSpriteFrame(who, 'bust');
                    holder.style.display = '';
                    if (wasHidden && enterCls) {
                        void holder.offsetWidth;
                        holder.classList.add(enterCls);
                        if (holder._stgeEnterTimer) { clearTimeout(holder._stgeEnterTimer); holder._stgeEnterTimer = null; }
                        const clearEnter = () => {
                            if (holder._stgeEnterTimer) { clearTimeout(holder._stgeEnterTimer); holder._stgeEnterTimer = null; }
                            holder.classList.remove(enterCls);
                        };
                        holder.addEventListener('animationend', clearEnter, { once: true });
                        holder._stgeEnterTimer = setTimeout(clearEnter, 450);
                    }
                } else {
                    if (transition === 'slide_left' || transition === 'slide_right') {
                        const exitCls = transition === 'slide_left' ? 'stge-exit-slide-left' : 'stge-exit-slide-right';
                        void holder.offsetWidth;
                        holder.classList.add(exitCls);
                        holder._stgeExitTimer = setTimeout(() => {
                            holder._stgeExitTimer = null;
                            holder.style.display = 'none';
                            holder.classList.remove(exitCls);
                        }, 260);
                    } else {
                        holder.style.display = 'none';
                    }
                }
            }
            if (visible && expression) await this.triggerExternalExpression(who, expression);
            return Boolean(holder);
        }
        return false;
    },
};
