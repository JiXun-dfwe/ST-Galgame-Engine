const DEFAULT_LIGHTING = Object.freeze({
    brightness: 1,
    saturate: 1,
    contrast: 1,
    sepia: 0,
    filter: 'brightness(1) saturate(1) contrast(1)',
    source: 'default',
});

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const round2 = (v) => Math.round(v * 100) / 100;

export function buildLightingFilter({ brightness = 1, saturate = 1, contrast = 1, sepia = 0 } = {}) {
    const parts = [
        `brightness(${round2(brightness)})`,
        `saturate(${round2(saturate)})`,
        `contrast(${round2(contrast)})`,
    ];
    if (sepia > 0.005) parts.push(`sepia(${round2(sepia)})`);
    return parts.join(' ');
}

export function computeLightingFromStats({ luma = 200, avgR = 200, avgG = 200, avgB = 200 } = {}) {
    const norm = clamp(Number(luma) / 255, 0, 1);
    let brightness = 1;
    if (norm < 0.72) {
        const t = norm / 0.72;
        brightness = 0.64 + t * 0.36;
    }
    brightness = round2(clamp(brightness, 0.64, 1));

    let saturate = 1;
    let contrast = 1;
    let sepia = 0;

    if (norm < 0.45) {
        saturate = round2(clamp(0.88 + (norm / 0.45) * 0.12, 0.88, 1));
        contrast = round2(1 + (1 - norm / 0.45) * 0.05);
    }
    if (avgR - avgB > 18 && norm >= 0.22 && norm <= 0.68) {
        sepia = round2(clamp(((avgR - avgB) - 18) / 160, 0.04, 0.14));
    } else if (avgB - avgR > 10 && norm < 0.48) {
        saturate = round2(Math.min(saturate, 0.92));
    }

    return {
        brightness,
        saturate,
        contrast,
        sepia,
        filter: buildLightingFilter({ brightness, saturate, contrast, sepia }),
        source: 'pixel',
    };
}

export function inferLightingFromHint(hintText = '') {
    const text = String(hintText || '').toLowerCase();
    if (!text) return { ...DEFAULT_LIGHTING, source: 'fallback' };
    if (/(night|midnight|moonlight|starlight|dark|dim|dungeon|basement|夜景|深夜|夜晚|夜空|午夜|黑夜|昏暗|暗室|地下室)/.test(text)) {
        const cfg = { brightness: 0.68, saturate: 0.9, contrast: 1.04, sepia: 0 };
        return { ...cfg, filter: buildLightingFilter(cfg), source: 'heuristic' };
    }
    if (/(sunset|dusk|twilight|evening|golden.?hour|黄昏|夕阳|傍晚|日落|薄暮|晚霞)/.test(text)) {
        const cfg = { brightness: 0.88, saturate: 1.02, contrast: 1.02, sepia: 0.1 };
        return { ...cfg, filter: buildLightingFilter(cfg), source: 'heuristic' };
    }
    if (/(rain|storm|overcast|cloudy|indoor|corridor|hallway|阴天|雨|室内|走廊|教室|楼道)/.test(text)) {
        const cfg = { brightness: 0.91, saturate: 0.95, contrast: 1, sepia: 0 };
        return { ...cfg, filter: buildLightingFilter(cfg), source: 'heuristic' };
    }
    return { ...DEFAULT_LIGHTING, source: 'fallback' };
}

export function extractBgUrlFromCss(cssBg = '') {
    const m = String(cssBg || '').match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
    return m ? m[1].trim() : '';
}

function isSameOriginUrl(url) {
    if (!url) return false;
    if (/^(\/|data:|blob:)/i.test(url)) return true;
    try {
        if (typeof window !== 'undefined' && window.location?.origin) {
            return new URL(url, window.location.href).origin === window.location.origin;
        }
    } catch {
        return false;
    }
    return false;
}

function sampleImagePixels(img) {
    if (typeof document === 'undefined') return null;
    const size = 48;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, size, size);

    const x0 = Math.floor(size * 0.1);
    const x1 = Math.ceil(size * 0.9);
    const y0 = Math.floor(size * 0.22);
    const y1 = Math.ceil(size * 0.94);
    const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;

    let sumR = 0, sumG = 0, sumB = 0, sumL = 0, count = 0;
    for (let i = 0; i < data.length; i += 4) {
        const a = data[i + 3];
        if (a < 32) continue;
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        sumR += r;
        sumG += g;
        sumB += b;
        sumL += 0.299 * r + 0.587 * g + 0.114 * b;
        count += 1;
    }
    if (!count) return null;
    return computeLightingFromStats({
        luma: sumL / count,
        avgR: sumR / count,
        avgG: sumG / count,
        avgB: sumB / count,
    });
}

export function resolveBackgroundLighting(url, { tag = '', cache = null } = {}) {
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl) {
        return Promise.resolve(inferLightingFromHint(tag));
    }
    if (cache && cache.has(cleanUrl)) {
        return Promise.resolve(cache.get(cleanUrl));
    }
    if (typeof Image === 'undefined') {
        return Promise.resolve(inferLightingFromHint(`${tag} ${cleanUrl}`));
    }
    return new Promise((resolve) => {
        const img = new Image();
        if (!isSameOriginUrl(cleanUrl)) {
            img.crossOrigin = 'anonymous';
        }
        let done = false;
        const finish = (result) => {
            if (done) return;
            done = true;
            if (cache) cache.set(cleanUrl, result);
            resolve(result);
        };
        img.onload = () => {
            try {
                const sampled = sampleImagePixels(img);
                finish(sampled || inferLightingFromHint(`${tag} ${cleanUrl}`));
            } catch {
                finish(inferLightingFromHint(`${tag} ${cleanUrl}`));
            }
        };
        img.onerror = () => {
            finish(inferLightingFromHint(`${tag} ${cleanUrl}`));
        };
        img.src = cleanUrl;
    });
}
