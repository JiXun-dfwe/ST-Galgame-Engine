import {
    STORY_NODE_KINDS,
    STORY_MODULE_PRESETS,
    DEFAULT_EXIT_PROMPT_CONFIG,
    createEmptyStoryGraph,
    normalizeStoryGraph,
    normalizeStoryModule,
    normalizeStoryPosition,
    normalizeStoryRole,
    normalizeStoryDepth,
    sanitizeStoryId,
    getScopedStoryGraph,
    setScopedStoryGraph,
    validateStoryGraph,
    autoLayoutStoryGraph,
    resolveActiveStoryNode,
    isStoryGraphActive,
} from '../core/story-graph.js';
import { SNAPSHOT_KEY } from '../core/constants.js';
import { resolveLatestSnapshot, createEmptySnapshot } from '../core/state-snapshot.js';
import { escapeHtml } from '../core/utils.js';

const NODE_W = 200;
const NODE_H = 74;

const KIND_META = {
    start: { label: '起点', icon: 'fa-solid fa-flag' },
    normal: { label: '常规幕', icon: 'fa-regular fa-file-lines' },
    branch: { label: '分岔幕', icon: 'fa-solid fa-code-branch' },
    ending: { label: '结局幕', icon: 'fa-solid fa-star' },
};

const POS_LABELS = {
    system_top: '系统顶部',
    before_chat: '聊天前',
    in_chat: '聊天内(深度)',
};

const ROLE_LABELS = {
    system: 'System',
    user: 'User',
    assistant: 'Assistant',
};

let _deps = null;
let _hostEl = null;
let _state = {
    graph: null,
    activeNodeId: null,
    visitedNodeIds: [],
    currentTurns: 0,
    selectedType: null, // 'node' | 'edge' | 'global' | null
    selectedId: null,
    panX: 40,
    panY: 40,
    scale: 1,
    connectingFromId: null,
    connectingMouse: null,
};

let _dragNode = null;
let _panState = null;

function getCtx() {
    return _deps?.getContext?.() || {};
}

function getSettings() {
    return _deps?.getSettings?.() || {};
}

let _saveTimer = null;

function flushSaveGraph() {
    if (_saveTimer) {
        clearTimeout(_saveTimer);
        _saveTimer = null;
    }
    if (!_state.graph) return;
    const settings = getSettings();
    const ctx = getCtx();
    // Write a normalized copy into settings without replacing _state.graph,
    // otherwise active inspector event closures hold stale detached objects.
    setScopedStoryGraph(settings, ctx, normalizeStoryGraph(_state.graph));
    _deps?.saveSettings?.();
}

function saveGraph({ immediate = true } = {}) {
    if (!_state.graph) return;
    if (immediate) {
        flushSaveGraph();
        return;
    }
    setScopedStoryGraph(getSettings(), getCtx(), normalizeStoryGraph(_state.graph));
    if (_saveTimer) clearTimeout(_saveTimer);
    _saveTimer = setTimeout(() => {
        _saveTimer = null;
        flushSaveGraph();
    }, 250);
}

function refreshRuntimeProgress() {
    const ctx = getCtx();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const activeFloor = _deps?.getActiveFloor?.();
    const upTo = (Number.isInteger(activeFloor) && activeFloor >= 0 && activeFloor < chat.length)
        ? activeFloor
        : Math.max(0, chat.length - 1);
    const snap = resolveLatestSnapshot(chat, upTo);
    const resolved = resolveActiveStoryNode(_state.graph, snap);
    _state.activeNodeId = resolved.node?.id || null;
    _state.visitedNodeIds = resolved.visitedNodeIds || [];
    _state.currentTurns = resolved.turns || 0;
}

function loadGraphFromScope() {
    const existing = getScopedStoryGraph(getSettings(), getCtx());
    if (existing) {
        _state.graph = autoLayoutStoryGraph(existing, { force: false });
    } else {
        _state.graph = createEmptyStoryGraph({
            enabled: true,
            title: '',
            nodes: [],
            edges: [],
        });
    }
    refreshRuntimeProgress();
}

function setDebugCurrentNode(nodeId) {
    const ctx = getCtx();
    const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    if (chat.length === 0) {
        window.toastr?.warning('当前对话还没有消息，进入对话后即可设置调试节点', 'ST Galgame Engine');
        return;
    }
    let targetIdx = chat.length - 1;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (chat[i] && !chat[i].is_user) { targetIdx = i; break; }
    }
    const msg = chat[targetIdx];
    if (!msg) return;
    if (!msg.extra || typeof msg.extra !== 'object') msg.extra = {};
    const snap = msg.extra[SNAPSHOT_KEY]
        ? createEmptySnapshot(msg.extra[SNAPSHOT_KEY])
        : createEmptySnapshot();
    const visited = new Set(Array.isArray(snap.visitedNodeIds) ? snap.visitedNodeIds : []);
    if (snap.storyNodeId) visited.add(snap.storyNodeId);
    visited.add(nodeId);
    snap.storyNodeId = nodeId;
    snap.storyNodeTurns = 0;
    snap.visitedNodeIds = [...visited];
    msg.extra[SNAPSHOT_KEY] = snap;
    if (typeof ctx.saveChatConditional === 'function') {
        Promise.resolve(ctx.saveChatConditional()).catch(() => {});
    }
    refreshRuntimeProgress();
    renderAll();
    window.toastr?.success(`已将当前进度切换至节点「${nodeId}」`, 'ST Galgame Engine');
}

function ensureDom(hostEl) {
    _hostEl = hostEl;
    if (_hostEl.dataset.sgReady === '1') return;
    _hostEl.dataset.sgReady = '1';
    _hostEl.innerHTML = `
        <div class="stge-sg-wrap">
            <div class="stge-sg-toolbar">
                <label class="stge-sg-toggle" title="关闭后本作用域暂不注入节点模块与 @node 路牌">
                    <input type="checkbox" id="stge-sg-enabled" />
                    <span>启用剧情节点</span>
                </label>
                <button type="button" class="menu_button stge-bt-btn" id="stge-sg-add-node" title="在画布上新建一个剧情节点"><i class="fa-solid fa-plus"></i> 新建节点</button>
                <button type="button" class="menu_button stge-bt-btn" id="stge-sg-global-btn" title="配置全局常驻模块与出口路牌注入位置"><i class="fa-solid fa-sliders"></i> 全局与出口</button>
                <button type="button" class="menu_button stge-bt-btn" id="stge-sg-layout-btn" title="按层级自动整理节点位置"><i class="fa-solid fa-wand-magic-sparkles"></i> 自动排版</button>
                <button type="button" class="menu_button stge-bt-btn" id="stge-sg-check-btn" title="检查起点、断头边、死胡同与空模块"><i class="fa-solid fa-stethoscope"></i> 体检</button>
                <button type="button" class="menu_button stge-bt-btn" id="stge-sg-center-btn" title="居中定位到当前节点"><i class="fa-solid fa-crosshairs"></i> 定位</button>
                <div class="stge-sg-spacer"></div>
                <button type="button" class="menu_button stge-bt-btn" id="stge-sg-export-btn" title="导出节点图 JSON"><i class="fa-solid fa-file-export"></i> 导出</button>
                <button type="button" class="menu_button stge-bt-btn" id="stge-sg-import-btn" title="导入节点图 JSON"><i class="fa-solid fa-file-import"></i> 导入</button>
                <input type="file" id="stge-sg-import-file" accept=".json,application/json" hidden />
            </div>
            <div class="stge-sg-main">
                <div class="stge-sg-viewport" id="stge-sg-viewport">
                    <div class="stge-sg-stage" id="stge-sg-stage">
                        <svg class="stge-sg-svg" id="stge-sg-svg"></svg>
                        <div class="stge-sg-nodes" id="stge-sg-nodes"></div>
                    </div>
                    <div class="stge-bt-zoom-bar">
                        <button type="button" class="menu_button stge-bt-zbtn" data-sg-z="out" title="缩小">−</button>
                        <button type="button" class="menu_button stge-bt-zbtn" data-sg-z="reset" id="stge-sg-zlabel" title="重置缩放">100%</button>
                        <button type="button" class="menu_button stge-bt-zbtn" data-sg-z="in" title="放大">+</button>
                    </div>
                    <div class="stge-sg-hint">拖拽节点移动位置 · 从右侧圆点拖出连线到目标节点 · 点击节点编辑注入模块</div>
                </div>
                <aside class="stge-bt-detail stge-sg-inspector" id="stge-sg-inspector" hidden></aside>
            </div>
        </div>
    `;
    bindToolbarAndCanvas();
}

function applyTransform() {
    const stage = _hostEl?.querySelector('#stge-sg-stage');
    if (stage) {
        stage.style.transform = `translate(${Math.round(_state.panX)}px, ${Math.round(_state.panY)}px) scale(${_state.scale})`;
    }
    const zlbl = _hostEl?.querySelector('#stge-sg-zlabel');
    if (zlbl) zlbl.textContent = `${Math.round(_state.scale * 100)}%`;
}

function centerOnNode(node) {
    const vp = _hostEl?.querySelector('#stge-sg-viewport');
    if (!vp || !node) return;
    const rect = vp.getBoundingClientRect();
    _state.panX = rect.width / 2 - ((node.x ?? 60) + NODE_W / 2) * _state.scale;
    _state.panY = rect.height / 2 - ((node.y ?? 60) + NODE_H / 2) * _state.scale;
    applyTransform();
}

function clientToStage(clientX, clientY) {
    const vp = _hostEl?.querySelector('#stge-sg-viewport');
    if (!vp) return { x: 0, y: 0 };
    const rect = vp.getBoundingClientRect();
    return {
        x: (clientX - rect.left - _state.panX) / _state.scale,
        y: (clientY - rect.top - _state.panY) / _state.scale,
    };
}

function createNewNode() {
    if (!_state.graph) loadGraphFromScope();
    const g = _state.graph;
    const existingIds = new Set(g.nodes.map(n => n.id));
    let n = g.nodes.length + 1;
    let id = `node_${n}`;
    while (existingIds.has(id)) {
        n++;
        id = `node_${n}`;
    }
    const vp = _hostEl?.querySelector('#stge-sg-viewport');
    let nx = 80;
    let ny = 80;
    if (vp) {
        const rect = vp.getBoundingClientRect();
        nx = Math.round((rect.width / 2 - _state.panX) / _state.scale - NODE_W / 2 + (Math.random() * 40 - 20));
        ny = Math.round((rect.height / 2 - _state.panY) / _state.scale - NODE_H / 2 + (Math.random() * 40 - 20));
    }
    const isFirst = g.nodes.length === 0;
    const node = {
        id,
        title: isFirst ? '第一幕·开篇' : `第 ${g.nodes.length + 1} 幕`,
        kind: isFirst ? 'start' : 'normal',
        maxTurns: 4,
        modules: [],
        x: Math.max(20, nx),
        y: Math.max(20, ny),
    };
    g.nodes.push(node);
    if (isFirst || !g.startNodeId) g.startNodeId = node.id;
    saveGraph();
    refreshRuntimeProgress();
    _state.selectedType = 'node';
    _state.selectedId = node.id;
    renderAll();
}

function bindToolbarAndCanvas() {
    const enabledChk = _hostEl.querySelector('#stge-sg-enabled');
    enabledChk?.addEventListener('change', () => {
        if (!_state.graph) return;
        _state.graph.enabled = Boolean(enabledChk.checked);
        saveGraph();
        updateHeaderStats();
    });

    _hostEl.querySelector('#stge-sg-add-node')?.addEventListener('click', createNewNode);

    _hostEl.querySelector('#stge-sg-global-btn')?.addEventListener('click', () => {
        if (_state.selectedType === 'global') {
            _state.selectedType = null;
            _state.selectedId = null;
        } else {
            _state.selectedType = 'global';
            _state.selectedId = null;
        }
        renderCanvas();
        renderInspector();
    });

    _hostEl.querySelector('#stge-sg-layout-btn')?.addEventListener('click', () => {
        if (!_state.graph || _state.graph.nodes.length === 0) return;
        _state.graph = autoLayoutStoryGraph(_state.graph, { force: true });
        saveGraph();
        renderCanvas();
        const cur = _state.graph.nodes.find(n => n.id === _state.activeNodeId) || _state.graph.nodes[0];
        if (cur) centerOnNode(cur);
    });

    _hostEl.querySelector('#stge-sg-check-btn')?.addEventListener('click', () => {
        const res = validateStoryGraph(_state.graph);
        const lines = [
            `节点 ${res.stats.nodeCount} · 连线 ${res.stats.edgeCount} · 结局 ${res.stats.endingCount}`,
            ...res.errors.map(e => `❌ ${e}`),
            ...res.warnings.map(w => `⚠️ ${w}`),
        ];
        if (res.errors.length === 0 && res.warnings.length === 0) {
            window.toastr?.success(`体检通过：${lines[0]}`, 'ST Galgame Engine');
        } else if (res.errors.length > 0) {
            window.toastr?.error(lines.slice(0, 6).join('\n'), '剧情节点图体检');
        } else {
            window.toastr?.warning(lines.slice(0, 6).join('\n'), '剧情节点图体检');
        }
    });

    _hostEl.querySelector('#stge-sg-center-btn')?.addEventListener('click', () => {
        const cur = _state.graph?.nodes?.find(n => n.id === _state.activeNodeId) || _state.graph?.nodes?.[0];
        if (cur) centerOnNode(cur);
    });

    _hostEl.querySelector('#stge-sg-export-btn')?.addEventListener('click', () => {
        if (!_state.graph) return;
        const blob = new Blob([JSON.stringify(_state.graph, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(_state.graph.title || 'stge_story_graph').replace(/[\\/:*?"<>|]/g, '_')}.json`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const fileInput = _hostEl.querySelector('#stge-sg-import-file');
    _hostEl.querySelector('#stge-sg-import-btn')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            _state.graph = autoLayoutStoryGraph(normalizeStoryGraph(parsed), { force: false });
            saveGraph();
            refreshRuntimeProgress();
            _state.selectedType = null;
            _state.selectedId = null;
            renderAll();
            window.toastr?.success(`已导入剧情节点图（${_state.graph.nodes.length} 个节点）`, 'ST Galgame Engine');
        } catch (err) {
            window.toastr?.error(`导入失败：${err?.message || err}`, 'ST Galgame Engine');
        }
    });

    _hostEl.querySelectorAll('[data-sg-z]').forEach(btn => {
        btn.addEventListener('click', () => {
            const z = btn.dataset.sgZ;
            if (z === 'in') _state.scale = Math.min(2, _state.scale + 0.15);
            else if (z === 'out') _state.scale = Math.max(0.35, _state.scale - 0.15);
            else _state.scale = 1;
            applyTransform();
        });
    });

    const vp = _hostEl.querySelector('#stge-sg-viewport');
    vp?.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.stge-sg-node, .stge-sg-edge-label, .stge-bt-zoom-bar')) return;
        _panState = {
            startX: e.clientX,
            startY: e.clientY,
            origPanX: _state.panX,
            origPanY: _state.panY,
            moved: false,
        };
        vp.classList.add('is-dragging');
    });

    vp?.addEventListener('wheel', (e) => {
        if (!_hostEl || _hostEl.hidden) return;
        e.preventDefault();
        const rect = vp.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const oldScale = _state.scale;
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        const newScale = Math.max(0.35, Math.min(2, oldScale * factor));
        _state.panX = mx - (mx - _state.panX) * (newScale / oldScale);
        _state.panY = my - (my - _state.panY) * (newScale / oldScale);
        _state.scale = newScale;
        applyTransform();
    }, { passive: false });

    window.addEventListener('mousemove', (e) => {
        if (_dragNode) {
            const dx = (e.clientX - _dragNode.startX) / _state.scale;
            const dy = (e.clientY - _dragNode.startY) / _state.scale;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) _dragNode.moved = true;
            _dragNode.node.x = Math.max(10, Math.round(_dragNode.origX + dx));
            _dragNode.node.y = Math.max(10, Math.round(_dragNode.origY + dy));
            renderCanvas();
            return;
        }
        if (_state.connectingFromId) {
            _state.connectingMouse = clientToStage(e.clientX, e.clientY);
            renderEdgesOnly();
            return;
        }
        if (_panState) {
            const dx = e.clientX - _panState.startX;
            const dy = e.clientY - _panState.startY;
            if (Math.abs(dx) > 3 || Math.abs(dy) > 3) _panState.moved = true;
            _state.panX = _panState.origPanX + dx;
            _state.panY = _panState.origPanY + dy;
            applyTransform();
        }
    });

    window.addEventListener('mouseup', (e) => {
        if (_dragNode) {
            const { node, moved } = _dragNode;
            _dragNode = null;
            if (moved) {
                saveGraph();
            } else {
                _state.selectedType = 'node';
                _state.selectedId = node.id;
                renderCanvas();
                renderInspector();
            }
            return;
        }
        if (_state.connectingFromId) {
            const fromId = _state.connectingFromId;
            _state.connectingFromId = null;
            _state.connectingMouse = null;
            const targetCard = e.target?.closest?.('.stge-sg-node');
            const toId = targetCard?.dataset?.nodeId;
            if (toId && toId !== fromId && _state.graph) {
                const exists = _state.graph.edges.some(ed => ed.from === fromId && ed.to === toId);
                if (!exists) {
                    const edge = {
                        id: `edge_${Date.now().toString(36)}`,
                        from: fromId,
                        to: toId,
                        label: '',
                        conditionHint: '',
                        varExpr: '',
                        autoTrigger: false,
                        priority: 0,
                    };
                    _state.graph.edges.push(edge);
                    saveGraph();
                    _state.selectedType = 'edge';
                    _state.selectedId = edge.id;
                    renderAll();
                    return;
                }
            }
            renderEdgesOnly();
            return;
        }
        if (_panState) {
            const moved = _panState.moved;
            _panState = null;
            vp?.classList.remove('is-dragging');
            if (!moved && _state.selectedType) {
                _state.selectedType = null;
                _state.selectedId = null;
                renderCanvas();
                renderInspector();
            }
        }
    });
}

function buildEdgePath(x1, y1, x2, y2) {
    const dx = Math.max(50, Math.abs(x2 - x1) * 0.45);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function getCanvasSize() {
    let maxX = 1200;
    let maxY = 760;
    for (const n of (_state.graph?.nodes || [])) {
        maxX = Math.max(maxX, (n.x ?? 60) + NODE_W + 240);
        maxY = Math.max(maxY, (n.y ?? 60) + NODE_H + 200);
    }
    return { width: maxX, height: maxY };
}

function renderEdgesOnly() {
    const svg = _hostEl?.querySelector('#stge-sg-svg');
    if (!svg || !_state.graph) return;
    const nodeMap = new Map(_state.graph.nodes.map(n => [n.id, n]));
    const visitedSet = new Set(_state.visitedNodeIds || []);
    const paths = [];

    for (const e of _state.graph.edges) {
        const fromNode = nodeMap.get(e.from);
        const toNode = nodeMap.get(e.to);
        if (!fromNode || !toNode) continue;
        const x1 = (fromNode.x ?? 60) + NODE_W;
        const y1 = (fromNode.y ?? 60) + NODE_H / 2;
        const x2 = (toNode.x ?? 60);
        const y2 = (toNode.y ?? 60) + NODE_H / 2;
        const isCurrentPath = visitedSet.has(e.from) && visitedSet.has(e.to);
        const isAhead = e.from === _state.activeNodeId;
        const isSelected = _state.selectedType === 'edge' && _state.selectedId === e.id;
        const cls = [
            'stge-bt-edge',
            'stge-sg-edge',
            isCurrentPath ? 'is-current-path' : '',
            (!isCurrentPath && isAhead) ? 'is-current-ahead' : '',
            isSelected ? 'is-selected' : '',
        ].filter(Boolean).join(' ');
        const d = buildEdgePath(x1, y1, x2, y2);
        paths.push(`<path class="stge-sg-edge-hit" data-edge-id="${escapeHtml(e.id)}" d="${d}" />`);
        paths.push(`<path class="${cls}" data-edge-id="${escapeHtml(e.id)}" d="${d}" marker-end="url(#stge-sg-arrow${isCurrentPath ? '-active' : ''})" />`);
    }

    if (_state.connectingFromId && _state.connectingMouse) {
        const fromNode = nodeMap.get(_state.connectingFromId);
        if (fromNode) {
            const x1 = (fromNode.x ?? 60) + NODE_W;
            const y1 = (fromNode.y ?? 60) + NODE_H / 2;
            const d = buildEdgePath(x1, y1, _state.connectingMouse.x, _state.connectingMouse.y);
            paths.push(`<path class="stge-bt-edge stge-sg-edge-draft" d="${d}" />`);
        }
    }

    svg.innerHTML = `
        <defs>
            <marker id="stge-sg-arrow" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="rgba(255,255,255,0.45)"></polygon>
            </marker>
            <marker id="stge-sg-arrow-active" markerWidth="10" markerHeight="7" refX="9" refY="3.5" orient="auto">
                <polygon points="0 0, 10 3.5, 0 7" fill="#6cc7ff"></polygon>
            </marker>
        </defs>
        ${paths.join('')}
    `;

    svg.querySelectorAll('.stge-sg-edge-hit, .stge-sg-edge').forEach(pathEl => {
        pathEl.addEventListener('click', (ev) => {
            ev.stopPropagation();
            _state.selectedType = 'edge';
            _state.selectedId = pathEl.dataset.edgeId;
            renderCanvas();
            renderInspector();
        });
    });
}

function renderCanvas() {
    if (!_hostEl || !_state.graph) return;
    const stage = _hostEl.querySelector('#stge-sg-stage');
    const svg = _hostEl.querySelector('#stge-sg-svg');
    const nodesWrap = _hostEl.querySelector('#stge-sg-nodes');
    if (!stage || !svg || !nodesWrap) return;

    const { width, height } = getCanvasSize();
    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    renderEdgesOnly();

    const nodeMap = new Map(_state.graph.nodes.map(n => [n.id, n]));
    const visitedSet = new Set(_state.visitedNodeIds || []);

    const edgeLabelsHtml = _state.graph.edges.map(e => {
        const fn = nodeMap.get(e.from);
        const tn = nodeMap.get(e.to);
        if (!fn || !tn) return '';
        const mx = Math.round(((fn.x ?? 60) + NODE_W + (tn.x ?? 60)) / 2);
        const my = Math.round(((fn.y ?? 60) + (tn.y ?? 60) + NODE_H) / 2);
        const badge = e.autoTrigger && e.varExpr ? '⚡ ' : (e.varExpr ? '🔒 ' : '');
        const baseText = e.label || (e.varExpr ? e.varExpr.slice(0, 14) : (e.conditionHint ? e.conditionHint.slice(0, 12) : '→'));
        const text = `${badge}${baseText}`;
        const isSelected = _state.selectedType === 'edge' && _state.selectedId === e.id;
        const tipParts = [e.label, e.varExpr ? `变量条件: ${e.varExpr}${e.autoTrigger ? ' (自动触发)' : ''}` : '', e.conditionHint].filter(Boolean);
        return `<div class="stge-bt-edge-label stge-sg-edge-label ${isSelected ? 'is-selected' : ''}" data-edge-id="${escapeHtml(e.id)}" style="left:${mx}px;top:${my}px;" title="${escapeHtml(tipParts.join(' | ') || '点击编辑连线条件')}">${escapeHtml(text)}</div>`;
    }).join('');

    const cardsHtml = _state.graph.nodes.map(n => {
        const km = KIND_META[n.kind] || KIND_META.normal;
        const isCurrent = n.id === _state.activeNodeId;
        const isVisited = visitedSet.has(n.id);
        const isStart = n.id === _state.graph.startNodeId;
        const isSelected = _state.selectedType === 'node' && _state.selectedId === n.id;
        const enabledModCount = (n.modules || []).filter(m => m.enabled && m.content.trim()).length;
        const totalModCount = (n.modules || []).length;
        const cls = [
            'stge-bt-node',
            'stge-sg-node',
            `is-kind-${n.kind}`,
            isCurrent ? 'is-current' : '',
            (!isCurrent && isVisited) ? 'is-visited' : '',
            isSelected ? 'is-selected' : '',
        ].filter(Boolean).join(' ');

        return `
            <div class="${cls}" data-node-id="${escapeHtml(n.id)}" style="left:${Math.round(n.x ?? 60)}px;top:${Math.round(n.y ?? 60)}px;width:${NODE_W}px;height:${NODE_H}px;">
                <div class="stge-sg-node-top">
                    <i class="${km.icon} stge-bt-node-ico"></i>
                    <span class="stge-sg-node-title">${escapeHtml(n.title)}</span>
                    ${isStart ? '<span class="stge-sg-badge is-start">起点</span>' : ''}
                    ${isCurrent ? '<span class="stge-sg-badge is-now">当前</span>' : ''}
                </div>
                <div class="stge-sg-node-meta">
                    <span class="stge-sg-node-id">${escapeHtml(n.id)}</span>
                    <span>${enabledModCount}/${totalModCount} 模块${n.maxTurns > 0 ? ` · ≤${n.maxTurns}幕` : ''}</span>
                </div>
                <div class="stge-sg-port-out" data-port-from="${escapeHtml(n.id)}" title="拖出连线到下一个节点"></div>
            </div>
        `;
    }).join('');

    const emptyHtml = _state.graph.nodes.length === 0
        ? `<div class="stge-sg-empty">当前作用域还没有剧情节点。<br/>点击上方「新建节点」开始编排你的作品，或让 AI 通过 MCP 写入节点图。</div>`
        : '';

    nodesWrap.innerHTML = edgeLabelsHtml + cardsHtml + emptyHtml;

    nodesWrap.querySelectorAll('.stge-sg-edge-label').forEach(lbl => {
        lbl.addEventListener('click', (e) => {
            e.stopPropagation();
            _state.selectedType = 'edge';
            _state.selectedId = lbl.dataset.edgeId;
            renderCanvas();
            renderInspector();
        });
    });

    nodesWrap.querySelectorAll('.stge-sg-port-out').forEach(port => {
        port.addEventListener('mousedown', (e) => {
            e.stopPropagation();
            e.preventDefault();
            _state.connectingFromId = port.dataset.portFrom;
            _state.connectingMouse = clientToStage(e.clientX, e.clientY);
            renderEdgesOnly();
        });
    });

    nodesWrap.querySelectorAll('.stge-sg-node').forEach(card => {
        card.addEventListener('mousedown', (e) => {
            if (e.button !== 0 || e.target.closest('.stge-sg-port-out')) return;
            e.stopPropagation();
            const node = _state.graph.nodes.find(n => n.id === card.dataset.nodeId);
            if (!node) return;
            _dragNode = {
                node,
                startX: e.clientX,
                startY: e.clientY,
                origX: node.x ?? 60,
                origY: node.y ?? 60,
                moved: false,
            };
        });
    });
}

function renderModuleListHtml(modules, scopePrefix) {
    if (!modules.length) {
        return `<div class="stge-sg-mod-empty">暂无注入模块。点击「添加模块」或「套用剧本模板」开始编写。</div>`;
    }
    return modules.map((m, idx) => `
        <div class="stge-sg-mod-card ${m.enabled ? '' : 'is-disabled'}" data-mod-idx="${idx}">
            <div class="stge-sg-mod-head">
                <input type="checkbox" class="stge-sg-mod-enable" ${m.enabled ? 'checked' : ''} title="启用/禁用此模块" />
                <input type="text" class="text_pole stge-sg-mod-name" value="${escapeHtml(m.name)}" placeholder="模块名称" />
                <button type="button" class="menu_button stge-sg-icon-btn" data-mod-act="up" ${idx === 0 ? 'disabled' : ''} title="上移"><i class="fa-solid fa-arrow-up"></i></button>
                <button type="button" class="menu_button stge-sg-icon-btn" data-mod-act="down" ${idx === modules.length - 1 ? 'disabled' : ''} title="下移"><i class="fa-solid fa-arrow-down"></i></button>
                <button type="button" class="menu_button stge-sg-icon-btn is-danger" data-mod-act="del" title="删除模块"><i class="fa-solid fa-trash"></i></button>
            </div>
            <div class="stge-sg-mod-loc">
                <select class="text_pole stge-sg-mod-pos" title="注入位置">
                    ${Object.entries(POS_LABELS).map(([k, lbl]) => `<option value="${k}" ${m.position === k ? 'selected' : ''}>${lbl}</option>`).join('')}
                </select>
                <input type="number" class="text_pole stge-sg-mod-depth" min="0" max="99" value="${m.depth}" ${m.position !== 'in_chat' ? 'disabled' : ''} title="注入深度 (0~99)" />
                <select class="text_pole stge-sg-mod-role" title="注入角色">
                    ${Object.entries(ROLE_LABELS).map(([k, lbl]) => `<option value="${k}" ${m.role === k ? 'selected' : ''}>${lbl}</option>`).join('')}
                </select>
            </div>
            <textarea class="text_pole stge-sg-mod-content" rows="4" placeholder="输入本模块要注入给 AI 的剧本、文风、角色状态或规则…">${escapeHtml(m.content)}</textarea>
        </div>
    `).join('');
}

function bindModuleListEvents(container, modules, onChange) {
    container.querySelectorAll('.stge-sg-mod-card').forEach(card => {
        const idx = Number(card.dataset.modIdx);
        const mod = modules[idx];
        if (!mod) return;

        card.querySelector('.stge-sg-mod-enable')?.addEventListener('change', (e) => {
            mod.enabled = Boolean(e.target.checked);
            card.classList.toggle('is-disabled', !mod.enabled);
            onChange({ rerenderInspector: false });
        });
        card.querySelector('.stge-sg-mod-name')?.addEventListener('input', (e) => {
            mod.name = e.target.value;
            onChange({ rerenderInspector: false, immediate: false });
        });
        card.querySelector('.stge-sg-mod-pos')?.addEventListener('change', (e) => {
            mod.position = normalizeStoryPosition(e.target.value);
            const depthInput = card.querySelector('.stge-sg-mod-depth');
            if (depthInput) depthInput.disabled = mod.position !== 'in_chat';
            onChange({ rerenderInspector: false });
        });
        card.querySelector('.stge-sg-mod-depth')?.addEventListener('change', (e) => {
            mod.depth = normalizeStoryDepth(e.target.value, 1);
            e.target.value = String(mod.depth);
            onChange({ rerenderInspector: false });
        });
        card.querySelector('.stge-sg-mod-role')?.addEventListener('change', (e) => {
            mod.role = normalizeStoryRole(e.target.value);
            onChange({ rerenderInspector: false });
        });
        card.querySelector('.stge-sg-mod-content')?.addEventListener('input', (e) => {
            mod.content = e.target.value;
            onChange({ rerenderInspector: false, immediate: false });
        });
        card.querySelectorAll('[data-mod-act]').forEach(btn => {
            btn.addEventListener('click', () => {
                const act = btn.dataset.modAct;
                if (act === 'up' && idx > 0) {
                    [modules[idx - 1], modules[idx]] = [modules[idx], modules[idx - 1]];
                } else if (act === 'down' && idx < modules.length - 1) {
                    [modules[idx + 1], modules[idx]] = [modules[idx], modules[idx + 1]];
                } else if (act === 'del') {
                    modules.splice(idx, 1);
                }
                onChange({ rerenderInspector: true });
            });
        });
    });
}

function renderInspector() {
    const panel = _hostEl?.querySelector('#stge-sg-inspector');
    if (!panel || !_state.graph) return;

    if (!_state.selectedType) {
        panel.hidden = true;
        panel.innerHTML = '';
        return;
    }

    panel.hidden = false;

    if (_state.selectedType === 'global') {
        const g = _state.graph;
        const exitCfg = g.exitPromptConfig || { ...DEFAULT_EXIT_PROMPT_CONFIG };
        panel.innerHTML = `
            <div class="stge-sg-insp-head">
                <strong><i class="fa-solid fa-sliders"></i> 全局模块与出口配置</strong>
                <button type="button" class="menu_button stge-sg-icon-btn" id="stge-sg-insp-close"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="stge-sg-insp-body">
                <label class="stge-sg-field">
                    <span>作品标题</span>
                    <input type="text" class="text_pole" id="stge-sg-g-title" value="${escapeHtml(g.title)}" placeholder="可选，用于导出与展示" />
                </label>
                <div class="stge-sg-section-title">出口路牌（@node 过渡引导）注入设置</div>
                <label class="stge-sg-toggle">
                    <input type="checkbox" id="stge-sg-exit-en" ${exitCfg.enabled !== false ? 'checked' : ''} />
                    <span>自动注入当前节点的出口路牌与收束提醒</span>
                </label>
                <div class="stge-sg-mod-loc">
                    <select class="text_pole" id="stge-sg-exit-pos">
                        ${Object.entries(POS_LABELS).map(([k, lbl]) => `<option value="${k}" ${exitCfg.position === k ? 'selected' : ''}>${lbl}</option>`).join('')}
                    </select>
                    <input type="number" class="text_pole" id="stge-sg-exit-depth" min="0" max="99" value="${exitCfg.depth}" ${exitCfg.position !== 'in_chat' ? 'disabled' : ''} />
                    <select class="text_pole" id="stge-sg-exit-role">
                        ${Object.entries(ROLE_LABELS).map(([k, lbl]) => `<option value="${k}" ${exitCfg.role === k ? 'selected' : ''}>${lbl}</option>`).join('')}
                    </select>
                </div>

                <div class="stge-sg-section-bar">
                    <span class="stge-sg-section-title">全局常驻模块（全剧生效）</span>
                    <button type="button" class="menu_button stge-bt-btn" id="stge-sg-add-gmod"><i class="fa-solid fa-plus"></i> 添加模块</button>
                </div>
                <div id="stge-sg-gmod-list">${renderModuleListHtml(g.globalModules, 'global')}</div>
            </div>
        `;
        panel.querySelector('#stge-sg-insp-close')?.addEventListener('click', () => {
            _state.selectedType = null;
            renderInspector();
        });
        panel.querySelector('#stge-sg-g-title')?.addEventListener('input', (e) => {
            g.title = e.target.value;
            saveGraph({ immediate: false });
        });
        panel.querySelector('#stge-sg-exit-en')?.addEventListener('change', (e) => {
            g.exitPromptConfig.enabled = Boolean(e.target.checked);
            saveGraph();
        });
        panel.querySelector('#stge-sg-exit-pos')?.addEventListener('change', (e) => {
            g.exitPromptConfig.position = normalizeStoryPosition(e.target.value);
            const di = panel.querySelector('#stge-sg-exit-depth');
            if (di) di.disabled = g.exitPromptConfig.position !== 'in_chat';
            saveGraph();
        });
        panel.querySelector('#stge-sg-exit-depth')?.addEventListener('change', (e) => {
            g.exitPromptConfig.depth = normalizeStoryDepth(e.target.value, 0);
            e.target.value = String(g.exitPromptConfig.depth);
            saveGraph();
        });
        panel.querySelector('#stge-sg-exit-role')?.addEventListener('change', (e) => {
            g.exitPromptConfig.role = normalizeStoryRole(e.target.value);
            saveGraph();
        });
        panel.querySelector('#stge-sg-add-gmod')?.addEventListener('click', () => {
            g.globalModules.push(normalizeStoryModule({
                id: `global_${Date.now().toString(36)}`,
                name: '全局作品基调',
                position: 'before_chat',
                depth: 4,
                role: 'system',
                content: '',
            }, g.globalModules.length));
            saveGraph();
            renderInspector();
        });
        bindModuleListEvents(panel.querySelector('#stge-sg-gmod-list'), g.globalModules, ({ rerenderInspector, immediate = true }) => {
            saveGraph({ immediate });
            if (rerenderInspector) renderInspector();
        });
        return;
    }

    if (_state.selectedType === 'edge') {
        const edge = _state.graph.edges.find(e => e.id === _state.selectedId);
        if (!edge) { _state.selectedType = null; renderInspector(); return; }
        const fn = _state.graph.nodes.find(n => n.id === edge.from);
        const tn = _state.graph.nodes.find(n => n.id === edge.to);
        panel.innerHTML = `
            <div class="stge-sg-insp-head">
                <strong><i class="fa-solid fa-arrow-right-long"></i> 连线条件编辑</strong>
                <button type="button" class="menu_button stge-sg-icon-btn" id="stge-sg-insp-close"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="stge-sg-insp-body">
                <div class="stge-sg-edge-route">
                    <span>${escapeHtml(fn?.title || edge.from)}</span>
                    <i class="fa-solid fa-arrow-right"></i>
                    <span>${escapeHtml(tn?.title || edge.to)}</span>
                </div>
                <div class="stge-sg-code-hint">
                    <div>选项直跳：<code>@choice(A: 文案 -> ${escapeHtml(edge.to)})</code></div>
                    <div>手动切幕：<code>@node(${escapeHtml(edge.to)})</code></div>
                </div>
                <label class="stge-sg-field">
                    <span>画布短标签</span>
                    <input type="text" class="text_pole" id="stge-sg-e-label" value="${escapeHtml(edge.label)}" placeholder="例如：直面追问 / 保持沉默" />
                </label>
                <label class="stge-sg-field">
                    <span>变量条件表达式（可选，同 @if 语法，支持 turns）</span>
                    <input type="text" class="text_pole" id="stge-sg-e-var" value="${escapeHtml(edge.varExpr || '')}" placeholder="例如：女主.好感 >= 60 && turns >= 2" />
                </label>
                <div class="stge-sg-grid-2">
                    <label class="stge-sg-field" style="flex-direction:row;align-items:center;gap:6px;cursor:pointer;">
                        <input type="checkbox" id="stge-sg-e-auto" ${edge.autoTrigger ? 'checked' : ''} />
                        <span>满足条件自动切幕</span>
                    </label>
                    <label class="stge-sg-field">
                        <span>自动触发优先级</span>
                        <input type="number" class="text_pole" id="stge-sg-e-prio" value="${Number(edge.priority) || 0}" step="1" />
                    </label>
                </div>
                <label class="stge-sg-field">
                    <span>触发条件路牌（注入给 AI 判断何时落 @choice / @node）</span>
                    <textarea class="text_pole" id="stge-sg-e-cond" rows="3" placeholder="例如：当玩家在对话中直接拆穿她的谎言，或选择「追问真相」分支时触发">${escapeHtml(edge.conditionHint)}</textarea>
                </label>
                <button type="button" class="menu_button stge-bt-btn is-danger" id="stge-sg-e-del"><i class="fa-solid fa-trash"></i> 删除此连线</button>
            </div>
        `;
        panel.querySelector('#stge-sg-insp-close')?.addEventListener('click', () => {
            _state.selectedType = null;
            renderCanvas();
            renderInspector();
        });
        panel.querySelector('#stge-sg-e-label')?.addEventListener('input', (e) => {
            edge.label = e.target.value;
            saveGraph({ immediate: false });
            renderCanvas();
        });
        panel.querySelector('#stge-sg-e-var')?.addEventListener('input', (e) => {
            edge.varExpr = e.target.value.trim();
            saveGraph({ immediate: false });
            renderCanvas();
        });
        panel.querySelector('#stge-sg-e-auto')?.addEventListener('change', (e) => {
            edge.autoTrigger = Boolean(e.target.checked);
            saveGraph();
            renderCanvas();
        });
        panel.querySelector('#stge-sg-e-prio')?.addEventListener('input', (e) => {
            edge.priority = Number(e.target.value) || 0;
            saveGraph({ immediate: false });
        });
        panel.querySelector('#stge-sg-e-cond')?.addEventListener('input', (e) => {
            edge.conditionHint = e.target.value;
            saveGraph({ immediate: false });
        });
        panel.querySelector('#stge-sg-e-del')?.addEventListener('click', () => {
            _state.graph.edges = _state.graph.edges.filter(x => x.id !== edge.id);
            _state.selectedType = null;
            _state.selectedId = null;
            saveGraph();
            renderAll();
        });
        return;
    }

    if (_state.selectedType === 'node') {
        const node = _state.graph.nodes.find(n => n.id === _state.selectedId);
        if (!node) { _state.selectedType = null; renderInspector(); return; }
        const isStart = _state.graph.startNodeId === node.id;
        panel.innerHTML = `
            <div class="stge-sg-insp-head">
                <strong><i class="${(KIND_META[node.kind] || KIND_META.normal).icon}"></i> 节点剧本编辑</strong>
                <button type="button" class="menu_button stge-sg-icon-btn" id="stge-sg-insp-close"><i class="fa-solid fa-xmark"></i></button>
            </div>
            <div class="stge-sg-insp-body">
                <div class="stge-sg-grid-2">
                    <label class="stge-sg-field">
                        <span>节点 ID（用于 @node）</span>
                        <input type="text" class="text_pole" id="stge-sg-n-id" value="${escapeHtml(node.id)}" />
                    </label>
                    <label class="stge-sg-field">
                        <span>节点标题</span>
                        <input type="text" class="text_pole" id="stge-sg-n-title" value="${escapeHtml(node.title)}" />
                    </label>
                </div>
                <div class="stge-sg-grid-2">
                    <label class="stge-sg-field">
                        <span>节点类型</span>
                        <select class="text_pole" id="stge-sg-n-kind">
                            ${STORY_NODE_KINDS.map(k => `<option value="${k}" ${node.kind === k ? 'selected' : ''}>${KIND_META[k].label}</option>`).join('')}
                        </select>
                    </label>
                    <label class="stge-sg-field">
                        <span>建议停留幕数（0 不限）</span>
                        <input type="number" class="text_pole" id="stge-sg-n-turns" min="0" max="99" value="${node.maxTurns}" />
                    </label>
                </div>
                <div class="stge-sg-node-actions">
                    <button type="button" class="menu_button stge-bt-btn" id="stge-sg-n-setstart" ${isStart ? 'disabled' : ''}><i class="fa-solid fa-flag"></i> ${isStart ? '已是起点' : '设为起点'}</button>
                    <button type="button" class="menu_button stge-bt-btn" id="stge-sg-n-debug" title="把当前对话进度直接切到此节点以测试本幕演出"><i class="fa-solid fa-bug"></i> 设为当前进度</button>
                    <button type="button" class="menu_button stge-bt-btn is-danger" id="stge-sg-n-del"><i class="fa-solid fa-trash"></i> 删除</button>
                </div>

                <div class="stge-sg-section-bar">
                    <span class="stge-sg-section-title">本节点注入模块（${node.modules.length}）</span>
                    <div class="stge-sg-section-btns">
                        <button type="button" class="menu_button stge-bt-btn" id="stge-sg-n-preset" title="一键添加剧本逻辑/文风节奏/角色状态/硬红线 4 个常用模块"><i class="fa-solid fa-layer-group"></i> 套用模板</button>
                        <button type="button" class="menu_button stge-bt-btn" id="stge-sg-n-addmod"><i class="fa-solid fa-plus"></i> 添加模块</button>
                    </div>
                </div>
                <div id="stge-sg-nmod-list">${renderModuleListHtml(node.modules, node.id)}</div>
            </div>
        `;

        panel.querySelector('#stge-sg-insp-close')?.addEventListener('click', () => {
            _state.selectedType = null;
            _state.selectedId = null;
            renderCanvas();
            renderInspector();
        });
        panel.querySelector('#stge-sg-n-id')?.addEventListener('change', (e) => {
            const newId = sanitizeStoryId(e.target.value, '');
            if (!newId || newId === node.id) { e.target.value = node.id; return; }
            if (_state.graph.nodes.some(x => x !== node && x.id === newId)) {
                window.toastr?.warning(`节点 ID「${newId}」已存在`, 'ST Galgame Engine');
                e.target.value = node.id;
                return;
            }
            const oldId = node.id;
            node.id = newId;
            if (_state.graph.startNodeId === oldId) _state.graph.startNodeId = newId;
            for (const ed of _state.graph.edges) {
                if (ed.from === oldId) ed.from = newId;
                if (ed.to === oldId) ed.to = newId;
            }
            _state.selectedId = newId;
            saveGraph();
            refreshRuntimeProgress();
            renderAll();
        });
        panel.querySelector('#stge-sg-n-title')?.addEventListener('input', (e) => {
            node.title = e.target.value;
            saveGraph({ immediate: false });
            renderCanvas();
        });
        panel.querySelector('#stge-sg-n-kind')?.addEventListener('change', (e) => {
            node.kind = e.target.value;
            saveGraph();
            renderCanvas();
        });
        panel.querySelector('#stge-sg-n-turns')?.addEventListener('change', (e) => {
            const n = Math.max(0, Math.min(99, Math.floor(Number(e.target.value) || 0)));
            node.maxTurns = n;
            e.target.value = String(n);
            saveGraph();
            renderCanvas();
        });
        panel.querySelector('#stge-sg-n-setstart')?.addEventListener('click', () => {
            _state.graph.startNodeId = node.id;
            saveGraph();
            refreshRuntimeProgress();
            renderAll();
        });
        panel.querySelector('#stge-sg-n-debug')?.addEventListener('click', () => setDebugCurrentNode(node.id));
        panel.querySelector('#stge-sg-n-del')?.addEventListener('click', () => {
            const delId = node.id;
            _state.graph.nodes = _state.graph.nodes.filter(x => x.id !== delId);
            _state.graph.edges = _state.graph.edges.filter(e => e.from !== delId && e.to !== delId);
            if (_state.graph.startNodeId === delId) {
                _state.graph.startNodeId = _state.graph.nodes[0]?.id || '';
            }
            _state.selectedType = null;
            _state.selectedId = null;
            saveGraph();
            refreshRuntimeProgress();
            renderAll();
        });
        panel.querySelector('#stge-sg-n-preset')?.addEventListener('click', () => {
            const existingNames = new Set(node.modules.map(m => m.name));
            let added = 0;
            for (const preset of STORY_MODULE_PRESETS) {
                if (existingNames.has(preset.name)) continue;
                node.modules.push(normalizeStoryModule({
                    ...preset,
                    id: `mod_${Date.now().toString(36)}_${added}`,
                }, node.modules.length));
                added++;
            }
            if (added > 0) {
                saveGraph();
                renderAll();
            } else {
                window.toastr?.info('常用剧本模板模块已全部存在', 'ST Galgame Engine');
            }
        });
        panel.querySelector('#stge-sg-n-addmod')?.addEventListener('click', () => {
            node.modules.push(normalizeStoryModule({
                id: `mod_${Date.now().toString(36)}`,
                name: `注入模块 ${node.modules.length + 1}`,
                position: 'in_chat',
                depth: 1,
                role: 'system',
                content: '',
            }, node.modules.length));
            saveGraph();
            renderAll();
        });

        bindModuleListEvents(panel.querySelector('#stge-sg-nmod-list'), node.modules, ({ rerenderInspector, immediate = true }) => {
            saveGraph({ immediate });
            if (immediate) renderCanvas();
            if (rerenderInspector) renderInspector();
        });
    }
}

function updateHeaderStats() {
    const enabledChk = _hostEl?.querySelector('#stge-sg-enabled');
    if (enabledChk && _state.graph) {
        enabledChk.checked = _state.graph.enabled !== false;
    }
    const statsEl = document.querySelector('#stge-bt-stats');
    if (statsEl && _hostEl && !_hostEl.hidden && _state.graph) {
        const g = _state.graph;
        const active = g.nodes.find(n => n.id === _state.activeNodeId);
        const statusStr = isStoryGraphActive(g)
            ? `当前：${active ? active.title : '未开始'}`
            : '未启用';
        statsEl.textContent = `${g.nodes.length} 个节点 · ${g.edges.length} 条连线 · ${statusStr}`;
    }
}

function renderAll() {
    updateHeaderStats();
    renderCanvas();
    renderInspector();
}

export function initStoryGraphEditor(deps) {
    _deps = deps;
}

export function mountStoryGraphEditor(hostEl, { autoCenter = true } = {}) {
    ensureDom(hostEl);
    loadGraphFromScope();
    renderAll();
    if (autoCenter) {
        const cur = _state.graph?.nodes?.find(n => n.id === _state.activeNodeId) || _state.graph?.nodes?.[0];
        if (cur) centerOnNode(cur);
        else applyTransform();
    } else {
        applyTransform();
    }
}

export function refreshStoryGraphEditor() {
    if (!_hostEl || _hostEl.hidden) return;
    if (_saveTimer) flushSaveGraph();
    loadGraphFromScope();
    renderAll();
}
