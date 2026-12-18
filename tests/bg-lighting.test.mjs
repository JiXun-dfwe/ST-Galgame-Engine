import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    computeLightingFromStats,
    inferLightingFromHint,
    extractBgUrlFromCss,
} from '../core/bg-lighting.js';

describe('core/bg-lighting', () => {
    it('keeps bright daylight backgrounds at full brightness', () => {
        const res = computeLightingFromStats({ luma: 215, avgR: 215, avgG: 215, avgB: 215 });
        assert.equal(res.brightness, 1);
        assert.equal(res.sepia, 0);
        assert.equal(res.source, 'pixel');
    });

    it('clamps dark night scenes to a readable brightness floor with cooler saturation', () => {
        const res = computeLightingFromStats({ luma: 15, avgR: 12, avgG: 16, avgB: 32 });
        assert.ok(res.brightness >= 0.64 && res.brightness <= 0.7);
        assert.ok(res.saturate < 0.95);
        assert.ok(res.filter.includes('brightness('));
    });

    it('adds subtle warm sepia for sunset lighting stats', () => {
        const res = computeLightingFromStats({ luma: 118, avgR: 185, avgG: 112, avgB: 72 });
        assert.ok(res.brightness > 0.75 && res.brightness < 0.98);
        assert.ok(res.sepia > 0);
        assert.ok(res.filter.includes('sepia('));
    });

    it('infers heuristic lighting when CORS pixel access is unavailable', () => {
        assert.equal(inferLightingFromHint('rooftop_night').brightness, 0.68);
        assert.equal(inferLightingFromHint('夕阳下的教室').sepia, 0.1);
        assert.equal(inferLightingFromHint('indoor_rain').brightness, 0.91);
        assert.equal(inferLightingFromHint('sunny_park').source, 'fallback');
        assert.equal(inferLightingFromHint('sunny_park').brightness, 1);
    });

    it('extracts URLs cleanly from CSS background-image values', () => {
        assert.equal(extractBgUrlFromCss('url("/api/plugins/picture-proxy/wallhaven/stream/1?url=abc")'), '/api/plugins/picture-proxy/wallhaven/stream/1?url=abc');
        assert.equal(extractBgUrlFromCss('none'), '');
    });
});
