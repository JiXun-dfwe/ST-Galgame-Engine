import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseInitVarContent,
    serializeInitVarToJson,
    extractOpeningInitVars,
    clampVariableValue,
    ensureChatVarsInitialized,
    replayChatVars,
    loadWorldInfoVarConfig,
    saveWorldInfoVarConfig,
    formatVariableStateBlock,
    STGE_INITVAR_COMMENT,
    STGE_VAR_RULE_COMMENT,
} from '../core/variable-manager.js';
import { parseGalDataCues } from '../core/script-parser.js';

describe('core/variable-manager', () => {
    it('parses JSON, nested objects, [value, desc] tuples, and key=value lines', () => {
        const fromJson = parseInitVarContent(JSON.stringify({
            'Alice.好感度': { value: 20, min: 0, max: 100, desc: '正向互动 +1~5' },
            'local:主线阶段': '序章',
            体力: [80, '战斗消耗'],
            角色: { 心情: '平静' },
        }));
        assert.equal(fromJson.length, 4);
        const aff = fromJson.find(e => e.fullPath === 'Alice.好感度');
        assert.equal(aff.initial, 20);
        assert.equal(aff.min, 0);
        assert.equal(aff.max, 100);
        assert.equal(aff.description, '正向互动 +1~5');
        assert.equal(fromJson.find(e => e.fullPath === 'local:主线阶段').scope, 'local');
        assert.equal(fromJson.find(e => e.fullPath === '角色.心情').initial, '平静');

        const roundTrip = parseInitVarContent(serializeInitVarToJson(fromJson));
        assert.equal(roundTrip.length, 4);
        assert.equal(roundTrip.find(e => e.fullPath === 'Alice.好感度').max, 100);
    });

    it('extracts opening <initvar> and strips it from parsed display text', () => {
        const opening = '<initvar>\n{"Alice.好感度": 35}\n</initvar>\n<vn_script>\nAlice(微笑)：「早上好。」\n</vn_script>';
        const extracted = extractOpeningInitVars(opening);
        assert.equal(extracted.length, 1);
        assert.equal(extracted[0].fullPath, 'Alice.好感度');
        assert.equal(extracted[0].initial, 35);

        const parsed = parseGalDataCues(opening);
        assert.doesNotMatch(JSON.stringify(parsed), /initvar/i);
    });

    it('clamps numeric values to schema min/max and replays floor vars cleanly', () => {
        const schema = parseInitVarContent(JSON.stringify({
            'Alice.好感度': { value: 95, min: 0, max: 100 },
            'local:金币': { value: 10, min: 0 },
        }));
        assert.equal(clampVariableValue('Alice.好感度', 20, 'add', 95, schema), 100);
        assert.equal(clampVariableValue('Alice.好感度', -150, 'add', 95, schema), 0);

        const ctx = {
            chat: [
                { is_user: false, mes: '开场白', extra: {} },
                { is_user: true, mes: '送礼物' },
                { is_user: false, mes: '<vn_script>\n@var(Alice.好感度, +20)\n@var(local:金币, -50)\n</vn_script>', extra: {} },
            ],
            chatMetadata: { variables: {} },
        };
        const initRes = ensureChatVarsInitialized(ctx, schema);
        assert.equal(initRes.initialized, true);
        assert.equal(ctx.chat[0].extra.galgameSnapshot.vars['Alice.好感度'], 95);

        const replayRes = replayChatVars(ctx, schema, (raw) => parseGalDataCues(raw));
        assert.equal(replayRes.vars['Alice.好感度'], 100);
        assert.equal(ctx.chat[2].extra.galgameSnapshot.vars['Alice.好感度'], 100);
        assert.equal(ctx.chatMetadata.variables['金币'], 0);
    });

    it('reads/writes disabled [stge_initvar] and [stge_var_rule] in World Info and filters unlisted global vars', async () => {
        const fakeWorld = { entries: {} };
        let savedName = '';
        const wiApi = {
            async loadWorldInfo(name) { return name === 'AliceWorld' ? fakeWorld : null; },
            async saveWorldInfo(name, data) { savedName = name; Object.assign(fakeWorld, data); },
        };
        const ctx = {
            characterId: 0,
            characters: [{ data: { extensions: { world: 'AliceWorld' } } }],
        };
        const entries = parseInitVarContent(JSON.stringify({
            'Alice.好感度': { value: 20, min: 0, max: 100, desc: '好感' },
            'global:通关次数': { value: 1, desc: '周目数' },
        }));
        const saveRes = await saveWorldInfoVarConfig(ctx, {
            entries,
            rulesText: '每轮最多变动 ±5',
        }, { wiApi });
        assert.equal(saveRes.ok, true);
        assert.equal(savedName, 'AliceWorld');
        assert.ok(Object.values(fakeWorld.entries).every(e => e.disable === true));

        const loaded = await loadWorldInfoVarConfig(ctx, { worldLoader: wiApi.loadWorldInfo, worldNamesOverride: ['AliceWorld'] });
        assert.equal(loaded.entries.length, 2);
        assert.equal(loaded.rulesText, '每轮最多变动 ±5');

        const block = formatVariableStateBlock({
            schemaEntries: loaded.entries,
            rulesText: loaded.rulesText,
            snapshotVars: { 'Alice.好感度': 25 },
            chatMetadata: { variables: { 临时标记: 'yes' } },
            globalVars: { 通关次数: 3, 其他插件垃圾变量: 'secret_noise' },
        });
        assert.match(block, /"Alice.好感度": 25/);
        assert.match(block, /"local:临时标记": "yes"/);
        assert.match(block, /"global:通关次数": 3/);
        assert.doesNotMatch(block, /其他插件垃圾变量/);
        assert.match(block, /每轮最多变动 ±5/);
    });
});
