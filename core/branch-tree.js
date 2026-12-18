import { parseScriptWithErrors } from './script-parser.js';

export function extractCleanPreview(rawText, maxLen = 64) {
    const raw = String(rawText || '').trim();
    if (!raw) return '（空消息）';
    let text = raw
        .replace(/<\/?(?:vn_script|gal_data)>/gi, '')
        .replace(/<details[\s\S]*?<\/details>/gi, '')
        .replace(/\[\s*(?:bg|bgm|amb|sfx|show|hide|expr|cg|camera|filter|weather|choice|branch|endbranch|var)[^\]]*\]/gi, '')
        .replace(/@[a-zA-Z_\u4e00-\u9fff][\w\u4e00-\u9fff]*(?:\([^)]*\))?/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!text) text = raw.replace(/\s+/g, ' ').trim();
    return text.length > maxLen ? text.slice(0, maxLen) + '…' : text;
}

function normalizeMsgKey(msg) {
    const role = msg?.is_user ? 'U' : 'A';
    const text = String(msg?.mes || '').trim().replace(/\r\n/g, '\n');
    const head = text.length > 240 ? text.slice(0, 240) + '#' + text.length : text;
    return `${role}:${head}`;
}

function extractChoiceInfoFromMessage(msg, chatAnchors = {}) {
    const mes = String(msg?.mes || '');
    let anchor = '';
    let options = [];
    if (/@choice\s*\(/i.test(mes)) {
        try {
            const parsed = parseScriptWithErrors(mes);
            const ch = (parsed?.cues || []).find(c => c.type === 'choice');
            if (ch) {
                anchor = String(ch.anchor || '').trim();
                options = (ch.options || []).map(o => String(o?.label || o?.raw || '').trim()).filter(Boolean);
            }
        } catch { /* ignore */ }
    }
    if (!anchor && chatAnchors && typeof chatAnchors === 'object') {
        for (const [name, info] of Object.entries(chatAnchors)) {
            if (info && Number.isInteger(info.mesId) && info.mesId === msg._mesId) {
                anchor = name;
                if (options.length === 0 && Array.isArray(info.options)) options = info.options.slice();
                break;
            }
        }
    }
    const anchorChosen = (anchor && Array.isArray(chatAnchors?.[anchor]?.chosen))
        ? chatAnchors[anchor].chosen.slice()
        : [];
    return { anchor, options, anchorChosen };
}

export function buildBranchTree({
    chats = [],
    currentChatName = '',
    currentMesId = -1,
    branchTreeIndex = [],
    mode = 'story',
    expandedChats = [],
} = {}) {
    const expandedChatSet = expandedChats instanceof Set
        ? expandedChats
        : new Set(Array.isArray(expandedChats) ? expandedChats : []);
    let nextId = 1;
    const makeNode = (init = {}) => ({
        id: `n_${nextId++}`,
        mesId: -1,
        isUser: false,
        speaker: '',
        preview: '',
        bgTag: '',
        bgmTag: '',
        vars: {},
        selectedChoice: '',
        anchor: '',
        choiceOptions: [],
        chosenOptions: [],
        ending: null,
        chatNames: [],
        primaryChatName: '',
        isCurrent: false,
        isOnCurrentRoute: false,
        kind: 'normal', // root | anchor | choice | normal | leaf | unexplored
        edgeLabel: '',
        originChoice: null,
        displayTitle: '',
        collapsedCount: 0,
        children: [],
        _childMap: new Map(),
        ...init,
    });

    const virtualRoot = makeNode({ id: 'root_virtual', kind: 'root', preview: '故事起点' });

    const normalizedChats = (Array.isArray(chats) ? chats : [])
        .filter(c => c && Array.isArray(c.messages) && c.messages.length > 0);

    for (const chatObj of normalizedChats) {
        const chatName = String(chatObj.chatName || '当前对话');
        const meta = chatObj.metadata || {};
        const anchors = meta.stgeAnchors || {};
        const localVars = meta.variables || {};
        let parent = virtualRoot;

        for (let i = 0; i < chatObj.messages.length; i++) {
            const rawMsg = chatObj.messages[i];
            if (!rawMsg) continue;
            const msg = { ...rawMsg, _mesId: i };
            const key = normalizeMsgKey(msg);
            let node = parent._childMap.get(key);
            const snap = msg.extra?.galgameSnapshot || {};
            const chInfo = extractChoiceInfoFromMessage(msg, anchors);

            if (!node) {
                node = makeNode({
                    mesId: i,
                    isUser: Boolean(msg.is_user),
                    speaker: String(msg.name || (msg.is_user ? '玩家' : '角色')),
                    preview: extractCleanPreview(msg.mes),
                    bgTag: String(snap.bg?.tag || ''),
                    bgmTag: String(snap.bgm?.tag || snap.bgm?.name || ''),
                    vars: snap.vars && typeof snap.vars === 'object' ? { ...snap.vars } : {},
                    localVars: Object.keys(localVars).length > 0 ? { ...localVars } : {},
                    selectedChoice: String(snap.selectedChoice || ''),
                    anchor: chInfo.anchor,
                    choiceOptions: chInfo.options,
                    chosenOptions: chInfo.anchorChosen,
                    ending: snap.ending || null,
                    primaryChatName: chatName,
                });
                if (parent.choiceOptions?.length > 0 && msg.is_user) {
                    const userText = String(msg.mes || '').trim();
                    const matchedOpt = parent.choiceOptions.find(opt => userText === opt || userText.includes(opt));
                    node.edgeLabel = matchedOpt || extractCleanPreview(userText, 24);
                    node.originChoice = {
                        anchor: parent.anchor || '',
                        option: node.edgeLabel,
                        fromMesId: parent.mesId,
                    };
                } else if (parent.selectedChoice && msg.is_user) {
                    node.edgeLabel = parent.selectedChoice;
                    node.originChoice = {
                        anchor: parent.anchor || '',
                        option: parent.selectedChoice,
                        fromMesId: parent.mesId,
                    };
                }
                parent._childMap.set(key, node);
                parent.children.push(node);
            } else {
                if (!node.anchor && chInfo.anchor) node.anchor = chInfo.anchor;
                if (node.choiceOptions.length === 0 && chInfo.options.length > 0) node.choiceOptions = chInfo.options;
                for (const c of chInfo.anchorChosen) {
                    if (!node.chosenOptions.includes(c)) node.chosenOptions.push(c);
                }
                if (chatName === currentChatName) node.primaryChatName = chatName;
            }
            if (!node.chatNames.includes(chatName)) node.chatNames.push(chatName);
            if (chatName === currentChatName && i === currentMesId) {
                node.isCurrent = true;
                node.primaryChatName = chatName;
            }
            parent = node;
        }
    }

    // Attach unexplored choice placeholders on anchor/choice nodes
    const attachUnexplored = (node) => {
        for (const ch of node.children) attachUnexplored(ch);
        if (node.choiceOptions && node.choiceOptions.length > 0) {
            const explored = new Set([
                ...(node.chosenOptions || []),
                ...node.children.map(c => c.edgeLabel).filter(Boolean),
            ]);
            for (const opt of node.choiceOptions) {
                if (!explored.has(opt)) {
                    node.children.push(makeNode({
                        kind: 'unexplored',
                        mesId: node.mesId,
                        anchor: node.anchor,
                        optionLabel: opt,
                        edgeLabel: opt,
                        originChoice: { anchor: node.anchor || '', option: opt, fromMesId: node.mesId },
                        preview: `未探索分支：${opt}`,
                        primaryChatName: node.primaryChatName,
                        chatNames: [...node.chatNames],
                    }));
                }
            }
        }
    };
    attachUnexplored(virtualRoot);

    const buildDisplayTitle = (node) => {
        if (node.kind === 'root') return '故事起点';
        if (node.kind === 'unexplored') return node.optionLabel || '未探索选项';
        if (node.ending) return node.ending.title || '结局';
        if (node.anchor) return node.anchor;
        if (node.choiceOptions && node.choiceOptions.length > 0) {
            if (node.bgTag) {
                return node.choiceOptions.length > 1 ? `${node.bgTag} (${node.choiceOptions.length}选)` : node.bgTag;
            }
            const first = node.choiceOptions[0];
            const shortFirst = first.length > 8 ? first.slice(0, 8) + '…' : first;
            return node.choiceOptions.length > 1 ? `${shortFirst} (${node.choiceOptions.length}选)` : shortFirst;
        }
        if (node.mesId >= 0) {
            if (node.bgTag) return `#${node.mesId} ${node.bgTag}`;
            const snippet = node.preview && node.preview !== '（空消息）'
                ? (node.preview.length > 10 ? node.preview.slice(0, 10) + '…' : node.preview)
                : (node.speaker || '').slice(0, 8);
            return `#${node.mesId} ${snippet}`.trim();
        }
        return '故事起点';
    };

    // Strip internal _childMap and assign semantic kinds
    const finalize = (node, depth) => {
        delete node._childMap;
        if (node.kind !== 'unexplored') {
            if (depth === 0) node.kind = 'root';
            else if (node.ending) node.kind = 'ending';
            else if (node.anchor) node.kind = 'anchor';
            else if (node.choiceOptions.length > 0) node.kind = 'choice';
            else if (node.children.length === 0) node.kind = 'leaf';
            else node.kind = 'normal';
        }
        node.isOnCurrentRoute = Boolean(
            currentChatName
            && node.kind !== 'unexplored'
            && (depth === 0 || (node.chatNames || []).includes(currentChatName))
        );
        node.displayTitle = buildDisplayTitle(node);
        for (const ch of node.children) finalize(ch, depth + 1);
    };

    const root = virtualRoot;
    finalize(root, 0);

    if (mode === 'story') {
        const isBaseKeyNode = (n, isRoot) => (
            isRoot
            || n.mesId === 0
            || n.isCurrent
            || n.kind === 'anchor'
            || n.kind === 'choice'
            || n.kind === 'ending'
            || n.kind === 'unexplored'
            || n.children.length !== 1
            || Boolean(n.edgeLabel)
        );
        const markExpanded = (n, isRoot = false) => {
            const expandedMatch = !isBaseKeyNode(n, isRoot)
                && expandedChatSet.size > 0
                && (n.chatNames || []).some(c => expandedChatSet.has(c));
            n.expandedByRoute = expandedMatch;
            n.expandedRouteChat = expandedMatch
                ? ((n.chatNames || []).find(c => expandedChatSet.has(c)) || n.primaryChatName || '')
                : '';
            for (const ch of n.children) markExpanded(ch, false);
        };
        markExpanded(root, true);
        const isKeyNode = (n, isRoot) => isBaseKeyNode(n, isRoot) || Boolean(n.expandedByRoute);
        const collapse = (node, isRoot = false) => {
            const nextChildren = [];
            for (let ch of node.children) {
                let skipped = 0;
                let edgeLabel = ch.edgeLabel || '';
                let originChoice = ch.originChoice || null;
                while (ch && !isKeyNode(ch, false) && ch.children.length === 1) {
                    skipped += 1;
                    ch = ch.children[0];
                    if (!edgeLabel && ch.edgeLabel) edgeLabel = ch.edgeLabel;
                    if (!originChoice && ch.originChoice) originChoice = ch.originChoice;
                }
                if (ch) {
                    ch.collapsedCount = (ch.collapsedCount || 0) + skipped;
                    if (edgeLabel && !ch.edgeLabel) ch.edgeLabel = edgeLabel;
                    if (originChoice && !ch.originChoice) ch.originChoice = originChoice;
                    collapse(ch, false);
                    nextChildren.push(ch);
                }
            }
            node.children = nextChildren;
        };
        collapse(root, true);
    }

    return root;
}

export function computeTreeLayout(root, { direction = 'horizontal' } = {}) {
    const isH = direction !== 'vertical';
    const nodeW = 180;
    const nodeH = 44;
    const gapX = isH ? 88 : 28;
    const gapY = isH ? 20 : 62;
    const pad = 48;

    let leafCursor = 0;
    const nodes = [];
    const edges = [];

    const place = (node, depth) => {
        let primaryPos = 0;
        if (!node.children || node.children.length === 0) {
            primaryPos = leafCursor;
            leafCursor += 1;
        } else {
            const childCoords = node.children.map(ch => place(ch, depth + 1));
            primaryPos = (childCoords[0] + childCoords[childCoords.length - 1]) / 2;
        }
        const x = isH ? pad + depth * (nodeW + gapX) : pad + primaryPos * (nodeW + gapX);
        const y = isH ? pad + primaryPos * (nodeH + gapY) : pad + depth * (nodeH + gapY);
        const placed = { ...node, x, y, width: nodeW, height: nodeH, depth };
        nodes.push(placed);
        return primaryPos;
    };

    place(root, 0);
    const byId = new Map(nodes.map(n => [n.id, n]));
    const currentNode = nodes.find(n => n.isCurrent);
    const currentNodeMesId = currentNode ? currentNode.mesId : -1;

    for (const n of nodes) {
        for (const ch of n.children || []) {
            const target = byId.get(ch.id);
            if (!target) continue;
            let x1, y1, x2, y2, d, labelX, labelY;
            if (isH) {
                x1 = n.x + n.width;
                y1 = n.y + n.height / 2;
                x2 = target.x;
                y2 = target.y + target.height / 2;
                const mx = (x1 + x2) / 2;
                d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
                labelX = mx;
                labelY = (y1 + y2) / 2;
            } else {
                x1 = n.x + n.width / 2;
                y1 = n.y + n.height;
                x2 = target.x + target.width / 2;
                y2 = target.y;
                const my = (y1 + y2) / 2;
                d = `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
                labelX = (x1 + x2) / 2;
                labelY = my;
            }
            const isFirstExpanded = Boolean(target.expandedByRoute && !n.expandedByRoute);
            const labelParts = [];
            if (target.edgeLabel) labelParts.push(target.edgeLabel);
            if (target.collapsedCount > 0) labelParts.push(`…${target.collapsedCount}楼`);
            else if (isFirstExpanded) labelParts.push('收起');
            edges.push({
                from: n.id,
                to: target.id,
                d,
                label: labelParts.join(' · '),
                labelX,
                labelY,
                dashed: target.kind === 'unexplored',
                isCurrentPath: Boolean(n.isOnCurrentRoute && target.isOnCurrentRoute),
                isCurrentAhead: Boolean(n.isOnCurrentRoute && target.isOnCurrentRoute && currentNodeMesId >= 0 && target.mesId > currentNodeMesId),
                collapsedCount: target.collapsedCount || 0,
                canExpand: target.collapsedCount > 0 && Boolean(target.primaryChatName || (target.chatNames || [])[0]),
                canCollapse: isFirstExpanded && Boolean(target.expandedRouteChat),
                routeChat: isFirstExpanded
                    ? target.expandedRouteChat
                    : (target.primaryChatName || (target.chatNames || [])[0] || ''),
            });
        }
    }

    const maxX = nodes.reduce((m, n) => Math.max(m, n.x + n.width), 400);
    const maxY = nodes.reduce((m, n) => Math.max(m, n.y + n.height), 300);
    return {
        nodes,
        edges,
        width: maxX + pad,
        height: maxY + pad,
        direction: isH ? 'horizontal' : 'vertical',
    };
}
