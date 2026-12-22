/**
 * Atmospheric, screen FX, cutscene, title & caption overlay methods for StageRenderer.
 */
import { logDebug } from '../core/utils.js';

export const stageFxOverlayMethods = {
    playShake(intensity = 'medium', target = 'all') {
        const lvl = /^(light|medium|heavy)$/.test(intensity) ? intensity : 'medium';
        const tgt = /^(all|stage|sprite)$/.test(target) ? target : 'all';
        const classes = [
            'stge-shake-all', 'stge-shake-stage', 'stge-shake-sprite',
            'stge-shake-light', 'stge-shake-medium', 'stge-shake-heavy',
        ];
        document.body.classList.remove(...classes);
        void document.body.offsetWidth;
        document.body.classList.add(`stge-shake-${tgt}`, `stge-shake-${lvl}`);
        this._scheduleTimer('shake', () => {
            document.body.classList.remove(...classes);
        }, lvl === 'heavy' ? 560 : 420);
    },

    playFlash(color = 'white', durationMs = 250) {
        if (!this.fxFlashEl) return;
        const c = /^(white|red|black|gold)$/.test(color) ? color : 'white';
        const dur = Math.max(80, Math.min(2000, Number(durationMs) || 250));
        this._clearTimer('flash');
        this.fxFlashEl.style.setProperty('--stge-flash-dur', `${dur}ms`);
        this.fxFlashEl.className = `stge-fx-flash is-${c}`;
        void this.fxFlashEl.offsetWidth;
        this.fxFlashEl.classList.add('is-active');
        this._scheduleTimer('flash', () => {
            this.fxFlashEl?.classList.remove('is-active');
        }, dur + 40);
    },

    setFilter(preset = 'off') {
        const clean = String(preset || 'off').trim().toLowerCase();
        if (!clean || clean === 'off' || clean === 'none') {
            this.activeFilter = 'off';
            delete document.body.dataset.stgeFilter;
        } else {
            this.activeFilter = clean;
            document.body.dataset.stgeFilter = clean;
        }
    },

    playBanner({ title = '', subtitle = '', holdMs = 2400 } = {}) {
        const cleanTitle = String(title || '').trim();
        const cleanSub = String(subtitle || '').trim();
        if (!this.bannerBoxEl || !cleanTitle) return;
        this._clearTimer('banner');
        this.bannerTitleEl.textContent = cleanTitle;
        this.bannerSubtitleEl.textContent = cleanSub;
        this.bannerSubtitleEl.style.display = cleanSub ? '' : 'none';
        this.bannerBoxEl.classList.remove('is-visible');
        void this.bannerBoxEl.offsetWidth;
        this.bannerBoxEl.classList.add('is-visible');
        this.bannerBoxEl.setAttribute('aria-hidden', 'false');
        this._scheduleTimer('banner', () => {
            this.hideBanner();
        }, Math.max(900, Number(holdMs) || 2400));
    },

    hideBanner() {
        this._clearTimer('banner');
        if (!this.bannerBoxEl) return;
        this.bannerBoxEl.classList.remove('is-visible');
        this.bannerBoxEl.setAttribute('aria-hidden', 'true');
    },


    showToast(text, durationMs = 2600) {
        if (!this.toastContainerEl || !text) return;
        const item = document.createElement('div');
        item.className = 'stge-toast-item';
        item.textContent = text;
        this.toastContainerEl.appendChild(item);
        requestAnimationFrame(() => item.classList.add('is-visible'));
        setTimeout(() => {
            item.classList.remove('is-visible');
            setTimeout(() => item.remove(), 300);
        }, Math.max(1200, Number(durationMs) || 2600));
    },

    setWeather(type = 'off', intensity = 'medium') {
        const clean = String(type || 'off').trim().toLowerCase();
        const intLevel = /^(light|medium|heavy)$/.test(intensity) ? intensity : 'medium';
        if (this._weatherRaf) {
            cancelAnimationFrame(this._weatherRaf);
            this._weatherRaf = null;
        }
        if (this._weatherCleanup) {
            this._weatherCleanup();
            this._weatherCleanup = null;
        }
        if (!clean || clean === 'off' || clean === 'none' || clean === 'stop') {
            this.activeWeather = { type: 'off', intensity: 'medium' };
            this._weatherParticles = [];
            if (this.weatherCanvasEl) {
                const ctx2d = this.weatherCanvasEl.getContext('2d');
                ctx2d?.clearRect(0, 0, this.weatherCanvasEl.width, this.weatherCanvasEl.height);
                this.weatherCanvasEl.classList.remove('is-active');
            }
            return;
        }
        this.activeWeather = { type: clean, intensity: intLevel };
        this._startWeatherLoop(clean, intLevel);
    },

    _startWeatherLoop(type, intensity) {
        const canvas = this.weatherCanvasEl;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const syncSize = () => {
            const w = window.innerWidth || 1280;
            const h = window.innerHeight || 720;
            if (canvas.width !== w || canvas.height !== h) {
                canvas.width = w;
                canvas.height = h;
            }
            return { w, h };
        };
        const { w: initW, h: initH } = syncSize();
        const mul = intensity === 'light' ? 0.55 : (intensity === 'heavy' ? 1.65 : 1.0);
        const baseCount = { rain: 110, snow: 65, fog: 14, embers: 45, dust: 42, sakura: 30, hearts: 26 }[type] || 40;
        const count = Math.max(8, Math.round(baseCount * mul));

        const makeParticle = (scatterY = true) => {
            const w = canvas.width || initW;
            const h = canvas.height || initH;
            if (type === 'rain') return { x: Math.random() * w * 1.15, y: scatterY ? Math.random() * h : -20, len: 14 + Math.random() * 18, vx: -1.8 - Math.random() * 1.2, vy: 14 + Math.random() * 8, a: 0.22 + Math.random() * 0.28 };
            if (type === 'snow') return { x: Math.random() * w, y: scatterY ? Math.random() * h : -10, r: 1.5 + Math.random() * 3, vx: (Math.random() - 0.5) * 0.8, vy: 0.9 + Math.random() * 1.5, phase: Math.random() * 6.28, a: 0.4 + Math.random() * 0.45 };
            if (type === 'fog') return { x: scatterY ? Math.random() * w : -260, y: h * (0.45 + Math.random() * 0.52), r: 160 + Math.random() * 220, vx: 0.25 + Math.random() * 0.45, a: 0.04 + Math.random() * 0.06 };
            if (type === 'embers') return { x: Math.random() * w, y: scatterY ? Math.random() * h : h + 15, r: 1.2 + Math.random() * 2.4, vx: (Math.random() - 0.35) * 0.9, vy: -(1.2 + Math.random() * 2.2), phase: Math.random() * 6.28, a: 0.55 + Math.random() * 0.4 };
            if (type === 'sakura') return { x: Math.random() * w, y: scatterY ? Math.random() * h : -15, r: 4 + Math.random() * 4.5, vx: -0.7 - Math.random() * 0.9, vy: 1.0 + Math.random() * 1.2, rot: Math.random() * 6.28, vrot: (Math.random() - 0.5) * 0.05, a: 0.55 + Math.random() * 0.35 };
            if (type === 'hearts') return { x: Math.random() * w, y: scatterY ? Math.random() * h : h + 20, r: 5.5 + Math.random() * 6.5, vx: (Math.random() - 0.5) * 0.4, vy: -(0.65 + Math.random() * 1.05), phase: Math.random() * 6.28, rot: (Math.random() - 0.5) * 0.45, vrot: (Math.random() - 0.5) * 0.012, a: 0.48 + Math.random() * 0.38, red: Math.random() < 0.65 };
            return { x: Math.random() * w, y: Math.random() * h, r: 1 + Math.random() * 2.2, vx: (Math.random() - 0.5) * 0.35, vy: (Math.random() - 0.5) * 0.35, phase: Math.random() * 6.28, a: 0.2 + Math.random() * 0.35 };
        };

        this._weatherParticles = Array.from({ length: count }, () => makeParticle(true));
        canvas.classList.add('is-active');

        let curW = initW;
        let curH = initH;
        const onResize = () => {
            const sz = syncSize();
            curW = sz.w;
            curH = sz.h;
        };
        const onVisibility = () => {
            if (this.activeWeather.type !== type) return;
            if (document.hidden) {
                if (this._weatherRaf) {
                    cancelAnimationFrame(this._weatherRaf);
                    this._weatherRaf = null;
                }
            } else if (!this._weatherRaf) {
                this._weatherRaf = requestAnimationFrame(render);
            }
        };
        window.addEventListener('resize', onResize);
        document.addEventListener('visibilitychange', onVisibility);
        this._weatherCleanup = () => {
            window.removeEventListener('resize', onResize);
            document.removeEventListener('visibilitychange', onVisibility);
        };

        const render = () => {
            if (this.activeWeather.type !== type) return;
            if (document.hidden) {
                this._weatherRaf = null;
                return;
            }
            const w = curW;
            const h = curH;
            ctx.clearRect(0, 0, w, h);


            for (let i = 0; i < this._weatherParticles.length; i++) {
                const p = this._weatherParticles[i];
                if (type === 'rain') {
                    p.x += p.vx; p.y += p.vy;
                    ctx.strokeStyle = `rgba(198, 220, 245, ${p.a})`;
                    ctx.lineWidth = 1.1;
                    ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + p.vx * 1.2, p.y + p.len); ctx.stroke();
                    if (p.y > h + 20 || p.x < -30) this._weatherParticles[i] = makeParticle(false);
                } else if (type === 'snow') {
                    p.phase += 0.025; p.x += p.vx + Math.sin(p.phase) * 0.5; p.y += p.vy;
                    ctx.fillStyle = `rgba(245, 250, 255, ${p.a})`;
                    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
                    if (p.y > h + 12) this._weatherParticles[i] = makeParticle(false);
                } else if (type === 'fog') {
                    p.x += p.vx;
                    const grad = ctx.createRadialGradient(p.x, p.y, 10, p.x, p.y, p.r);
                    grad.addColorStop(0, `rgba(220, 230, 242, ${p.a})`);
                    grad.addColorStop(1, 'rgba(220, 230, 242, 0)');
                    ctx.fillStyle = grad;
                    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
                    if (p.x - p.r > w + 40) p.x = -p.r - 40;
                } else if (type === 'embers') {
                    p.phase += 0.06; p.x += p.vx + Math.sin(p.phase) * 0.6; p.y += p.vy;
                    ctx.fillStyle = `rgba(255, 138, 52, ${p.a})`;
                    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
                    if (p.y < -15) this._weatherParticles[i] = makeParticle(false);
                } else if (type === 'sakura') {
                    p.rot += p.vrot; p.x += p.vx + Math.sin(p.rot) * 0.6; p.y += p.vy;
                    ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot);
                    ctx.fillStyle = `rgba(255, 192, 212, ${p.a})`;
                    ctx.beginPath(); ctx.ellipse(0, 0, p.r, p.r * 0.55, 0, 0, 6.283); ctx.fill();
                    ctx.restore();
                    if (p.y > h + 15 || p.x < -20) this._weatherParticles[i] = makeParticle(false);
                } else if (type === 'hearts') {
                    p.phase += 0.03;
                    p.rot += p.vrot;
                    p.x += p.vx + Math.sin(p.phase) * 0.55;
                    p.y += p.vy;
                    const sz = p.r;
                    const pulseAlpha = p.a * (0.82 + 0.18 * Math.sin(p.phase * 1.4));
                    ctx.save();
                    ctx.translate(p.x, p.y);
                    ctx.rotate(p.rot);
                    ctx.fillStyle = p.red
                        ? `rgba(235, 58, 88, ${pulseAlpha})`
                        : `rgba(255, 122, 158, ${pulseAlpha})`;
                    ctx.shadowColor = p.red ? 'rgba(235, 58, 88, 0.35)' : 'rgba(255, 122, 158, 0.35)';
                    ctx.shadowBlur = 6;
                    ctx.beginPath();
                    ctx.moveTo(0, sz * 0.35);
                    ctx.bezierCurveTo(-sz * 0.95, -sz * 0.25, -sz * 0.55, -sz * 1.05, 0, -sz * 0.38);
                    ctx.bezierCurveTo(sz * 0.55, -sz * 1.05, sz * 0.95, -sz * 0.25, 0, sz * 0.35);
                    ctx.closePath();
                    ctx.fill();
                    ctx.restore();
                    if (p.y < -24 || p.x < -30 || p.x > w + 30) this._weatherParticles[i] = makeParticle(false);
                } else {
                    p.phase += 0.02; p.x += p.vx; p.y += p.vy;
                    ctx.fillStyle = `rgba(255, 246, 214, ${p.a * (0.65 + 0.35 * Math.sin(p.phase))})`;
                    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, 6.283); ctx.fill();
                    if (p.x < 0) p.x = w; else if (p.x > w) p.x = 0;
                    if (p.y < 0) p.y = h; else if (p.y > h) p.y = 0;
                }
            }
            this._weatherRaf = requestAnimationFrame(render);
        };
        this._weatherRaf = requestAnimationFrame(render);
    },

    _waitCutsceneMs(ms) {
        return new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(timer);
                if (this._cutsceneDismissResolver === finish) {
                    this._cutsceneDismissResolver = null;
                }
                resolve();
            };
            const timer = setTimeout(finish, ms);
            this._cutsceneDismissResolver = finish;
        });
    },

    hideCutscene() {
        this._cutsceneToken++;
        if (typeof this._cutsceneDismissResolver === 'function') {
            const fn = this._cutsceneDismissResolver;
            this._cutsceneDismissResolver = null;
            fn();
        }
        if (!this.cutsceneLayerEl) return;
        this.cutsceneLayerEl.classList.remove('is-visible', 'is-theme-white');
        this.cutsceneLayerEl.setAttribute('aria-hidden', 'true');
    },

    async playCutscene({ title = '', subtitle = '', theme = 'dark', onCovered = null, holdMs = 1350 } = {}) {
        const cleanTitle = String(title || '').trim();
        const cleanSub = String(subtitle || '').trim();
        if (!this.cutsceneLayerEl || !cleanTitle) {
            if (typeof onCovered === 'function') await onCovered();
            return;
        }

        const token = ++this._cutsceneToken;
        this.cutsceneTitleEl.textContent = cleanTitle;
        this.cutsceneSubtitleEl.textContent = cleanSub;
        this.cutsceneSubtitleEl.style.display = cleanSub ? '' : 'none';

        this.cutsceneLayerEl.classList.remove('is-visible', 'is-theme-white');
        if (theme === 'white') this.cutsceneLayerEl.classList.add('is-theme-white');
        void this.cutsceneLayerEl.offsetWidth;
        this.cutsceneLayerEl.classList.add('is-visible');
        this.cutsceneLayerEl.setAttribute('aria-hidden', 'false');

        // Wait until curtain is opaque, then execute background/scene swap behind the curtain
        await this._waitCutsceneMs(460);
        if (token !== this._cutsceneToken) return;
        if (typeof onCovered === 'function') {
            await onCovered();
        }
        if (token !== this._cutsceneToken) return;

        await this._waitCutsceneMs(Math.max(400, Number(holdMs) || 1350));
        if (token !== this._cutsceneToken) return;

        this.cutsceneLayerEl.classList.remove('is-visible');
        this.cutsceneLayerEl.setAttribute('aria-hidden', 'true');
        await this._waitCutsceneMs(420);
    },


    setCinema(enabled = false) {
        if (!this.cinemaBarsEl) return;
        const on = Boolean(enabled);
        this.cinemaBarsEl.classList.toggle('is-active', on);
        this.cinemaBarsEl.setAttribute('aria-hidden', on ? 'false' : 'true');
    },

    setVignette(preset = 'off') {
        if (!this.vignetteLayerEl) return;
        this.vignetteLayerEl.classList.remove('is-active', 'is-dark', 'is-red', 'is-pink');
        const clean = String(preset || 'off').toLowerCase();
        if (clean === 'dark' || clean === 'red' || clean === 'pink') {
            this.vignetteLayerEl.classList.add('is-active', `is-${clean}`);
            this.vignetteLayerEl.setAttribute('aria-hidden', 'false');
        } else {
            this.vignetteLayerEl.setAttribute('aria-hidden', 'true');
        }
    },

    setOverlay(preset = 'off') {
        if (!this.overlayLayerEl) return;
        const clean = String(preset || 'off').trim().toLowerCase();
        const valid = ['scanlines', 'film', 'glitch', 'blood', 'dream'];
        if (valid.includes(clean)) {
            this.overlayLayerEl.dataset.overlay = clean;
            this.overlayLayerEl.classList.add('is-active');
            this.overlayLayerEl.setAttribute('aria-hidden', 'false');
        } else {
            delete this.overlayLayerEl.dataset.overlay;
            this.overlayLayerEl.classList.remove('is-active');
            this.overlayLayerEl.setAttribute('aria-hidden', 'true');
        }
    },

    setSpotlight(speaker = 'off', mode = 'normal') {
        const cleanSpeaker = String(speaker || 'off').trim();
        const cleanMode = String(mode || 'normal').trim().toLowerCase();
        const isOff = !cleanSpeaker || /^(off|none|reset|关闭)$/i.test(cleanSpeaker) || /^(off|none|reset|关闭)$/i.test(cleanMode);
        const slots = document.querySelectorAll('#stge-stage .stge-actor-slot');
        slots.forEach((slot) => slot.classList.remove('stge-spotlight-target'));
        if (isOff) {
            this._activeSpotlight = null;
            document.body.classList.remove('stge-spotlight-active');
            delete document.body.dataset.stgeSpotlightMode;
            return;
        }
        const needle = cleanSpeaker.toLowerCase();
        slots.forEach((slot) => {
            const aid = String(slot.dataset.actorId || '').toLowerCase();
            const label = String(slot.dataset.actorName || slot.dataset.speakerName || slot.getAttribute('aria-label') || '').toLowerCase();
            if (aid === needle || aid.endsWith(':' + needle) || aid.includes(needle) || (label && label.includes(needle))) {
                slot.classList.add('stge-spotlight-target');
            }
        });
        const modeVal = ['soft', 'normal', 'dramatic'].includes(cleanMode) ? cleanMode : 'normal';
        this._activeSpotlight = { speaker: cleanSpeaker, mode: modeVal };
        document.body.dataset.stgeSpotlightMode = modeVal;
        document.body.classList.add('stge-spotlight-active');
    },

    setBgBlur(strength = 0) {
        const px = Math.max(0, Math.min(24, Number(strength) || 0));
        this._activeBgBlur = px;
        if (px <= 0) {
            document.body.classList.remove('stge-bg-blur-active');
            document.body.style.removeProperty('--stge-bg-blur');
            return;
        }
        document.body.style.setProperty('--stge-bg-blur', `${px}px`);
        document.body.classList.add('stge-bg-blur-active');
    },

    setParallax(strength = 0) {
        const val = Math.max(0, Math.min(3, Number(strength) || 0));
        this._parallaxStrength = val;
        if (val <= 0) {
            if (this._parallaxHandler) {
                window.removeEventListener('mousemove', this._parallaxHandler);
                this._parallaxHandler = null;
            }
            if (this._parallaxRaf) {
                cancelAnimationFrame(this._parallaxRaf);
                this._parallaxRaf = 0;
            }
            document.body.classList.remove('stge-parallax-active');
            for (const p of ['--stge-parallax-bg-x', '--stge-parallax-bg-y', '--stge-parallax-fg-x', '--stge-parallax-fg-y']) {
                document.body.style.removeProperty(p);
            }
            return;
        }
        document.body.classList.add('stge-parallax-active');
        if (!this._parallaxHandler) {
            let nx = 0, ny = 0;
            this._parallaxHandler = (e) => {
                const w = window.innerWidth || 1;
                const h = window.innerHeight || 1;
                nx = ((e.clientX / w) - 0.5) * 2;
                ny = ((e.clientY / h) - 0.5) * 2;
                if (this._parallaxRaf) return;
                this._parallaxRaf = requestAnimationFrame(() => {
                    this._parallaxRaf = 0;
                    const s = this._parallaxStrength;
                    document.body.style.setProperty('--stge-parallax-bg-x', `${(-nx * 8 * s).toFixed(2)}px`);
                    document.body.style.setProperty('--stge-parallax-bg-y', `${(-ny * 5 * s).toFixed(2)}px`);
                    document.body.style.setProperty('--stge-parallax-fg-x', `${(nx * 14 * s).toFixed(2)}px`);
                    document.body.style.setProperty('--stge-parallax-fg-y', `${(ny * 7 * s).toFixed(2)}px`);
                });
            };
            window.addEventListener('mousemove', this._parallaxHandler, { passive: true });
        }
    },

    isEyelidClosed() {
        return Boolean(
            this.eyelidLayerEl?.classList.contains('is-closed') &&
            !this.eyelidLayerEl?.classList.contains('is-blinking')
        );
    },

    setEyelid(action = 'open') {
        if (!this.eyelidLayerEl) return;
        if (this._eyelidTimer) { clearTimeout(this._eyelidTimer); this._eyelidTimer = null; }
        const act = String(action || 'open').toLowerCase();
        if (act === 'close') {
            this._eyelidOpenedAt = performance.now();
            this.eyelidLayerEl.classList.remove('is-blinking');
            this.eyelidLayerEl.classList.add('is-closed');
            document.body.classList.add('stge-eyelid-blur');
            this.eyelidLayerEl.setAttribute('aria-hidden', 'false');
        } else if (act === 'blink') {
            this.eyelidLayerEl.classList.remove('is-closed');
            this.eyelidLayerEl.classList.add('is-blinking', 'is-closed');
            document.body.classList.add('stge-eyelid-blur');
            this.eyelidLayerEl.setAttribute('aria-hidden', 'false');
            this._eyelidTimer = setTimeout(() => {
                this.eyelidLayerEl?.classList.remove('is-closed');
                document.body.classList.remove('stge-eyelid-blur');
                this._eyelidTimer = setTimeout(() => {
                    this._eyelidTimer = null;
                    this.eyelidLayerEl?.classList.remove('is-blinking');
                    this.eyelidLayerEl?.setAttribute('aria-hidden', 'true');
                }, 420);
            }, 340);
        } else {
            this.eyelidLayerEl.classList.remove('is-closed', 'is-blinking');
            document.body.classList.remove('stge-eyelid-blur');
            this.eyelidLayerEl.setAttribute('aria-hidden', 'true');
        }
    },

    setUiHidden(hidden = false) {
        document.body.classList.toggle('stge-script-ui-hidden', Boolean(hidden));
    },


    isTitleActive() { return typeof this._titleResolver === 'function'; },

    hideTitle() {
        const fn = this._titleResolver;
        this._titleResolver = null;
        if (this.titleLayerEl) {
            this.titleLayerEl.classList.remove('is-visible');
            this.titleLayerEl.setAttribute('aria-hidden', 'true');
        }
        document.body.classList.remove('stge-title-ui-hidden');
        if (typeof fn === 'function') fn();
    },

    playTitle({ title = '', subtitle = '' } = {}) {
        const cleanTitle = String(title || '').trim();
        const cleanSub = String(subtitle || '').trim();
        if (!this.titleLayerEl || !this.titleMainEl || !cleanTitle) return Promise.resolve();
        this.hideTitle();
        document.body.classList.add('stge-title-ui-hidden');
        this.titleMainEl.textContent = cleanTitle;
        if (this.titleSubEl) {
            this.titleSubEl.textContent = cleanSub;
            this.titleSubEl.style.display = cleanSub ? '' : 'none';
        }
        this.titleLayerEl.classList.remove('is-visible');
        void this.titleLayerEl.offsetWidth;
        this._titleOpenedAt = performance.now();
        this.titleLayerEl.classList.add('is-visible');
        this.titleLayerEl.setAttribute('aria-hidden', 'false');
        return new Promise((resolve) => {
            this._titleResolver = resolve;
        });
    },

    isCaptionActive() { return Boolean(this._captionState); },

    advanceCaption() {
        const st = this._captionState;
        if (!st) return;
        if (performance.now() - (st.openedAt || 0) < 150) return;
        if (st.typing) {
            if (st.rafId) { cancelAnimationFrame(st.rafId); st.rafId = null; }
            st.typing = false;
            if (this.captionTextEl) {
                this.captionTextEl.textContent = st.fullText;
                this.captionTextEl.classList.remove('is-typing');
            }
            return;
        }
        this.hideTitle();
        this.hideCaption();
    },

    hideCaption() {
        const st = this._captionState;
        this._captionState = null;
        if (st?.rafId) cancelAnimationFrame(st.rafId);
        if (this.captionLayerEl) {
            this.captionLayerEl.classList.remove('is-visible', 'is-style-clear', 'is-style-dark');
            this.captionLayerEl.setAttribute('aria-hidden', 'true');
        }
        this.captionTextEl?.classList.remove('is-typing');
        document.body.classList.remove('stge-caption-ui-hidden');
        if (typeof st?.resolve === 'function') st.resolve();
    },

    playCaption({ text = '', style = 'dim', speed = 36 } = {}) {
        const fullText = String(text || '').trim();
        if (!this.captionLayerEl || !this.captionTextEl || !fullText) return Promise.resolve();
        this.hideCaption();
        document.body.classList.add('stge-caption-ui-hidden');
        this.captionLayerEl.classList.remove('is-visible', 'is-style-clear', 'is-style-dark');
        if (style === 'clear') this.captionLayerEl.classList.add('is-style-clear');
        else if (style === 'dark') this.captionLayerEl.classList.add('is-style-dark');
        this.captionTextEl.textContent = '';
        this.captionTextEl.classList.add('is-typing');
        void this.captionLayerEl.offsetWidth;
        this.captionLayerEl.classList.add('is-visible');
        this.captionLayerEl.setAttribute('aria-hidden', 'false');

        const charsPerSec = Math.max(8, Number(speed) || 36);
        return new Promise((resolve) => {
            const st = { fullText, typing: true, rafId: null, resolve, openedAt: performance.now() };
            this._captionState = st;
            let lastTs = performance.now();
            let typedFloat = 0;
            const step = (now) => {
                if (this._captionState !== st || !st.typing) return;
                const dt = Math.min(0.12, Math.max(0, (now - lastTs) / 1000));
                lastTs = now;
                typedFloat += dt * charsPerSec;
                const n = Math.min(fullText.length, Math.max(1, Math.floor(typedFloat)));
                this.captionTextEl.textContent = fullText.slice(0, n);
                if (n >= fullText.length) {
                    st.typing = false;
                    st.rafId = null;
                    this.captionTextEl.classList.remove('is-typing');
                    return;
                }
                st.rafId = requestAnimationFrame(step);
            };
            st.rafId = requestAnimationFrame(step);
        });
    },

};
