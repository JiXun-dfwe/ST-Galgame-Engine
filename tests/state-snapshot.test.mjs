import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    createEmptySnapshot,
    computeSnapshotFromCues,
    findNearestSnapshot, collectEndingCgSlides } from '../core/state-snapshot.js';

describe('core/state-snapshot', () => {
    it('computes stage snapshot across bg, bgm, show, sprite and hide cues', () => {
        const base = createEmptySnapshot();
        const snap = computeSnapshotFromCues(base, [
            { type: 'bg', tag: 'classroom' },
            { type: 'bgm', tag: 'daily_calm' },
            { type: 'show', speaker: 'Alice', position: 'left', distance: 'normal' },
            { type: 'expression', speaker: 'Alice', expression: 'happy' },
            { type: 'show', speaker: 'Bob', position: 'right', distance: 'normal' },
            { type: 'hide', speaker: 'Bob' },
        ]);
        assert.equal(snap.bg.tag, 'classroom');
        assert.equal(snap.bgm, 'daily_calm');
        assert.equal(snap.activeSprites.Alice.expression, 'happy');
        assert.equal(snap.activeSprites.Alice.position, 'left');
        assert.equal(snap.activeSprites.Bob.visible, false);
    });

    it('finds nearest persisted snapshot up to a given chat index or returns empty snapshot', () => {
        const chat = [
            { is_user: true },
            { is_user: false, extra: { galgameSnapshot: { bg: { tag: 'park' } } } },
            { is_user: true },
            { is_user: false },
        ];
        assert.equal(findNearestSnapshot(chat, 3)?.bg?.tag, 'park');
        assert.equal(findNearestSnapshot(chat, 0)?.bg, null);
    });

    it('auto-resets persistent atmosphere/camera/audio cues after N lines and flushes remaining on floor end', () => {
        const base = createEmptySnapshot();
        const snap = computeSnapshotFromCues(base, [
            { type: 'filter', preset: 'sepia', lines: 1, blocking: false },
            { type: 'cinema', enabled: true, lines: 5, blocking: false },
            { type: 'sfx', tag: 'chime', blocking: false },
            { type: 'dialogue', speaker: 'Alice', text: '第一句', blocking: true, inlineCues: [] },
            { type: 'dialogue', speaker: 'Alice', text: '第二句', blocking: true, inlineCues: [] },
        ]);
        assert.equal(snap.filter, null);
        assert.equal(snap.cinema, false);
    });

    it('collects deduplicated route CG slides up to maxMesId and falls back to scoped album', () => {
        const chat = [
            { extra: { galgameCgSlots: { '1': { url: '/cg/b.png', desc: '第二张' }, '0': { url: '/cg/a.png', desc: '第一张' } } } },
            { extra: { galgameSnapshot: { activeCg: { url: '/cg/a.png', desc: '重复' } } } },
            { extra: { galgameCgSlots: { '0': { url: '/cg/c.png', desc: '后续分支' } } } },
        ];
        const slides = collectEndingCgSlides(chat, { maxMesId: 1 });
        assert.deepEqual(slides.map(s => s.url), ['/cg/a.png', '/cg/b.png']);
        assert.equal(slides[0].desc, '第一张');

        const fallback = collectEndingCgSlides([], {
            fallbackAlbum: [
                { url: '/cg/2.png', desc: '晚', ts: 200 },
                { url: '/cg/1.png', desc: '早', ts: 100 },
            ],
        });
        assert.deepEqual(fallback.map(s => s.url), ['/cg/1.png', '/cg/2.png']);
    });
});
