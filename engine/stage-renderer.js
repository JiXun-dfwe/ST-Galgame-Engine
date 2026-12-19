/**
 * Lightweight Background & Event CG Layer.
 * Completely delegates character sprites and positioning to Prome / SillyTavern's native
 * Expressions extension (never renders competing sprites and never hides `#expression-holder`).
 */
import { CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX, getScopedBgMappings } from '../core/constants.js';
import { extractBgUrlFromCss, resolveBackgroundLighting } from '../core/bg-lighting.js';

export class StageRenderer {
    constructor({ tavernBridge, getSettings }) {
        this.tavernBridge = tavernBridge;
        this.getSettings = getSettings;

        this.currentBgUrl = null;
        this.currentBgTag = null;
        this.lastAiBgTag = null;
        this._bgTransitionToken = 0;
        this._spriteLightingCache = new Map();
        this._spriteLightingToken = 0;
        this.activeCg = null;
        this.resolveCgUrl = null;
        this.setCgMotion('off');
        this._cgTransitionToken = 0;
        this._cgSpriteRestoreTimer = null;
        this.activePortrait = null;
        this._portraitToken = 0;
        this._cutsceneToken = 0;
        this._cutsceneDismissResolver = null;
        this.cameraState = { zoom: 1, pan: 'center', panX: 0, dutch: 0, motion: null, focusSpeaker: null };
        this.activeFilter = 'off';
        this.activeWeather = { type: 'off', intensity: 'medium' };
        this._weatherRaf = null;
        this._weatherParticles = [];
        this._shakeTimer = null;
        this._flashTimer = null;
        this._bannerTimer = null;
        this.pureView = false;

        this._mountNativeLayers();
    }

    _mountNativeLayers() {
        if (document.getElementById('stge-native-stage')) return;

        const stage = document.createElement('div');
        stage.id = 'stge-native-stage';
        stage.innerHTML = `
            <div class="stge-bg-buffer"></div>
            <div class="stge-bg-flash"></div>
            <div class="stge-cg-layer" aria-hidden="true">
                <img class="stge-cg-img" alt="Event CG" />
                <button class="menu_button stge-cg-retry-btn" title="重新生成此 CG">
                    <i class="fa-solid fa-rotate-right"></i> 重绘
                </button>
                <button class="menu_button stge-cg-close-btn" title="关闭 CG">
                    <i class="fa-solid fa-xmark"></i> 关闭 CG
                </button>
            </div>
            <div class="stge-cg-curtain" aria-hidden="true"></div>
        `;

        const bg1 = document.getElementById('bg1');
        if (bg1 && bg1.parentElement) {
            bg1.insertAdjacentElement('afterend', stage);
        } else {
            document.body.prepend(stage);
        }

        const hud = document.createElement('div');
        hud.id = 'stge-native-hud';
        hud.innerHTML = `
            <canvas class="stge-weather-canvas" aria-hidden="true"></canvas>
            <div class="stge-fx-flash" aria-hidden="true"></div>
            <div class="stge-hud-badge-stack">
                <div class="stge-cg-badge" style="display:none;">
                    <i class="fa-solid fa-spinner fa-spin"></i>
                    <span class="stge-cg-badge-text">正在生成剧情 CG...</span>
                </div>
                <div class="stge-prefetch-badge" style="display:none;">
                    <i class="fa-solid fa-spinner fa-spin stge-prefetch-badge-ico"></i>
                    <span class="stge-prefetch-badge-text">正在预热下一幕...</span>
                </div>
            </div>
            <div class="stge-cg-confirm-banner" style="display:none;">
                <div class="stge-cg-confirm-desc"></div>
                <div class="stge-cg-confirm-actions">
                    <button class="menu_button stge-cg-confirm-yes"><i class="fa-solid fa-wand-magic-sparkles"></i> 生成 CG</button>
                    <button class="menu_button stge-cg-confirm-no">跳过</button>
                </div>
            </div>
            <div class="stge-portrait-box" aria-hidden="true">
                <button class="stge-portrait-close" title="收起特写窗"><i class="fa-solid fa-xmark"></i></button>
                <div class="stge-portrait-frame">
                    <img class="stge-portrait-img" alt="" />
                </div>
                <div class="stge-portrait-name"></div>
            </div>
            <div class="stge-cinema-bars" aria-hidden="true">
                <div class="stge-cinema-bar is-top"></div>
                <div class="stge-cinema-bar is-bottom"></div>
            </div>
            <div class="stge-vignette-layer" aria-hidden="true"></div>
            <div class="stge-overlay-layer" aria-hidden="true"></div>
            <div class="stge-eyelid-layer" aria-hidden="true">
                <div class="stge-eyelid-top"></div>
                <div class="stge-eyelid-bottom"></div>
            </div>
            <div class="stge-caption-layer" aria-hidden="true">
                <div class="stge-caption-box">
                    <div class="stge-caption-text"></div>
                </div>
            </div>
            <div class="stge-title-layer" aria-hidden="true">
                <div class="stge-title-card">
                    <div class="stge-title-bar"></div>
                    <div class="stge-title-body">
                        <div class="stge-title-sub"></div>
                        <div class="stge-title-main"></div>
                    </div>
                </div>
            </div>
            <div class="stge-cutscene-layer" aria-hidden="true">
                <div class="stge-cutscene-card">
                    <div class="stge-cutscene-rule is-top"></div>
                    <div class="stge-cutscene-ornament">◆</div>
                    <div class="stge-cutscene-title"></div>
                    <div class="stge-cutscene-subtitle"></div>
                    <div class="stge-cutscene-rule is-bottom"></div>
                </div>
            </div>
            <div class="stge-banner-box" aria-hidden="true">
                <div class="stge-banner-accent"></div>
                <div class="stge-banner-content">
                    <div class="stge-banner-title"></div>
                    <div class="stge-banner-subtitle"></div>
                </div>
            </div>
            <div class="stge-choice-overlay" aria-hidden="true"></div>
            <div class="stge-toast-container" aria-live="polite"></div>
            <button class="menu_button stge-pure-restore-btn" title="退出纯净模式 (Esc)">
                <i class="fa-solid fa-eye"></i> 恢复界面
            </button>
            <div class="stge-immersive-bar" role="toolbar" aria-label="沉浸模式快捷栏">
                <button type="button" class="menu_button stge-imm-btn stge-imm-input-btn" title="临时展开/收起输入框"><i class="fa-solid fa-keyboard"></i><span>输入</span></button>
                <button type="button" class="menu_button stge-imm-btn stge-imm-exit-btn" title="退出沉浸模式 (Esc)"><i class="fa-solid fa-compress"></i><span>退出沉浸</span></button>
            </div>
        `;
        document.body.appendChild(hud);

        this.stageEl = stage;
        this.bgBufferEl = stage.querySelector('.stge-bg-buffer');
        this.bgFlashEl = stage.querySelector('.stge-bg-flash');
        this.cgLayerEl = stage.querySelector('.stge-cg-layer');
        this.cgImgEl = stage.querySelector('.stge-cg-img');
        this.cgRetryBtn = stage.querySelector('.stge-cg-retry-btn');
        this.cgCloseBtn = stage.querySelector('.stge-cg-close-btn');
        this.onCgRetryRequested = null;
        this.cgCurtainEl = stage.querySelector('.stge-cg-curtain');
        this.weatherCanvasEl = hud.querySelector('.stge-weather-canvas');
        this.fxFlashEl = hud.querySelector('.stge-fx-flash');
        this.bannerBoxEl = hud.querySelector('.stge-banner-box');
        this.bannerTitleEl = hud.querySelector('.stge-banner-title');
        this.bannerSubtitleEl = hud.querySelector('.stge-banner-subtitle');

        this.cgBadgeEl = hud.querySelector('.stge-cg-badge');
        this.cgBadgeTextEl = hud.querySelector('.stge-cg-badge-text');
        this.prefetchBadgeEl = hud.querySelector('.stge-prefetch-badge');
        this.prefetchBadgeIcoEl = hud.querySelector('.stge-prefetch-badge-ico');
        this.prefetchBadgeTextEl = hud.querySelector('.stge-prefetch-badge-text');
        this.immersiveBarEl = hud.querySelector('.stge-immersive-bar');
        this.immersiveInputBtn = hud.querySelector('.stge-imm-input-btn');
        this.immersiveExitBtn = hud.querySelector('.stge-imm-exit-btn');
        this.cgConfirmBannerEl = hud.querySelector('.stge-cg-confirm-banner');
        this.cgConfirmDescEl = hud.querySelector('.stge-cg-confirm-desc');
        this.cgConfirmYesBtn = hud.querySelector('.stge-cg-confirm-yes');
        this.cgConfirmNoBtn = hud.querySelector('.stge-cg-confirm-no');
        this.portraitBoxEl = hud.querySelector('.stge-portrait-box');
        this.portraitImgEl = hud.querySelector('.stge-portrait-img');
        this.portraitNameEl = hud.querySelector('.stge-portrait-name');
        this.portraitCloseBtn = hud.querySelector('.stge-portrait-close');
        this.cinemaBarsEl = hud.querySelector('.stge-cinema-bars');
        this.vignetteLayerEl = hud.querySelector('.stge-vignette-layer');
        this.overlayLayerEl = hud.querySelector('.stge-overlay-layer');
        this._activeSpotlight = null;
        this._activeBgBlur = 0;
        this._parallaxStrength = 0;
        this._parallaxRaf = 0;
        this._parallaxHandler = null;
        this.eyelidLayerEl = hud.querySelector('.stge-eyelid-layer');
        this.captionLayerEl = hud.querySelector('.stge-caption-layer');
        this.captionTextEl = hud.querySelector('.stge-caption-text');
        this._eyelidTimer = null;
        this._eyelidOpenedAt = 0;
        this._captionState = null;
        this.titleLayerEl = hud.querySelector('.stge-title-layer');
        this.titleMainEl = hud.querySelector('.stge-title-main');
        this.titleSubEl = hud.querySelector('.stge-title-sub');
        this._titleResolver = null;
        this._titleOpenedAt = 0;
        this.cutsceneLayerEl = hud.querySelector('.stge-cutscene-layer');
        this.cutsceneTitleEl = hud.querySelector('.stge-cutscene-title');
        this.cutsceneSubtitleEl = hud.querySelector('.stge-cutscene-subtitle');
        this.choiceOverlayEl = hud.querySelector('.stge-choice-overlay');
        this.toastContainerEl = hud.querySelector('.stge-toast-container');
        this._choiceResolver = null;
        this.pureRestoreBtn = hud.querySelector('.stge-pure-restore-btn');

        this.cgRetryBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.onCgRetryRequested?.(); });
        this.cgCloseBtn.addEventListener('click', (e) => { e.stopPropagation(); this.hideCg(); });
        this.portraitCloseBtn.addEventListener('click', (e) => { e.stopPropagation(); this.hidePortrait(); });
        this.cutsceneLayerEl.addEventListener('click', (e) => {
            e.stopPropagation();
            if (typeof this._cutsceneDismissResolver === 'function') {
                const fn = this._cutsceneDismissResolver;
                this._cutsceneDismissResolver = null;
                fn();
            }
        });
        this.pureRestoreBtn.addEventListener('click', (e) => { e.stopPropagation(); this.togglePureView(false); });
        this.immersiveInputBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.toggleImmersiveInput(); });
        this.immersiveExitBtn?.addEventListener('click', (e) => { e.stopPropagation(); window.STGalgameEngine?.setImmersiveMode?.(false); });
        this.captionLayerEl?.addEventListener('click', (e) => { e.stopPropagation(); this.advanceCaption(); });
        this.eyelidLayerEl?.addEventListener('click', (e) => {
            if (!this.isEyelidClosed()) return;
            e.stopPropagation();
            if (performance.now() - (this._eyelidOpenedAt || 0) < 150) return;
            this.setEyelid('open');
        });
        this.titleLayerEl?.addEventListener('click', (e) => {
            e.stopPropagation();
            if (performance.now() - (this._titleOpenedAt || 0) < 150) return;
            this.hideTitle();
        });
    }

    _syncPortraitAnchor() {
        if (!this.portraitBoxEl) return;
        const sheld = document.getElementById('sheld');
        if (sheld) {
            const rect = sheld.getBoundingClientRect();
            const isBottomDocked = rect.height > 80 && rect.top > 120 && rect.bottom >= window.innerHeight - 36;
            if (isBottomDocked) {
                const bottomOffset = Math.max(16, Math.round(window.innerHeight - rect.top + 10));
                const leftOffset = Math.max(12, Math.round(rect.left + 8));
                this.portraitBoxEl.style.bottom = `${bottomOffset}px`;
                this.portraitBoxEl.style.left = `${leftOffset}px`;
                return;
            }
        }
        this.portraitBoxEl.style.bottom = '110px';
        this.portraitBoxEl.style.left = '16px';
    }

    async showPortrait(speaker, expression = 'neutral', { silhouette = false } = {}) {
        if (!this.portraitBoxEl || !speaker) return false;
        const token = ++this._portraitToken;
        let imgUrl = null;
        try {
            imgUrl = await this.tavernBridge?.resolveSpriteUrl?.(speaker, expression || 'neutral');
        } catch { /* ignore */ }
        if (!imgUrl) {
            imgUrl = this.tavernBridge?.getSpeakerAvatarUrl?.(speaker)?.avatarUrl || null;
        }
        if (token !== this._portraitToken || !imgUrl) return false;

        this._syncPortraitAnchor();
        this.activePortrait = { speaker, expression: expression || 'neutral', silhouette: Boolean(silhouette), url: imgUrl };
        this.portraitImgEl.src = imgUrl;
        this.portraitImgEl.alt = speaker;
        this.portraitNameEl.textContent = silhouette ? '？？？' : speaker;
        this.portraitBoxEl.classList.toggle('is-silhouette', Boolean(silhouette));
        this.portraitBoxEl.classList.add('is-visible');
        this.portraitBoxEl.setAttribute('aria-hidden', 'false');
        return true;
    }

    hidePortrait() {
        this._portraitToken++;
        this.activePortrait = null;
        if (!this.portraitBoxEl) return;
        this.portraitBoxEl.classList.remove('is-visible', 'is-silhouette');
        this.portraitBoxEl.setAttribute('aria-hidden', 'true');
    }

    setCamera({ zoom = 1, pan = 'center', vpan = 'center', panX = 0, panY = 0, dutch = 0, motion = null, focusSpeaker = null } = {}) {
        const clampedZoom = Math.max(CAMERA_ZOOM_MIN, Math.min(CAMERA_ZOOM_MAX, Number(zoom) || 1));
        const maxPanShift = Math.min(8, Math.max(0, ((clampedZoom - 1) / (2 * clampedZoom)) * 100 * 0.85));
        const maxPanY = Math.min(14, Math.max(0, ((clampedZoom - 1) / (2 * clampedZoom)) * 100 * 1.25));

        let computedPanX = Number(panX) || 0;
        if (focusSpeaker) {
            const pct = this.tavernBridge?.getSpritePositionPercent?.(focusSpeaker);
            if (pct !== null && Number.isFinite(pct)) {
                computedPanX = ((50 - pct) / 50) * maxPanShift;
            }
        }
        const computedPanY = Number(panY) || 0;
        const clampedPanX = Math.max(-maxPanShift, Math.min(maxPanShift, computedPanX));
        const clampedPanY = Math.max(-maxPanY, Math.min(maxPanY, computedPanY));
        const clampedDutch = Math.max(-4, Math.min(4, Number(dutch) || 0));
        const isDefault = clampedZoom <= 1.001 && Math.abs(clampedPanX) < 0.01 && Math.abs(clampedPanY) < 0.01 && Math.abs(clampedDutch) < 0.01;

        this.cameraState = isDefault
            ? { zoom: 1, pan: 'center', vpan: 'center', panX: 0, panY: 0, dutch: 0, motion: null, focusSpeaker: null }
            : {
                zoom: clampedZoom,
                pan: pan || 'center',
                vpan: vpan || 'center',
                panX: clampedPanX,
                panY: clampedPanY,
                dutch: clampedDutch,
                motion: motion || null,
                focusSpeaker: focusSpeaker || null,
            };

        const root = document.documentElement;
        const isSlow = motion === 'slow_push' || motion === 'slow_pull';
        const isDolly = motion === 'dolly_zoom';
        const isSnap = motion === 'snap_in';
        document.body.classList.toggle('stge-camera-slow', isSlow);
        document.body.classList.toggle('stge-camera-dolly', isDolly);
        document.body.classList.toggle('stge-camera-snap', isSnap);
        if (this._cameraRackTimer) {
            clearTimeout(this._cameraRackTimer);
            this._cameraRackTimer = null;
        }
        document.body.classList.remove('stge-camera-rack');

        if (isDefault) {
            this._cameraAutoBlur = 0;
            document.body.classList.remove('stge-camera-active');
            root.style.removeProperty('--stge-cam-scale');
            root.style.removeProperty('--stge-cam-x');
            root.style.removeProperty('--stge-cam-y');
            root.style.removeProperty('--stge-cam-rot');
            root.style.removeProperty('--stge-cam-bg-scale');
            root.style.removeProperty('--stge-cam-bg-x');
            root.style.removeProperty('--stge-cam-bg-y');
        } else {
            const zoomDelta = Math.max(0, clampedZoom - 1);
            const fgScale = isDolly ? Math.max(0.95, Number((1 - zoomDelta * 0.12).toFixed(3))) : clampedZoom;
            const bgScale = isDolly
                ? Math.min(1.65, Number((1 + zoomDelta * 1.35).toFixed(3)))
                : Number((1 + zoomDelta * 0.72).toFixed(3));
            const bgMaxPanX = Math.min(8, Math.max(0, ((bgScale - 1) / (2 * bgScale)) * 100 * 0.85));
            const bgMaxPanY = Math.min(14, Math.max(0, ((bgScale - 1) / (2 * bgScale)) * 100 * 1.25));
            const bgPanX = Math.max(-bgMaxPanX, Math.min(bgMaxPanX, clampedPanX * 0.62));
            const bgPanY = Math.max(-bgMaxPanY, Math.min(bgMaxPanY, clampedPanY * 0.62));

            this._cameraAutoBlur = isDolly
                ? Number(Math.min(5, Math.max(0, (bgScale - 1.05) * 7)).toFixed(2))
                : (clampedZoom > 1.12 ? Number(Math.min(4.5, (clampedZoom - 1.12) * 7.5).toFixed(2)) : 0);

            document.body.classList.add('stge-camera-active');
            root.style.setProperty('--stge-cam-scale', String(fgScale));
            root.style.setProperty('--stge-cam-x', `${clampedPanX.toFixed(2)}%`);
            root.style.setProperty('--stge-cam-y', `${clampedPanY.toFixed(2)}%`);
            root.style.setProperty('--stge-cam-rot', `${clampedDutch.toFixed(2)}deg`);
            root.style.setProperty('--stge-cam-bg-scale', String(bgScale));
            root.style.setProperty('--stge-cam-bg-x', `${bgPanX.toFixed(2)}%`);
            root.style.setProperty('--stge-cam-bg-y', `${bgPanY.toFixed(2)}%`);

            if (isSnap) {
                void document.body.offsetWidth;
                document.body.classList.add('stge-camera-rack');
                this._cameraRackTimer = setTimeout(() => {
                    document.body.classList.remove('stge-camera-rack');
                    this._cameraRackTimer = null;
                }, 280);
            }
        }
        this._syncBgBlur();
    }

    resetCamera() {
        this.setCamera({ zoom: 1, pan: 'center', vpan: 'center', panX: 0, panY: 0, dutch: 0, motion: null, focusSpeaker: null });
    }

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
        if (this._shakeTimer) clearTimeout(this._shakeTimer);
        this._shakeTimer = setTimeout(() => {
            document.body.classList.remove(...classes);
            this._shakeTimer = null;
        }, lvl === 'heavy' ? 560 : 420);
    }

    playFlash(color = 'white', durationMs = 250) {
        if (!this.fxFlashEl) return;
        const c = /^(white|red|black|gold)$/.test(color) ? color : 'white';
        const dur = Math.max(80, Math.min(2000, Number(durationMs) || 250));
        if (this._flashTimer) clearTimeout(this._flashTimer);
        this.fxFlashEl.style.setProperty('--stge-flash-dur', `${dur}ms`);
        this.fxFlashEl.className = `stge-fx-flash is-${c}`;
        void this.fxFlashEl.offsetWidth;
        this.fxFlashEl.classList.add('is-active');
        this._flashTimer = setTimeout(() => {
            this.fxFlashEl?.classList.remove('is-active');
            this._flashTimer = null;
        }, dur + 40);
    }

    setFilter(preset = 'off') {
        const clean = String(preset || 'off').trim().toLowerCase();
        if (!clean || clean === 'off' || clean === 'none') {
            this.activeFilter = 'off';
            delete document.body.dataset.stgeFilter;
        } else {
            this.activeFilter = clean;
            document.body.dataset.stgeFilter = clean;
        }
    }

    playBanner({ title = '', subtitle = '', holdMs = 2400 } = {}) {
        const cleanTitle = String(title || '').trim();
        const cleanSub = String(subtitle || '').trim();
        if (!this.bannerBoxEl || !cleanTitle) return;
        if (this._bannerTimer) {
            clearTimeout(this._bannerTimer);
            this._bannerTimer = null;
        }
        this.bannerTitleEl.textContent = cleanTitle;
        this.bannerSubtitleEl.textContent = cleanSub;
        this.bannerSubtitleEl.style.display = cleanSub ? '' : 'none';
        this.bannerBoxEl.classList.remove('is-visible');
        void this.bannerBoxEl.offsetWidth;
        this.bannerBoxEl.classList.add('is-visible');
        this.bannerBoxEl.setAttribute('aria-hidden', 'false');
        this._bannerTimer = setTimeout(() => {
            this.hideBanner();
        }, Math.max(900, Number(holdMs) || 2400));
    }

    hideBanner() {
        if (this._bannerTimer) {
            clearTimeout(this._bannerTimer);
            this._bannerTimer = null;
        }
        if (!this.bannerBoxEl) return;
        this.bannerBoxEl.classList.remove('is-visible');
        this.bannerBoxEl.setAttribute('aria-hidden', 'true');
    }

    showChoices(options = [], { chosenLabels = [], tamper = null, attachTamper = null, applyLocks = null, applyVisibility = null, attachTimer = null } = {}) {
        const chosenSet = new Set((chosenLabels || []).map(s => String(s || '').trim()).filter(Boolean));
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
                const isChosen = chosenSet.has(label) || chosenSet.has(String(opt.raw || '').trim());
                btn.textContent = label;
                if (isChosen) {
                    btn.classList.add('is-chosen');
                    const badge = document.createElement('span');
                    badge.className = 'stge-choice-chosen-tag';
                    badge.textContent = '✓ 已选过';
                    btn.appendChild(badge);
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
    }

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
    }

    hideEndingCard() {
        if (this._endingSlideTimer) {
            clearTimeout(this._endingSlideTimer);
            this._endingSlideTimer = null;
        }
        if (this._endingKeyHandler) {
            window.removeEventListener('keydown', this._endingKeyHandler, true);
            this._endingKeyHandler = null;
        }
        if (this._endingOverlayEl) {
            this._endingOverlayEl.remove();
            this._endingOverlayEl = null;
        }
    }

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
            if (this._endingSlideTimer) {
                clearTimeout(this._endingSlideTimer);
                this._endingSlideTimer = null;
            }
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

            if (this._endingSlideTimer) clearTimeout(this._endingSlideTimer);
            this._endingSlideTimer = setTimeout(() => {
                this._endingSlideTimer = null;
                showSlide(slideIdx + 1);
            }, stepMs);
        };

        if (hasSlideshow) {
            this._endingSlideTimer = setTimeout(() => {
                this._endingSlideTimer = null;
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
    }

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
    }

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
    }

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
    }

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
    }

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
    }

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
    }


    setCinema(enabled = false) {
        if (!this.cinemaBarsEl) return;
        const on = Boolean(enabled);
        this.cinemaBarsEl.classList.toggle('is-active', on);
        this.cinemaBarsEl.setAttribute('aria-hidden', on ? 'false' : 'true');
    }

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
    }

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
    }

    setSpotlight(speaker = 'off', mode = 'normal') {
        const cleanSpeaker = String(speaker || 'off').trim();
        const cleanMode = String(mode || 'normal').trim().toLowerCase();
        const isOff = !cleanSpeaker || /^(off|none|reset|关闭)$/i.test(cleanSpeaker) || /^(off|none|reset|关闭)$/i.test(cleanMode);
        const slots = document.querySelectorAll('#prome-stage .prome-actor-slot');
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
            const label = String(slot.dataset.speakerName || slot.getAttribute('aria-label') || '').toLowerCase();
            if (aid === needle || aid.endsWith(':' + needle) || aid.includes(needle) || (label && label.includes(needle))) {
                slot.classList.add('stge-spotlight-target');
            }
        });
        const modeVal = ['soft', 'normal', 'dramatic'].includes(cleanMode) ? cleanMode : 'normal';
        this._activeSpotlight = { speaker: cleanSpeaker, mode: modeVal };
        document.body.dataset.stgeSpotlightMode = modeVal;
        document.body.classList.add('stge-spotlight-active');
    }

    _syncBgBlur() {
        const px = Math.max(this._activeBgBlur || 0, this._cameraAutoBlur || 0);
        if (px <= 0) {
            document.body.classList.remove('stge-bg-blur-active');
            document.body.style.removeProperty('--stge-bg-blur');
            return;
        }
        document.body.style.setProperty('--stge-bg-blur', `${px}px`);
        document.body.classList.add('stge-bg-blur-active');
    }

    setBgBlur(strength = 0) {
        this._activeBgBlur = Math.max(0, Math.min(24, Number(strength) || 0));
        this._syncBgBlur();
    }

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
    }

    isEyelidClosed() {
        return Boolean(
            this.eyelidLayerEl?.classList.contains('is-closed') &&
            !this.eyelidLayerEl?.classList.contains('is-blinking')
        );
    }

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
    }

    setUiHidden(hidden = false) {
        document.body.classList.toggle('stge-script-ui-hidden', Boolean(hidden));
    }


    isTitleActive() { return typeof this._titleResolver === 'function'; }

    hideTitle() {
        const fn = this._titleResolver;
        this._titleResolver = null;
        if (this.titleLayerEl) {
            this.titleLayerEl.classList.remove('is-visible');
            this.titleLayerEl.setAttribute('aria-hidden', 'true');
        }
        document.body.classList.remove('stge-title-ui-hidden');
        if (typeof fn === 'function') fn();
    }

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
    }

    isCaptionActive() { return Boolean(this._captionState); }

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
    }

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
    }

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
    }

    syncNativeVisibility() {
        const s = this.getSettings();
        const active = Boolean(s.enabled && s.enhanceWaifuMode);
        document.body.classList.toggle('stge-enabled', Boolean(s.enabled));
        document.body.classList.toggle('stge-native-enhanced', active);
        const immersiveOn = Boolean(s.enabled && s.immersiveMode);
        document.body.classList.toggle('stge-single-floor', Boolean(s.enabled && (s.singleFloorMode || immersiveOn)));
        document.body.classList.toggle('stge-immersive', immersiveOn);
        document.body.classList.toggle('stge-ai-takeover', Boolean(s.enabled && s.aiTakeoverMode));
        if (!immersiveOn) {
            document.body.classList.remove('stge-immersive-input-open');
            this.immersiveInputBtn?.classList?.remove('is-active');
        }
        window.STGalgameEngine?.syncSingleFloorView?.();
        if (!s.enabled) {
            document.body.classList.remove('stge-camera-active', 'stge-camera-slow');
            this.setFilter('off');
            this.setWeather('off');
            this.setUiHidden(false);
            this.setCinema(false);
            this.setVignette('off');
        this.setOverlay('off');
            this.setSpotlight('off');
            this.setBgBlur(0);
            this.setEyelid('open');
            this.hideTitle();
            this.hideCaption();
            this.setUiHidden(false);
            this.hideBanner();
            this.setPrefetchBadge('hidden');
        }
        this.syncSpriteLighting();
        this.setParallax(s.enabled && s.mouseParallax ? 1 : 0);
        if (!active && this.pureView) {
            this.togglePureView(false);
        }
        if (!active && this.activeCg) {
            this.hideCg();
        }
    }

    togglePureView(force = null) {
        this.pureView = force !== null ? Boolean(force) : !this.pureView;
        document.body.classList.toggle('stge-pure-view', this.pureView);
    }

    toggleImmersiveInput(force = null) {
        const next = force !== null ? Boolean(force) : !document.body.classList.contains('stge-immersive-input-open');
        document.body.classList.toggle('stge-immersive-input-open', next);
        this.immersiveInputBtn?.classList?.toggle('is-active', next);
        if (next) {
            const ta = document.getElementById('send_textarea');
            if (ta) setTimeout(() => ta.focus(), 50);
        }
    }

    async _preloadAndDecode(url) {
        const img = new Image();
        img.decoding = 'async';
        img.src = url;
        if (typeof img.decode === 'function') await img.decode();
        else await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
        return img;
    }

    async syncSpriteLighting(url = null, tag = '') {
        const s = this.getSettings();
        const token = ++this._spriteLightingToken;
        if (!s?.enabled || s.autoSpriteLighting === false) {
            document.body?.classList?.remove('stge-auto-lighting');
            document.documentElement?.style?.removeProperty('--stge-sprite-auto-filter');
            return null;
        }
        const bg1 = document.getElementById('bg1');
        const cssUrl = bg1 ? extractBgUrlFromCss(bg1.style?.backgroundImage || getComputedStyle(bg1).backgroundImage || '') : '';
        const targetUrl = String(url || this.currentBgUrl || cssUrl || '').trim();
        const targetTag = String(tag || this.currentBgTag || '').trim();
        const res = await resolveBackgroundLighting(targetUrl, {
            tag: targetTag,
            cache: this._spriteLightingCache,
        });
        if (token !== this._spriteLightingToken) return res;
        document.documentElement?.style?.setProperty('--stge-sprite-auto-filter', res.filter);
        document.body?.classList?.add('stge-auto-lighting');
        return res;
    }

    resetBackgroundCache() {
        this.currentBgUrl = null;
        this.currentBgTag = null;
        this.lastAiBgTag = null;
    }

    _toCssUrl(url) {
        const safe = String(url || '')
            .replace(/[\r\n]/g, '')
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"');
        return `url("${safe}")`;
    }

    async prefetchBackground(tag) {
        if (!tag) return null;
        try {
            const settings = this.getSettings();
            const bgMappings = getScopedBgMappings(settings, this.tavernBridge.getContext?.());
            const url = await this.tavernBridge.resolveBackgroundUrl(tag, bgMappings, {
                sourceMode: settings.bgSourceMode || 'local',
                emptyOnly: settings.bgSearchEmptyOnly !== false,
                fuzzyMatch: settings.fuzzyTagMatch !== false,
            });
            if (!url) return null;
            this._preloadAndDecode(url).catch(() => {});
            if (settings.autoSpriteLighting !== false) {
                analyzeBackgroundLighting(url, { tag }).catch(() => {});
            }
            return url;
        } catch {
            return null;
        }
    }

    async setBackground(tag, transition = 'crossfade', { subtitle = '', skipCutscene = false, force = false, instant = false, manual = false, keepCg = false } = {}) {
        if (tag && !manual && !/^(https?:\/\/|\/|data:)/i.test(String(tag).trim())) {
            this.lastAiBgTag = String(tag).trim();
        }
        if (!tag) return false;
        const token = ++this._bgTransitionToken;
        const settings = this.getSettings();
        const bgMappings = getScopedBgMappings(settings, this.tavernBridge.getContext?.());
        const bgSourceMode = settings.bgSourceMode || 'local';
        const bgEmptyOnly = settings.bgSearchEmptyOnly !== false;
        const fuzzyMatch = settings.fuzzyTagMatch !== false;
        let url = await this.tavernBridge.resolveBackgroundUrl(tag, bgMappings, {
            sourceMode: bgSourceMode,
            emptyOnly: bgEmptyOnly,
            fuzzyMatch,
        });
        if (!url) return false;
        if (token !== this._bgTransitionToken) return true;
        if (!force && url === this.currentBgUrl && this.currentBgTag === tag) {
            const bg1El = document.getElementById('bg1');
            const curBg = bg1El?.style?.backgroundImage || '';
            if (curBg.includes(url)) {
                this.bgFlashEl?.classList.remove('is-active');
                return;
            }
        }
        if (!keepCg && this.activeCg) this.hideCg();

        try {
            await this._preloadAndDecode(url);
        } catch {
            if (['wallhaven', 'safebooru', 'konachan', 'yandere'].includes(bgSourceMode)) {
                this.tavernBridge.invalidateBackgroundCache?.(tag, {
                    sourceMode: bgSourceMode,
                    emptyOnly: bgEmptyOnly,
                    failedUrl: url,
                });
                const refreshed = await this.tavernBridge.resolveBackgroundUrl(tag, bgMappings, {
                    sourceMode: bgSourceMode,
                    emptyOnly: bgEmptyOnly,
                    forceRefresh: true,
                    fuzzyMatch,
                });
                if (refreshed && refreshed !== url) {
                    url = refreshed;
                    try { await this._preloadAndDecode(url); } catch { /* ignore */ }
                }
            }
        }
        if (token !== this._bgTransitionToken) return;

        const bg1 = document.getElementById('bg1');
        if (instant) {
            this.bgFlashEl?.classList.remove('is-active');
            this.bgBufferEl.style.transition = 'none';
            this.bgBufferEl.classList.remove('is-active');
            if (bg1) bg1.style.backgroundImage = this._toCssUrl(url);
            void this.bgBufferEl.offsetWidth;
            this.bgBufferEl.style.removeProperty('transition');
            this.currentBgUrl = url;
            this.currentBgTag = tag;
            this.syncSpriteLighting(url, tag);
            return;
        }
        const runBufferTransition = () => {
            this.bgFlashEl?.classList.remove('is-active');
            this.bgBufferEl.style.transition = 'none';
            this.bgBufferEl.className = `stge-bg-buffer trans-${transition}`;
            this.bgBufferEl.style.backgroundImage = this._toCssUrl(url);
            void this.bgBufferEl.offsetWidth;
            this.bgBufferEl.style.removeProperty('transition');
            void this.bgBufferEl.offsetWidth;
            this.bgBufferEl.classList.add('is-active');
            setTimeout(() => {
                if (token !== this._bgTransitionToken) return;
                if (bg1) bg1.style.backgroundImage = this._toCssUrl(url);
                requestAnimationFrame(() => {
                    if (token !== this._bgTransitionToken) return;
                    this.bgBufferEl.style.transition = 'none';
                    this.bgBufferEl.classList.remove('is-active');
                    void this.bgBufferEl.offsetWidth;
                    this.bgBufferEl.style.removeProperty('transition');
                });
            }, 920);
        };

        const cleanSub = String(subtitle || '').trim();
        if (cleanSub && !skipCutscene) {
            await this.playCutscene({
                title: cleanSub,
                theme: transition === 'fade_white' ? 'white' : 'dark',
                onCovered: () => {
                    if (token !== this._bgTransitionToken) return;
                    this.bgFlashEl?.classList.remove('is-active');
                    if (transition === 'fade_black' || transition === 'fade_white') {
                        if (bg1) bg1.style.backgroundImage = this._toCssUrl(url);
                        this.bgBufferEl.classList.remove('is-active');
                    } else {
                        runBufferTransition();
                    }
                },
            });
            this.currentBgUrl = url;
            this.currentBgTag = tag;
            this.syncSpriteLighting(url, tag);
            return;
        }

        if (transition === 'fade_black' || transition === 'fade_white') {
            this.bgFlashEl.className = `stge-bg-flash is-${transition} is-active`;
            await new Promise(r => setTimeout(r, 240));
            if (token !== this._bgTransitionToken) return;
            if (bg1) bg1.style.backgroundImage = this._toCssUrl(url);
            this.bgBufferEl.style.transition = 'none';
            this.bgBufferEl.classList.remove('is-active');
            void this.bgBufferEl.offsetWidth;
            this.bgBufferEl.style.removeProperty('transition');
            await new Promise(r => setTimeout(r, 40));
            if (token !== this._bgTransitionToken) return;
            this.bgFlashEl.classList.remove('is-active');
        } else {
            runBufferTransition();
        }

        this.currentBgUrl = url;
        this.currentBgTag = tag;
        this.syncSpriteLighting(url, tag);
    }

    async showCg(url, desc = '', { transition = 'fade' } = {}) {
        if (!url) return;
        const token = ++this._cgTransitionToken;
        if (this._cgSpriteRestoreTimer) {
            clearTimeout(this._cgSpriteRestoreTimer);
            this._cgSpriteRestoreTimer = null;
        }
        this.setCgGeneratingBadge(false);
        const trans = /^(flash|black|fade)$/i.test(String(transition || ''))
            ? String(transition).toLowerCase()
            : 'fade';
        this.activeCg = { url, desc, transition: trans };

        // Pre-decode before starting transition so the image never pops in after fade
        await Promise.race([
            this._preloadAndDecode(url).catch(() => {}),
            new Promise(r => setTimeout(r, 1500)),
        ]);
        if (token !== this._cgTransitionToken) {
            console.debug('[STGE-CG] showCg aborted: token mismatch', { token, current: this._cgTransitionToken });
            return;
        }

        document.body.classList.add('stge-cg-active');

        if (trans === 'flash' || trans === 'black') {
            if (this.cgCurtainEl) {
                this.cgCurtainEl.className = `stge-cg-curtain is-${trans}`;
                void this.cgCurtainEl.offsetWidth;
                this.cgCurtainEl.classList.add('is-active');
            }
            await new Promise(r => setTimeout(r, trans === 'flash' ? 120 : 220));
            if (token !== this._cgTransitionToken) {
                this.cgCurtainEl?.classList.remove('is-active');
                return;
            }
            this.cgImgEl.src = url;
            this.cgLayerEl.className = `stge-cg-layer trans-${trans} is-visible`;
            this.cgLayerEl.setAttribute('aria-hidden', 'false');
            void this.cgLayerEl.offsetWidth;
            await new Promise(r => setTimeout(r, 35));
            this.cgCurtainEl?.classList.remove('is-active');
        } else {
            this.cgCurtainEl?.classList.remove('is-active');
            this.cgImgEl.src = url;
            this.cgLayerEl.className = 'stge-cg-layer trans-fade';
            void this.cgLayerEl.offsetWidth;
            this.cgLayerEl.classList.add('is-visible');
            this.cgLayerEl.setAttribute('aria-hidden', 'false');
        }
    }

    setCgMotion(motion = 'off') {
        if (!this.cgLayerEl) return;
        const clean = String(motion || 'off').trim().toLowerCase();
        if (!clean || clean === 'off' || clean === 'none') {
            delete this.cgLayerEl.dataset.cgMotion;
        } else {
            this.cgLayerEl.dataset.cgMotion = clean;
        }
    }

    hideCg({ immediate = false } = {}) {
        const token = ++this._cgTransitionToken;
        this.activeCg = null;
        this.setCgMotion('off');
        if (this._cgSpriteRestoreTimer) {
            clearTimeout(this._cgSpriteRestoreTimer);
            this._cgSpriteRestoreTimer = null;
        }
        this.cgCurtainEl?.classList.remove('is-active');

        if (immediate) {
            this.cgLayerEl.classList.remove('is-visible', 'is-exiting');
            this.cgLayerEl.setAttribute('aria-hidden', 'true');
            document.body.classList.remove('stge-cg-active');
            return;
        }

        const wasVisible = this.cgLayerEl.classList.contains('is-visible');
        this.cgLayerEl.classList.remove('is-visible');
        this.cgLayerEl.setAttribute('aria-hidden', 'true');
        if (wasVisible) {
            this.cgLayerEl.classList.add('is-exiting');
        }

        // Stagger sprite restoration slightly so sprites don't bleed through the dark CG layer
        this._cgSpriteRestoreTimer = setTimeout(() => {
            this._cgSpriteRestoreTimer = null;
            if (token !== this._cgTransitionToken) return;
            document.body.classList.remove('stge-cg-active');
            this.cgLayerEl.classList.remove('is-exiting');
        }, wasVisible ? 180 : 0);
    }

    setCgGeneratingBadge(visible, text = '正在生成剧情 CG...') {
        if (!this.cgBadgeEl) return;
        this.cgBadgeTextEl.textContent = text;
        this.cgBadgeEl.style.display = visible ? 'flex' : 'none';
    }

    setPrefetchBadge(state = 'hidden', text = '') {
        if (!this.prefetchBadgeEl) return;
        if (!state || state === 'hidden' || state === 'idle') {
            this.prefetchBadgeEl.style.display = 'none';
            this.prefetchBadgeEl.classList.remove('is-loading', 'is-ready', 'is-error');
            return;
        }
        const mode = state === 'ready' ? 'ready' : (state === 'error' ? 'error' : 'loading');
        this.prefetchBadgeEl.classList.remove('is-loading', 'is-ready', 'is-error');
        this.prefetchBadgeEl.classList.add(`is-${mode}`);
        if (this.prefetchBadgeIcoEl) {
            this.prefetchBadgeIcoEl.className = mode === 'ready'
                ? 'fa-solid fa-circle-check stge-prefetch-badge-ico'
                : (mode === 'error'
                    ? 'fa-solid fa-triangle-exclamation stge-prefetch-badge-ico'
                    : 'fa-solid fa-spinner fa-spin stge-prefetch-badge-ico');
        }
        const fallbackText = mode === 'ready' ? '下一幕已就绪' : (mode === 'error' ? '预热已取消' : '正在预热下一幕...');
        if (this.prefetchBadgeTextEl) this.prefetchBadgeTextEl.textContent = text || fallbackText;
        this.prefetchBadgeEl.style.display = 'flex';
    }

    showCgConfirmBanner(desc, onConfirm, onCancel) {
        if (!this.cgConfirmBannerEl) return;
        this.cgConfirmBannerEl.classList.remove('is-error');
        this.cgConfirmDescEl.innerHTML = '';
        const titleEl = document.createElement('div');
        titleEl.className = 'stge-cg-banner-title';
        titleEl.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i><span>触发剧情 CG</span>';
        const subEl = document.createElement('div');
        subEl.className = 'stge-cg-banner-sub';
        subEl.textContent = desc || '';
        this.cgConfirmDescEl.append(titleEl, subEl);
        this.cgConfirmYesBtn.innerHTML = '<i class="fa-solid fa-wand-magic-sparkles"></i><span>生成 CG</span>';
        this.cgConfirmNoBtn.textContent = '跳过';
        this.cgConfirmBannerEl.style.display = 'flex';
        this.cgConfirmYesBtn.onclick = () => { this.cgConfirmBannerEl.style.display = 'none'; onConfirm?.(); };
        this.cgConfirmNoBtn.onclick = () => { this.cgConfirmBannerEl.style.display = 'none'; onCancel?.(); };
    }

    showCgRetryBanner(desc, errMsg, onRetry, onDismiss) {
        if (!this.cgConfirmBannerEl) return;
        const shortErr = String(errMsg || '').replace(/\s+/g, ' ').slice(0, 60);
        this.cgConfirmBannerEl.classList.add('is-error');
        this.cgConfirmDescEl.innerHTML = '';
        const titleEl = document.createElement('div');
        titleEl.className = 'stge-cg-banner-title';
        titleEl.innerHTML = `<i class="fa-solid fa-triangle-exclamation"></i><span>CG 生成失败</span><span class="stge-cg-banner-err"></span>`;
        titleEl.querySelector('.stge-cg-banner-err').textContent = shortErr || '未知错误';
        const subEl = document.createElement('div');
        subEl.className = 'stge-cg-banner-sub';
        subEl.textContent = desc || '';
        this.cgConfirmDescEl.append(titleEl, subEl);
        this.cgConfirmYesBtn.innerHTML = '<i class="fa-solid fa-rotate-right"></i><span>重试</span>';
        this.cgConfirmNoBtn.textContent = '忽略';
        this.cgConfirmBannerEl.style.display = 'flex';
        this.cgConfirmYesBtn.onclick = () => { this.cgConfirmBannerEl.style.display = 'none'; onRetry?.(); };
        this.cgConfirmNoBtn.onclick = () => { this.cgConfirmBannerEl.style.display = 'none'; onDismiss?.(); };
    }

    hideCgConfirmBanner() {
        if (this.cgConfirmBannerEl) this.cgConfirmBannerEl.style.display = 'none';
    }

    async restoreFromSnapshot(snapshot, { instantBg = false, mesId = null } = {}) {
        const cgSnap = snapshot?.activeCg || null;
        const nextCgUrl = cgSnap ? (this.resolveCgUrl?.(cgSnap, mesId) || cgSnap.url || null) : null;
        if (nextCgUrl) {
            document.body.classList.add('stge-cg-active');
        } else {
            this.hideCg({ immediate: true });
        }
        this.hideCutscene();
        this.hideCaption();
        this.hideBanner();
        this.bgFlashEl?.classList.remove('is-active');
        if (!snapshot) {
            this.hidePortrait();
            this.resetCamera();
            this.setFilter('off');
            this.setWeather('off');
            this.setCinema(false);
            this.setVignette('off');
            this.setOverlay('off');
            this.setSpotlight('off');
            this.setBgBlur(0);
            this.setEyelid('open');
            return;
        }
        const bgTag = typeof snapshot.bg === 'string' ? snapshot.bg : snapshot.bg?.tag;
        if (bgTag) {
            await this.setBackground(bgTag, 'crossfade', {
                skipCutscene: true,
                force: false,
                instant: Boolean(instantBg),
                keepCg: Boolean(nextCgUrl),
            });
        }
        if (snapshot.camera) {
            this.setCamera(snapshot.camera);
        } else {
            this.resetCamera();
        }
        this.setFilter(snapshot.filter || 'off');
        if (nextCgUrl) {
            const sameVisibleCg = this.activeCg?.url === nextCgUrl && this.cgLayerEl?.classList?.contains('is-visible');
            if (sameVisibleCg) {
                this.activeCg.desc = cgSnap.desc || this.activeCg.desc || '';
                document.body.classList.add('stge-cg-active');
            } else {
                await this.showCg(nextCgUrl, cgSnap.desc || '', { transition: 'fade' });
            }
        }
        this.setCgMotion(snapshot.cgMotion || 'off');
        this.setWeather(snapshot.weather?.type || 'off', snapshot.weather?.intensity || 'medium');
        this.setUiHidden(Boolean(snapshot.uiHidden));
        this.setCinema(Boolean(snapshot.cinema));
        this.setVignette(snapshot.vignette || 'off');
        this.setOverlay(snapshot.overlay || 'off');
        this.setSpotlight(snapshot.spotlight?.speaker || 'off', snapshot.spotlight?.mode || 'normal');
        this.setBgBlur(snapshot.bgBlur || 0);
        this.setEyelid(snapshot.eyelid === 'closed' ? 'close' : 'open');
        if (snapshot.portrait?.speaker) {
            await this.showPortrait(snapshot.portrait.speaker, snapshot.portrait.expression || 'neutral', {
                silhouette: Boolean(snapshot.portrait.silhouette),
            });
        } else {
            this.hidePortrait();
        }
    }
}