const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

export function computeImageToneStats(rgba, { alphaThreshold = 128 } = {}) {
    if (!rgba || !rgba.length) return { count: 0, luma: 0, avgR: 0, avgG: 0, avgB: 0 };
    let count = 0;
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumLuma = 0;
    for (let i = 0; i + 3 < rgba.length; i += 4) {
        const a = rgba[i + 3];
        if (a <= alphaThreshold) continue;
        const r = rgba[i];
        const g = rgba[i + 1];
        const b = rgba[i + 2];
        sumR += r;
        sumG += g;
        sumB += b;
        sumLuma += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        count++;
    }
    if (count === 0) return { count: 0, luma: 0, avgR: 0, avgG: 0, avgB: 0 };
    return {
        count,
        luma: sumLuma / count,
        avgR: sumR / count,
        avgG: sumG / count,
        avgB: sumB / count,
    };
}

export function computeAverageToneTarget(statsList = []) {
    const valid = (Array.isArray(statsList) ? statsList : []).filter((s) => s && s.count > 0 && s.luma > 0);
    if (!valid.length) return null;
    const n = valid.length;
    return {
        count: n,
        luma: valid.reduce((acc, s) => acc + s.luma, 0) / n,
        avgR: valid.reduce((acc, s) => acc + s.avgR, 0) / n,
        avgG: valid.reduce((acc, s) => acc + s.avgG, 0) / n,
        avgB: valid.reduce((acc, s) => acc + s.avgB, 0) / n,
    };
}

export function computeToneCorrection(srcStats, targetStats, { matchBrightness = true, matchTemperature = true } = {}) {
    if (!srcStats || !targetStats || srcStats.count <= 0 || targetStats.count <= 0) {
        return { rGain: 1, gGain: 1, bGain: 1, lumaGain: 1, noOp: true };
    }
    const srcLuma = Math.max(8, srcStats.luma);
    const tgtLuma = Math.max(8, targetStats.luma);
    const lumaGain = matchBrightness ? clamp(tgtLuma / srcLuma, 0.72, 1.38) : 1;

    let rMul = 1;
    let gMul = 1;
    let bMul = 1;
    if (matchTemperature) {
        const srcRn = Math.max(8, srcStats.avgR) / srcLuma;
        const srcGn = Math.max(8, srcStats.avgG) / srcLuma;
        const srcBn = Math.max(8, srcStats.avgB) / srcLuma;
        const tgtRn = Math.max(8, targetStats.avgR) / tgtLuma;
        const tgtGn = Math.max(8, targetStats.avgG) / tgtLuma;
        const tgtBn = Math.max(8, targetStats.avgB) / tgtLuma;
        rMul = clamp(tgtRn / srcRn, 0.85, 1.18);
        gMul = clamp(tgtGn / srcGn, 0.90, 1.12);
        bMul = clamp(tgtBn / srcBn, 0.85, 1.18);
        // Re-normalize chromatic multipliers so temperature adjustment doesn't drift overall luma
        const chromLuma = 0.2126 * rMul + 0.7152 * gMul + 0.0722 * bMul;
        if (chromLuma > 0) {
            rMul /= chromLuma;
            gMul /= chromLuma;
            bMul /= chromLuma;
        }
    }

    const rGain = round3(clamp(lumaGain * rMul, 0.65, 1.48));
    const gGain = round3(clamp(lumaGain * gMul, 0.65, 1.48));
    const bGain = round3(clamp(lumaGain * bMul, 0.65, 1.48));
    const noOp = Math.abs(rGain - 1) < 0.015 && Math.abs(gGain - 1) < 0.015 && Math.abs(bGain - 1) < 0.015;
    return { rGain, gGain, bGain, lumaGain: round3(lumaGain), noOp };
}

function softScaleChannel(val, gain) {
    const scaled = val * gain;
    if (gain <= 1 || scaled <= 224) return clamp(Math.round(scaled), 0, 255);
    // Smooth highlight knee above 224 to prevent harsh clipping
    const excess = scaled - 224;
    const compressed = 224 + (31 * excess) / (excess + 31);
    return clamp(Math.round(compressed), 0, 255);
}

export function applyToneCorrectionToRgba(rgba, { rGain = 1, gGain = 1, bGain = 1 } = {}) {
    const out = new Uint8ClampedArray(rgba.length);
    for (let i = 0; i + 3 < rgba.length; i += 4) {
        const a = rgba[i + 3];
        out[i + 3] = a;
        if (a === 0) {
            out[i] = rgba[i];
            out[i + 1] = rgba[i + 1];
            out[i + 2] = rgba[i + 2];
            continue;
        }
        out[i] = softScaleChannel(rgba[i], rGain);
        out[i + 1] = softScaleChannel(rgba[i + 1], gGain);
        out[i + 2] = softScaleChannel(rgba[i + 2], bGain);
    }
    return out;
}
