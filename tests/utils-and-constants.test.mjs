import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { escapeHtml, readBlobAsDataUrl, readBlobAsBase64, normalizeRelativeFilePath, clamp } from '../core/utils.js';
import {
    resolveTargetAudioPools,
    isAudioTagInPool,
    normalizeStagePosition,
    normalizeStageDistance,
    parseCameraDirective,
} from '../core/constants.js';
import { createFloorProgressStore } from '../core/floor-progress-store.js';

describe('core/utils', () => {
    it('clamp bounds numbers within [min, max]', () => {
        assert.equal(clamp(5, 0, 10), 5);
        assert.equal(clamp(-3, 0, 10), 0);
        assert.equal(clamp(42, 0, 10), 10);
    });

    it('escapeHtml escapes &, <, >, ", \'', () => {
        assert.equal(escapeHtml('<div data-x="a\'b">&</div>'), '&lt;div data-x=&quot;a&#39;b&quot;&gt;&amp;&lt;/div&gt;');
        assert.equal(escapeHtml(null), '');
        assert.equal(escapeHtml(42), '42');
    });

    it('normalizeRelativeFilePath strips query, hash, leading slashes and decodes URI', () => {
        assert.equal(normalizeRelativeFilePath('/user/files/stge_%E7%99%BD%E7%9F%B3.png?v=1#top'), 'user/files/stge_白石.png');
        assert.equal(normalizeRelativeFilePath('///a/b/c.wav'), 'a/b/c.wav');
        assert.equal(normalizeRelativeFilePath('  %E0%A4%A  '), '%E0%A4%A');
        assert.equal(normalizeRelativeFilePath(null), '');
    });

    it('readBlobAsDataUrl & readBlobAsBase64 decode FileReader result', async () => {
        const origFR = globalThis.FileReader;
        globalThis.FileReader = class {
            readAsDataURL(b) {
                queueMicrotask(() => {
                    this.result = `data:${b.type};base64,SGVsbG8=`;
                    this.onloadend?.();
                });
            }
        };
        try {
            assert.equal(await readBlobAsDataUrl({ type: 'image/png' }), 'data:image/png;base64,SGVsbG8=');
            assert.equal(await readBlobAsBase64({ type: 'image/png' }), 'SGVsbG8=');
        } finally {
            globalThis.FileReader = origFR;
        }
    });
});

describe('core/constants', () => {
    it('normalizes stage position, distance and camera directives', () => {
        assert.equal(normalizeStagePosition('left'), 'left');
        assert.equal(normalizeStageDistance('close'), 'close');
        const cam = parseCameraDirective(['1.65', 'left']);
        assert.equal(cam.zoom, 1.6);
        assert.equal(cam.pan, 'left');
        const dolly = parseCameraDirective(['motion=dolly_zoom']);
        assert.equal(dolly.motion, 'dolly_zoom');
        assert.equal(dolly.zoom, 1.32);
        const snap = parseCameraDirective(['snap_in', '1.45']);
        assert.equal(snap.motion, 'snap_in');
        assert.equal(snap.zoom, 1.45);
    });

    it('resolves and creates scoped audio pools with channel mapping', () => {
        const ctx = { characterId: 0, characters: [{ name: 'Alice', avatar: 'alice.png' }] };
        const settings = { audioPools: { bgm: { Daily: ['a.ogg'] }, amb: {}, sfx: { Click: ['c.wav'] } } };

        assert.equal(resolveTargetAudioPools(settings, ctx).scopeKey, 'global');
        assert.equal(isAudioTagInPool(settings, ctx, 'bgm', 'daily'), true);
        assert.equal(isAudioTagInPool(settings, ctx, 'sfx_loop', 'click'), true);
        assert.equal(isAudioTagInPool(settings, ctx, 'amb', 'rain'), false);

        const created = resolveTargetAudioPools(settings, ctx, { create: true, scopeOverride: 'char:alice.png' });
        assert.equal(created.scopeKey, 'char:alice.png');
        created.pools.bgm.Battle = ['b.ogg'];
        assert.equal(isAudioTagInPool(settings, ctx, 'bgm', 'battle', { scopeOverride: 'char:alice.png' }), true);
    });
});

describe('core/floor-progress-store', () => {
    it('saves, reads and clears floor progress per chat', () => {
        const origLS = globalThis.localStorage;
        const mem = new Map();
        globalThis.localStorage = {
            getItem: (k) => mem.get(k) ?? null,
            setItem: (k, v) => mem.set(k, String(v)),
        };
        try {
            const store = createFloorProgressStore({ getContext: () => ({ chatId: 'chat_1' }) });
            assert.equal(store.getSavedFloorProgress(3), null);
            store.saveFloorProgress(3, 12);
            assert.equal(store.getSavedFloorProgress(3), 12);
            store.clearSavedFloorProgress(3);
            assert.equal(store.getSavedFloorProgress(3), null);
        } finally {
            globalThis.localStorage = origLS;
        }
    });
});
