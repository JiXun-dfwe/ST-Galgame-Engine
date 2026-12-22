/**
 * Shared modal dialog stack, backdrop close helper, and image lightbox UI.
 */

const _openDialogStack = [];
let _escListenerBound = false;

function ensureEscListener() {
    if (_escListenerBound) return;
    _escListenerBound = true;
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (!_openDialogStack.length) {
            window.STGalgameEngine?.handleMetaEscape?.(e);
            return;
        }
        if (document.querySelector('dialog.popup[open], .popup:not([style*="display: none"])')) return;
        const top = _openDialogStack[_openDialogStack.length - 1];
        if (!top || !top.hasAttribute('open')) {
            _openDialogStack.pop();
            return;
        }
        e.preventDefault();
        top.dispatchEvent(new Event('cancel', { cancelable: true }));
        closeModalDialog(top);
    });
}

export function openModalDialog(modal) {
    if (!modal) return;
    ensureEscListener();
    if (typeof modal.close === 'function' && modal.open) {
        try { modal.close(); } catch { /* ignore */ }
    }
    modal.setAttribute('open', '');
    modal.style.setProperty('display', 'flex', 'important');
    if (!modal.style.zIndex) {
        const z = modal.classList.contains('stge-img-lightbox')
            ? '999900'
            : (modal.classList.contains('stge-sub-modal') ? '30058' : '30050');
        modal.style.setProperty('z-index', z, 'important');
    }
    const idx = _openDialogStack.indexOf(modal);
    if (idx !== -1) _openDialogStack.splice(idx, 1);
    _openDialogStack.push(modal);
}

export function closeModalDialog(modal) {
    if (!modal) return;
    if (typeof modal.close === 'function' && modal.open) {
        try { modal.close(); } catch { /* ignore */ }
    }
    modal.removeAttribute('open');
    modal.style.display = 'none';
    const idx = _openDialogStack.indexOf(modal);
    if (idx !== -1) _openDialogStack.splice(idx, 1);
}

export function bindBackdropClose(modal, onClose = null) {
    if (!modal || modal.dataset.stgeBackdropBound === '1') return;
    modal.dataset.stgeBackdropBound = '1';
    let downOnBackdrop = false;
    modal.addEventListener('pointerdown', (e) => {
        downOnBackdrop = (e.target === modal);
    });
    modal.addEventListener('click', (e) => {
        const shouldClose = downOnBackdrop && e.target === modal;
        downOnBackdrop = false;
        if (!shouldClose) return;
        if (typeof onClose === 'function') onClose();
        else closeModalDialog(modal);
    });
}

export function openImageLightbox(src, title = '') {
    let lb = document.getElementById('stge-img-lightbox');
    if (!lb) {
        lb = document.createElement('dialog');
        lb.id = 'stge-img-lightbox';
        lb.className = 'stge-img-lightbox';
        lb.innerHTML = `
            <div class="stge-img-lightbox-box">
                <button type="button" class="stge-result-del" title="关闭">×</button>
                <div class="stge-img-lightbox-stage"><img alt="放大预览" /></div>
                <div class="stge-img-lightbox-cap"></div>
            </div>
        `;
        lb.querySelector('.stge-result-del')?.addEventListener('click', () => closeModalDialog(lb));
        lb.querySelector('.stge-img-lightbox-stage')?.addEventListener('click', () => closeModalDialog(lb));
        bindBackdropClose(lb);
        document.body.appendChild(lb);
    }
    const imgEl = lb.querySelector('img');
    const capEl = lb.querySelector('.stge-img-lightbox-cap');
    if (imgEl) imgEl.src = src;
    if (capEl) capEl.textContent = title;
    openModalDialog(lb);
}
