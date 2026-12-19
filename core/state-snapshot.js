import { SNAPSHOT_KEY, CUE_TYPE, getAutoResetMeta } from './constants.js';

export function createEmptySnapshot(partial = {}) {
    return {
        version: 1,
        bg: partial.bg ?? null,
        bgm: partial.bgm ?? null,
        bgmFilter: partial.bgmFilter ?? null,
        bgmVol: partial.bgmVol ?? null,
        amb: partial.amb ?? null,
        sfxLoop: partial.sfxLoop ?? null,
        activeCg: partial.activeCg ?? null,
        cgMotion: partial.cgMotion ?? null,
        portrait: partial.portrait ? structuredClone(partial.portrait) : null,
        camera: partial.camera ? structuredClone(partial.camera) : null,
        filter: partial.filter ?? null,
        weather: partial.weather ? structuredClone(partial.weather) : null,
        uiHidden: Boolean(partial.uiHidden),
        cinema: Boolean(partial.cinema),
        vignette: partial.vignette ?? null,
        overlay: partial.overlay ?? null,
        spotlight: partial.spotlight ? { ...partial.spotlight } : null,
        bgBlur: Number(partial.bgBlur) || 0,
        speedlines: partial.speedlines ?? null,
        parallax: Number(partial.parallax) || 0,
        eyelid: partial.eyelid ?? null,
        activeSprites: partial.activeSprites ? structuredClone(partial.activeSprites) : {},
        lastSpeaker: partial.lastSpeaker ?? null,
        selectedChoice: partial.selectedChoice ?? null,
        vars: partial.vars ? structuredClone(partial.vars) : {},
        ending: partial.ending ? { ...partial.ending } : null,
        updatedAt: Date.now(),
    };
}

export function applySingleCueToSnapshot(snap, cue) {
    if (!cue) return;
    switch (cue.type) {
        case CUE_TYPE.BG:
            snap.bg = { tag: cue.tag, url: cue.url || null, transition: cue.transition || 'crossfade' };
            snap.activeCg = null;
            snap.cgMotion = null;
            snap.sfxLoop = null;
            break;
        case CUE_TYPE.BGM_FILTER:
            snap.bgmFilter = (!cue.preset || cue.preset === 'off') ? null : cue.preset;
            break;
        case CUE_TYPE.BGM_VOL: {
            const v = Number(cue.volume ?? 1);
            snap.bgmVol = (!Number.isFinite(v) || Math.abs(v - 1) < 0.01) ? null : Math.max(0, Math.min(1, v));
            break;
        }
        case CUE_TYPE.SFX_LOOP: {
            const t = String(cue.tag || '').trim().toLowerCase();
            snap.sfxLoop = (!t || /^(off|stop|none|clear|关闭|停止|无)$/.test(t)) ? null : cue.tag;
            break;
        }
        case CUE_TYPE.BGM:
            snap.bgm = cue.tag?.toLowerCase() === 'stop' ? null : cue.tag;
            break;
        case CUE_TYPE.AMB:
            snap.amb = cue.tag?.toLowerCase() === 'stop' ? null : cue.tag;
            break;
        case CUE_TYPE.CG:
            if (cue.action === 'close') {
                snap.activeCg = null;
                snap.cgMotion = null;
            } else {
                snap.activeCg = { chars: cue.chars || [], desc: cue.desc || '', url: cue.url || null, slotIndex: cue.slotIndex ?? null };
            }
            break;
        case CUE_TYPE.CG_MOTION:
            snap.cgMotion = (!cue.motion || cue.motion === 'off') ? null : cue.motion;
            break;
        case CUE_TYPE.COSTUME: {
            const who = String(cue.speaker || '').trim();
            if (who) {
                const prev = snap.activeSprites[who] || {};
                snap.activeSprites[who] = {
                    expression: prev.expression || 'neutral',
                    position: prev.position || 'center',
                    distance: prev.distance || 'normal',
                    frame: prev.frame || 'bust',
                    silhouette: Boolean(prev.silhouette),
                    visible: prev.visible !== false,
                    costume: String(cue.folder || '').trim() || null,
                };
            }
            break;
        }
        case CUE_TYPE.MOVE: {
            const who = String(cue.speaker || '').trim();
            if (who) {
                const prev = snap.activeSprites[who] || {};
                snap.activeSprites[who] = {
                    expression: prev.expression || 'neutral',
                    position: cue.position || prev.position || 'center',
                    distance: cue.distance || prev.distance || 'normal',
                    frame: cue.frame || prev.frame || 'bust',
                    silhouette: Boolean(prev.silhouette),
                    visible: prev.visible !== false,
                    costume: prev.costume || null,
                };
            }
            break;
        }
        case CUE_TYPE.FRAME: {
            const who = String(cue.speaker || '').trim();
            if (/^(all|\*|全部|全员)$/i.test(who)) {
                for (const key of Object.keys(snap.activeSprites)) {
                    snap.activeSprites[key] = { ...snap.activeSprites[key], frame: cue.frame || 'bust' };
                }
            } else if (who) {
                const prev = snap.activeSprites[who] || {};
                snap.activeSprites[who] = {
                    expression: prev.expression || 'neutral',
                    position: prev.position || 'center',
                    distance: prev.distance || 'normal',
                    frame: cue.frame || 'bust',
                    silhouette: Boolean(prev.silhouette),
                    visible: prev.visible !== false,
                    costume: prev.costume || null,
                };
            }
            break;
        }
        case CUE_TYPE.DISTANCE: {
            const who = String(cue.speaker || '').trim();
            if (who) {
                const prev = snap.activeSprites[who] || {};
                snap.activeSprites[who] = {
                    expression: prev.expression || 'neutral',
                    position: prev.position || 'center',
                    distance: cue.distance || prev.distance || 'normal',
                    frame: prev.frame || 'bust',
                    silhouette: cue.silhouette === true ? true : (cue.silhouette === false ? false : Boolean(prev.silhouette)),
                    visible: prev.visible !== false,
                    costume: prev.costume || null,
                };
            }
            break;
        }
        case CUE_TYPE.SILHOUETTE: {
            const who = String(cue.speaker || '').trim();
            if (/^(all|\*|全部|全员)$/i.test(who)) {
                for (const key of Object.keys(snap.activeSprites)) {
                    snap.activeSprites[key] = { ...snap.activeSprites[key], silhouette: Boolean(cue.enabled) };
                }
            } else if (who) {
                const prev = snap.activeSprites[who] || {};
                snap.activeSprites[who] = {
                    expression: prev.expression || 'neutral',
                    position: prev.position || 'center',
                    distance: prev.distance || 'normal',
                    frame: prev.frame || 'bust',
                    silhouette: Boolean(cue.enabled),
                    visible: prev.visible !== false,
                    costume: prev.costume || null,
                };
            }
            break;
        }
        case CUE_TYPE.PORTRAIT: {
            if (!cue.visible || !cue.speaker) {
                snap.portrait = null;
            } else {
                snap.portrait = {
                    speaker: cue.speaker,
                    expression: cue.expression || 'neutral',
                    silhouette: Boolean(cue.silhouette),
                };
            }
            break;
        }
        case CUE_TYPE.CAMERA: {
            const zoom = Number(cue.zoom ?? 1);
            const panX = Number(cue.panX ?? 0);
            const panY = Number(cue.panY ?? 0);
            const dutch = Number(cue.dutch ?? 0);
            if (zoom <= 1.001 && Math.abs(panX) < 0.01 && Math.abs(panY) < 0.01 && Math.abs(dutch) < 0.01 && !cue.focusSpeaker) {
                snap.camera = null;
            } else {
                snap.camera = {
                    zoom,
                    pan: cue.pan || 'center',
                    vpan: cue.vpan || 'center',
                    panX,
                    panY,
                    dutch,
                    motion: cue.motion || null,
                    focusSpeaker: cue.focusSpeaker || null,
                };
            }
            break;
        }
        case CUE_TYPE.FILTER:
            snap.filter = (!cue.preset || cue.preset === 'off') ? null : cue.preset;
            break;
        case CUE_TYPE.WEATHER:
            snap.weather = (!cue.weather || cue.weather === 'off')
                ? null
                : { type: cue.weather, intensity: cue.intensity || 'medium' };
            break;
        case CUE_TYPE.UI:
            snap.uiHidden = cue.action === 'hide';
            break;
        case CUE_TYPE.CINEMA:
            snap.cinema = Boolean(cue.enabled);
            break;
        case CUE_TYPE.VIGNETTE:
            snap.vignette = (!cue.preset || cue.preset === 'off') ? null : cue.preset;
            break;
        case CUE_TYPE.OVERLAY:
            snap.overlay = (!cue.preset || cue.preset === 'off') ? null : cue.preset;
            break;
        case CUE_TYPE.SPOTLIGHT:
            snap.spotlight = (!cue.speaker || cue.speaker === 'off' || cue.mode === 'off')
                ? null
                : { speaker: cue.speaker, mode: cue.mode || 'normal' };
            break;
        case CUE_TYPE.BG_BLUR:
            snap.bgBlur = Number(cue.strength) > 0 ? Number(cue.strength) : 0;
            break;
        case CUE_TYPE.SPEEDLINES:
            snap.speedlines = (!cue.style || cue.style === 'off') ? null : cue.style;
            break;
        case CUE_TYPE.PARALLAX:
            snap.parallax = Number(cue.strength) > 0 ? Number(cue.strength) : 0;
            break;
        case CUE_TYPE.EYELID:
            if (cue.action === 'close') snap.eyelid = 'closed';
            else if (cue.action === 'open' || cue.action === 'blink') snap.eyelid = null;
            break;
        case CUE_TYPE.ENDING: {
            snap.ending = { type: cue.endType || 'normal', title: cue.title || '', subtitle: cue.subtitle || '' };
            break;
        }
        case CUE_TYPE.VAR: {
            if (!cue.path) break;
            if (/^(local|global):/i.test(String(cue.path).trim())) break;
            if (!snap.vars || typeof snap.vars !== 'object') snap.vars = {};
            const prev = snap.vars[cue.path];
            if (cue.op === 'add') {
                const base = typeof prev === 'number' && Number.isFinite(prev) ? prev : 0;
                snap.vars[cue.path] = base + (Number(cue.value) || 0);
            } else {
                snap.vars[cue.path] = cue.value;
            }
            break;
        }
        case CUE_TYPE.EXPRESSION: {
            if (!cue.speaker) break;
            const prev = snap.activeSprites[cue.speaker] || {};
            snap.activeSprites[cue.speaker] = {
                expression: cue.expression || prev.expression || 'neutral',
                position: prev.position || 'center',
                distance: prev.distance || 'normal',
                frame: prev.frame || 'bust',
                silhouette: Boolean(prev.silhouette),
                visible: prev.visible !== false,
                costume: prev.costume || null,
            };
            break;
        }
        case CUE_TYPE.SHOW:
        case CUE_TYPE.THOUGHT:
        case CUE_TYPE.DIALOGUE: {
            if (!cue.speaker) break;
            const prev = snap.activeSprites[cue.speaker] || {};
            snap.activeSprites[cue.speaker] = {
                expression: cue.expression || prev.expression || 'neutral',
                position: cue.position || prev.position || 'center',
                distance: cue.distance || prev.distance || 'normal',
                frame: cue.frame || prev.frame || 'bust',
                silhouette: cue.silhouette === true ? true : (cue.silhouette === false ? false : Boolean(prev.silhouette)),
                visible: true,
                costume: prev.costume || null,
            };
            snap.lastSpeaker = cue.speaker;
            break;
        }
        case CUE_TYPE.HIDE: {
            const who = String(cue.speaker || '').trim();
            if (/^(all|\*|全部|全员)$/i.test(who)) {
                for (const key of Object.keys(snap.activeSprites)) {
                    snap.activeSprites[key] = { ...snap.activeSprites[key], visible: false };
                }
                snap.portrait = null;
            } else if (who) {
                const prev = snap.activeSprites[who] || {};
                snap.activeSprites[who] = {
                    expression: prev.expression || 'neutral',
                    position: prev.position || 'center',
                    distance: prev.distance || 'normal',
                    frame: prev.frame || 'bust',
                    silhouette: Boolean(prev.silhouette),
                    visible: false,
                    costume: prev.costume || null,
                };
            }
            break;
        }
        default:
            break;
    }
}

export function computeSnapshotFromCues(baseSnapshot, cues) {
    const snap = createEmptySnapshot(baseSnapshot || {});
    const autoResets = new Map();
    const trackAutoReset = (cue) => {
        const meta = getAutoResetMeta(cue);
        if (!meta) return;
        if (meta.cancelOnly || !(cue.lines > 0)) {
            autoResets.delete(meta.slotKey);
        } else {
            autoResets.set(meta.slotKey, {
                remaining: Math.max(1, Math.round(cue.lines)),
                resetCue: meta.resetCue,
            });
        }
    };
    const tickAutoResets = () => {
        for (const [slotKey, entry] of autoResets.entries()) {
            entry.remaining -= 1;
            if (entry.remaining <= 0) {
                autoResets.delete(slotKey);
                if (entry.resetCue) {
                    applySingleCueToSnapshot(snap, entry.resetCue);
                }
            }
        }
    };

    let inBranchBlock = false;
    for (const cue of cues || []) {
        if (cue?.type === CUE_TYPE.BRANCH) { inBranchBlock = true; continue; }
        if (cue?.type === CUE_TYPE.ENDBRANCH) { inBranchBlock = false; continue; }
        if (inBranchBlock) continue;
        applySingleCueToSnapshot(snap, cue);
        trackAutoReset(cue);
        for (const ic of (cue?.inlineCues || [])) {
            applySingleCueToSnapshot(snap, ic?.cue);
            trackAutoReset(ic?.cue);
        }
        if (cue?.blocking && cue.type !== CUE_TYPE.CHOICE) {
            tickAutoResets();
        }
    }
    for (const entry of autoResets.values()) {
        if (entry.resetCue) {
            applySingleCueToSnapshot(snap, entry.resetCue);
        }
    }
    autoResets.clear();
    snap.updatedAt = Date.now();
    return snap;
}

export function readMessageSnapshot(chat, messageIndex) {
    if (!Array.isArray(chat) || messageIndex < 0 || messageIndex >= chat.length) return null;
    const msg = chat[messageIndex];
    if (!msg?.extra?.[SNAPSHOT_KEY]) return null;
    return createEmptySnapshot(msg.extra[SNAPSHOT_KEY]);
}

export function findNearestSnapshot(chat, upToIndex) {
    if (!Array.isArray(chat) || chat.length === 0) return createEmptySnapshot();
    const start = Math.min(upToIndex, chat.length - 1);
    for (let i = start; i >= 0; i--) {
        const snap = readMessageSnapshot(chat, i);
        if (snap) return snap;
    }
    return createEmptySnapshot();
}

export async function saveMessageSnapshot(context, messageIndex, snapshot) {
    const chat = context?.chat;
    if (!Array.isArray(chat) || messageIndex < 0 || messageIndex >= chat.length) return;
    const msg = chat[messageIndex];
    if (!msg) return;
    if (!msg.extra || typeof msg.extra !== 'object') {
        msg.extra = {};
    }
    msg.extra[SNAPSHOT_KEY] = createEmptySnapshot(snapshot);
    try {
        if (typeof context.saveChatConditional === 'function') {
            await context.saveChatConditional();
        }
    } catch (err) {
        console.warn('[ST-Galgame-Engine] Failed to persist chat snapshot:', err);
    }
}

export const DEFAULT_STAGE_STATE_TEMPLATE = [
    '<当前舞台状态>',
    '背景: {{bg}} | BGM: {{bgm}} | 环境音: {{amb}}',
    '镜头: {{camera}} | 滤镜: {{filter}} | 氛围: {{weather}}',
    '特写窗: {{portrait}} | CG: {{cg}}',
    '界面: {{ui}} | 电影黑边: {{cinema}} | 晕影: {{vignette}} | 叠层: {{overlay}} | 眼睑: {{eyelid}}',
    '在场角色: {{on_stage}}',
    '未出场角色: {{off_stage}}',
    '状态跨回合自动保持。没换场景、状态或没换人时不要重复输出对应指令。',
    '</当前舞台状态>',
].join('\n');

export function formatSparseStageState(snapshot, { knownCharacters = [], activeDirectives = null, resolveActorName = null, chatMetadata = null, varStateBlock = '', omitInlineVars = false } = {}) {
    const vars = buildStageStateVariables(snapshot, knownCharacters, resolveActorName);
    const dirOn = (key) => !activeDirectives || activeDirectives[key] !== false;
    const lines = ['<当前舞台状态>'];

    const sceneParts = [];
    if (vars.bg && vars.bg !== '未设置') sceneParts.push(`背景: ${vars.bg}`);
    if (vars.bgm && vars.bgm !== '无') sceneParts.push(`BGM: ${vars.bgm}`);
    if (vars.amb && vars.amb !== '无') sceneParts.push(`环境音: ${vars.amb}`);
    if (sceneParts.length > 0) lines.push(sceneParts.join(' | '));

    const fxParts = [];
    if (dirOn('camera') && vars.camera !== '默认全景') fxParts.push(`镜头: ${vars.camera}`);
    if (dirOn('filter') && vars.filter !== '无') fxParts.push(`滤镜: ${vars.filter}`);
    if (dirOn('weather') && vars.weather !== '无') fxParts.push(`氛围: ${vars.weather}`);
    if (dirOn('portrait') && vars.portrait !== '无') fxParts.push(`特写窗: ${vars.portrait}`);
    if (vars.cg !== '无') fxParts.push(`CG: ${vars.cg}`);
    if (dirOn('ui') && vars.ui === '隐藏') fxParts.push('界面: 隐藏');
    if (dirOn('cinema') && vars.cinema === '开启') fxParts.push('电影黑边: 开启');
    if (dirOn('vignette') && vars.vignette !== '无') fxParts.push(`晕影: ${vars.vignette}`);
    if (dirOn('overlay') && vars.overlay !== '无') fxParts.push(`叠层: ${vars.overlay}`);
    if (dirOn('eyelid') && vars.eyelid === '闭合') fxParts.push('眼睑: 闭合');
    if (fxParts.length > 0) lines.push(fxParts.join(' | '));

    if (vars.on_stage !== '无') lines.push(`在场角色: ${vars.on_stage}`);
    if (vars.off_stage !== '无') lines.push(`未出场角色: ${vars.off_stage}`);

    const extras = [];
    if (snapshot?.selectedChoice) extras.push(`上轮选择: ${snapshot.selectedChoice}`);
    if (!omitInlineVars && !varStateBlock) {
        const varEntries = Object.entries(snapshot?.vars || {});
        if (varEntries.length > 0) {
            extras.push(`引擎变量: ${varEntries.map(([k, v]) => `${k}=${v}`).join(', ')}`);
        }
    }
    if (extras.length > 0) lines.push(extras.join(' | '));

    const anchorsLine = formatAnchorsSummary(chatMetadata);
    if (anchorsLine) lines.push(anchorsLine);

    if (lines.length === 1) {
        lines.push('（当前为空舞台，尚未设定背景或登场角色）');
    }
    lines.push('状态跨回合自动保持。没换场景、状态或没换人时不要重复输出对应指令。');
    lines.push('</当前舞台状态>');
    if (varStateBlock && String(varStateBlock).trim()) {
        lines.push(String(varStateBlock).trim());
    }
    return lines.join('\n');
}

export function resolveLatestSnapshot(chat, upToIndex, parseCuesFn = null) {
    if (!Array.isArray(chat) || chat.length === 0) return createEmptySnapshot();
    const endIdx = Math.min(upToIndex, chat.length - 1);
    let anchorIdx = -1;
    let snap = createEmptySnapshot();

    for (let i = endIdx; i >= 0; i--) {
        const saved = readMessageSnapshot(chat, i);
        if (saved) {
            anchorIdx = i;
            snap = saved;
            break;
        }
    }

    if (typeof parseCuesFn === 'function' && anchorIdx < endIdx) {
        for (let i = anchorIdx + 1; i <= endIdx; i++) {
            const msg = chat[i];
            if (!msg || msg.is_user || !msg.mes) continue;
            try {
                const cues = parseCuesFn(msg.mes);
                if (Array.isArray(cues) && cues.length > 0) {
                    snap = computeSnapshotFromCues(snap, cues);
                }
            } catch { /* ignore */ }
        }
    }
    return snap;
}

function normalizeActorKey(name) {
    return String(name || '')
        .trim()
        .replace(/^(?:\s*[(\[（【][^)\]）】]*[)\]）】]\s*)+/g, '')
        .replace(/(?:\s*[(\[（【][^)\]）】]*[)\]）】])+$/g, '')
        .replace(/\s*[-|｜—·]\s*[^-|｜—·]+$/g, '')
        .trim()
        .toLowerCase();
}

function isActorMatched(targetRaw, targetNorm, keySet, normList) {
    if (!targetRaw && !targetNorm) return false;
    if (keySet.has(targetRaw) || (targetNorm && keySet.has(targetNorm))) return true;
    if (targetNorm && targetNorm.length >= 2) {
        for (const n of normList) {
            if (!n || n.length < 2) continue;
            if (n.includes(targetNorm) || targetNorm.includes(n)) return true;
        }
    }
    return false;
}

export function buildStageStateVariables(snapshot, knownCharacters = [], resolveActorName = null, varStateBlock = '') {
    const snap = snapshot || createEmptySnapshot();
    const bg = snap.bg?.tag || '未设置';
    const bgm = snap.bgm || '无';
    const amb = snap.amb || '无';

    const camParts = [];
    if (snap.camera) {
        if (snap.camera.focusSpeaker) {
            camParts.push(`focus:${snap.camera.focusSpeaker}(${snap.camera.zoom || 1.22}x)`);
        } else if (snap.camera.zoom > 1.001 || Math.abs(snap.camera.panX || 0) > 0.01) {
            camParts.push(`${snap.camera.zoom}x@${snap.camera.pan || 'center'}`);
        }
        if (snap.camera.vpan && snap.camera.vpan !== 'center') {
            camParts.push(`vpan:${snap.camera.vpan}`);
        }
        if (Math.abs(snap.camera.dutch || 0) > 0.01) {
            camParts.push(`dutch:${snap.camera.dutch > 0 ? 'right' : 'left'}`);
        }
    }
    const camera = camParts.length ? camParts.join(' ') : '默认全景';
    const filter = snap.filter || '无';
    const weather = snap.weather?.type ? `${snap.weather.type}${snap.weather.intensity && snap.weather.intensity !== 'medium' ? `(${snap.weather.intensity})` : ''}` : '无';

    const portrait = snap.portrait?.speaker
        ? `${snap.portrait.speaker}(${snap.portrait.expression || 'neutral'}${snap.portrait.silhouette ? ':silhouette' : ''})`
        : '无';

    const cg = snap.activeCg
        ? `显示中(${(snap.activeCg.chars || []).join('、') || '场景'}${snap.activeCg.desc ? `: ${snap.activeCg.desc}` : ''})`
        : '无';
    const ui = snap.uiHidden ? '隐藏' : '显示';
    const cinema = snap.cinema ? '开启' : '关闭';
    const vignette = snap.vignette || '无';
    const overlay = snap.overlay || '无';
    const eyelid = snap.eyelid === 'closed' ? '闭合' : '睁开';

    const activeEntries = Object.entries(snap.activeSprites || {});
    const onStageKeys = new Set();
    const onStageNorms = [];
    const onStageList = [];
    const addKeyVariants = (keySet, normList, rawName) => {
        const rk = String(rawName || '').trim().toLowerCase();
        const nk = normalizeActorKey(rawName);
        if (rk) keySet.add(rk);
        if (nk) {
            keySet.add(nk);
            if (!normList.includes(nk)) normList.push(nk);
        }
        if (typeof resolveActorName === 'function') {
            const resolved = String(resolveActorName(rawName) || '').trim();
            if (resolved) {
                const rrk = resolved.toLowerCase();
                const rnk = normalizeActorKey(resolved);
                keySet.add(rrk);
                if (rnk) {
                    keySet.add(rnk);
                    if (!normList.includes(rnk)) normList.push(rnk);
                }
            }
        }
    };

    for (const [name, s] of activeEntries) {
        if (s?.visible === false) continue;
        addKeyVariants(onStageKeys, onStageNorms, name);
        const distPart = s.distance && s.distance !== 'normal' ? `:${s.distance}` : '';
        const framePart = s.frame && s.frame !== 'bust' ? `:${s.frame}` : '';
        const silPart = s.silhouette ? ':silhouette' : '';
        const costumePart = s.costume ? `#${s.costume}` : '';
        onStageList.push(`${name}(${s.expression || 'neutral'}@${s.position || 'center'}${distPart}${framePart}${silPart}${costumePart})`);
    }

    const offStageKeys = new Set();
    const offStageNorms = [];
    const offStageList = [];
    for (const [name, s] of activeEntries) {
        if (s?.visible === false) {
            const rawKey = name.trim().toLowerCase();
            const normKey = normalizeActorKey(name);
            if (!isActorMatched(rawKey, normKey, onStageKeys, onStageNorms) && !isActorMatched(rawKey, normKey, offStageKeys, offStageNorms)) {
                addKeyVariants(offStageKeys, offStageNorms, name);
                offStageList.push(name);
            }
        }
    }
    for (const ch of (knownCharacters || [])) {
        const clean = String(ch || '').trim();
        if (!clean) continue;
        const rawKey = clean.toLowerCase();
        const normKey = normalizeActorKey(clean);
        if (!isActorMatched(rawKey, normKey, onStageKeys, onStageNorms) && !isActorMatched(rawKey, normKey, offStageKeys, offStageNorms)) {
            addKeyVariants(offStageKeys, offStageNorms, clean);
            offStageList.push(clean);
        }
    }

    return {
        bg,
        bgm,
        amb,
        camera,
        filter,
        weather,
        portrait,
        cg,
        ui,
        cinema,
        vignette,
        overlay,
        eyelid,
        on_stage: onStageList.length ? onStageList.join(', ') : '无',
        off_stage: offStageList.length ? offStageList.join(', ') : '无',
        last_speaker: snap.lastSpeaker || '无',
        vars: String(varStateBlock || '').trim(),
    };
}

export function formatSnapshotSummary(snapshot, { knownCharacters = [], template = '', resolveActorName = null, activeDirectives = null, chatMetadata = null, varStateBlock = '', omitInlineVars = false } = {}) {
    if (!template || !template.trim()) {
        return formatSparseStageState(snapshot, { knownCharacters, activeDirectives, resolveActorName, chatMetadata, varStateBlock, omitInlineVars });
    }
    const vars = buildStageStateVariables(snapshot, knownCharacters, resolveActorName, varStateBlock);
    let out = template;
    const hasVarsMacro = /\{\{vars\}\}/.test(out);
    for (const [key, val] of Object.entries(vars)) {
        out = out.split(`{{${key}}}`).join(val);
    }
    out = out.trim();
    if (!hasVarsMacro && varStateBlock && String(varStateBlock).trim()) {
        out = `${out}\n${String(varStateBlock).trim()}`;
    }
    return out;
}
export function formatAnchorsSummary(chatMetadata) {
    const anchors = chatMetadata?.stgeAnchors;
    if (!anchors || typeof anchors !== 'object') return '';
    const parts = [];
    for (const [name, info] of Object.entries(anchors)) {
        if (!name || !info || typeof info !== 'object') continue;
        const mesLabel = Number.isInteger(info.mesId) ? `#${info.mesId}` : '';
        const chosen = Array.isArray(info.chosen) && info.chosen.length > 0
            ? `已选: ${info.chosen.join('/')}`
            : '';
        const meta = [mesLabel, chosen].filter(Boolean).join(', ');
        parts.push(meta ? `${name}(${meta})` : name);
    }
    return parts.length > 0 ? `【剧情锚点】${parts.join(' | ')}` : '';
}

export function collectEndingCgSlides(chat, { maxMesId = null, fallbackAlbum = [], maxCount = 12 } = {}) {
    const slides = [];
    const seen = new Set();
    const pushSlide = (url, desc = '', chars = []) => {
        const cleanUrl = String(url || '').trim();
        if (!cleanUrl || seen.has(cleanUrl)) return;
        seen.add(cleanUrl);
        slides.push({
            url: cleanUrl,
            desc: String(desc || '').trim(),
            chars: Array.isArray(chars) ? chars.filter(Boolean) : [],
        });
    };

    const list = Array.isArray(chat) ? chat : [];
    const endIdx = (maxMesId !== null && maxMesId !== undefined && Number.isFinite(Number(maxMesId)))
        ? Math.min(list.length - 1, Math.max(0, Number(maxMesId)))
        : list.length - 1;

    for (let i = 0; i <= endIdx; i++) {
        const msg = list[i];
        if (!msg || typeof msg !== 'object') continue;
        const slots = msg.extra?.galgameCgSlots;
        if (slots && typeof slots === 'object') {
            const keys = Object.keys(slots).sort((a, b) => Number(a) - Number(b));
            for (const k of keys) {
                const entry = slots[k];
                if (entry?.url) pushSlide(entry.url, entry.desc, entry.chars);
            }
        }
        const activeCg = msg.extra?.galgameSnapshot?.activeCg;
        if (activeCg?.url) pushSlide(activeCg.url, activeCg.desc, activeCg.chars);
    }

    if (slides.length === 0 && Array.isArray(fallbackAlbum) && fallbackAlbum.length > 0) {
        const ordered = [...fallbackAlbum]
            .filter(item => item && item.url)
            .sort((a, b) => (Number(a.ts || a.createdAt || 0) - Number(b.ts || b.createdAt || 0)));
        for (const item of ordered) {
            pushSlide(item.url, item.desc || item.prompt || '', item.chars);
        }
    }

    const cap = Math.max(1, Number(maxCount) || 12);
    return slides.length > cap ? slides.slice(-cap) : slides;
}
