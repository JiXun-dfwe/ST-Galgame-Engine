import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    computeImageToneStats,
    computeAverageToneTarget,
    computeToneCorrection,
    applyToneCorrectionToRgba,
} from '../core/sprite-tone-normalizer.js';

describe('core/sprite-tone-normalizer', () => {
    it('ignores transparent pixels when computing subject luma and RGB stats', () => {
        const rgba = new Uint8ClampedArray([
            0, 0, 0, 0,         // transparent black (ignored)
            255, 255, 255, 50,  // semi-transparent edge (ignored)
            100, 120, 140, 255, // subject pixel 1
            120, 140, 160, 255, // subject pixel 2
        ]);
        const stats = computeImageToneStats(rgba);
        assert.equal(stats.count, 2);
        assert.equal(Math.round(stats.avgR), 110);
        assert.equal(Math.round(stats.avgG), 130);
        assert.equal(Math.round(stats.avgB), 150);
    });

    it('matches brightness and warm/cool temperature with soft highlight protection', () => {
        const darkCool = computeImageToneStats(new Uint8ClampedArray([
            90, 100, 120, 255,
            90, 100, 120, 255,
        ]));
        const brightWarm = computeImageToneStats(new Uint8ClampedArray([
            180, 155, 130, 255,
            180, 155, 130, 255,
        ]));
        const avg = computeAverageToneTarget([darkCool, brightWarm]);
        assert.ok(avg.luma > darkCool.luma && avg.luma < brightWarm.luma);

        const corr = computeToneCorrection(darkCool, brightWarm, { matchBrightness: true, matchTemperature: true });
        assert.equal(corr.noOp, false);
        assert.ok(corr.rGain > corr.bGain, 'warming dark cool sprite should boost red relative to blue');

        // Soft highlight protection prevents harsh clipping on bright pixels
        const out = applyToneCorrectionToRgba(new Uint8ClampedArray([240, 240, 240, 255, 0, 0, 0, 0]), { rGain: 1.3, gGain: 1.3, bGain: 1.3 });
        assert.ok(out[0] < 255 && out[0] > 235);
        assert.equal(out[7], 0);
    });

    it('supports brightness-only or temperature-only toggles cleanly', () => {
        const a = { count: 100, luma: 100, avgR: 120, avgG: 100, avgB: 80 };
        const b = { count: 100, luma: 150, avgR: 130, avgG: 150, avgB: 170 };
        const lumaOnly = computeToneCorrection(a, b, { matchBrightness: true, matchTemperature: false });
        assert.equal(lumaOnly.rGain, lumaOnly.gGain);
        assert.equal(lumaOnly.gGain, lumaOnly.bGain);

        const tempOnly = computeToneCorrection(a, b, { matchBrightness: false, matchTemperature: true });
        assert.equal(tempOnly.lumaGain, 1);
        assert.ok(tempOnly.bGain > tempOnly.rGain);
    });
});
