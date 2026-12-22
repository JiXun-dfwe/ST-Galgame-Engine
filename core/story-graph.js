import { evaluateCondition } from './condition-eval.js';
import { DEFAULT_STORY_EXIT_PROMPT_TEMPLATE } from './constants.js';

export const STORY_NODE_KINDS = Object.freeze(['start', 'normal', 'branch', 'ending']);

const STORY_INJECT_POSITIONS = Object.freeze(['system_top', 'before_chat', 'in_chat']);
const STORY_INJECT_ROLES = Object.freeze(['system', 'user', 'assistant']);

export const DEFAULT_EXIT_PROMPT_CONFIG = Object.freeze({
    enabled: true,
    position: 'in_chat',
    depth: 0,
    role: 'system',
});

export const STORY_MODULE_PRESETS = Object.freeze([
    Object.freeze({
        name: '本幕剧本与剧情逻辑',
        position: 'in_chat',
        depth: 2,
        role: 'system',
        content: '【本幕目标】\n- 推进事件：\n- 核心冲突：\n- 信息投放：',
    }),
    Object.freeze({
        name: '本幕文风与节奏覆写',
        position: 'in_chat',
        depth: 2,
        role: 'system',
        content: '【本幕基调】本幕叙事氛围与节奏优先于全局日常基调：\n- 氛围情绪：\n- 节奏控制：',
    }),
    Object.freeze({
        name: '本幕角色状态与潜台词',
        position: 'in_chat',
        depth: 1,
        role: 'system',
        content: '【角色当前心态与防线】\n- 表面态度：\n- 内心隐藏/潜台词：',
    }),
    Object.freeze({
        name: '硬红线与收束约束',
        position: 'in_chat',
        depth: 0,
        role: 'system',
        content: '【本幕红线】以下内容在本幕绝对不可提前揭晓或强行和解：\n- ',
    }),
]);

export function normalizeStoryPosition(raw, fallback = 'in_chat') {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'system_top' || s === 'top' || s === 'system') return 'system_top';
    if (s === 'before_chat' || s === 'before_prompt' || s === 'before') return 'before_chat';
    if (s === 'in_chat' || s === 'chat' || s === 'depth') return 'in_chat';
    return STORY_INJECT_POSITIONS.includes(fallback) ? fallback : 'in_chat';
}

export function normalizeStoryRole(raw, fallback = 'system') {
    const s = String(raw || '').trim().toLowerCase();
    if (s === 'user' || s === 'assistant' || s === 'system') return s;
    return STORY_INJECT_ROLES.includes(fallback) ? fallback : 'system';
}

export function normalizeStoryDepth(raw, fallback = 1) {
    const n = Number(raw);
    if (!Number.isFinite(n)) return Math.max(0, Math.min(99, Math.floor(Number(fallback) || 0)));
    return Math.max(0, Math.min(99, Math.floor(n)));
}

function normalizeStoryKind(raw, fallback = 'normal') {
    const s = String(raw || '').trim().toLowerCase();
    if (STORY_NODE_KINDS.includes(s)) return s;
    return STORY_NODE_KINDS.includes(fallback) ? fallback : 'normal';
}

export function sanitizeStoryId(raw, fallback = '') {
    const cleaned = String(raw ?? '')
        .trim()
        .replace(/[\r\n\t,()（）[\]{}]/g, '')
        .replace(/\s+/g, '_')
        .slice(0, 64);
    return cleaned || String(fallback || '').trim();
}

export function normalizeStoryModule(raw = {}, idx = 0) {
    const obj = (raw && typeof raw === 'object') ? raw : {};
    const id = sanitizeStoryId(obj.id, `mod_${idx + 1}`);
    const name = String(obj.name ?? '').trim() || `注入模块 ${idx + 1}`;
    return {
        id,
        name,
        enabled: obj.enabled !== false,
        position: normalizeStoryPosition(obj.position, 'in_chat'),
        depth: normalizeStoryDepth(obj.depth, 1),
        role: normalizeStoryRole(obj.role, 'system'),
        content: String(obj.content ?? ''),
    };
}

export function normalizeStoryNode(raw = {}, idx = 0) {
    const obj = (raw && typeof raw === 'object') ? raw : {};
    const id = sanitizeStoryId(obj.id, `node_${idx + 1}`);
    const title = String(obj.title ?? '').trim() || id;
    const kind = normalizeStoryKind(obj.kind, idx === 0 ? 'start' : 'normal');
    const maxTurnsNum = Number(obj.maxTurns ?? 0);
    const maxTurns = Number.isFinite(maxTurnsNum) && maxTurnsNum > 0 ? Math.min(99, Math.floor(maxTurnsNum)) : 0;

    let rawModules = Array.isArray(obj.modules) ? obj.modules : [];
    // Legacy single-prompt shorthand support
    if (rawModules.length === 0 && typeof obj.prompt === 'string' && obj.prompt.trim()) {
        rawModules = [{
            id: 'mod_1',
            name: '本幕导演指示',
            enabled: true,
            position: obj.position || 'in_chat',
            depth: obj.depth ?? 1,
            role: obj.role || 'system',
            content: obj.prompt,
        }];
    }
    const seenModIds = new Set();
    const modules = rawModules.map((m, mi) => {
        const norm = normalizeStoryModule(m, mi);
        let uniq = norm.id;
        let suffix = 2;
        while (seenModIds.has(uniq)) {
            uniq = `${norm.id}_${suffix++}`;
        }
        seenModIds.add(uniq);
        norm.id = uniq;
        return norm;
    });

    const hasX = obj.x !== undefined && obj.x !== null && Number.isFinite(Number(obj.x));
    const hasY = obj.y !== undefined && obj.y !== null && Number.isFinite(Number(obj.y));
    return {
        id,
        title,
        kind,
        maxTurns,
        modules,
        x: hasX ? Math.round(Number(obj.x)) : null,
        y: hasY ? Math.round(Number(obj.y)) : null,
    };
}

export function normalizeStoryEdge(raw = {}, idx = 0) {
    const obj = (raw && typeof raw === 'object') ? raw : {};
    const from = sanitizeStoryId(obj.from, '');
    const to = sanitizeStoryId(obj.to, '');
    const id = sanitizeStoryId(obj.id, `edge_${idx + 1}`);
    const prioRaw = Number(obj.priority);
    return {
        id,
        from,
        to,
        label: String(obj.label ?? '').trim(),
        conditionHint: String(obj.conditionHint ?? obj.condition ?? '').trim(),
        varExpr: String(obj.varExpr ?? obj.when ?? '').trim(),
        autoTrigger: Boolean(obj.autoTrigger),
        priority: Number.isFinite(prioRaw) ? Math.round(prioRaw) : 0,
    };
}

export function createEmptyStoryGraph(partial = {}) {
    return normalizeStoryGraph({
        version: 1,
        enabled: true,
        title: '',
        startNodeId: '',
        globalModules: [],
        exitPromptConfig: { ...DEFAULT_EXIT_PROMPT_CONFIG },
        nodes: [],
        edges: [],
        ...partial,
    });
}

export function normalizeStoryGraph(raw) {
    const obj = (raw && typeof raw === 'object') ? raw : {};
    const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
    const seenNodeIds = new Set();
    const nodes = [];
    for (let i = 0; i < rawNodes.length; i++) {
        const n = normalizeStoryNode(rawNodes[i], i);
        if (!n.id) continue;
        let uniq = n.id;
        let suffix = 2;
        while (seenNodeIds.has(uniq)) {
            uniq = `${n.id}_${suffix++}`;
        }
        seenNodeIds.add(uniq);
        n.id = uniq;
        nodes.push(n);
    }

    const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
    const seenEdgeIds = new Set();
    const seenPairs = new Set();
    const edges = [];
    for (let i = 0; i < rawEdges.length; i++) {
        const e = normalizeStoryEdge(rawEdges[i], i);
        if (!e.from || !e.to || e.from === e.to) continue;
        const pairKey = `${e.from}=>${e.to}`;
        if (seenPairs.has(pairKey)) continue;
        seenPairs.add(pairKey);
        let uniq = e.id;
        let suffix = 2;
        while (seenEdgeIds.has(uniq)) {
            uniq = `${e.id}_${suffix++}`;
        }
        seenEdgeIds.add(uniq);
        e.id = uniq;
        edges.push(e);
    }

    let rawGlobals = Array.isArray(obj.globalModules) ? obj.globalModules : [];
    if (rawGlobals.length === 0 && typeof obj.globalPrompt === 'string' && obj.globalPrompt.trim()) {
        rawGlobals = [{
            id: 'global_1',
            name: '作品全局基调',
            enabled: true,
            position: 'before_chat',
            depth: 4,
            role: 'system',
            content: obj.globalPrompt,
        }];
    }
    const seenGlobalIds = new Set();
    const globalModules = rawGlobals.map((m, mi) => {
        const norm = normalizeStoryModule(m, mi);
        let uniq = norm.id;
        let suffix = 2;
        while (seenGlobalIds.has(uniq)) {
            uniq = `${norm.id}_${suffix++}`;
        }
        seenGlobalIds.add(uniq);
        norm.id = uniq;
        return norm;
    });

    const rawExit = (obj.exitPromptConfig && typeof obj.exitPromptConfig === 'object') ? obj.exitPromptConfig : {};
    const exitPromptConfig = {
        enabled: rawExit.enabled !== false,
        position: normalizeStoryPosition(rawExit.position, DEFAULT_EXIT_PROMPT_CONFIG.position),
        depth: normalizeStoryDepth(rawExit.depth, DEFAULT_EXIT_PROMPT_CONFIG.depth),
        role: normalizeStoryRole(rawExit.role, DEFAULT_EXIT_PROMPT_CONFIG.role),
    };

    let startNodeId = sanitizeStoryId(obj.startNodeId, '');
    if (startNodeId && !seenNodeIds.has(startNodeId)) {
        // Keep invalid startNodeId if explicitly set so validateStoryGraph can flag it, unless empty
    }
    if (!startNodeId && nodes.length > 0) {
        const startKindNode = nodes.find(n => n.kind === 'start');
        startNodeId = (startKindNode || nodes[0]).id;
    }

    return {
        version: 1,
        enabled: obj.enabled !== false,
        title: String(obj.title ?? '').trim(),
        startNodeId,
        globalModules,
        exitPromptConfig,
        nodes,
        edges,
    };
}

export function isStoryGraphActive(graph) {
    return Boolean(graph && typeof graph === 'object' && graph.enabled !== false && Array.isArray(graph.nodes) && graph.nodes.length > 0);
}

function getStoryGraphScopeKey(ctx) {
    if (ctx?.groupId) return `group:${String(ctx.groupId)}`;
    const ch = (ctx?.characterId !== undefined && Array.isArray(ctx?.characters))
        ? ctx.characters[ctx.characterId]
        : null;
    if (ch?.avatar) return `char:${String(ch.avatar)}`;
    return 'global';
}

export function getScopedStoryGraph(settings, ctx) {
    if (!settings || typeof settings !== 'object') return null;
    const scopeKey = getStoryGraphScopeKey(ctx);
    const scoped = settings.scopedConfigs && typeof settings.scopedConfigs === 'object'
        ? settings.scopedConfigs[scopeKey]
        : null;
    if (scoped && scoped.storyGraph && typeof scoped.storyGraph === 'object') {
        return normalizeStoryGraph(scoped.storyGraph);
    }
    if (scopeKey === 'global' && settings.storyGraph && typeof settings.storyGraph === 'object') {
        return normalizeStoryGraph(settings.storyGraph);
    }
    return null;
}

export function setScopedStoryGraph(settings, ctx, graph) {
    if (!settings || typeof settings !== 'object') return null;
    const scopeKey = getStoryGraphScopeKey(ctx);
    const normalized = graph ? normalizeStoryGraph(graph) : null;
    if (scopeKey === 'global') {
        if (normalized) settings.storyGraph = normalized;
        else delete settings.storyGraph;
        return normalized;
    }
    if (!settings.scopedConfigs || typeof settings.scopedConfigs !== 'object') {
        settings.scopedConfigs = {};
    }
    if (!settings.scopedConfigs[scopeKey] || typeof settings.scopedConfigs[scopeKey] !== 'object') {
        settings.scopedConfigs[scopeKey] = {};
    }
    if (normalized) settings.scopedConfigs[scopeKey].storyGraph = normalized;
    else delete settings.scopedConfigs[scopeKey].storyGraph;
    return normalized;
}

export function validateStoryGraph(rawGraph) {
    const graph = normalizeStoryGraph(rawGraph);
    const errors = [];
    const warnings = [];
    const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
    const outMap = new Map();
    const inMap = new Map();
    for (const n of graph.nodes) {
        outMap.set(n.id, []);
        inMap.set(n.id, []);
    }

    if (graph.nodes.length === 0) {
        warnings.push('剧情节点图当前为空，尚未添加任何节点。');
        return {
            ok: true,
            errors,
            warnings,
            stats: { nodeCount: 0, edgeCount: 0, endingCount: 0, unreachableCount: 0, deadEndCount: 0 },
            unreachableIds: [],
            deadEndIds: [],
        };
    }

    if (!graph.startNodeId || !nodeMap.has(graph.startNodeId)) {
        errors.push(`起始节点 "${graph.startNodeId || '(空)'}" 不存在。`);
    }

    for (const e of graph.edges) {
        if (!nodeMap.has(e.from)) {
            errors.push(`连线 "${e.id}" 的起点节点 "${e.from}" 不存在。`);
            continue;
        }
        if (!nodeMap.has(e.to)) {
            errors.push(`连线 "${e.id}" 的目标节点 "${e.to}" 不存在。`);
            continue;
        }
        outMap.get(e.from).push(e);
        inMap.get(e.to).push(e);
        if (e.autoTrigger && !e.varExpr) {
            warnings.push(`连线 "${e.label || e.id}" 启用了自动切幕，但未填写变量条件表达式。`);
        }
    }

    // Reachability BFS from startNodeId
    const reachable = new Set();
    if (graph.startNodeId && nodeMap.has(graph.startNodeId)) {
        const queue = [graph.startNodeId];
        reachable.add(graph.startNodeId);
        while (queue.length > 0) {
            const cur = queue.shift();
            for (const e of (outMap.get(cur) || [])) {
                if (!reachable.has(e.to)) {
                    reachable.add(e.to);
                    queue.push(e.to);
                }
            }
        }
    }

    const unreachableIds = [];
    const deadEndIds = [];
    let endingCount = 0;

    for (const n of graph.nodes) {
        if (n.kind === 'ending') endingCount++;
        if (reachable.size > 0 && !reachable.has(n.id)) {
            unreachableIds.push(n.id);
            warnings.push(`节点 "${n.title}" (${n.id}) 从起始节点不可达。`);
        }
        const outs = outMap.get(n.id) || [];
        if (outs.length === 0 && n.kind !== 'ending') {
            deadEndIds.push(n.id);
            warnings.push(`非结局节点 "${n.title}" (${n.id}) 没有任何出口连线。`);
        }
        if (n.maxTurns > 0 && outs.length > 0 && outs.every(e => Boolean(e.varExpr))) {
            warnings.push(`节点 "${n.title}" (${n.id}) 设置了建议轮数上限 (${n.maxTurns})，但所有出边均有变量门槛且缺少无条件保底出边，可能导致卡死。`);
        }
        const activeMods = (n.modules || []).filter(m => m.enabled && m.content.trim());
        if (activeMods.length === 0) {
            warnings.push(`节点 "${n.title}" (${n.id}) 暂无已启用的非空注入模块。`);
        }
    }

    return {
        ok: errors.length === 0,
        errors,
        warnings,
        stats: {
            nodeCount: graph.nodes.length,
            edgeCount: graph.edges.length,
            endingCount,
            unreachableCount: unreachableIds.length,
            deadEndCount: deadEndIds.length,
        },
        unreachableIds,
        deadEndIds,
    };
}

export function autoLayoutStoryGraph(rawGraph, { force = false, startX = 60, startY = 60, colGap = 280, rowGap = 150 } = {}) {
    const graph = normalizeStoryGraph(rawGraph);
    if (graph.nodes.length === 0) return graph;

    const needsLayout = force || graph.nodes.some(n => n.x === null || n.y === null);
    if (!needsLayout) return graph;

    const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
    const outMap = new Map();
    for (const n of graph.nodes) outMap.set(n.id, []);
    for (const e of graph.edges) {
        if (outMap.has(e.from) && nodeMap.has(e.to)) {
            outMap.get(e.from).push(e.to);
        }
    }

    const depthMap = new Map();
    const startId = nodeMap.has(graph.startNodeId) ? graph.startNodeId : graph.nodes[0].id;
    const queue = [startId];
    depthMap.set(startId, 0);

    while (queue.length > 0) {
        const cur = queue.shift();
        const curD = depthMap.get(cur);
        for (const next of (outMap.get(cur) || [])) {
            if (!depthMap.has(next)) {
                depthMap.set(next, curD + 1);
                queue.push(next);
            }
        }
    }

    let maxDepth = 0;
    for (const d of depthMap.values()) {
        if (d > maxDepth) maxDepth = d;
    }

    const columns = new Map();
    const orphans = [];
    for (const n of graph.nodes) {
        if (depthMap.has(n.id)) {
            const col = depthMap.get(n.id);
            if (!columns.has(col)) columns.set(col, []);
            columns.get(col).push(n);
        } else {
            orphans.push(n);
        }
    }

    let maxRows = 1;
    for (const list of columns.values()) {
        if (list.length > maxRows) maxRows = list.length;
    }

    for (const [col, list] of columns.entries()) {
        const colHeight = (list.length - 1) * rowGap;
        const maxHeight = (maxRows - 1) * rowGap;
        const offsetY = Math.round((maxHeight - colHeight) / 2);
        list.forEach((n, rowIdx) => {
            if (force || n.x === null || n.y === null) {
                n.x = startX + col * colGap;
                n.y = startY + offsetY + rowIdx * rowGap;
            }
        });
    }

    if (orphans.length > 0) {
        const orphanY = startY + maxRows * rowGap + 40;
        orphans.forEach((n, idx) => {
            if (force || n.x === null || n.y === null) {
                n.x = startX + idx * colGap;
                n.y = orphanY;
            }
        });
    }

    return graph;
}

function _lookupPathInObject(obj, path) {
    if (!obj || typeof obj !== 'object') return undefined;
    if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
    const parts = String(path || '').split('.').filter(Boolean);
    let cur = obj;
    for (const seg of parts) {
        if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
        cur = cur[seg];
    }
    return cur;
}

function buildStoryVarResolver(resolveVar = null, { turns = 0 } = {}) {
    if (!resolveVar) return null;
    const baseFn = typeof resolveVar === 'function'
        ? resolveVar
        : ((p) => _lookupPathInObject(resolveVar, p));
    const safeTurns = Math.max(0, Math.floor(Number(turns) || 0));
    return (path) => {
        const clean = String(path || '').trim();
        if (clean === 'turns' || clean === 'story_turns') return safeTurns;
        return baseFn(clean);
    };
}

function evaluateStoryEdgeCondition(edge, resolveVar = null, { turns = 0 } = {}) {
    if (!edge) return false;
    const expr = String(edge.varExpr || '').trim();
    if (!expr) return true;
    const fn = buildStoryVarResolver(resolveVar, { turns });
    if (!fn) return true;
    return evaluateCondition(expr, fn);
}

function getOutgoingEdges(graph, nodeId) {
    if (!graph || !Array.isArray(graph.edges) || !nodeId) return [];
    const nodeSet = new Set((graph.nodes || []).map(n => n.id));
    return graph.edges.filter(e => e.from === nodeId && nodeSet.has(e.to));
}

function getAvailableOutgoingEdges(graph, nodeId, { resolveVar = null, turns = 0 } = {}) {
    const all = getOutgoingEdges(graph, nodeId);
    if (!resolveVar) return all;
    return all.filter(e => evaluateStoryEdgeCondition(e, resolveVar, { turns }));
}

export function findAutoTriggerEdge(graph, nodeId, { resolveVar = null, turns = 0 } = {}) {
    if (!isStoryGraphActive(graph) || !nodeId || !resolveVar) return null;
    const matched = getOutgoingEdges(graph, nodeId)
        .filter(e => Boolean(e.autoTrigger) && Boolean(e.varExpr) && evaluateStoryEdgeCondition(e, resolveVar, { turns }));
    if (matched.length === 0) return null;
    matched.sort((a, b) => (Number(b.priority) || 0) - (Number(a.priority) || 0));
    return matched[0];
}

export function isValidStoryTransition(graph, fromNodeId, toNodeId, { resolveVar = null, turns = 0 } = {}) {
    if (!isStoryGraphActive(graph)) return false;
    const target = sanitizeStoryId(toNodeId, '');
    if (!target) return false;
    const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
    if (!nodeMap.has(target)) return false;
    const from = (fromNodeId && nodeMap.has(fromNodeId)) ? fromNodeId : graph.startNodeId;
    if (!from) return false;
    const matching = graph.edges.filter(e => e.from === from && e.to === target);
    if (matching.length === 0) return false;
    if (!resolveVar) return true;
    return matching.some(e => evaluateStoryEdgeCondition(e, resolveVar, { turns }));
}

export function resolveActiveStoryNode(graph, snapshot = null, { overrideNodeId = null } = {}) {
    if (!isStoryGraphActive(graph)) {
        return { node: null, outgoingEdges: [], turns: 0, visitedNodeIds: [] };
    }
    const nodeMap = new Map(graph.nodes.map(n => [n.id, n]));
    const visited = Array.isArray(snapshot?.visitedNodeIds)
        ? snapshot.visitedNodeIds.filter(id => nodeMap.has(id))
        : [];

    let activeId = null;
    if (overrideNodeId && nodeMap.has(overrideNodeId)) {
        activeId = overrideNodeId;
    } else if (snapshot?.storyNodeId && nodeMap.has(snapshot.storyNodeId)) {
        activeId = snapshot.storyNodeId;
    } else if (graph.startNodeId && nodeMap.has(graph.startNodeId)) {
        activeId = graph.startNodeId;
    } else {
        activeId = graph.nodes[0]?.id || null;
    }

    const node = activeId ? nodeMap.get(activeId) : null;
    const outgoingEdges = node ? getOutgoingEdges(graph, node.id) : [];
    const turns = (overrideNodeId && overrideNodeId !== snapshot?.storyNodeId)
        ? 0
        : Math.max(0, Math.floor(Number(snapshot?.storyNodeTurns) || 0));

    const visitedSet = new Set(visited);
    if (node) visitedSet.add(node.id);

    return {
        node,
        outgoingEdges,
        turns,
        visitedNodeIds: [...visitedSet],
    };
}

function buildStoryExitPromptText({ graph, node, outgoingEdges, allOutgoingCount = null, turns = 0, exitPromptTemplate = '' }) {
    if (!node) return '';
    const nodeMap = new Map((graph?.nodes || []).map(n => [n.id, n]));
    const lines = [`<当前剧情节点进度>`];
    lines.push(`当前所在节点：${node.title}（ID: ${node.id}）`);
    if (node.maxTurns > 0) {
        lines.push(`本幕已推进回合：${turns} / 建议上限 ${node.maxTurns}`);
    }

    const totalOut = allOutgoingCount !== null ? allOutgoingCount : (outgoingEdges?.length || 0);
    const manualEdges = (outgoingEdges || []).filter(e => !e.autoTrigger);
    const unlockedAutoEdges = (outgoingEdges || []).filter(e => Boolean(e.autoTrigger));

    if (manualEdges.length > 0) {
        const exitListLines = [];
        for (const e of manualEdges) {
            const targetNode = nodeMap.get(e.to);
            const targetLabel = targetNode ? `${targetNode.title}` : e.to;
            const hint = e.conditionHint || e.label || `进入「${targetLabel}」`;
            exitListLines.push(`- 目标 ${e.to}（→ ${targetLabel}）：${hint}`);
        }
        const exitsList = exitListLines.join('\n');
        const rawTpl = (typeof exitPromptTemplate === 'string' && exitPromptTemplate.trim())
            ? exitPromptTemplate.trim()
            : DEFAULT_STORY_EXIT_PROMPT_TEMPLATE;
        const hasExitsPlaceholder = /\{\{\s*exits_list\s*\}\}/i.test(rawTpl);
        let body = rawTpl
            .replace(/\{\{\s*exits_list\s*\}\}/gi, exitsList)
            .replace(/\{\{\s*node_title\s*\}\}/gi, String(node.title || ''))
            .replace(/\{\{\s*node_id\s*\}\}/gi, String(node.id || ''))
            .replace(/\{\{\s*turns\s*\}\}/gi, String(turns))
            .replace(/\{\{\s*max_turns\s*\}\}/gi, String(node.maxTurns || 0));
        if (!hasExitsPlaceholder && exitsList) {
            body = `${body}\n${exitsList}`;
        }
        lines.push(body);
        if (node.maxTurns > 0 && turns >= node.maxTurns) {
            lines.push(`【节奏收束提醒】本幕已达到建议篇幅（${turns}/${node.maxTurns}），请在本轮收束当前场景张力，给出带 \`-> 目标节点ID\` 的 @choice 或输出上述 @node(...) 推进至下一幕。`);
        }
    } else if (totalOut > 0 && unlockedAutoEdges.length === 0) {
        lines.push('当前节点的后续路线均受变量条件锁定，尚无满足条件的可进入出口。请自然引导玩家继续互动、探索或积累关键数值/线索，切勿强行输出无效的 @node(...)。');
    } else if (node.kind === 'ending') {
        lines.push('当前节点为结局节点：请在完成高潮与余韵收束后，使用 @ending(类型, 结局标题, 副标题) 正式落幕。');
    }

    lines.push('</当前剧情节点进度>');
    return lines.join('\n');
}

export function buildStoryGraphPromptItems({ graph, snapshot = null, overrideNodeId = null, resolveVar = null, exitPromptTemplate = '' } = {}) {
    if (!isStoryGraphActive(graph)) {
        return { activeNode: null, outgoingEdges: [], turns: 0, visitedNodeIds: [], items: [] };
    }
    const resolved = resolveActiveStoryNode(graph, snapshot, { overrideNodeId });
    const { node, outgoingEdges: allOutgoing, turns, visitedNodeIds } = resolved;
    if (!node) {
        return { activeNode: null, outgoingEdges: [], turns: 0, visitedNodeIds: [], items: [] };
    }
    const outgoingEdges = resolveVar
        ? allOutgoing.filter(e => evaluateStoryEdgeCondition(e, resolveVar, { turns }))
        : allOutgoing;

    const items = [];

    // 1. Global modules
    for (const mod of (graph.globalModules || [])) {
        if (!mod || !mod.enabled) continue;
        const text = String(mod.content || '').trim();
        if (!text) continue;
        items.push({
            key: `global:${mod.id}`,
            name: mod.name || '全局模块',
            source: 'global',
            position: mod.position,
            depth: mod.depth,
            role: mod.role,
            content: text,
        });
    }

    // 2. Current node modules (physical isolation: only the active node's modules are injected)
    for (const mod of (node.modules || [])) {
        if (!mod || !mod.enabled) continue;
        const text = String(mod.content || '').trim();
        if (!text) continue;
        items.push({
            key: `node:${node.id}:${mod.id}`,
            name: `${node.title} · ${mod.name || '节点模块'}`,
            source: 'node',
            position: mod.position,
            depth: mod.depth,
            role: mod.role,
            content: text,
        });
    }

    // 3. Auto-generated exit signpost & pacing block
    const exitCfg = graph.exitPromptConfig || DEFAULT_EXIT_PROMPT_CONFIG;
    if (exitCfg.enabled !== false && (allOutgoing.length > 0 || node.kind === 'ending')) {
        const exitText = buildStoryExitPromptText({
            graph,
            node,
            outgoingEdges,
            allOutgoingCount: allOutgoing.length,
            turns,
            exitPromptTemplate,
        });
        if (exitText) {
            items.push({
                key: `exit:${node.id}`,
                name: `出口路牌（${node.title}）`,
                source: 'exit',
                position: normalizeStoryPosition(exitCfg.position, 'in_chat'),
                depth: normalizeStoryDepth(exitCfg.depth, 0),
                role: normalizeStoryRole(exitCfg.role, 'system'),
                content: exitText,
            });
        }
    }

    return {
        activeNode: node,
        outgoingEdges,
        turns,
        visitedNodeIds,
        items,
    };
}
