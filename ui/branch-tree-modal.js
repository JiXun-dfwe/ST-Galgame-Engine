import { getRequestHeaders } from '../core/st-context.js';
import { buildBranchTree, computeTreeLayout } from '../core/branch-tree.js';
import { escapeHtml, scrollMessageIntoChat } from '../core/utils.js';
import { initStoryGraphEditor, mountStoryGraphEditor, refreshStoryGraphEditor } from './story-graph-editor.js';

export { refreshStoryGraphEditor };

let _deps = null;
let _modalEl = null;
let _state = {
    open: false,
    activeTab: 'branch', // 'branch' | 'story'
    mode: 'story', // story | full
    direction: 'horizontal', // horizontal | vertical
    search: '',
    chats: [],
    currentChatName: '',
    currentMesId: -1,
    treeRoot: null,
    layout: null,
    selectedId: null,
    detailOpen: false,
    savesOpen: false,
    scopeKey: '',
    scopeAvatars: [],
    expandedChats: new Set(),
    panX: 24,
    panY: 24,
    scale: 1,
};

export function initBranchTreeModal(deps) {
    _deps = deps;
    initStoryGraphEditor(deps);
}

export function isBranchTreeModalOpen() {
    return Boolean(_state.open && _modalEl && _modalEl.classList.contains('is-open'));
}

async function fetchAllScopeChats(ctx) {
    const isGroup = Boolean(ctx?.groupId);
    const headers = getRequestHeaders();
    const liveChat = Array.isArray(ctx?.chat) ? ctx.chat : [];
    const liveMeta = ctx?.chatMetadata || {};

    let currentChatName = '';
    let chatList = [];

    if (isGroup) {
        const group = (ctx.groups || []).find(g => String(g.id) === String(ctx.groupId));
        currentChatName = String(group?.chat_id || '当前群聊');
        const ids = Array.isArray(group?.chats) ? group.chats : [currentChatName];
        for (const id of ids.slice(0, 30)) {
            if (id === currentChatName) {
                chatList.push({ chatName: id, messages: liveChat, metadata: liveMeta });
                continue;
            }
            try {
                const resp = await fetch('/api/chats/group/get', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ id }),
                });
                if (!resp.ok) continue;
                const data = await resp.json();
                if (Array.isArray(data) && data.length > 0) {
                    const hasHeader = data[0] && (data[0].chat_metadata || data[0].user_name !== undefined);
                    chatList.push({
                        chatName: id,
                        messages: hasHeader ? data.slice(1) : data,
                        metadata: hasHeader ? (data[0].chat_metadata || {}) : {},
                    });
                }
            } catch { /* ignore */ }
        }
    } else {
        const ch = (ctx?.characterId !== undefined && Array.isArray(ctx?.characters))
            ? ctx.characters[ctx.characterId]
            : null;
        currentChatName = String(ch?.chat || '当前对话').replace(/\.jsonl$/i, '');
        if (!ch?.avatar) {
            return { currentChatName, chats: [{ chatName: currentChatName, messages: liveChat, metadata: liveMeta }] };
        }
        let fileEntries = [];
        try {
            const resp = await fetch('/api/characters/chats', {
                method: 'POST',
                headers,
                body: JSON.stringify({ avatar_url: ch.avatar }),
            });
            if (resp.ok) {
                const raw = await resp.json();
                fileEntries = Array.isArray(raw) ? raw : Object.values(raw || {});
            }
        } catch { /* ignore */ }

        const names = fileEntries
            .map(e => String(e?.file_name || e || '').replace(/\.jsonl$/i, '').trim())
            .filter(Boolean);
        if (!names.includes(currentChatName)) names.unshift(currentChatName);

        for (const name of names.slice(0, 30)) {
            if (name === currentChatName) {
                chatList.push({ chatName: name, messages: liveChat, metadata: liveMeta });
                continue;
            }
            try {
                const resp = await fetch('/api/chats/get', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ ch_name: ch.name, file_name: name, avatar_url: ch.avatar }),
                });
                if (!resp.ok) continue;
                const data = await resp.json();
                if (Array.isArray(data) && data.length > 0) {
                    const hasHeader = data[0] && (data[0].chat_metadata || data[0].user_name !== undefined);
                    chatList.push({
                        chatName: name,
                        messages: hasHeader ? data.slice(1) : data,
                        metadata: hasHeader ? (data[0].chat_metadata || {}) : {},
                    });
                }
            } catch { /* ignore */ }
        }
    }

    if (chatList.length === 0 && liveChat.length > 0) {
        chatList.push({ chatName: currentChatName || '当前对话', messages: liveChat, metadata: liveMeta });
    }
    return { currentChatName, chats: chatList };
}

async function stConfirm(ctx, title, message) {
    const c = ctx?.Popup?.show?.confirm ? ctx : (window.SillyTavern?.getContext?.() || ctx || {});
    try {
        if (c?.Popup?.show?.confirm) {
            const res = await c.Popup.show.confirm(title, message);
            const okVal = c.POPUP_RESULT?.AFFIRMATIVE ?? 1;
            return res === okVal || res === true;
        }
        if (typeof c?.callGenericPopup === 'function') {
            const type = c.POPUP_TYPE?.CONFIRM ?? 2;
            const res = await c.callGenericPopup(`<h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p>`, type);
            const okVal = c.POPUP_RESULT?.AFFIRMATIVE ?? 1;
            return res === okVal || res === true;
        }
    } catch (err) {
        console.error('[STGE] stConfirm failed:', err);
        window.toastr?.error(`确认弹窗调用失败：${err?.message || err}`, 'ST Galgame Engine');
    }
    return false;
}

async function stPrompt(ctx, title, message, defaultValue = '') {
    if (ctx?.Popup?.show?.input) {
        return await ctx.Popup.show.input(title, message, defaultValue);
    }
    if (typeof ctx?.callGenericPopup === 'function') {
        const type = ctx.POPUP_TYPE?.INPUT ?? 3;
        const res = await ctx.callGenericPopup(`<h3>${escapeHtml(title)}</h3><p>${escapeHtml(message)}</p>`, type, defaultValue);
        return (res === false || res === null || res === undefined) ? null : String(res);
    }
    return null;
}

function getScopeKey(ctx) {
    if (ctx?.groupId) return `group:${ctx.groupId}`;
    const ch = (ctx?.characterId !== undefined && Array.isArray(ctx?.characters))
        ? ctx.characters[ctx.characterId]
        : null;
    return ch?.avatar ? `char:${ch.avatar}` : 'default';
}

function collectScopeAvatars(ctx) {
    const list = [];
    const seen = new Set();
    const pushAvatar = (name, avatar) => {
        const av = String(avatar || '').trim();
        if (!av || seen.has(av)) return;
        seen.add(av);
        list.push({
            name: String(name || av.replace(/\.[^.]+$/, '')),
            url: `/thumbnail?type=avatar&file=${encodeURIComponent(av)}`,
            fallback: `/characters/${encodeURIComponent(av)}`,
        });
    };
    const chars = Array.isArray(ctx?.characters) ? ctx.characters : [];
    if (ctx?.groupId) {
        const group = (ctx.groups || []).find(g => String(g.id) === String(ctx.groupId));
        const members = Array.isArray(group?.members) ? group.members : [];
        for (const av of members) {
            const matched = chars.find(c => c && c.avatar === av);
            pushAvatar(matched?.name || av, av);
        }
    } else if (ctx?.characterId !== undefined && chars[ctx.characterId]) {
        const ch = chars[ctx.characterId];
        pushAvatar(ch.name, ch.avatar);
    }
    return list;
}

function getBranchAliases() {
    const s = _deps?.getSettings?.() || {};
    const map = s.branchAliases && typeof s.branchAliases === 'object' ? s.branchAliases : {};
    const scoped = map[_state.scopeKey];
    return scoped && typeof scoped === 'object' ? scoped : {};
}

function setBranchAlias(chatName, alias) {
    const s = _deps?.getSettings?.();
    if (!s || !chatName) return;
    if (!s.branchAliases || typeof s.branchAliases !== 'object') s.branchAliases = {};
    if (!s.branchAliases[_state.scopeKey] || typeof s.branchAliases[_state.scopeKey] !== 'object') {
        s.branchAliases[_state.scopeKey] = {};
    }
    const clean = String(alias || '').trim();
    if (clean) s.branchAliases[_state.scopeKey][chatName] = clean;
    else delete s.branchAliases[_state.scopeKey][chatName];
    _deps?.saveSettings?.();
}

function summarizeChatRoute(chatObj) {
    const msgs = Array.isArray(chatObj?.messages) ? chatObj.messages : [];
    let lastEnding = '';
    let lastChoice = '';
    for (let i = msgs.length - 1; i >= 0; i--) {
        const snap = msgs[i]?.extra?.galgameSnapshot || {};
        if (!lastEnding && snap.ending?.title) lastEnding = `结局：${snap.ending.title}`;
        if (!lastChoice && snap.selectedChoice) lastChoice = `选「${snap.selectedChoice}」`;
        if (lastEnding && lastChoice) break;
    }
    return {
        floorCount: msgs.length,
        hint: lastEnding || lastChoice || '',
    };
}

async function deleteTargetChat(ctx, chatName) {
    if (!chatName) return false;
    if (chatName === _state.currentChatName) {
        window.toastr?.warning('当前正在查看该存档，请先切换到其他存档后再删除', 'ST Galgame Engine');
        return false;
    }
    const headers = getRequestHeaders();
    try {
        if (ctx?.groupId) {
            const resp = await fetch('/api/chats/group/delete', {
                method: 'POST',
                headers,
                body: JSON.stringify({ id: chatName }),
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const group = (ctx.groups || []).find(g => String(g.id) === String(ctx.groupId));
            if (group && Array.isArray(group.chats)) {
                const idx = group.chats.indexOf(chatName);
                if (idx !== -1) group.chats.splice(idx, 1);
            }
        } else {
            const ch = (ctx?.characterId !== undefined && Array.isArray(ctx?.characters))
                ? ctx.characters[ctx.characterId]
                : null;
            if (!ch?.avatar) throw new Error('未找到当前角色信息');
            const chatfile = chatName.endsWith('.jsonl') ? chatName : `${chatName}.jsonl`;
            const resp = await fetch('/api/chats/delete', {
                method: 'POST',
                headers,
                body: JSON.stringify({ chatfile, avatar_url: ch.avatar }),
            });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        }
        setBranchAlias(chatName, '');
        window.toastr?.success('已删除该存档分支', 'ST Galgame Engine');
        return true;
    } catch (err) {
        window.toastr?.error(`删除存档失败：${err?.message || err}`, 'ST Galgame Engine');
        return false;
    }
}

function ensureModalDom() {
    if (_modalEl) return _modalEl;
    const el = document.createElement('div');
    el.id = 'stge-branch-tree-overlay';
    el.className = 'stge-bt-overlay';
    el.innerHTML = `
        <div class="stge-bt-modal" role="dialog" aria-modal="true" aria-label="剧情分支树与剧情节点图">
            <div class="stge-bt-header">
                <div class="stge-bt-title">
                    <i class="fa-solid fa-diagram-project"></i>
                    <div class="stge-bt-seg stge-bt-main-tabs" role="tablist" aria-label="剧情视图切换">
                        <button type="button" class="menu_button stge-bt-seg-btn is-active" data-bt-tab="branch" title="查看与回溯所有分支存档">剧情分支树</button>
                        <button type="button" class="menu_button stge-bt-seg-btn" data-bt-tab="story" title="可视化编排剧情节点与多模块提示词注入">剧情节点图</button>
                    </div>
                    <span class="stge-bt-stats" id="stge-bt-stats"></span>
                </div>
                <div class="stge-bt-controls">
                    <div class="stge-bt-branch-controls" id="stge-bt-branch-controls">
                        <div class="stge-bt-seg" role="group" aria-label="视图模式">
                            <button type="button" class="menu_button stge-bt-seg-btn is-active" data-bt-mode="story" title="折叠普通对话，仅突出关键节点与分支">剧情图</button>
                            <button type="button" class="menu_button stge-bt-seg-btn" data-bt-mode="full" title="展开所有楼层节点">全楼层</button>
                        </div>
                        <button type="button" class="menu_button stge-bt-btn" id="stge-bt-dir-btn" title="切换横向/纵向布局"><i class="fa-solid fa-arrows-left-right"></i> 横向</button>
                        <button type="button" class="menu_button stge-bt-btn" id="stge-bt-saves-btn" title="管理当前角色的所有分支存档"><i class="fa-solid fa-folder-tree"></i> 存档管理</button>
                        <input type="text" id="stge-bt-search" class="text_pole stge-bt-search" placeholder="筛选锚点/台词/分支…" />
                        <button type="button" class="menu_button stge-bt-btn" id="stge-bt-center-btn" title="定位到当前楼层"><i class="fa-solid fa-crosshairs"></i> 定位</button>
                        <button type="button" class="menu_button stge-bt-btn" id="stge-bt-refresh-btn" title="重新扫描所有分支"><i class="fa-solid fa-rotate"></i></button>
                    </div>
                    <button type="button" class="menu_button stge-bt-btn stge-bt-close" id="stge-bt-close-btn" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                </div>
            </div>
            <div class="stge-bt-body" id="stge-bt-body">
                <div class="stge-bt-viewport" id="stge-bt-viewport">
                    <div class="stge-bt-stage" id="stge-bt-stage">
                        <svg class="stge-bt-svg" id="stge-bt-svg"></svg>
                        <div class="stge-bt-nodes" id="stge-bt-nodes"></div>
                    </div>
                    <div class="stge-bt-zoom-bar">
                        <button type="button" class="menu_button stge-bt-zbtn" data-z="out" title="缩小">−</button>
                        <button type="button" class="menu_button stge-bt-zbtn" data-z="reset" id="stge-bt-zlabel" title="重置缩放">100%</button>
                        <button type="button" class="menu_button stge-bt-zbtn" data-z="in" title="放大">+</button>
                    </div>

                    <div class="stge-bt-tooltip" id="stge-bt-tooltip" hidden></div>
                    <div class="stge-bt-loading" id="stge-bt-loading" hidden><i class="fa-solid fa-spinner fa-spin"></i> 正在扫描分支…</div>
                </div>
                <aside class="stge-bt-detail" id="stge-bt-detail" hidden></aside>
                <aside class="stge-bt-detail stge-bt-saves" id="stge-bt-saves" hidden></aside>
            </div>
            <div class="stge-bt-body stge-sg-body" id="stge-sg-body" hidden></div>
        </div>
    `;
    document.body.appendChild(el);
    _modalEl = el;
    bindModalEvents(el);
    return el;
}

function applyTransform() {
    const stage = _modalEl?.querySelector('#stge-bt-stage');
    if (stage) {
        stage.style.transform = `translate(${Math.round(_state.panX)}px, ${Math.round(_state.panY)}px) scale(${_state.scale})`;
    }
    const zlbl = _modalEl?.querySelector('#stge-bt-zlabel');
    if (zlbl) zlbl.textContent = `${Math.round(_state.scale * 100)}%`;
}

function centerOnNode(node) {
    const vp = _modalEl?.querySelector('#stge-bt-viewport');
    if (!vp || !node) return;
    const rect = vp.getBoundingClientRect();
    _state.panX = rect.width / 2 - (node.x + node.width / 2) * _state.scale;
    _state.panY = rect.height / 2 - (node.y + node.height / 2) * _state.scale;
    applyTransform();
}

function bindModalEvents(el) {
    el.addEventListener('click', (e) => {
        if (e.target === el) closeBranchTreeModal();
    });
    el.querySelector('#stge-bt-close-btn')?.addEventListener('click', closeBranchTreeModal);
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && isBranchTreeModalOpen()) closeBranchTreeModal();
    });

    el.querySelectorAll('[data-bt-tab]').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextTab = btn.dataset.btTab === 'story' ? 'story' : 'branch';
            switchModalTab(nextTab);
        });
    });

    el.querySelectorAll('[data-bt-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
            const nextMode = btn.dataset.btMode || 'story';
            const hadExpanded = _state.expandedChats.size > 0;
            if (nextMode === _state.mode && !hadExpanded) return;
            _state.mode = nextMode;
            _state.expandedChats.clear();
            el.querySelectorAll('[data-bt-mode]').forEach(b => b.classList.toggle('is-active', b === btn));
            rebuildAndRender({ autoCenter: false });
        });
    });

    el.querySelector('#stge-bt-dir-btn')?.addEventListener('click', (e) => {
        _state.direction = _state.direction === 'horizontal' ? 'vertical' : 'horizontal';
        const isH = _state.direction === 'horizontal';
        e.currentTarget.innerHTML = isH
            ? '<i class="fa-solid fa-arrows-left-right"></i> 横向'
            : '<i class="fa-solid fa-arrows-up-down"></i> 纵向';
        rebuildAndRender({ autoCenter: true });
    });

    el.querySelector('#stge-bt-saves-btn')?.addEventListener('click', () => {
        _state.savesOpen = !_state.savesOpen;
        if (_state.savesOpen) _state.detailOpen = false;
        renderDetailPanel();
        renderSavesPanel();
    });

    el.querySelector('#stge-bt-search')?.addEventListener('input', (e) => {
        _state.search = String(e.target.value || '').trim().toLowerCase();
        renderTreeCanvas();
    });

    el.querySelector('#stge-bt-center-btn')?.addEventListener('click', () => {
        const cur = _state.layout?.nodes?.find(n => n.isCurrent) || _state.layout?.nodes?.[0];
        if (cur) centerOnNode(cur);
    });

    el.querySelector('#stge-bt-refresh-btn')?.addEventListener('click', () => loadAndRenderTree());

    el.querySelectorAll('.stge-bt-zbtn').forEach(btn => {
        btn.addEventListener('click', () => {
            const z = btn.dataset.z;
            if (z === 'in') _state.scale = Math.min(2, _state.scale + 0.15);
            else if (z === 'out') _state.scale = Math.max(0.35, _state.scale - 0.15);
            else _state.scale = 1;
            applyTransform();
        });
    });

    // Drag to pan + wheel to zoom
    const vp = el.querySelector('#stge-bt-viewport');
    let dragging = false, startX = 0, startY = 0, origPanX = 0, origPanY = 0;
    vp?.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || e.target.closest('.stge-bt-node, .stge-bt-edge-label.is-clickable, .stge-bt-zoom-bar')) return;
        dragging = true;
        startX = e.clientX;
        startY = e.clientY;
        origPanX = _state.panX;
        origPanY = _state.panY;
        vp.classList.add('is-dragging');
        if (_state.detailOpen || _state.savesOpen) { _state.detailOpen = false; _state.savesOpen = false; _state.selectedId = null; renderTreeCanvas(); renderDetailPanel(); renderSavesPanel(); }
    });
    window.addEventListener('mousemove', (e) => {
        if (!dragging) return;
        _state.panX = origPanX + (e.clientX - startX);
        _state.panY = origPanY + (e.clientY - startY);
        applyTransform();
    });
    window.addEventListener('mouseup', () => {
        if (!dragging) return;
        dragging = false;
        vp?.classList.remove('is-dragging');
    });
    vp?.addEventListener('wheel', (e) => {
        if (!isBranchTreeModalOpen()) return;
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
}

function nodeMatchesSearch(node, q) {
    if (!q) return true;
    const hay = [
        node.anchor,
        node.preview,
        node.speaker,
        node.bgTag,
        node.bgmTag,
        node.edgeLabel,
        node.optionLabel,
        ...(node.chatNames || []),
    ].join(' ').toLowerCase();
    return hay.includes(q);
}

function renderTreeCanvas() {
    const layout = _state.layout;
    if (!layout || !_modalEl) return;
    const svg = _modalEl.querySelector('#stge-bt-svg');
    const nodesWrap = _modalEl.querySelector('#stge-bt-nodes');
    const stage = _modalEl.querySelector('#stge-bt-stage');
    if (!svg || !nodesWrap || !stage) return;

    stage.style.width = `${layout.width}px`;
    stage.style.height = `${layout.height}px`;
    svg.setAttribute('width', String(layout.width));
    svg.setAttribute('height', String(layout.height));
    svg.setAttribute('viewBox', `0 0 ${layout.width} ${layout.height}`);

    const q = _state.search;
    const sortedEdges = [...layout.edges].sort((a, b) => Number(Boolean(a.isCurrentPath)) - Number(Boolean(b.isCurrentPath)));
    const edgeHtml = sortedEdges.map(e => {
        const cls = [
            'stge-bt-edge',
            e.dashed ? 'is-dashed' : '',
            e.isCurrentPath && !e.isCurrentAhead ? 'is-current-path' : '',
            e.isCurrentAhead ? 'is-current-ahead' : '',
        ].filter(Boolean).join(' ');
        return `<path class="${cls}" d="${e.d}" />`;
    }).join('');
    svg.innerHTML = edgeHtml;

    const edgeLabelsHtml = layout.edges
        .filter(e => e.label)
        .map(e => {
            const action = e.canExpand ? 'expand' : (e.canCollapse ? 'collapse' : '');
            const cls = [
                'stge-bt-edge-label',
                e.dashed ? 'is-dashed' : '',
                action ? 'is-clickable' : '',
                action === 'collapse' ? 'is-collapse' : '',
            ].filter(Boolean).join(' ');
            const tip = action === 'expand'
                ? '点击展开此线路被省略的楼层'
                : (action === 'collapse' ? '点击收起此线路展开的楼层' : e.label);
            const dataAttr = action ? ` data-edge-action="${action}" data-route-chat="${escapeHtml(e.routeChat || '')}"` : '';
            const text = action === 'collapse' ? '收起' : e.label;
            return `<div class="${cls}" style="left:${Math.round(e.labelX)}px;top:${Math.round(e.labelY)}px;"${dataAttr} title="${escapeHtml(tip)}">${escapeHtml(text)}</div>`;
        })
        .join('');

    const cardsHtml = layout.nodes.map(n => {
        const matched = nodeMatchesSearch(n, q);
        const cls = [
            'stge-bt-node',
            `is-${n.kind}`,
            n.isCurrent ? 'is-current' : '',
            _state.selectedId === n.id ? 'is-selected' : '',
            !matched ? 'is-dimmed' : '',
        ].filter(Boolean).join(' ');

        let icon = 'fa-regular fa-circle';
        let label = n.displayTitle || (n.mesId >= 0 ? `#${n.mesId}` : '故事起点');
        if (n.kind === 'root') { icon = 'fa-solid fa-flag'; label = '故事起点'; }
        else if (n.kind === 'unexplored') { icon = 'fa-regular fa-circle-question'; }
        else if (n.ending) { icon = n.ending.type === 'bad' ? 'fa-solid fa-skull' : 'fa-solid fa-star'; }
        else if (n.anchor) { icon = 'fa-solid fa-anchor'; }
        else if (n.kind === 'choice') { icon = 'fa-solid fa-code-branch'; }
        else if (n.isCurrent) { icon = 'fa-solid fa-location-dot'; }

        const hasRealChild = Array.isArray(n.children) && n.children.some(ch => ch && ch.kind !== 'unexplored');
        const mergedCount = (n.kind !== 'root' && n.kind !== 'unexplored' && !hasRealChild && Array.isArray(n.chatNames) && n.chatNames.length > 1) ? n.chatNames.length : 0;
        const mergeBadge = mergedCount > 0 ? `<span class="stge-bt-merge-badge" title="包含 ${mergedCount} 个存档">×${mergedCount}</span>` : '';
        const leadHtml = `<i class="${icon} stge-bt-node-ico"></i>`;
        return `<div class="${cls}" data-node-id="${escapeHtml(n.id)}" style="left:${Math.round(n.x)}px;top:${Math.round(n.y)}px;width:${n.width}px;height:${n.height}px;">
            ${leadHtml}
            <span class="stge-bt-node-label">${escapeHtml(label)}</span>
            ${mergeBadge}
        </div>`;
    }).join('');

    nodesWrap.innerHTML = edgeLabelsHtml + cardsHtml;
    nodesWrap.querySelectorAll('.stge-bt-edge-label.is-clickable').forEach(lbl => {
        lbl.addEventListener('click', (e) => {
            e.stopPropagation();
            const action = lbl.dataset.edgeAction;
            const routeChat = lbl.dataset.routeChat;
            if (!routeChat) return;
            if (action === 'expand') _state.expandedChats.add(routeChat);
            else if (action === 'collapse') _state.expandedChats.delete(routeChat);
            rebuildAndRender({ autoCenter: false });
        });
    });
    nodesWrap.querySelectorAll('.stge-bt-avatar').forEach(img => {
        img.addEventListener('error', () => {
            const fb = img.dataset.fallback;
            if (fb && !img.dataset.triedFallback) {
                img.dataset.triedFallback = '1';
                img.src = fb;
            } else {
                img.style.display = 'none';
            }
        });
    });

    const tipEl = _modalEl?.querySelector('#stge-bt-tooltip');
    nodesWrap.querySelectorAll('.stge-bt-node').forEach(card => {
        card.addEventListener('click', (e) => {
            e.stopPropagation();
            if (tipEl) tipEl.hidden = true;
            _state.selectedId = card.dataset.nodeId;
            _state.detailOpen = true;
            _state.savesOpen = false;
            renderTreeCanvas();
            renderDetailPanel();
            renderSavesPanel();
        });
        card.addEventListener('mouseenter', () => {
            if (!tipEl) return;
            const n = layout.nodes.find(item => item.id === card.dataset.nodeId);
            if (!n) return;
            const meta = [
                n.mesId >= 0 ? `#${n.mesId}` : (n.kind === 'root' ? '故事起点' : ''),
                n.anchor ? `⚓ ${n.anchor}` : '',
                n.bgTag || '',
                n.bgmTag ? `♪ ${n.bgmTag}` : '',
            ].filter(Boolean).join(' · ');
            const originStr = n.originChoice
                ? `来自 ${n.originChoice.anchor ? '⚓ ' + n.originChoice.anchor : '#' + n.originChoice.fromMesId} → 「${n.originChoice.option}」`
                : '';
            tipEl.innerHTML = `${meta ? `<div class="stge-bt-tip-meta">${escapeHtml(meta)}</div>` : ''}${originStr ? `<div class="stge-bt-tip-origin">${escapeHtml(originStr)}</div>` : ''}<div class="stge-bt-tip-text">${escapeHtml(n.preview || '')}</div>`;
            tipEl.hidden = false;
            const vpRect = _modalEl.querySelector('#stge-bt-viewport').getBoundingClientRect();
            const cardRect = card.getBoundingClientRect();
            const left = Math.min(vpRect.width - 270, Math.max(10, cardRect.left - vpRect.left));
            const top = cardRect.bottom - vpRect.top + 8;
            tipEl.style.left = `${Math.round(left)}px`;
            tipEl.style.top = `${Math.round(Math.min(vpRect.height - 110, top))}px`;
        });
        card.addEventListener('mouseleave', () => {
            if (tipEl) tipEl.hidden = true;
        });
    });
}

async function openTargetChat(ctx, chatName) {
    if (!chatName || chatName === _state.currentChatName) return true;
    try {
        if (ctx?.groupId && typeof ctx.openGroupChat === 'function') {
            await ctx.openGroupChat(ctx.groupId, chatName);
            return true;
        }
        if (typeof ctx?.openCharacterChat === 'function') {
            await ctx.openCharacterChat(chatName);
            return true;
        }
    } catch (err) {
        window.toastr?.error(`切换分支失败：${err?.message || err}`, 'ST Galgame Engine');
    }
    return false;
}

function renderDetailPanel() {
    const panel = _modalEl?.querySelector('#stge-bt-detail');
    if (!panel) return;
    const node = _state.layout?.nodes?.find(n => n.id === _state.selectedId);
    if (!_state.detailOpen || !node) {
        panel.hidden = true;
        return;
    }
    panel.hidden = false;

    const originHtml = node.originChoice
        ? `<div class="stge-bt-d-section"><div class="stge-bt-d-label">来源选择</div><div class="stge-bt-origin">来自 <strong>${escapeHtml(node.originChoice.anchor ? `⚓ ${node.originChoice.anchor}` : `楼层 #${node.originChoice.fromMesId}`)}</strong> → 选项「${escapeHtml(node.originChoice.option)}」</div></div>`
        : '';

    if (node.kind === 'root') {
        const castHtml = _state.scopeAvatars.length > 0
            ? `<div class="stge-bt-d-section"><div class="stge-bt-d-label">当前聊天角色（${_state.scopeAvatars.length}）</div><div class="stge-bt-cast-grid">${_state.scopeAvatars.map(a => `<div class="stge-bt-cast-card"><img class="stge-bt-cast-avatar" src="${escapeHtml(a.url)}" data-fallback="${escapeHtml(a.fallback)}" alt="${escapeHtml(a.name)}" /><span class="stge-bt-cast-name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</span></div>`).join('')}</div></div>`
            : '<div class="stge-bt-d-label">暂无角色头像信息</div>';
        panel.innerHTML = `
            <div class="stge-bt-d-head">
                <div class="stge-bt-d-title">故事起点</div>
                <button type="button" class="menu_button stge-bt-d-close" id="stge-bt-d-close" title="收起详情"><i class="fa-solid fa-xmark"></i></button>
            </div>
            ${castHtml}
            <div class="stge-bt-d-text">共扫描到 ${_state.chats.length} 条分支存档。点击任意剧情节点可查看详情、跳转或单独展开该线路。</div>
        `;
        panel.querySelectorAll('.stge-bt-cast-avatar').forEach(img => {
            img.addEventListener('error', () => {
                const fb = img.dataset.fallback;
                if (fb && !img.dataset.triedFallback) { img.dataset.triedFallback = '1'; img.src = fb; }
                else img.style.display = 'none';
            });
        });
        panel.querySelector('#stge-bt-d-close')?.addEventListener('click', () => {
            _state.detailOpen = false;
            _state.selectedId = null;
            renderTreeCanvas();
            renderDetailPanel();
        });
        return;
    }

    const metaPills = [];
    if (node.anchor) metaPills.push(`<span class="stge-bt-pill is-var">⚓ ${escapeHtml(node.anchor)}</span>`);
    if (node.bgTag) metaPills.push(`<span class="stge-bt-pill">${escapeHtml(node.bgTag)}</span>`);
    if (node.bgmTag) metaPills.push(`<span class="stge-bt-pill is-bgm">♪ ${escapeHtml(node.bgmTag)}</span>`);
    if (node.ending) metaPills.push(`<span class="stge-bt-pill is-ending">${escapeHtml(node.ending.title || '结局')}</span>`);
    const metaRowHtml = metaPills.length > 0 ? `<div class="stge-bt-d-pills">${metaPills.join('')}</div>` : '';

    const allChats = (node.kind !== 'root' && node.kind !== 'unexplored' && Array.isArray(node.chatNames)) ? node.chatNames : [];
    const deletableChats = allChats.filter(c => c && c !== _state.currentChatName);
    const includesCurrent = allChats.includes(_state.currentChatName);
    let deleteBtnHtml = '';
    if (allChats.length > 0) {
        if (deletableChats.length === 0) {
            deleteBtnHtml = `<button type="button" class="menu_button stge-bt-act-danger" id="stge-bt-act-delete" disabled title="当前所在存档，请先切换后再删"><i class="fa-solid fa-trash"></i> 当前存档（切换后可删）</button>`;
        } else if (allChats.length === 1) {
            deleteBtnHtml = `<button type="button" class="menu_button stge-bt-act-danger" id="stge-bt-act-delete"><i class="fa-solid fa-trash"></i> 删除此分支</button>`;
        } else {
            deleteBtnHtml = `<button type="button" class="menu_button stge-bt-act-danger" id="stge-bt-act-delete"><i class="fa-solid fa-trash"></i> 删除关联存档（${deletableChats.length} 个）</button>`;
        }
    }

    const actionsHtml = node.kind === 'unexplored'
        ? `<button type="button" class="menu_button stge-bt-act-primary" id="stge-bt-act-explore"><i class="fa-solid fa-code-branch"></i> 从此选项开启新分支</button>`
        : `<button type="button" class="menu_button stge-bt-act-primary" id="stge-bt-act-jump"><i class="fa-solid fa-location-arrow"></i> 跳转到此楼</button>
           <button type="button" class="menu_button" id="stge-bt-act-branch"><i class="fa-solid fa-code-branch"></i> 从此楼新建分支</button>
           ${deleteBtnHtml}`;

    const headTitle = node.kind === 'root'
        ? (node.mesId >= 0 ? `故事起点 · 楼层 #${node.mesId}` : '故事起点')
        : (node.kind === 'unexplored' ? '未探索选项' : `楼层 #${node.mesId}`);

    panel.innerHTML = `
        <div class="stge-bt-d-head">
            <div class="stge-bt-d-title">${escapeHtml(headTitle)}</div>
            <button type="button" class="menu_button stge-bt-d-close" id="stge-bt-d-close" title="收起详情"><i class="fa-solid fa-xmark"></i></button>
        </div>
        ${metaRowHtml}
        ${originHtml}
        <div class="stge-bt-d-text">${escapeHtml(node.preview)}</div>
        <div class="stge-bt-d-actions">${actionsHtml}</div>
    `;

    panel.querySelector('#stge-bt-d-close')?.addEventListener('click', () => {
        _state.detailOpen = false;
        _state.selectedId = null;
        renderTreeCanvas();
        renderDetailPanel();
    });
    panel.querySelector('#stge-bt-act-jump')?.addEventListener('click', async () => {
        const ctx = _deps?.getContext?.() || {};
        const targetChat = node.primaryChatName || _state.currentChatName;
        const mesId = node.mesId;
        closeBranchTreeModal();
        if (targetChat !== _state.currentChatName) {
            await openTargetChat(ctx, targetChat);
            setTimeout(() => { if (mesId >= 0) { _deps?.onJumpFloor?.(mesId); scrollMessageIntoChat(mesId); } }, 350);
        } else if (mesId >= 0) { _deps?.onJumpFloor?.(mesId); scrollMessageIntoChat(mesId); }
    });
    panel.querySelector('#stge-bt-act-branch')?.addEventListener('click', async () => {
        const ctx = _deps?.getContext?.() || {};
        const targetChat = node.primaryChatName || _state.currentChatName;
        const mesId = node.mesId;
        if (mesId < 0) return;
        closeBranchTreeModal();
        if (targetChat !== _state.currentChatName) await openTargetChat(ctx, targetChat);
        await _deps?.tavernBridge?.executeSlashCommand(`/branch-create ${mesId}`, { mesId, once: false, force: true });
    });

    panel.querySelector('#stge-bt-act-delete')?.addEventListener('click', async () => {
        if (deletableChats.length === 0) return;
        const ctx = _deps?.getContext?.() || {};
        const aliases = getBranchAliases();
        let title = '删除分支存档';
        let msg = '';
        if (deletableChats.length === 1 && allChats.length === 1) {
            const name = deletableChats[0];
            const label = aliases[name] ? `「${aliases[name]}」（${name}）` : `「${name}」`;
            msg = `确定永久删除分支存档 ${label} 吗？此操作无法撤销。`;
        } else {
            title = `批量删除 ${deletableChats.length} 个关联存档`;
            const keepTip = includesCurrent ? '（当前正在查看的存档会被保留）' : '';
            msg = `确定永久删除此节点关联的 ${deletableChats.length} 个存档吗？${keepTip}此操作无法撤销。`;
        }
        if (!(await stConfirm(ctx, title, msg))) return;
        let deleted = 0;
        for (const name of deletableChats) {
            const ok = await deleteTargetChat(ctx, name);
            if (ok) deleted += 1;
        }
        if (deleted > 0) {
            _state.detailOpen = false;
            _state.selectedId = null;
            await loadAndRenderTree();
        }
    });
    panel.querySelector('#stge-bt-act-explore')?.addEventListener('click', async () => {
        const opt = node.optionLabel;
        const mesId = node.mesId;
        if (!opt || mesId < 0) return;
        const ctx = _deps?.getContext?.() || {};
        if (!(await stConfirm(ctx, '开启新分支', `从第 ${mesId} 楼新建分支并选择【${opt}】吗？`))) return;
        const targetChat = node.primaryChatName || _state.currentChatName;
        closeBranchTreeModal();
        if (targetChat !== _state.currentChatName) await openTargetChat(ctx, targetChat);
        const brRes = await _deps?.tavernBridge?.executeSlashCommand(`/branch-create ${mesId}`, { mesId, once: false, force: true });
        if (node.anchor) await _deps?.tavernBridge?.recordChoiceAnchor(node.anchor, mesId, opt, { branchName: String(brRes?.pipe || '').trim() });
        const s = _deps?.getSettings?.() || {};
        _deps?.tavernBridge?.submitChoiceText(opt, s.choiceSendMode || 'auto');
    });
}

function renderSavesPanel() {
    const panel = _modalEl?.querySelector('#stge-bt-saves');
    const btn = _modalEl?.querySelector('#stge-bt-saves-btn');
    if (btn) btn.classList.toggle('is-active', Boolean(_state.savesOpen));
    if (!panel) return;
    if (!_state.savesOpen) { panel.hidden = true; return; }
    panel.hidden = false;

    const aliases = getBranchAliases();
    const listHtml = _state.chats.map(c => {
        const name = String(c.chatName || '');
        const isCur = name === _state.currentChatName;
        const alias = aliases[name] || '';
        const info = summarizeChatRoute(c);
        const title = alias || info.hint || name;
        const isExp = _state.expandedChats.has(name);
        const hasCollapsed = _state.mode === 'story' && (_state.layout?.nodes || []).some(n => (n.collapsedCount || 0) > 0 && (n.chatNames || []).includes(name));
        const expandOpHtml = (isExp || hasCollapsed)
            ? `<button type="button" class="menu_button stge-bt-save-op${isExp ? ' is-active' : ''}" data-op="expand" title="展开或收起这条线路被省略的楼层"><i class="fa-solid ${isExp ? 'fa-compress' : 'fa-expand'}"></i> ${isExp ? '收起' : '展开'}</button>`
            : '';
        return `<div class="stge-bt-save-item${isCur ? ' is-current' : ''}" data-chat-name="${escapeHtml(name)}">
            <div class="stge-bt-save-top">
                <span class="stge-bt-save-name" title="${escapeHtml(title)}">${escapeHtml(title)}</span>
                ${isCur ? '<span class="stge-bt-pill is-active">当前</span>' : ''}
            </div>
            <div class="stge-bt-save-meta">${info.floorCount} 楼 · ${escapeHtml(name)}</div>
            <div class="stge-bt-save-ops">
                ${expandOpHtml}
                <button type="button" class="menu_button stge-bt-save-op" data-op="rename" title="设置路线备注名"><i class="fa-solid fa-pen"></i> 备注</button>
                ${isCur ? '' : '<button type="button" class="menu_button stge-bt-save-op" data-op="open" title="切换到此存档"><i class="fa-solid fa-right-to-bracket"></i> 切换</button>'}
                ${isCur ? '' : '<button type="button" class="menu_button stge-bt-save-op stge-bt-act-danger" data-op="delete" title="删除此存档"><i class="fa-solid fa-trash"></i></button>'}
            </div>
        </div>`;
    }).join('') || '<div class="stge-bt-d-label">暂无存档</div>';

    panel.innerHTML = `
        <div class="stge-bt-d-head">
            <div class="stge-bt-d-title">存档管理（${_state.chats.length}）</div>
            <button type="button" class="menu_button stge-bt-d-close" id="stge-bt-saves-close" title="收起"><i class="fa-solid fa-xmark"></i></button>
        </div>
        <div class="stge-bt-saves-list">${listHtml}</div>
    `;

    panel.querySelector('#stge-bt-saves-close')?.addEventListener('click', () => {
        _state.savesOpen = false;
        renderSavesPanel();
    });
    panel.querySelectorAll('.stge-bt-save-item').forEach(item => {
        const chatName = item.dataset.chatName;
        if (!chatName) return;
        item.querySelector('[data-op="expand"]')?.addEventListener('click', () => {
            if (_state.expandedChats.has(chatName)) _state.expandedChats.delete(chatName);
            else _state.expandedChats.add(chatName);
            rebuildAndRender({ autoCenter: false });
        });
        item.querySelector('[data-op="rename"]')?.addEventListener('click', async () => {
            const ctx = _deps?.getContext?.() || {};
            const cur = getBranchAliases()[chatName] || '';
            const next = await stPrompt(ctx, '设置路线备注名', '留空恢复默认（仅修改插件显示名，不改底层文件名）：', cur);
            if (next === null) return;
            setBranchAlias(chatName, next);
            renderSavesPanel();
        });
        item.querySelector('[data-op="open"]')?.addEventListener('click', async () => {
            closeBranchTreeModal();
            await openTargetChat(_deps?.getContext?.() || {}, chatName);
        });
        item.querySelector('[data-op="delete"]')?.addEventListener('click', async () => {
            const ctx = _deps?.getContext?.() || {};
            const alias = getBranchAliases()[chatName];
            const label = alias ? `「${alias}」（${chatName}）` : `「${chatName}」`;
            if (!(await stConfirm(ctx, '删除分支存档', `确定永久删除存档 ${label} 吗？此操作无法撤销。`))) return;
            const ok = await deleteTargetChat(ctx, chatName);
            if (ok) await loadAndRenderTree();
        });
    });
}

function rebuildAndRender({ autoCenter = false } = {}) {
    const prevSelected = _state.selectedId
        ? (_state.layout?.nodes || []).find(n => n.id === _state.selectedId)
        : null;
    const settings = _deps?.getSettings?.() || {};
    _state.treeRoot = buildBranchTree({
        chats: _state.chats,
        currentChatName: _state.currentChatName,
        currentMesId: _state.currentMesId,
        branchTreeIndex: settings.branchTreeIndex || {},
        mode: _state.mode,
        expandedChats: _state.expandedChats,
    });
    _state.layout = computeTreeLayout(_state.treeRoot, { direction: _state.direction });
    const statsEl = _modalEl?.querySelector('#stge-bt-stats');
    if (statsEl) {
        const total = _state.layout.nodes.filter(n => n.kind !== 'root').length;
        const unexp = _state.layout.nodes.filter(n => n.kind === 'unexplored').length;
        statsEl.textContent = `${_state.chats.length} 条分支 · ${total} 个节点${unexp > 0 ? ` · ${unexp} 未探索` : ''}`;
    }
    if (prevSelected) {
        const rematched = _state.layout.nodes.find(n =>
            n.kind === prevSelected.kind
            && n.mesId === prevSelected.mesId
            && n.primaryChatName === prevSelected.primaryChatName
            && (n.optionLabel || '') === (prevSelected.optionLabel || '')
        );
        if (rematched) {
            _state.selectedId = rematched.id;
        } else {
            _state.selectedId = null;
            _state.detailOpen = false;
        }
    } else if (_state.selectedId && !_state.layout.nodes.some(n => n.id === _state.selectedId)) {
        _state.selectedId = null;
        _state.detailOpen = false;
    }
    renderTreeCanvas();
    renderDetailPanel();
    renderSavesPanel();
    if (autoCenter) {
        const cur = _state.layout.nodes.find(n => n.isCurrent) || _state.layout.nodes[0];
        if (cur) centerOnNode(cur);
    }
}

async function loadAndRenderTree(overrideMesId = null) {
    const loading = _modalEl?.querySelector('#stge-bt-loading');
    if (loading) loading.hidden = false;
    try {
        const ctx = _deps?.getContext?.() || {};
        _state.scopeKey = getScopeKey(ctx);
        _state.scopeAvatars = collectScopeAvatars(ctx);
        const { currentChatName, chats } = await fetchAllScopeChats(ctx);
        _state.currentChatName = currentChatName;
        _state.chats = chats;
        const maxIdx = Math.max(0, (ctx.chat?.length || 1) - 1);
        const explicitFloor = (overrideMesId !== null && overrideMesId !== undefined && Number.isInteger(Number(overrideMesId)))
            ? Number(overrideMesId)
            : -1;
        const activeFloor = _deps?.getActiveFloor?.();
        if (explicitFloor >= 0 && explicitFloor <= maxIdx) {
            _state.currentMesId = explicitFloor;
        } else if (Number.isInteger(activeFloor) && activeFloor >= 0 && activeFloor <= maxIdx) {
            _state.currentMesId = activeFloor;
        } else {
            _state.currentMesId = maxIdx;
        }
        _state.scale = 1;
        rebuildAndRender({ autoCenter: true });
    } finally {
        if (loading) loading.hidden = true;
    }
}

function switchModalTab(tab) {
    if (!_modalEl) return;
    _state.activeTab = tab === 'story' ? 'story' : 'branch';
    _modalEl.querySelectorAll('[data-bt-tab]').forEach(b => {
        b.classList.toggle('is-active', b.dataset.btTab === _state.activeTab);
    });
    const branchCtrls = _modalEl.querySelector('#stge-bt-branch-controls');
    const branchBody = _modalEl.querySelector('#stge-bt-body');
    const storyBody = _modalEl.querySelector('#stge-sg-body');
    if (branchCtrls) branchCtrls.hidden = _state.activeTab !== 'branch';
    if (branchBody) branchBody.hidden = _state.activeTab !== 'branch';
    if (storyBody) storyBody.hidden = _state.activeTab !== 'story';

    if (_state.activeTab === 'story' && storyBody) {
        mountStoryGraphEditor(storyBody, { autoCenter: true });
    } else if (_state.layout) {
        const statsEl = _modalEl.querySelector('#stge-bt-stats');
        if (statsEl) {
            const total = _state.layout.nodes.filter(n => n.kind !== 'root').length;
            const unexp = _state.layout.nodes.filter(n => n.kind === 'unexplored').length;
            statsEl.textContent = `${_state.chats.length} 条分支 · ${total} 个节点${unexp > 0 ? ` · ${unexp} 未探索` : ''}`;
        }
    }
}

export async function openBranchTreeModal(options = {}) {
    const el = ensureModalDom();
    _state.open = true;
    el.classList.add('is-open');
    const mesId = (options && typeof options === 'object') ? options.mesId : null;
    const targetTab = (options && typeof options === 'object' && options.tab === 'story') ? 'story' : _state.activeTab;
    if (targetTab === 'story') {
        switchModalTab('story');
    } else {
        switchModalTab('branch');
        await loadAndRenderTree(mesId);
    }
}

function closeBranchTreeModal() {
    _state.open = false;
    _modalEl?.classList.remove('is-open');
}
