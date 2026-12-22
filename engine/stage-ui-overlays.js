/**
 * Choice overlay, floor-end bar, and @ending curtain card methods for StageRenderer.
 */
export const stageUiOverlayMethods = {
    showChoices(options = [], { chosenLabels = [], tamper = null, attachTamper = null, applyLocks = null, applyVisibility = null, attachTimer = null } = {}) {
        const stripChoicePrefix = (s) => String(s || '').trim().replace(/^[A-Za-z0-9]+s*[:：]s*/, '').trim();
        const chosenSet = new Set();
        for (const s of (chosenLabels || [])) {
            const clean = String(s || '').trim();
            if (!clean) continue;
            chosenSet.add(clean);
            const stripped = stripChoicePrefix(clean);
            if (stripped) chosenSet.add(stripped);
        }
        this.setFloorEndBarVisible(false);
        this.hideChoices();
        if (!this.choiceOverlayEl || !Array.isArray(options) || options.length === 0) {
            return Promise.resolve(null);
        }
        this.choiceOverlayEl.innerHTML = '';
        return new Promise((resolve) => {
            this._choiceResolver = resolve;
            options.forEach((opt, i) => {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'stge-choice-btn';
                const label = opt.label || opt.raw || `选项 ${i + 1}`;
                const rawStr = String(opt.raw || '').trim();
                const isChosen = chosenSet.has(label) || (rawStr && chosenSet.has(rawStr)) || chosenSet.has(stripChoicePrefix(rawStr || label));
                btn.textContent = label;
                if (isChosen) {
                    btn.classList.add('is-chosen');
                }
                btn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    const res = this._choiceResolver;
                    this._choiceResolver = null;
                    this.hideChoices();
                    if (res) res(opt);
                });
                this.choiceOverlayEl.appendChild(btn);
            });
            this.choiceOverlayEl.classList.add('is-visible');
            this.choiceOverlayEl.setAttribute('aria-hidden', 'false');
            if (typeof applyVisibility === 'function') applyVisibility(this.choiceOverlayEl);
            if (typeof applyLocks === 'function') applyLocks(this.choiceOverlayEl);
            if (tamper && typeof attachTamper === 'function') {
                this._choiceTamperCleanup = attachTamper(this.choiceOverlayEl, options, tamper, (opt) => {
                    const res = this._choiceResolver;
                    this._choiceResolver = null;
                    this.hideChoices();
                    if (res) res(opt);
                });
            }
            if (typeof attachTimer === 'function') {
                this._choiceTimerCleanup = attachTimer(this.choiceOverlayEl, options, (opt) => {
                    const res = this._choiceResolver;
                    this._choiceResolver = null;
                    this.hideChoices();
                    if (res) res(opt);
                });
            }
        });
    },

    isChoiceVisible() {
        return Boolean(this.choiceOverlayEl?.classList?.contains('is-visible'));
    },

    setFloorEndBarVisible(visible) {
        if (!this.floorEndBarEl) return;
        const show = Boolean(visible);
        if (show) {
            const activeMes = document.querySelector('#chat .mes.stge-floor-active') || document.querySelector('#chat .mes:last-child');
            if (activeMes) {
                const rect = activeMes.getBoundingClientRect();
                if (rect.height > 20 && rect.top > 80 && rect.top < window.innerHeight - 20) {
                    const bottomOffset = Math.max(90, Math.round(window.innerHeight - rect.top + 10));
                    this.floorEndBarEl.style.bottom = `${bottomOffset}px`;
                } else {
                    this.floorEndBarEl.style.removeProperty('bottom');
                }
            } else {
                this.floorEndBarEl.style.removeProperty('bottom');
            }
        }
        this.floorEndBarEl.classList.toggle('is-visible', show);
        this.floorEndBarEl.setAttribute('aria-hidden', show ? 'false' : 'true');
    },

    hideChoices() {
        if (this._choiceTamperCleanup) {
            try { this._choiceTamperCleanup(); } catch { /* ignore */ }
            this._choiceTamperCleanup = null;
        }
        if (this._choiceTimerCleanup) {
            try { this._choiceTimerCleanup(); } catch { /* ignore */ }
            this._choiceTimerCleanup = null;
        }
        if (this._choiceResolver) {
            const res = this._choiceResolver;
            this._choiceResolver = null;
            res(null);
        }
        if (!this.choiceOverlayEl) return;
        this.choiceOverlayEl.classList.remove('is-visible');
        this.choiceOverlayEl.setAttribute('aria-hidden', 'true');
        this.choiceOverlayEl.innerHTML = '';
    },

    hideEndingCard() {
        this._clearTimer('endingSlide');
        if (this._endingKeyHandler) {
            window.removeEventListener('keydown', this._endingKeyHandler, true);
            this._endingKeyHandler = null;
        }
        if (this._endingOverlayEl) {
            this._endingOverlayEl.remove();
            this._endingOverlayEl = null;
        }
    },

    showEndingCard({ endType = 'normal', title = 'THE END', subtitle = '', latestAnchor = '', cgSlides = [], slideDurationMs = 5000, onRewind = null, onEpilogue = null, onOpenTree = null } = {}) {
        this.hideEndingCard();
        const type = String(endType || 'normal').toLowerCase();
        const labelMap = { true: 'TRUE END', happy: 'HAPPY END', good: 'GOOD END', normal: 'NORMAL END', bad: 'BAD END', secret: 'SECRET END' };
        const badgeText = labelMap[type] || 'THE END';
        const validSlides = (type === 'true' || type === 'good')
            ? (Array.isArray(cgSlides) ? cgSlides.filter(s => s && s.url) : [])
            : [];
        const hasSlideshow = validSlides.length > 0;

        const el = document.createElement('div');
        el.id = 'stge-ending-overlay';
        el.className = `stge-ending-overlay is-${type}${hasSlideshow ? ' is-slideshow' : ''}`;
        const safe = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const safeAttr = (s) => safe(s).replace(/"/g, '&quot;');

        const reelHtml = hasSlideshow ? `
            <div class="stge-ending-reel" aria-label="结局回忆放映">
                <div class="stge-ending-reel-stage">
                    ${validSlides.map((s, idx) => `<img class="stge-ending-slide${idx === 0 ? ' is-active' : ''}" data-slide-idx="${idx}" src="${safeAttr(s.url)}" alt="" />`).join('')}
                </div>
                <div class="stge-ending-reel-vignette"></div>
                <div class="stge-ending-reel-top">
                    <div class="stge-ending-reel-tag">${badgeText} · 回忆放映 <span class="stge-ending-reel-counter">1 / ${validSlides.length}</span></div>
                    <button type="button" class="menu_button stge-ending-skip-btn" data-end-skip="1"><i class="fa-solid fa-forward-step"></i> 跳过放映</button>
                </div>
                <div class="stge-ending-reel-bottom">
                    <div class="stge-ending-reel-caption">${safe(validSlides[0]?.desc || '')}</div>
                    ${validSlides.length > 1 ? `<div class="stge-ending-dots">${validSlides.map((_, idx) => `<span class="stge-ending-dot${idx === 0 ? ' is-active' : ''}" data-dot-idx="${idx}"></span>`).join('')}</div>` : ''}
                    <div class="stge-ending-reel-hint">点击画面切换下一张 · 按 Esc 或点击右上角跳过</div>
                </div>
            </div>
        ` : '';

        el.innerHTML = `
            ${reelHtml}
            <div class="stge-ending-card">
                <div class="stge-ending-badge">${badgeText}</div>
                <div class="stge-ending-title">${safe(title)}</div>
                ${subtitle ? `<div class="stge-ending-sub">${safe(subtitle)}</div>` : ''}
                <div class="stge-ending-actions">
                    ${latestAnchor ? `<button type="button" class="menu_button stge-ending-btn is-primary" data-end-act="rewind"><i class="fa-solid fa-clock-rotate-left"></i> 回溯至「${safe(latestAnchor)}」</button>` : ''}
                    ${type !== 'bad' ? '<button type="button" class="menu_button stge-ending-btn is-primary" data-end-act="epilogue"><i class="fa-solid fa-feather-pointed"></i> 进入日后谈</button>' : ''}
                    <button type="button" class="menu_button stge-ending-btn" data-end-act="tree"><i class="fa-solid fa-diagram-project"></i> 剧情分支树</button>
                    <button type="button" class="menu_button stge-ending-btn" data-end-act="close"><i class="fa-solid fa-xmark"></i> 返回舞台</button>
                </div>
            </div>
        `;
        document.body.appendChild(el);
        this._endingOverlayEl = el;
        requestAnimationFrame(() => el.classList.add('is-visible'));

        let inSlideshow = hasSlideshow;
        let slideIdx = 0;
        const stepMs = Math.max(1800, Number(slideDurationMs) || 5000);

        const enterCardPhase = () => {
            if (!inSlideshow) return;
            inSlideshow = false;
            this._clearTimer('endingSlide');
            el.classList.remove('is-slideshow');
            el.classList.add('is-reel-backdrop');
        };

        const showSlide = (nextIdx) => {
            if (!inSlideshow) return;
            if (nextIdx >= validSlides.length) {
                enterCardPhase();
                return;
            }
            slideIdx = nextIdx;
            el.querySelectorAll('.stge-ending-slide').forEach((img, idx) => {
                img.classList.toggle('is-active', idx === slideIdx);
            });
            el.querySelectorAll('.stge-ending-dot').forEach((dot, idx) => {
                dot.classList.toggle('is-active', idx === slideIdx);
            });
            const counterEl = el.querySelector('.stge-ending-reel-counter');
            if (counterEl) counterEl.textContent = `${slideIdx + 1} / ${validSlides.length}`;
            const capEl = el.querySelector('.stge-ending-reel-caption');
            if (capEl) capEl.textContent = validSlides[slideIdx]?.desc || '';

            this._scheduleTimer('endingSlide', () => {
                showSlide(slideIdx + 1);
            }, stepMs);
        };

        if (hasSlideshow) {
            this._scheduleTimer('endingSlide', () => {
                showSlide(1);
            }, stepMs);

            const skipBtn = el.querySelector('[data-end-skip]');
            skipBtn?.addEventListener('click', (e) => {
                e.stopPropagation();
                enterCardPhase();
            });

            const reelEl = el.querySelector('.stge-ending-reel');
            reelEl?.addEventListener('click', (e) => {
                if (!inSlideshow) return;
                if (e.target.closest('[data-end-skip]')) return;
                e.stopPropagation();
                showSlide(slideIdx + 1);
            });

            this._endingKeyHandler = (e) => {
                if (!inSlideshow) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    enterCardPhase();
                } else if (e.key === ' ' || e.key === 'ArrowRight' || e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    showSlide(slideIdx + 1);
                }
            };
            window.addEventListener('keydown', this._endingKeyHandler, true);
        }

        return new Promise((resolve) => {
            const finish = (act) => {
                this.hideEndingCard();
                resolve(act);
            };
            el.addEventListener('click', (e) => {
                if (inSlideshow) return;
                if (e.target === el || e.target.closest('.stge-ending-reel')) finish('close');
            });
            el.querySelectorAll('[data-end-act]').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    e.stopPropagation();
                    const act = btn.dataset.endAct;
                    finish(act);
                    if (act === 'rewind') await onRewind?.();
                    else if (act === 'epilogue') await onEpilogue?.();
                    else if (act === 'tree') await onOpenTree?.();
                });
            });
        });
    },

};
