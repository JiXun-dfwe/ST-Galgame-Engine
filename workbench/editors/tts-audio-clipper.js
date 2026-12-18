/**
 * Lightweight pure-frontend Audio/Video Clipping Workbench for Multi-Character TTS.
 * - Decodes common audio/video formats via Web Audio API (`decodeAudioData`).
 * - Supports trimming selection, cutting out middle segments with crossfade splice, undo & reset.
 * - Encodes trimmed selection to mono 16-bit PCM WAV, saves to SillyTavern local library, or binds to TTS speakers.
 */

const PEAK_BLOCK_SIZE = 256;
const HANDLE_HIT_PX = 10;
const RULER_H = 20;
const FADE_MS = 15;
const CROSSFADE_MS = 15;
const NORMALIZE_TARGET = 0.89;
const GOLDEN_MIN_SEC = 3.5;
const GOLDEN_MAX_SEC = 5.0;
const MAX_UNDO_STEPS = 8;
const NEW_SPEAKER_VALUE = '__stge_new_speaker__';

function formatTime(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const mins = Math.floor(s / 60);
    const rem = (s - mins * 60).toFixed(2).padStart(5, '0');
    return `${String(mins).padStart(2, '0')}:${rem}`;
}

function buildPeaks(audioBuffer) {
    const chCount = audioBuffer.numberOfChannels;
    const total = audioBuffer.length;
    const bins = Math.max(1, Math.ceil(total / PEAK_BLOCK_SIZE));
    const mins = new Float32Array(bins);
    const maxs = new Float32Array(bins);
    const channels = [];
    for (let c = 0; c < chCount; c++) channels.push(audioBuffer.getChannelData(c));
    for (let b = 0; b < bins; b++) {
        const start = b * PEAK_BLOCK_SIZE;
        const end = Math.min(total, start + PEAK_BLOCK_SIZE);
        let mn = 1;
        let mx = -1;
        for (let i = start; i < end; i++) {
            let sum = 0;
            for (let c = 0; c < chCount; c++) sum += channels[c][i];
            const v = sum / chCount;
            if (v < mn) mn = v;
            if (v > mx) mx = v;
        }
        mins[b] = mn;
        maxs[b] = mx;
    }
    return { mins, maxs, bins, sampleRate: audioBuffer.sampleRate, duration: audioBuffer.duration };
}

function spliceOutAudioBuffer(audioCtx, audioBuffer, startSec, endSec) {
    const sr = audioBuffer.sampleRate;
    const total = audioBuffer.length;
    const startIdx = Math.max(0, Math.min(total, Math.floor(startSec * sr)));
    const endIdx = Math.max(startIdx, Math.min(total, Math.ceil(endSec * sr)));
    const leftLen = startIdx;
    const rightLen = total - endIdx;
    if (leftLen + rightLen < Math.floor(sr * 0.2)) {
        throw new Error('删除后剩余音频过短（至少需保留 0.2 秒）');
    }

    const crossfade = (leftLen > 0 && rightLen > 0)
        ? Math.min(Math.floor((sr * CROSSFADE_MS) / 1000), Math.floor(leftLen / 2), Math.floor(rightLen / 2))
        : 0;
    const newLen = leftLen + rightLen - crossfade;
    const nextBuf = audioCtx.createBuffer(audioBuffer.numberOfChannels, newLen, sr);

    for (let c = 0; c < audioBuffer.numberOfChannels; c++) {
        const src = audioBuffer.getChannelData(c);
        const dst = nextBuf.getChannelData(c);
        const leftBody = leftLen - crossfade;
        if (leftBody > 0) dst.set(src.subarray(0, leftBody), 0);
        for (let i = 0; i < crossfade; i++) {
            const t = i / Math.max(1, crossfade);
            dst[leftBody + i] = src[leftBody + i] * (1 - t) + src[endIdx + i] * t;
        }
        if (rightLen - crossfade > 0) {
            dst.set(src.subarray(endIdx + crossfade, total), leftBody + crossfade);
        }
    }
    return { buffer: nextBuf, seamSec: leftLen / sr };
}

function extractMonoSlice(audioBuffer, startSec, endSec, { normalize = true, fade = true } = {}) {
    const sr = audioBuffer.sampleRate;
    const startIdx = Math.max(0, Math.min(audioBuffer.length - 1, Math.floor(startSec * sr)));
    const endIdx = Math.max(startIdx + 1, Math.min(audioBuffer.length, Math.ceil(endSec * sr)));
    const len = endIdx - startIdx;
    const out = new Float32Array(len);
    const chCount = audioBuffer.numberOfChannels;
    const channels = [];
    for (let c = 0; c < chCount; c++) channels.push(audioBuffer.getChannelData(c));

    let peak = 0;
    for (let i = 0; i < len; i++) {
        let sum = 0;
        for (let c = 0; c < chCount; c++) sum += channels[c][startIdx + i];
        const v = sum / chCount;
        out[i] = v;
        const av = Math.abs(v);
        if (av > peak) peak = av;
    }
    if (normalize && peak > 1e-4) {
        const gain = Math.min(8, NORMALIZE_TARGET / peak);
        for (let i = 0; i < len; i++) out[i] = Math.max(-1, Math.min(1, out[i] * gain));
    }
    if (fade) {
        const fadeSamples = Math.min(Math.floor(len / 2), Math.floor((sr * FADE_MS) / 1000));
        for (let i = 0; i < fadeSamples; i++) {
            const w = i / Math.max(1, fadeSamples);
            out[i] *= w;
            out[len - 1 - i] *= w;
        }
    }
    return { samples: out, sampleRate: sr };
}

function encodeMonoWavBlob(samples, sampleRate) {
    const dataBytes = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const writeStr = (offset, str) => {
        for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataBytes, true);
    let offset = 44;
    for (let i = 0; i < samples.length; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        offset += 2;
    }
    return new Blob([buffer], { type: 'audio/wav' });
}

export function createTtsAudioClipper({
    promptLangOptions,
    uploadRefAudio,
    saveLocalAudioFile,
    deleteLocalAudioFile,
    verifyLocalAudioFiles,
    getSavedClips,
    saveSavedClips,
    getSpeakerOptions,
    onImportClip,
}) {
    let audioCtx = null;
    let originalBuffer = null;
    let audioBuffer = null;
    let undoStack = [];
    let peaks = null;
    let sourceFileName = '';
    let viewStart = 0;
    let viewDuration = 10;
    let selStart = 0;
    let selEnd = 0;
    let playingSource = null;
    let isPlaying = false;
    let playStartedAt = 0;
    let playOffsetSec = 0;
    let playEndSec = 0;
    let playHeadSec = 0;
    let rafId = 0;
    let dragMode = null;
    let dragAnchorX = 0;
    let dragAnchorSec = 0;
    let dragAnchorViewStart = 0;
    let resizeObserver = null;
    let libAudioEl = null;
    let libPlayingId = '';
    let libEditingId = '';
    let libMissingUrls = new Set();

    const ensureAudioContext = () => {
        if (!audioCtx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            if (!Ctx) throw new Error('当前浏览器不支持 Web Audio API');
            audioCtx = new Ctx();
        }
        return audioCtx;
    };

    const clampView = () => {
        if (!audioBuffer) { viewStart = 0; viewDuration = 10; return; }
        const dur = audioBuffer.duration;
        viewDuration = Math.max(Math.min(dur, 0.5), Math.min(dur, viewDuration));
        viewStart = Math.max(0, Math.min(Math.max(0, dur - viewDuration), viewStart));
    };

    const secToX = (sec, width) => (viewDuration ? ((sec - viewStart) / viewDuration) * width : 0);
    const xToSec = (x, width) => (width ? viewStart + (x / width) * viewDuration : viewStart);
    function getEls(modal) {
        const root = modal.querySelector('#stge-wb-tts-clipper');
        if (!root) return null;
        return {
            root,
            dropZone: root.querySelector('#stge-clip-drop'),
            fileInput: root.querySelector('#stge-clip-file'),
            pickBtn: root.querySelector('#stge-clip-pick'),
            fileInfo: root.querySelector('#stge-clip-file-info'),
            workspace: root.querySelector('#stge-clip-workspace'),
            canvas: root.querySelector('#stge-clip-canvas'),
            scrollbar: root.querySelector('#stge-clip-scroll'),
            zoomRange: root.querySelector('#stge-clip-zoom'),
            zoomFitBtn: root.querySelector('#stge-clip-zoom-fit'),
            playBtn: root.querySelector('#stge-clip-play'),
            cutBtn: root.querySelector('#stge-clip-cut'),
            undoBtn: root.querySelector('#stge-clip-undo'),
            resetBtn: root.querySelector('#stge-clip-reset'),
            loopChk: root.querySelector('#stge-clip-loop'),
            normChk: root.querySelector('#stge-clip-normalize'),
            fadeChk: root.querySelector('#stge-clip-fade'),
            timeBadge: root.querySelector('#stge-clip-time-badge'),
            durHint: root.querySelector('#stge-clip-dur-hint'),
            speakerSel: root.querySelector('#stge-clip-speaker'),
            newSpeakerInput: root.querySelector('#stge-clip-new-speaker'),
            promptTextInput: root.querySelector('#stge-clip-prompt-text'),
            promptLangSel: root.querySelector('#stge-clip-prompt-lang'),
            downloadBtn: root.querySelector('#stge-clip-download'),
            saveLocalBtn: root.querySelector('#stge-clip-save-local'),
            importBtn: root.querySelector('#stge-clip-import'),
            statusEl: root.querySelector('#stge-clip-status'),
            libraryList: modal.querySelector('#stge-clip-library-list'),
            libraryCount: modal.querySelector('#stge-clip-library-count'),
            libSearch: modal.querySelector('#stge-clip-lib-search'),
            libLang: modal.querySelector('#stge-clip-lib-lang'),
            libVerifyBtn: modal.querySelector('#stge-clip-lib-verify'),
            libCleanBtn: modal.querySelector('#stge-clip-lib-clean'),
        };
    }

    function setStatus(els, msg, level = '') {
        if (!els?.statusEl) return;
        els.statusEl.textContent = msg || '';
        els.statusEl.dataset.level = level;
    }

    function updateEditButtons(els) {
        if (!els) return;
        if (els.cutBtn) els.cutBtn.disabled = !audioBuffer || selEnd <= selStart;
        if (els.undoBtn) els.undoBtn.disabled = undoStack.length === 0;
        if (els.resetBtn) els.resetBtn.disabled = !originalBuffer || audioBuffer === originalBuffer;
    }

    function updateFileInfo(els) {
        if (!els || !audioBuffer) return;
        const edited = originalBuffer && audioBuffer !== originalBuffer ? '（已剪辑）' : '';
        els.fileInfo.textContent = `${sourceFileName}${edited} · ${formatTime(audioBuffer.duration)} · ${audioBuffer.sampleRate}Hz · ${audioBuffer.numberOfChannels}声道`;
    }

    function updateTimeReadout(els) {
        if (!els) return;
        const len = Math.max(0, selEnd - selStart);
        els.timeBadge.textContent = `${formatTime(selStart)} → ${formatTime(selEnd)}  (${len.toFixed(2)}s)`;
        updateEditButtons(els);
        if (!audioBuffer || len <= 0) {
            els.durHint.textContent = '';
            els.durHint.dataset.level = '';
            return;
        }
        if (len >= GOLDEN_MIN_SEC && len <= GOLDEN_MAX_SEC) {
            els.durHint.textContent = '黄金时长 (3.5–5s)';
            els.durHint.dataset.level = 'good';
        } else if (len < 1.5) {
            els.durHint.textContent = '偏短，建议 3.5–5s';
            els.durHint.dataset.level = 'warn';
        } else if (len > 10) {
            els.durHint.textContent = '偏长，建议 3.5–5s';
            els.durHint.dataset.level = 'warn';
        } else {
            els.durHint.textContent = '可用时长';
            els.durHint.dataset.level = 'ok';
        }
    }

    function syncScrollAndZoom(els) {
        if (!els || !audioBuffer) return;
        const dur = audioBuffer.duration;
        const maxScroll = Math.max(0, dur - viewDuration);
        els.scrollbar.max = String(Math.round(maxScroll * 1000));
        els.scrollbar.value = String(Math.round(viewStart * 1000));
        els.scrollbar.disabled = maxScroll <= 0.01;
        const ratio = Math.max(1, dur / Math.max(0.5, viewDuration));
        const sliderVal = Math.round((Math.log(ratio) / Math.log(Math.max(2, dur / 0.5))) * 100);
        els.zoomRange.value = String(Math.max(0, Math.min(100, Number.isFinite(sliderVal) ? sliderVal : 0)));
    }

    function drawWaveform(els) {
        if (!els?.canvas) return;
        const canvas = els.canvas;
        const rect = canvas.getBoundingClientRect();
        const width = Math.max(120, Math.floor(rect.width || canvas.clientWidth || 600));
        const height = Math.max(88, Math.floor(rect.height || canvas.clientHeight || 116));
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
            canvas.width = width * dpr;
            canvas.height = height * dpr;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = 'rgba(12, 16, 24, 0.72)';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
        ctx.fillRect(0, 0, width, RULER_H);
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, RULER_H + 0.5);
        ctx.lineTo(width, RULER_H + 0.5);
        ctx.stroke();

        const waveTop = RULER_H + 2;
        const waveH = height - waveTop - 2;
        const midY = waveTop + waveH / 2;
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
        ctx.beginPath();
        ctx.moveTo(0, midY);
        ctx.lineTo(width, midY);
        ctx.stroke();

        if (!audioBuffer || !peaks) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
            ctx.font = '12px sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText('请先导入音频或视频文件', width / 2, midY + 4);
            return;
        }

        const rawStep = viewDuration / Math.max(4, Math.floor(width / 90));
        const steps = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
        const tickStep = steps.find(s => s >= rawStep) || 600;
        const firstTick = Math.ceil(viewStart / tickStep) * tickStep;
        ctx.fillStyle = 'rgba(220, 230, 245, 0.65)';
        ctx.font = '10px monospace';
        ctx.textAlign = 'left';
        for (let t = firstTick; t <= viewStart + viewDuration; t += tickStep) {
            const x = secToX(t, width);
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
            ctx.beginPath();
            ctx.moveTo(x, RULER_H - 6);
            ctx.lineTo(x, RULER_H);
            ctx.stroke();
            const label = tickStep < 1 ? `${t.toFixed(1)}s` : formatTime(t).replace(/\.00$/, '');
            if (x < width - 38) ctx.fillText(label, x + 3, 13);
        }

        const x1 = secToX(selStart, width);
        const x2 = secToX(selEnd, width);
        const drawX1 = Math.max(0, Math.min(width, x1));
        const drawX2 = Math.max(0, Math.min(width, x2));
        const selLen = selEnd - selStart;
        const isGolden = selLen >= GOLDEN_MIN_SEC && selLen <= GOLDEN_MAX_SEC;
        if (drawX2 > drawX1) {
            ctx.fillStyle = isGolden ? 'rgba(66, 211, 146, 0.18)' : 'rgba(110, 168, 254, 0.18)';
            ctx.fillRect(drawX1, waveTop, drawX2 - drawX1, waveH);
        }

        const sr = peaks.sampleRate;
        const halfH = waveH * 0.44;
        for (let px = 0; px < width; px++) {
            const t0 = viewStart + (px / width) * viewDuration;
            const t1 = viewStart + ((px + 1) / width) * viewDuration;
            const b0 = Math.max(0, Math.min(peaks.bins - 1, Math.floor((t0 * sr) / PEAK_BLOCK_SIZE)));
            const b1 = Math.max(b0, Math.min(peaks.bins - 1, Math.floor((t1 * sr) / PEAK_BLOCK_SIZE)));
            let mn = 1;
            let mx = -1;
            for (let b = b0; b <= b1; b++) {
                if (peaks.mins[b] < mn) mn = peaks.mins[b];
                if (peaks.maxs[b] > mx) mx = peaks.maxs[b];
            }
            if (mx < mn) { mn = 0; mx = 0; }
            const inSel = t1 >= selStart && t0 <= selEnd;
            ctx.fillStyle = inSel
                ? (isGolden ? '#42d392' : '#7ab4ff')
                : 'rgba(180, 196, 220, 0.42)';
            const yTop = midY - mx * halfH;
            const yBot = midY - mn * halfH;
            ctx.fillRect(px, yTop, 1, Math.max(1, yBot - yTop));
        }

        const handleColor = isGolden ? '#42d392' : '#7ab4ff';
        const drawHandle = (x, alignLeft) => {
            if (x < -12 || x > width + 12) return;
            ctx.strokeStyle = colorOr(handleColor);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(x, waveTop);
            ctx.lineTo(x, height);
            ctx.stroke();
            ctx.fillStyle = handleColor;
            ctx.fillRect(alignLeft ? x : x - 7, waveTop, 7, 16);
        };
        const colorOr = (c) => c;
        drawHandle(x1, true);
        drawHandle(x2, false);

        const pxHead = secToX(playHeadSec, width);
        if (pxHead >= 0 && pxHead <= width) {
            ctx.strokeStyle = '#ffcf56';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.moveTo(pxHead, RULER_H);
            ctx.lineTo(pxHead, height);
            ctx.stroke();
        }
    }
    function stopLibraryAudio(els) {
        if (libAudioEl) {
            try { libAudioEl.pause(); libAudioEl.onended = null; libAudioEl.onerror = null; } catch { /* ignore */ }
            libAudioEl = null;
        }
        if (libPlayingId) {
            libPlayingId = '';
            if (els) renderLibrary(els);
        }
    }

    function stopPlayback(els) {
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        if (playingSource) {
            try { playingSource.onended = null; playingSource.stop(); playingSource.disconnect(); } catch { /* ignore */ }
            playingSource = null;
        }
        isPlaying = false;
        if (els?.playBtn) els.playBtn.innerHTML = '<i class="fa-solid fa-play"></i> 试听';
    }

    function startPlayback(els) {
        if (!audioBuffer || selEnd <= selStart) return;
        stopLibraryAudio(els);
        stopPlayback(els);
        const ctx = ensureAudioContext();
        if (ctx.state === 'suspended') ctx.resume().catch(() => {});
        const loop = Boolean(els.loopChk?.checked);
        const src = ctx.createBufferSource();
        src.buffer = audioBuffer;
        src.connect(ctx.destination);
        const dur = Math.max(0.05, selEnd - selStart);
        playOffsetSec = selStart; playEndSec = selEnd; playHeadSec = selStart;
        playStartedAt = ctx.currentTime; playingSource = src; isPlaying = true;
        if (els.playBtn) els.playBtn.innerHTML = '<i class="fa-solid fa-pause"></i> 暂停';
        if (loop) {
            src.loop = true; src.loopStart = selStart; src.loopEnd = selEnd; src.start(0, selStart);
        } else {
            src.start(0, selStart, dur);
            src.onended = () => {
                if (playingSource === src) { stopPlayback(els); playHeadSec = selStart; drawWaveform(els); }
            };
        }
        const tick = () => {
            if (!isPlaying || !playingSource) return;
            const elapsed = ctx.currentTime - playStartedAt;
            playHeadSec = loop ? playOffsetSec + (elapsed % dur) : Math.min(playEndSec, playOffsetSec + elapsed);
            drawWaveform(els);
            rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
    }

    function buildClipWav(els) {
        if (!audioBuffer || selEnd <= selStart) throw new Error('请先加载音频并选择有效区间');
        const { samples, sampleRate } = extractMonoSlice(audioBuffer, selStart, selEnd, {
            normalize: Boolean(els.normChk?.checked),
            fade: Boolean(els.fadeChk?.checked),
        });
        return encodeMonoWavBlob(samples, sampleRate);
    }

    const sanitizeFileBase = (name) => String(name || 'clip').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'clip';

    function applyDecodedBuffer(els, decoded, name, { resetOrigin = true, nextSelStart = 0, nextSelEnd = null } = {}) {
        stopPlayback(els);
        audioBuffer = decoded;
        if (resetOrigin) {
            originalBuffer = decoded;
            undoStack = [];
            sourceFileName = name || sourceFileName || 'clip.wav';
        }
        peaks = buildPeaks(decoded);
        const dur = decoded.duration;
        selStart = Math.max(0, Math.min(dur, nextSelStart));
        selEnd = nextSelEnd !== null ? Math.max(selStart, Math.min(dur, nextSelEnd)) : Math.min(dur, 4.5);
        playHeadSec = selStart;
        if (resetOrigin) {
            viewStart = 0;
            viewDuration = dur > 60 ? 30 : dur;
        }
        clampView();
        els.workspace.style.display = '';
        updateFileInfo(els);
        syncScrollAndZoom(els);
        updateTimeReadout(els);
        drawWaveform(els);
    }

    async function loadMediaFile(els, file) {
        if (!file) return;
        stopPlayback(els);
        setStatus(els, `正在解码：${file.name}…`, 'info');
        els.fileInfo.textContent = `加载中：${file.name}`;
        try {
            const arr = await file.arrayBuffer();
            const ctx = ensureAudioContext();
            const decoded = await ctx.decodeAudioData(arr);
            applyDecodedBuffer(els, decoded, file.name, { resetOrigin: true });
            setStatus(els, '解码完成：可框选保留片段，也可框选杂音/停顿后点「剪掉选区」拼接', 'good');
        } catch (err) {
            console.warn('[ST-Galgame-Engine] Audio decode failed:', err);
            setStatus(els, '当前格式或编码浏览器无法直接解码，请先转为 WAV / MP3 后再导入', 'error');
            window.toastr?.error('当前音视频编码暂不支持浏览器直接解码，请先转为 WAV 或 MP3', '音频剪辑台');
        }
    }

    async function loadFromUrl(els, url, displayName, promptText = '', promptLang = '') {
        setStatus(els, `正在载入本地片段：${displayName}…`, 'info');
        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`读取本地音频失败 (${res.status})`);
            const arr = await res.arrayBuffer();
            const ctx = ensureAudioContext();
            const decoded = await ctx.decodeAudioData(arr);
            applyDecodedBuffer(els, decoded, displayName, { resetOrigin: true, nextSelStart: 0, nextSelEnd: decoded.duration });
            if (promptText && els.promptTextInput) els.promptTextInput.value = promptText;
            if (promptLang !== undefined && els.promptLangSel) els.promptLangSel.value = promptLang;
            setStatus(els, `已将「${displayName}」载入剪辑台`, 'good');
        } catch (err) {
            setStatus(els, err.message || '载入本地片段失败', 'error');
            window.toastr?.error(err.message || '载入本地片段失败', '音频剪辑台');
        }
    }

    function getSelectedSpeaker(els) {
        const rawSel = els.speakerSel?.value || '';
        return rawSel === NEW_SPEAKER_VALUE
            ? String(els.newSpeakerInput?.value || '').trim()
            : String(rawSel || '').trim();
    }

    async function bindAudioFileToSpeaker(modal, els, file, speaker, promptText, promptLang, localUrl = '') {
        const provider = modal.querySelector('#stge-wb-tts-provider')?.value || 'st_builtin';
        let finalPath = localUrl;
        if (provider === 'gpt_sovits') {
            finalPath = await uploadRefAudio(modal, file);
        } else if (!finalPath) {
            finalPath = await saveLocalAudioFile?.(file);
            if (!finalPath) throw new Error('保存本地音频失败');
        }
        await onImportClip?.({ speaker, savedPath: finalPath, promptText, promptLang });
        return { finalPath, provider };
    }
    function normalizeRelPath(url) {
        const raw = String(url || '').trim().split('?')[0].split('#')[0];
        let rel = raw.replace(/^\/+/, '');
        try { rel = decodeURIComponent(rel); } catch (_) {}
        return rel;
    }

    function renderLibrary(els, modal = null) {
        if (!els?.libraryList) return;
        const allClips = Array.isArray(getSavedClips?.()) ? getSavedClips() : [];
        if (els.libraryCount) els.libraryCount.textContent = String(allClips.length);
        const missingCount = allClips.filter(c => libMissingUrls.has(normalizeRelPath(c.url))).length;
        if (els.libCleanBtn) {
            els.libCleanBtn.style.display = missingCount > 0 ? '' : 'none';
            els.libCleanBtn.innerHTML = `<i class="fa-solid fa-broom"></i> 清理失效 (${missingCount})`;
        }

        const q = String(els.libSearch?.value || '').trim().toLowerCase();
        const langFilter = String(els.libLang?.value || '');
        const clips = allClips.filter((c) => {
            if (langFilter && String(c.promptLang || '') !== langFilter) return false;
            if (q) {
                const hay = `${c.name || ''} ${c.promptText || ''} ${c.url || ''}`.toLowerCase();
                if (!hay.includes(q)) return false;
            }
            return true;
        });

        els.libraryList.innerHTML = '';
        if (allClips.length === 0) {
            els.libraryList.innerHTML = '<div class="stge-empty" style="padding:8px;">暂无已保存的本地参考音频，剪辑后点击「存到本地库」即可跨 TTS 引擎随时复用</div>';
            return;
        }
        if (clips.length === 0) {
            els.libraryList.innerHTML = '<div class="stge-empty" style="padding:8px;">没有匹配当前筛选条件的参考音频</div>';
            return;
        }

        for (const clip of clips) {
            const isMissing = libMissingUrls.has(normalizeRelPath(clip.url));
            const row = document.createElement('div');
            row.className = 'stge-clipper-lib-item' + (isMissing ? ' is-missing' : '');

            if (libEditingId === clip.id) {
                const editBox = document.createElement('div');
                editBox.className = 'stge-clipper-lib-edit';
                const nameInp = document.createElement('input');
                nameInp.type = 'text'; nameInp.className = 'text_pole'; nameInp.style.flex = '1 1 140px';
                nameInp.placeholder = '显示名称'; nameInp.value = clip.name || '';
                const txtInp = document.createElement('input');
                txtInp.type = 'text'; txtInp.className = 'text_pole'; txtInp.style.flex = '2 1 200px';
                txtInp.placeholder = '参考文本'; txtInp.value = clip.promptText || '';
                const langSel = document.createElement('select');
                langSel.className = 'text_pole'; langSel.style.width = '112px';
                for (const [val, label] of (promptLangOptions || [])) {
                    const opt = document.createElement('option');
                    opt.value = val; opt.textContent = label;
                    langSel.appendChild(opt);
                }
                langSel.value = clip.promptLang || '';
                const saveBtn = document.createElement('button');
                saveBtn.type = 'button'; saveBtn.className = 'menu_button'; saveBtn.textContent = '保存';
                saveBtn.addEventListener('click', () => {
                    const next = allClips.map(c => c.id === clip.id ? {
                        ...c,
                        name: String(nameInp.value || '').trim() || c.name,
                        promptText: String(txtInp.value || '').trim(),
                        promptLang: String(langSel.value || ''),
                    } : c);
                    saveSavedClips?.(next);
                    libEditingId = '';
                    renderLibrary(els, modal);
                });
                const cancelBtn = document.createElement('button');
                cancelBtn.type = 'button'; cancelBtn.className = 'menu_button'; cancelBtn.textContent = '取消';
                cancelBtn.addEventListener('click', () => { libEditingId = ''; renderLibrary(els, modal); });
                editBox.append(nameInp, txtInp, langSel, saveBtn, cancelBtn);
                row.appendChild(editBox);
                els.libraryList.appendChild(row);
                continue;
            }

            const info = document.createElement('div');
            info.className = 'stge-clipper-lib-info';
            const title = document.createElement('div');
            title.className = 'stge-clipper-lib-title';
            const durTxt = Number.isFinite(Number(clip.duration)) ? `${Number(clip.duration).toFixed(2)}s` : '';
            const langTxt = clip.promptLang ? ` · ${clip.promptLang}` : '';
            title.textContent = `${clip.name || '未命名音频'}${durTxt ? ` (${durTxt}${langTxt})` : ''}`;
            if (isMissing) {
                const badge = document.createElement('span');
                badge.className = 'stge-clipper-lib-badge-missing';
                badge.textContent = '文件已缺失';
                title.appendChild(badge);
            }
            const sub = document.createElement('div');
            sub.className = 'stge-clipper-lib-sub';
            sub.textContent = clip.promptText ? `「${clip.promptText}」` : (clip.url || '');
            info.append(title, sub);

            const acts = document.createElement('div');
            acts.className = 'stge-clipper-lib-acts';

            const playBtn = document.createElement('button');
            playBtn.type = 'button'; playBtn.className = 'menu_button';
            playBtn.title = libPlayingId === clip.id ? '停止试听' : '试听';
            playBtn.innerHTML = libPlayingId === clip.id ? '<i class="fa-solid fa-stop"></i>' : '<i class="fa-solid fa-play"></i>';
            playBtn.addEventListener('click', () => {
                if (libPlayingId === clip.id) { stopLibraryAudio(els); return; }
                stopPlayback(els); stopLibraryAudio(els);
                const audio = new Audio(clip.url);
                libAudioEl = audio; libPlayingId = clip.id;
                renderLibrary(els, modal);
                const done = () => { if (libAudioEl === audio) stopLibraryAudio(els); };
                audio.onended = done;
                audio.onerror = () => { done(); window.toastr?.error('无法播放该本地音频，文件可能已被删除', '本地参考库'); };
                audio.play().catch(done);
            });

            const bindBtn = document.createElement('button');
            bindBtn.type = 'button'; bindBtn.className = 'menu_button';
            bindBtn.title = '绑定到当前选中的目标角色';
            bindBtn.innerHTML = '<i class="fa-solid fa-share"></i> 绑给角色';
            bindBtn.addEventListener('click', async () => {
                if (!modal) return;
                const speaker = getSelectedSpeaker(els);
                if (!speaker) { setStatus(els, '请先在上方选择或输入目标角色名', 'error'); els.newSpeakerInput?.focus(); return; }
                bindBtn.disabled = true;
                setStatus(els, `正在将「${clip.name}」绑定到「${speaker}」…`, 'info');
                try {
                    const res = await fetch(clip.url);
                    if (!res.ok) throw new Error(`读取本地音频失败 (${res.status})`);
                    const blob = await res.blob();
                    const file = new File([blob], `${sanitizeFileBase(clip.name || speaker)}.wav`, { type: 'audio/wav' });
                    const { provider } = await bindAudioFileToSpeaker(modal, els, file, speaker, clip.promptText || '', clip.promptLang || '', clip.url);
                    const modeTip = provider === 'gpt_sovits' ? '已上传至 GPT-SoVITS 并绑定' : '已写入酒馆本地音频路径';
                    setStatus(els, `${modeTip}到「${speaker}」`, 'good');
                    window.toastr?.success(`${modeTip}到「${speaker}」`, '本地参考库');
                } catch (err) {
                    setStatus(els, err.message || '绑定失败', 'error');
                    window.toastr?.error(err.message || '绑定失败', '本地参考库');
                } finally { bindBtn.disabled = false; }
            });

            const editMetaBtn = document.createElement('button');
            editMetaBtn.type = 'button'; editMetaBtn.className = 'menu_button';
            editMetaBtn.title = '编辑名称与参考文本';
            editMetaBtn.innerHTML = '<i class="fa-solid fa-pen"></i>';
            editMetaBtn.addEventListener('click', () => { libEditingId = clip.id; renderLibrary(els, modal); });

            const editAudioBtn = document.createElement('button');
            editAudioBtn.type = 'button'; editAudioBtn.className = 'menu_button';
            editAudioBtn.title = '载回剪辑台重新编辑';
            editAudioBtn.innerHTML = '<i class="fa-solid fa-scissors"></i>';
            editAudioBtn.addEventListener('click', () => loadFromUrl(els, clip.url, `${clip.name || 'clip'}.wav`, clip.promptText || '', clip.promptLang || ''));

            const copyBtn = document.createElement('button');
            copyBtn.type = 'button'; copyBtn.className = 'menu_button';
            copyBtn.title = '复制酒馆本地路径';
            copyBtn.innerHTML = '<i class="fa-solid fa-copy"></i>';
            copyBtn.addEventListener('click', async () => {
                try {
                    await navigator.clipboard.writeText(clip.url || '');
                    window.toastr?.info(`已复制路径：${clip.url}`, '本地参考库');
                } catch { window.prompt('复制路径：', clip.url || ''); }
            });

            const dlBtn = document.createElement('a');
            dlBtn.className = 'menu_button'; dlBtn.title = '下载 WAV';
            dlBtn.href = clip.url; dlBtn.download = `${sanitizeFileBase(clip.name || 'clip')}.wav`;
            dlBtn.innerHTML = '<i class="fa-solid fa-download"></i>';

            const delBtn = document.createElement('button');
            delBtn.type = 'button'; delBtn.className = 'menu_button';
            delBtn.title = '删除本地文件与记录';
            delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
            delBtn.addEventListener('click', async () => {
                delBtn.disabled = true;
                if (libPlayingId === clip.id) stopLibraryAudio(els);
                let deletedDisk = false;
                if (typeof deleteLocalAudioFile === 'function' && clip.url) {
                    deletedDisk = await deleteLocalAudioFile(clip.url);
                }
                libMissingUrls.delete(normalizeRelPath(clip.url));
                const next = (getSavedClips?.() || []).filter(c => c.id !== clip.id);
                saveSavedClips?.(next);
                renderLibrary(els, modal);
                const msg = deletedDisk ? `已删除本地文件与记录：${clip.name}` : `已移除记录：${clip.name}（磁盘文件不存在或已删除）`;
                setStatus(els, msg, 'info');
                window.toastr?.info(msg, '本地参考库');
            });

            acts.append(playBtn, bindBtn, editMetaBtn, editAudioBtn, copyBtn, dlBtn, delBtn);
            row.append(info, acts);
            els.libraryList.appendChild(row);
        }
    }
    function refreshSpeakers(modal) {
        const els = getEls(modal);
        if (!els?.speakerSel) return;
        const prev = els.speakerSel.value;
        const opts = getSpeakerOptions?.() || [];
        els.speakerSel.innerHTML = '';
        for (const item of opts) {
            const o = document.createElement('option');
            o.value = item.value; o.textContent = item.label;
            els.speakerSel.appendChild(o);
        }
        const addNew = document.createElement('option');
        addNew.value = NEW_SPEAKER_VALUE; addNew.textContent = '+ 新建角色名...';
        els.speakerSel.appendChild(addNew);
        if (Array.from(els.speakerSel.options).some(o => o.value === prev)) els.speakerSel.value = prev;
        else if (els.speakerSel.options.length > 0) els.speakerSel.selectedIndex = 0;
        els.newSpeakerInput.style.display = els.speakerSel.value === NEW_SPEAKER_VALUE ? '' : 'none';
        renderLibrary(els, modal);
    }
    function renderLibrary(els, modal = null) {
        if (!els?.libraryList) return;
        const clips = Array.isArray(getSavedClips?.()) ? getSavedClips() : [];
        if (els.libraryCount) els.libraryCount.textContent = String(clips.length);
        els.libraryList.innerHTML = '';
        if (clips.length === 0) {
            els.libraryList.innerHTML = '<div class="stge-empty" style="padding:8px;">暂无已保存的本地参考音频，剪辑后点击「存到本地库」即可跨 TTS 引擎随时复用</div>';
            return;
        }
        for (const clip of clips) {
            const row = document.createElement('div');
            row.className = 'stge-clipper-lib-item';

            const info = document.createElement('div');
            info.className = 'stge-clipper-lib-info';
            const title = document.createElement('div');
            title.className = 'stge-clipper-lib-title';
            const durTxt = Number.isFinite(Number(clip.duration)) ? `${Number(clip.duration).toFixed(2)}s` : '';
            const langTxt = clip.promptLang ? ` · ${clip.promptLang}` : '';
            title.textContent = `${clip.name || '未命名音频'}${durTxt ? ` (${durTxt}${langTxt})` : ''}`;
            const sub = document.createElement('div');
            sub.className = 'stge-clipper-lib-sub';
            sub.textContent = clip.promptText ? `「${clip.promptText}」` : (clip.url || '');
            info.append(title, sub);

            const acts = document.createElement('div');
            acts.className = 'stge-clipper-lib-acts';

            const playBtn = document.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'menu_button';
            playBtn.title = libPlayingId === clip.id ? '停止试听' : '试听';
            playBtn.innerHTML = libPlayingId === clip.id ? '<i class="fa-solid fa-stop"></i>' : '<i class="fa-solid fa-play"></i>';
            playBtn.addEventListener('click', () => {
                if (libPlayingId === clip.id) { stopLibraryAudio(els); return; }
                stopPlayback(els);
                stopLibraryAudio(els);
                const audio = new Audio(clip.url);
                libAudioEl = audio;
                libPlayingId = clip.id;
                renderLibrary(els, modal);
                const done = () => { if (libAudioEl === audio) stopLibraryAudio(els); };
                audio.onended = done;
                audio.onerror = () => {
                    done();
                    window.toastr?.error('无法播放该本地音频，文件可能已被删除', '本地参考库');
                };
                audio.play().catch(done);
            });

            const bindBtn = document.createElement('button');
            bindBtn.type = 'button';
            bindBtn.className = 'menu_button';
            bindBtn.title = '推送到当前选中的目标角色（GPT-SoVITS 自动上传，其他接口直接填入本地路径）';
            bindBtn.innerHTML = '<i class="fa-solid fa-share"></i> 绑给角色';
            bindBtn.addEventListener('click', async () => {
                if (!modal) return;
                const speaker = getSelectedSpeaker(els);
                if (!speaker) {
                    setStatus(els, '请先在上方选择或输入目标角色名', 'error');
                    els.newSpeakerInput?.focus();
                    return;
                }
                bindBtn.disabled = true;
                setStatus(els, `正在将「${clip.name}」绑定到「${speaker}」…`, 'info');
                try {
                    const res = await fetch(clip.url);
                    if (!res.ok) throw new Error(`读取本地音频失败 (${res.status})`);
                    const blob = await res.blob();
                    const file = new File([blob], `${sanitizeFileBase(clip.name || speaker)}.wav`, { type: 'audio/wav' });
                    const { provider } = await bindAudioFileToSpeaker(
                        modal, els, file, speaker, clip.promptText || '', clip.promptLang || '', clip.url
                    );
                    const modeTip = provider === 'gpt_sovits' ? '已上传至 GPT-SoVITS 并绑定' : '已写入酒馆本地音频路径';
                    setStatus(els, `${modeTip}到「${speaker}」`, 'good');
                    window.toastr?.success(`${modeTip}到「${speaker}」`, '本地参考库');
                } catch (err) {
                    setStatus(els, err.message || '绑定失败', 'error');
                    window.toastr?.error(err.message || '绑定失败', '本地参考库');
                } finally {
                    bindBtn.disabled = false;
                }
            });

            const editBtn = document.createElement('button');
            editBtn.type = 'button';
            editBtn.className = 'menu_button';
            editBtn.title = '载回剪辑台继续编辑';
            editBtn.innerHTML = '<i class="fa-solid fa-scissors"></i>';
            editBtn.addEventListener('click', () => {
                loadFromUrl(els, clip.url, `${clip.name || 'clip'}.wav`, clip.promptText || '', clip.promptLang || '');
            });

            const dlBtn = document.createElement('a');
            dlBtn.className = 'menu_button';
            dlBtn.title = '下载 WAV';
            dlBtn.href = clip.url;
            dlBtn.download = `${sanitizeFileBase(clip.name || 'clip')}.wav`;
            dlBtn.innerHTML = '<i class="fa-solid fa-download"></i>';

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'menu_button';
            delBtn.title = '从本地库移除记录';
            delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
            delBtn.addEventListener('click', () => {
                if (libPlayingId === clip.id) stopLibraryAudio(els);
                const next = (getSavedClips?.() || []).filter(c => c.id !== clip.id);
                saveSavedClips?.(next);
                renderLibrary(els, modal);
            });

            acts.append(playBtn, bindBtn, editBtn, dlBtn, delBtn);
            row.append(info, acts);
            els.libraryList.appendChild(row);
        }
    }

    function refreshSpeakers(modal) {
        const els = getEls(modal);
        if (!els?.speakerSel) return;
        const prev = els.speakerSel.value;
        const opts = getSpeakerOptions?.() || [];
        els.speakerSel.innerHTML = '';
        for (const item of opts) {
            const o = document.createElement('option');
            o.value = item.value; o.textContent = item.label;
            els.speakerSel.appendChild(o);
        }
        const addNew = document.createElement('option');
        addNew.value = NEW_SPEAKER_VALUE; addNew.textContent = '+ 新建角色名...';
        els.speakerSel.appendChild(addNew);
        if (Array.from(els.speakerSel.options).some(o => o.value === prev)) els.speakerSel.value = prev;
        else if (els.speakerSel.options.length > 0) els.speakerSel.selectedIndex = 0;
        els.newSpeakerInput.style.display = els.speakerSel.value === NEW_SPEAKER_VALUE ? '' : 'none';
        renderLibrary(els, modal);
    }
    function wire(modal) {
        const els = getEls(modal);
        if (!els) return () => {};
        if (els.promptLangSel && els.promptLangSel.options.length === 0) {
            for (const [val, label] of (promptLangOptions || [])) {
                const opt = document.createElement('option');
                opt.value = val; opt.textContent = label;
                els.promptLangSel.appendChild(opt);
            }
        }
        if (els.libLang && els.libLang.options.length <= 1) {
            for (const [val, label] of (promptLangOptions || [])) {
                if (!val) continue;
                const opt = document.createElement('option');
                opt.value = val; opt.textContent = label;
                els.libLang.appendChild(opt);
            }
        }
        els.libSearch?.addEventListener('input', () => renderLibrary(els, modal));
        els.libLang?.addEventListener('change', () => renderLibrary(els, modal));
        els.libVerifyBtn?.addEventListener('click', async () => {
            const allClips = Array.isArray(getSavedClips?.()) ? getSavedClips() : [];
            if (allClips.length === 0) { setStatus(els, '本地库暂无记录可检查', 'info'); return; }
            if (typeof verifyLocalAudioFiles !== 'function') return;
            els.libVerifyBtn.disabled = true;
            setStatus(els, '正在检查本地磁盘文件…', 'info');
            try {
                const urls = allClips.map(c => c.url).filter(Boolean);
                const result = await verifyLocalAudioFiles(urls);
                libMissingUrls = new Set();
                for (const c of allClips) {
                    const rel = normalizeRelPath(c.url);
                    if (!rel || result[rel] === false) libMissingUrls.add(rel);
                }
                renderLibrary(els, modal);
                const miss = libMissingUrls.size;
                setStatus(els, miss > 0 ? `检查完成：发现 ${miss} 条本地文件已缺失，可点「清理失效」` : `检查完成：全部 ${allClips.length} 条文件均完好`, miss > 0 ? 'error' : 'good');
            } catch (err) {
                setStatus(els, err.message || '检查文件失败', 'error');
            } finally { els.libVerifyBtn.disabled = false; }
        });
        els.libCleanBtn?.addEventListener('click', () => {
            const allClips = Array.isArray(getSavedClips?.()) ? getSavedClips() : [];
            const next = allClips.filter(c => !libMissingUrls.has(normalizeRelPath(c.url)));
            const removed = allClips.length - next.length;
            libMissingUrls.clear();
            saveSavedClips?.(next);
            renderLibrary(els, modal);
            setStatus(els, `已清理 ${removed} 条失效记录`, 'good');
        });
        refreshSpeakers(modal);

        const stopBubble = (e) => e.stopPropagation();
        els.root.addEventListener('input', stopBubble);
        els.root.addEventListener('change', stopBubble);
        const libBlock = modal.querySelector('.stge-tts-lib-block');
        libBlock?.addEventListener('input', stopBubble);
        libBlock?.addEventListener('change', stopBubble);

        els.pickBtn?.addEventListener('click', () => { els.fileInput.value = ''; els.fileInput.click(); });
        els.fileInput?.addEventListener('change', () => { const f = els.fileInput.files?.[0]; if (f) loadMediaFile(els, f); });
        els.dropZone?.addEventListener('dragover', (e) => { e.preventDefault(); els.dropZone.classList.add('is-dragover'); });
        els.dropZone?.addEventListener('dragleave', () => els.dropZone.classList.remove('is-dragover'));
        els.dropZone?.addEventListener('drop', (e) => {
            e.preventDefault(); els.dropZone.classList.remove('is-dragover');
            const f = e.dataTransfer?.files?.[0]; if (f) loadMediaFile(els, f);
        });

        els.speakerSel?.addEventListener('change', () => {
            const isNew = els.speakerSel.value === NEW_SPEAKER_VALUE;
            els.newSpeakerInput.style.display = isNew ? '' : 'none';
            if (isNew) els.newSpeakerInput.focus();
        });
        els.playBtn?.addEventListener('click', () => (isPlaying ? stopPlayback(els) : startPlayback(els)));

        els.cutBtn?.addEventListener('click', () => {
            if (!audioBuffer || selEnd <= selStart) return;
            try {
                const ctx = ensureAudioContext();
                const cutLen = selEnd - selStart;
                const { buffer: nextBuf, seamSec } = spliceOutAudioBuffer(ctx, audioBuffer, selStart, selEnd);
                undoStack.push({ buffer: audioBuffer, selStart, selEnd, viewStart, viewDuration });
                if (undoStack.length > MAX_UNDO_STEPS) undoStack.shift();
                const nextEnd = Math.min(nextBuf.duration, Math.max(0.5, seamSec + 2.0));
                const nextStart = Math.max(0, nextEnd - Math.min(nextBuf.duration, 4.5));
                applyDecodedBuffer(els, nextBuf, sourceFileName, {
                    resetOrigin: false,
                    nextSelStart: nextStart,
                    nextSelEnd: nextEnd,
                });
                setStatus(els, `已剪掉 ${cutLen.toFixed(2)}s 片段并平滑拼接（剩余 ${nextBuf.duration.toFixed(2)}s，可撤销）`, 'good');
            } catch (err) {
                setStatus(els, err.message || '修剪失败', 'error');
            }
        });

        els.undoBtn?.addEventListener('click', () => {
            if (undoStack.length === 0) return;
            const prev = undoStack.pop();
            viewStart = prev.viewStart;
            viewDuration = prev.viewDuration;
            applyDecodedBuffer(els, prev.buffer, sourceFileName, {
                resetOrigin: false,
                nextSelStart: prev.selStart,
                nextSelEnd: prev.selEnd,
            });
            setStatus(els, '已撤销上一步剪辑', 'info');
        });

        els.resetBtn?.addEventListener('click', () => {
            if (!originalBuffer || audioBuffer === originalBuffer) return;
            applyDecodedBuffer(els, originalBuffer, sourceFileName, { resetOrigin: true });
            setStatus(els, '已恢复为原始导入音频', 'info');
        });

        els.zoomFitBtn?.addEventListener('click', () => {
            if (!audioBuffer) return;
            viewStart = 0; viewDuration = audioBuffer.duration; clampView(); syncScrollAndZoom(els); drawWaveform(els);
        });
        els.zoomRange?.addEventListener('input', () => {
            if (!audioBuffer) return;
            const dur = audioBuffer.duration;
            const ratio = Math.pow(Math.max(2, dur / 0.5), Number(els.zoomRange.value) / 100);
            const nextDur = Math.max(Math.min(dur, 0.5), Math.min(dur, dur / ratio));
            const center = (selStart + selEnd) / 2;
            viewDuration = nextDur; viewStart = center - nextDur / 2; clampView(); syncScrollAndZoom(els); drawWaveform(els);
        });
        els.scrollbar?.addEventListener('input', () => {
            if (!audioBuffer) return;
            viewStart = Number(els.scrollbar.value) / 1000; clampView(); drawWaveform(els);
        });
        const getCanvasX = (e) => {
            const r = els.canvas.getBoundingClientRect();
            return Math.max(0, Math.min(r.width, e.clientX - r.left));
        };
        els.canvas?.addEventListener('pointerdown', (e) => {
            if (!audioBuffer) return;
            const r = els.canvas.getBoundingClientRect();
            const x = getCanvasX(e);
            const sec = Math.max(0, Math.min(audioBuffer.duration, xToSec(x, r.width)));
            const xStart = secToX(selStart, r.width);
            const xEnd = secToX(selEnd, r.width);
            if (e.button === 1 || (e.button === 0 && e.shiftKey) || e.clientY - r.top <= RULER_H) {
                dragMode = 'pan'; dragAnchorX = x; dragAnchorViewStart = viewStart;
            } else if (Math.abs(x - xStart) <= HANDLE_HIT_PX) {
                dragMode = 'start';
            } else if (Math.abs(x - xEnd) <= HANDLE_HIT_PX) {
                dragMode = 'end';
            } else {
                dragMode = 'new'; dragAnchorSec = sec; selStart = sec;
                selEnd = Math.min(audioBuffer.duration, sec + 0.05); playHeadSec = selStart;
            }
            els.canvas.setPointerCapture?.(e.pointerId);
            updateTimeReadout(els); drawWaveform(els);
        });
        els.canvas?.addEventListener('pointermove', (e) => {
            if (!audioBuffer) return;
            const r = els.canvas.getBoundingClientRect();
            const x = getCanvasX(e);
            if (!dragMode) {
                const near = Math.abs(x - secToX(selStart, r.width)) <= HANDLE_HIT_PX || Math.abs(x - secToX(selEnd, r.width)) <= HANDLE_HIT_PX;
                els.canvas.style.cursor = near ? 'ew-resize' : (e.clientY - r.top <= RULER_H ? 'grab' : 'crosshair');
                return;
            }
            if (dragMode === 'pan') {
                viewStart = dragAnchorViewStart - ((x - dragAnchorX) / r.width) * viewDuration;
                clampView(); syncScrollAndZoom(els); drawWaveform(els); return;
            }
            const sec = Math.max(0, Math.min(audioBuffer.duration, xToSec(x, r.width)));
            if (dragMode === 'start') { selStart = Math.min(sec, selEnd - 0.1); playHeadSec = selStart; }
            else if (dragMode === 'end') { selEnd = Math.max(sec, selStart + 0.1); }
            else if (dragMode === 'new') {
                if (sec >= dragAnchorSec) { selStart = dragAnchorSec; selEnd = Math.max(dragAnchorSec + 0.05, sec); }
                else { selStart = sec; selEnd = Math.max(sec + 0.05, dragAnchorSec); }
                playHeadSec = selStart;
            }
            updateTimeReadout(els); drawWaveform(els);
        });
        const endDrag = () => {
            const wasSelectionDrag = dragMode === 'start' || dragMode === 'end' || dragMode === 'new';
            dragMode = null;
            if (wasSelectionDrag && isPlaying) {
                startPlayback(els);
            }
        };
        els.canvas?.addEventListener('pointerup', endDrag);
        els.canvas?.addEventListener('pointercancel', endDrag);
        els.canvas?.addEventListener('wheel', (e) => {
            if (!audioBuffer) return;
            e.preventDefault();
            const r = els.canvas.getBoundingClientRect();
            const w = Math.max(1, r.width);
            const x = getCanvasX(e);
            if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
                viewStart += ((e.deltaX || e.deltaY) / w) * viewDuration * 0.6; clampView();
            } else {
                const anchor = xToSec(x, w);
                viewDuration *= (e.deltaY < 0 ? 0.8 : 1.25); clampView();
                viewStart = anchor - (x / w) * viewDuration; clampView();
            }
            syncScrollAndZoom(els); drawWaveform(els);
        }, { passive: false });

        els.downloadBtn?.addEventListener('click', () => {
            try {
                const blob = buildClipWav(els);
                const a = document.createElement('a');
                const url = URL.createObjectURL(blob);
                a.href = url;
                a.download = `${sanitizeFileBase(sourceFileName)}_${selStart.toFixed(1)}-${selEnd.toFixed(1)}s.wav`;
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1500);
                setStatus(els, '已导出单声道 WAV 文件', 'good');
            } catch (err) { setStatus(els, err.message || '导出失败', 'error'); }
        });

        els.saveLocalBtn?.addEventListener('click', async () => {
            if (!audioBuffer) { setStatus(els, '请先导入音频或视频', 'error'); return; }
            if (typeof saveLocalAudioFile !== 'function') {
                setStatus(els, '当前环境不支持保存到酒馆本地目录', 'error'); return;
            }
            const speaker = getSelectedSpeaker(els);
            const baseLabel = speaker || sanitizeFileBase(sourceFileName);
            const promptText = String(els.promptTextInput.value || '').trim();
            const promptLang = String(els.promptLangSel.value || '');
            els.saveLocalBtn.disabled = true;
            setStatus(els, '正在保存选区到酒馆本地参考音频库…', 'info');
            try {
                const wavBlob = buildClipWav(els);
                const fileName = `ref_${sanitizeFileBase(baseLabel)}_${Math.round(selStart * 10)}_${Math.round(selEnd * 10)}.wav`;
                const file = new File([wavBlob], fileName, { type: 'audio/wav' });
                const url = await saveLocalAudioFile(file);
                if (!url) throw new Error('保存本地文件未返回路径');
                const clips = Array.isArray(getSavedClips?.()) ? [...getSavedClips()] : [];
                clips.unshift({
                    id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                    name: `${baseLabel} ${selStart.toFixed(1)}-${selEnd.toFixed(1)}s`,
                    url,
                    duration: Number((selEnd - selStart).toFixed(2)),
                    promptText,
                    promptLang,
                    createdAt: Date.now(),
                });
                if (clips.length > 100) clips.length = 100;
                saveSavedClips?.(clips);
                renderLibrary(els, modal);
                setStatus(els, '已保存到酒馆本地参考库', 'good');
                window.toastr?.success('已保存到酒馆本地参考库', '音频剪辑台');
            } catch (err) {
                setStatus(els, err.message || '保存到本地库失败', 'error');
                window.toastr?.error(err.message || '保存到本地库失败', '音频剪辑台');
            } finally { els.saveLocalBtn.disabled = false; }
        });

        els.importBtn?.addEventListener('click', async () => {
            if (!audioBuffer) { setStatus(els, '请先导入音频或视频', 'error'); return; }
            const speaker = getSelectedSpeaker(els);
            if (!speaker) { setStatus(els, '请选择或输入目标角色名', 'error'); els.newSpeakerInput?.focus(); return; }
            const promptText = String(els.promptTextInput.value || '').trim();
            const promptLang = String(els.promptLangSel.value || '');
            els.importBtn.disabled = true;
            setStatus(els, `正在裁剪并绑定到「${speaker}」…`, 'info');
            try {
                const wavBlob = buildClipWav(els);
                const fileName = `${sanitizeFileBase(speaker)}_${Math.round(selStart * 10)}_${Math.round(selEnd * 10)}.wav`;
                const file = new File([wavBlob], fileName, { type: 'audio/wav' });
                const { provider } = await bindAudioFileToSpeaker(modal, els, file, speaker, promptText, promptLang);
                const tip = provider === 'gpt_sovits' ? '已上传至 GPT-SoVITS 并绑定' : '已保存到酒馆本地并绑定';
                setStatus(els, `${tip}到「${speaker}」（可继续拖动选区切下一段）`, 'good');
                window.toastr?.success(`${tip}到「${speaker}」`, '音频剪辑台');
            } catch (err) {
                setStatus(els, err.message || '上传绑定失败', 'error');
                window.toastr?.error(err.message || '上传绑定失败', '音频剪辑台');
            } finally { els.importBtn.disabled = false; }
        });

        if (typeof ResizeObserver !== 'undefined' && els.canvas) {
            resizeObserver = new ResizeObserver(() => drawWaveform(els));
            resizeObserver.observe(els.canvas);
        }
        return () => {
            stopPlayback(els);
            stopLibraryAudio(els);
            if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
        };
    }

    return { wire, refreshSpeakers };
}
