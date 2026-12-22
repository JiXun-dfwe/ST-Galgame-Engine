import { getChatScopeInfo } from '../core/constants.js';
import { createAudioPreview } from './editors/audio-preview.js';
import { createScopeHelper } from './editors/scope-helper.js';
import { createBgEditor } from './editors/bg-editor.js';
import { createAudioEditor } from './editors/audio-editor.js';
import { createTtsEditor } from './editors/tts-editor.js';

export function createResourceEditors({
    getSettings,
    saveSettings,
    tavernBridge,
    onApplyCurrentBg = null,
    onApplyCurrentAudio = null,
}) {
    const audioPreview = createAudioPreview();
    let bgEditor = null;
    let audioEditor = null;

    const scopeHelper = createScopeHelper({
        getSettings,
        saveSettings,
        tavernBridge,
        onReloadBg: (modal, key) => bgEditor?.loadScope(modal, key),
        onReloadAudio: (modal, key) => audioEditor?.loadScope(modal, key),
    });

    bgEditor = createBgEditor({
        getSettings,
        saveSettings,
        tavernBridge,
        scopeHelper,
        onApplyCurrentBg,
    });
    audioEditor = createAudioEditor({
        getSettings,
        saveSettings,
        tavernBridge,
        scopeHelper,
        audioPreview,
        onApplyCurrentAudio,
    });
    const ttsEditor = createTtsEditor({ getSettings, saveSettings, tavernBridge, scopeHelper });

    let flushTtsNow = () => {};

    function wire(modal) {
        bgEditor.wire(modal);
        audioEditor.wire(modal);
        flushTtsNow = ttsEditor.wire(modal);
    }

    function load(modal) {
        const s = getSettings();
        const curScope = getChatScopeInfo(tavernBridge.getContext?.()).key;
        const available = new Set(scopeHelper.getAvailableScopes().map(sc => sc.key));
        const bgScope = (s.workbenchBgScope && available.has(s.workbenchBgScope)) ? s.workbenchBgScope : curScope;
        const audioScope = (s.workbenchAudioScope && available.has(s.workbenchAudioScope)) ? s.workbenchAudioScope : curScope;
        tavernBridge.fetchBackgroundFiles().then(files => bgEditor.populateDatalist(modal, files));
        bgEditor.renderStylePresets(modal);
        bgEditor.loadScope(modal, bgScope);
        audioEditor.loadScope(modal, audioScope);
        ttsEditor.loadRows(modal, curScope);
    }

    function flushAutoSave() {
        bgEditor.flushAutoSave();
        audioEditor.flushAutoSave();
        flushTtsNow();
    }

    return {
        wire,
        load,
        scopeHelper,
        stopPreview: audioPreview.stopPreview,
        flushAutoSave,
        getActiveAudioChannel: () => audioEditor.getActiveChannel(),
        syncAudioSearchHint: (modal, ch, opts) => audioEditor.syncSearchHint(modal, ch, opts),
        triggerAudioSearch: (modal, ch, opts) => audioEditor.triggerAudioSearch(modal, ch, opts),
        setBgRefImage: (modal, url, tag) => bgEditor.setBgRefImage(modal, url, tag),
        getBgRefUrl: () => bgEditor.getBgRefUrl(),
        getBgRows: () => bgEditor.getBgRows(),
        upsertBgPreviewItem: (modal, item) => bgEditor.upsertPreviewItem(modal, item),
        switchBgBottomView: (modal, view) => bgEditor.switchBottomView(modal, view),
        renderBgPreviewGrid: (modal) => bgEditor.renderPreviewGrid(modal),
        loadBgScope: (modal, key) => bgEditor.loadScope(modal, key),
        addBgMapping: (modal, tag, url) => bgEditor.addBgMapping(modal, tag, url),
    };
}
