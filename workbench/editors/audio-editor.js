import { STANDARD_BGM_TAGS, STANDARD_AMB_TAGS, STANDARD_SFX_TAGS } from '../../core/constants.js';
import { escapeHtml } from '../../core/utils.js';
import { getRequestHeaders } from '../../core/st-context.js';
import { Popup } from '../../../../../popup.js';
import { saveAudioTitleMeta } from './audio-title-cache.js';
import { getProxyBase } from '../../core/proxy-config.js';

export function createAudioEditor({
    getSettings,
    saveSettings,
    tavernBridge,
    scopeHelper,
    audioPreview,
    onApplyCurrentAudio = null,
}) {
    const state = {
        audioScopeKey: 'global',
        audioRows: { bgm: [], amb: [], sfx: [] },
        activeAudioChannel: 'bgm',
        localFavorites: [],
        localFavsLoaded: false,
        localLibChannel: '',
        searchTargetChannel: 'bgm',
        lastBindChannel: 'bgm',
    };
    let audioAutoSaveTimer = null;
    let saveAudioResourcesNow = () => {};
    let triggerSearchInternal = () => {};
    let syncHintInternal = () => {};
    const { stopPreview, playPreview, syncPreviewBtn, getPreviewUrl } = audioPreview;
    const { getAvailableScopes, populateScopeSelect, openImportScopeModal } = scopeHelper;

    function formatAudioBytes(bytes) {
        const n = Number(bytes || 0);
        if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
        if (n >= 1024) return `${Math.round(n / 1024)} KB`;
        return `${n} B`;
    }

    function getAudioBindingsForFavorite(provider, id) {
        const provRe = provider === 'netease' ? 'netease' : '(?:sfx|freesound)';
        const re = new RegExp(`(?:\\/api\\/plugins\\/(?:stge-proxy\\/audio|audio-proxy)|\\/audio)\\/${provRe}\\/favorite\\/${id}(?:$|[/?#])`, 'i');
        const bindings = [];
        for (const ch of ['bgm', 'amb', 'sfx']) {
            for (const r of (state.audioRows[ch] || [])) {
                const u = String(r.url || '').trim();
                if (u && re.test(u)) {
                    bindings.push(`${ch.toUpperCase()}:${String(r.tag || '').trim() || '未命名'}`);
                }
            }
        }
        return bindings;
    }

    async function refreshLocalAudioLibrary(modal, { toast = false } = {}) {
        const listEl = modal?.querySelector('#stge-wb-audio-lib-list');
        if (listEl && !state.localFavsLoaded) {
            listEl.innerHTML = '<div class="stge-empty">正在读取本地收藏音频...</div>';
        }
        try {
            const base = getProxyBase('audio');
            const res = await fetch(`${base}/favorites`, { cache: 'no-cache' });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            state.localFavorites = Array.isArray(data?.items) ? data.items : [];
            state.localFavsLoaded = true;
            renderLocalAudioLibrary(modal);
            if (toast) window.toastr?.info(`已刷新本地收藏音频（${state.localFavorites.length} 条）`, 'ST Galgame Engine');
        } catch (err) {
            if (listEl) {
                listEl.innerHTML = `<div class="stge-empty">读取本地收藏失败（请确认 stge-proxy 已重启）：${escapeHtml(err?.message || '')}</div>`;
            }
        }
    }

    async function openBindChannelDialog(defaultCh, defaultTag) {
        const ch0 = (defaultCh === 'amb' || defaultCh === 'sfx') ? defaultCh : 'bgm';
        const tag0 = String(defaultTag || '').trim();
        if (typeof Popup !== 'function') {
            const rawTag = window.prompt(`绑定到 ${ch0.toUpperCase()} 的标签：`, tag0);
            const cleanTag = String(rawTag || '').trim();
            return cleanTag ? { channel: ch0, tag: cleanTag } : null;
        }
        const wrap = document.createElement('div');
        wrap.style.cssText = 'display:flex;flex-direction:column;gap:10px;text-align:left;min-width:260px;';
        wrap.innerHTML = `
            <div style="font-size:13px;font-weight:600;">绑定「${escapeHtml(tag0)}」到音轨标签池</div>
            <div style="display:flex;flex-direction:column;gap:4px;">
                <label style="font-size:12px;opacity:0.85;">目标音轨</label>
                <div style="display:flex;gap:12px;align-items:center;">
                    ${['bgm', 'amb', 'sfx'].map((c) => `<label style="display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-size:12px;"><input type="radio" name="stge-bind-ch" value="${c}" ${c === ch0 ? 'checked' : ''} /> ${c.toUpperCase()}</label>`).join('')}
                </div>
            </div>
            <div style="display:flex;flex-direction:column;gap:4px;">
                <label style="font-size:12px;opacity:0.85;">标签名</label>
                <input type="text" class="text_pole stge-bind-tag-input" value="${escapeHtml(tag0)}" placeholder="输入标签名" />
            </div>
        `;
        const popup = new Popup(wrap, 2, '', { okButton: '绑定', cancelButton: '取消' });
        const res = await popup.show();
        if (!res) return null;
        const checked = wrap.querySelector('input[name="stge-bind-ch"]:checked');
        const targetCh = (checked?.value === 'amb' || checked?.value === 'sfx') ? checked.value : 'bgm';
        const cleanTag = String(wrap.querySelector('.stge-bind-tag-input')?.value || '').trim();
        return cleanTag ? { channel: targetCh, tag: cleanTag } : null;
    }

    function renderLocalAudioLibrary(modal) {
        const listEl = modal?.querySelector('#stge-wb-audio-lib-list');
        if (!listEl) return;
        const items = Array.isArray(state.localFavorites) ? state.localFavorites : [];
        const pf = String(modal.querySelector('#stge-wb-audio-lib-provider')?.value || '').trim();
        const q = String(modal.querySelector('#stge-wb-audio-lib-search')?.value || '').trim().toLowerCase();
        const unboundOnly = Boolean(modal.querySelector('#stge-wb-audio-lib-unbound-only')?.checked);

        const libCh = String(state.localLibChannel || '').trim().toLowerCase();
        const enriched = items.map((it) => ({ ...it, bindings: getAudioBindingsForFavorite(it.provider, it.id) }));
        const filtered = enriched.filter((it) => {
            if (libCh && !it.bindings.some((b) => b.toLowerCase().startsWith(`${libCh}:`))) return false;
            if (pf && it.provider !== pf) return false;
            if (unboundOnly && it.bindings.length > 0) return false;
            if (!q) return true;
            return String(it.name || '').toLowerCase().includes(q)
                || String(it.artist || '').toLowerCase().includes(q)
                || String(it.id || '').includes(q)
                || String(it.filename || '').toLowerCase().includes(q)
                || it.bindings.some((b) => b.toLowerCase().includes(q));
        });

        const countEl = modal.querySelector('#stge-wb-audio-lib-count');
        if (countEl) countEl.textContent = `(${filtered.length}/${items.length})`;
        if (!filtered.length) {
            listEl.innerHTML = items.length
                ? '<div class="stge-empty">没有匹配筛选条件的本地收藏音频</div>'
                : '<div class="stge-empty">暂无本地收藏音频</div>';
            return;
        }
        const base = getProxyBase('audio');
        listEl.innerHTML = '';
        for (const it of filtered) {
            const isBound = it.bindings.length > 0;
            const playUrl = `${base}/${it.provider}/favorite/${it.id}`;
            const row = document.createElement('div');
            row.className = 'stge-audio-lib-row';
            const badgeText = isBound ? `已绑定：${it.bindings.join(' / ')}` : '未绑定';
            row.innerHTML = `
                <div class="stge-audio-lib-meta">
                    <span class="stge-audio-lib-title" title="${escapeHtml(it.filename || it.name)}">${escapeHtml(it.name || it.id)}</span>
                    ${it.artist ? `<span class="stge-audio-lib-sub">${escapeHtml(it.artist)}</span>` : ''}
                    <span class="stge-audio-lib-sub">#${escapeHtml(it.id)} · ${formatAudioBytes(it.size)}</span>
                    <span class="stge-local-bind-badge ${isBound ? 'is-bound' : 'is-unbound'}" title="${escapeHtml(badgeText)}">${escapeHtml(badgeText)}</span>
                </div>
                <div class="stge-audio-lib-actions">
                    <button type="button" class="menu_button" data-op="play" title="试听"></button>
                    <button type="button" class="menu_button" data-op="bind" title="选择目标音轨并绑定标签">绑定</button>
                    <button type="button" class="menu_button" data-op="delete" title="永久删除本地收藏文件"><i class="fa-solid fa-trash-can"></i></button>
                </div>
            `;
            const playBtn = row.querySelector('[data-op="play"]');
            syncPreviewBtn(playUrl, playBtn);
            playBtn?.addEventListener('click', () => playPreview(playUrl, playBtn));
            row.querySelector('[data-op="bind"]')?.addEventListener('click', async () => {
                const defaultCh = (state.localLibChannel === 'bgm' || state.localLibChannel === 'amb' || state.localLibChannel === 'sfx')
                    ? state.localLibChannel
                    : (state.lastBindChannel || 'bgm');
                const defaultTag = String(it.name || it.id).trim();
                const picked = await openBindChannelDialog(defaultCh, defaultTag);
                if (!picked) return;
                const { channel: targetCh, tag: cleanTag } = picked;
                state.lastBindChannel = targetCh;
                state.audioRows[targetCh] = state.audioRows[targetCh] || [];
                if (!state.audioRows[targetCh].some((r) => r.tag === cleanTag && r.url === playUrl)) {
                    state.audioRows[targetCh].push({ tag: cleanTag, url: playUrl });
                    saveAudioTitleMeta?.(playUrl, { name: it.name, artist: it.artist });
                    if (state.activeAudioChannel === targetCh) renderAudioList(modal);
                    saveAudioResourcesNow();
                }
                renderLocalAudioLibrary(modal);
                window.toastr?.success(`已绑定 [${cleanTag}] 到 ${targetCh.toUpperCase()}`, 'ST Galgame Engine');
            });
            row.querySelector('[data-op="delete"]')?.addEventListener('click', async () => {
                const ok = Popup?.show?.confirm
                    ? await Popup.show.confirm('删除本地收藏', `确定永久删除本地收藏音频「${it.name || it.id}」吗？${isBound ? '\n（注意：当前作用域已有音轨池引用它）' : ''}`)
                    : window.confirm(`确定永久删除本地收藏音频「${it.name || it.id}」吗？`);
                if (!ok) return;
                try {
                    const res = await fetch(`${base}/${it.provider}/favorite/${it.id}`, { method: 'DELETE', headers: getRequestHeaders() });
                    if (!res.ok) throw new Error(`HTTP ${res.status}`);
                    await refreshLocalAudioLibrary(modal);
                    window.toastr?.success(`已删除本地收藏：${it.name || it.id}`, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(err?.message || '删除收藏失败', 'ST Galgame Engine');
                }
            });
            listEl.appendChild(row);
        }
    }

    function renderAudioList(modal) {
        const list = modal.querySelector('#stge-wb-audio-list');
        if (!list) return;
        const ch = state.activeAudioChannel || 'bgm';
        const rows = state.audioRows[ch] || [];
        if (!rows.length) {
            list.innerHTML = '<div class="stge-empty">当前音轨暂无配置，点击「添加音频」新增标签与音频链接</div>';
            return;
        }
        list.innerHTML = '';
        const datalistId = `stge-wb-audio-tags-${ch}`;
        rows.forEach((row, index) => {
            const item = document.createElement('div');
            item.className = 'stge-form-row';

            const tagInput = document.createElement('input');
            tagInput.type = 'text';
            tagInput.className = 'text_pole';
            tagInput.style.flex = '1';
            tagInput.setAttribute('list', datalistId);
            tagInput.placeholder = '标签 (多标签用逗号分隔，如 雨声, rain)';
            tagInput.value = row.tag || '';
            tagInput.addEventListener('input', (e) => { row.tag = e.target.value; });

            const urlInput = document.createElement('input');
            urlInput.type = 'text';
            urlInput.className = 'text_pole';
            urlInput.style.flex = '1.8';
            urlInput.placeholder = '音频链接 (https://... 或 /assets/...)';
            urlInput.value = row.url || '';
            urlInput.addEventListener('input', (e) => { row.url = e.target.value; });

            let applyAudioBtn = null;
            if (ch === 'bgm' || ch === 'amb') {
                applyAudioBtn = document.createElement('button');
                applyAudioBtn.type = 'button';
                applyAudioBtn.className = 'menu_button';
                applyAudioBtn.title = ch === 'amb' ? '替换为当前环境音' : '替换为当前音乐';
                applyAudioBtn.innerHTML = '<i class="fa-solid fa-headphones"></i>';
                applyAudioBtn.addEventListener('click', () => {
                    const src = String(row.url || '').trim();
                    if (!src) { window.toastr?.warning('该行暂无音频链接', 'ST Galgame Engine'); return; }
                    stopPreview();
                    onApplyCurrentAudio?.(modal, ch, src, { tagOverride: String(row.tag || '').trim() });
                });
            }

            const playBtn = document.createElement('button');
            playBtn.type = 'button';
            playBtn.className = 'menu_button';
            const cleanRowUrl = String(row.url || '').trim();
            syncPreviewBtn(cleanRowUrl, playBtn);
            playBtn.addEventListener('click', () => playPreview(row.url, playBtn));

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'menu_button';
            delBtn.title = '删除';
            delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
            delBtn.addEventListener('click', async () => {
                const removedUrl = String(row.url || '').trim();
                const isFav = /^(?:https?:\/\/[^/]+)?(?:\/api\/plugins\/(?:stge-proxy\/audio|audio-proxy)|\/audio)\/(netease|sfx)\/favorite\/(\d+)/i.exec(removedUrl);
                const isUploaded = /^\/?(?:user\/)?files\/stge_/i.test(removedUrl);
                if (!removedUrl || (!isFav && !isUploaded)) {
                    rows.splice(index, 1);
                    renderAudioList(modal);
                    saveAudioResourcesNow();
                    return;
                }

                const usedInOtherRows = ['bgm', 'amb', 'sfx'].some(c =>
                    (state.audioRows[c] || []).some((r, idx) => !(c === ch && idx === index) && String(r.url || '').trim() === removedUrl)
                );
                const s = getSettings();
                const curScope = state.audioScopeKey || 'global';
                const checkPools = (pools) => ['bgm', 'amb', 'sfx'].some(c => Object.values(pools?.[c] || {}).some(arr => (Array.isArray(arr) ? arr : [arr]).some(u => String(u || '').trim() === removedUrl)));
                const usedInOtherScopes = (curScope !== 'global' && checkPools(s.audioPools))
                    || Object.entries(s.scopedConfigs || {}).some(([k, v]) => k !== curScope && checkPools(v?.audioPools));
                if (usedInOtherRows || usedInOtherScopes) {
                    rows.splice(index, 1);
                    renderAudioList(modal);
                    saveAudioResourcesNow();
                    window.toastr?.info('已从当前列表移除（其他标签或角色仍在使用该文件，未删除本地文件）', 'ST Galgame Engine');
                    return;
                }

                const confirmDel = Popup?.show?.confirm
                    ? await Popup.show.confirm('删除本地音频文件', '确定删除此映射并同时删除磁盘上的本地音频文件吗？')
                    : window.confirm('确定删除此映射并同时删除磁盘上的本地音频文件吗？');
                if (!confirmDel) return;

                try {
                    const headers = getRequestHeaders();
                    if (isFav) {
                        const resp = await fetch(`${getProxyBase('audio')}/${isFav[1]}/favorite/${isFav[2]}`, { method: 'DELETE', headers });
                        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                    } else if (isUploaded) {
                        const resp = await fetch('/api/files/delete', {
                            method: 'POST',
                            headers: { ...headers, 'Content-Type': 'application/json' },
                            body: JSON.stringify({ path: removedUrl.replace(/^\/+/, '') }),
                        });
                        if (!resp.ok && resp.status !== 404) throw new Error(`HTTP ${resp.status}`);
                    }
                    if (getPreviewUrl() === removedUrl) stopPreview();
                    rows.splice(index, 1);
                    renderAudioList(modal);
                    saveAudioResourcesNow();
                    window.toastr?.success('已删除本地音频文件及映射', 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(`删除失败，未移除映射：${err?.message || err}`, 'ST Galgame Engine');
                }
            });

            if (applyAudioBtn) item.append(tagInput, urlInput, applyAudioBtn, playBtn, delBtn);
            else item.append(tagInput, urlInput, playBtn, delBtn);
            list.appendChild(item);
        });
    }

    function wire(modal) {
        const fillDatalist = (id, tags) => {
            const dl = modal.querySelector(id);
            if (!dl) return;
            dl.innerHTML = tags.filter(t => t !== 'stop').map(t => `<option value="${t}"></option>`).join('');
        };
        fillDatalist('#stge-wb-audio-tags-bgm', STANDARD_BGM_TAGS);
        fillDatalist('#stge-wb-audio-tags-amb', STANDARD_AMB_TAGS);
        fillDatalist('#stge-wb-audio-tags-sfx', STANDARD_SFX_TAGS);

        const audioModeSel = modal.querySelector('#stge-wb-audio-source-mode');
        const audioModeLbl = modal.querySelector('#stge-wb-audio-mode-label');
        const syncAudioModeControl = () => {
            const ch = state.activeAudioChannel || 'bgm';
            const s = getSettings();
            const perMode = s.audioSourceModes?.[ch] || ((ch === 'bgm' || ch === 'amb') ? (s.audioSourceMode || 'pool') : 'pool');
            if (audioModeLbl) audioModeLbl.textContent = `${ch.toUpperCase()} 音源`;
            if (audioModeSel) audioModeSel.value = (perMode === 'netease' || perMode === 'freesound') ? perMode : 'pool';
        };
        if (audioModeSel) {
            syncAudioModeControl();
            audioModeSel.addEventListener('change', () => {
                const ch = state.activeAudioChannel || 'bgm';
                const s = getSettings();
                const val = (audioModeSel.value === 'netease' || audioModeSel.value === 'freesound') ? audioModeSel.value : 'pool';
                s.audioSourceModes = { ...(s.audioSourceModes || { bgm: 'pool', amb: 'pool', sfx: 'pool' }) };
                s.audioSourceModes[ch] = val;
                saveSettings();
                const labelMap = { netease: '网易云接口优先', freesound: 'Freesound 音效库优先', pool: '本地标签池' };
                window.toastr?.info(`${ch.toUpperCase()} 已切换为：${labelMap[val]}`, 'ST Galgame Engine');
            });
        }

        const searchProviderSel = modal.querySelector('#stge-wb-audio-search-provider');
        const searchInput = modal.querySelector('#stge-wb-audio-search-input');
        const searchTagInput = modal.querySelector('#stge-wb-audio-search-tag');
        const searchBtn = modal.querySelector('#stge-wb-audio-search-btn');
        const searchResultsEl = modal.querySelector('#stge-wb-audio-search-results');
        const sfxFilterRow = modal.querySelector('#stge-wb-sfx-filter-row');
        const sfxMinDurInput = modal.querySelector('#stge-wb-sfx-min-dur');
        const sfxMaxDurInput = modal.querySelector('#stge-wb-sfx-max-dur');
        const sfxModeSel = modal.querySelector('#stge-wb-sfx-mode');
        const sfxSortSel = modal.querySelector('#stge-wb-sfx-sort');
        const syncSfxFilterVisibility = () => {
            if (!sfxFilterRow) return;
            sfxFilterRow.style.display = searchProviderSel?.value === 'freesound' ? 'flex' : 'none';
        };
        syncSfxFilterVisibility();
        searchProviderSel?.addEventListener('change', syncSfxFilterVisibility);
        const persistAudioPoolsNow = () => {
            const s = getSettings();
            const nextPools = { bgm: {}, amb: {}, sfx: {} };
            for (const ch of ['bgm', 'amb', 'sfx']) {
                for (const row of (state.audioRows[ch] || [])) {
                    const tag = String(row.tag || '').trim(), url = String(row.url || '').trim();
                    if (!tag || !url) continue;
                    if (!nextPools[ch][tag]) nextPools[ch][tag] = [];
                    if (!nextPools[ch][tag].includes(url)) nextPools[ch][tag].push(url);
                }
            }
            const scopeKey = state.audioScopeKey || 'global';
            if (scopeKey === 'global') s.audioPools = nextPools;
            else {
                s.scopedConfigs = s.scopedConfigs || {};
                const meta = getAvailableScopes().find(sc => sc.key === scopeKey);
                s.scopedConfigs[scopeKey] = { ...(s.scopedConfigs[scopeKey] || {}), label: meta?.label || scopeKey, type: meta?.type || (scopeKey.startsWith('group:') ? 'group' : 'char'), audioPools: nextPools };
            }
            saveSettings();
        };
        const runAudioSearch = async (targetPage = 1) => {
            if (!searchInput || !searchResultsEl) return;
            const q = searchInput.value.trim();
            if (!q) { window.toastr?.info('请输入搜索关键词', 'ST Galgame Engine'); return; }
            const page = Math.max(1, Number(targetPage) || 1);
            const limit = 10;
            const provider = searchProviderSel?.value === 'freesound' ? 'freesound' : 'netease';
            const apiBase = `${getProxyBase('audio')}/${provider === 'netease' ? 'netease' : 'sfx'}`;
            const params = new URLSearchParams({ q, limit: String(limit), page: String(page) });
            if (provider === 'freesound') {
                const minDur = (sfxMinDurInput?.value || '').trim();
                const maxDur = (sfxMaxDurInput?.value || '').trim();
                if (minDur !== '') params.set('minDuration', minDur);
                if (maxDur !== '') params.set('maxDuration', maxDur);
                if (sfxModeSel?.value) params.set('mode', sfxModeSel.value);
                if (sfxSortSel?.value) params.set('sort', sfxSortSel.value);
            }
            searchResultsEl.innerHTML = '<div class="stge-empty">搜索中...</div>';
            try {
                const resp = await fetch(`${apiBase}/search?${params.toString()}`);
                const data = await resp.json().catch(() => null);
                if (!resp.ok || !data?.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
                const items = Array.isArray(data.results) ? data.results : [];
                const curPage = Math.max(1, Number(data.page || page));
                const total = Number(data.total || 0);
                const hasMore = Boolean(data.hasMore);
                if (!items.length) {
                    searchResultsEl.innerHTML = curPage > 1 ? '<div class="stge-empty">当前页没有更多结果</div>' : '<div class="stge-empty">未找到匹配音频</div>';
                    if (curPage > 1) {
                        const backWrap = document.createElement('div');
                        backWrap.style.cssText = 'display:flex;justify-content:center;gap:8px;padding:6px 0;';
                        const prevBtn = document.createElement('button');
                        prevBtn.className = 'menu_button'; prevBtn.textContent = '上一页';
                        prevBtn.addEventListener('click', () => runAudioSearch(curPage - 1));
                        backWrap.appendChild(prevBtn); searchResultsEl.appendChild(backWrap);
                    }
                    return;
                }
                searchResultsEl.innerHTML = '';
                searchResultsEl.scrollTop = 0;
                for (const item of items) {
                    const row = document.createElement('div');
                    row.className = 'stge-list-row';
                    row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;';
                    const durSec = item.duration ? Number(item.duration).toFixed(1) + 's' : (item.durationMs ? (Number(item.durationMs) / 1000).toFixed(0) + 's' : '');
                    const subText = [item.artist, durSec, item.isTrial ? '试听' : ''].filter(Boolean).join(' · ');
                    const infoDiv = document.createElement('div');
                    infoDiv.style.cssText = 'flex:1;min-width:0;';
                    infoDiv.innerHTML = `<div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(item.name || '')}">${escapeHtml(item.name || '')}</div><div style="font-size:11px;opacity:0.72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(subText)}</div>`;
                    const btnWrap = document.createElement('div');
                    btnWrap.style.cssText = 'display:flex;gap:4px;flex-shrink:0;';
                    const streamParams = new URLSearchParams();
                    if (provider === 'freesound') {
                        if (item.previewUrl) streamParams.set('previewUrl', item.previewUrl);
                        if (item.ext) streamParams.set('ext', item.ext);
                    }
                    const streamQuery = streamParams.toString();
                    const resolvedStreamUrl = streamQuery ? `${item.streamUrl}?${streamQuery}` : item.streamUrl;
                    const playBtn = document.createElement('button');
                    playBtn.type = 'button';
                    playBtn.className = 'menu_button';
                    syncPreviewBtn(resolvedStreamUrl, playBtn);
                    playBtn.addEventListener('click', () => playPreview(resolvedStreamUrl, playBtn));
                    const favBtn = document.createElement('button');
                    favBtn.type = 'button';
                    favBtn.className = 'menu_button'; favBtn.title = '收藏到本地并选择目标音轨绑定';
                    favBtn.innerHTML = '绑定';
                    favBtn.addEventListener('click', async () => {
                        const defaultCh = provider === 'freesound' ? 'sfx' : (state.searchTargetChannel || state.lastBindChannel || 'bgm');
                        const defaultTag = (searchTagInput?.value || '').trim() || (searchTagInput?.dataset?.stgeDefaultTag || '').trim() || q || item.name || item.id;
                        const picked = await openBindChannelDialog(defaultCh, defaultTag);
                        if (!picked) return;
                        const { channel: ch, tag: targetTag } = picked;
                        favBtn.disabled = true;
                        try {
                            const favResp = await fetch(`${apiBase}/favorite`, { method: 'POST', headers: getRequestHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ id: item.id, previewUrl: item.previewUrl || '', ext: item.ext || 'mp3', name: item.name || '', artist: item.artist || item.username || '' }) });
                            const favData = await favResp.json().catch(() => null);
                            if (!favResp.ok || !favData?.ok || !favData.favoriteUrl) throw new Error(favData?.error || '收藏失败');
                            state.lastBindChannel = ch;
                            saveAudioTitleMeta({ urls: [resolvedStreamUrl, favData.favoriteUrl], meta: { provider, id: String(item.id || ''), name: item.name || '', artist: item.artist || '' } });
                            state.audioRows[ch] = state.audioRows[ch] || [];
                            if (!state.audioRows[ch].some(r => r.tag === targetTag && r.url === favData.favoriteUrl)) state.audioRows[ch].push({ tag: targetTag, url: favData.favoriteUrl });
                            if (state.activeAudioChannel === ch) renderAudioList(modal);
                            persistAudioPoolsNow();
                            if (state.localFavsLoaded) refreshLocalAudioLibrary(modal);
                            modal.dispatchEvent(new CustomEvent('stge:audio-pool-changed', { detail: { channel: ch } }));
                            favBtn.innerHTML = '<i class="fa-solid fa-check"></i>';
                            window.toastr?.success(`已永久收藏并绑定到 ${ch.toUpperCase()} [${targetTag}]`, 'ST Galgame Engine');
                        } catch (err) { favBtn.disabled = false; window.toastr?.error(err?.message || '收藏失败', 'ST Galgame Engine'); }
                    });
                    const dlBtn = document.createElement('button');
                    dlBtn.type = 'button';
                    dlBtn.className = 'menu_button'; dlBtn.title = '下载音频文件';
                    dlBtn.innerHTML = '<i class="fa-solid fa-download"></i>';
                    const dlFilename = `${(item.name || item.id).replace(/[\\/:*?"<>|]/g, '_')}.${item.ext || 'mp3'}`;
                    dlBtn.addEventListener('click', async () => {
                        dlBtn.disabled = true;
                        dlBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i>';
                        try {
                            const headers = getRequestHeaders();
                            const resp = await fetch(resolvedStreamUrl, { headers });
                            if (!resp.ok) {
                                const errData = await resp.json().catch(() => null);
                                throw new Error(errData?.error || `HTTP ${resp.status}`);
                            }
                            const blob = await resp.blob();
                            const blobUrl = URL.createObjectURL(blob);
                            const a = document.createElement('a');
                            a.href = blobUrl;
                            a.download = dlFilename;
                            document.body.appendChild(a);
                            a.click();
                            a.remove();
                            setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
                        } catch (err) {
                            window.toastr?.error('下载失败: ' + (err?.message || '网络错误'), 'ST Galgame Engine');
                        } finally {
                            dlBtn.disabled = false;
                            dlBtn.innerHTML = '<i class="fa-solid fa-download"></i>';
                        }
                    });
                    const targetCh = (state.searchTargetChannel === 'amb' || state.searchTargetChannel === 'sfx') ? state.searchTargetChannel : 'bgm';
                    if (targetCh === 'bgm' || targetCh === 'amb') {
                        const applyBtn = document.createElement('button');
                        applyBtn.type = 'button';
                        applyBtn.className = 'menu_button';
                        applyBtn.title = targetCh === 'amb' ? '直接应用为当前环境音' : '直接应用为当前背景音乐';
                        applyBtn.innerHTML = '<i class="fa-solid fa-headphones"></i>';
                        applyBtn.addEventListener('click', () => {
                            stopPreview();
                            const meta = { provider, id: String(item.id || ''), name: item.name || q, artist: item.artist || '', duration: Number(item.duration || (item.durationMs ? item.durationMs / 1000 : 0)), ext: item.ext || 'mp3', previewUrl: item.previewUrl || '', streamUrl: resolvedStreamUrl };
                            saveAudioTitleMeta({ url: resolvedStreamUrl, meta });
                            const bindTag = (searchTagInput?.value || '').trim() || (searchTagInput?.dataset?.stgeDefaultTag || '').trim() || q;
                            onApplyCurrentAudio?.(modal, targetCh, resolvedStreamUrl, { tagOverride: bindTag, meta });
                        });
                        btnWrap.append(playBtn, applyBtn, favBtn, dlBtn);
                    } else {
                        btnWrap.append(playBtn, favBtn, dlBtn);
                    }
                    row.append(infoDiv, btnWrap); searchResultsEl.appendChild(row);
                }
                const pager = document.createElement('div');
                pager.className = 'stge-audio-search-pager';
                pager.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border-top:1px solid var(--SmartThemeBorderColor,rgba(255,255,255,0.12));margin-top:2px;';
                const prevBtn = document.createElement('button');
                prevBtn.className = 'menu_button'; prevBtn.innerHTML = '<i class="fa-solid fa-chevron-left"></i> 上一页';
                prevBtn.disabled = curPage <= 1;
                prevBtn.addEventListener('click', () => runAudioSearch(curPage - 1));
                const pageInfo = document.createElement('span');
                pageInfo.style.cssText = 'font-size:12px;opacity:0.8;';
                const totalPages = total > 0 ? Math.max(curPage, Math.ceil(total / limit)) : 0;
                pageInfo.textContent = totalPages > 0 ? `第 ${curPage} / ${totalPages} 页 (共 ${total} 条)` : `第 ${curPage} 页`;
                const nextBtn = document.createElement('button');
                nextBtn.className = 'menu_button'; nextBtn.innerHTML = '下一页 <i class="fa-solid fa-chevron-right"></i>';
                nextBtn.disabled = !hasMore;
                nextBtn.addEventListener('click', () => runAudioSearch(curPage + 1));
                pager.append(prevBtn, pageInfo, nextBtn);
                searchResultsEl.appendChild(pager);
            } catch (err) { searchResultsEl.innerHTML = `<div class="stge-empty">搜索失败：${escapeHtml(err?.message || '请确认服务端代理插件已启动')}</div>`; }
        };
        searchBtn?.addEventListener('click', () => runAudioSearch(1));
        searchInput?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runAudioSearch(1); } });
        [sfxMinDurInput, sfxMaxDurInput].forEach(inp => inp?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); runAudioSearch(1); } }));
        const activateChannel = (ch) => {
            const nextCh = (ch === 'amb' || ch === 'sfx') ? ch : 'bgm';
            state.activeAudioChannel = nextCh;
            modal.querySelectorAll('#stge-wb-audio-tabs .stge-subtab').forEach(b => b.classList.toggle('is-active', (b.dataset.channel || 'bgm') === nextCh));
            syncAudioModeControl(); renderAudioList(modal);
        };
        syncHintInternal = (ch, { query = '', bindTag = '', force = false } = {}) => {
            if (force && ch) {
                state.searchTargetChannel = (ch === 'amb' || ch === 'sfx') ? ch : 'bgm';
                if (searchProviderSel) {
                    searchProviderSel.value = state.searchTargetChannel === 'sfx' ? 'freesound' : 'netease';
                    syncSfxFilterVisibility();
                }
            }
            const targetCh = state.searchTargetChannel || 'bgm';
            if (ch && ch !== targetCh) return;
            const cleanQ = String(query || '').trim();
            const cleanTag = String(bindTag || '').trim();
            if (searchInput) {
                const curVal = searchInput.value.trim();
                const prevAuto = searchInput.dataset.stgeAutoVal ?? '';
                if (force || (document.activeElement !== searchInput && (!curVal || curVal === prevAuto))) {
                    searchInput.value = cleanQ;
                    searchInput.dataset.stgeAutoVal = cleanQ;
                }
            }
            if (searchTagInput) {
                searchTagInput.dataset.stgeDefaultTag = cleanTag;
                searchTagInput.placeholder = cleanTag ? `留空则默认绑定到 ${cleanTag}` : '留空则默认用搜索词/音频名';
            }
        };
        triggerSearchInternal = (ch, { query = '', bindTag = '', autoSearch = true } = {}) => {
            syncHintInternal(ch, { query, bindTag, force: true });
            searchInput?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
            if (autoSearch && String(query || '').trim()) runAudioSearch(1);
            else searchInput?.focus?.();
        };
        modal.querySelectorAll('#stge-wb-audio-tabs .stge-subtab').forEach((btn) => {
            btn.addEventListener('click', () => {
                activateChannel(btn.dataset.channel || 'bgm');
                modal.dispatchEvent(new CustomEvent('stge:audio-channel-change', { detail: { channel: state.activeAudioChannel } }));
            });
        });

        modal.querySelector('#stge-wb-add-audio').addEventListener('click', () => {
            const ch = state.activeAudioChannel || 'bgm';
            state.audioRows[ch].push({ tag: '', url: '' });
            renderAudioList(modal);
        });
        const audioFileInput = modal.querySelector('#stge-wb-audio-file-input');
        modal.querySelector('#stge-wb-upload-audio')?.addEventListener('click', () => {
            if (audioFileInput) { audioFileInput.value = ''; audioFileInput.click(); }
        });
        modal.querySelector('#stge-wb-audio-lib-upload')?.addEventListener('click', () => {
            if (audioFileInput) { audioFileInput.value = ''; audioFileInput.click(); }
        });
        audioFileInput?.addEventListener('change', async () => {
            const files = Array.from(audioFileInput.files || []);
            if (!files.length) return;
            const ch = state.activeAudioChannel || 'bgm';
            let okCount = 0;
            for (const file of files) {
                try {
                    const uploadedPath = await tavernBridge.uploadAudioFile(file);
                    if (uploadedPath) {
                        state.audioRows[ch].push({ tag: file.name.replace(/\.[^.]+$/, ''), url: uploadedPath });
                        okCount++;
                    }
                } catch (err) {
                    window.toastr?.error(`${file.name}: ${err.message}`, 'ST Galgame Engine');
                }
            }
            if (okCount > 0) {
                renderAudioList(modal);
                saveAudioResourcesNow();
                window.toastr?.success(`已上传并自动保存 ${okCount} 个本地音频至 ${ch.toUpperCase()}`, 'ST Galgame Engine');
            }
        });

        modal.querySelector('#stge-wb-stop-preview').addEventListener('click', () => stopPreview());
        modal.querySelector('#stge-wb-audio-lib-stop')?.addEventListener('click', () => stopPreview());


        const handleAudioUnbind = async () => {
            const key = state.audioScopeKey;
            if (!key || key === 'global') return;
            const confirmed = Popup?.show?.confirm
                ? await Popup.show.confirm('恢复全局默认', '确定清除该角色/群聊的独立音频绑定，并恢复跟随全局默认吗？')
                : window.confirm('确定清除该角色/群聊的独立音频绑定，并恢复跟随全局默认吗？');
            if (!confirmed) return;
            scopeHelper.unbindScopedField(key, 'audioPools');
            const s = getSettings();
            s.workbenchAudioScope = 'global';
            saveSettings();
            loadScope(modal, 'global');
            window.toastr?.info('已解除音频独立绑定，已切换回全局默认配置', 'ST Galgame Engine');
        };

        modal.querySelector('#stge-wb-audio-scope')?.addEventListener('change', (e) => {
            flushAutoSave();
            const nextScope = e.target.value || 'global';
            const s = getSettings(); s.workbenchAudioScope = nextScope; saveSettings();
            loadScope(modal, nextScope);
        });
        modal.querySelector('#stge-wb-audio-import')?.addEventListener('click', () => openImportScopeModal(modal, 'audio', {
            getCurrentBgScope: () => 'global',
            getCurrentAudioScope: () => state.audioScopeKey || 'global',
        }));
        modal.querySelector('#stge-wb-audio-unbind')?.addEventListener('click', handleAudioUnbind);

        saveAudioResourcesNow = () => {
            const s = getSettings();
            const nextPools = { bgm: {}, amb: {}, sfx: {} };
            for (const ch of ['bgm', 'amb', 'sfx']) {
                for (const row of (state.audioRows[ch] || [])) {
                    const tag = String(row.tag || '').trim();
                    const url = String(row.url || '').trim();
                    if (!tag || !url) continue;
                    if (!nextPools[ch][tag]) nextPools[ch][tag] = [];
                    if (!nextPools[ch][tag].includes(url)) nextPools[ch][tag].push(url);
                }
            }
            const scopeKey = state.audioScopeKey || 'global';
            if (scopeKey === 'global') {
                s.audioPools = nextPools;
            } else {
                s.scopedConfigs = s.scopedConfigs || {};
                const meta = getAvailableScopes().find(sc => sc.key === scopeKey);
                s.scopedConfigs[scopeKey] = {
                    ...(s.scopedConfigs[scopeKey] || {}),
                    label: meta?.label || s.scopedConfigs[scopeKey]?.label || scopeKey,
                    type: meta?.type || s.scopedConfigs[scopeKey]?.type || (scopeKey.startsWith('group:') ? 'group' : 'char'),
                    audioPools: nextPools,
                };
            }
            saveSettings();
            const badge = modal.querySelector('#stge-wb-audio-scope-badge');
            if (badge) { badge.classList.toggle('is-scoped', scopeKey !== 'global'); badge.textContent = scopeKey === 'global' ? '全局默认' : '已独立绑定'; }
            const unbindBtn = modal.querySelector('#stge-wb-audio-unbind');
            if (unbindBtn) unbindBtn.style.display = scopeKey !== 'global' ? '' : 'none';
        };

        const scheduleAudioAutoSave = () => {
            clearTimeout(audioAutoSaveTimer);
            audioAutoSaveTimer = setTimeout(() => { audioAutoSaveTimer = null; saveAudioResourcesNow(); }, 250);
        };
        modal.querySelector('#stge-wb-audio-list')?.addEventListener('input', scheduleAudioAutoSave);
        modal.querySelector('#stge-wb-audio-list')?.addEventListener('change', () => { clearTimeout(audioAutoSaveTimer); audioAutoSaveTimer = null; saveAudioResourcesNow(); if (state.localFavsLoaded) renderLocalAudioLibrary(modal); });
        modal.querySelectorAll('#stge-wb-audio-lib-tabs [data-lib-channel]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const nextCh = String(btn.dataset.libChannel || '').trim().toLowerCase();
                state.localLibChannel = nextCh;
                modal.querySelectorAll('#stge-wb-audio-lib-tabs [data-lib-channel]').forEach((b) => {
                    b.classList.toggle('is-active', String(b.dataset.libChannel || '').trim().toLowerCase() === nextCh);
                });
                renderLocalAudioLibrary(modal);
            });
        });
        modal.querySelector('#stge-wb-audio-lib-provider')?.addEventListener('change', () => renderLocalAudioLibrary(modal));
        modal.querySelector('#stge-wb-audio-lib-search')?.addEventListener('input', () => renderLocalAudioLibrary(modal));
        modal.querySelector('#stge-wb-audio-lib-unbound-only')?.addEventListener('change', () => renderLocalAudioLibrary(modal));
        modal.querySelector('#stge-wb-audio-lib-refresh')?.addEventListener('click', () => refreshLocalAudioLibrary(modal, { toast: true }));
    }

    function flushAutoSave() {
        if (audioAutoSaveTimer) {
            clearTimeout(audioAutoSaveTimer);
            audioAutoSaveTimer = null;
            saveAudioResourcesNow();
        }
    }

    function loadScope(modal, scopeKey) {
        const s = getSettings();
        state.audioScopeKey = scopeKey || 'global';
        populateScopeSelect(modal.querySelector('#stge-wb-audio-scope'), state.audioScopeKey);
        const isScoped = state.audioScopeKey !== 'global';
        const badge = modal.querySelector('#stge-wb-audio-scope-badge');
        if (badge) {
            badge.classList.toggle('is-scoped', isScoped);
            badge.textContent = isScoped ? '已独立绑定' : '全局默认';
        }
        const unbindBtn = modal.querySelector('#stge-wb-audio-unbind');
        if (unbindBtn) unbindBtn.style.display = isScoped ? '' : 'none';

        const poolsSource = state.audioScopeKey === 'global'
            ? (s.audioPools || { bgm: {}, amb: {}, sfx: {} })
            : (s.scopedConfigs?.[state.audioScopeKey]?.audioPools || s.audioPools || { bgm: {}, amb: {}, sfx: {} });
        state.audioRows = { bgm: [], amb: [], sfx: [] };
        for (const ch of ['bgm', 'amb', 'sfx']) {
            for (const [tag, raw] of Object.entries(poolsSource[ch] || {})) {
                const arr = Array.isArray(raw) ? raw : [raw];
                for (const u of arr) {
                    if (u) state.audioRows[ch].push({ tag, url: u });
                }
            }
        }
        renderAudioList(modal);
        if (state.localFavsLoaded) renderLocalAudioLibrary(modal);
        else refreshLocalAudioLibrary(modal);
    }

    return {
        wire,
        loadScope,
        flushAutoSave,
        getCurrentScope: () => state.audioScopeKey || 'global',
        getActiveChannel: () => state.activeAudioChannel || 'bgm',
        syncSearchHint: (_modal, ch, opts) => syncHintInternal(ch, opts),
        triggerAudioSearch: (_modal, ch, opts) => triggerSearchInternal(ch, opts),
    };
}
