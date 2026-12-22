import { getStContext, getExtensionStore, saveExtensionSettings } from './st-context.js';
/**
 * SillyTavern Native Regex Extension Manager.
 * Steady-state floor renderer: clean auto-wrapping dialogue text inside the message floor,
 * delegating parsing, stage orchestration, and bottom-right corner progress display to the parent plugin.
 */

const STGE_REGEX_ID_PREFIX = 'stge-regex-';
const STGE_MAIN_REGEX_ID = 'stge-regex-gal-box';

const REGEX_HTML_TEMPLATE = [
    '```html',
    '<!DOCTYPE html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="UTF-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0">',
    '<style>',
    'html, body { margin: 0; padding: 0; background: transparent !important; height: auto; overflow: visible; cursor: pointer; user-select: none; }',
    '#stge-wrap { position: relative; width: 100%; padding: 2px 0; background: transparent; border: none; }',
    '#stge-text { margin: 0; padding: 0; width: 100%; box-sizing: border-box; white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere; transition: opacity 0.18s ease, border-color 0.18s ease; }',
    '#stge-text[data-cue-type="thought"] { font-style: italic; opacity: 0.82; border-left: 2px solid rgba(160, 178, 205, 0.42); padding-left: 10px; }',
    '#stge-text.is-typing::after { content: ""; display: inline-block; width: 1.5px; height: 1em; margin-left: 3px; vertical-align: -0.12em; background: currentColor; opacity: 0.65; animation: stge-caret-blink 0.85s ease-in-out infinite; }',
    '@keyframes stge-caret-blink { 0%, 100% { opacity: 0.72; } 50% { opacity: 0.15; } }',
    '#stge-text[data-text-style="shout"] { display: inline-block; font-size: 1.14em; font-weight: 700; letter-spacing: 0.02em; animation: stge-text-shout 0.14s ease-in-out infinite; }',
    '#stge-text[data-text-style="whisper"] { font-size: 0.88em; opacity: 0.72; font-style: italic; letter-spacing: 0.03em; }',
    '#stge-text[data-text-style="echo"] { opacity: 0.9; text-shadow: 0 0 8px currentColor, 2px 1px 4px rgba(140, 180, 255, 0.45); }',
    '#stge-text[data-text-style="glitch"] { display: inline-block; animation: stge-text-glitch 0.22s steps(2, end) infinite; }',
    '@keyframes stge-text-shout { 0%, 100% { transform: translate(0, 0); } 25% { transform: translate(-1.5px, 1px); } 50% { transform: translate(1.5px, -1px); } 75% { transform: translate(-1px, -1px); } }',
    '@keyframes stge-text-glitch { 0%, 100% { transform: translate(0, 0); text-shadow: -1.5px 0 rgba(255, 60, 90, 0.75), 1.5px 0 rgba(60, 220, 255, 0.75); } 50% { transform: translate(1px, -0.5px); text-shadow: 2px 0 rgba(255, 60, 90, 0.8), -2px 0 rgba(60, 220, 255, 0.8); } }',
    '</style>',
    '</head>',
    '<body>',
    '<div id="stge-wrap"><div id="stge-text"></div></div>',
    '<textarea id="stge-data-source" style="display:none;">$1</textarea>',
    '<script>',
    '(function(){',
    '  const srcEl = document.getElementById("stge-data-source");',
    '  const wrapEl = document.getElementById("stge-wrap");',
    '  const textEl = document.getElementById("stge-text");',
    '  if (!srcEl) return;',
    '  const getParentApi = () => { try { return window.parent && window.parent.STGalgameEngine || null; } catch { return null; } };',
    '  const mesId = (() => { try { const m = window.frameElement && window.frameElement.closest && window.frameElement.closest(".mes"); const r = m && m.getAttribute("mesid"); return r !== null && r !== undefined ? Number(r) : null; } catch { return null; } })();',
    '  let pushedConfig = null;',
    '  const isTtsEnabled = () => { if (pushedConfig && typeof pushedConfig.ttsEnabled === "boolean") return pushedConfig.ttsEnabled; const tts = getParentApi()?.getSettings?.()?.tts; const mode = tts?.generationMode || (tts?.streamPreload === false ? "n_plus_1" : "stream_preload"); return Boolean(tts?.enabled) && mode !== "manual"; };',
    '  const getTypewriterSpeed = () => Math.max(8, Number((pushedConfig && pushedConfig.typewriterSpeed) || getParentApi()?.getSettings?.()?.typewriterSpeed || 36));',
    '  const isPunctuationPauseEnabled = () => (pushedConfig && typeof pushedConfig.typewriterPunctuationPause === "boolean") ? pushedConfig.typewriterPunctuationPause : (getParentApi()?.getSettings?.()?.typewriterPunctuationPause !== false);',
    '  function syncNativeStyle() {',
    '    try {',
    '      const pDoc = window.parent && window.parent.document;',
    '      const host = (pDoc && pDoc.querySelector("#chat .mes_text")) || (pDoc && pDoc.body);',
    '      if (host) {',
    '        const cs = window.parent.getComputedStyle(host);',
    '        document.body.style.color = cs.color;',
    '        document.body.style.fontFamily = cs.fontFamily;',
    '        document.body.style.fontSize = cs.fontSize;',
    '        textEl.style.lineHeight = cs.lineHeight && cs.lineHeight !== "normal" ? cs.lineHeight : "1.6";',
    '        textEl.style.minHeight = textEl.style.lineHeight;',
    '        return;',
    '      }',
    '    } catch {}',
    '    document.body.style.color = "#e5e5e5"; document.body.style.fontSize = "15px"; textEl.style.lineHeight = "1.6"; textEl.style.minHeight = "1.6em";',
    '  }',
    '  syncNativeStyle();',
    '  let lastFrameHeight = 0;',
    '  const hasResizeObserver = typeof ResizeObserver === "function";',
    '  const syncFrameHeight = () => { try { if (!window.frameElement) return; const h = Math.max(24, Math.ceil(wrapEl.scrollHeight + 4)); if (h === lastFrameHeight) return; lastFrameHeight = h; window.frameElement.style.height = h + "px"; } catch {} };',
    '  const emitCue = (cue, next) => { const a = getParentApi(); if (a && a.onFloorCue) { a.onFloorCue(mesId, cue, next || null); return; } try { window.parent && window.parent.postMessage({ source: "stge-regex", event: "stge:cue", mesId, detail: cue, nextSpeakable: next || null }, "*"); } catch {} };',
    '  const emitProgress = (text, more) => { const a = getParentApi(); if (a && a.updateFloorProgress) { a.updateFloorProgress(mesId, text, more); return; } try { window.parent && window.parent.postMessage({ source: "stge-regex", event: "stge:progress", mesId, text, hasMore: more }, "*"); } catch {} };',
    '  const rawText = srcEl.value || srcEl.textContent || "";',
    '  const api = getParentApi();',
    '  const cues = (api && typeof api.parseGalData === "function") ? api.parseGalData(rawText) : String(rawText).replace(/\\r\\n/g, "\\n").split("\\n").map(l => l.trim()).filter(Boolean).map(l => ({ type: "narration", blocking: true, text: l }));',
    '  let ctrl;',
    '  if (api && typeof api.createFloorController === "function") {',
    '    const isHostAlive = () => { try { return !window.frameElement || window.frameElement.isConnected !== false; } catch { return false; } };',
    '    const guardedEmitCue = (cue, next) => { if (!isHostAlive()) { try { ctrl && ctrl.destroy(); } catch {} return; } emitCue(cue, next); };',
    '    const guardedEmitProgress = (text, more) => { if (!isHostAlive()) { try { ctrl && ctrl.destroy(); } catch {} return; } emitProgress(text, more); };',
    '    ctrl = api.createFloorController({ setText: t => { textEl.textContent = t; }, setCueMeta: m => { textEl.dataset.cueType = (m && m.type) || "narration"; const a = getParentApi(); const c = a && typeof a.getCueTextColor === "function" ? a.getCueTextColor(m) : ""; if (c) textEl.style.color = c; else textEl.style.removeProperty("color"); }, setTextStyle: s => { textEl.dataset.textStyle = s || "normal"; }, onTypingStateChange: t => { textEl.classList.toggle("is-typing", Boolean(t)); }, onTypeChar: (_ch, _n, m) => { const a = getParentApi(); if (a && a.playTypeBlip) a.playTypeBlip(m && m.type, m && m.speaker); }, isPunctuationPauseEnabled, onCue: guardedEmitCue, onProgress: guardedEmitProgress, onSaveProgress: bIdx => { const a = getParentApi(); if (a && a.saveFloorProgress) a.saveFloorProgress(mesId, bIdx); }, getTypewriterSpeed, isTtsEnabled, isLatestFloor: () => (api && api.isLatestFloor ? api.isLatestFloor(mesId) : true), onReachEnd: (opts) => (isHostAlive() && api && api.advanceToNextFloor ? api.advanceToNextFloor(mesId, opts) : false), onReachStart: () => (isHostAlive() && api && api.retreatToPrevFloor ? api.retreatToPrevFloor(mesId) : false), onRewindBase: () => { if (isHostAlive() && api && api.rewindFloorBase) api.rewindFloorBase(mesId); }, onRestoreToCue: (cuesSlice) => { if (isHostAlive() && api && api.restoreFloorToCue) api.restoreFloorToCue(mesId, cuesSlice); }, onSkipStateChange: (enabled) => { if (api && api.syncSkipState) api.syncSkipState(enabled); }, onBeforeShowCue: syncNativeStyle, onAfterTextUpdate: hasResizeObserver ? null : syncFrameHeight, requestFrame: cb => window.requestAnimationFrame(cb), cancelFrame: id => window.cancelAnimationFrame(id) });',
    '    ctrl.setCues(cues, { streaming: false });',
    '  } else {',
    '    let i = -1; const show = () => { if (i >= 0 && i < cues.length) { textEl.textContent = cues[i].text || ""; syncFrameHeight(); } };',
    '    ctrl = { advance: () => { if (i + 1 < cues.length) { i++; show(); } }, goPrev: () => { if (i > 0) { i--; show(); } }, replay: () => { i = 0; show(); }, setAuto: () => {}, onTtsEnded: () => {}, jumpToBlockingCue: idx => { i = Math.max(0, Math.min(cues.length - 1, idx)); show(); }, jumpToLastBlocking: () => { if (cues.length > 0) { i = cues.length - 1; show(); } }, destroy: () => {} };',
    '  }',
    '  document.body.addEventListener("click", () => { const a = getParentApi(); if (a && a.setActiveFloor && mesId !== null) a.setActiveFloor(mesId); ctrl.advance(false); });',
    '  window.addEventListener("resize", syncFrameHeight);',
    '  const frameResizeObserver = (hasResizeObserver && wrapEl) ? new ResizeObserver(syncFrameHeight) : null; if (frameResizeObserver) frameResizeObserver.observe(wrapEl);',
    '  window.addEventListener("unload", () => { window.removeEventListener("resize", syncFrameHeight); if (typeof onParentMessage === "function") window.removeEventListener("message", onParentMessage); if (frameResizeObserver) { try { frameResizeObserver.disconnect(); } catch {} } try { ctrl.destroy(); } catch {} });',
    '  const onParentMessage = (e) => {',
    '    if (window.parent && e.source && e.source !== window.parent) return;',
    '    const d = e && e.data; if (!d || d.source !== "stge-plugin") return;',
    '    if (d.command === "replay") { ctrl.replay(); if (d.autoOn) ctrl.setAuto(true); if (d.skipOn) ctrl.setSkip?.(true); syncFrameHeight(); }',
    '    else if (d.command === "next") ctrl.advance(false);',
    '    else if (d.command === "prev") ctrl.goPrev();',
    '    else if (d.command === "auto") ctrl.setAuto(Boolean(d.enabled));',
    '    else if (d.command === "skip") ctrl.setSkip?.(Boolean(d.enabled));',
    '    else if (d.command === "cutscene_done") ctrl.onCutsceneDone?.();',
    '    else if (d.command === "jump_to") { ctrl.jumpToBlockingIndex?.(d.blockingIdx); syncFrameHeight(); }',
    '    else if (d.command === "jump_end") { ctrl.jumpToLastBlocking?.(); syncFrameHeight(); }',
    '    else if (d.command === "sync_height") syncFrameHeight();',
    '    else if (d.command === "tts_ended") ctrl.onTtsEnded();',
    '    else if (d.command === "resolve_choice") ctrl.resolveChoice?.(d.key, d.label);',
    '    else if (d.command === "config") {',
    '      pushedConfig = d;',
    '      if (d.style) { if (d.style.color) document.body.style.color = d.style.color; if (d.style.fontFamily) document.body.style.fontFamily = d.style.fontFamily; if (d.style.fontSize) document.body.style.fontSize = d.style.fontSize; if (d.style.lineHeight) { textEl.style.lineHeight = d.style.lineHeight; textEl.style.minHeight = d.style.lineHeight; } }',
    '      syncFrameHeight();',
    '    }',
    '  }; window.addEventListener("message", onParentMessage);',
    '  try { window.parent && window.parent.postMessage({ source: "stge-regex", event: "stge:ready", mesId }, "*"); } catch {}',
    '  if (cues.length > 0) {',
    '    const isLatest = !api || !api.isLatestFloor || api.isLatestFloor(mesId);',
    '    const handoff = api && api.consumeHandoff ? api.consumeHandoff(mesId) : null;',
    '    if (handoff && handoff.cueIdx >= 0 && handoff.cueIdx < cues.length) {',
    '      ctrl.jumpToBlockingCue(handoff.cueIdx, { silent: true, instant: true, autoOn: Boolean(handoff.autoOn), replay: false });',
    '    } else if (isLatest && api && typeof api.getSavedFloorProgress === \"function\") {',
    '      const savedBIdx = api.getSavedFloorProgress(mesId);',
    '      const blockingIndices = [];',
    '      for (let k = 0; k < cues.length; k++) { if (cues[k] && cues[k].blocking) blockingIndices.push(k); }',
    '      const firstBlockingIdx = blockingIndices.length > 0 ? blockingIndices[0] : cues.length;',
    '      const hasLeadingOverlay = firstBlockingIdx > 0 && cues.slice(0, firstBlockingIdx).some(c => c && (c.type === "caption" || c.type === "title" || c.type === "cutscene"));',
    '      if (savedBIdx !== null && savedBIdx >= 0 && blockingIndices.length > 0 && !(savedBIdx === 0 && hasLeadingOverlay)) {',
    '        const clamped = Math.min(savedBIdx, blockingIndices.length - 1);',
    '        ctrl.jumpToBlockingCue(blockingIndices[clamped], { silent: true, instant: true, replay: "snapshot" });',
    '      } else {',
    '        ctrl.advance(false);',
    '      }',
    '    } else {',
    '      ctrl.advance(!isLatest);',
    '    }',
    '  }',
    '})();',
    '</script>',
    '</body>',
    '</html>',
    '```',
].join('\n');

const STGE_REGEX_PRESETS = Object.freeze([
    {
        id: STGE_MAIN_REGEX_ID,
        scriptName: '[STGE] Galgame 逐段对话框 (<vn_script>)',
        findRegex: '/<vn_script>([\\s\\S]*?)<\\/vn_script>/gi',
        replaceString: REGEX_HTML_TEMPLATE,
    },
]);

function buildScriptEntry(preset, disabled) {
    return {
        id: preset.id,
        scriptName: preset.scriptName,
        findRegex: preset.findRegex,
        replaceString: preset.replaceString,
        trimStrings: [],
        placement: [2],
        disabled: Boolean(disabled),
        markdownOnly: true,
        promptOnly: false,
        runOnEdit: true,
        substituteRegex: 0,
        minDepth: null,
        maxDepth: null,
    };
}

async function loadNativeRegexApi() {
    try {
        const mod = await import('../../../regex/engine.js');
        if (typeof mod.getScriptsByType === 'function' && typeof mod.saveScriptsByType === 'function') {
            return {
                getGlobal: () => mod.getScriptsByType(mod.SCRIPT_TYPES.GLOBAL) || [],
                saveGlobal: (scripts) => mod.saveScriptsByType(scripts, mod.SCRIPT_TYPES.GLOBAL),
            };
        }
    } catch { /* fallback */ }

    const ctx = getStContext();
    const store = getExtensionStore(ctx);
    if (ctx && (ctx.extensionSettings || ctx.extension_settings)) {
        return {
            getGlobal: () => (Array.isArray(store.regex) ? store.regex : []),
            saveGlobal: async (scripts) => {
                store.regex = scripts;
                saveExtensionSettings(ctx);
            },
        };
    }
    return null;
}

export async function ensureRegexPresetsInstalled({ enabled = true, forceUpdate = false } = {}) {
    const api = await loadNativeRegexApi();
    if (!api) return { available: false, installed: 0, updated: 0, total: STGE_REGEX_PRESETS.length };

    const validIds = new Set(STGE_REGEX_PRESETS.map(p => p.id));
    const rawScripts = api.getGlobal();
    const scripts = rawScripts.filter(s => !(s?.id && String(s.id).startsWith(STGE_REGEX_ID_PREFIX) && !validIds.has(s.id)));
    let changed = scripts.length !== rawScripts.length;
    let installed = 0;
    let updated = 0;

    for (const preset of STGE_REGEX_PRESETS) {
        const idx = scripts.findIndex(s => s?.id === preset.id);
        if (idx === -1) {
            scripts.push(buildScriptEntry(preset, !enabled));
            installed++;
            changed = true;
        } else if (forceUpdate || scripts[idx].replaceString !== preset.replaceString || scripts[idx].findRegex !== preset.findRegex) {
            const keepDisabled = forceUpdate ? !enabled : Boolean(scripts[idx].disabled);
            scripts[idx] = buildScriptEntry(preset, keepDisabled);
            updated++;
            changed = true;
        }
    }

    if (changed) await api.saveGlobal(scripts);
    return { available: true, installed, updated, total: STGE_REGEX_PRESETS.length };
}

export async function setRegexPresetsEnabled(enabled) {
    const api = await loadNativeRegexApi();
    if (!api) return false;
    const scripts = [...api.getGlobal()];
    let changed = false;
    for (const script of scripts) {
        if (script?.id && String(script.id).startsWith(STGE_REGEX_ID_PREFIX)) {
            const wantDisabled = !enabled;
            if (Boolean(script.disabled) !== wantDisabled) {
                script.disabled = wantDisabled;
                changed = true;
            }
        }
    }
    if (changed) await api.saveGlobal(scripts);
    return changed;
}
