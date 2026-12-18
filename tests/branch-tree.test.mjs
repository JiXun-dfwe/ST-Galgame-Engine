import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildBranchTree, computeTreeLayout, extractCleanPreview } from '../core/branch-tree.js';

describe('core/branch-tree', () => {
    it('strips vn_script and @directives in extractCleanPreview', () => {
        const preview = extractCleanPreview('<vn_script>\n@bg(天台)\n爱丽丝：「别过来！」\n</vn_script>');
        assert.equal(preview, '爱丽丝：「别过来！」');
    });

    it('merges shared prefix across branches, collapses story mode, and adds unexplored choice nodes', () => {
        const shared0 = { is_user: false, name: 'Alice', mes: '<vn_script>\n@bg(教室)\n序章开始\n</vn_script>' };
        const shared1 = { is_user: false, name: 'Alice', mes: '<vn_script>\n中间过场\n</vn_script>' };
        const choice2 = {
            is_user: false,
            name: 'Alice',
            mes: '<vn_script>\n@choice(跳下天台, 抓住栏杆, anchor=天台抉择)\n</vn_script>',
            extra: { galgameSnapshot: { bg: { tag: '天台' }, vars: { HP: 100 } } },
        };
        const branchA3 = { is_user: true, name: 'You', mes: '跳下天台' };
        const branchA4 = { is_user: false, name: 'Alice', mes: '坠落结局' };

        const chats = [
            {
                chatName: 'Main',
                messages: [shared0, shared1, choice2, branchA3, branchA4],
                metadata: { stgeAnchors: { 天台抉择: { mesId: 2, options: ['跳下天台', '抓住栏杆'], chosen: ['跳下天台'] } } },
            },
        ];

        const storyRoot = buildBranchTree({ chats, currentChatName: 'Main', currentMesId: 4, mode: 'story' });
        const hLayout = computeTreeLayout(storyRoot, { direction: 'horizontal' });
        assert.equal(hLayout.direction, 'horizontal');
        // shared1 should be collapsed into edge to choice2
        const anchorNode = hLayout.nodes.find(n => n.kind === 'anchor' && n.anchor === '天台抉择');
        assert.ok(anchorNode);
        assert.equal(anchorNode.collapsedCount, 1);
        // Unexplored placeholder for 抓住栏杆 should exist
        const unexp = hLayout.nodes.find(n => n.kind === 'unexplored' && n.optionLabel === '抓住栏杆');
        assert.ok(unexp);
        assert.ok(hLayout.edges.some(e => e.to === unexp.id && e.dashed === true));

        // Vertical layout places deeper nodes further down on Y axis
        const vLayout = computeTreeLayout(storyRoot, { direction: 'vertical' });
        assert.equal(vLayout.direction, 'vertical');
        const vAnchor = vLayout.nodes.find(n => n.kind === 'anchor' && n.anchor === '天台抉择');
        const vRoot = vLayout.nodes.find(n => n.depth === 0);
        assert.ok(vAnchor.y > vRoot.y);
    });

    it('generates readable displayTitle without anchor and tracks originChoice', () => {
        const root = buildBranchTree({
            chats: [
                {
                    chatName: 'main',
                    messages: [
                        { is_user: false, name: '千夏', mes: '开场白。' },
                        { is_user: false, name: '千夏', mes: '天台风好大。\n@choice(答应她, 拒绝她)' },
                        { is_user: true, name: '玩家', mes: '答应她' },
                    ],
                    metadata: {},
                },
            ],
            currentChatName: 'main',
            currentMesId: 2,
            mode: 'full',
        });
        const layout = computeTreeLayout(root, { direction: 'horizontal' });
        const choiceNode = layout.nodes.find(n => n.mesId === 1 && n.kind === 'choice');
        const childNode = layout.nodes.find(n => n.mesId === 2);
        assert.ok(choiceNode);
        assert.equal(choiceNode.displayTitle, '答应她 (2选)');
        assert.ok(childNode?.originChoice);
        assert.equal(childNode.originChoice.option, '答应她');
        assert.equal(childNode.originChoice.fromMesId, 1);
    });

    it('supports per-route full floor expansion, bg location title, and bgmTag extraction', () => {
        const chats = [
            {
                chatName: 'RouteA',
                messages: [
                    { is_user: false, name: '千夏', mes: '开场', extra: { galgameSnapshot: { bg: { tag: '旧校舍走廊' }, bgm: { tag: 'daily_calm' } } } },
                    { is_user: false, name: '千夏', mes: '过场一', extra: { galgameSnapshot: { bg: { tag: '天台' }, bgm: { tag: 'rooftop_wind' } } } },
                    { is_user: false, name: '千夏', mes: '终点A', extra: { galgameSnapshot: { bg: { tag: '夕阳车站' } } } },
                ],
                metadata: {},
            },
        ];
        const collapsed = computeTreeLayout(buildBranchTree({ chats, currentChatName: 'RouteA', currentMesId: 2, mode: 'story' }));
        assert.equal(collapsed.nodes.find(n => n.mesId === 1), undefined);
        const expanded = computeTreeLayout(buildBranchTree({ chats, currentChatName: 'RouteA', currentMesId: 2, mode: 'story', expandedChats: ['RouteA'] }));
        const mid = expanded.nodes.find(n => n.mesId === 1);
        assert.ok(mid);
        assert.equal(mid.displayTitle, '#1 天台');
        assert.equal(mid.bgmTag, 'rooftop_wind');
    });

    it('highlights only the active middle floor while distinguishing passed vs ahead route edges', () => {
        const chats = [
            {
                chatName: 'RouteA',
                messages: [
                    { is_user: false, name: '千夏', mes: '开场', extra: { galgameSnapshot: { bg: { tag: '教室' } } } },
                    { is_user: false, name: '千夏', mes: '中段', extra: { galgameSnapshot: { bg: { tag: '天台' } } } },
                    { is_user: false, name: '千夏', mes: '后续', extra: { galgameSnapshot: { bg: { tag: '车站' } } } },
                ],
                metadata: {},
            },
            {
                chatName: 'RouteB',
                messages: [
                    { is_user: false, name: '千夏', mes: '开场', extra: { galgameSnapshot: { bg: { tag: '教室' } } } },
                    { is_user: false, name: '千夏', mes: '另一支线', extra: { galgameSnapshot: { bg: { tag: '校门' } } } },
                ],
                metadata: {},
            },
        ];
        const layout = computeTreeLayout(buildBranchTree({ chats, currentChatName: 'RouteA', currentMesId: 1, mode: 'story' }));
        const currentNodes = layout.nodes.filter(n => n.isCurrent);
        assert.equal(currentNodes.length, 1);
        assert.equal(currentNodes[0].mesId, 1);
        const byId = new Map(layout.nodes.map(n => [n.id, n]));
        const edgeTo = (mesId, chat) => layout.edges.find(e => {
            const t = byId.get(e.to);
            return t && t.mesId === mesId && (t.chatNames || []).includes(chat);
        });
        const e0 = edgeTo(0, 'RouteA');
        const e1 = edgeTo(1, 'RouteA');
        const e2 = edgeTo(2, 'RouteA');
        const eB = edgeTo(1, 'RouteB');
        assert.equal(e0.isCurrentPath, true);
        assert.equal(e0.isCurrentAhead, false);
        assert.equal(e1.isCurrentPath, true);
        assert.equal(e1.isCurrentAhead, false);
        assert.equal(e2.isCurrentPath, true);
        assert.equal(e2.isCurrentAhead, true);
        assert.equal(eB.isCurrentPath, false);
        assert.equal(eB.isCurrentAhead, false);
    });
});
