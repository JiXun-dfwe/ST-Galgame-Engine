import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    createEmptySnapshot,
    computeSnapshotFromCues,
    findNearestSnapshot,
    readMessageSnapshot,
    resolveLatestSnapshot,
    isFullStageSnapshot,
    collectEndingCgSlides,
} from '../core/state-snapshot.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import { DialoguePlayer } from '../engine/dialogue-player.js';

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

    it('ignores partial metadata-only snapshots on floor 0 so BGM carries over when replaying floor 2', () => {
        const floor0 = {
            is_user: false,
            mes: '<vn_script>\n@bg(classroom)\n@bgm(opening_theme)\nAlice: "欢迎。"\n@choice(打招呼, 保持沉默)\n</vn_script>',
            extra: { galgameSnapshot: { version: 1, selectedChoice: '打招呼' } },
        };
        const floor1 = { is_user: true, mes: '打招呼' };
        const floor2 = { is_user: false, mes: '<vn_script>\nAlice: "你好！"\n</vn_script>' };
        const chat = [floor0, floor1, floor2];

        assert.equal(isFullStageSnapshot(floor0.extra.galgameSnapshot), false);
        assert.equal(readMessageSnapshot(chat, 0), null);

        const prevSnap = resolveLatestSnapshot(chat, 1, (raw) => parseScriptWithErrors(raw).cues);
        assert.equal(prevSnap.bgm, 'opening_theme');
        assert.equal(prevSnap.bg?.tag, 'classroom');
        assert.equal(prevSnap.selectedChoice, '打招呼');
    });

    it('treats @choice on historical floor 0 as branch-create instead of submitting on top of floor 2', async () => {
        const chat = [
            { is_user: false, mes: '<vn_script>\n@choice(去天台, 留在教室)\n</vn_script>', extra: {} },
            { is_user: true, mes: '去天台' },
            { is_user: false, mes: '<vn_script>\nAlice: "第二楼回复"\n</vn_script>', extra: {} },
        ];
        let confirmResult = false;
        const slashCalls = [];
        const submitted = [];
        const mockCtx = {
            chat,
            POPUP_RESULT: { AFFIRMATIVE: 1 },
            Popup: { show: { confirm: async () => (confirmResult ? 1 : 0) } },
        };
        const prevST = globalThis.SillyTavern;
        const prevWin = globalThis.window;
        const prevDoc = globalThis.document;
        globalThis.SillyTavern = { getContext: () => mockCtx };
        globalThis.window = {
            STGalgameEngine: {},
            toastr: { warning() {} },
            addEventListener() {},
            removeEventListener() {},
        };
        globalThis.document = {
            addEventListener() {},
            removeEventListener() {},
        };

        let player = null;
        try {
            player = new DialoguePlayer({
                stageRenderer: { showChoices: async (opts) => opts[1] },
                audioManager: { unlock() {} },
                ttsRouter: null,
                tavernBridge: {
                    getContext: () => mockCtx,
                    getChoiceAnchorInfo: () => null,
                    registerChoiceAnchor: async () => null,
                    recordChoiceAnchor: async () => null,
                    recordSelectedChoice: async () => {},
                    executeSlashCommand: async (cmd) => {
                        slashCalls.push(cmd);
                        chat.splice(1); // simulate switching to newly created branch ending at floor 0
                        return { ok: true, pipe: 'Branch #1' };
                    },
                    submitChoiceText: (text) => { submitted.push(text); return true; },
                },
                cgOrchestrator: null,
                getSettings: () => ({ enabled: true, choiceSendMode: 'auto' }),
            });

            const choiceCue = {
                type: 'choice',
                hasBranch: false,
                options: [
                    { raw: '去天台', label: '去天台' },
                    { raw: '留在教室', label: '留在教室' },
                ],
            };

            // 1. User cancels branch confirmation -> neither /branch-create nor submitChoiceText runs
            confirmResult = false;
            await player._executeCue(choiceCue, null, 0, player._sessionId);
            assert.deepEqual(slashCalls, []);
            assert.deepEqual(submitted, []);

            // 2. User confirms branch creation -> runs /branch-create 0 first, then submits choice on new branch
            confirmResult = true;
            await player._executeCue(choiceCue, null, 0, player._sessionId);
            assert.deepEqual(slashCalls, ['/branch-create 0']);
            assert.deepEqual(submitted, ['留在教室']);
        } finally {
            player?.destroy?.();
            globalThis.SillyTavern = prevST;
            globalThis.window = prevWin;
            globalThis.document = prevDoc;
        }
    });

    it('sanitizes dirty narrative-clause actor keys from previously persisted galgameSnapshot', () => {
        const chat = [{
            is_user: false,
            mes: '<vn_script>\n@bg(旧图书室_窗边)\n</vn_script>',
            extra: {
                galgameSnapshot: {
                    bg: { tag: "旧图书室_窗边" },
                    activeSprites: {
                        "朝仓汐": { expression: "轻叹", position: "center", distance: "close", visible: true },
                        "而紧挨着我下面那一行日期，签着工整清秀的三个字": { expression: "neutral", position: "center", visible: true },
                    },
                    lastSpeaker: "而紧挨着我下面那一行日期，签着工整清秀的三个字",
                },
            },
        }];
        const snap = resolveLatestSnapshot(chat, 0);
        assert.ok(snap.activeSprites["朝仓汐"]);
        assert.equal(snap.activeSprites["而紧挨着我下面那一行日期，签着工整清秀的三个字"], undefined);
        assert.equal(snap.lastSpeaker, null);
    });
});
