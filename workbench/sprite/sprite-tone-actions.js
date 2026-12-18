import {
    computeImageToneStats,
    computeAverageToneTarget,
    computeToneCorrection,
    applyToneCorrectionToRgba,
} from '../../core/sprite-tone-normalizer.js';

function loadSrcToCanvas(imgSrc) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            const w = img.naturalWidth || img.width;
            const h = img.naturalHeight || img.height;
            if (!w || !h) { reject(new Error('无效图片尺寸')); return; }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx2d = canvas.getContext('2d', { willReadFrequently: true });
            ctx2d.drawImage(img, 0, 0, w, h);
            const imageData = ctx2d.getImageData(0, 0, w, h);
            resolve({ canvas, ctx2d, imageData, stats: computeImageToneStats(imageData.data) });
        };
        img.onerror = () => reject(new Error('加载图片失败'));
        img.src = imgSrc;
    });
}

async function exportCorrectedPng(decoded, corr) {
    const nextRgba = applyToneCorrectionToRgba(decoded.imageData.data, corr);
    const nextImgData = new ImageData(nextRgba, decoded.canvas.width, decoded.canvas.height);
    decoded.ctx2d.putImageData(nextImgData, 0, 0);
    const dataUrl = decoded.canvas.toDataURL('image/png');
    const blob = await new Promise((res) => decoded.canvas.toBlob((b) => res(b), 'image/png'));
    return { blob, dataUrl };
}

export function bindSpriteToneActions({
    modal,
    runtime,
    state,
    renderWorkbenchResults,
}) {
    let lastBackup = null;
    let busy = false;

    const syncUndoBtn = () => {
        const undoBtn = modal.querySelector('#stge-wb-tone-undo');
        if (undoBtn) undoBtn.style.display = lastBackup ? '' : 'none';
    };

    const getTargetPreviewItems = () => {
        const allEntries = [...(runtime.workbenchState?.results?.entries?.() || [])]
            .filter(([, item]) => item && (item.processedDataUrl || item.rawDataUrl));
        if (runtime.workbenchState?.previewMultiSelect && runtime.workbenchState?.previewSelectedKeys?.size > 0) {
            return allEntries.filter(([key]) => runtime.workbenchState.previewSelectedKeys.has(key));
        }
        return allEntries;
    };

    const run = async (mode) => {
        if (busy) return;
        if (state?.activeView && state.activeView !== 'preview') {
            window.toastr?.warning('亮度/色温对齐仅在「差分预览」中生效，请先切换到差分预览（立绘管理不会直接改图）', 'ST Galgame Engine');
            return;
        }
        const matchBrightness = Boolean(modal.querySelector('#stge-wb-tone-luma')?.checked);
        const matchTemperature = Boolean(modal.querySelector('#stge-wb-tone-temp')?.checked);
        if (!matchBrightness && !matchTemperature) {
            window.toastr?.warning('请至少勾选「亮度」或「色温」其中一项', 'ST Galgame Engine');
            return;
        }
        const previewItems = getTargetPreviewItems();
        if (!previewItems.length) {
            window.toastr?.warning('差分预览中暂无可处理的立绘，请先生成或在「立绘管理」中送去预览', 'ST Galgame Engine');
            return;
        }
        if (mode === 'average' && previewItems.length < 2) {
            window.toastr?.info('至少需要 2 张预览立绘才能按全图平均', 'ST Galgame Engine');
            return;
        }

        let targetStats = null;
        if (mode === 'reference') {
            const refUrl = runtime.workbenchState?.refImageDataUrl;
            if (!refUrl) {
                window.toastr?.warning('请先在左侧导入基准图后再按基准图对齐', 'ST Galgame Engine');
                return;
            }
            try {
                targetStats = (await loadSrcToCanvas(refUrl)).stats;
            } catch (err) {
                window.toastr?.error(`读取基准图失败：${err.message || err}`, 'ST Galgame Engine');
                return;
            }
        }

        busy = true;
        const avgBtn = modal.querySelector('#stge-wb-tone-avg-all');
        const refBtn = modal.querySelector('#stge-wb-tone-match-ref');
        if (avgBtn) avgBtn.disabled = true;
        if (refBtn) refBtn.disabled = true;
        try {
            const modeText = [matchBrightness ? '亮度' : '', matchTemperature ? '色温' : ''].filter(Boolean).join('+');
            const srcLabel = mode === 'reference' ? '按基准图' : '按全图平均';

            const decodedList = [];
            for (const [key, item] of previewItems) {
                const dec = await loadSrcToCanvas(item.processedDataUrl || item.rawDataUrl);
                decodedList.push({ key, item, dec });
            }
            if (mode === 'average') {
                targetStats = computeAverageToneTarget(decodedList.map((d) => d.dec.stats));
            }
            const backupEntries = [];
            let changed = 0;
            for (const { key, item, dec } of decodedList) {
                const corr = computeToneCorrection(dec.stats, targetStats, { matchBrightness, matchTemperature });
                if (corr.noOp) continue;
                backupEntries.push({ key, processedDataUrl: item.processedDataUrl, processedBlob: item.processedBlob });
                const outPng = await exportCorrectedPng(dec, corr);
                item.processedDataUrl = outPng.dataUrl;
                item.processedBlob = outPng.blob;
                changed++;
            }
            if (changed > 0) {
                lastBackup = { type: 'preview', entries: backupEntries };
                syncUndoBtn();
                renderWorkbenchResults(modal);
                window.toastr?.success(`已对齐 ${changed} 张预览立绘（${modeText}，${srcLabel}）`, 'ST Galgame Engine');
            } else {
                window.toastr?.info('当前预览立绘亮度与色温已接近一致，无需调整', 'ST Galgame Engine');
            }
        } catch (err) {
            window.toastr?.error(`立绘对齐失败：${err.message || err}`, 'ST Galgame Engine');
        } finally {
            busy = false;
            if (avgBtn) avgBtn.disabled = false;
            if (refBtn) refBtn.disabled = false;
        }
    };

    modal.querySelector('#stge-wb-tone-avg-all')?.addEventListener('click', () => run('average'));
    modal.querySelector('#stge-wb-tone-match-ref')?.addEventListener('click', () => run('reference'));
    modal.querySelector('#stge-wb-tone-undo')?.addEventListener('click', async () => {
        if (!lastBackup || busy) return;
        busy = true;
        try {
            let restored = 0;
            for (const entry of lastBackup.entries) {
                const item = runtime.workbenchState?.results?.get?.(entry.key);
                if (!item) continue;
                item.processedDataUrl = entry.processedDataUrl;
                item.processedBlob = entry.processedBlob;
                restored++;
            }
            renderWorkbenchResults(modal);
            window.toastr?.info(`已还原 ${restored} 张预览立绘`, 'ST Galgame Engine');
            lastBackup = null;
            syncUndoBtn();
        } catch (err) {
            window.toastr?.error(`还原失败：${err.message || err}`, 'ST Galgame Engine');
        } finally {
            busy = false;
        }
    });
}
