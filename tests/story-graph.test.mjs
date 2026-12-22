import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
    STORY_NODE_KINDS,
    normalizeStoryGraph,
    validateStoryGraph,
    autoLayoutStoryGraph,
    isValidStoryTransition,
    findAutoTriggerEdge,
    resolveActiveStoryNode,
    buildStoryGraphPromptItems,
    getScopedStoryGraph,
    setScopedStoryGraph,
} from '../core/story-graph.js';
import { CUE_TYPE } from '../core/constants.js';
import { BUILTIN_DIRECTIVE_REGISTRY, DEFAULT_ENABLED_DIRECTIVES } from '../core/directive-registry.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import { createEmptySnapshot, computeSnapshotFromCues } from '../core/state-snapshot.js';
import { extractBranchNodeCue } from '../engine/takeover-prefetcher.js';
import { applyStgePatchToSettings } from '../core/proxy-sync.js';
import { buildUpsertedStoryGraph } from '../../../../../../plugins/stge-proxy/lib/stge-directives.mjs';

function makeSampleGraph() {
    return normalizeStoryGraph({
        enabled: true,
        startNodeId: 'act1_intro',
        globalModules: [
            {
                id: 'g_tone',
                name: '全篇文风与基调',
                enabled: true,
                position: 'system_top',
                depth: 0,
                role: 'system',
                content: '全篇保持悬疑克制的视觉小说文风。',
            },
            {
                id: 'g_disabled',
                name: '禁用测试模块',
                enabled: false,
                position: 'before_chat',
                depth: 0,
                role: 'system',
                content: 'SHOULD_NOT_APPEAR_GLOBAL',
            },
        ],
        exitPromptConfig: {
            enabled: true,
            position: 'in_chat',
            depth: 0,
            role: 'system',
        },
        nodes: [
            {
                id: 'act1_intro',
                title: '序幕：雨夜咖啡馆',
                kind: 'start',
                maxTurns: 3,
                modules: [
                    {
                        id: 'm1',
                        name: '本幕剧本',
                        enabled: true,
                        position: 'in_chat',
                        depth: 2,
                        role: 'system',
                        content: 'ACT1_SCRIPT_CONTENT: 侦探在雨夜咖啡馆收到匿名信。',
                    },
                    {
                        id: 'm2',
                        name: '演出节奏',
                        enabled: true,
                        position: 'in_chat',
                        depth: 1,
                        role: 'user',
                        content: 'ACT1_PACING_CONTENT: 控制悬念，不要过早揭示凶手。',
                    },
                ],
            },
            {
                id: 'act2_cafe',
                title: '第二幕：质询店主',
                kind: 'branch',
                modules: [
                    {
                        id: 'm_cafe',
                        name: '店主秘密',
                        enabled: true,
                        position: 'before_chat',
                        depth: 0,
                        role: 'system',
                        content: 'ACT2_CAFE_SECRET_SPOILER: 店主其实目击了案发经过。',
                    },
                ],
            },
            {
                id: 'act2_alley',
                title: '第二幕：追查雨巷',
                kind: 'normal',
                modules: [
                    {
                        id: 'm_alley',
                        name: '雨巷线索',
                        enabled: true,
                        position: 'in_chat',
                        depth: 1,
                        role: 'system',
                        content: 'ACT2_ALLEY_CLUE: 垃圾桶后藏着带血的手套。',
                    },
                ],
            },
            {
                id: 'ending_true',
                title: '真结局：雨停之后',
                kind: 'ending',
                modules: [
                    {
                        id: 'm_end',
                        name: '真结局演出',
                        enabled: true,
                        position: 'in_chat',
                        depth: 1,
                        role: 'system',
                        content: 'TRUE_ENDING_CONTENT: 案件真相大白，调用 @ending(true, 雨停之后)。',
                    },
                ],
            },
        ],
        edges: [
            { id: 'e1', from: 'act1_intro', to: 'act2_cafe', label: '留下来盘问店主', condition: '玩家决定留在咖啡馆质询店主' },
            { id: 'e2', from: 'act1_intro', to: 'act2_alley', label: '冲进雨巷追人', condition: '玩家决定冲出咖啡馆追查黑影' },
            { id: 'e3', from: 'act2_cafe', to: 'ending_true', label: '揭穿真相', condition: '掌握关键证词并指认凶手' },
            { id: 'e4', from: 'act2_alley', to: 'ending_true', label: '带回证物', condition: '拿到手套并锁定真凶' },
        ],
    });
}

describe('core/story-graph', () => {
    it('normalizes, validates, and auto-layouts story graphs cleanly', () => {
        assert.deepEqual(STORY_NODE_KINDS, ['start', 'normal', 'branch', 'ending']);
        const g = makeSampleGraph();
        const check = validateStoryGraph(g);
        assert.equal(check.ok, true);
        assert.equal(check.errors.length, 0);
        assert.equal(check.warnings.length, 0);

        const laidOut = autoLayoutStoryGraph(g, { force: true });
        const nStart = laidOut.nodes.find((n) => n.id === 'act1_intro');
        const nCafe = laidOut.nodes.find((n) => n.id === 'act2_cafe');
        const nEnd = laidOut.nodes.find((n) => n.id === 'ending_true');
        assert.ok(nStart.x < nCafe.x, 'layer 1 should be to the right of layer 0');
        assert.ok(nCafe.x < nEnd.x, 'layer 2 should be to the right of layer 1');

        // Broken graph reports errors & warnings
        const bad = normalizeStoryGraph({
            enabled: true,
            startNodeId: 'act1_intro',
            nodes: [
                { id: 'act1_intro', title: '起点', kind: 'start', modules: [] },
                { id: 'orphan', title: '孤岛', kind: 'normal', modules: [] },
            ],
            edges: [],
        });
        const badCheck = validateStoryGraph(bad);
        assert.equal(badCheck.ok, true);
        assert.ok(badCheck.warnings.some((w) => w.includes('orphan')));
        assert.ok(badCheck.warnings.some((w) => w.includes('act1_intro')));
    });

    it('registers @node directive and parses @node cleanly', () => {
        const nodeDir = BUILTIN_DIRECTIVE_REGISTRY.find((d) => d.name === 'node');
        assert.ok(nodeDir, '@node should be registered in BUILTIN_DIRECTIVE_REGISTRY');
        assert.equal(nodeDir.category, 'flow');
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.node, false);

        const script = `<vn_script>
@node(act2_cafe)
@node(id=act2_alley)
@node(target="ending_true")
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0);
        const nodeCues = cues.filter((c) => c.type === CUE_TYPE.NODE);
        assert.deepEqual(
            nodeCues.map((c) => c.nodeId),
            ['act2_cafe', 'act2_alley', 'ending_true'],
        );
    });

    it('enforces valid edges, single transition per floor, and turn counting in state-snapshot', () => {
        const graph = makeSampleGraph();
        const base = createEmptySnapshot();

        // 1. Floor without @node stays on startNodeId and increments turns
        const s1 = computeSnapshotFromCues(
            base,
            parseScriptWithErrors('<vn_script>\n旁白测试。\n</vn_script>').cues,
            { storyGraph: graph },
        );
        assert.equal(s1.storyNodeId, 'act1_intro');
        assert.equal(s1.storyNodeTurns, 1);
        assert.deepEqual(s1.visitedNodeIds, ['act1_intro']);

        // 2. Illegal jump (act1_intro -> ending_true) is blocked
        const sBlocked = computeSnapshotFromCues(
            s1,
            parseScriptWithErrors('<vn_script>\n@node(ending_true)\n</vn_script>').cues,
            { storyGraph: graph },
        );
        assert.equal(sBlocked.storyNodeId, 'act1_intro');
        assert.equal(sBlocked.storyNodeTurns, 2);

        // 3. Valid transition + second @node in same floor: only first executes
        const s2 = computeSnapshotFromCues(
            sBlocked,
            parseScriptWithErrors('<vn_script>\n@node(act2_cafe)\n@node(ending_true)\n</vn_script>').cues,
            { storyGraph: graph },
        );
        assert.equal(s2.storyNodeId, 'act2_cafe');
        assert.equal(s2.storyNodeTurns, 0);
        assert.deepEqual(s2.visitedNodeIds, ['act1_intro', 'act2_cafe']);

        // 4. Next floor can now transition act2_cafe -> ending_true
        assert.equal(isValidStoryTransition(graph, 'act2_cafe', 'ending_true'), true);
        const s3 = computeSnapshotFromCues(
            s2,
            parseScriptWithErrors('<vn_script>\n@node(ending_true)\n</vn_script>').cues,
            { storyGraph: graph },
        );
        assert.equal(s3.storyNodeId, 'ending_true');
        assert.deepEqual(s3.visitedNodeIds, ['act1_intro', 'act2_cafe', 'ending_true']);
    });

    it('isolates active node modules, injects exit signposts, and respects maxTurns and overrideNodeId', () => {
        const graph = makeSampleGraph();

        // At act1_intro, turns = 3 (hits maxTurns = 3)
        const res1 = buildStoryGraphPromptItems({
            graph,
            snapshot: { storyNodeId: 'act1_intro', storyNodeTurns: 3, visitedNodeIds: ['act1_intro'] },
        });
        assert.equal(res1.activeNode.id, 'act1_intro');
        const allText1 = res1.items.map((it) => it.content).join('\n');

        // Global enabled + act1 modules + exit signpost included
        assert.ok(allText1.includes('全篇保持悬疑克制的视觉小说文风'));
        assert.ok(allText1.includes('ACT1_SCRIPT_CONTENT'));
        assert.ok(allText1.includes('ACT1_PACING_CONTENT'));
        assert.ok(allText1.includes('目标 act2_cafe'));
        assert.ok(allText1.includes('目标 act2_alley'));
        assert.ok(allText1.includes('@choice(A: 选项文案 -> 目标节点ID'));
        assert.ok(allText1.includes('@node(目标节点ID)'));
        assert.ok(allText1.includes('【节奏收束提醒】'));

        // Physical isolation: disabled global & future nodes NEVER leak
        assert.ok(!allText1.includes('SHOULD_NOT_APPEAR_GLOBAL'));
        assert.ok(!allText1.includes('ACT2_CAFE_SECRET_SPOILER'));
        assert.ok(!allText1.includes('ACT2_ALLEY_CLUE'));
        assert.ok(!allText1.includes('TRUE_ENDING_CONTENT'));

        // Module positions and roles are preserved individually
        const globalItem = res1.items.find((it) => it.source === 'global');
        const mod2Item = res1.items.find((it) => it.key === 'node:act1_intro:m2');
        const exitItem = res1.items.find((it) => it.source === 'exit');
        assert.equal(globalItem.position, 'system_top');
        assert.equal(mod2Item.position, 'in_chat');
        assert.equal(mod2Item.depth, 1);
        assert.equal(mod2Item.role, 'user');
        assert.equal(exitItem.position, 'in_chat');
        assert.equal(exitItem.depth, 0);

        // Prefetch overrideNodeId switches immediately to act2_cafe
        const resOverride = buildStoryGraphPromptItems({
            graph,
            snapshot: { storyNodeId: 'act1_intro', storyNodeTurns: 1, visitedNodeIds: ['act1_intro'] },
            overrideNodeId: 'act2_cafe',
        });
        assert.equal(resOverride.activeNode.id, 'act2_cafe');
        const allText2 = resOverride.items.map((it) => it.content).join('\n');
        assert.ok(allText2.includes('ACT2_CAFE_SECRET_SPOILER'));
        assert.ok(!allText2.includes('ACT1_SCRIPT_CONTENT'));
        assert.ok(allText2.includes('目标 ending_true'));
    });

    it('extracts @node cue only from the picked @branch in takeover-prefetcher', () => {
        const script = `<vn_script>
@choice(A: 质询店主, B: 追进雨巷)
@branch(A)
你决定留下来。
@node(act2_cafe)
@endbranch
@branch(B)
你冲进雨夜。
@node(act2_alley)
@endbranch
</vn_script>`;
        const { cues } = parseScriptWithErrors(script);
        assert.equal(extractBranchNodeCue(cues, 'A: 质询店主')?.nodeId, 'act2_cafe');
        assert.equal(extractBranchNodeCue(cues, 'B')?.nodeId, 'act2_alley');
        assert.equal(extractBranchNodeCue(cues, 'C: 不存在'), null);
    });

    it('stores scoped storyGraph via getScopedStoryGraph/setScopedStoryGraph and applyStgePatchToSettings', () => {
        const settings = { scopedConfigs: {} };
        const ctx = { groupId: 'grp_test_1' };
        const graph = makeSampleGraph();

        setScopedStoryGraph(settings, ctx, graph);
        const readBack = getScopedStoryGraph(settings, ctx);
        assert.equal(readBack.startNodeId, 'act1_intro');
        assert.equal(readBack.nodes.length, 4);

        const patchRes = applyStgePatchToSettings(settings, {
            scope: 'char:heroine.png',
            storyGraph: graph,
        });
        assert.equal(patchRes.changed, true);
        assert.equal(patchRes.storyGraphUpdated, 1);
        assert.equal(settings.scopedConfigs['char:heroine.png'].storyGraph.nodes.length, 4);
    });

    it('supports full and incremental storyGraph upsert in stge-proxy helper', async () => {
        const fullRes = await buildUpsertedStoryGraph('char:__unit_test_nonexistent__.png', {
            storyGraph: makeSampleGraph(),
        });
        assert.equal(fullRes.ok, true);
        assert.equal(fullRes.storyGraph.nodes.length, 4);
        assert.equal(fullRes.storyGraph.edges.length, 4);

        const incRes = await buildUpsertedStoryGraph('char:__unit_test_nonexistent__.png', {
            enabled: true,
            startNodeId: 's0',
            upsertNodes: [
                { id: 's0', title: '开篇', kind: 'start', modules: [{ name: '剧本', content: '测试内容' }] },
                { id: 'e0', title: '尾声', kind: 'ending', modules: [] },
            ],
            upsertEdges: [
                { from: 's0', to: 'e0', label: '收束', condition: '完成开篇' },
            ],
        });
        assert.equal(incRes.ok, true);
        assert.equal(incRes.storyGraph.nodes.length, 2);
        assert.equal(incRes.storyGraph.edges.length, 1);
        const resolved = resolveActiveStoryNode(incRes.storyGraph, null);
        assert.equal(resolved.node.id, 's0');
    });

    it('parses @choice(... -> nodeId) cleanly without leaking arrows/IDs into label and resolves via extractBranchNodeCue', () => {
        const script = `<vn_script>
@show_if(1, 女主.好感 >= 60)
@choice(A: 牵起她的手 -> act2_cafe, B: 独自冲进雨巷 → act2_alley, C: 原地等待)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0);
        const choiceCue = cues.find((c) => c.type === CUE_TYPE.CHOICE);
        assert.ok(choiceCue);
        assert.equal(choiceCue.options.length, 3);
        assert.equal(choiceCue.options[0].key, 'A');
        assert.equal(choiceCue.options[0].label, '牵起她的手');
        assert.equal(choiceCue.options[0].raw, 'A: 牵起她的手');
        assert.equal(choiceCue.options[0].nodeTarget, 'act2_cafe');

        assert.equal(choiceCue.options[1].key, 'B');
        assert.equal(choiceCue.options[1].label, '独自冲进雨巷');
        assert.equal(choiceCue.options[1].nodeTarget, 'act2_alley');

        assert.equal(choiceCue.options[2].key, 'C');
        assert.equal(choiceCue.options[2].label, '原地等待');
        assert.equal(choiceCue.options[2].nodeTarget, undefined);

        // extractBranchNodeCue picks direct @choice nodeTarget even without @branch
        assert.equal(extractBranchNodeCue(cues, 'A: 牵起她的手')?.nodeId, 'act2_cafe');
        assert.equal(extractBranchNodeCue(cues, 'B')?.nodeId, 'act2_alley');
        assert.equal(extractBranchNodeCue(cues, 'C: 原地等待'), null);
    });

    it('enforces varExpr gating, anti-deadlock exit prompts, and maxTurns deadlock validation warnings', () => {
        const graph = normalizeStoryGraph({
            enabled: true,
            startNodeId: 'act1',
            nodes: [
                { id: 'act1', title: '第一幕', kind: 'start', maxTurns: 3, modules: [] },
                { id: 'route_love', title: '恋爱线', kind: 'normal', modules: [] },
                { id: 'route_bad', title: '失落线', kind: 'ending', modules: [] },
            ],
            edges: [
                { id: 'e_love', from: 'act1', to: 'route_love', label: '表白', varExpr: '女主.好感 >= 60', condition: '好感达标' },
                { id: 'e_bad', from: 'act1', to: 'route_bad', label: '错过', varExpr: 'turns >= 5', condition: '拖太久' },
            ],
        });

        // Static validation warns that maxTurns=3 has all outgoing edges variable-gated (potential deadlock)
        const check = validateStoryGraph(graph);
        assert.equal(check.ok, true);
        assert.ok(check.warnings.some((w) => w.includes('变量门槛') && w.includes('卡死')));

        const lowVars = { 女主: { 好感: 30 } };
        const highVars = { 女主: { 好感: 75 } };
        const resolveLow = (p) => (p === '女主.好感' ? lowVars.女主.好感 : undefined);
        const resolveHigh = (p) => (p === '女主.好感' ? highVars.女主.好感 : undefined);

        // Locked at low affection & turns=1
        assert.equal(isValidStoryTransition(graph, 'act1', 'route_love', { resolveVar: resolveLow, turns: 1 }), false);
        assert.equal(isValidStoryTransition(graph, 'act1', 'route_love', { resolveVar: resolveHigh, turns: 1 }), true);
        assert.equal(isValidStoryTransition(graph, 'act1', 'route_bad', { resolveVar: resolveLow, turns: 5 }), true);

        // When all edges are locked, exit prompt hides locked edges and injects anti-deadlock hint
        const resLocked = buildStoryGraphPromptItems({
            graph,
            snapshot: { storyNodeId: 'act1', storyNodeTurns: 1, visitedNodeIds: ['act1'] },
            resolveVar: resolveLow,
        });
        const exitLocked = resLocked.items.find((it) => it.source === 'exit')?.content || '';
        assert.ok(!exitLocked.includes('目标 route_love'));
        assert.ok(exitLocked.includes('受变量条件锁定'));

        // When unlocked, exit prompt shows target node & @choice -> guidance
        const resUnlocked = buildStoryGraphPromptItems({
            graph,
            snapshot: { storyNodeId: 'act1', storyNodeTurns: 1, visitedNodeIds: ['act1'] },
            resolveVar: resolveHigh,
        });
        const exitUnlocked = resUnlocked.items.find((it) => it.source === 'exit')?.content || '';
        assert.ok(exitUnlocked.includes('目标 route_love'));
        assert.ok(exitUnlocked.includes('-> 目标节点ID'));
    });

    it('auto-triggers highest-priority matching edge in findAutoTriggerEdge and computeSnapshotFromCues', () => {
        const graph = normalizeStoryGraph({
            enabled: true,
            startNodeId: 'hub',
            nodes: [
                { id: 'hub', title: '日常阶段', kind: 'start', modules: [] },
                { id: 'secret_end', title: '隐藏线', kind: 'ending', modules: [] },
                { id: 'normal_end', title: '普通线', kind: 'ending', modules: [] },
                { id: 'other_end', title: '空条件测试线', kind: 'ending', modules: [] },
            ],
            edges: [
                { id: 'e_norm', from: 'hub', to: 'normal_end', varExpr: 'turns >= 2', autoTrigger: true, priority: 1 },
                { id: 'e_sec', from: 'hub', to: 'secret_end', varExpr: '女主.好感 >= 80 && turns >= 2', autoTrigger: true, priority: 10 },
                { id: 'e_bad_auto', from: 'hub', to: 'other_end', autoTrigger: true, varExpr: '' },
            ],
        });

        // Validation warns when autoTrigger is set without varExpr
        const check = validateStoryGraph(graph);
        assert.ok(check.warnings.some((w) => w.includes('自动切幕') && w.includes('变量条件表达式')));

        const vars = { 女主: { 好感: 85 } };
        const resolveVar = (p) => (p === '女主.好感' ? vars.女主.好感 : undefined);

        // At turns=1 neither matches
        assert.equal(findAutoTriggerEdge(graph, 'hub', { resolveVar, turns: 1 }), null);
        // At turns=2 both match, higher priority (10 > 1) wins
        const hit = findAutoTriggerEdge(graph, 'hub', { resolveVar, turns: 2 });
        assert.equal(hit?.to, 'secret_end');

        // computeSnapshotFromCues auto-transitions at floor end without any @node cue
        const prev = { ...createEmptySnapshot(), storyNodeId: 'hub', storyNodeTurns: 1, visitedNodeIds: ['hub'] };
        const nextSnap = computeSnapshotFromCues(
            prev,
            parseScriptWithErrors('<vn_script>\n普通对话。\n</vn_script>').cues,
            { storyGraph: graph, resolveVar },
        );
        assert.equal(nextSnap.storyNodeId, 'secret_end');
        assert.equal(nextSnap.storyNodeTurns, 0);
        assert.deepEqual(nextSnap.visitedNodeIds, ['hub', 'secret_end']);
    });
});
