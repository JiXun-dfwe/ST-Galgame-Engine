import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { TavernBridge } from '../core/tavern-bridge.js';

describe('TavernBridge @slash, 3-layer @var & @jump', () => {
    it('executes slash commands once per message/swipe by default and supports once=false / force', async () => {
        const executed = [];
        const chat = [{ swipe_id: 0, extra: {} }];
        const ctx = {
            chat,
            saveChatConditional: async () => {},
            executeSlashCommandsWithOptions: async (cmd) => { executed.push(cmd); return { pipe: 'ok' }; },
        };
        const bridge = new TavernBridge({ getContext: () => ctx });

        assert.equal((await bridge.executeSlashCommand('echo hi', { mesId: 0, once: true })).skipped, false);
        assert.equal((await bridge.executeSlashCommand('/echo hi', { mesId: 0, once: true })).skipped, true);
        assert.equal((await bridge.executeSlashCommand('/echo hi', { mesId: 0, once: false })).skipped, false);
        assert.equal((await bridge.executeSlashCommand('/echo hi', { mesId: 0, once: true, force: true })).skipped, false);
        assert.equal(executed.length, 3);
    });

    it('writes local: and global: to native SillyTavern stores and skips plain @var when MVU is unavailable', async () => {
        const localStore = new Map([['轮回', '1']]);
        const globalStore = new Map();
        const chat = [{ swipe_id: 0, extra: {} }, { swipe_id: 0, extra: {} }];
        const ctx = {
            chat,
            saveChatConditional: async () => {},
            variables: {
                local: { get: (k) => localStore.get(k), set: (k, v) => localStore.set(k, v) },
                global: { get: (k) => globalStore.get(k), set: (k, v) => globalStore.set(k, v) },
            },
        };
        const bridge = new TavernBridge({ getContext: () => ctx });

        // Without window.Mvu, plain @var skips gracefully without writing STGE floor snapshots
        const f1 = await bridge.applyVariableMutation({ path: 'HP', op: 'add', value: -10, cueIndex: 0 }, 1);
        assert.equal(f1.scope, 'mvu');
        assert.equal(f1.usedMvu, false);
        assert.equal(f1.skipped, true);
        assert.equal(f1.reason, 'mvu_unavailable');
        assert.equal(localStore.has('HP'), false);

        // local: & global: write to native SillyTavern stores only
        const rLocal = await bridge.applyVariableMutation({ path: 'local:轮回', op: 'add', value: 1 }, 1);
        assert.equal(rLocal.scope, 'local');
        assert.equal(rLocal.newVal, 2);
        assert.equal(localStore.get('轮回'), 2);
        const rGlobal = await bridge.applyVariableMutation({ path: 'global:线索', op: 'set', value: '钥匙' }, 1);
        assert.equal(rGlobal.scope, 'global');
        assert.equal(globalStore.get('线索'), '钥匙');
    });

    it('registers choice anchors, tracks chosen options, and jumps same-floor or creates native branch', async () => {
        const executed = [];
        const chat = [{ swipe_id: 0, extra: {} }, { swipe_id: 0, extra: {} }];
        const ctx = {
            chat,
            chatMetadata: {},
            saveChatConditional: async () => {},
            executeSlashCommandsWithOptions: async (cmd) => { executed.push(cmd); return { pipe: 'Branch #1' }; },
        };
        const bridge = new TavernBridge({ getContext: () => ctx });

        await bridge.recordChoiceAnchor('天台抉择', 0, '跳下天台', { options: [{ label: '跳下天台' }, { label: '抓住栏杆' }] });
        const sameRes = await bridge.jumpToAnchor('天台抉择', { mesId: 0 });
        assert.equal(sameRes.mode, 'same_floor');

        const brRes = await bridge.jumpToAnchor('天台抉择', { mesId: 1 });
        assert.equal(brRes.mode, 'branch');
        assert.equal(brRes.branchName, 'Branch #1');
        assert.equal(executed[0], '/branch-create 0');
    });

    it('bridges plain @var directly to window.Mvu with dedup and fallback stat_data mutation', async () => {
        const prevMvu = globalThis.Mvu;
        try {
            const mvuStore = {
                stat_data: {
                    角色: { 神乐光: { 好感度: [20, '初始好感'] } },
                    金币: 100,
                },
            };
            const parseCalls = [];
            const replaceCalls = [];
            globalThis.Mvu = {
                getMvuData: () => JSON.parse(JSON.stringify(mvuStore)),
                parseMessage: async (cmd, oldData) => {
                    parseCalls.push(cmd);
                    const next = JSON.parse(JSON.stringify(oldData));
                    const m = cmd.match(/^_\.set\("([^"]+)",\s*(.+)\);/);
                    if (m) {
                        const parts = m[1].split('.');
                        let cur = next.stat_data;
                        for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
                        const last = parts[parts.length - 1];
                        const val = JSON.parse(m[2]);
                        cur[last] = Array.isArray(cur[last]) ? [val, ...cur[last].slice(1)] : val;
                    }
                    return next;
                },
                replaceMvuData: async (nextData, opt) => {
                    replaceCalls.push({ nextData, opt });
                    mvuStore.stat_data = nextData.stat_data;
                },
            };

            const chat = [{ swipe_id: 0, extra: {} }, { swipe_id: 0, extra: {} }];
            const ctx = { chat, saveChatConditional: async () => {} };
            const bridge = new TavernBridge({ getContext: () => ctx });

            // Default bridge ON: add updates MVU tuple [0] while preserving description
            const r1 = await bridge.applyVariableMutation({ path: '角色.神乐光.好感度', op: 'add', value: 15, cueIndex: 0 }, 1);
            assert.equal(r1.usedMvu, true);
            assert.equal(r1.scope, 'mvu');
            assert.equal(r1.oldVal, 20);
            assert.equal(r1.newVal, 35);
            assert.deepEqual(mvuStore.stat_data.角色.神乐光.好感度, [35, '初始好感']);
            assert.equal(parseCalls.length, 1);
            assert.deepEqual(replaceCalls[0].opt, { type: 'message', message_id: 1 });

            // Fallback when parseMessage is absent: direct stat_data clone + replaceMvuData
            delete globalThis.Mvu.parseMessage;
            const r2 = await bridge.applyVariableMutation({ path: '角色.神乐光.好感度', op: 'set', value: 50, cueIndex: 1 }, 1);
            assert.equal(r2.usedMvu, true);
            assert.deepEqual(mvuStore.stat_data.角色.神乐光.好感度, [50, '初始好感']);

            // Replay of cueIndex 0 is skipped until clearExecutedMarks
            assert.equal((await bridge.applyVariableMutation({ path: '角色.神乐光.好感度', op: 'add', value: 15, cueIndex: 0 }, 1)).skipped, true);
            bridge.clearExecutedMarks(1);
            const r3 = await bridge.applyVariableMutation({ path: '角色.神乐光.好感度', op: 'add', value: 5, cueIndex: 0 }, 1);
            assert.equal(r3.newVal, 55);
        } finally {
            if (prevMvu === undefined) delete globalThis.Mvu;
            else globalThis.Mvu = prevMvu;
        }
    });

    it('supports assign, insert, and remove in MVU mode', async () => {
        const prevMvu = globalThis.Mvu;
        try {
            const mvuStore = { stat_data: { 背包: ['旧钥匙'], 角色: { 临时: '中毒' } } };
            const cmds = [];
            globalThis.Mvu = {
                getMvuData: () => JSON.parse(JSON.stringify(mvuStore)),
                parseMessage: async (cmd) => { cmds.push(cmd); return null; },
                replaceMvuData: async (nextData) => { mvuStore.stat_data = nextData.stat_data; },
            };
            const chat = [{ swipe_id: 0, extra: {} }];
            const ctx = { chat, saveChatConditional: async () => {} };
            const bridge = new TavernBridge({ getContext: () => ctx });

            await bridge.applyVariableMutation({ path: '背包', op: 'assign', value: '龙纹灵剑', cueIndex: 0 }, 0);
            await bridge.applyVariableMutation({ path: '背包', op: 'remove', value: '旧钥匙', cueIndex: 1 }, 0);
            await bridge.applyVariableMutation({ path: '角色', op: 'insert', key: '新角色', value: { 好感度: 10 }, cueIndex: 2 }, 0);
            await bridge.applyVariableMutation({ path: '角色.临时', op: 'remove', value: undefined, cueIndex: 3 }, 0);

            assert.equal(cmds[0].startsWith('_.assign("背包", "龙纹灵剑")'), true);
            assert.equal(cmds[1].startsWith('_.remove("背包", "旧钥匙")'), true);
            assert.equal(cmds[2].startsWith('_.insert("角色", "新角色", {"好感度":10})'), true);
            assert.equal(cmds[3].startsWith('_.remove("角色.临时")'), true);
            assert.deepEqual(mvuStore.stat_data.背包, ['龙纹灵剑']);
            assert.deepEqual(mvuStore.stat_data.角色.新角色, { 好感度: 10 });
            assert.equal('临时' in mvuStore.stat_data.角色, false);
        } finally {
            if (prevMvu === undefined) delete globalThis.Mvu;
            else globalThis.Mvu = prevMvu;
        }
    });
});
