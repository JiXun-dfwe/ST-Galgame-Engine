import { readBlobAsDataUrl } from '../core/utils.js';

/**
 * Sprite Background Remover:
 * 1. Canvas border-seeded flood-fill chromakey + interior chroma-island removal + edge feathering + vector despill.
 *    Supports arbitrary key colors (green, magenta, blue, red, cyan, yellow, white, custom hex).
 * 2. Optional external background removal API endpoint (POST multipart/form-data).
 */

async function loadImageFromSource(source) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = reject;
        if (source instanceof Blob) {
            const url = URL.createObjectURL(source);
            img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
            img.onerror = (e) => { URL.revokeObjectURL(url); reject(e); };
            img.src = url;
        } else {
            img.src = source;
        }
    });
}

function parseHexColor(hex) {
    if (typeof hex !== 'string') return null;
    const m = hex.trim().match(/^#?([0-9a-fA-F]{6})$/);
    if (!m) return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHsv(r, g, b) {
    const rn = r / 255, gn = g / 255, bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const delta = max - min;
    let h = 0;
    if (delta > 1e-6) {
        if (max === rn) h = 60 * (((gn - bn) / delta) % 6);
        else if (max === gn) h = 60 * ((bn - rn) / delta + 2);
        else h = 60 * ((rn - gn) / delta + 4);
        if (h < 0) h += 360;
    }
    const s = max > 1e-6 ? delta / max : 0;
    return [h, s, max];
}

function hueDistance(h1, h2) {
    const diff = Math.abs(h1 - h2);
    return diff > 180 ? 360 - diff : diff;
}

function sampleCornerBackgroundColor(data, width, height) {
    const insetX = Math.min(4, Math.floor(width / 10));
    const insetY = Math.min(4, Math.floor(height / 10));
    const coords = [
        [insetX, insetY], [width - 1 - insetX, insetY],
        [insetX, height - 1 - insetY], [width - 1 - insetX, height - 1 - insetY],
        [Math.floor(width / 2), insetY], [Math.floor(width / 2), height - 1 - insetY],
        [insetX, Math.floor(height / 2)], [width - 1 - insetX, Math.floor(height / 2)],
        [0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1],
    ];
    const rs = [], gs = [], bs = [];
    for (const [x, y] of coords) {
        const idx = (y * width + x) * 4;
        if (data[idx + 3] > 200) { rs.push(data[idx]); gs.push(data[idx + 1]); bs.push(data[idx + 2]); }
    }
    if (rs.length === 0) return null;
    rs.sort((a, b) => a - b); gs.sort((a, b) => a - b); bs.sort((a, b) => a - b);
    const mid = Math.floor(rs.length / 2);
    return [rs[mid], gs[mid], bs[mid]];
}

export async function removeBackgroundCanvas(imageSource, options = {}) {
    const tolerance = Number(options.tolerance ?? 42);
    const feather = Number(options.feather ?? 14);
    const spill = Math.max(0, Math.min(1, Number(options.spillSuppression ?? 0.5)));
    const parsedKey = parseHexColor(options.keyColor);

    const img = await loadImageFromSource(imageSource);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;

    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const sampled = sampleCornerBackgroundColor(data, w, h);
    let bgR, bgG, bgB;
    if (sampled && parsedKey) {
        const d = Math.hypot(sampled[0] - parsedKey[0], sampled[1] - parsedKey[1], sampled[2] - parsedKey[2]);
        [bgR, bgG, bgB] = d <= 115 ? sampled : parsedKey;
    } else if (sampled) {
        [bgR, bgG, bgB] = sampled;
    } else if (parsedKey) {
        [bgR, bgG, bgB] = parsedKey;
    } else {
        [bgR, bgG, bgB] = [0, 255, 0];
    }

    const [bgHue, bgSat, bgVal] = rgbToHsv(bgR, bgG, bgB);
    const isChromaBg = bgSat >= 0.42 && bgVal >= 0.35;

    const bgAvg = (bgR + bgG + bgB) / 3;
    const dR = bgR - bgAvg, dG = bgG - bgAvg, dB = bgB - bgAvg;
    const dNormSq = dR * dR + dG * dG + dB * dB;

    const hardThresh = tolerance;
    const softThresh = tolerance + Math.max(1, feather);
    const hueHard = Math.min(34, 18 + tolerance * 0.25);
    const hueSoft = hueHard + Math.max(10, feather * 0.7);
    const satHard = Math.max(0.38, bgSat * 0.62 - tolerance * 0.002);
    const satSoft = Math.max(0.16, satHard * 0.48);
    const valMin = Math.max(0.22, bgVal * 0.35);
    const chromaMaxDist = Math.max(165, softThresh * 2.6);

    const colorDist = (idx) => {
        const dr = data[idx] - bgR, dg = data[idx + 1] - bgG, db = data[idx + 2] - bgB;
        return Math.sqrt(dr * dr + dg * dg + db * db);
    };

    const chromaProjection = (idx) => {
        if (dNormSq < 1e-3) return 0;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const avg = (r + g + b) / 3;
        return ((r - avg) * dR + (g - avg) * dG + (b - avg) * dB) / dNormSq;
    };

    const isSoftBg = (idx) => {
        const dist = colorDist(idx);
        if (dist <= softThresh) return true;
        if (isChromaBg && dist <= chromaMaxDist) {
            const [ph, ps, pv] = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
            if (pv >= valMin && ps >= satSoft && hueDistance(ph, bgHue) <= hueSoft) return true;
        }
        return false;
    };

    const computeAlphaForBgPixel = (idx) => {
        const dist = colorDist(idx);
        let a = 255;
        if (dist <= hardThresh) {
            a = 0;
        } else if (dist <= softThresh) {
            const ratio = (dist - hardThresh) / (softThresh - hardThresh);
            a = Math.max(0, Math.min(255, Math.round(ratio * 255)));
        }
        if (isChromaBg && dist <= chromaMaxDist) {
            const [ph, ps, pv] = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
            const hd = hueDistance(ph, bgHue);
            if (pv >= valMin && hd <= hueHard && ps >= satHard) {
                a = 0;
            } else if (pv >= valMin && hd <= hueSoft && ps >= satSoft) {
                const hueScore = Math.max(0, 1 - Math.max(0, hd - hueHard) / Math.max(1, hueSoft - hueHard));
                const satScore = Math.min(1, (ps - satSoft) / Math.max(0.01, satHard - satSoft));
                const chromaAlpha = Math.max(0, Math.min(255, Math.round((1 - hueScore * satScore) * 255)));
                a = Math.min(a, chromaAlpha);
            }
        }
        return a;
    };

    const total = w * h;
    const visited = new Uint8Array(total);
    const alphaMask = new Uint8Array(total);
    alphaMask.fill(255);
    const queue = new Int32Array(total);
    let qHead = 0, qTail = 0;

    const enqueue = (p) => {
        if (visited[p]) return;
        if (isSoftBg(p * 4)) { visited[p] = 1; queue[qTail++] = p; }
    };

    for (let x = 0; x < w; x++) {
        enqueue(x); enqueue((h - 1) * w + x);
        if (h > 2) { enqueue(w + x); enqueue((h - 2) * w + x); }
    }
    for (let y = 0; y < h; y++) {
        enqueue(y * w); enqueue(y * w + (w - 1));
        if (w > 2) { enqueue(y * w + 1); enqueue(y * w + (w - 2)); }
    }

    const runBfs = () => {
        while (qHead < qTail) {
            const p = queue[qHead++];
            const a = computeAlphaForBgPixel(p * 4);
            alphaMask[p] = Math.min(alphaMask[p], a);
            if (a <= 192) {
                const x = p % w, y = (p - x) / w;
                if (x > 0) enqueue(p - 1);
                if (x < w - 1) enqueue(p + 1);
                if (y > 0) enqueue(p - w);
                if (y < h - 1) enqueue(p + w);
            }
        }
    };

    runBfs();

    if (isChromaBg) {
        const islandHueThresh = Math.min(28, hueHard);
        const islandSatThresh = Math.max(0.45, satHard);
        for (let p = 0; p < total; p++) {
            if (visited[p]) continue;
            const idx = p * 4;
            if (colorDist(idx) > chromaMaxDist) continue;
            const [ph, ps, pv] = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
            if (pv >= valMin && ps >= islandSatThresh && hueDistance(ph, bgHue) <= islandHueThresh) {
                visited[p] = 1; queue[qTail++] = p; runBfs();
            }
        }
    }

    const nearBg = new Uint8Array(total);
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const p = y * w + x;
            if (alphaMask[p] === 0) continue;
            let isNear = false;
            for (let dy = -2; dy <= 2 && !isNear; dy++) {
                const ny = y + dy;
                if (ny < 0 || ny >= h) continue;
                for (let dx = -2; dx <= 2; dx++) {
                    const nx = x + dx;
                    if (nx < 0 || nx >= w) continue;
                    if (alphaMask[ny * w + nx] <= 32) { isNear = true; break; }
                }
            }
            if (isNear) nearBg[p] = 1;
        }
    }

    const despillStrength = isChromaBg ? Math.min(1, spill * 1.5 + 0.35) : spill * 0.35;
    for (let p = 0; p < total; p++) {
        const idx = p * 4;
        let a = alphaMask[p];
        if (isChromaBg && a > 0 && nearBg[p]) {
            const proj = chromaProjection(idx);
            if (proj > 0.05) {
                const [ph, ps] = rgbToHsv(data[idx], data[idx + 1], data[idx + 2]);
                if (hueDistance(ph, bgHue) <= hueSoft + 10 && ps >= 0.08) {
                    const edgeAtten = Math.max(0, 1 - proj * 1.15);
                    a = Math.min(a, Math.round(255 * edgeAtten));
                }
                const removeAmount = proj * despillStrength;
                data[idx] = Math.max(0, Math.min(255, Math.round(data[idx] - dR * removeAmount)));
                data[idx + 1] = Math.max(0, Math.min(255, Math.round(data[idx + 1] - dG * removeAmount)));
                data[idx + 2] = Math.max(0, Math.min(255, Math.round(data[idx + 2] - dB * removeAmount)));
            }
        } else if (!isChromaBg && a > 0 && a < 255 && spill > 0) {
            const factor = (1 - a / 255) * spill * 0.35;
            const avg = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
            data[idx] = Math.max(0, Math.min(255, Math.round(data[idx] - (bgR - avg) * factor)));
            data[idx + 1] = Math.max(0, Math.min(255, Math.round(data[idx + 1] - (bgG - avg) * factor)));
            data[idx + 2] = Math.max(0, Math.min(255, Math.round(data[idx + 2] - (bgB - avg) * factor)));
        }
        if (a < 255) data[idx + 3] = Math.round((data[idx + 3] * a) / 255);
    }

    ctx.putImageData(imgData, 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    const dataUrl = canvas.toDataURL('image/png');
    return { blob, dataUrl };
}

export async function removeBackgroundExternal(imageBlob, { externalUrl, externalApiKey = '' }) {
    if (!externalUrl) throw new Error('External background remover URL is not configured.');
    const formData = new FormData();
    formData.append('image', imageBlob, 'sprite.png');
    formData.append('image_file', imageBlob, 'sprite.png');
    const headers = {};
    if (externalApiKey) { headers.Authorization = `Bearer ${externalApiKey}`; headers['X-Api-Key'] = externalApiKey; }
    const res = await fetch(externalUrl, { method: 'POST', headers, body: formData });
    if (!res.ok) throw new Error(`External BG remover failed (${res.status})`);
    const outBlob = await res.blob();
    const dataUrl = await readBlobAsDataUrl(outBlob, '读取去背结果失败');
    return { blob: outBlob, dataUrl };
}

export async function removeBackground(imageSource, config = {}) {
    if (config.mode === 'external' && config.externalUrl) {
        const blob = imageSource instanceof Blob ? imageSource : await (await fetch(imageSource)).blob();
        return removeBackgroundExternal(blob, config);
    }
    return removeBackgroundCanvas(imageSource, config);
}
