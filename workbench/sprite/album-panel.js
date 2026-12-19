import { getChatScopeInfo } from '../../core/constants.js';
import { escapeHtml } from '../../core/utils.js';
import { closeModalDialog, openImageLightbox } from '../../ui/floor-controls.js';
import { Popup } from '../../../../../popup.js';

export function createAlbumPanel({ getSettings, saveSettings, runtime }) {
function renderAlbumGrid(modal, scopeKey = null) {
    const grid = modal.querySelector('#stge-wb-album-grid');
    const scopeSelect = modal.querySelector('#stge-wb-album-scope');
    const scopeHint = modal.querySelector('#stge-wb-album-scope-hint');
    const settings = getSettings();
    const curScope = getChatScopeInfo(runtime.tavernBridge?.getContext?.());
    const targetScope = scopeKey || curScope.key || 'global';

    if (scopeSelect) {
        const opts = [];
        if (curScope.key !== 'global') {
            const curCount = settings.scopedConfigs?.[curScope.key]?.cgAlbum?.length || 0;
            const kind = curScope.type === 'group' ? '当前群聊' : '当前角色';
            opts.push({ key: curScope.key, label: `${kind}：${curScope.label} (${curCount})` });
        }
        for (const [key, entry] of Object.entries(settings.scopedConfigs || {})) {
            if (key === curScope.key) continue;
            const count = Array.isArray(entry?.cgAlbum) ? entry.cgAlbum.length : 0;
            if (count === 0) continue;
            const prefix = (entry?.type === 'group' || key.startsWith('group:')) ? '群聊' : '角色';
            opts.push({ key, label: `${prefix}：${entry?.label || key} (${count})` });
        }
        const globalCount = settings.cg?.album?.length || 0;
        opts.push({ key: 'global', label: `全局相册 (${globalCount})` });

        scopeSelect.innerHTML = opts
            .map(o => `<option value="${escapeHtml(o.key)}">${escapeHtml(o.label)}</option>`)
            .join('');
        scopeSelect.value = opts.some(o => o.key === targetScope) ? targetScope : opts[0].key;
    }

    const activeScope = scopeSelect?.value || targetScope;
    if (scopeHint) {
        scopeHint.textContent = activeScope === 'global'
            ? '全局相册（仅未选择角色/群聊时默认写入）'
            : '已按角色/群聊隔离存储，默认仅在当前对话复用';
    }

    const album = runtime.cgOrchestrator?.getAlbum(activeScope) || [];
    if (album.length === 0) {
        grid.innerHTML = '<div class="stge-empty">尚未收录任何剧情 CG</div>';
        return;
    }
    grid.innerHTML = '';
    for (const item of album) {
        const charsText = (item.chars || []).filter(Boolean).join(', ');
        const descText = String(item.desc || '').trim();
        const captionText = [charsText, descText].filter(Boolean).join(' — ');
        const card = document.createElement('div');
        card.className = 'stge-album-card';
        card.innerHTML = `
            <div class="stge-album-thumb" title="${escapeHtml(captionText ? `点击放大查看：${captionText}` : '点击放大查看')}">
                <img src="${escapeHtml(item.url)}" alt="CG" class="is-zoomable" />
                ${captionText ? `<div class="stge-album-overlay">${escapeHtml(captionText)}</div>` : ''}
            </div>
            <div class="stge-result-actions">
                <button class="menu_button" data-op="view">CG展示</button>
                <button class="menu_button" data-op="del">删除</button>
            </div>
        `;
        card.querySelector('.stge-album-thumb')?.addEventListener('click', () => {
            openImageLightbox(item.url, captionText || '剧情 CG');
        });
        card.querySelector('[data-op="view"]').onclick = () => {
            closeModalDialog(modal);
            runtime.stageRenderer.showCg(item.url, item.desc);
        };
        card.querySelector('[data-op="del"]').onclick = () => {
            runtime.cgOrchestrator.deleteAlbumItem(item.id, activeScope);
            renderAlbumGrid(modal, activeScope);
        };
        grid.appendChild(card);
    }
}

    return { renderAlbumGrid };
}
