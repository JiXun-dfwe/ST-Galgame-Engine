import { getChatScopeInfo, getScopedBgMappings, getScopedAudioPools, resolveTargetAudioPools as resolveScopedTargetAudioPools, isAudioTagInPool, CUE_TYPE } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import { escapeHtml, readBlobAsDataUrl } from '../core/utils.js';
import { createAudioPreview } from './editors/audio-preview.js';
import { getStContext, getRequestHeaders } from '../core/st-context.js';
import { getProxyBase } from '../core/proxy-config.js';
import { stripSameOriginUrl, normalizeAudioUrlKey, extractAudioFingerprint, saveAudioTitleMeta, lookupAudioTitleMeta, fetchAudioFavoriteMeta } from './editors/audio-title-cache.js';

export function createStageManagerPanel({ getSettings, saveSettings, runtime }) {
    const { stopPreview, playPreview: togglePreview } = createAudioPreview({ playingIcon: 'fa-stop', playingTitle: '停止试听' });
    let bgFilesLoaded = false;
    let cachedLocalBgFiles = [];
    let lastKnownCg = null;

    function getCtx() {
        return runtime.tavernBridge?.getContext?.() || getStContext();
    }

    function getSelectedBgScope(modal) {
        const sel = modal?.querySelector?.('#stge-wb-res-scope');
        const key = String(sel?.value || '').trim();
        if (key) {
            const label = key === 'global'
                ? '全局默认'
                : (sel?.selectedOptions?.[0]?.textContent?.replace(/^[👤👥🌐]\s*/, '').trim() || key.replace(/^(char|group):/, ''));
            return { key, label, type: key.startsWith('group:') ? 'group' : (key === 'global' ? 'global' : 'char') };
        }
        const chatScope = getChatScopeInfo(getCtx());
        const s = getSettings();
        const hasScoped = chatScope.key !== 'global' && s?.scopedConfigs?.[chatScope.key]?.bgMappings !== undefined;
        return hasScoped ? chatScope : { key: 'global', label: '全局默认', type: 'global' };
    }

    function getBgMappingsForScope(s, scopeKey) {
        if (!scopeKey || scopeKey === 'global') return s?.bgMappings || {};
        const scoped = s?.scopedConfigs?.[scopeKey];
        if (scoped && scoped.bgMappings !== undefined) return scoped.bgMappings || {};
        return s?.bgMappings || {};
    }

    function saveBgBinding(modal, tag, url) {
        const cleanTag = String(tag || '').trim();
        const cleanUrl = String(url || '').trim();
        if (!cleanTag || !cleanUrl) return null;
        const s = getSettings();
        const scope = getSelectedBgScope(modal);
        if (scope.key === 'global') {
            s.bgMappings = { ...(s.bgMappings || {}), [cleanTag]: cleanUrl };
        } else {
            s.scopedConfigs = s.scopedConfigs || {};
            const prev = s.scopedConfigs[scope.key] || {};
            const baseMap = prev.bgMappings !== undefined ? prev.bgMappings : (s.bgMappings || {});
            s.scopedConfigs[scope.key] = {
                ...prev,
                label: prev.label || scope.label || scope.key,
                type: prev.type || scope.type,
                bgMappings: { ...baseMap, [cleanTag]: cleanUrl },
            };
        }
        saveSettings();
        return scope;
    }

    function saveAudioBinding(modal, channel, tag, url) {
        const ch = channel === 'amb' ? 'amb' : 'bgm';
        const cleanTag = String(tag || '').trim();
        const cleanUrl = String(url || '').trim();
        if (!cleanTag || !cleanUrl) return;
        const s = getSettings();
        const { pools } = resolveTargetAudioPools(s, { create: true, modal });
        pools[ch] = pools[ch] || {};
        pools[ch][cleanTag] = [cleanUrl];
        saveSettings();
    }

    function resolveTargetAudioPools(s, { create = false, modal = null } = {}) {
        const domScope = String(modal?.querySelector?.('#stge-wb-audio-scope')?.value || '').trim();
        return resolveScopedTargetAudioPools(s, getCtx(), { create, scopeOverride: domScope });
    }

    function isTagInPool(ch, tag) {
        return isAudioTagInPool(getSettings(), getCtx(), ch, tag);
    }

    const stripSameOrigin = stripSameOriginUrl;
    const normalizeAudioUrlForCompare = normalizeAudioUrlKey;
    function findAudioMappingByUrl(modal, ch, urls, meta = null) {
        const rawList = (Array.isArray(urls) ? urls : [urls]).filter(Boolean);
        const targetSet = new Set(rawList.map(normalizeAudioUrlForCompare).filter(Boolean));
        const fpSet = new Set();
        const metaFp = extractAudioFingerprint('', meta);
        if (metaFp) fpSet.add(metaFp);
        for (const u of rawList) { const fp = extractAudioFingerprint(u); if (fp) fpSet.add(fp); }
        if (!targetSet.size && !fpSet.size) return '';
        const s = getSettings();
        const { scopeKey, pools } = resolveTargetAudioPools(s, { create: false, modal });
        const hasOwn = scopeKey !== 'global' && s?.scopedConfigs?.[scopeKey]?.audioPools !== undefined;
        const eff = (scopeKey === 'global' || hasOwn) ? pools : (s?.audioPools || { bgm: {}, amb: {}, sfx: {} });
        for (const [k, raw] of Object.entries(eff?.[ch] || {})) {
            const key = String(k || '').trim();
            if (!key) continue;
            const list = Array.isArray(raw) ? raw : (raw ? [raw] : []);
            for (const entry of list) {
                const u = typeof entry === 'string' ? entry : (entry?.url || '');
                if (targetSet.has(normalizeAudioUrlForCompare(u))) return key;
                if (fpSet.size) { const fp = extractAudioFingerprint(u); if (fp && fpSet.has(fp)) return key; }
            }
        }
        return '';
    }

    function resolveActiveCgTarget() {
        const sr = runtime.stageRenderer;
        const cg = runtime.cgOrchestrator;
        const dp = runtime.dialoguePlayer;
        const ctx = getCtx();
        const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
        const lastCue = cg?._lastCgCue || null;
        const activeCg = sr?.activeCg || null;
        const isVisible = Boolean(sr?.cgLayerEl?.classList?.contains('is-visible'));
        let url = activeCg?.url || lastCue?.url || '';

        let mesId = cg?._lastCgMesId ?? dp?.activeMesId ?? null;
        let slotIndex = lastCue?.slotIndex ?? activeCg?.slotIndex ?? 0;

        if ((mesId === null || mesId === undefined) && chat.length) {
            for (let i = chat.length - 1; i >= 0; i--) {
                const extra = chat[i]?.extra;
                if (!extra) continue;
                const slots = extra.galgameCgSlots;
                if (slots && typeof slots === 'object') {
                    const matchedKey = url
                        ? Object.keys(slots).find(k => slots[k]?.url === url)
                        : Object.keys(slots)[0];
                    if (matchedKey !== undefined) {
                        mesId = i;
                        slotIndex = Number(matchedKey);
                        break;
                    }
                }
                if (url && extra.galgameSnapshot?.activeCg?.url === url) {
                    mesId = i;
                    break;
                }
            }
        }

        const msgExtra = (mesId !== null && mesId !== undefined) ? chat[Number(mesId)]?.extra : null;
        const slotsObj = msgExtra?.galgameCgSlots;
        let slotEntry = slotsObj?.[String(Number(slotIndex))] || null;
        if (!slotEntry && url && slotsObj && typeof slotsObj === 'object') {
            const matchedKey = Object.keys(slotsObj).find(k => slotsObj[k]?.url === url);
            if (matchedKey !== undefined) {
                slotIndex = Number(matchedKey);
                slotEntry = slotsObj[matchedKey];
            }
        }

        let scriptCgDesc = '';
        if (mesId !== null && mesId !== undefined) {
            const rawMes = chat[Number(mesId)]?.mes;
            if (rawMes && /@cg\s*[\(（]/i.test(rawMes)) {
                try {
                    const parsed = parseScriptWithErrors(rawMes);
                    const cgCues = (parsed?.cues || []).filter(c => c?.type === CUE_TYPE.CG && c.action !== 'close' && c.desc);
                    const matchedCue = cgCues.find(c => Number(c.slotIndex ?? 0) === Number(slotIndex ?? 0)) || cgCues[cgCues.length - 1];
                    if (matchedCue?.desc) scriptCgDesc = String(matchedCue.desc).trim();
                } catch {}
            }
        }
        let desc = String(scriptCgDesc || activeCg?.desc || lastCue?.desc || slotEntry?.desc || msgExtra?.galgameSnapshot?.activeCg?.desc || '').trim();
        if (!desc && url) {
            const albums = [
                ...(cg?.getAlbum?.() || []),
                ...(cg?.getAlbum?.('global') || []),
            ];
            const hit = albums.find(it => it?.url === url && String(it.desc || '').trim());
            if (hit) desc = String(hit.desc).trim();
        }

        if (!url) {
            url = slotEntry?.url || msgExtra?.galgameSnapshot?.activeCg?.url || (lastKnownCg && (mesId === null || lastKnownCg.mesId === mesId) ? lastKnownCg.url : '') || '';
        }
        if (url) {
            lastKnownCg = { url, desc, mesId, slotIndex };
        }

        const chars = Array.isArray(lastCue?.chars) && lastCue.chars.length
            ? lastCue.chars
            : (Array.isArray(activeCg?.chars) && activeCg.chars.length
                ? activeCg.chars
                : (Array.isArray(slotEntry?.chars) ? slotEntry.chars : []));

        return { isVisible, url, desc, mesId, slotIndex, chars, lastCue };
    }

    function normalizeBgUrlForCompare(url) {
        const raw = stripSameOrigin(url);
        if (!raw) return '';
        const noHash = raw.split('#')[0];
        const isProxyStream = /^(?:https?:\/\/[^/]+)?(?:\/api\/plugins\/(?:stge-proxy\/picture|picture-proxy)|\/picture)\//i.test(noHash);
        const base = isProxyStream ? noHash : noHash.split('?')[0];
        try { return decodeURIComponent(base); } catch { return base; }
    }

    function findBgMappingByUrl(modal, url) {
        const target = normalizeBgUrlForCompare(url);
        if (!target) return '';
        const s = getSettings();
        const scope = getSelectedBgScope(modal);
        const map = getBgMappingsForScope(s, scope.key);
        for (const [k, v] of Object.entries(map)) {
            const key = String(k || '').trim();
            if (!key) continue;
            if (normalizeBgUrlForCompare(v) === target) return key;
        }
        return '';
    }

    function bgTagMatchesKey(key, tag) {
        const cleanTag = String(tag || '').trim().toLowerCase();
        if (!key || !cleanTag) return false;
        return String(key).split(/[,，]/).map(t => t.trim().toLowerCase()).includes(cleanTag);
    }

    async function favoriteCurrentBg(modal) {
        const sr = runtime.stageRenderer;
        const url = String(sr?.currentBgUrl || runtime.tavernBridge?.getCurrentTavernBackgroundUrl?.() || '').trim();
        if (!url) {
            window.toastr?.info('当前没有可收藏的背景图', 'ST Galgame Engine');
            return;
        }
        const existingTag = findBgMappingByUrl(modal, url);
        if (existingTag) {
            refreshBgCard(modal);
            window.toastr?.info(`当前背景已在映射「${existingTag}」中`, 'ST Galgame Engine');
            return;
        }
        let tag = String(sr?.lastAiBgTag || sr?.currentBgTag || '').trim();
        if (!tag) {
            const guess = decodeURIComponent(url.split('/').pop()?.split('?')[0] || '').replace(/\.[^.]+$/, '').trim();
            tag = guess || `bg_${Date.now()}`;
        }
        const btn = modal.querySelector('#stge-stage-bg-fav');
        if (btn) btn.disabled = true;
        try {
            let finalUrl = url;
            const m = url.match(/^(?:https?:\/\/[^/]+)?(?:\/api\/plugins\/(?:stge-proxy\/picture|picture-proxy)|\/picture)\/(wallhaven|safebooru|konachan|yandere)\/stream\/([^?]+)(?:\?(.*))?$/i);
            if (m) {
                const provider = m[1].toLowerCase();
                const id = decodeURIComponent(m[2]);
                const qs = new URLSearchParams(m[3] || '');
                const imageUrl = qs.get('url') || '';
                const ext = qs.get('ext') || 'jpg';
                const resp = await fetch(`${getProxyBase('picture')}/${provider}/favorite`, {
                    method: 'POST',
                    headers: getRequestHeaders({ 'Content-Type': 'application/json' }),
                    body: JSON.stringify({ id, imageUrl, ext }),
                });
                const data = await resp.json().catch(() => null);
                if (resp.ok && data?.ok && data.favoriteUrl) {
                    finalUrl = data.favoriteUrl;
                }
            }
            const savedScope = saveBgBinding(modal, tag, finalUrl);
            if (sr && finalUrl !== url) {
                await sr.setBackground?.(finalUrl, 'cut', { force: true, skipCutscene: true, manual: true });
            }
            if (sr) sr.currentBgTag = tag;
            runtime.resourceEditors?.load?.(modal);
            refreshBgCard(modal);
            window.toastr?.success(`已收藏到「${savedScope?.label || '全局默认'}」背景映射「${tag}」`, 'ST Galgame Engine');
        } catch (err) {
            window.toastr?.error(`收藏背景失败：${err?.message || err}`, 'ST Galgame Engine');
        } finally {
            refreshBgCard(modal);
        }
    }

    async function applyBackgroundUrl(modal, url, { tagOverride = undefined } = {}) {
        const cleanUrl = String(url || '').trim();
        if (!cleanUrl) return;
        const sr = runtime.stageRenderer;
        await sr?.setBackground?.(cleanUrl, 'crossfade', { force: true, skipCutscene: true, manual: true });
        if (sr) {
            sr.currentBgTag = tagOverride !== undefined ? String(tagOverride || '').trim() : '';
        }
        refreshBgCard(modal);
        window.toastr?.success('已应用为当前舞台背景', 'ST Galgame Engine');
    }

    async function applyCgUrl(modal, url, descOverride = null) {
        const cleanUrl = String(url || '').trim();
        if (!cleanUrl) return;
        const target = resolveActiveCgTarget();
        const desc = descOverride !== null ? descOverride : (modal.querySelector('#stge-stage-cg-desc')?.value?.trim() || target.desc);
        await runtime.stageRenderer?.showCg?.(cleanUrl, desc, { transition: 'fade' });
        const cg = runtime.cgOrchestrator;
        if (cg) {
            const nextCue = target.lastCue
                ? { ...target.lastCue, desc, url: cleanUrl }
                : { type: 'cg', chars: target.chars, desc, url: cleanUrl, slotIndex: target.slotIndex, transition: 'fade' };
            cg._lastCgCue = nextCue;
            cg._lastCgMesId = target.mesId;
            if (target.mesId !== null && target.mesId !== undefined) {
                cg._setSlotBinding?.(target.mesId, nextCue.slotIndex ?? 0, {
                    url: cleanUrl,
                    chars: nextCue.chars || [],
                    desc,
                });
            }
        }
        refresh(modal);
        window.toastr?.success('已替换当前 CG 并绑定到本楼层槽位', 'ST Galgame Engine');
    }

    async function populateBgSelect(modal, force = false) {
        const sel = modal.querySelector('#stge-stage-bg-local-select');
        if (!sel) return;
        if (!bgFilesLoaded || force) {
            cachedLocalBgFiles = await runtime.tavernBridge?.fetchBackgroundFiles?.(force) || [];
            bgFilesLoaded = true;
        }
        const curVal = sel.value;
        sel.innerHTML = '<option value="">-- 从背景标签映射或本地库选择 --</option>';

        const bgScope = getSelectedBgScope(modal);
        const bgMap = getBgMappingsForScope(getSettings(), bgScope.key);
        const mapEntries = Object.entries(bgMap).filter(([k, v]) => String(k || '').trim() && String(v || '').trim());
        if (mapEntries.length) {
            const grpMap = document.createElement('optgroup');
            grpMap.label = `背景映射（${bgScope.label}）`;
            for (const [bgTag, bgUrl] of mapEntries) {
                const opt = document.createElement('option');
                opt.value = String(bgUrl);
                opt.dataset.bgTag = String(bgTag);
                opt.textContent = String(bgTag);
                grpMap.appendChild(opt);
            }
            sel.appendChild(grpMap);
        }

        if (cachedLocalBgFiles.length) {
            const grpLocal = document.createElement('optgroup');
            grpLocal.label = '酒馆本地背景库';
            for (const f of cachedLocalBgFiles) {
                const opt = document.createElement('option');
                opt.value = `/backgrounds/${runtime.tavernBridge._encodeBackgroundPath(f)}`;
                opt.textContent = f;
                grpLocal.appendChild(opt);
            }
            sel.appendChild(grpLocal);
        }

        if (curVal) sel.value = curVal;
    }

    function refreshBgCard(modal) {
        const sr = runtime.stageRenderer;
        const appliedTag = String(sr?.currentBgTag || '').trim();
        const aiTag = String(sr?.lastAiBgTag || '').trim();
        const bindTag = aiTag || appliedTag;
        const url = sr?.currentBgUrl || runtime.tavernBridge?.getCurrentTavernBackgroundUrl?.() || '';
        const mappedTag = findBgMappingByUrl(modal, url);
        const displayTag = mappedTag || appliedTag;
        const tagEl = modal.querySelector('#stge-stage-bg-tag');
        const aiWrapEl = modal.querySelector('#stge-stage-bg-ai-wrap');
        const aiTagEl = modal.querySelector('#stge-stage-bg-ai-tag');
        const imgEl = modal.querySelector('#stge-stage-bg-preview');
        const emptyEl = modal.querySelector('#stge-stage-bg-empty');
        const searchIn = modal.querySelector('#stge-wb-pic-search-input');
        if (tagEl) tagEl.textContent = displayTag || '无';
        if (aiTagEl) aiTagEl.textContent = aiTag || '无';
        if (aiWrapEl) {
            const showAi = Boolean(aiTag && !bgTagMatchesKey(displayTag, aiTag));
            aiWrapEl.style.display = showAi ? 'inline-flex' : 'none';
        }
        if (imgEl && emptyEl) {
            if (url) {
                imgEl.src = url;
                imgEl.style.display = '';
                emptyEl.style.display = 'none';
            } else {
                imgEl.removeAttribute('src');
                imgEl.style.display = 'none';
                emptyEl.style.display = '';
            }
        }
        if (searchIn && !searchIn.value.trim() && bindTag) {
            searchIn.value = bindTag.replace(/[_-]+/g, ' ');
        }
        const favBtn = modal.querySelector('#stge-stage-bg-fav');
        if (favBtn) {
            const mapped = Boolean(mappedTag);
            favBtn.classList.toggle('is-fav', mapped);
            favBtn.disabled = !url || mapped;
            favBtn.innerHTML = mapped
                ? '<i class="fa-solid fa-star"></i> 已收藏'
                : '<i class="fa-solid fa-star"></i> 收藏到映射';
            favBtn.title = mapped
                ? `当前背景已在映射「${mappedTag}」中（如需一图多标可在上方映射标签栏用逗号分隔添加）`
                : '永久收藏当前背景并加入当前作用域的背景标签映射';
        }
    }

    function refreshCgCard(modal) {
        const target = resolveActiveCgTarget();
        const badgeEl = modal.querySelector('#stge-stage-cg-status');
        const slotEl = modal.querySelector('#stge-stage-cg-slot');
        const imgEl = modal.querySelector('#stge-stage-cg-preview');
        const emptyEl = modal.querySelector('#stge-stage-cg-empty');
        const descIn = modal.querySelector('#stge-stage-cg-desc');
        const toggleBtn = modal.querySelector('#stge-stage-cg-toggle');

        if (badgeEl) {
            badgeEl.textContent = target.isVisible ? '显示中' : (target.url ? '已隐藏' : '无 CG');
            badgeEl.classList.toggle('is-active', target.isVisible);
        }
        if (slotEl) {
            slotEl.textContent = target.mesId !== null && target.mesId !== undefined
                ? `楼层 #${target.mesId} · 槽位 #${target.slotIndex ?? 0}`
                : '未绑定楼层';
        }
        if (imgEl && emptyEl) {
            if (target.url) {
                imgEl.src = target.url;
                imgEl.style.display = '';
                emptyEl.style.display = 'none';
            } else {
                imgEl.removeAttribute('src');
                imgEl.style.display = 'none';
                emptyEl.style.display = '';
            }
        }
        if (descIn && document.activeElement !== descIn) {
            descIn.value = target.desc || '';
        }
        if (toggleBtn) {
            toggleBtn.innerHTML = target.isVisible
                ? '<i class="fa-solid fa-eye-slash"></i> 隐藏 CG'
                : '<i class="fa-solid fa-eye"></i> 显示 CG';
            toggleBtn.disabled = !target.isVisible && !target.url;
        }
    }

    function formatAudioMetaDisplay({ mappedTag, tag, url, meta }) {
        const urlFp = extractAudioFingerprint(url);
        const metaFp = extractAudioFingerprint('', meta) || extractAudioFingerprint(meta?.favoriteUrl || meta?.streamUrl || '');
        const safeMeta = (urlFp && metaFp && urlFp !== metaFp) ? null : meta;
        const cached = lookupAudioTitleMeta(safeMeta ? [url, safeMeta?.streamUrl, safeMeta?.favoriteUrl] : [url], safeMeta);
        const rawName = String(safeMeta?.name || '').trim();
        const isBareIdOrFile = !rawName || /^\d+$/.test(rawName) || safeMeta?.provider === 'pool';
        const realName = (!isBareIdOrFile ? rawName : '') || String(cached?.name || '').trim();
        const realArtist = String(safeMeta?.artist || cached?.artist || '').trim();
        const provRaw = String(safeMeta?.provider || cached?.provider || '').trim();
        const provLabel = provRaw === 'netease' ? '网易云' : (provRaw === 'freesound' ? 'Freesound' : '');
        if (mappedTag) {
            if (realName) {
                const title = realArtist ? `${realName} - ${realArtist}` : realName;
                return [title, '本地映射'].join(' · ');
            }
            if (url) {
                const rawFile = decodeURIComponent(String(url).split('/').pop()?.split('?')[0] || '');
                const stem = rawFile.replace(/\.[^.]+$/, '').trim();
                const fallback = /^\d+$/.test(stem) ? `#${stem}` : (stem || rawFile || '本地音频');
                return [fallback, '本地映射'].join(' · ');
            }
            return '本地映射';
        }
        if (realName) return [realName, realArtist, provLabel || (provRaw && provRaw !== 'pool' ? provRaw : '')].filter(Boolean).join(' · ');
        if (url) {
            const rawFile = decodeURIComponent(String(url).split('/').pop()?.split('?')[0] || '');
            const stem = rawFile.replace(/\.[^.]+$/, '').trim();
            if (/^\d+$/.test(stem)) return `音频 #${stem}`;
            return stem || rawFile || url;
        }
        return tag ? '当前未解析到音频源' : '当前无活跃音频';
    }

    function getAudioSearchParamsForChannel(modal, ch) {
        const state = runtime.audioManager?.getCurrentState?.() || {};
        const isBgm = ch === 'bgm';
        const lastStopped = isBgm ? state.bgmLastStopped : state.ambLastStopped;
        const tag = (isBgm ? state.bgmTag : state.ambTag) || lastStopped?.tag || '';
        const meta = (isBgm ? state.bgmMeta : state.ambMeta) || lastStopped?.meta || null;
        const url = (isBgm ? state.bgmUrl : state.ambUrl) || lastStopped?.url || '';
        const mappedTag = findAudioMappingByUrl(modal, ch, [url, meta?.streamUrl, meta?.favoriteUrl], meta);
        const bindTag = String(tag || mappedTag || '').trim();
        const firstToken = bindTag ? bindTag.split(/[,，]/)[0].trim() : '';
        const query = firstToken ? firstToken.replace(/[_-]+/g, ' ') : '';
        return { query, bindTag };
    }

    function refreshAudioCard(modal, ch) {
        const state = runtime.audioManager?.getCurrentState?.() || {};
        const isBgm = ch === 'bgm';
        const lastStopped = isBgm ? state.bgmLastStopped : state.ambLastStopped;
        const tag = (isBgm ? state.bgmTag : state.ambTag) || lastStopped?.tag || '';
        const playing = isBgm ? state.bgmPlaying : state.ambPlaying;
        const pending = isBgm ? state.bgmPending : state.ambPending;
        const meta = (isBgm ? state.bgmMeta : state.ambMeta) || lastStopped?.meta || null;
        const url = (isBgm ? state.bgmUrl : state.ambUrl) || lastStopped?.url || '';
        const mappedTag = findAudioMappingByUrl(modal, ch, [url, meta?.streamUrl, meta?.favoriteUrl], meta);
        const displayTag = mappedTag || tag;

        const tagEl = modal.querySelector(`#stge-stage-${ch}-tag`);
        const aiWrapEl = modal.querySelector(`#stge-stage-${ch}-ai-wrap`);
        const aiTagEl = modal.querySelector(`#stge-stage-${ch}-ai-tag`);
        const statusEl = modal.querySelector(`#stge-stage-${ch}-status`);
        const metaEl = modal.querySelector(`#stge-stage-${ch}-meta`);
        const stopBtn = modal.querySelector(`#stge-stage-${ch}-stop`);

        if (tagEl) tagEl.textContent = displayTag || '无';
        if (aiTagEl) aiTagEl.textContent = tag || '无';
        if (aiWrapEl) {
            const showAi = Boolean(tag && mappedTag && !bgTagMatchesKey(mappedTag, tag));
            aiWrapEl.style.display = showAi ? 'inline-flex' : 'none';
        }
        if (statusEl) {
            statusEl.textContent = playing ? '播放中' : (pending ? '待点击恢复' : (lastStopped ? '已停止' : '未播放'));
            statusEl.classList.toggle('is-active', Boolean(playing));
        }
        if (metaEl) {
            metaEl.textContent = formatAudioMetaDisplay({ mappedTag, tag, url, meta });
            const urlsToCheck = [url, meta?.streamUrl, meta?.favoriteUrl];
            const rawName = String(meta?.name || '').trim();
            const needsServerMeta = (!rawName || /^\d+$/.test(rawName) || meta?.provider === 'pool')
                && !lookupAudioTitleMeta(urlsToCheck, meta)?.name;
            if (needsServerMeta) {
                fetchAudioFavoriteMeta(urlsToCheck, meta, () => {
                    if (modal.isConnected) refreshAudioCard(modal, ch);
                });
            }
        }
        if (stopBtn) {
            if (playing) {
                stopBtn.innerHTML = '<i class="fa-solid fa-stop"></i> 停止';
                stopBtn.disabled = false;
            } else {
                stopBtn.innerHTML = '<i class="fa-solid fa-play"></i> 播放';
                stopBtn.disabled = !pending && !lastStopped && !tag;
            }
        }
        const favBtn = modal.querySelector(`#stge-stage-${ch}-fav`);
        if (favBtn) {
            const mapped = Boolean(mappedTag);
            favBtn.classList.toggle('is-fav', mapped);
            favBtn.disabled = mapped || (!tag && !url);
            favBtn.innerHTML = mapped ? '<i class="fa-solid fa-star"></i> 已收藏' : '<i class="fa-solid fa-star"></i> 添加到映射';
            favBtn.title = mapped ? `当前音频已在映射「${mappedTag}」中（如需一曲多标可在下方标签栏用逗号分隔添加）` : '收藏并添加到音频标签映射';
        }
        const activeCh = runtime.resourceEditors?.getActiveAudioChannel?.();
        if (activeCh === ch) {
            const hint = getAudioSearchParamsForChannel(modal, ch);
            runtime.resourceEditors?.syncAudioSearchHint?.(modal, ch, hint);
        }
    }
    function refresh(modal) {
        if (!modal) return;
        refreshBgCard(modal);
        refreshCgCard(modal);
        refreshAudioCard(modal, 'bgm');
        refreshAudioCard(modal, 'amb');
    }

    function wireBgEvents(modal) {
        modal.querySelector('#stge-stage-bg-fav')?.addEventListener('click', () => favoriteCurrentBg(modal));
        modal.querySelector('#stge-wb-res-scope')?.addEventListener('change', () => setTimeout(() => refreshBgCard(modal), 0));
        modal.querySelector('#stge-stage-bg-local-apply')?.addEventListener('click', async () => {
            const sel = modal.querySelector('#stge-stage-bg-local-select');
            const url = sel?.value;
            if (!url) { window.toastr?.info('请先选择一张背景', 'ST Galgame Engine'); return; }
            const mappedTag = sel?.selectedOptions?.[0]?.dataset?.bgTag || null;
            await applyBackgroundUrl(modal, url, mappedTag ? { tagOverride: mappedTag } : {});
        });

        modal.querySelector('#stge-stage-bg-url-apply')?.addEventListener('click', async () => {
            const url = modal.querySelector('#stge-stage-bg-url-input')?.value?.trim();
            if (!url) { window.toastr?.info('请输入背景图片 URL', 'ST Galgame Engine'); return; }
            await applyBackgroundUrl(modal, url);
        });

        modal.querySelector('#stge-stage-bg-upload')?.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
                const dataUrl = await readBlobAsDataUrl(file, '读取背景图失败');
                const stem = (runtime.stageRenderer?.currentBgTag || file.name.replace(/\.[^.]+$/, '') || 'bg').trim();
                const uploaded = await runtime.tavernBridge?.uploadNativeBackground?.(dataUrl, stem);
                const finalUrl = uploaded?.url || await runtime.tavernBridge?.saveUserImage?.(dataUrl, { chName: 'GalgameBG', filename: `bg_${Date.now()}` });
                if (!finalUrl) throw new Error('上传背景失败');
                bgFilesLoaded = false;
                await applyBackgroundUrl(modal, finalUrl);
            } catch (err) {
                window.toastr?.warning(`上传背景失败：${err?.message || err}`, 'ST Galgame Engine');
            }
        });

    }

    function wireCgEvents(modal) {
        modal.querySelector('#stge-stage-cg-toggle')?.addEventListener('click', async () => {
            const target = resolveActiveCgTarget();
            if (target.isVisible) {
                if (target.url) lastKnownCg = { url: target.url, desc: target.desc, mesId: target.mesId, slotIndex: target.slotIndex };
                runtime.stageRenderer?.hideCg?.();
            } else if (target.url) {
                await runtime.stageRenderer?.showCg?.(target.url, target.desc, { transition: 'fade' });
            }
            refreshCgCard(modal);
        });

        modal.querySelector('#stge-stage-cg-retry')?.addEventListener('click', () => {
            const target = resolveActiveCgTarget();
            const desc = modal.querySelector('#stge-stage-cg-desc')?.value?.trim() || target.desc;
            if (!desc) {
                window.toastr?.info('请先填写 CG 画面描述再重绘', 'ST Galgame Engine');
                return;
            }
            const nextCue = target.lastCue
                ? { ...target.lastCue, desc, url: null }
                : { type: 'cg', chars: target.chars, desc, slotIndex: target.slotIndex ?? 0, transition: 'fade' };
            runtime.cgOrchestrator?.retryCg?.(nextCue, { mesId: target.mesId });
            window.toastr?.info('已提交 CG 重绘任务，完成后将自动更新当前楼层槽位', 'ST Galgame Engine');
        });

        modal.querySelector('#stge-stage-cg-album-toggle')?.addEventListener('click', () => {
            const box = modal.querySelector('#stge-stage-cg-album-picker');
            if (!box) return;
            const willShow = box.style.display === 'none';
            box.style.display = willShow ? '' : 'none';
            if (!willShow) return;
            const items = [
                ...(runtime.cgOrchestrator?.getAlbum?.() || []),
                ...(runtime.cgOrchestrator?.getAlbum?.('global') || []),
            ];
            const seen = new Set();
            const unique = items.filter(it => it?.url && !seen.has(it.url) && seen.add(it.url));
            if (!unique.length) {
                box.innerHTML = '<div class="stge-empty">CG 相册暂无可用图片</div>';
                return;
            }
            box.innerHTML = '';
            const grid = document.createElement('div');
            grid.className = 'stge-stage-thumb-grid';
            for (const it of unique.slice(0, 16)) {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'stge-stage-thumb-item';
                btn.title = it.desc || '点击替换为当前 CG';
                btn.innerHTML = `<img src="${escapeHtml(it.url)}" loading="lazy" alt="cg" /><span>${escapeHtml((it.desc || '应用').slice(0, 14))}</span>`;
                btn.addEventListener('click', async () => {
                    await applyCgUrl(modal, it.url, it.desc || null);
                    box.style.display = 'none';
                });
                grid.appendChild(btn);
            }
            box.appendChild(grid);
        });

        modal.querySelector('#stge-stage-cg-upload')?.addEventListener('change', async (e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            try {
                const dataUrl = await readBlobAsDataUrl(file, '读取 CG 失败');
                const savedUrl = await runtime.tavernBridge?.saveUserImage?.(dataUrl, {
                    format: 'png',
                    chName: 'GalgameCG',
                    filename: `cg_${Date.now()}`,
                });
                if (!savedUrl) throw new Error('上传 CG 失败');
                await applyCgUrl(modal, savedUrl);
            } catch (err) {
                window.toastr?.warning(`导入 CG 失败：${err?.message || err}`, 'ST Galgame Engine');
            }
        });
    }

    function wireAudioEvents(modal, ch) {
        const label = ch === 'bgm' ? 'BGM' : '环境音';
        const getCurTag = () => {
            const st = runtime.audioManager?.getCurrentState?.() || {};
            return ch === 'bgm'
                ? (st.bgmTag || st.bgmLastStopped?.tag || '')
                : (st.ambTag || st.ambLastStopped?.tag || '');
        };

        const applyAudioChoice = (url, meta = null) => {
            const cleanUrl = String(url || '').trim();
            if (!cleanUrl) return;
            stopPreview();
            const tag = getCurTag() || modal.querySelector(`#stge-stage-${ch}-search-q`)?.value?.trim() || '';
            runtime.audioManager?.applyManualTrack?.(ch, tag || cleanUrl, { url: cleanUrl, meta });
            if (tag) {
                saveAudioBinding(modal, ch, tag, cleanUrl);
                runtime.resourceEditors?.load?.(modal);
            }
            refreshAudioCard(modal, ch);
            window.toastr?.success(tag ? `已切换${label}并绑定到标签「${tag}」` : `已切换当前${label}`, 'ST Galgame Engine');
        };

        modal.querySelector(`#stge-stage-${ch}-fav`)?.addEventListener('click', async () => {
            const st0 = runtime.audioManager?.getCurrentState?.() || {};
            const curMeta0 = ch === 'bgm' ? (st0.bgmMeta || st0.bgmLastStopped?.meta) : (st0.ambMeta || st0.ambLastStopped?.meta);
            const curUrl0 = ch === 'bgm' ? (st0.bgmUrl || st0.bgmLastStopped?.url) : (st0.ambUrl || st0.ambLastStopped?.url);
            const existingTag = findAudioMappingByUrl(modal, ch, [curUrl0, curMeta0?.streamUrl, curMeta0?.favoriteUrl], curMeta0);
            if (existingTag) {
                refreshAudioCard(modal, ch);
                window.toastr?.info(`当前音频已在映射「${existingTag}」中`, 'ST Galgame Engine');
                return;
            }
            const acTag = getCurTag() || modal.querySelector(`#stge-stage-${ch}-search-q`)?.value?.trim() || '';
            if (!acTag) {
                window.toastr?.info(`当前没有可收藏的${label}标签`, 'ST Galgame Engine');
                return;
            }
            const favBtn = modal.querySelector(`#stge-stage-${ch}-fav`);
            if (favBtn) favBtn.disabled = true;
            try {
                const st = runtime.audioManager?.getCurrentState?.() || {};
                const curMeta = ch === 'bgm' ? st.bgmMeta : st.ambMeta;
                const curUrl = ch === 'bgm' ? st.bgmUrl : st.ambUrl;
                let meta = runtime.audioManager?.getResolvedAudioMeta?.(ch, acTag) || curMeta || (curUrl ? { streamUrl: curUrl } : null);
                if (!meta) {
                    const url = await runtime.audioManager?._resolveAudioUrl?.(ch, acTag, { loop: ch === 'amb' });
                    meta = runtime.audioManager?.getResolvedAudioMeta?.(ch, acTag) || (url ? { streamUrl: url } : null);
                }
                let finalUrl = meta?.streamUrl || '';
                if (meta?.id && (meta.provider === 'netease' || meta.provider === 'freesound')) {
                    const favRes = await runtime.audioManager?.favoriteAudioItem?.(meta);
                    if (favRes?.favoriteUrl) finalUrl = favRes.favoriteUrl;
                }
                if (!finalUrl) {
                    window.toastr?.warning('当前音频暂无可收藏的在线源', 'ST Galgame Engine');
                    return;
                }
                const s = getSettings();
                const { scopeKey, pools: targetPools } = resolveTargetAudioPools(s, { create: true, modal });
                targetPools[ch] = targetPools[ch] || {};
                const arr = Array.isArray(targetPools[ch][acTag]) ? targetPools[ch][acTag] : (targetPools[ch][acTag] ? [targetPools[ch][acTag]] : []);
                const existingFinal = findAudioMappingByUrl(modal, ch, finalUrl, curMeta || meta);
                if (existingFinal) {
                    if (curMeta) curMeta.favoriteUrl = finalUrl;
                    window.toastr?.info(`当前音频已在映射「${existingFinal}」中`, 'ST Galgame Engine');
                    return;
                }
                if (!arr.includes(finalUrl)) arr.push(finalUrl);
                targetPools[ch][acTag] = arr;
                if (curMeta) curMeta.favoriteUrl = finalUrl;
                saveAudioTitleMeta({ urls: [curUrl, finalUrl], meta: curMeta || meta });
                runtime.audioManager?.syncFavoritedTrackUrl?.(ch, acTag, finalUrl, curMeta || meta);
                saveSettings();
                runtime.resourceEditors?.load?.(modal);
                const scopeHint = scopeKey === 'global' ? '全局默认' : (s.scopedConfigs?.[scopeKey]?.label || scopeKey);
                window.toastr?.success(`已收藏 [${acTag}] 到 ${ch.toUpperCase()} 标签池（${scopeHint}）`, 'ST Galgame Engine');
            } catch (err) {
                window.toastr?.error(err?.message || '收藏失败', 'ST Galgame Engine');
            } finally {
                refreshAudioCard(modal, ch);
            }
        });

        modal.querySelector(`#stge-stage-${ch}-stop`)?.addEventListener('click', () => {
            stopPreview();
            const st = runtime.audioManager?.getCurrentState?.() || {};
            const isPlaying = ch === 'bgm' ? st.bgmPlaying : st.ambPlaying;
            if (isPlaying) {
                if (ch === 'bgm') runtime.audioManager?.stopBgm?.(0.5);
                else runtime.audioManager?.stopAmbience?.(0.5);
            } else {
                const resumed = runtime.audioManager?.resumeLastTrack?.(ch);
                if (!resumed) {
                    const tag = getCurTag();
                    if (tag) {
                        runtime.audioManager?.unlock?.();
                        if (ch === 'bgm') runtime.audioManager?.playBgm?.(tag, 0.5);
                        else runtime.audioManager?.playAmbience?.(tag, 0.5);
                    } else {
                        window.toastr?.info(`当前没有可播放的${label}`, 'ST Galgame Engine');
                    }
                }
            }
            refreshAudioCard(modal, ch);
        });

        modal.querySelector(`#stge-stage-${ch}-reroll`)?.addEventListener('click', async () => {
            const tag = getCurTag();
            if (!tag) {
                window.toastr?.info(`当前没有活跃的${label}标签，请使用下方搜索或自定义 URL`, 'ST Galgame Engine');
                return;
            }
            const btn = modal.querySelector(`#stge-stage-${ch}-reroll`);
            if (btn) btn.disabled = true;
            try {
                const meta = await runtime.audioManager?.refreshAudioTag?.(ch, tag, { loop: ch === 'amb' });
                if (!meta?.streamUrl) {
                    window.toastr?.warning(`换一首失败（请确认已启用在线音频源或使用下方搜索）`, 'ST Galgame Engine');
                    return;
                }
                applyAudioChoice(meta.streamUrl, meta);
            } catch (err) {
                window.toastr?.warning(`换一首失败：${err?.message || err}`, 'ST Galgame Engine');
            } finally {
                if (btn) btn.disabled = false;
            }
        });

        modal.querySelector(`#stge-stage-${ch}-go-search`)?.addEventListener('click', () => {
            const hint = getAudioSearchParamsForChannel(modal, ch);
            runtime.resourceEditors?.triggerAudioSearch?.(modal, ch, { ...hint, autoSearch: Boolean(hint.query) });
        });
    }
    function wire(modal) {
        if (!modal || modal.dataset.stageManagerWired) return;
        modal.dataset.stageManagerWired = '1';
        modal.querySelectorAll('.stge-stage-refresh-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                bgFilesLoaded = false;
                refresh(modal);
            });
        });
        wireBgEvents(modal);
        wireCgEvents(modal);
        modal.querySelector('#stge-wb-audio-scope')?.addEventListener('change', () => setTimeout(() => {
            runtime.audioManager?.clearRemoteCache?.();
            refreshAudioCard(modal, 'bgm');
            refreshAudioCard(modal, 'amb');
        }, 0));
        modal.addEventListener('stge:audio-channel-change', (e) => {
            const nextCh = e?.detail?.channel || 'bgm';
            if (nextCh === 'bgm' || nextCh === 'amb') {
                const hint = getAudioSearchParamsForChannel(modal, nextCh);
                runtime.resourceEditors?.syncAudioSearchHint?.(modal, nextCh, hint);
            } else {
                runtime.resourceEditors?.syncAudioSearchHint?.(modal, nextCh, { query: '', bindTag: '' });
            }
        });
        modal.addEventListener('stge:audio-pool-changed', (e) => {
            runtime.audioManager?.clearRemoteCache?.(e?.detail?.channel || null);
            refreshAudioCard(modal, 'bgm');
            refreshAudioCard(modal, 'amb');
        });
        wireAudioEvents(modal, 'bgm');
        wireAudioEvents(modal, 'amb');
    }

    function applyAudioUrl(modal, channel, url, { tagOverride = '', meta = null } = {}) {
        const ch = channel === 'amb' ? 'amb' : 'bgm';
        const label = ch === 'bgm' ? '音乐' : '环境音';
        const cleanUrl = String(url || '').trim();
        if (!cleanUrl) return;
        stopPreview();
        const st = runtime.audioManager?.getCurrentState?.() || {};
        const curTag = ch === 'bgm' ? st.bgmTag : st.ambTag;
        const tag = String(tagOverride || curTag || '').trim();
        const cached = lookupAudioTitleMeta(cleanUrl, meta);
        const fallbackName = decodeURIComponent(cleanUrl.split('/').pop()?.split('?')[0] || tag || cleanUrl);
        const finalMeta = meta?.name
            ? { ...meta, streamUrl: cleanUrl }
            : (cached?.name ? { ...cached, streamUrl: cleanUrl } : { provider: 'pool', name: fallbackName, streamUrl: cleanUrl });
        if (finalMeta?.name && finalMeta.provider !== 'pool') saveAudioTitleMeta({ url: cleanUrl, meta: finalMeta });
        runtime.audioManager?.applyManualTrack?.(ch, tag || cleanUrl, {
            url: cleanUrl,
            meta: finalMeta,
        });
        refreshAudioCard(modal, ch);
        window.toastr?.success(`已替换为当前${label}${tag ? `（${tag}）` : ''}`, 'ST Galgame Engine');
    }

    return { wire, refresh, stopPreview, applyBackgroundUrl, applyAudioUrl };
}
