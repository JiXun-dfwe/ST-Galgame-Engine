/**
 * Event CG layer, motion, prefetch badge, and CG confirm/retry banner methods for StageRenderer.
 */
import { logDebug } from '../core/utils.js';

export const stageCgMethods = {
    async showCg(url, desc = '', { transition = 'fade' } = {}) {
        if (!url) return;
        const token = ++this._cgTransitionToken;
        this._clearTimer('cgSpriteRestore');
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
            logDebug('CG', 'showCg aborted: token mismatch', { token, current: this._cgTransitionToken });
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
    },

    setCgMotion(motion = 'off') {
        if (!this.cgLayerEl) return;
        const clean = String(motion || 'off').trim().toLowerCase();
        if (!clean || clean === 'off' || clean === 'none') {
            delete this.cgLayerEl.dataset.cgMotion;
        } else {
            this.cgLayerEl.dataset.cgMotion = clean;
        }
    },

    hideCg({ immediate = false } = {}) {
        const token = ++this._cgTransitionToken;
        this.activeCg = null;
        this.setCgMotion('off');
        this._clearTimer('cgSpriteRestore');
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
        this._scheduleTimer('cgSpriteRestore', () => {
            if (token !== this._cgTransitionToken) return;
            document.body.classList.remove('stge-cg-active');
            this.cgLayerEl.classList.remove('is-exiting');
        }, wasVisible ? 180 : 0);
    },

    setCgGeneratingBadge(visible, text = '正在生成剧情 CG...') {
        if (!this.cgBadgeEl) return;
        this.cgBadgeTextEl.textContent = text;
        this.cgBadgeEl.style.display = visible ? 'flex' : 'none';
    },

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
    },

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
    },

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
    },

    hideCgConfirmBanner() {
        if (this.cgConfirmBannerEl) this.cgConfirmBannerEl.style.display = 'none';
    },

};
