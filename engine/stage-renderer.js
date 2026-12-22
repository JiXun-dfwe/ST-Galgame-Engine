import { resolveProxyUrl } from '../core/proxy-config.js';
/**
 * Lightweight Background & Event CG Layer.
 * Delegates character sprites and positioning to STGE's built-in multi-actor stage (#stge-stage) and SillyTavern's native
 * Expressions extension (never renders competing sprites and never hides `#expression-holder`).
 */
import { CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX, getScopedBgMappings } from '../core/constants.js';
import { extractBgUrlFromCss, resolveBackgroundLighting } from '../core/bg-lighting.js';
import { logDebug } from '../core/utils.js';

import { stageFxOverlayMethods } from './stage-fx-overlay.js';
import { stageUiOverlayMethods } from './stage-ui-overlays.js';
import { stageCgMethods } from './stage-cg.js';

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
        this._timers = new Map();
        this.activePortrait = null;
        this._portraitToken = 0;
        this._cutsceneToken = 0;
        this._cutsceneDismissResolver = null;
        this.cameraState = { zoom: 1, pan: 'center', panX: 0, dutch: 0, motion: null, focusSpeaker: null };
        this.activeFilter = 'off';
        this.activeWeather = { type: 'off', intensity: 'medium' };
        this._weatherRaf = null;
        this._weatherParticles = [];
        this.pureView = false;

        this._mountNativeLayers();
    }

    _scheduleTimer(key, fn, ms) {
        this._clearTimer(key);
        const id = setTimeout(() => {
            this._timers.delete(key);
            fn();
        }, ms);
        this._timers.set(key, id);
        return id;
    }

    _clearTimer(key) {
        const id = this._timers?.get(key);
        if (id !== undefined) {
            clearTimeout(id);
            this._timers.delete(key);
        }
    }

    clearAllTimers() {
        if (!this._timers) return;
        for (const id of this._timers.values()) clearTimeout(id);
        this._timers.clear();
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
            <div class="stge-floor-end-bar" role="toolbar" aria-label="剧情推进快捷操作" aria-hidden="true">
                <button type="button" class="menu_button stge-floor-end-btn stge-floor-end-continue" title="继续推进下一段剧情">
                    <i class="fa-solid fa-forward"></i><span>继续剧情</span>
                </button>
                <button type="button" class="menu_button stge-floor-end-btn stge-floor-end-input" title="展开输入框自由回复">
                    <i class="fa-solid fa-keyboard"></i><span>自由输入</span>
                </button>
            </div>
            <div class="stge-toast-container" aria-live="polite"></div>
            <button class="menu_button stge-pure-restore-btn" title="退出纯净模式 (Esc)">
                <i class="fa-solid fa-eye"></i> 恢复界面
            </button>
            <div class="stge-immersive-bar" role="toolbar" aria-label="沉浸模式快捷栏">
                <button type="button" class="menu_button stge-imm-btn stge-imm-settings-btn" title="临时展开/收起顶部设置栏"><i class="fa-solid fa-sliders"></i><span>设置</span></button>
                <button type="button" class="menu_button stge-imm-btn stge-imm-input-btn" title="临时展开/收起输入框"><i class="fa-solid fa-keyboard"></i><span>输入</span></button>
                <button type="button" class="menu_button stge-imm-btn stge-imm-exit-btn" title="退出沉浸模式 (Esc 或 Alt+~)"><i class="fa-solid fa-compress"></i><span>退出沉浸</span></button>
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
        this.immersiveSettingsBtn = hud.querySelector('.stge-imm-settings-btn');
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
        this.floorEndBarEl = hud.querySelector('.stge-floor-end-bar');
        this.floorEndContinueBtn = hud.querySelector('.stge-floor-end-continue');
        this.floorEndInputBtn = hud.querySelector('.stge-floor-end-input');
        this.onFloorEndContinue = null;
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
        this.immersiveSettingsBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.toggleImmersiveSettings(); });
        this.immersiveInputBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.toggleImmersiveInput(); });
        this.immersiveExitBtn?.addEventListener('click', (e) => { e.stopPropagation(); window.STGalgameEngine?.setImmersiveMode?.(false); });
        this.floorEndContinueBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.setFloorEndBarVisible(false);
            this.onFloorEndContinue?.();
        });
        this.floorEndInputBtn?.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleImmersiveInput(true);
        });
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
        this._clearTimer('cameraRack');
        document.body.classList.remove('stge-camera-rack');

        if (isDefault) {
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
                this._scheduleTimer('cameraRack', () => {
                    document.body.classList.remove('stge-camera-rack');
                }, 280);
            }
        }
    }

    resetCamera() {
        this.setCamera({ zoom: 1, pan: 'center', vpan: 'center', panX: 0, panY: 0, dutch: 0, motion: null, focusSpeaker: null });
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
            document.body.classList.remove('stge-immersive-input-open', 'stge-immersive-settings-open');
            this.immersiveInputBtn?.classList?.remove('is-active');
            this.immersiveSettingsBtn?.classList?.remove('is-active');
        }
        window.STGalgameEngine?.syncSingleFloorView?.();
        window.STGalgameEngine?.syncFloorEndBar?.();
        if (!s.enabled) {
            this.setFloorEndBarVisible(false);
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

    toggleImmersiveSettings(force = null) {
        const next = force !== null ? Boolean(force) : !document.body.classList.contains('stge-immersive-settings-open');
        document.body.classList.toggle('stge-immersive-settings-open', next);
        this.immersiveSettingsBtn?.classList?.toggle('is-active', next);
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
        img.src = resolveProxyUrl(url);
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

    _toCssUrl(rawUrl) {
        const url = resolveProxyUrl(rawUrl);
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

Object.assign(
    StageRenderer.prototype,
    stageFxOverlayMethods,
    stageUiOverlayMethods,
    stageCgMethods,
);
