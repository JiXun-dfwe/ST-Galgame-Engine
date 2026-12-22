import {
    EXTENSION_NAME,
    SNAPSHOT_KEY,
    DEFAULT_SETTINGS,
    ensureDefaultsInPlace,
    getScopedVoiceBindings,
    getScopedMetaWhisperPools,
} from './core/constants.js';
import { parseScriptWithErrors, parseGalDataCues, StreamingCueScanner } from './core/script-parser.js';
import { resolveScopedCustomDirectives } from './core/directive-registry.js';
import { PromptInjector } from './core/prompt-injector.js';
import {
    computeSnapshotFromCues,
    createEmptySnapshot,
    readMessageSnapshot,
    findNearestSnapshot,
    saveMessageSnapshot,
} from './core/state-snapshot.js';
import { getScopedStoryGraph, isStoryGraphActive } from './core/story-graph.js';
import { TavernBridge } from './core/tavern-bridge.js';
import { ensureRegexPresetsInstalled, setRegexPresetsEnabled } from './core/regex-manager.js';
import { attachTimelinesBridge } from './core/timelines-bridge.js';
import { createMetaBehaviorTracker, createMetaEffectsController, pickMetaWhisperLine } from './core/meta-effects.js';
import { LOCAL_KEYS_VAR, PENDING_LOCKS_VAR, registerPendingLock as registerLockEntry, pruneUnlockedLocks, serializePendingLocks, parseLocalKeys } from './core/lock-system.js';
import { TIMER_EXPIRED_VAR, getExpiredTimerTarget, recordExpiredTimer, serializeExpiredTimers } from './core/timer-system.js';
import { initBranchTreeModal, openBranchTreeModal, isBranchTreeModalOpen, refreshStoryGraphEditor } from './ui/branch-tree-modal.js';
import { generateWithReference } from './workbench/image-api-adapter.js';
import { StageRenderer } from './engine/stage-renderer.js';
import { DialoguePlayer } from './engine/dialogue-player.js';
import { StreamingPlayer } from './engine/streaming-player.js';
import { FloorController } from './engine/floor-controller.js';
import { TakeoverPrefetcher } from './engine/takeover-prefetcher.js';
import { AudioManager } from './engine/audio-manager.js';
import { TtsRouter } from './engine/tts-router.js';
import { CgOrchestrator } from './workbench/cg-orchestrator.js';
import { createSpriteWorkbench } from './workbench/sprite-workbench.js';
import { createPictureSearchDrawer } from './workbench/picture-search-drawer.js';
import { setProxyBaseUrl } from './core/proxy-config.js';
import { startProxyHotSync, applyStgePatchToSettings } from './core/proxy-sync.js';
import { createFloorControls } from './ui/floor-controls.js';
import { createDirectiveConsole } from './ui/directive-console.js';
import { createFloorProgressStore } from './core/floor-progress-store.js';
import { scrollMessageIntoChat } from './core/utils.js';
import { createSingleFloorView } from './ui/single-floor-view.js';
import { getStContext as getContext, getExtensionStore, saveExtensionSettings } from './core/st-context.js';

function getSettings() {
    const store = getExtensionStore();
    if (!store || typeof store !== 'object') return structuredClone(DEFAULT_SETTINGS);
    if (!store[EXTENSION_NAME] || typeof store[EXTENSION_NAME] !== 'object' || Array.isArray(store[EXTENSION_NAME])) {
        store[EXTENSION_NAME] = structuredClone(DEFAULT_SETTINGS);
    } else {
        ensureDefaultsInPlace(store[EXTENSION_NAME], DEFAULT_SETTINGS);
    }
    return store[EXTENSION_NAME];
}

function saveSettings() {
    saveExtensionSettings();
}

const { saveFloorProgress, getSavedFloorProgress, clearSavedFloorProgress } = createFloorProgressStore({ getContext });

const runtime = {
    tavernBridge: null,
    metaTracker: null,
    metaEffects: null,
    stageRenderer: null,
    audioManager: null,
    ttsRouter: null,
    cgOrchestrator: null,
    dialoguePlayer: null,
    streamingPlayer: null,
    promptInjector: null,
    floorControls: null,
    spriteWorkbench: null,
    directiveConsole: null,
    streamScanner: new StreamingCueScanner(),
    handoffMap: new Map(),
    workbenchMounted: false,
    resourceEditors: null,
    workbenchState: {
        refImageDataUrl: null,
        results: new Map(),
        lastActorKey: null,
    },
    isUserGenerating: false,
    pendingChoiceBadgeText: '',
    isGenerationBadgeActive: false,
    latestFloorAtEnd: false,
};

function formatChoiceSubmittingText(label) {
    const clean = String(label || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '正在生成回复…';
    const clipped = clean.length > 14 ? `${clean.slice(0, 14)}…` : clean;
    return `已选：${clipped} · 正在生成…`;
}

function showGenerationWaitBadge(customText = '') {
    const s = getSettings();
    if (!s?.enabled) return;
    const text = String(customText || runtime.pendingChoiceBadgeText || '等待 AI 回复…').trim();
    runtime.isGenerationBadgeActive = true;
    runtime.stageRenderer?.setPrefetchBadge?.('loading', text);
}

function clearGenerationWaitBadge() {
    runtime.pendingChoiceBadgeText = '';
    if (!runtime.isGenerationBadgeActive) return;
    runtime.isGenerationBadgeActive = false;
    if (!runtime.takeoverPrefetcher?.isQuietRunning?.()) {
        runtime.stageRenderer?.setPrefetchBadge?.('hidden');
    }
}

function syncFloorEndBar() {
    const s = getSettings();
    const modeActive = Boolean(s?.enabled && (s?.immersiveMode || s?.aiTakeoverMode));
    const choiceVisible = Boolean(runtime.stageRenderer?.isChoiceVisible?.());
    const activeView = window.STGalgameEngine?.getActiveViewFloor?.();
    const isViewingLatest = activeView === null || activeView === undefined
        ? true
        : Boolean(window.STGalgameEngine?.isLatestFloor?.(activeView));
    const shouldShow = modeActive
        && !runtime.isUserGenerating
        && !choiceVisible
        && runtime.latestFloorAtEnd
        && isViewingLatest;
    runtime.stageRenderer?.setFloorEndBarVisible?.(shouldShow);
}

function parseMessageAt(messageIndex) {
    const ctx = getContext();
    const msg = ctx.chat?.[messageIndex];
    if (!msg || msg.is_user) return null;
    const s = getSettings();
    return parseScriptWithErrors(msg.mes || '', {
        defaultSpeaker: msg.name || ctx.name2 || '',
        preSanitizePatterns: s.preSanitizePatterns,
        statusDrawerPatterns: s.statusDrawerPatterns,
        customDirectives: resolveScopedCustomDirectives(s, ctx),
        seedPrefix: String(msg.send_date || messageIndex),
    });
}

function resolveSnapshotUpTo(chat, upToIndex) {
    if (!Array.isArray(chat) || chat.length === 0 || upToIndex < 0) return createEmptySnapshot();
    const end = Math.min(upToIndex, chat.length - 1);
    let baseIdx = -1;
    let snap = null;
    for (let i = end; i >= 0; i--) {
        const found = readMessageSnapshot(chat, i);
        if (found) {
            baseIdx = i;
            snap = found;
            break;
        }
    }
    if (!snap) snap = createEmptySnapshot();
    const storyGraph = getScopedStoryGraph(getSettings(), getContext());
    const activeGraph = isStoryGraphActive(storyGraph) ? storyGraph : null;
    for (let i = baseIdx + 1; i <= end; i++) {
        const msg = chat[i];
        if (!msg || msg.is_user) continue;
        const parsed = parseMessageAt(i);
        if (parsed?.cues?.length) {
            snap = computeSnapshotFromCues(snap, parsed.cues, { storyGraph: activeGraph });
        }
        const rawMeta = msg.extra?.[SNAPSHOT_KEY];
        if (rawMeta && typeof rawMeta === 'object') {
            if (rawMeta.selectedChoice && !snap.selectedChoice) snap.selectedChoice = rawMeta.selectedChoice;
            if (rawMeta.ending && !snap.ending) snap.ending = { ...rawMeta.ending };
        }
    }
    return snap;
}

async function enhanceMessageFloor(messageIndex, { persistSnapshot = false } = {}) {
    const ctx = getContext();
    const chat = ctx.chat || [];
    const msg = chat[messageIndex];
    if (!msg || msg.is_user) return;

    const mesEl = document.querySelector(`#chat .mes[mesid="${messageIndex}"]`);
    if (mesEl) runtime.floorControls?.injectMessageButtons(mesEl, messageIndex);

    const s = getSettings();
    if (!s.enabled) return;

    const parsed = parseMessageAt(messageIndex);
    if (!parsed) return;
    runtime.dialoguePlayer?.setParseErrors?.(messageIndex, parsed.errors || []);

    let latestAiIdx = -1;
    for (let i = chat.length - 1; i >= 0; i--) {
        if (!chat[i]?.is_user) { latestAiIdx = i; break; }
    }
    if (persistSnapshot || messageIndex === latestAiIdx) {
        runtime.tavernBridge?.preloadExpressionsForCues?.(parsed.cues);
        for (const cue of parsed.cues || []) {
            if (cue.type === 'bgm' || cue.type === 'amb' || cue.type === 'sfx' || cue.type === 'sfx_loop') {
                runtime.audioManager?.prefetchAudio?.(cue.type, cue.tag);
            }
        }
    }

    if (persistSnapshot) {
        const prevSnap = resolveSnapshotUpTo(chat, messageIndex - 1);
        const storyGraph = getScopedStoryGraph(s, ctx);
        const computed = computeSnapshotFromCues(prevSnap, parsed.cues, {
            storyGraph: isStoryGraphActive(storyGraph) ? storyGraph : null,
        });
        await saveMessageSnapshot(ctx, messageIndex, computed);
    }
}

function registerSlashCommands() {
    const ctx = getContext();
    const reg = ctx.registerSlashCommand;
    if (typeof reg !== 'function') return;

    reg('galgame', (_, arg) => {
        const cmd = String(arg || '').trim().toLowerCase();
        if (cmd === 'workbench') { runtime.spriteWorkbench?.openWorkbench(); return ''; }
        if (cmd === 'debug') { runtime.directiveConsole?.toggleDebugMode(); return ''; }
        if (cmd === 'directives' || cmd === 'dir') { runtime.spriteWorkbench?.openWorkbench('directives'); return ''; }
        if (cmd === 'pure') { runtime.stageRenderer?.togglePureView(); return ''; }
        const s = getSettings();
        s.enabled = cmd === 'on' ? true : (cmd === 'off' ? false : !s.enabled);
        saveSettings();
        runtime.stageRenderer?.syncNativeVisibility();
        if (s.autoSyncRegexPresets) setRegexPresetsEnabled(s.enabled);
        const chk = document.getElementById('stge-set-enabled');
        if (chk) chk.checked = s.enabled;
        return '';
    }, [], '切换视觉小说增强（参数: on / off / pure / workbench / debug / directives）', true, true);

    reg('gal-bg', async (_, arg) => {
        const [tag, trans] = String(arg || '').split('|').map(s => s.trim());
        if (tag) await runtime.stageRenderer?.setBackground(tag, trans || 'crossfade');
        return '';
    }, [], '切换原生背景：/gal-bg <tag> | <transition?>', true, true);

    reg('gal-cg', (_, arg) => {
        const cmd = String(arg || '').trim().toLowerCase();
        if (!cmd || /^(off|hide|close|none|clear|exit|关闭|退出)$/.test(cmd)) {
            runtime.stageRenderer?.hideCg();
        }
        return '';
    }, [], '退出当前剧情 CG：/gal-cg off', true, true);

    reg('gal-bgm', (_, arg) => {
        runtime.audioManager?.unlock();
        runtime.audioManager?.playBgm(String(arg || '').trim());
        return '';
    }, [], '切换 BGM（stop 静音）：/gal-bgm <tag>', true, true);

    reg('gal-amb', (_, arg) => {
        runtime.audioManager?.unlock();
        runtime.audioManager?.playAmbience(String(arg || '').trim());
        return '';
    }, [], '切换环境音：/gal-amb <tag>', true, true);

    reg('gal-sfx', (_, arg) => {
        runtime.audioManager?.unlock();
        runtime.audioManager?.playSfx(String(arg || '').trim());
        return '';
    }, [], '触发单次音效：/gal-sfx <tag>', true, true);

    reg('gal-costume', async (_, arg) => {
        const [charName, folder] = String(arg || '').split('|').map(s => s.trim());
        if (charName) await runtime.tavernBridge?.setCostumeOverride(charName, folder || null);
        return '';
    }, [], '切换角色服装立绘子目录：/gal-costume <角色名> | <子目录>', true, true);
}

function bindLifecycleEvents() {
    const ctx = getContext();
    const { eventSource, event_types } = ctx;
    if (!eventSource || !event_types) return;

    eventSource.on(event_types.GENERATION_STARTED, (type, _opts, dryRun) => {
        if (type === 'quiet' || dryRun || runtime.takeoverPrefetcher?.isQuietRunning?.()) return;
        runtime.isUserGenerating = true;
        runtime.latestFloorAtEnd = false;
        syncFloorEndBar();
        runtime.takeoverPrefetcher?.invalidate('user_generation_started', { keepBadge: true });
        showGenerationWaitBadge();
        window.STGalgameEngine?.setActiveViewFloor?.(null, { waitFrame: false });
        const curSettings = getSettings();
        const curCtx = getContext();
        runtime.streamScanner.configure({
            preSanitizePatterns: curSettings.preSanitizePatterns,
            statusDrawerPatterns: curSettings.statusDrawerPatterns,
            customDirectives: resolveScopedCustomDirectives(curSettings, curCtx),
            seedPrefix: `stream_${(curCtx?.chat || []).length}`,
        });
        runtime.streamScanner.reset();
        runtime.streamingPlayer?.teardown();
    });

    const syncStreamingHandoff = (fallbackIdx = null) => {
        if (!runtime.streamingPlayer?.active) return;
        const targetId = fallbackIdx !== null && fallbackIdx !== undefined
            ? Number(fallbackIdx)
            : runtime.streamingPlayer.mesId;
        if (targetId === null || targetId === undefined || Number.isNaN(targetId)) return;
        runtime.streamingPlayer.mesId = targetId;
        const handoff = runtime.streamingPlayer.getHandoffState();
        if (handoff) runtime.handoffMap.set(targetId, handoff);
    };

    if (event_types.STREAM_TOKEN_RECEIVED) {
        eventSource.on(event_types.STREAM_TOKEN_RECEIVED, (fullText) => {
            if (!getSettings().enabled) return;
            if (runtime.takeoverPrefetcher?.isQuietRunning?.()) return;
            const textStr = typeof fullText === 'string' ? fullText : '';
            const scan = runtime.streamScanner.feed(textStr);
            if (!scan.inGalData) return;

            if (!runtime.streamingPlayer.active) {
                runtime.streamingPlayer.start(null);
            }
            if (!runtime.streamingPlayer.rootEl?.isConnected) {
                runtime.streamingPlayer.attachToLatestFloor();
            }

            if (scan.newCues.length > 0) {
                const curSettings = getSettings();
                runtime.tavernBridge?.preloadExpressionsForCues?.(scan.newCues);
                const ttsGenMode = curSettings.tts?.generationMode
                    || (curSettings.tts?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
                for (const cue of scan.newCues) {
                    if (cue.type === 'cg') runtime.cgOrchestrator?.onStreamingCgCue(cue);
                    if (cue.type === 'bgm' || cue.type === 'amb' || cue.type === 'sfx' || cue.type === 'sfx_loop') {
                        runtime.audioManager?.prefetchAudio?.(cue.type, cue.tag);
                    }
                    if (curSettings.tts?.enabled && ttsGenMode === 'stream_preload' && cue.blocking && cue.text) {
                        if (cue.type === 'dialogue' || cue.type === 'thought' || cue.type === 'narration') {
                            runtime.ttsRouter?.preload(cue);
                        }
                    }
                }
                if (scan.newCues.some(c => c?.blocking)) clearGenerationWaitBadge();
                runtime.streamingPlayer.appendCues(scan.newCues);
            }

            if (scan.closed) {
                runtime.streamingPlayer.finish();
            }
            syncStreamingHandoff();
        });
    }

    if (event_types.CHARACTER_MESSAGE_RENDERED) {
        eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, async (messageIndex) => {
            const idx = typeof messageIndex === 'number' ? messageIndex : (getContext().chat?.length || 1) - 1;
            const mesEl = document.querySelector(`#chat .mes[mesid="${idx}"]`);
            if (mesEl) runtime.floorControls?.injectMessageButtons(mesEl, idx);
            if (!getSettings().enabled) return;
            const isLatest = idx === (getContext().chat?.length || 1) - 1;
            await enhanceMessageFloor(idx, { persistSnapshot: false });
            if (isLatest) {
                window.STGalgameEngine?.syncSingleFloorView?.();
                runtime.tavernBridge?.reapplyHiddenSprites?.();
                setTimeout(() => {
                    if (/<vn_script>/i.test(getContext().chat?.[idx]?.mes || '')) {
                        runtime.dialoguePlayer?.reassertCurrentExpression(idx);
                    } else {
                        runtime.tavernBridge?.reapplyHiddenSprites?.();
                    }
                }, 350);
            }
        });
    }

    eventSource.on(event_types.MESSAGE_RECEIVED, async (messageIndex) => {
        const idx = typeof messageIndex === 'number' ? messageIndex : (getContext().chat?.length || 1) - 1;
        if (runtime.streamingPlayer?.active) {
            runtime.streamingPlayer.finish();
            syncStreamingHandoff(idx);
            // If steady-state iframe already replaced the DOM before MESSAGE_RECEIVED, clean up stale streaming state
            if (!runtime.streamingPlayer.rootEl?.isConnected) {
                runtime.streamingPlayer.teardown();
            }
        }
        runtime.isUserGenerating = false;
        runtime.latestFloorAtEnd = false;
        clearGenerationWaitBadge();
        syncFloorEndBar();
        await window.STGalgameEngine?.setActiveViewFloor?.(idx, { waitFrame: false });
        clearSavedFloorProgress(idx);
        runtime.dialoguePlayer?.setActiveFloor(idx);
        await enhanceMessageFloor(idx, { persistSnapshot: true });
        runtime.takeoverPrefetcher?.scheduleForFloor(idx);
    });

    const onGenerationDoneOrStopped = () => {
        if (runtime.takeoverPrefetcher?.isQuietRunning?.()) return;
        runtime.isUserGenerating = false;
        clearGenerationWaitBadge();
        syncFloorEndBar();
    };
    if (event_types.GENERATION_ENDED) eventSource.on(event_types.GENERATION_ENDED, onGenerationDoneOrStopped);
    if (event_types.GENERATION_STOPPED) eventSource.on(event_types.GENERATION_STOPPED, onGenerationDoneOrStopped);

    const onMessageRewind = async (messageIndex) => {
        if (!getSettings().enabled) return;
        const chat = getContext().chat || [];
        const idx = typeof messageIndex === 'number' ? messageIndex : chat.length - 1;
        if (idx < 0 || idx >= chat.length) return;
        runtime.dialoguePlayer?.clearFloorErrors?.(idx, { keepParse: false });
        runtime.tavernBridge?.clearExecutedMarks?.(idx);
        clearSavedFloorProgress(idx);
        runtime.dialoguePlayer?.abortPlayback();
        runtime.cgOrchestrator?.abortAll();
        runtime.takeoverPrefetcher?.invalidate('rewind');
        runtime.metaTracker?.recordBranchJump?.();
        runtime.metaEffects?.resetAll?.();
        const prevSnap = resolveSnapshotUpTo(chat, idx - 1);
        await runtime.stageRenderer.restoreFromSnapshot(prevSnap, { mesId: idx > 0 ? idx - 1 : null });
        runtime.audioManager.restoreFromSnapshot(prevSnap);
        runtime.tavernBridge.clearAppliedExpressionCache();
        await runtime.tavernBridge.restoreSpritesFromSnapshot(prevSnap, { force: true });
        await enhanceMessageFloor(idx, { persistSnapshot: true });
    };

    if (event_types.MESSAGE_SWIPED) {
        eventSource.on(event_types.MESSAGE_SWIPED, (messageIndex) => {
            const idx = typeof messageIndex === 'number' ? messageIndex : (getContext().chat?.length || 1) - 1;
            window.STGalgameEngine?.setActiveViewFloor?.(idx, { waitFrame: false });
            clearSavedFloorProgress(idx);
            runtime.metaTracker?.recordSwipe?.();
            runtime.metaEffects?.resetAll?.();
            runtime.tavernBridge?.clearExecutedMarks?.(idx);
            return onMessageRewind(idx);
        });
    }
    const onMessageEdited = async (messageIndex) => {
        if (!getSettings().enabled) return;
        const chat = getContext().chat || [];
        const idx = typeof messageIndex === 'number' ? messageIndex : chat.length - 1;
        if (idx < 0 || idx >= chat.length) return;
        runtime.metaTracker?.recordMessageEdited?.({ isUser: Boolean(chat[idx]?.is_user) });
        runtime.dialoguePlayer?.clearFloorErrors?.(idx, { keepParse: false });
        runtime.dialoguePlayer?.abortPlayback();
        runtime.cgOrchestrator?.abortAll();
        const prevSnap = resolveSnapshotUpTo(chat, idx - 1);
        const parsed = parseMessageAt(idx);
        const cues = parsed?.cues || [];
        const blockingIndices = [];
        for (let k = 0; k < cues.length; k++) {
            if (cues[k]?.blocking) blockingIndices.push(k);
        }
        const savedBIdx = getSavedFloorProgress(idx);
        let targetSnap = prevSnap;
        if (blockingIndices.length > 0) {
            const targetBIdx = (savedBIdx !== null && savedBIdx >= 0)
                ? Math.min(savedBIdx, blockingIndices.length - 1)
                : 0;
            const targetCueIdx = blockingIndices[targetBIdx];
            saveFloorProgress(idx, targetBIdx);
            targetSnap = computeSnapshotFromCues(prevSnap, cues.slice(0, targetCueIdx + 1));
        } else {
            clearSavedFloorProgress(idx);
        }
        await runtime.stageRenderer.restoreFromSnapshot(targetSnap, { instantBg: true, mesId: idx });
        runtime.audioManager.restoreFromSnapshot(targetSnap);
        runtime.tavernBridge.clearAppliedExpressionCache();
        await runtime.tavernBridge.restoreSpritesFromSnapshot(targetSnap, { force: true });
        await enhanceMessageFloor(idx, { persistSnapshot: true });
    };

    if (event_types.MESSAGE_EDITED) eventSource.on(event_types.MESSAGE_EDITED, onMessageEdited);
    if (event_types.MESSAGE_DELETED) eventSource.on(event_types.MESSAGE_DELETED, () => runtime.metaTracker?.recordMessageDeleted?.({ count: 1 }));

    if (event_types.MESSAGE_SENT) {
        eventSource.on(event_types.MESSAGE_SENT, () => {
            runtime.takeoverPrefetcher?.invalidate('user_message_sent', { keepBadge: Boolean(runtime.isGenerationBadgeActive || runtime.pendingChoiceBadgeText) });
            runtime.metaTracker?.recordUserMessage?.();
            if (document.body?.classList?.contains('stge-immersive-input-open')) {
                runtime.stageRenderer?.toggleImmersiveInput?.(false);
            }
            runtime.latestFloorAtEnd = false;
            syncFloorEndBar();
        });
    }
    if (event_types.CHAT_CHANGED) {
        let chatChangeToken = 0;
        let chatChangeTimers = [];
        const clearChatChangeTimers = () => { for (const id of chatChangeTimers) clearTimeout(id); chatChangeTimers = []; };
        eventSource.on(event_types.CHAT_CHANGED, async () => {
            const myToken = ++chatChangeToken;
            clearChatChangeTimers();
            runtime.isUserGenerating = false;
            runtime.latestFloorAtEnd = false;
            clearGenerationWaitBadge();
            syncFloorEndBar();
            runtime.takeoverPrefetcher?.invalidate('chat_changed');
            runtime.metaEffects?.resetAll?.();
            runtime.metaTracker?.reset?.();
            const ctxNow = getContext();
            const curCharName = String(ctxNow?.characters?.[ctxNow?.characterId]?.name || ctxNow?.name2 || '').trim();
            if (curCharName) runtime.metaTracker?.recordChatSwitch?.({ charName: curCharName });
            runtime.dialoguePlayer?.abortPlayback();
            runtime.dialoguePlayer?.clearAllFloorErrors?.();
            runtime.cgOrchestrator?.abortAll();
            runtime.stageRenderer?.resetBackgroundCache?.();
            runtime.tavernBridge?.invalidateSpriteCache();
            runtime.tavernBridge?.clearAppliedExpressionCache();
            if (getSettings().enabled) {
                runtime.tavernBridge?.hideAllSpritesImmediate?.();
            } else {
                runtime.tavernBridge?.clearHiddenSprites?.();
            }
            chatChangeTimers.push(setTimeout(() => { if (myToken === chatChangeToken) runtime.floorControls?.injectButtonsForAllRenderedMessages(); }, 120));
            window.STGalgameEngine?.setActiveViewFloor?.(null, { waitFrame: false });
            chatChangeTimers.push(setTimeout(() => { if (myToken === chatChangeToken) window.STGalgameEngine?.syncSingleFloorView?.(); }, 140));

            if (!getSettings().enabled) return;
            const chat = getContext().chat || [];
            let latestAiIdx = -1;
            for (let i = chat.length - 1; i >= 0; i--) {
                if (!chat[i]?.is_user) { latestAiIdx = i; break; }
            }
            const hasVnScript = latestAiIdx >= 0 && /<vn_script>/i.test(chat[latestAiIdx]?.mes || '');
            const snapIdx = hasVnScript ? latestAiIdx - 1 : chat.length - 1;
            const snap = snapIdx >= 0 ? resolveSnapshotUpTo(chat, snapIdx) : null;
            runtime.audioManager.restoreFromSnapshot(snap);
            await Promise.all([
                runtime.stageRenderer.restoreFromSnapshot(snap, { instantBg: true, mesId: snapIdx >= 0 ? snapIdx : null }),
                runtime.tavernBridge.restoreSpritesFromSnapshot(snap, { force: true }),
            ]);
            if (myToken !== chatChangeToken) return;
            // Guard against SillyTavern's async chat background loader overwriting #bg1 after CHAT_CHANGED
            chatChangeTimers.push(setTimeout(() => {
                if (myToken !== chatChangeToken || !getSettings().enabled) return;
                const sr = runtime.stageRenderer;
                if (sr?.currentBgTag && sr?.currentBgUrl) {
                    const bg1 = document.getElementById('bg1');
                    if (bg1 && !String(bg1.style.backgroundImage || '').includes(sr.currentBgUrl)) {
                        sr.setBackground(sr.currentBgTag, 'crossfade', { skipCutscene: true, force: true, instant: true });
                    }
                }
            }, 280));
        });
    }

    if (event_types.MORE_MESSAGES_LOADED) {
        eventSource.on(event_types.MORE_MESSAGES_LOADED, () => {
            runtime.floorControls?.injectButtonsForAllRenderedMessages();
            window.STGalgameEngine?.syncSingleFloorView?.();
        });
    }

    const chatEl = document.getElementById('chat');
    if (chatEl && typeof MutationObserver === 'function' && !runtime._chatObserver) {
        runtime._chatObserver = new MutationObserver((mutations) => {
            for (const mut of mutations) {
                for (const node of mut.addedNodes) {
                    if (node.nodeType !== Node.ELEMENT_NODE) continue;
                    if (node.matches?.('.mes[mesid]')) {
                        const idx = Number(node.getAttribute('mesid'));
                        if (!Number.isNaN(idx)) runtime.floorControls?.injectMessageButtons(node, idx);
                    }
                }
            }
        });
        runtime._chatObserver.observe(chatEl, { childList: true, subtree: false });
    }
}

function initExtension() {
    if (window.STGalgameEngine) return;
    setProxyBaseUrl(getSettings().proxyBaseUrl || '');

    runtime.tavernBridge = new TavernBridge({ getContext });
    runtime.stageRenderer = new StageRenderer({
        tavernBridge: runtime.tavernBridge,
        getSettings,
        onSaveSettings: saveSettings,
    });
    runtime.audioManager = new AudioManager({ getSettings, getContext });
    runtime.ttsRouter = new TtsRouter({
        getContext,
        getSettings,
        saveSettings,
        tavernBridge: runtime.tavernBridge,
        audioManager: runtime.audioManager,
    });
    runtime.cgOrchestrator = new CgOrchestrator({
        getContext,
        getSettings,
        onSaveSettings: saveSettings,
        tavernBridge: runtime.tavernBridge,
        stageRenderer: runtime.stageRenderer,
    });
    runtime.stageRenderer.resolveCgUrl = (cgCue, mesId = null) => runtime.cgOrchestrator?.resolveCachedCgUrl(cgCue, { mesId });
    runtime.stageRenderer.onFloorEndContinue = () => {
        const s = getSettings();
        if (!s?.enabled) return;
        const latestIdx = getLatestAiMesId();
        if (s.aiTakeoverMode && latestIdx !== null && window.STGalgameEngine?.advanceToNextFloor?.(latestIdx)) {
            return;
        }
        runtime.pendingChoiceBadgeText = '正在推进剧情…';
        showGenerationWaitBadge('正在推进剧情…');
        runtime.tavernBridge?.submitChoiceText('[继续推进剧情]', 'auto');
    };
    runtime.metaTracker = createMetaBehaviorTracker();
    runtime.metaTracker.attach(document);
    runtime.metaEffects = createMetaEffectsController({
        getSettings,
        getCustomWhisperPools: () => getScopedMetaWhisperPools(getSettings(), getContext()),
        tracker: runtime.metaTracker,
    });
    const reloadInfo = runtime.metaTracker.detectReloadOnBoot();
    if (reloadInfo?.reloaded) {
        setTimeout(() => {
            const sNow = getSettings();
            if (!sNow?.enabled || !sNow?.enabledDirectives?.meta_sense) return;
            const key = reloadInfo.count >= 2 ? 'reloadRepeat' : 'reload1';
            const msg = pickMetaWhisperLine(key, {
                customPools: getScopedMetaWhisperPools(sNow, getContext()),
                count: reloadInfo.count,
            });
            runtime.metaEffects?.showToastWhisper?.({ text: msg });
        }, 1200);
    }
    runtime.dialoguePlayer = new DialoguePlayer({
        metaEffects: runtime.metaEffects,
        stageRenderer: runtime.stageRenderer,
        audioManager: runtime.audioManager,
        ttsRouter: runtime.ttsRouter,
        tavernBridge: runtime.tavernBridge,
        cgOrchestrator: runtime.cgOrchestrator,
        getSettings,
        onBranchSelected: (mesId, info) => runtime.takeoverPrefetcher?.scheduleForBranch(mesId, info),
        isBranchTreeModalOpen,
        onStoryGraphChanged: refreshStoryGraphEditor,
    });
    runtime.takeoverPrefetcher = new TakeoverPrefetcher({
        getContext,
        getSettings,
        tavernBridge: runtime.tavernBridge,
        stageRenderer: runtime.stageRenderer,
        audioManager: runtime.audioManager,
        ttsRouter: runtime.ttsRouter,
        cgOrchestrator: runtime.cgOrchestrator,
        onCommitFloor: async (newIdx, { autoOn = false, skipOn = false } = {}) => {
            clearSavedFloorProgress(newIdx);
            await window.STGalgameEngine?.setActiveViewFloor?.(newIdx, { waitFrame: true });
            runtime.dialoguePlayer?.setActiveFloor(newIdx);
            await enhanceMessageFloor(newIdx, { persistSnapshot: true });
            const nextEl = document.querySelector(`#chat .mes[mesid="${newIdx}"]`);
            if (nextEl) {
                scrollMessageIntoChat(nextEl);
                if (autoOn || skipOn) {
                    runtime.dialoguePlayer?.sendCommandToMessage(nextEl, 'replay', { autoOn: Boolean(autoOn), skipOn: Boolean(skipOn) });
                }
            }
            runtime.takeoverPrefetcher?.scheduleForFloor(newIdx);
        },
    });
    runtime.spriteWorkbench = createSpriteWorkbench({ getSettings, saveSettings, runtime });
    runtime.pictureSearchDrawer = createPictureSearchDrawer({ getSettings, saveSettings, runtime });
    runtime.directiveConsole = createDirectiveConsole({
        getSettings,
        runtime,
        getContext,
        restoreSnapshot: async (targetSnap, mesId) => {
            runtime.audioManager?.restoreFromSnapshot(targetSnap);
            await Promise.all([
                runtime.stageRenderer?.restoreFromSnapshot(targetSnap, { instantBg: true, mesId }),
                runtime.tavernBridge?.restoreSpritesFromSnapshot(targetSnap, { force: false }),
            ]);
        },
        openDirectivesTab: () => runtime.spriteWorkbench?.openWorkbench('directives'),
    });
    runtime.floorControls = createFloorControls({
        getContext,
        getSettings,
        saveSettings,
        parseMessageAt,
        runtime,
        openWorkbench: () => runtime.spriteWorkbench.openWorkbench(),
        resetMetaEffects: () => runtime.metaEffects?.resetAll?.(),
        handleMetaEscape: (e) => runtime.metaEffects?.handleEscapeKey?.(e),
        resolveVarValue: (rawPath, mesId = null, { includeCurrentFloor = true } = {}) => {
            const clean = String(rawPath || '').trim();
            if (!clean) return undefined;
            const ctx = getContext();
            if (/^local:/i.test(clean)) return ctx?.variables?.local?.get?.(clean.replace(/^local:/i, '').trim());
            if (/^global:/i.test(clean)) return ctx?.variables?.global?.get?.(clean.replace(/^global:/i, '').trim());
            const hasMesId = mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId));
            const targetMesId = hasMesId ? (includeCurrentFloor ? Number(mesId) : Number(mesId) - 1) : null;
            if (targetMesId === null || targetMesId >= 0) {
                const mvuCtx = runtime.tavernBridge?.readMvuData?.(targetMesId) || null;
                if (mvuCtx?.data?.stat_data) {
                    const parts = clean.split('.').map(p => p.trim()).filter(Boolean);
                    let cur = mvuCtx.data.stat_data;
                    for (const p of parts) {
                        if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, p)) cur = cur[p];
                        else { cur = undefined; break; }
                    }
                    if (cur !== undefined) return (Array.isArray(cur) && cur.length >= 1) ? cur[0] : cur;
                }
            }
            return undefined;
        },
        getExpiredTimerTarget: (choiceId) => {
            const ctx = getContext();
            return getExpiredTimerTarget(ctx?.variables?.local?.get?.(TIMER_EXPIRED_VAR), choiceId);
        },
        markTimerExpired: (choiceId, timeoutTarget) => {
            const ctx = getContext();
            const localApi = ctx?.variables?.local;
            if (!localApi || !choiceId) return;
            const raw = localApi.get?.(TIMER_EXPIRED_VAR);
            const serialized = serializeExpiredTimers(recordExpiredTimer(raw, choiceId, timeoutTarget));
            if (serialized !== String(raw ?? '').trim()) {
                localApi.set?.(TIMER_EXPIRED_VAR, serialized);
                ctx?.saveChatConditional?.();
            }
        },
        getLocalKeys: () => {
            const ctx = getContext();
            return parseLocalKeys(ctx?.variables?.local?.get?.(LOCAL_KEYS_VAR));
        },
        registerPendingLock: ({ key, desc, mesId = null } = {}) => {
            const ctx = getContext();
            const localApi = ctx?.variables?.local;
            if (!localApi || !key) return;
            const localKeys = parseLocalKeys(localApi.get?.(LOCAL_KEYS_VAR));
            const rawPending = localApi.get?.(PENDING_LOCKS_VAR);
            const next = pruneUnlockedLocks(registerLockEntry(rawPending, { key, desc, mesId }), localKeys);
            const serialized = serializePendingLocks(next);
            if (serialized !== String(rawPending ?? '').trim()) {
                localApi.set?.(PENDING_LOCKS_VAR, serialized);
                ctx?.saveChatConditional?.();
            }
        },
        prunePendingLocks: () => {
            const ctx = getContext();
            const localApi = ctx?.variables?.local;
            if (!localApi) return;
            const rawPending = localApi.get?.(PENDING_LOCKS_VAR);
            if (!rawPending) return;
            const localKeys = parseLocalKeys(localApi.get?.(LOCAL_KEYS_VAR));
            const serialized = serializePendingLocks(pruneUnlockedLocks(rawPending, localKeys));
            if (serialized !== String(rawPending ?? '').trim()) {
                localApi.set?.(PENDING_LOCKS_VAR, serialized);
                ctx?.saveChatConditional?.();
            }
        },
        getMetaSenseHint: () => {
            const s = getSettings();
            if (!s?.enabledDirectives?.meta_sense) return '';
            return runtime.metaTracker?.formatHint?.() || '';
        },
    });
    runtime.streamingPlayer = new StreamingPlayer({
        onCue: (cue, nextSpeakable) => runtime.dialoguePlayer.handleCue(cue, nextSpeakable, runtime.streamingPlayer.mesId),
        onProgress: (mesId, text, hasMore) => runtime.floorControls.updateFloorProgress(mesId, text, hasMore),
        onFloorEndStateChange: (mesId, isEnd) => {
            if (window.STGalgameEngine?.isLatestFloor?.(mesId)) {
                runtime.latestFloorAtEnd = Boolean(isEnd);
                syncFloorEndBar();
            }
        },
        getSettings,
    });
    runtime.dialoguePlayer.setStreamingPlayer(runtime.streamingPlayer);
    runtime.promptInjector = new PromptInjector({
        getContext,
        getSettings,
        tavernBridge: runtime.tavernBridge,
    });
    runtime.promptInjector.attach();

    const initSettings = getSettings();
    if (!initSettings._cgAutoDefaultMigrated) {
        initSettings.cg = initSettings.cg || {};
        initSettings.cg.mode = 'auto';
        initSettings._cgAutoDefaultMigrated = true;
        saveSettings();
    }
    if (initSettings.autoSyncRegexPresets) {
        ensureRegexPresetsInstalled({ enabled: initSettings.enabled }).then(() => {
            setRegexPresetsEnabled(initSettings.enabled);
        });
    }
    runtime.stageRenderer.syncNativeVisibility();
    if (initSettings.enabled) {
        runtime.tavernBridge?.reapplyHiddenSprites?.();
    }
    runtime.floorControls.mountSettingsPanel();
    runtime.directiveConsole.mount();
    registerSlashCommands();
    bindLifecycleEvents();
    setTimeout(() => { runtime.floorControls?.injectButtonsForAllRenderedMessages(); runtime.directiveConsole?.mountToggleButton?.(); runtime.pictureSearchDrawer?.mount?.(); }, 400);

    const restoreFloorSnapshot = async (mesId) => {
        if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
        const targetIdx = Number(mesId);
        runtime.dialoguePlayer?.abortPlayback();
        runtime.cgOrchestrator?.abortAll();
        const snap = resolveSnapshotUpTo(getContext().chat || [], targetIdx);
        runtime.audioManager?.restoreFromSnapshot(snap);
        await Promise.all([
            runtime.stageRenderer?.restoreFromSnapshot(snap, { instantBg: true, mesId: targetIdx }),
            runtime.tavernBridge?.restoreSpritesFromSnapshot(snap, { force: false }),
        ]);
        runtime.dialoguePlayer?.setActiveFloor(targetIdx);
    };

    const { getLatestAiMesId, getActiveViewFloor, setActiveViewFloor, syncSingleFloorView } = createSingleFloorView({
        getContext,
        getSettings,
        restoreFloorSnapshot,
    });

    initBranchTreeModal({
        getContext,
        getSettings,
        saveSettings: saveExtensionSettings,
        tavernBridge: runtime.tavernBridge,
        getActiveFloor: () => {
            const s = getSettings();
            const viewFloor = getActiveViewFloor();
            if ((s?.singleFloorMode || s?.immersiveMode) && Number.isInteger(viewFloor) && viewFloor >= 0) return viewFloor;
            const dpFloor = runtime.dialoguePlayer?.activeMesId;
            if (Number.isInteger(dpFloor) && dpFloor >= 0) return dpFloor;
            if (Number.isInteger(viewFloor) && viewFloor >= 0) return viewFloor;
            return -1;
        },
        onJumpFloor: (mesId) => setActiveViewFloor(mesId, { waitFrame: false }),
    });
    attachTimelinesBridge({
        getContext,
        getSettings,
        restoreFloorSnapshot,
    });

    window.STGalgameEngine = {
        saveFloorProgress,
        getSavedFloorProgress,
        clearSavedFloorProgress,
        openWorkbench: () => runtime.spriteWorkbench.openWorkbench(),
        getSettings,
        togglePureView: () => runtime.stageRenderer.togglePureView(),
        playTypeBlip: (cueType, speaker) => runtime.audioManager?.playTypeBlip(cueType, speaker),
        getCueTextColor: (cueMeta) => {
            const s = getSettings();
            if (!s?.dialogueColorEnabled) return '';
            const cueType = String(cueMeta?.type || '').toLowerCase();
            if (cueType === 'thought') return String(s.thoughtTextColor || '').trim();
            const bindings = getScopedVoiceBindings(s, getContext()) || {};
            const rawSpeaker = String(cueMeta?.speaker || '').trim();
            const lookupKey = rawSpeaker || (cueType === 'narration' ? 'Narrator' : '');
            if (!lookupKey) return '';
            if (bindings[lookupKey]?.textColor) return String(bindings[lookupKey].textColor).trim();
            const lower = lookupKey.toLowerCase();
            for (const [k, v] of Object.entries(bindings)) {
                if (String(k || '').trim().toLowerCase() === lower && v?.textColor) return String(v.textColor).trim();
            }
            return '';
        },
        createFloorController: (adapter) => new FloorController({
            ...adapter,
            canTakeoverContinue: adapter?.canTakeoverContinue || (() => Boolean(getSettings().aiTakeoverMode)),
            onFloorEndStateChange: (isEnd) => {
                adapter?.onFloorEndStateChange?.(isEnd);
                if (!adapter?.isLatestFloor || adapter.isLatestFloor()) {
                    runtime.latestFloorAtEnd = Boolean(isEnd);
                    syncFloorEndBar();
                }
            },
        }),
        parseGalData: (raw) => {
            const s = getSettings();
            return parseGalDataCues(raw, { preSanitizePatterns: s.preSanitizePatterns, statusDrawerPatterns: s.statusDrawerPatterns });
        },
        onFloorCue: (mesId, cue, nextSpeakable) => runtime.dialoguePlayer?.handleCue(cue, nextSpeakable, mesId),
        updateFloorProgress: (mesId, text, hasMore) => runtime.floorControls?.updateFloorProgress(mesId, text, hasMore),
        updateFloorErrors: (mesId, errors) => runtime.floorControls?.updateFloorErrors?.(mesId, errors),
        syncFloorTtsButton: (mesId) => runtime.floorControls?.syncFloorTtsButton?.(mesId),
        getFloorErrors: (mesId) => runtime.dialoguePlayer?.getFloorErrors?.(mesId) || [],
        syncFloorParseErrors: (mesId) => {
            if (!getSettings().enabled) return;
            const parsed = parseMessageAt(Number(mesId));
            if (parsed) runtime.dialoguePlayer?.setParseErrors?.(Number(mesId), parsed.errors || []);
        },
        setActiveFloor: (mesId) => runtime.dialoguePlayer?.setActiveFloor(mesId),
        syncSkipState: (enabled) => runtime.dialoguePlayer?.syncSkipState?.(enabled),
        getActiveViewFloor,
        setActiveViewFloor,
        syncSingleFloorView,
        openBranchTree: openBranchTreeModal,
        setPrefetchBadge: (state, text) => runtime.stageRenderer?.setPrefetchBadge?.(state, text),
        markChoiceSubmitting: (choiceLabel) => {
            runtime.pendingChoiceBadgeText = formatChoiceSubmittingText(choiceLabel);
            runtime.latestFloorAtEnd = false;
            syncFloorEndBar();
            showGenerationWaitBadge(runtime.pendingChoiceBadgeText);
        },
        toggleImmersiveInput: (force = null) => runtime.stageRenderer?.toggleImmersiveInput?.(force),
        syncFloorEndBar,
        setImmersiveMode: (enabled) => {
            const s = getSettings();
            s.immersiveMode = Boolean(enabled);
            saveExtensionSettings();
            const cb = document.getElementById('stge-set-immersive');
            if (cb) cb.checked = s.immersiveMode;
            runtime.stageRenderer?.syncNativeVisibility?.();
        },
        restoreFloorSnapshot,
        resolveSnapshotUpTo: (mesId) => resolveSnapshotUpTo(getContext().chat || [], Number(mesId)),
        restoreFloorToCue: (mesId, cuesSlice) => {
            if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
            const task = (async () => {
                const prevSnap = resolveSnapshotUpTo(getContext().chat || [], Number(mesId) - 1);
                const targetSnap = computeSnapshotFromCues(prevSnap, Array.isArray(cuesSlice) ? cuesSlice : []);
                runtime.audioManager?.restoreFromSnapshot(targetSnap);
                await Promise.all([
                    runtime.stageRenderer?.restoreFromSnapshot(targetSnap, { instantBg: true, mesId }),
                    runtime.tavernBridge?.restoreSpritesFromSnapshot(targetSnap, { force: false }),
                ]);
            })();
            return runtime.dialoguePlayer?.trackRewind?.(task) || task;
        },
        rewindFloorBase: (mesId) => {
            if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
            const task = (async () => {
                const prevSnap = resolveSnapshotUpTo(getContext().chat || [], Number(mesId) - 1);
                runtime.audioManager?.restoreFromSnapshot(prevSnap);
                await Promise.all([
                    runtime.stageRenderer?.restoreFromSnapshot(prevSnap, { instantBg: true, mesId: mesId > 0 ? mesId - 1 : null }),
                    runtime.tavernBridge?.restoreSpritesFromSnapshot(prevSnap, { force: false }),
                ]);
            })();
            return runtime.dialoguePlayer?.trackRewind?.(task) || task;
        },
        isLatestFloor: (mesId) => {
            if (mesId === null || mesId === undefined) return true;
            const chat = getContext().chat || [];
            for (let i = chat.length - 1; i >= 0; i--) {
                if (!chat[i]?.is_user) return i === Number(mesId);
            }
            return true;
        },
        advanceToNextFloor: (mesId, { autoOn = false, skipOn = false } = {}) => {
            if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return false;
            const chat = getContext().chat || [];
            let nextIdx = null;
            let nextMesEl = null;
            for (let i = Number(mesId) + 1; i < chat.length; i++) {
                if (chat[i]?.is_user) continue;
                const candidate = document.querySelector(`#chat .mes[mesid="${i}"]`);
                if (candidate?.querySelector('.mes_text iframe')) {
                    nextIdx = i;
                    nextMesEl = candidate;
                    break;
                }
            }
            if (!nextMesEl || nextIdx === null) {
                return Boolean(runtime.takeoverPrefetcher?.consumeOrWait(mesId, { autoOn, skipOn }));
            }
            clearSavedFloorProgress(nextIdx);
            if (getSettings().singleFloorMode || getSettings().immersiveMode) {
                setActiveViewFloor(nextIdx, { waitFrame: true }).then(() => {
                    scrollMessageIntoChat(nextMesEl);
                    runtime.dialoguePlayer?.setActiveFloor(nextIdx);
                    runtime.dialoguePlayer?.sendCommandToMessage(nextMesEl, 'replay', {
                        autoOn: Boolean(autoOn),
                        skipOn: Boolean(skipOn),
                    });
                });
                return true;
            }
            scrollMessageIntoChat(nextMesEl);
            runtime.dialoguePlayer?.setActiveFloor(nextIdx);
            return Boolean(runtime.dialoguePlayer?.sendCommandToMessage(nextMesEl, 'replay', {
                autoOn: Boolean(autoOn),
                skipOn: Boolean(skipOn),
            }));
        },
        retreatToPrevFloor: (mesId) => {
            if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return false;
            const chat = getContext().chat || [];
            let prevIdx = null;
            let prevMesEl = null;
            for (let i = Number(mesId) - 1; i >= 0; i--) {
                if (chat[i]?.is_user) continue;
                const candidate = document.querySelector(`#chat .mes[mesid="${i}"]`);
                if (candidate?.querySelector('.mes_text iframe')) {
                    prevIdx = i;
                    prevMesEl = candidate;
                    break;
                }
            }
            if (!prevMesEl || prevIdx === null) return false;
            if (getSettings().singleFloorMode || getSettings().immersiveMode) {
                setActiveViewFloor(prevIdx, { waitFrame: true }).then(() => {
                    scrollMessageIntoChat(prevMesEl);
                    runtime.dialoguePlayer?.setActiveFloor(prevIdx);
                    runtime.dialoguePlayer?.sendCommandToMessage(prevMesEl, 'jump_end');
                });
                return true;
            }
            scrollMessageIntoChat(prevMesEl);
            runtime.dialoguePlayer?.setActiveFloor(prevIdx);
            return Boolean(runtime.dialoguePlayer?.sendCommandToMessage(prevMesEl, 'jump_end'));
        },
        consumeHandoff: (mesId) => {
            if (mesId === null || mesId === undefined) return null;
            const key = Number(mesId);
            const state = runtime.handoffMap.get(key) || null;
            if (state) {
                runtime.handoffMap.delete(key);
                if (runtime.streamingPlayer?.active) runtime.streamingPlayer.teardown();
            }
            return state;
        },
        toggleDebugMode: () => runtime.directiveConsole?.toggleDebugMode(),
        enterDebugMode: (prefill) => runtime.directiveConsole?.enterDebugMode(prefill),
        exitDebugMode: (opts) => runtime.directiveConsole?.exitDebugMode(opts),
        openDirectives: () => runtime.spriteWorkbench?.openWorkbench('directives'),
        applyStgePatch: (patch) => {
            const res = applyStgePatchToSettings(getSettings(), patch);
            if (res.changed) {
                saveSettings();
                if (res.storyGraphUpdated) refreshStoryGraphEditor();
            }
            return res;
        },
        runtime,
    };

    startProxyHotSync({
        getSettings,
        saveSettings,
        runtime,
        generateWithReference,
        onApplied: () => {
            const modal = document.getElementById('stge-workbench-modal');
            if (modal && !modal.classList.contains('is-hidden')) {
                runtime.resourceEditors?.load?.(modal);
                runtime.stageManager?.refresh?.(modal);
            }
            refreshStoryGraphEditor();
        },
    });
    syncSingleFloorView();
    console.info('[ST-Galgame-Engine] Native Waifu-Mode Enhancer initialized.');
}

if (typeof window.jQuery === 'function') {
    window.jQuery(() => initExtension());
} else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initExtension);
} else {
    initExtension();
}