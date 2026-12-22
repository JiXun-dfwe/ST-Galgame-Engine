import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    CUE_TYPE,
    DEFAULT_ENABLED_DIRECTIVES,
    AUTO_RESET_DIRECTIVES,
    POV_OMNISCIENT,
    getAutoResetMeta,
    isFirstPersonSpeaker,
    isOmniscientPov,
} from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import {
    createEmptySnapshot,
    applySingleCueToSnapshot,
    computeSnapshotFromCues,
    formatSparseStageState,
    buildStageStateVariables,
} from '../core/state-snapshot.js';
import { TavernBridge } from '../core/tavern-bridge.js';
import { TtsRouter } from '../engine/tts-router.js';
import { DialoguePlayer } from '../engine/dialogue-player.js';

function createMockBridge() {
    const ctx = {
        name1: '远野晴',
        user_avatar: '远野晴.png',
        characterId: 0,
        characters: [
            { name: '朝仓汐', avatar: 'asakura_shio.png' },
            { name: '白石千夏', avatar: 'shiraishi_chinatsu.png' },
        ],
        groupId: 'grp_1',
        groups: [
            { id: 'grp_1', members: ['asakura_shio.png', 'shiraishi_chinatsu.png'], disabled_members: [] },
        ],
    };
    return new TavernBridge({ getContext: () => ctx });
}

describe('@pov directive & default first-person "我" mapping', () => {
    it('registers @pov with defaultEnabled=true and without lines=N auto-reset', () => {
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.pov, true);
        assert.equal(AUTO_RESET_DIRECTIVES.has('pov'), false);
        assert.equal(isFirstPersonSpeaker('我'), true);
        assert.equal(isFirstPersonSpeaker('I'), true);
        assert.equal(isFirstPersonSpeaker('me'), true);
        assert.equal(isFirstPersonSpeaker('朝仓汐'), false);
    });

    it('parses @pov switch, reset aliases, and first-person dialogue without lines=N auto-reset', () => {
        const script = `<vn_script>
我(平静)：「那你自己呢？」
@pov(朝仓汐)
我(淡笑)：「海风吹过来了。」
@pov(reset)
@pov(默认)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0);

        assert.equal(cues[0].type, CUE_TYPE.DIALOGUE);
        assert.equal(cues[0].speaker, '我');
        assert.equal(cues[0].expression, '平静');

        assert.equal(cues[1].type, CUE_TYPE.POV);
        assert.equal(cues[1].speaker, '朝仓汐');
        assert.equal(cues[1].lines, undefined);
        assert.equal(getAutoResetMeta(cues[1]), null);

        assert.equal(cues[3].type, CUE_TYPE.POV);
        assert.equal(cues[3].speaker, null);
        assert.equal(getAutoResetMeta(cues[3]), null);

        assert.equal(cues[4].type, CUE_TYPE.POV);
        assert.equal(cues[4].speaker, null);
    });

    it('maps "我" to active User Persona avatar & name by default, and switches dynamically on @pov', () => {
        const bridge = createMockBridge();

        // Default: "我" -> User Persona (远野晴)
        const defChar = bridge.resolveCharacter('我');
        assert.equal(defChar?.isUser, true);
        assert.equal(defChar?.name, '远野晴');
        const defAvatar = bridge.getSpeakerAvatarUrl('我');
        assert.equal(defAvatar.name, '远野晴');
        assert.equal(defAvatar.avatarUrl, `/thumbnail?type=persona&file=${encodeURIComponent('远野晴.png')}`);

        // Switch POV to 朝仓汐
        bridge.setPovSpeaker('朝仓汐');
        const povChar = bridge.resolveCharacter('我');
        assert.equal(povChar?.isUser, undefined);
        assert.equal(povChar?.name, '朝仓汐');
        const povAvatar = bridge.getSpeakerAvatarUrl('我');
        assert.equal(povAvatar.name, '朝仓汐');
        assert.equal(povAvatar.avatarUrl, `/thumbnail?type=avatar&file=${encodeURIComponent('asakura_shio.png')}`);

        // Switch POV to a non-card NPC -> keeps display name without crashing or falling back to active[0]
        bridge.setPovSpeaker('神秘访客');
        const npcAvatar = bridge.getSpeakerAvatarUrl('我');
        assert.equal(npcAvatar.name, '神秘访客');
        assert.equal(npcAvatar.avatarUrl, null);

        // Reset POV -> back to User Persona
        bridge.setPovSpeaker('reset');
        assert.equal(bridge.getPovSpeaker(), null);
        const resetAvatar = bridge.getSpeakerAvatarUrl('我');
        assert.equal(resetAvatar.name, '远野晴');
        assert.equal(resetAvatar.avatarUrl, `/thumbnail?type=persona&file=${encodeURIComponent('远野晴.png')}`);
    });

    it('tracks @pov in stage snapshots persistently and never exposes POV sprite unless explicitly @show-ed', () => {
        const snap = createEmptySnapshot();
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.POV, speaker: '朝仓汐' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.DIALOGUE, speaker: '我', expression: 'happy', text: '测试' });
        assert.equal(snap.pov, '朝仓汐');
        // Without explicit @show, POV character must NOT appear in activeSprites
        assert.equal(snap.activeSprites['朝仓汐'], undefined);
        assert.equal(snap.activeSprites['我'], undefined);

        // Once explicitly @show-ed, subsequent "我" dialogue updates her expression while keeping her visible
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.SHOW, speaker: '朝仓汐', position: 'center' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.DIALOGUE, speaker: '我', expression: 'smile', text: '镜子里的自己' });
        assert.equal(snap.activeSprites['朝仓汐']?.visible, true);
        assert.equal(snap.activeSprites['朝仓汐']?.expression, 'smile');

        const sparseWithPov = formatSparseStageState(snap);
        assert.ok(sparseWithPov.includes('当前视角(我): 朝仓汐'));

        // Persists across multiple lines until explicit @pov(reset)
        const persistentSnap = computeSnapshotFromCues(createEmptySnapshot(), [
            { type: CUE_TYPE.POV, speaker: '朝仓汐', blocking: false },
            { type: CUE_TYPE.DIALOGUE, speaker: '我', text: '第一句', blocking: true, inlineCues: [] },
            { type: CUE_TYPE.DIALOGUE, speaker: '白石千夏', text: '第二句', blocking: true, inlineCues: [] },
        ]);
        assert.equal(persistentSnap.pov, '朝仓汐');
        assert.equal(persistentSnap.activeSprites['朝仓汐'], undefined);
        assert.equal(persistentSnap.activeSprites['白石千夏']?.visible, true);

        applySingleCueToSnapshot(persistentSnap, { type: CUE_TYPE.POV, speaker: null });
        assert.equal(persistentSnap.pov, null);
        const sparseDefault = formatSparseStageState(persistentSnap);
        assert.ok(!sparseDefault.includes('当前视角(我):'));
    });

    it('resolves TTS voice bindings for "我" via User Persona by default and via @pov when active', () => {
        const bridge = createMockBridge();
        const tts = new TtsRouter({
            getContext: () => bridge.getContext(),
            getSettings: () => ({
                tts: {
                    voiceBindings: {
                        '远野晴': { provider: 'openai', voiceId: 'user_voice' },
                        '朝仓汐': { provider: 'openai', voiceId: 'shio_voice' },
                    },
                },
            }),
            tavernBridge: bridge,
        });

        assert.equal(tts.getBinding('我')?.voiceId, 'user_voice');
        bridge.setPovSpeaker('朝仓汐');
        assert.equal(tts.getBinding('我')?.voiceId, 'shio_voice');
        bridge.setPovSpeaker(null);
        assert.equal(tts.getBinding('我')?.voiceId, 'user_voice');
    });

    it('supports omniscient/god POV with protagonist on stage and last-speaker fallback for unattributed thoughts', async () => {
        assert.equal(isOmniscientPov('omniscient'), true);
        assert.equal(isOmniscientPov('god'), true);
        assert.equal(isOmniscientPov('上帝视角'), true);
        assert.equal(isOmniscientPov('朝仓汐'), false);

        const script = `<vn_script>
@pov(上帝视角)
@pov(god)
@pov(omniscient)
@pov(reset)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0);
        assert.equal(cues[0].speaker, POV_OMNISCIENT);
        assert.equal(cues[1].speaker, POV_OMNISCIENT);
        assert.equal(cues[2].speaker, POV_OMNISCIENT);
        assert.equal(cues[3].speaker, null);

        // Bridge resolves "我" safely to User Persona instead of looking up "omniscient"
        const bridge = createMockBridge();
        bridge.setPovSpeaker('上帝视角');
        assert.equal(bridge.getPovSpeaker(), POV_OMNISCIENT);
        assert.equal(bridge.resolvePovSpeaker('我'), '远野晴');
        assert.equal(bridge.resolveCharacter('我')?.name, '远野晴');

        // Snapshot allows protagonist & all characters on stage simultaneously
        const snap = computeSnapshotFromCues(createEmptySnapshot(), [
            { type: CUE_TYPE.POV, speaker: POV_OMNISCIENT, blocking: false },
            { type: CUE_TYPE.SHOW, speaker: '远野晴', position: 'left', blocking: false },
            { type: CUE_TYPE.SHOW, speaker: '朝仓汐', position: 'right', blocking: false },
            { type: CUE_TYPE.DIALOGUE, speaker: '远野晴', expression: 'smile', text: '大家都在。', blocking: true, inlineCues: [] },
        ]);
        assert.equal(snap.pov, POV_OMNISCIENT);
        assert.equal(snap.activeSprites['远野晴']?.visible, true);
        assert.equal(snap.activeSprites['朝仓汐']?.visible, true);
        assert.ok(formatSparseStageState(snap).includes('当前视角: 上帝视角'));
        assert.equal(buildStageStateVariables(snap).pov, '上帝视角');

        // DialoguePlayer: unattributed thought in omniscient mode falls back to previous speaker
        const syncedAvatars = [];
        const visibilityCalls = [];
        const mockBridge = {
            getPovSpeaker: () => POV_OMNISCIENT,
            getUserActor: () => ({ name: '远野晴', isUser: true }),
            resolvePovSpeaker: (sp) => sp,
            syncFloorAvatar: (_mesId, sp) => syncedAvatars.push(sp),
            setSpriteVisibility: async (sp, vis) => visibilityCalls.push([sp, vis]),
            focusStageSpeaker: async () => {},
            triggerExternalExpression: async () => {},
            isActorVisibleOnStage: () => false,
        };
        const prevWindow = globalThis.window;
        const prevDocument = globalThis.document;
        globalThis.window = {
            addEventListener: () => {},
            removeEventListener: () => {},
            STGalgameEngine: { syncFloorTtsButton: () => {} },
        };
        globalThis.document = {
            addEventListener: () => {},
            removeEventListener: () => {},
        };
        try {
            const player = new DialoguePlayer({
                stageRenderer: null,
                audioManager: null,
                ttsRouter: { speak: async () => false },
                tavernBridge: mockBridge,
                cgOrchestrator: null,
                getSettings: () => ({ enabled: true, hideNarratorIdentity: true, tts: { enabled: false } }),
            });
            player._floorCurrentCue = new Map();

            // No previous speaker yet -> unattributed thought stays unattributed (not protagonist)
            await player._executeCue({ type: CUE_TYPE.THOUGHT, speaker: '', text: '风吹过走廊。', blocking: true }, null, 1, player._sessionId);
            assert.equal(syncedAvatars.at(-1), null);

            // Previous speaker is 朝仓汐 -> unattributed thought inherits 朝仓汐
            await player._executeCue({ type: CUE_TYPE.DIALOGUE, speaker: '朝仓汐', expression: 'neutral', text: '你好。', blocking: true }, null, 2, player._sessionId);
            await player._executeCue({ type: CUE_TYPE.THOUGHT, speaker: '', text: '她会怎么想呢？', blocking: true }, null, 3, player._sessionId);
            assert.equal(syncedAvatars.at(-1), '朝仓汐');
            assert.equal(player._floorCurrentCue.get(3)?.speaker, '朝仓汐');

            // Explicit @thought overrides speaker and updates previous speaker
            await player._executeCue({ type: CUE_TYPE.THOUGHT, speaker: '白石千夏', expression: 'surprise', text: '居然在这里遇见了。', blocking: true }, null, 4, player._sessionId);
            assert.equal(syncedAvatars.at(-1), '白石千夏');
            assert.equal(player._lastDialogueCue?.speaker, '白石千夏');
            assert.deepEqual(visibilityCalls.at(-1), ['白石千夏', true]);
        } finally {
            globalThis.window = prevWindow;
            globalThis.document = prevDocument;
        }
    });
});
