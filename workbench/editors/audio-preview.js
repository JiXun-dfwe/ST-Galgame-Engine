import { resolveProxyUrl } from '../../core/proxy-config.js';
export function createAudioPreview({ playingIcon = 'fa-pause', playingTitle = '暂停试听' } = {}) {
    let previewAudio = null;
    let previewUrl = '';
    let previewBtn = null;

    function setPreviewBtnState(btn, playing) {
        if (!btn) return;
        btn.innerHTML = playing ? `<i class="fa-solid ${playingIcon}"></i>` : '<i class="fa-solid fa-play"></i>';
        btn.title = playing ? playingTitle : '试听';
        btn.classList.toggle('is-playing', Boolean(playing));
    }

    function stopPreview() {
        if (previewBtn) {
            setPreviewBtnState(previewBtn, false);
            previewBtn = null;
        }
        if (previewAudio) {
            try { previewAudio.pause(); previewAudio.src = ''; } catch { /* ignore */ }
            previewAudio = null;
        }
        previewUrl = '';
    }

    function playPreview(url, btn = null) {
        const clean = String(url || '').trim();
        if (!clean) {
            window.toastr?.warning('请先填写音频 URL');
            return;
        }
        if (previewAudio && previewUrl === clean && (!btn || previewBtn === btn)) {
            if (!previewAudio.paused) {
                previewAudio.pause();
                setPreviewBtnState(btn || previewBtn, false);
                return;
            }
            if (btn) previewBtn = btn;
            setPreviewBtnState(previewBtn, true);
            previewAudio.play().catch((err) => {
                setPreviewBtnState(previewBtn, false);
                window.toastr?.warning('试听失败: ' + (err?.message || '无法加载音频'), 'ST Galgame Engine');
            });
            return;
        }
        stopPreview();
        const audio = new Audio(resolveProxyUrl(clean));
        audio.volume = 0.7;
        previewAudio = audio;
        previewUrl = clean;
        previewBtn = btn || null;
        if (previewBtn) setPreviewBtnState(previewBtn, true);
        audio.addEventListener('ended', () => {
            if (previewAudio === audio) {
                if (previewBtn) setPreviewBtnState(previewBtn, false);
                previewAudio = null;
                previewUrl = '';
                previewBtn = null;
            }
        });
        audio.addEventListener('error', () => {
            if (previewAudio === audio && previewBtn) setPreviewBtnState(previewBtn, false);
        });
        audio.play().catch((err) => {
            if (previewAudio === audio) {
                if (previewBtn) setPreviewBtnState(previewBtn, false);
                previewAudio = null;
                previewUrl = '';
                previewBtn = null;
            }
            window.toastr?.warning('试听失败: ' + (err?.message || '无法加载音频'), 'ST Galgame Engine');
        });
    }

    function getPreviewUrl() {
        return previewUrl;
    }

    function syncPreviewBtn(url, btn) {
        const clean = String(url || '').trim();
        const isPlaying = Boolean(clean && previewAudio && !previewAudio.paused && previewUrl === clean);
        if (isPlaying && btn) previewBtn = btn;
        setPreviewBtnState(btn, isPlaying);
        return isPlaying;
    }

    return { stopPreview, playPreview, setPreviewBtnState, syncPreviewBtn, getPreviewUrl };
}
