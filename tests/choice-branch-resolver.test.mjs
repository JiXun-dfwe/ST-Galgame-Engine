import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    doesChatSelectChoiceAtFloor,
    findLatestMatchingChoiceBranch,
    parseBranchTimestamp,
} from '../core/choice-branch-resolver.js';
import { DialoguePlayer } from '../engine/dialogue-player.js';
import { CUE_TYPE } from '../core/constants.js';

const floor0 = { is_user: false, mes: '<vn_script>\n@choice(去天台, 留在教室)\n</vn_script>', extra: {} };
const userRoof = (sendDate = '') => ({ is_user: true, mes: '去天台', send_date: sendDate, extra: {} });
const userClass = (sendDate = '') => ({ is_user: true, mes: '留在教室', send_date: sendDate, extra: {} });
const aiReply = (text, sendDate = '') => ({ is_user: false, mes: `<vn_script>\n${text}\n</vn_script>`, send_date: sendDate, extra: {} });

describe('core/choice-branch-resolver', () => {
    it('parses numeric, ISO, and SillyTavern humanized timestamps', () => {
        assert.equal(parseBranchTimestamp(1700000000000), 1700000000000);
        assert.equal(parseBranchTimestamp('1700000000000'), 1700000000000);
        const stTs = parseBranchTimestamp('2026-12-21 @21h 50m 12s 123ms');
        assert.ok(stTs > 0);
        const stTsLater = parseBranchTimestamp('2026-12-21 @21h 55m 00s 000ms');
        assert.ok(stTsLater > stTs);
    });

    it('stays in current branch (continue_current) even if a newer sibling branch also chose the same option', () => {
        const currentMessages = [floor0, userRoof('2026-12-21T10:00:00Z'), aiReply('天台旧路线', '2026-12-21T10:00:05Z')];
        const newerSibling = {
            chatName: 'Main - Branch #3',
            lastMes: '2026-12-21T11:00:00Z',
            messages: [floor0, userRoof('2026-12-21T11:00:00Z'), aiReply('天台新路线', '2026-12-21T11:00:05Z')],
        };
        const res = findLatestMatchingChoiceBranch({
            chats: [{ chatName: 'Main', messages: currentMessages }, newerSibling],
            currentChatName: 'Main',
            currentMessages,
            floorIdx: 0,
            picked: { label: '去天台', raw: '去天台' },
        });
        assert.equal(res.action, 'continue_current');
        assert.equal(res.chatName, 'Main');
        assert.equal(res.nextAiFloorIdx, 2);
    });

    it('picks the latest matching branch when multiple sibling branches chose the same option', () => {
        const currentMessages = [floor0, userClass('2026-12-21T09:00:00Z'), aiReply('教室路线', '2026-12-21T09:00:05Z')];
        const chats = [
            { chatName: 'Main', messages: currentMessages, lastMes: '2026-12-21T09:00:05Z' },
            {
                chatName: 'Main - Branch #1',
                lastMes: '2026-12-21T09:10:00Z',
                messages: [floor0, userRoof('2026-12-21T09:10:00Z'), aiReply('天台副本1', '2026-12-21T09:10:05Z')],
            },
            {
                chatName: 'Main - Branch #2',
                lastMes: '2026-12-21T09:30:00Z',
                messages: [floor0, userRoof('2026-12-21T09:30:00Z'), aiReply('天台副本2', '2026-12-21T09:30:05Z')],
            },
            {
                chatName: 'Main - Branch #3',
                lastMes: '2026-12-21T09:20:00Z',
                messages: [floor0, userRoof('2026-12-21T09:20:00Z'), aiReply('天台副本3', '2026-12-21T09:20:05Z')],
            },
        ];
        const res = findLatestMatchingChoiceBranch({
            chats,
            currentChatName: 'Main',
            currentMessages,
            floorIdx: 0,
            picked: { label: '去天台', raw: '去天台' },
        });
        assert.equal(res.action, 'switch_branch');
        assert.equal(res.chatName, 'Main - Branch #2');
        assert.equal(res.nextAiFloorIdx, 2);
        assert.equal(res.matchCount, 3);
    });

    it('uses branchTreeIndex timestamp and Branch #N tie-breaker when chat timestamps are absent', () => {
        const currentMessages = [floor0, userClass(), aiReply('教室路线')];
        const chats = [
            { chatName: 'Main', messages: currentMessages },
            { chatName: 'Main - Branch #1', messages: [floor0, userRoof(), aiReply('副本1')] },
            { chatName: 'Main - Branch #2', messages: [floor0, userRoof(), aiReply('副本2')] },
        ];
        // Branch #1 has a newer recorded edge timestamp -> picks Branch #1
        const byEdge = findLatestMatchingChoiceBranch({
            chats,
            currentChatName: 'Main',
            currentMessages,
            floorIdx: 0,
            picked: { label: '去天台', raw: '去天台' },
            branchTreeIndex: [
                { mesId: 0, option: '去天台', branchName: 'Main - Branch #2', ts: 1000 },
                { mesId: 0, option: '去天台', branchName: 'Main - Branch #1', ts: 2000 },
            ],
        });
        assert.equal(byEdge.action, 'switch_branch');
        assert.equal(byEdge.chatName, 'Main - Branch #1');

        // Without any timestamps -> falls back to higher Branch #N (#2 > #1)
        const byNum = findLatestMatchingChoiceBranch({
            chats,
            currentChatName: 'Main',
            currentMessages,
            floorIdx: 0,
            picked: { label: '去天台', raw: '去天台' },
        });
        assert.equal(byNum.action, 'switch_branch');
        assert.equal(byNum.chatName, 'Main - Branch #2');
    });

    it('ignores chats with a different prefix before floorIdx and returns create_branch for unexplored options', () => {
        const currentMessages = [floor0, userRoof(), aiReply('天台')];
        const unrelatedChat = {
            chatName: 'OtherRun',
            messages: [
                { is_user: false, mes: '<vn_script>\n完全不同的开场白\n@choice(去天台, 留在教室)\n</vn_script>', extra: {} },
                userClass(),
                aiReply('另一局教室'),
            ],
        };
        const res = findLatestMatchingChoiceBranch({
            chats: [{ chatName: 'Main', messages: currentMessages }, unrelatedChat],
            currentChatName: 'Main',
            currentMessages,
            floorIdx: 0,
            picked: { label: '留在教室', raw: '留在教室' },
        });
        assert.equal(res.action, 'create_branch');
    });

    it('prefers actual next user message over stale copied selectedChoice metadata', () => {
        const branchWithStaleSnap = [
            { ...floor0, extra: { galgameSnapshot: { selectedChoice: '去天台' } } },
            userClass(),
            aiReply('实际选了教室'),
        ];
        assert.equal(doesChatSelectChoiceAtFloor(branchWithStaleSnap, 0, { label: '去天台' }), false);
        assert.equal(doesChatSelectChoiceAtFloor(branchWithStaleSnap, 0, { label: '留在教室' }), true);
    });
});

describe('DialoguePlayer historical @choice branch reuse', () => {
    function withMockGlobals(fn) {
        const prevWindow = globalThis.window;
        const prevDoc = globalThis.document;
        const advancedFloors = [];
        globalThis.window = {
            addEventListener() {},
            removeEventListener() {},
            STGalgameEngine: {
                advanceToNextFloor: (mesId) => {
                    advancedFloors.push(mesId);
                    return true;
                },
                setActiveViewFloor: async () => {},
            },
        };
        globalThis.document = {
            addEventListener() {},
            removeEventListener() {},
            querySelector: () => null,
        };
        return Promise.resolve()
            .then(() => fn({ advancedFloors }))
            .finally(() => {
                globalThis.window = prevWindow;
                globalThis.document = prevDoc;
            });
    }

    it('continues reading in place when the clicked option is already selected in the current branch', async () => {
        await withMockGlobals(async ({ advancedFloors }) => {
            const chat = [floor0, userRoof(), aiReply('天台剧情')];
            let confirmCalls = 0;
            const slashCalls = [];
            const openedChats = [];
            const submitted = [];
            const mockCtx = {
                chat,
                Popup: { show: { confirm: async () => { confirmCalls += 1; return 1; } } },
            };
            const player = new DialoguePlayer({
                stageRenderer: { showChoices: async (opts) => opts[0] },
                audioManager: { unlock() {} },
                ttsRouter: null,
                tavernBridge: {
                    getContext: () => mockCtx,
                    getChoiceAnchorInfo: () => null,
                    registerChoiceAnchor: async () => null,
                    resolveExistingChoiceBranch: async () => ({ action: 'continue_current', chatName: 'Main', nextAiFloorIdx: 2 }),
                    openChatByName: async (name) => { openedChats.push(name); return true; },
                    executeSlashCommand: async (cmd) => { slashCalls.push(cmd); return { ok: true, pipe: 'Branch #1' }; },
                    submitChoiceText: (text) => { submitted.push(text); return true; },
                },
                getSettings: () => ({ enabled: true, choiceSendMode: 'auto' }),
            });
            try {
                await player._executeCue({
                    type: CUE_TYPE.CHOICE,
                    options: [{ key: 'A', label: '去天台', raw: '去天台' }, { key: 'B', label: '留在教室', raw: '留在教室' }],
                }, null, 0, player._sessionId);
                assert.equal(confirmCalls, 0);
                assert.deepEqual(slashCalls, []);
                assert.deepEqual(openedChats, []);
                assert.deepEqual(submitted, []);
                assert.deepEqual(advancedFloors, [0]);
            } finally {
                player.destroy();
            }
        });
    });

    it('switches directly to the latest matching branch without confirming or regenerating', async () => {
        await withMockGlobals(async ({ advancedFloors }) => {
            const chat = [floor0, userRoof(), aiReply('天台剧情')];
            let confirmCalls = 0;
            const slashCalls = [];
            const openedChats = [];
            const submitted = [];
            const toasts = [];
            const mockCtx = {
                chat,
                Popup: { show: { confirm: async () => { confirmCalls += 1; return 1; } } },
            };
            const player = new DialoguePlayer({
                stageRenderer: {
                    showChoices: async (opts) => opts[1],
                    showToast: (t) => toasts.push(t),
                },
                audioManager: { unlock() {} },
                ttsRouter: null,
                tavernBridge: {
                    getContext: () => mockCtx,
                    getChoiceAnchorInfo: () => null,
                    registerChoiceAnchor: async () => null,
                    resolveExistingChoiceBranch: async () => ({ action: 'switch_branch', chatName: 'Main - Branch #4', nextAiFloorIdx: 2, matchCount: 2 }),
                    openChatByName: async (name) => { openedChats.push(name); return true; },
                    executeSlashCommand: async (cmd) => { slashCalls.push(cmd); return { ok: true, pipe: 'Branch #5' }; },
                    submitChoiceText: (text) => { submitted.push(text); return true; },
                },
                getSettings: () => ({ enabled: true, choiceSendMode: 'auto' }),
            });
            try {
                await player._executeCue({
                    type: CUE_TYPE.CHOICE,
                    options: [{ key: 'A', label: '去天台', raw: '去天台' }, { key: 'B', label: '留在教室', raw: '留在教室' }],
                }, null, 0, player._sessionId);
                assert.equal(confirmCalls, 0);
                assert.deepEqual(slashCalls, []);
                assert.deepEqual(submitted, []);
                assert.deepEqual(openedChats, ['Main - Branch #4']);
                assert.deepEqual(advancedFloors, [0]);
                assert.equal(toasts.length, 1);
            } finally {
                player.destroy();
            }
        });
    });

    it('creates a new branch and records its edge when the option has never been chosen', async () => {
        await withMockGlobals(async () => {
            const chat = [floor0, userRoof(), aiReply('天台剧情')];
            const slashCalls = [];
            const recordedEdges = [];
            const submitted = [];
            const mockCtx = {
                chat,
                Popup: { show: { confirm: async () => 1 } },
                POPUP_RESULT: { AFFIRMATIVE: 1 },
            };
            const player = new DialoguePlayer({
                stageRenderer: { showChoices: async (opts) => opts[1] },
                audioManager: { unlock() {} },
                ttsRouter: null,
                tavernBridge: {
                    getContext: () => mockCtx,
                    getChoiceAnchorInfo: () => null,
                    registerChoiceAnchor: async () => null,
                    resolveExistingChoiceBranch: async () => ({ action: 'create_branch' }),
                    executeSlashCommand: async (cmd) => {
                        slashCalls.push(cmd);
                        chat.length = 1;
                        return { ok: true, pipe: 'Main - Branch #2' };
                    },
                    recordBranchChoiceEdge: (mesId, label, branchName) => recordedEdges.push({ mesId, label, branchName }),
                    recordSelectedChoice: async () => {},
                    submitChoiceText: (text) => { submitted.push(text); return true; },
                },
                getSettings: () => ({ enabled: true, choiceSendMode: 'auto' }),
            });
            try {
                await player._executeCue({
                    type: CUE_TYPE.CHOICE,
                    options: [{ key: 'A', label: '去天台', raw: '去天台' }, { key: 'B', label: '留在教室', raw: '留在教室' }],
                }, null, 0, player._sessionId);
                assert.deepEqual(slashCalls, ['/branch-create 0']);
                assert.deepEqual(recordedEdges, [{ mesId: 0, label: '留在教室', branchName: 'Main - Branch #2' }]);
                assert.deepEqual(submitted, ['留在教室']);
            } finally {
                player.destroy();
            }
        });
    });
});
