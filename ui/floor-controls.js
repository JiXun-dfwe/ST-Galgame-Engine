import { findNearestSnapshot } from '../core/state-snapshot.js';
import { getChatScopeInfo, getScopedAudioPools, resolveTargetAudioPools as resolveScopedTargetAudioPools, isAudioTagInPool } from '../core/constants.js';
import { ensureRegexPresetsInstalled, setRegexPresetsEnabled } from '../core/regex-manager.js';
import { openBranchTreeModal } from './branch-tree-modal.js';
import { Popup } from '../../../../popup.js';
import { escapeHtml, scrollMessageIntoChat } from '../core/utils.js';
import { openImageLightbox, openModalDialog, closeModalDialog, bindBackdropClose } from './modal.js';
import { setProxyBaseUrl, getProxyRoot } from '../core/proxy-config.js';
import { restartProxyHotSync } from '../core/proxy-sync.js';



export function createFloorControls({
    getContext,
    getSettings,
    saveSettings,
    parseMessageAt,
    runtime,
    openWorkbench,
}) {
const TTS_STATE_TITLES = {
    idle: '点击播放 / 生成语音（长按重新生成）',
    loading: '正在生成语音...',
    cached: '已有缓存语音（点击播放，长按重新生成）',
    playing: '正在播放语音（点击停止，长按重新生成）',
};

function isRecentLongPress(btnEl) {
    if (!btnEl) return false;
    if (btnEl.dataset.stgeLongPressed === '1') {
        delete btnEl.dataset.stgeLongPressed;
        return true;
    }
    const ts = Number(btnEl.dataset.stgeLongPressAt || 0);
    return ts > 0 && (Date.now() - ts) < 450;
}

function bindTtsLongPress(btnEl, onLongPress) {
    if (!btnEl || btnEl.dataset.stgeLongPressBound === '1') return;
    btnEl.dataset.stgeLongPressBound = '1';
    let timer = null, startX = 0, startY = 0;
    const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
    btnEl.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        if (!getSettings()?.enabled || !getSettings()?.tts?.enabled) return;
        cancel();
        delete btnEl.dataset.stgeLongPressed;
        startX = e.clientX; startY = e.clientY;
        timer = setTimeout(() => {
            timer = null;
            btnEl.dataset.stgeLongPressed = '1';
            btnEl.dataset.stgeLongPressAt = String(Date.now());
            onLongPress?.();
        }, 500);
    });
    btnEl.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 12) cancel(); });
    btnEl.addEventListener('pointerup', cancel);
    btnEl.addEventListener('pointercancel', cancel);
    btnEl.addEventListener('pointerleave', cancel);
    btnEl.addEventListener('contextmenu', (e) => { if (btnEl.dataset.stgeLongPressed === '1') e.preventDefault(); });
}

function applyTtsHornVisualState(btnEl, state = 'idle') {
    if (!btnEl) return;
    const normalized = TTS_STATE_TITLES[state] ? state : 'idle';
    btnEl.dataset.ttsState = normalized;
    btnEl.classList.remove('fa-bullhorn', 'fa-volume-high', 'fa-spinner', 'fa-circle-notch', 'fa-spin', 'is-active');
    if (normalized === 'loading') {
        btnEl.classList.add('fa-circle-notch');
    } else if (normalized === 'playing') {
        btnEl.classList.add('fa-volume-high');
    } else {
        btnEl.classList.add('fa-bullhorn');
    }
    btnEl.title = TTS_STATE_TITLES[normalized];
}

function getCueForFloorButton(messageIndex) {
    let cue = runtime.dialoguePlayer?.getCurrentCueForFloor?.(messageIndex) || null;
    if (!cue) {
        const parsed = parseMessageAt(messageIndex);
        cue = (parsed?.cues || []).find(c => c?.blocking && c?.text && (c.type === 'dialogue' || c.type === 'thought' || c.type === 'narration')) || null;
    }
    return cue;
}

function syncFloorTtsButton(mesId) {
    if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
    const mesEl = document.querySelector(`#chat .mes[mesid="${Number(mesId)}"]`);
    const btnEl = mesEl?.querySelector('.mes_buttons .stge-tts-btn');
    if (!btnEl) return;
    const cue = getCueForFloorButton(Number(mesId));
    const state = (cue && runtime.ttsRouter?.getCueState) ? runtime.ttsRouter.getCueState(cue) : 'idle';
    applyTtsHornVisualState(btnEl, state);
}

function syncAllTtsButtons() {
    document.querySelectorAll('#chat .mes .mes_buttons .stge-tts-btn').forEach((btnEl) => {
        const mesEl = btnEl.closest('.mes');
        const mesId = Number(mesEl?.getAttribute('mesid'));
        if (!Number.isNaN(mesId)) syncFloorTtsButton(mesId);
    });
    document.querySelectorAll('#stge-log-modal .stge-log-voice[data-tts-key]').forEach((btnEl) => {
        const key = btnEl.dataset.ttsKey || '';
        if (!key) return;
        const state = runtime.ttsRouter?.getKeyState?.(key) || 'idle';
        applyTtsHornVisualState(btnEl, state);
    });
}

runtime.ttsRouter?.onStateChange?.(() => syncAllTtsButtons());

function injectMessageButtons(mesEl, messageIndex) {
    if (!mesEl || mesEl.getAttribute('is_user') === 'true') return;
    const btnBar = mesEl.querySelector('.mes_buttons');
    if (!btnBar || btnBar.querySelector('.stge-mes-btn')) return;

    const editBtn = btnBar.querySelector('.mes_edit');
    const makeBtn = (iconClass, title, action) => {
        const el = document.createElement('div');
        el.className = `mes_button stge-mes-btn fa-solid ${iconClass}`;
        el.title = title;
        el.dataset.stgeAction = action;
        el.addEventListener('click', (e) => {
            e.stopPropagation();
            handleMessageButtonAction(action, mesEl, messageIndex, el);
        });
        return el;
    };

    const buttons = [
        makeBtn('fa-play', '从头重播本楼层', 'replay'),
        makeBtn('fa-book-open', '对话历史记录 (支持跨楼层)', 'log'),
        makeBtn('fa-diagram-project', '剧情分支树', 'branch_tree'),
        makeBtn('fa-palette', 'Galgame 工作台与配置', 'workbench'),
    ];

    for (const btn of buttons) {
        if (editBtn) btnBar.insertBefore(btn, editBtn);
        else btnBar.appendChild(btn);
    }

    // Move native .mes_narrate out of .extraMesButtons ("更多操作") to the right of workbench, or create unified horn button
    const workbenchBtn = btnBar.querySelector('.stge-mes-btn[data-stge-action="workbench"]');
    const nativeNarrateBtn = btnBar.querySelector('.mes_narrate');
    let ttsBtn = nativeNarrateBtn;
    if (!ttsBtn) {
        ttsBtn = document.createElement('div');
        ttsBtn.className = 'mes_button stge-mes-btn stge-tts-btn stge-tts-horn fa-solid fa-bullhorn';
        ttsBtn.title = TTS_STATE_TITLES.idle;
        ttsBtn.dataset.stgeAction = 'tts_replay';
        ttsBtn.dataset.ttsState = 'idle';
    } else {
        ttsBtn.classList.add('mes_button', 'stge-mes-btn', 'stge-tts-btn', 'stge-tts-horn', 'fa-solid', 'fa-bullhorn');
        ttsBtn.dataset.stgeAction = 'tts_replay';
        if (!ttsBtn.dataset.ttsState) ttsBtn.dataset.ttsState = 'idle';
    }
    if (ttsBtn.dataset.stgeHijacked !== '1') {
        ttsBtn.dataset.stgeHijacked = '1';
        ttsBtn.addEventListener('click', (e) => {
            if (!getSettings()?.enabled) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            e.stopPropagation();
            if (isRecentLongPress(ttsBtn)) return;
            handleMessageButtonAction('tts_replay', mesEl, messageIndex, ttsBtn);
        }, true);
    }
    bindTtsLongPress(ttsBtn, () => handleMessageButtonAction('tts_regenerate', mesEl, messageIndex, ttsBtn));
    if (workbenchBtn && workbenchBtn.parentElement === btnBar) {
        btnBar.insertBefore(ttsBtn, workbenchBtn.nextSibling);
    } else if (editBtn) {
        btnBar.insertBefore(ttsBtn, editBtn);
    } else {
        btnBar.appendChild(ttsBtn);
    }
    syncFloorTtsButton(messageIndex);

    // Put Auto & Skip inside native .extraMesButtons ("...") drawer
    const extraBar = btnBar.querySelector('.extraMesButtons');
    if (extraBar && !extraBar.querySelector('.stge-extra-btn')) {
        const makeExtraBtn = (iconClass, title, action) => {
            const el = document.createElement('div');
            el.className = `mes_button stge-mes-btn stge-extra-btn fa-solid ${iconClass}`;
            el.title = title;
            el.dataset.stgeAction = action;
            el.addEventListener('click', (e) => {
                e.stopPropagation();
                handleMessageButtonAction(action, mesEl, messageIndex, el);
            });
            return el;
        };
        const copyBtn = extraBar.querySelector('.mes_copy');
        const extraBtns = [
            makeExtraBtn('fa-backward-step', '上一句', 'prev'),
            makeExtraBtn('fa-forward', '自动推进 (Auto)', 'auto'),
            makeExtraBtn('fa-forward-fast', '快进 (按住 Ctrl 或点击切换)', 'skip'),
        ];
        for (const btn of extraBtns) {
            if (copyBtn) extraBar.insertBefore(btn, copyBtn);
            else extraBar.appendChild(btn);
        }
    }

    if (getSettings()?.enabled) {
        window.STGalgameEngine?.syncFloorParseErrors?.(messageIndex);
    }
}

async function handleMessageButtonAction(action, mesEl, messageIndex, btnEl) {
    runtime.audioManager?.unlock();
    const s = getSettings();

    if (action === 'prev') {
        runtime.dialoguePlayer.sendCommandToMessage(mesEl, 'prev');
    } else if (action === 'log') {
        openFloorLogModal(messageIndex);
    } else if (action === 'branch_tree') {
        openBranchTreeModal({ mesId: messageIndex });
    } else if (action === 'replay') {
        runtime.dialoguePlayer?.abortPlayback?.();
        runtime.dialoguePlayer?.clearFloorErrors?.(messageIndex, { keepParse: false });
        window.STGalgameEngine?.syncFloorParseErrors?.(messageIndex);
        const sent = runtime.dialoguePlayer.sendCommandToMessage(mesEl, 'replay');
        if (!sent) window.toastr?.info('本楼层未检测到 Regex 对话框', 'ST Galgame Engine');
    } else if (action === 'auto') {
        const active = runtime.dialoguePlayer.toggleAuto(null, mesEl);
        document.querySelectorAll('[data-stge-action="auto"]').forEach(b => b.classList.toggle('is-active', active));
    } else if (action === 'skip') {
        const active = runtime.dialoguePlayer.toggleSkip(null, mesEl);
        document.querySelectorAll('[data-stge-action="skip"]').forEach(b => b.classList.toggle('is-active', active));
    } else if (action === 'pure') {
        runtime.stageRenderer.togglePureView();
    } else if (action === 'tts_replay' || action === 'tts_regenerate') {
        if (!s.tts?.enabled) {
            window.toastr?.info('请先在工作台启用 TTS', 'ST Galgame Engine');
            return;
        }
        const cue = getCueForFloorButton(messageIndex);
        if (!cue?.text?.trim()) {
            window.toastr?.info('本楼层暂无可朗读的台词', 'ST Galgame Engine');
            return;
        }
        const isRegen = action === 'tts_regenerate';
        if (!isRegen && runtime.ttsRouter?.isPlayingCue?.(cue)) {
            runtime.ttsRouter.stopCurrentAudio();
            return;
        }
        if (runtime.ttsRouter?.getCueState?.(cue) === 'loading') return;
        if (runtime.ttsRouter?.isSpeakerConfigured && !runtime.ttsRouter.isSpeakerConfigured(cue)) return;
        if (isRegen) window.toastr?.info('正在重新生成该段语音...', 'ST Galgame Engine');
        const needsGen = isRegen || !runtime.ttsRouter?.hasCachedAudio?.(cue);
        const started = await runtime.ttsRouter?.speak(cue, null, null, { forceGenerate: true, forceRegenerate: isRegen });
        if (!started && needsGen && !runtime.ttsRouter?.lastSuperseded) {
            const reason = runtime.ttsRouter?.lastError;
            window.toastr?.warning(reason ? `语音生成失败：${reason}` : '语音生成或播放失败，请检查 TTS 配置', 'ST Galgame Engine');
        }
        syncFloorTtsButton(messageIndex);
    } else if (action === 'workbench') {
        openWorkbench();
    }
}


function openFloorLogModal(messageIndex) {
    let modal = document.getElementById('stge-log-modal');
    if (!modal) {
        modal = document.createElement('dialog');
        modal.id = 'stge-log-modal';
        modal.className = 'stge-wb-dialog stge-log-dialog';
        modal.innerHTML = `
            <div class="stge-wb-window stge-log-window">
                <div class="stge-wb-header">
                    <span class="stge-wb-title stge-log-title"><i class="fa-solid fa-book-open"></i><span>剧情回顾</span></span>
                    <div class="stge-log-header-actions">
                        <label class="stge-log-batch-wrap" title="打开时自动加载及每次点击顶部按钮向上加载的楼层数">
                            <span>每次加载</span>
                            <select class="text_pole stge-log-batch-select">
                                <option value="1">1 楼</option>
                                <option value="3">3 楼</option>
                                <option value="5">5 楼</option>
                                <option value="10">10 楼</option>
                                <option value="all">全部</option>
                            </select>
                        </label>
                        <button class="menu_button stge-wb-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                </div>
                <div class="stge-wb-body stge-log-body" id="stge-log-body"></div>
            </div>
        `;
        modal.querySelector('.stge-wb-close').addEventListener('click', () => closeModalDialog(modal));
        bindBackdropClose(modal);
        document.body.appendChild(modal);
    }

    const body = modal.querySelector('#stge-log-body');
    const batchSelect = modal.querySelector('.stge-log-batch-select');
    const savedBatch = localStorage.getItem('stge_log_batch_size') || '3';
    if (batchSelect) {
        batchSelect.value = ['1', '3', '5', '10', 'all'].includes(savedBatch) ? savedBatch : '3';
    }
    const ctx = getContext();
    const chat = ctx?.chat || [];
    const ttsEnabled = Boolean(getSettings()?.tts?.enabled);
    const floorLineMap = new Map();

    const extractLinesForFloor = (floorIdx) => {
        const parsed = parseMessageAt(floorIdx);
        const out = [];
        let pendingAudio = [];
        let pendingCg = [];
        const pushAudio = (list, cue) => {
            if (!cue) return;
            if (cue.type !== 'bgm' && cue.type !== 'amb' && cue.type !== 'sfx' && cue.type !== 'sfx_loop') return;
            const tag = String(cue.tag || '').trim();
            if (!tag || /^(off|stop|none|clear|关闭|停止|无)$/i.test(tag)) return;
            if (!list.some((it) => it.type === cue.type && it.tag === tag)) {
                list.push({ type: cue.type, tag });
            }
        };
        const pushCg = (list, cue) => {
            if (!cue || cue.type !== 'cg' || cue.action === 'close' || !cue.desc) return;
            list.push({ desc: String(cue.desc || '').trim(), chars: Array.isArray(cue.chars) ? cue.chars : [] });
        };
        for (const c of (parsed?.cues || [])) {
            if (c?.type === 'bgm' || c?.type === 'amb' || c?.type === 'sfx' || c?.type === 'sfx_loop') {
                pushAudio(pendingAudio, c);
                continue;
            }
            if (c?.type === 'cg' && c.action !== 'close' && c.desc) {
                pushCg(pendingCg, c);
                continue;
            }
            if ((!c?.blocking && c?.type !== 'caption') || !c?.text) continue;
            if (/^\[(?:tint|bg|bgm|amb|sfx|cg|expr|show|hide|costume|move|distance|silhouette|portrait|camera|cutscene)\s*:/i.test(c.text.trim())) continue;
            const lineAudio = [...pendingAudio];
            const lineCg = [...pendingCg];
            if (Array.isArray(c.inlineCues) && c.inlineCues.length) {
                const sortedInline = [...c.inlineCues].sort((a, b) => (a?.offset || 0) - (b?.offset || 0));
                for (const ic of sortedInline) {
                    pushAudio(lineAudio, ic?.cue);
                    pushCg(lineCg, ic?.cue);
                }
            }
            out.push({ ...c, _audioCues: lineAudio, _cgCues: lineCg });
            pendingAudio = [];
            pendingCg = [];
        }
        if (pendingAudio.length && out.length) out[out.length - 1]._audioCues = [...(out[out.length - 1]._audioCues || []), ...pendingAudio];
        if (pendingCg.length && out.length) out[out.length - 1]._cgCues = [...(out[out.length - 1]._cgCues || []), ...pendingCg];
        return out;
    };
    const resolveTargetAudioPools = (s, { create = false } = {}) => resolveScopedTargetAudioPools(s, ctx, { create });
    const isTagInPool = (cueType, tag) => isAudioTagInPool(getSettings(), ctx, cueType, tag);
    const normCgChars = (arr) => [...new Set((Array.isArray(arr) ? arr : []).map(c => String(c || '').trim().toLowerCase()).filter(Boolean))].sort().join(',');
    const resolveCgUrlForCue = (cgCue, floorIdx) => {
        if (cgCue?.slotIndex !== null && cgCue?.slotIndex !== undefined) {
            const slotUrl = chat[floorIdx]?.extra?.galgameCgSlots?.[String(Number(cgCue.slotIndex))]?.url;
            if (slotUrl) return slotUrl;
        }
        const desc = String(cgCue?.desc || '').trim();
        if (!desc) return '';
        const targetChars = normCgChars(cgCue?.chars);
        const albums = [
            ...(runtime.cgOrchestrator?.getAlbum?.() || []),
            ...(runtime.cgOrchestrator?.getAlbum?.('global') || []),
        ];
        const exact = albums.find(it => it?.url && String(it.desc || '').trim() === desc && normCgChars(it.chars) === targetChars);
        if (exact?.url) return exact.url;
        const descHit = albums.find(it => it?.url && String(it.desc || '').trim() === desc);
        if (descHit?.url) return descHit.url;
        const snapCg = chat[floorIdx]?.extra?.galgameSnapshot?.activeCg;
        if (snapCg?.url && (!snapCg.desc || String(snapCg.desc).trim() === desc)) return snapCg.url;
        return '';
    };
    const openCgLightbox = (srcUrl, caption = '') => openImageLightbox(srcUrl, caption);

    const renderLineActionsHtml = (cue, floorIdx, idx) => {
        const parts = [];
        if (ttsEnabled) {
            const ttsKey = runtime.ttsRouter?.getCacheKey?.(cue) || '';
            const ttsState = runtime.ttsRouter?.getCueState?.(cue) || 'idle';
            const iconCls = ttsState === 'loading'
                ? 'fa-circle-notch'
                : (ttsState === 'playing' ? 'fa-volume-high' : 'fa-bullhorn');
            const titleText = TTS_STATE_TITLES[ttsState] || TTS_STATE_TITLES.idle;
            parts.push(`<span class="mes_button stge-tts-horn stge-log-voice fa-solid ${iconCls}" data-floor-idx="${floorIdx}" data-log-idx="${idx}" data-tts-key="${escapeHtml(ttsKey)}" data-tts-state="${ttsState}" title="${escapeHtml(titleText)}"></span>`);
        }
        for (const cg of (cue._cgCues || [])) {
            const cgUrl = resolveCgUrlForCue(cg, floorIdx);
            const charsStr = (cg.chars || []).filter(Boolean).join(', ');
            const cap = [charsStr, cg.desc].filter(Boolean).join(' — ');
            if (cgUrl) {
                parts.push(`<span class="stge-log-cg-chip" data-cg-url="${escapeHtml(cgUrl)}" data-cg-cap="${escapeHtml(cap)}" title="点击放大查看剧情 CG：${escapeHtml(cap)}"><i class="fa-solid fa-image"></i><span>剧情 CG</span><i class="fa-solid fa-magnifying-glass-plus"></i></span>`);
            } else {
                parts.push(`<span class="stge-log-cg-chip is-missing" data-cg-cap="${escapeHtml(cap)}" title="此处有剧情 CG 触发：${escapeHtml(cap)}（尚未生成或已删除）"><i class="fa-solid fa-image"></i><span>CG (未收录)</span></span>`);
            }
        }
        for (const ac of (cue._audioCues || [])) {
            const ch = ac.type === 'sfx_loop' ? 'sfx' : ac.type;
            const icon = ac.type === 'bgm' ? 'fa-music' : (ac.type === 'amb' ? 'fa-cloud-rain' : 'fa-volume-up');
            const meta = runtime.audioManager?.getResolvedAudioMeta?.(ch, ac.tag);
            const durStr = meta?.duration ? ` (${meta.duration.toFixed(1)}s)` : '';
            const titleText = meta ? `${ac.type.toUpperCase()}: ${meta.name}${durStr}（点击重听）` : `${ac.type.toUpperCase()}: ${ac.tag}（点击重听）`;
            const fav = isTagInPool(ac.type, ac.tag);
            parts.push(`<span class="stge-log-audio-chip" data-audio-type="${escapeHtml(ac.type)}" data-audio-tag="${escapeHtml(ac.tag)}"><span class="stge-log-audio-play" title="${escapeHtml(titleText)}"><i class="fa-solid ${icon}"></i><span>${escapeHtml(ac.tag)}</span></span><i class="fa-solid fa-star stge-log-audio-fav ${fav ? 'is-fav' : ''}" title="${fav ? '已收藏到标签池' : '收藏并添加到标签池'}"></i><i class="fa-solid fa-rotate-right stge-log-audio-refresh" title="换一条并重听"></i></span>`);
        }
        return parts.length ? `<span class="stge-log-line-actions">${parts.join('')}</span>` : '';
    };

    const resolveUserAvatarUrl = (floorIdx, userName) => {
        const msg = chat[floorIdx];
        if (msg?.force_avatar) return msg.force_avatar;
        const domImg = document.querySelector(`#chat .mes[mesid="${floorIdx}"] .mesAvatarWrapper .avatar img`);
        const domSrc = domImg?.getAttribute('src');
        if (domSrc) return domSrc;
        const fromBridge = runtime.tavernBridge?.getSpeakerAvatarUrl?.(userName || ctx?.name1 || '');
        if (fromBridge?.avatarUrl) return fromBridge.avatarUrl;
        if (ctx?.user_avatar) {
            return typeof ctx.getThumbnailUrl === 'function'
                ? ctx.getThumbnailUrl('persona', ctx.user_avatar)
                : `/thumbnail?type=persona&file=${encodeURIComponent(ctx.user_avatar)}`;
        }
        return null;
    };

    const renderBlocksHtml = (lines, floorIdx) => {
        const blocks = [];
        const defaultUserName = runtime.tavernBridge?.getUserActor?.()?.name || '';
        for (let i = 0; i < lines.length; i++) {
            const cue = lines[i];
            const isDlg = cue.type === 'dialogue';
            const isThought = cue.type === 'thought';
            const resolvedSpeaker = (isDlg || isThought)
                ? (cue.speaker || (isThought ? defaultUserName : ''))
                : '';
            const prev = blocks[blocks.length - 1];
            if ((isDlg || isThought) && resolvedSpeaker && prev && prev.type === 'spoken' && prev.speaker === resolvedSpeaker) {
                prev.items.push({ idx: i, cue });
            } else {
                blocks.push({
                    type: (isDlg || isThought) && resolvedSpeaker ? 'spoken' : (isThought ? 'thought' : 'narration'),
                    speaker: resolvedSpeaker,
                    items: [{ idx: i, cue }],
                });
            }
        }
        return blocks.map((blk) => {
            if (blk.type === 'spoken') {
                const avatarInfo = blk.speaker ? runtime.tavernBridge?.getSpeakerAvatarUrl?.(blk.speaker) : null;
                const displayName = avatarInfo?.name || blk.speaker;
                const initial = escapeHtml((displayName || '?').slice(0, 1));
                const avatarHtml = avatarInfo?.avatarUrl
                    ? `<div class="stge-log-pfp"><img src="${escapeHtml(avatarInfo.avatarUrl)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><span class="stge-log-pfp-char" style="display:none;">${initial}</span></div>`
                    : `<div class="stge-log-pfp"><span class="stge-log-pfp-char">${initial}</span></div>`;
                const linesHtml = blk.items.map(({ idx, cue }) => {
                    const actions = renderLineActionsHtml(cue, floorIdx, idx);
                    const attrs = `data-floor-idx="${floorIdx}" data-log-idx="${idx}" title="点击跳转至此句"`;
                    return cue.type === 'thought'
                        ? `<div class="stge-log-line is-thought is-jumpable" ${attrs}><span class="stge-log-thought">${escapeHtml(cue.text)}</span>${actions}</div>`
                        : `<div class="stge-log-line is-jumpable" ${attrs}><span class="stge-log-quote">「${escapeHtml(cue.text)}」</span>${actions}</div>`;
                }).join('');
                return `<div class="stge-log-entry is-dialogue">${avatarHtml}<div class="stge-log-content"><div class="stge-log-name">${escapeHtml(displayName)}</div><div class="stge-log-lines">${linesHtml}</div></div></div>`;
            }
            const narHtml = blk.items.map(({ idx, cue }) => {
                const actions = renderLineActionsHtml(cue, floorIdx, idx);
                const attrs = `data-floor-idx="${floorIdx}" data-log-idx="${idx}" title="点击跳转至此句"`;
                return cue.type === 'thought'
                    ? `<div class="stge-log-narration-line is-thought is-jumpable" ${attrs}><span class="stge-log-thought">${escapeHtml(cue.text)}</span>${actions}</div>`
                    : `<div class="stge-log-narration-line is-jumpable" ${attrs}><span>${escapeHtml(cue.text)}</span>${actions}</div>`;
            }).join('');
            return `<div class="stge-log-entry ${blk.type === 'thought' ? 'is-thought' : 'is-narration'}">${narHtml}</div>`;
        }).join('');
    };
    const buildFloorHtml = (floorIdx, { showDivider = false } = {}) => {
        const msg = chat[floorIdx];
        if (!msg) return '';
        if (msg.is_user) {
            const cleanUser = String(msg.mes || '').replace(/<\/?vn_script>/gi, '').trim();
            if (!cleanUser) return '';
            const userName = msg.name || ctx.name1 || '你';
            const userAvatarUrl = resolveUserAvatarUrl(floorIdx, userName);
            const initial = escapeHtml(userName.slice(0, 1));
            const avatarHtml = userAvatarUrl
                ? `<div class="stge-log-pfp"><img src="${escapeHtml(userAvatarUrl)}" alt="" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><span class="stge-log-pfp-char" style="display:none;">${initial}</span></div>`
                : `<div class="stge-log-pfp"><span class="stge-log-pfp-char">${initial}</span></div>`;
            const isCurrentUser = floorIdx === messageIndex;
            const userSepHtml = showDivider
                ? `<div class="stge-log-floor-sep is-user-floor ${isCurrentUser ? 'is-current' : ''}" data-floor="${floorIdx}"><span>第 ${floorIdx} 楼${isCurrentUser ? ' · 当前' : ''}</span></div>`
                : '';
            return `<div class="stge-log-floor-block" data-floor-block="${floorIdx}">${userSepHtml}<div class="stge-log-entry is-dialogue is-user-entry">${avatarHtml}<div class="stge-log-content"><div class="stge-log-name">${escapeHtml(userName)}</div><div class="stge-log-lines"><div class="stge-log-line"><span>${escapeHtml(cleanUser)}</span></div></div></div></div></div>`;
        }
        const lines = extractLinesForFloor(floorIdx);
        if (!lines.length) return '';
        floorLineMap.set(floorIdx, lines);
        const isCurrent = floorIdx === messageIndex;
        const sepHtml = showDivider
            ? `<div class="stge-log-floor-sep ${isCurrent ? 'is-current' : ''}" data-floor="${floorIdx}"><span>第 ${floorIdx} 楼${isCurrent ? ' · 当前' : ''}</span><button type="button" class="menu_button stge-log-jump-btn" data-jump-floor="${floorIdx}" title="从本楼层重播"><i class="fa-solid fa-play"></i> 重播此楼</button></div>`
            : '';
        return `<div class="stge-log-floor-block" data-floor-block="${floorIdx}">${sepHtml}${renderBlocksHtml(lines, floorIdx)}</div>`;
    };

    const setupDelegatedEvents = (containerEl) => {
        if (ttsEnabled) {
            let logLpTimer = null, logLpBtn = null, logLpX = 0, logLpY = 0;
            const cancelLogLp = () => { if (logLpTimer) { clearTimeout(logLpTimer); logLpTimer = null; } logLpBtn = null; };
            containerEl.addEventListener('pointerdown', (e) => {
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                const voiceBtn = e.target.closest('.stge-log-voice');
                if (!voiceBtn) return;
                cancelLogLp();
                delete voiceBtn.dataset.stgeLongPressed;
                logLpBtn = voiceBtn; logLpX = e.clientX; logLpY = e.clientY;
                logLpTimer = setTimeout(async () => {
                    const targetBtn = logLpBtn; logLpTimer = null; logLpBtn = null;
                    if (!targetBtn) return;
                    targetBtn.dataset.stgeLongPressed = '1';
                    targetBtn.dataset.stgeLongPressAt = String(Date.now());
                    const cue = floorLineMap.get(Number(targetBtn.dataset.floorIdx))?.[Number(targetBtn.dataset.logIdx)];
                    if (!cue) return;
                    runtime.audioManager?.unlock();
                    if (runtime.ttsRouter?.getCueState?.(cue) === 'loading') return;
                    if (runtime.ttsRouter?.isSpeakerConfigured && !runtime.ttsRouter.isSpeakerConfigured(cue)) return;
                    window.toastr?.info('正在重新生成该段语音...', 'ST Galgame Engine');
                    const started = await runtime.ttsRouter?.speak(cue, null, null, { forceGenerate: true, forceRegenerate: true });
                    if (!started && !runtime.ttsRouter?.lastSuperseded) {
                        const reason = runtime.ttsRouter?.lastError;
                        window.toastr?.warning(reason ? `语音生成失败：${reason}` : '语音生成或播放失败，请检查 TTS 配置', 'ST Galgame Engine');
                    }
                }, 550);
            });
            containerEl.addEventListener('pointermove', (e) => { if (logLpTimer && Math.hypot(e.clientX - logLpX, e.clientY - logLpY) > 10) cancelLogLp(); });
            containerEl.addEventListener('pointerup', cancelLogLp);
            containerEl.addEventListener('pointercancel', cancelLogLp);
        }
        containerEl.addEventListener('click', async (e) => {
            const cgChip = e.target.closest('.stge-log-cg-chip');
            if (cgChip) {
                e.stopPropagation();
                const cgUrl = cgChip.dataset.cgUrl || '';
                const cgCap = cgChip.dataset.cgCap || '剧情 CG';
                if (!cgUrl) {
                    window.toastr?.info('该剧情 CG 尚未生成或已从相册移除', 'ST Galgame Engine');
                    return;
                }
                openCgLightbox(cgUrl, cgCap);
                return;
            }
            const audioFavBtn = e.target.closest('.stge-log-audio-fav');
            if (audioFavBtn) {
                e.stopPropagation();
                const chip = audioFavBtn.closest('.stge-log-audio-chip');
                const acType = chip?.dataset.audioType || 'sfx', acTag = chip?.dataset.audioTag || '', ch = acType === 'sfx_loop' ? 'sfx' : acType;
                if (!acTag) return;
                try {
                    let meta = runtime.audioManager?.getResolvedAudioMeta?.(ch, acTag);
                    if (!meta) {
                        const url = await runtime.audioManager?._resolveAudioUrl?.(ch, acTag, { loop: acType === 'sfx_loop' });
                        meta = runtime.audioManager?.getResolvedAudioMeta?.(ch, acTag) || (url ? { streamUrl: url } : null);
                    }
                    let finalUrl = meta?.streamUrl || '';
                    if (meta?.id && (meta.provider === 'netease' || meta.provider === 'freesound')) {
                        const favRes = await runtime.audioManager?.favoriteAudioItem?.(meta);
                        if (favRes?.favoriteUrl) finalUrl = favRes.favoriteUrl;
                    }
                    if (!finalUrl) { window.toastr?.warning('当前音频暂无可收藏的在线源', 'ST Galgame Engine'); return; }
                    const s = getSettings();
                    const { scopeKey, pools: targetPools } = resolveTargetAudioPools(s, { create: true });
                    targetPools[ch] = targetPools[ch] || {};
                    const arr = Array.isArray(targetPools[ch][acTag]) ? targetPools[ch][acTag] : (targetPools[ch][acTag] ? [targetPools[ch][acTag]] : []);
                    if (!arr.includes(finalUrl)) arr.push(finalUrl);
                    targetPools[ch][acTag] = arr; saveSettings();
                    audioFavBtn.classList.add('is-fav'); audioFavBtn.title = '已收藏到标签池';
                    const scopeHint = scopeKey === 'global' ? '全局默认' : (s.scopedConfigs?.[scopeKey]?.label || scopeKey);
                    window.toastr?.success(`已收藏 [${acTag}] 到 ${ch.toUpperCase()} 标签池（${scopeHint}）`, 'ST Galgame Engine');
                } catch (err) { window.toastr?.error(err?.message || '收藏失败', 'ST Galgame Engine'); }
                return;
            }
            const audioRefreshBtn = e.target.closest('.stge-log-audio-refresh');
            if (audioRefreshBtn) {
                e.stopPropagation();
                const chip = audioRefreshBtn.closest('.stge-log-audio-chip');
                const acType = chip?.dataset.audioType || 'sfx', acTag = chip?.dataset.audioTag || '', ch = acType === 'sfx_loop' ? 'sfx' : acType;
                runtime.audioManager?.unlock();
                const meta = await runtime.audioManager?.refreshAudioTag?.(ch, acTag, { loop: acType === 'sfx_loop' });
                if (!meta) { window.toastr?.info('未找到更多候选或当前为本地池模式', 'ST Galgame Engine'); return; }
                const playSpan = chip?.querySelector('.stge-log-audio-play');
                if (playSpan) playSpan.title = `${acType.toUpperCase()}: ${meta.name}（点击重听）`;
                if (acType === 'bgm') { runtime.audioManager.currentBgmTag = null; runtime.audioManager.playBgm(acTag); }
                else if (acType === 'amb') { runtime.audioManager.currentAmbTag = null; runtime.audioManager.playAmbience(acTag); }
                else if (acType === 'sfx_loop') { runtime.audioManager.currentSfxLoopTag = null; runtime.audioManager.playSfxLoop(acTag); }
                else runtime.audioManager.playSfx(acTag);
                window.toastr?.info(`已切换：${meta.name}`, 'ST Galgame Engine');
                return;
            }
            const audioPlayBtn = e.target.closest('.stge-log-audio-play');
            if (audioPlayBtn) {
                e.stopPropagation();
                const chip = audioPlayBtn.closest('.stge-log-audio-chip');
                const acType = chip?.dataset.audioType || 'sfx', acTag = chip?.dataset.audioTag || '';
                runtime.audioManager?.unlock();
                if (acType === 'bgm') { runtime.audioManager.currentBgmTag = null; runtime.audioManager.playBgm(acTag); }
                else if (acType === 'amb') { runtime.audioManager.currentAmbTag = null; runtime.audioManager.playAmbience(acTag); }
                else if (acType === 'sfx_loop') { runtime.audioManager.currentSfxLoopTag = null; runtime.audioManager.playSfxLoop(acTag); }
                else runtime.audioManager.playSfx(acTag);
                return;
            }
            const voiceBtn = ttsEnabled ? e.target.closest('.stge-log-voice') : null;
            if (voiceBtn) {
                e.stopPropagation();
                if (isRecentLongPress(voiceBtn)) return;
                const cue = floorLineMap.get(Number(voiceBtn.dataset.floorIdx))?.[Number(voiceBtn.dataset.logIdx)];
                if (!cue) return;
                runtime.audioManager?.unlock();
                if (runtime.ttsRouter?.isPlayingCue?.(cue)) {
                    runtime.ttsRouter.stopCurrentAudio();
                    return;
                }
                if (runtime.ttsRouter?.getCueState?.(cue) === 'loading') return;
                if (runtime.ttsRouter?.isSpeakerConfigured && !runtime.ttsRouter.isSpeakerConfigured(cue)) {
                    return;
                }
                const needsGen = !runtime.ttsRouter?.hasCachedAudio?.(cue);
                const started = await runtime.ttsRouter?.speak(cue, null, null, { forceGenerate: true });
                if (!started && needsGen && !runtime.ttsRouter?.lastSuperseded) {
                    const reason = runtime.ttsRouter?.lastError;
                    window.toastr?.warning(reason ? `语音生成失败：${reason}` : '语音生成或播放失败，请检查 TTS 配置', 'ST Galgame Engine');
                }
                return;
            }
            const jumpFloorBtn = e.target.closest('.stge-log-jump-btn');
            if (jumpFloorBtn) {
                e.stopPropagation();
                const targetIdx = Number(jumpFloorBtn.dataset.jumpFloor);
                const targetMesEl = document.querySelector(`#chat .mes[mesid="${targetIdx}"]`);
                closeModalDialog(modal);
                if (!targetMesEl) return;
                await window.STGalgameEngine?.setActiveViewFloor?.(targetIdx, { waitFrame: true });
                scrollMessageIntoChat(targetMesEl);
                await handleMessageButtonAction('replay', targetMesEl, targetIdx, null);
                return;
            }
            const jumpLineEl = e.target.closest('.stge-log-line.is-jumpable, .stge-log-narration-line.is-jumpable');
            if (jumpLineEl) {
                if (window.getSelection?.()?.toString?.()?.trim()) return;
                e.stopPropagation();
                const targetIdx = Number(jumpLineEl.dataset.floorIdx);
                const logIdx = Number(jumpLineEl.dataset.logIdx);
                const cue = floorLineMap.get(targetIdx)?.[logIdx];
                const preview = String(cue?.text || '').trim();
                const shortPreview = preview.length > 42 ? `${preview.slice(0, 42)}…` : preview;
                const msgHtml = `确定要跳转到第 ${targetIdx} 楼的这一句吗？${shortPreview ? `<div style="margin-top:8px;opacity:0.85;font-size:0.9em;">「${escapeHtml(shortPreview)}」</div>` : ''}`;
                const confirmed = Popup?.show?.confirm
                    ? await Popup.show.confirm('跳转剧情', msgHtml)
                    : window.confirm(`确定要跳转到第 ${targetIdx} 楼的这一句吗？${shortPreview ? `\n「${shortPreview}」` : ''}`);
                if (!confirmed) return;
                const targetMesEl = document.querySelector(`#chat .mes[mesid="${targetIdx}"]`);
                closeModalDialog(modal);
                if (!targetMesEl) return;
                await window.STGalgameEngine?.setActiveViewFloor?.(targetIdx, { waitFrame: true });
                scrollMessageIntoChat(targetMesEl);
                const sent = runtime.dialoguePlayer?.sendCommandToMessage?.(targetMesEl, 'jump_to', { blockingIdx: logIdx });
                if (!sent) window.toastr?.info('本楼层未检测到 Regex 对话框', 'ST Galgame Engine');
            }
        });
    };

    let earliestIdx = messageIndex;
    body.innerHTML = '';
    const loadMoreWrap = document.createElement('div');
    loadMoreWrap.className = 'stge-log-load-more-wrap';
    const loadMoreBtn = document.createElement('button');
    loadMoreBtn.type = 'button';
    loadMoreBtn.className = 'menu_button stge-log-load-more-btn';
    loadMoreWrap.appendChild(loadMoreBtn);
    body.appendChild(loadMoreWrap);

    const floorsContainer = document.createElement('div');
    floorsContainer.className = 'stge-log-floors-list';
    setupDelegatedEvents(floorsContainer);
    body.appendChild(floorsContainer);

    const countRemainingFloors = () => {
        let cnt = 0;
        for (let i = earliestIdx - 1; i >= 0; i--) {
            const m = chat[i];
            if (!m) continue;
            if (m.is_user) { if (String(m.mes || '').replace(/<\/?vn_script>/gi, '').trim()) cnt++; }
            else if (extractLinesForFloor(i).length > 0) cnt++;
        }
        return cnt;
    };

    const getBatchLimit = () => {
        const rawVal = batchSelect?.value || '3';
        return rawVal === 'all' ? Infinity : Math.max(1, Number(rawVal) || 3);
    };
    let loadedFloorCount = 0;

    const syncTopVisibility = () => {
        const noScroll = body.scrollHeight <= body.clientHeight + 8;
        loadMoreWrap.classList.toggle('is-at-top', noScroll || body.scrollTop <= 18);
    };

    function updateLoadMoreBtn() {
        const remaining = countRemainingFloors();
        if (remaining <= 0) { loadMoreWrap.style.display = 'none'; return; }
        loadMoreWrap.style.display = '';
        const rawVal = batchSelect?.value || '3';
        const stepLabel = rawVal === 'all' ? '全部' : `${Math.min(Number(rawVal) || 3, remaining)} 楼`;
        loadMoreBtn.innerHTML = `<i class="fa-solid fa-clock-rotate-left"></i> 加载历史（${stepLabel} / 剩余 ${remaining} 楼）`;
        syncTopVisibility();
    }

    const prependHistoryFloors = (limit, { preserveScroll = true } = {}) => {
        if (!limit || limit <= 0 || earliestIdx <= 0) return 0;
        const addedHtml = [];
        let loaded = 0;
        let nextEarliest = earliestIdx;
        while (nextEarliest > 0 && loaded < limit) {
            nextEarliest--;
            const h = buildFloorHtml(nextEarliest, { showDivider: true });
            if (h) { addedHtml.unshift(h); loaded++; }
        }
        earliestIdx = nextEarliest;
        if (addedHtml.length > 0) {
            floorsContainer.querySelector('.stge-empty')?.remove();
            const prevH = body.scrollHeight;
            const prevTop = body.scrollTop;
            const temp = document.createElement('div');
            temp.innerHTML = addedHtml.join('');
            const firstChild = floorsContainer.firstChild;
            [...temp.children].forEach((n) => floorsContainer.insertBefore(n, firstChild));
            loadedFloorCount += loaded;
            if (preserveScroll) body.scrollTop = prevTop + (body.scrollHeight - prevH);
        }
        return loaded;
    };

    const currentHtml = buildFloorHtml(messageIndex, { showDivider: true });
    if (!currentHtml) {
        floorsContainer.innerHTML = '<div class="stge-empty">本楼层暂无可显示的对话记录</div>';
    } else {
        floorsContainer.innerHTML = currentHtml;
        loadedFloorCount = 1;
    }

    const initLimit = getBatchLimit();
    const initExtra = initLimit === Infinity ? Infinity : Math.max(0, initLimit - loadedFloorCount);
    if (initExtra > 0) prependHistoryFloors(initExtra, { preserveScroll: false });

    if (batchSelect) {
        batchSelect.onchange = () => {
            localStorage.setItem('stge_log_batch_size', batchSelect.value);
            const target = getBatchLimit();
            if (target === Infinity) prependHistoryFloors(Infinity, { preserveScroll: true });
            else if (target > loadedFloorCount) prependHistoryFloors(target - loadedFloorCount, { preserveScroll: true });
            updateLoadMoreBtn();
        };
    }

    loadMoreBtn.addEventListener('click', () => {
        prependHistoryFloors(getBatchLimit(), { preserveScroll: true });
        updateLoadMoreBtn();
    });

    body.onscroll = syncTopVisibility;
    updateLoadMoreBtn();
    runtime.metaEffects?.applyBacklogGlitchToContainer?.(body);
    openModalDialog(modal);
    requestAnimationFrame(() => {
        body.scrollTop = body.scrollHeight;
        syncTopVisibility();
    });
}

function ensureCornerDock(mesBlock) {
    let dock = mesBlock.querySelector(':scope > .stge-corner-dock');
    if (!dock) {
        dock = document.createElement('div');
        dock.className = 'stge-corner-dock';
        mesBlock.appendChild(dock);
    }
    return dock;
}

function openFloorErrorModal(messageIndex) {
    const idx = Number(messageIndex);
    const errors = runtime.dialoguePlayer?.getFloorErrors?.(idx) || [];
    let modal = document.getElementById('stge-error-modal');
    if (!modal) {
        modal = document.createElement('dialog');
        modal.id = 'stge-error-modal';
        modal.className = 'stge-wb-dialog stge-error-dialog';
        modal.innerHTML = `
            <div class="stge-wb-window stge-error-window">
                <div class="stge-wb-header">
                    <span class="stge-wb-title stge-error-title"><i class="fa-solid fa-triangle-exclamation"></i><span class="stge-error-title-text">指令诊断</span></span>
                    <div class="stge-log-header-actions">
                        <button type="button" class="menu_button stge-error-copy-btn" title="复制全部异常记录，方便发给 AI 纠错">
                            <i class="fa-solid fa-copy"></i><span>复制报错</span>
                        </button>
                        <button type="button" class="menu_button stge-wb-close" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                </div>
                <div class="stge-wb-body stge-error-body" id="stge-error-body"></div>
            </div>
        `;
        modal.querySelector('.stge-wb-close').addEventListener('click', () => closeModalDialog(modal));
        bindBackdropClose(modal);
        document.body.appendChild(modal);
    }    const titleTextEl = modal.querySelector('.stge-error-title-text');
    const bodyEl = modal.querySelector('#stge-error-body');
    const copyBtn = modal.querySelector('.stge-error-copy-btn');
    if (titleTextEl) {
        titleTextEl.textContent = `指令诊断（第 #${idx} 楼 · ${errors.length} 条异常）`;
    }

    if (errors.length === 0) {
        bodyEl.innerHTML = '<div class="stge-empty">本楼层当前无指令异常</div>';
    } else {
        bodyEl.innerHTML = `<div class="stge-error-list">${errors.map((err, i) => {
            const tag = err.source === 'parse' ? '解析' : '执行';
            const tagCls = err.source === 'parse' ? 'is-parse' : 'is-runtime';
            return `
                <div class="stge-error-item">
                    <div class="stge-error-item-head">
                        <span class="stge-error-index">${i + 1}.</span>
                        <span class="stge-error-tag ${tagCls}">${tag}</span>
                        <code class="stge-error-raw">${escapeHtml(err.raw)}</code>
                    </div>
                    <div class="stge-error-reason"><span class="stge-error-arrow">→</span><span>${escapeHtml(err.reason)}</span></div>
                </div>
            `;
        }).join('')}</div>`;
    }

    if (copyBtn) {
        copyBtn.onclick = async () => {
            const lines = [
                `[ST-Galgame-Engine 指令诊断 · 第 #${idx} 楼 · 共 ${errors.length} 条]`,
                ...errors.map((e, i) => `${i + 1}. [${e.source === 'parse' ? '解析' : '执行'}] ${e.raw} → ${e.reason}`),
            ];
            const text = lines.join('\n');
            let copied = false;
            try {
                if (navigator.clipboard?.writeText) {
                    await navigator.clipboard.writeText(text);
                    copied = true;
                }
            } catch { /* fallback below */ }
            if (!copied) {
                try {
                    const ta = document.createElement('textarea');
                    ta.value = text;
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    document.body.appendChild(ta);
                    ta.select();
                    copied = document.execCommand('copy');
                    ta.remove();
                } catch { /* ignore */ }
            }
            if (copied) {
                const span = copyBtn.querySelector('span');
                if (span) span.textContent = '已复制';
                window.toastr?.success('已复制本楼层指令报错', 'ST Galgame Engine');
                setTimeout(() => { if (span) span.textContent = '复制报错'; }, 1500);
            } else {
                window.toastr?.warning('复制失败，请手动选中文本复制', 'ST Galgame Engine');
            }
        };
    }

    openModalDialog(modal);
}

function updateFloorErrors(mesId, errors = []) {
    if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
    const idx = Number(mesId);
    const mesEl = document.querySelector(`#chat .mes[mesid="${idx}"]`);
    if (!mesEl || mesEl.getAttribute('is_user') === 'true') return;
    const mesBlock = mesEl.querySelector('.mes_block');
    if (!mesBlock) return;

    const dock = ensureCornerDock(mesBlock);
    let badge = dock.querySelector(':scope > .stge-corner-errors');
    const count = Array.isArray(errors) ? errors.length : 0;

    if (count === 0) {
        if (badge) {
            badge.classList.remove('is-visible');
            badge.textContent = '';
        }
        return;
    }

    if (!badge) {
        badge = document.createElement('button');
        badge.type = 'button';
        badge.className = 'stge-corner-errors';
        badge.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const targetId = Number(badge.dataset.mesId);
            if (!Number.isNaN(targetId)) openFloorErrorModal(targetId);
        });
        const prog = dock.querySelector(':scope > .stge-corner-progress');
        if (prog) dock.insertBefore(badge, prog);
        else dock.appendChild(badge);
    }

    badge.dataset.mesId = String(idx);
    badge.title = `本楼层有 ${count} 条指令异常，点击查看详情`;
    badge.innerHTML = `<span class="stge-corner-errors-icon" aria-hidden="true">⚠</span><span>${count}</span>`;
    badge.classList.add('is-visible');
}

function updateFloorProgress(mesId, progressText, hasMore = false) {
    if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
    const mesEl = document.querySelector(`#chat .mes[mesid="${Number(mesId)}"]`);
    if (!mesEl || mesEl.getAttribute('is_user') === 'true') return;

    mesEl.querySelector('.mes_buttons .stge-top-progress')?.remove();
    mesEl.querySelector('.swipeRightBlock .stge-corner-progress')?.remove();

    const mesBlock = mesEl.querySelector('.mes_block');
    if (!mesBlock) return;

    const dock = ensureCornerDock(mesBlock);
    let el = dock.querySelector(':scope > .stge-corner-progress');
    if (!el) {
        el = document.createElement('span');
        el.className = 'stge-corner-progress';
        dock.appendChild(el);
    }

    const clean = String(progressText || '').trim();
    if (!clean) {
        el.classList.remove('is-visible');
        el.textContent = '';
        return;
    }    el.innerHTML = hasMore
        ? `<span>${escapeHtml(clean)}</span><span class="stge-corner-next">▼</span>`
        : `<span>${escapeHtml(clean)}</span>`;
    el.classList.add('is-visible');
}

function injectButtonsForAllRenderedMessages() {
    document.querySelectorAll('#chat .mes').forEach((mesEl) => {
        const idx = Number(mesEl.getAttribute('mesid'));
        if (!Number.isNaN(idx)) injectMessageButtons(mesEl, idx);
    });
}


function mountSettingsPanel() {
    const container = document.getElementById('extensions_settings') || document.getElementById('extensions_settings2');
    if (!container || document.getElementById('stge-settings-root')) return;

    const s = getSettings();
    const block = document.createElement('div');
    block.id = 'stge-settings-root';
    block.className = 'inline-drawer';
    block.innerHTML = `
        <div class="inline-drawer-toggle inline-drawer-header">
            <b>ST Galgame Engine</b>
            <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content" style="display: none;">
            <div class="stge-settings-panel">
                <div class="stge-settings-grid-2">
                    <label class="checkbox_label">
                        <input type="checkbox" id="stge-set-enabled" ${s.enabled ? 'checked' : ''} />
                        <span>视觉小说增强</span>
                    </label>
                    <label class="checkbox_label">
                        <input type="checkbox" id="stge-set-waifu" ${s.enhanceWaifuMode ? 'checked' : ''} />
                        <span>背景过渡与 CG 层</span>
                    </label>
                    <label class="checkbox_label" title="根据当前背景图亮度自动调整立绘明暗与色温（兼容本地背景与 picture-proxy 代理图，非跨域外链自动回退标签估算）">
                        <input type="checkbox" id="stge-set-auto-lighting" ${s.autoSpriteLighting !== false ? 'checked' : ''} />
                        <span>立绘光影自动适应</span>
                    </label>
                    <label class="checkbox_label" title="开启后背景与立绘随鼠标轻微错位移动，呈现景深视差效果">
                        <input type="checkbox" id="stge-set-mouse-parallax" ${s.mouseParallax ? 'checked' : ''} />
                        <span>鼠标微视差景深</span>
                    </label>
                    <label class="checkbox_label" title="只显示当前正在阅读的单个楼层，支持历史跳转与点击末尾继续下一楼层">
                        <input type="checkbox" id="stge-set-single-floor" ${s.singleFloorMode ? 'checked' : ''} />
                        <span>单楼层模式</span>
                    </label>
                    <label class="checkbox_label" title="隐藏酒馆顶部与侧边原生界面，仅保留舞台、立绘与对话框（按 Alt+~ 切换，或 Esc / 右上角按钮退出）">
                        <input type="checkbox" id="stge-set-immersive" ${s.immersiveMode ? 'checked' : ''} />
                        <span>沉浸模式</span>
                    </label>
                    <label class="checkbox_label" title="由选项与预热推进剧情，隐藏底部自由输入（可在工作台自定义并按角色绑定推进模板）">
                        <input type="checkbox" id="stge-set-ai-takeover" ${s.aiTakeoverMode ? 'checked' : ''} />
                        <span>AI 接管模式</span>
                    </label>
                    <label class="checkbox_label">
                        <input type="checkbox" id="stge-set-regex" ${s.autoSyncRegexPresets ? 'checked' : ''} />
                        <span>自动同步 Regex</span>
                    </label>
                    <label class="checkbox_label">
                    <input type="checkbox" id="stge-set-punct-pause" ${s.typewriterPunctuationPause !== false ? 'checked' : ''} />
                    <span>标点自然停顿</span>
                    </label>
                    <label class="checkbox_label">
                    <input type="checkbox" id="stge-set-type-blip" ${s.typewriterBlip !== false ? 'checked' : ''} />
                    <span>打字机按键音</span>
                    </label>
                    <label class="checkbox_label">
                    <input type="checkbox" id="stge-set-audio-muted" ${s.audioMuted ? 'checked' : ''} />
                    <span>全局静音</span>
                    </label>
                    <div class="stge-inline-setting">
                    <label class="checkbox_label" style="margin:0;">
                    <input type="checkbox" id="stge-set-strip" ${s.stripHistoryCues ? 'checked' : ''} />
                    <span>剥离历史指令</span>
                    </label>
                    <input type="number" class="text_pole stge-compact-num" id="stge-set-keep-turns" min="0" max="20" step="1" value="${Number.isFinite(Number(s.historyKeepTurns)) ? Number(s.historyKeepTurns) : 1}" title="保留最近 N 轮演出指令（0 表示全部剥离）" />
                    <span class="stge-compact-unit">轮</span>
                    </div>
                    <label class="checkbox_label">
                        <input type="checkbox" id="stge-set-thought-mode" ${s.thoughtMode ? 'checked' : ''} />
                        <span>心声模式</span>
                    </label>
                    <label class="checkbox_label" title="演出旁白或无主心声时自动隐藏当前楼层的头像与名称（保留排版占位与右上角按钮，切换回角色台词时自动恢复）">
                        <input type="checkbox" id="stge-set-hide-narrator" ${s.hideNarratorIdentity !== false ? 'checked' : ''} />
                        <span>隐藏旁白头像名称</span>
                    </label>
                </div>
                <div class="stge-settings-row">
                    <label for="stge-set-speed">打字机速度 (字/秒)</label>
                    <input type="number" id="stge-set-speed" class="text_pole" style="width:68px;" min="8" max="120" value="${s.typewriterSpeed ?? 36}" />
                </div>
                <div class="stge-vol-grid">
                    <div class="stge-vol-item">
                        <div class="stge-vol-head">
                            <label for="stge-set-master-vol">总音量</label>
                            <span class="stge-vol-val">${Math.round((s.audioVolume?.master ?? 0.85) * 100)}%</span>
                        </div>
                        <input type="range" id="stge-set-master-vol" min="0" max="1" step="0.05" value="${s.audioVolume?.master ?? 0.85}" />
                    </div>
                    <div class="stge-vol-item">
                        <div class="stge-vol-head">
                            <label for="stge-set-bgm-vol">BGM 音量</label>
                            <span class="stge-vol-val">${Math.round((s.audioVolume?.bgm ?? 0.45) * 100)}%</span>
                        </div>
                        <input type="range" id="stge-set-bgm-vol" min="0" max="1" step="0.05" value="${s.audioVolume?.bgm ?? 0.45}" />
                    </div>
                    <div class="stge-vol-item">
                        <div class="stge-vol-head">
                            <label for="stge-set-amb-vol">环境音 (AMB)</label>
                            <span class="stge-vol-val">${Math.round((s.audioVolume?.amb ?? 0.35) * 100)}%</span>
                        </div>
                        <input type="range" id="stge-set-amb-vol" min="0" max="1" step="0.05" value="${s.audioVolume?.amb ?? 0.35}" />
                    </div>
                    <div class="stge-vol-item">
                        <div class="stge-vol-head">
                            <label for="stge-set-sfx-vol">音效 (SFX)</label>
                            <span class="stge-vol-val">${Math.round((s.audioVolume?.sfx ?? 0.8) * 100)}%</span>
                        </div>
                        <input type="range" id="stge-set-sfx-vol" min="0" max="1" step="0.05" value="${s.audioVolume?.sfx ?? 0.8}" />
                    </div>
                    <div class="stge-vol-item stge-vol-item-wide">
                        <div class="stge-vol-head">
                            <label for="stge-set-tts-vol">人物语音 (TTS，支持增益至 300%)</label>
                            <span class="stge-vol-val">${Math.round((s.audioVolume?.tts ?? 0.95) * 100)}%</span>
                        </div>
                        <input type="range" id="stge-set-tts-vol" min="0" max="3" step="0.05" value="${s.audioVolume?.tts ?? 0.95}" />
                    </div>
                    <div class="stge-vol-item stge-vol-item-wide">
                        <div class="stge-vol-head">
                            <label for="stge-set-ducking-level">说话时背景压低至 (BGM & 环境音)</label>
                            <span class="stge-vol-val">${Math.round((s.audioDuckingLevel ?? 0.3) * 100)}%</span>
                        </div>
                        <input type="range" id="stge-set-ducking-level" min="0.1" max="0.9" step="0.05" value="${s.audioDuckingLevel ?? 0.3}" />
                    </div>
                </div>
                <label class="checkbox_label">
                    <input type="checkbox" id="stge-set-audio-ducking" ${s.audioDuckingEnabled !== false ? 'checked' : ''} />
                    <span>TTS 说话时自动压低 BGM 与环境音 (Auto-Ducking)</span>
                </label>
                <label class="checkbox_label">
                    <input type="checkbox" id="stge-set-tts-enhance" ${s.ttsVoiceEnhance !== false ? 'checked' : ''} />
                    <span>人声响度增强与防破音处理（EQ 清晰度 + 动态压缩）</span>
                </label>
                <div class="stge-row-gap" style="margin-top:4px;">
                    <button class="menu_button" id="stge-btn-open-workbench"><i class="fa-solid fa-palette"></i> 打开工作台与配置</button>
                    <button class="menu_button" id="stge-btn-pure-view"><i class="fa-solid fa-eye-slash"></i> 纯净模式</button>
                    <button class="menu_button" id="stge-btn-sync-regex"><i class="fa-solid fa-rotate"></i> 同步原生 Regex</button>
                </div>
                <div class="stge-proxy-panel" style="margin-top:8px; padding-top:8px; border-top:1px solid var(--SmartThemeBorderColor, rgba(255,255,255,0.12)); display:flex; flex-direction:column; gap:4px;">
                    <div class="stge-settings-row" style="margin:0;">
                        <label for="stge-set-proxy-url">独立代理地址</label>
                        <span id="stge-proxy-status" style="font-size:12px; opacity:0.8;"></span>
                    </div>
                    <div style="display:flex; align-items:center; gap:6px;">
                        <input type="text" id="stge-set-proxy-url" class="text_pole" style="flex:1; min-width:0; margin:0;" placeholder="留空使用酒馆插件 /api/plugins/stge-proxy" value="${escapeHtml(s.proxyBaseUrl || '')}" />
                        <button class="menu_button" id="stge-btn-proxy-save" style="flex-shrink:0; white-space:nowrap; margin:0;" title="保存并重连">保存</button>
                        <button class="menu_button" id="stge-btn-proxy-test" style="flex-shrink:0; white-space:nowrap; margin:0;" title="测试连接">测试</button>
                    </div>
                </div>
            </div>
        </div>
    `;
    container.appendChild(block);

    const bindCheck = (id, key, onChange = null) => {
        block.querySelector(id).addEventListener('change', (e) => {
            getSettings()[key] = e.target.checked;
            saveSettings();
            onChange?.(e.target.checked);
        });
    };
    bindCheck('#stge-set-enabled', 'enabled', async (val) => {
        runtime.stageRenderer.syncNativeVisibility();
        injectButtonsForAllRenderedMessages();
        if (getSettings().autoSyncRegexPresets) {
            await ensureRegexPresetsInstalled({ enabled: val });
            await setRegexPresetsEnabled(val);
        }
    });
    bindCheck('#stge-set-waifu', 'enhanceWaifuMode', () => runtime.stageRenderer.syncNativeVisibility());
    bindCheck('#stge-set-auto-lighting', 'autoSpriteLighting', () => runtime.stageRenderer?.syncSpriteLighting?.());
    bindCheck('#stge-set-mouse-parallax', 'mouseParallax', () => runtime.stageRenderer?.syncNativeVisibility?.());
    bindCheck('#stge-set-single-floor', 'singleFloorMode', () => runtime.stageRenderer.syncNativeVisibility());
    bindCheck('#stge-set-immersive', 'immersiveMode', () => runtime.stageRenderer.syncNativeVisibility());
    bindCheck('#stge-set-ai-takeover', 'aiTakeoverMode', () => runtime.stageRenderer.syncNativeVisibility());
    bindCheck('#stge-set-regex', 'autoSyncRegexPresets', async (auto) => {
        if (auto) {
            await ensureRegexPresetsInstalled({ enabled: getSettings().enabled });
            await setRegexPresetsEnabled(getSettings().enabled);
        }
    });
    bindCheck('#stge-set-strip', 'stripHistoryCues');
    const keepTurnsEl = block.querySelector('#stge-set-keep-turns');
    if (keepTurnsEl) {
        const syncKeepDisabled = () => { keepTurnsEl.disabled = !getSettings().stripHistoryCues; };
        syncKeepDisabled();
        block.querySelector('#stge-set-strip')?.addEventListener('change', syncKeepDisabled);
        keepTurnsEl.addEventListener('change', (e) => {
            const raw = Number(e.target.value);
            const v = Number.isFinite(raw) ? Math.max(0, Math.min(20, Math.floor(raw))) : 1;
            e.target.value = String(v);
            getSettings().historyKeepTurns = v;
            saveSettings();
        });
    }
    bindCheck('#stge-set-thought-mode', 'thoughtMode');
    bindCheck('#stge-set-hide-narrator', 'hideNarratorIdentity', (hide) => {
        if (!hide) {
            document.querySelectorAll('#chat .mes.stge-is-narration, #chat .mes.stge-no-speaker-avatar').forEach(el => el.classList.remove('stge-is-narration', 'stge-no-speaker-avatar'));
        }
    });
    bindCheck('#stge-set-punct-pause', 'typewriterPunctuationPause', () => runtime.dialoguePlayer?.broadcastConfig());
    bindCheck('#stge-set-type-blip', 'typewriterBlip', () => runtime.dialoguePlayer?.broadcastConfig());
    bindCheck('#stge-set-audio-muted', 'audioMuted', () => { runtime.audioManager?.applyVolumes(); runtime.ttsRouter?.applyVolume?.(); });
    block.querySelector('#stge-set-speed').addEventListener('change', (e) => {
        getSettings().typewriterSpeed = Math.max(8, Number(e.target.value) || 36);
        saveSettings();
        runtime.dialoguePlayer?.broadcastConfig();
    });
    const bindVol = (id, channel) => {
        const input = block.querySelector(id);
        if (!input) return;
        const valEl = input.closest('.stge-vol-item')?.querySelector('.stge-vol-val');
        input.addEventListener('input', (e) => {
            const v = Number(e.target.value);
            getSettings().audioVolume[channel] = v;
            if (valEl) valEl.textContent = `${Math.round(v * 100)}%`;
            runtime.audioManager?.applyVolumes();
            runtime.ttsRouter?.applyVolume?.();
            saveSettings();
        });
    };
    bindVol('#stge-set-master-vol', 'master');
    bindVol('#stge-set-bgm-vol', 'bgm');
    bindVol('#stge-set-amb-vol', 'amb');
    bindVol('#stge-set-sfx-vol', 'sfx');
    bindVol('#stge-set-tts-vol', 'tts');
    bindCheck('#stge-set-audio-ducking', 'audioDuckingEnabled', () => runtime.audioManager?.applyVolumes());
    bindCheck('#stge-set-tts-enhance', 'ttsVoiceEnhance');
    const duckSlider = block.querySelector('#stge-set-ducking-level');
    if (duckSlider) {
        const duckValEl = duckSlider.closest('.stge-vol-item')?.querySelector('.stge-vol-val');
        const syncDuckDisabled = () => { duckSlider.disabled = getSettings().audioDuckingEnabled === false; };
        syncDuckDisabled();
        block.querySelector('#stge-set-audio-ducking')?.addEventListener('change', syncDuckDisabled);
        duckSlider.addEventListener('input', (e) => {
            const v = Number(e.target.value);
            getSettings().audioDuckingLevel = Number.isFinite(v) ? Math.max(0.05, Math.min(1, v)) : 0.3;
            if (duckValEl) duckValEl.textContent = `${Math.round(getSettings().audioDuckingLevel * 100)}%`;
            runtime.audioManager?.applyVolumes();
            saveSettings();
        });
    }
    block.querySelector('#stge-btn-open-workbench').addEventListener('click', () => openWorkbench());
    block.querySelector('#stge-btn-pure-view').addEventListener('click', (e) => {
        e.stopPropagation();
        try {
            runtime.stageRenderer.togglePureView();
        } catch (err) {
            console.error('[ST-Galgame-Engine] togglePureView error:', err);
            window.toastr?.error(err.message || '纯净模式切换失败', 'ST Galgame Engine');
        }
    });
    block.querySelector('#stge-btn-sync-regex').addEventListener('click', async () => {
        const res = await ensureRegexPresetsInstalled({ enabled: getSettings().enabled, forceUpdate: true });
        if (res.available) window.toastr?.success(`已同步 ${res.total} 条规则到酒馆原生 Regex 面板`, 'ST Galgame Engine');
        else window.toastr?.warning('未检测到酒馆原生 Regex 扩展', 'ST Galgame Engine');
    });

    const proxyInput = block.querySelector('#stge-set-proxy-url');
    const proxyStatus = block.querySelector('#stge-proxy-status');
    const saveProxyUrl = () => {
        const raw = String(proxyInput?.value || '').trim().replace(/\/+$/, '');
        if (proxyInput) proxyInput.value = raw;
        getSettings().proxyBaseUrl = raw;
        setProxyBaseUrl(raw);
        saveSettings();
        restartProxyHotSync();
        if (proxyStatus) {
            proxyStatus.textContent = raw ? '已切换独立代理' : '已切换酒馆插件';
            proxyStatus.style.color = '';
        }
        window.toastr?.success(raw ? `代理地址已保存：${raw}` : '已恢复默认酒馆插件地址', 'ST Galgame Engine');
    };
    block.querySelector('#stge-btn-proxy-save')?.addEventListener('click', saveProxyUrl);
    proxyInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            saveProxyUrl();
        }
    });
    block.querySelector('#stge-btn-proxy-test')?.addEventListener('click', async () => {
        const raw = String(proxyInput?.value || '').trim().replace(/\/+$/, '');
        const base = raw || getProxyRoot();
        if (proxyStatus) {
            proxyStatus.textContent = '检测中...';
            proxyStatus.style.color = '';
        }
        try {
            const resp = await fetch(`${base}/health`, { method: 'GET' });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            if (proxyStatus) {
                proxyStatus.textContent = `已连接 (${data?.mode || 'ok'})`;
                proxyStatus.style.color = '#6ee7b7';
            }
            window.toastr?.success(`连接成功：${base}`, 'ST Galgame Engine');
        } catch (err) {
            if (proxyStatus) {
                proxyStatus.textContent = '连接失败';
                proxyStatus.style.color = '#fca5a5';
            }
            window.toastr?.error(`连接失败：${err.message || err}`, 'ST Galgame Engine');
        }
    });
}

    return {
        injectMessageButtons,
        injectButtonsForAllRenderedMessages,
        updateFloorProgress,
        updateFloorErrors,
        openFloorErrorModal,
        openFloorLogModal,
        syncFloorTtsButton,
        syncAllTtsButtons,
        mountSettingsPanel,
    };
}
