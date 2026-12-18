import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    extractBranchVarCues,
    simulateVarMutations,
    TakeoverPrefetcher,
} from '../engine/takeover-prefetcher.js';
import { parseGalDataCues } from '../core/script-parser.js';

describe('engine/takeover-prefetcher', () => {
    const branchFloor = `<vn_script>
@choice(A: 去天台, B: 留教室, anchor=午休抉择)
@branch(A)
@var(local:affection, +10)
@var(route, "rooftop")
「天台的风好舒服！」
@branch(B)
@var(local:affection, -5)
「教室里太闷了。」
@endbranch
</vn_script>`;

    const plainFloor = `<vn_script>
@bg(classroom)
「早安，今天天气真不错。」
</vn_script>`;

    const prefetchedReply = `<vn_script>
@bg(rooftop)
@bgm(calm_piano)
@cg(白石千夏, "风吹起她的长发")
「你看，从这里能看到整座城市。」
</vn_script>`;

    it('extracts and simulates @var mutations only for the selected branch', () => {
        const cues = parseGalDataCues(branchFloor);
        const vars = extractBranchVarCues(cues, 'A: 去天台');
        assert.equal(vars.length, 2);
        const sim = simulateVarMutations({ affection: 20 }, vars);
        assert.equal(sim.vars.affection, 30);
        assert.equal(sim.vars.route, 'rooftop');
        assert.equal(sim.changes.length, 2);
    });

    it('prefetches plain floors, warms media, and commits cleanly on consumeOrWait', async () => {
        const badges = [];
        const warmed = { cg: 0, audio: 0, bg: 0, tts: 0, committed: [] };
        const chat = [{ is_user: false, name: '白石千夏', mes: plainFloor, extra: {} }];
        const ctx = {
            chat,
            chatMetadata: { variables: { affection: 10 } },
            addOneMessage: () => {},
            saveChat: async () => {},
        };
        const settings = { enabled: true, aiTakeoverMode: true, tts: { enabled: true } };

        const pf = new TakeoverPrefetcher({
            getContext: () => ctx,
            getSettings: () => settings,
            tavernBridge: { preloadExpressionsForCues: () => {} },
            stageRenderer: {
                setPrefetchBadge: (s) => badges.push(s),
                prefetchBackground: () => { warmed.bg++; },
            },
            audioManager: { prefetchAudio: () => { warmed.audio++; } },
            ttsRouter: { preload: () => { warmed.tts++; } },
            cgOrchestrator: { onStreamingCgCue: () => { warmed.cg++; } },
            onCommitFloor: async (idx) => { warmed.committed.push(idx); },
            generateQuiet: async () => prefetchedReply,
        });

        assert.equal(pf.scheduleForFloor(0), true);
        await new Promise(r => setTimeout(r, 15));

        assert.equal(pf.getStatus().status, 'ready');
        assert.deepEqual(badges, ['loading', 'ready']);
        assert.equal(warmed.cg, 1);
        assert.equal(warmed.audio, 1);
        assert.equal(warmed.bg, 1);
        assert.equal(warmed.tts, 1);

        assert.equal(pf.consumeOrWait(0), true);
        await new Promise(r => setTimeout(r, 15));
        assert.equal(chat.length, 2);
        assert.equal(chat[1].mes, prefetchedReply);
        assert.equal(chat[1].extra.galgamePrefetched, true);
        assert.deepEqual(warmed.committed, [1]);
    });

    it('non-destructively overlays simulated branch vars during quiet prompt generation and restores after', async () => {
        const chat = [{ is_user: false, name: '白石千夏', mes: branchFloor, extra: { galgameSnapshot: { selectedChoice: 'A: 去天台' } } }];
        const ctx = {
            chat,
            chatMetadata: { variables: { affection: 20 } },
        };
        let seenAffection = null;
        let seenPrompt = '';
        const pf = new TakeoverPrefetcher({
            getContext: () => ctx,
            getSettings: () => ({ enabled: true, aiTakeoverMode: true }),
            stageRenderer: { setPrefetchBadge: () => {} },
            generateQuiet: async ({ quietPrompt }) => {
                seenAffection = ctx.chatMetadata.variables.affection;
                seenPrompt = quietPrompt;
                return prefetchedReply;
            },
        });

        // Plain scheduleForFloor skips floors with @choice
        assert.equal(pf.scheduleForFloor(0), false);
        // Branch pick triggers prefetch with simulated var overlay
        assert.equal(pf.scheduleForBranch(0, { pickedChoice: 'A: 去天台', pickedLabel: '去天台', anchor: '午休抉择' }), true);
        await new Promise(r => setTimeout(r, 15));

        assert.equal(seenAffection, 30);
        assert.ok(seenPrompt.includes('去天台'));
        assert.ok(seenPrompt.includes('午休抉择'));
        // Real variable restored cleanly
        assert.equal(ctx.chatMetadata.variables.affection, 20);
        assert.equal(ctx.chatMetadata.variables.route, undefined);

        // Preview builder includes simulated diff & pruned branch text
        const preview = pf.buildPrefetchPreview();
        assert.ok(preview.text.includes('affection: 20 → 30'));
        assert.ok(preview.text.includes('天台的风好舒服'));
        assert.ok(!preview.text.includes('教室里太闷了'));
    });

    it('invalidates stale in-flight prefetch when user interrupts', async () => {
        let resolveGen;
        const chat = [{ is_user: false, name: '白石千夏', mes: plainFloor, extra: {} }];
        const pf = new TakeoverPrefetcher({
            getContext: () => ({ chat }),
            getSettings: () => ({ enabled: true, aiTakeoverMode: true }),
            stageRenderer: { setPrefetchBadge: () => {} },
            generateQuiet: () => new Promise(r => { resolveGen = r; }),
        });

        pf.scheduleForFloor(0);
        assert.equal(pf.getStatus().status, 'pending');
        pf.invalidate('user_message_sent');
        resolveGen(prefetchedReply);
        await new Promise(r => setTimeout(r, 15));
        assert.equal(pf.getStatus().status, 'idle');
    });
});