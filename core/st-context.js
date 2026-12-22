let _saveSettingsImmediatePromise = null;
let _saveSettingsFn = null;
let _saveInFlight = null;
let _saveQueued = false;

function loadImmediateSaveSettings() {
    if (typeof window === 'undefined') return Promise.resolve(null);
    if (_saveSettingsFn) return Promise.resolve(_saveSettingsFn);
    if (!_saveSettingsImmediatePromise) {
        _saveSettingsImmediatePromise = import('../../../../../script.js')
            .then((mod) => {
                _saveSettingsFn = typeof mod?.saveSettings === 'function' ? mod.saveSettings : null;
                return _saveSettingsFn;
            })
            .catch(() => null);
    }
    return _saveSettingsImmediatePromise;
}

if (typeof window !== 'undefined') {
    loadImmediateSaveSettings();
}

async function runSerializedSave(ctx) {
    const saveNow = _saveSettingsFn || await loadImmediateSaveSettings();
    if (typeof saveNow !== 'function') {
        if (typeof ctx?.saveSettingsDebounced === 'function') {
            ctx.saveSettingsDebounced();
        }
        return;
    }
    do {
        _saveQueued = false;
        try {
            await saveNow();
        } catch (err) {
            console.error('[ST-Galgame-Engine] saveSettings failed:', err);
        }
    } while (_saveQueued);
}

export function getStContext() {
    return (typeof window !== 'undefined' ? window.SillyTavern?.getContext?.() : null) || {};
}

export function getRequestHeaders(extra = {}, { omitContentType = false } = {}) {
    const ctx = getStContext();
    const base = typeof ctx.getRequestHeaders === 'function'
        ? ctx.getRequestHeaders(omitContentType ? { omitContentType: true } : undefined)
        : (omitContentType ? {} : { 'Content-Type': 'application/json' });
    return {
        ...(base || {}),
        ...extra,
    };
}

export function getExtensionStore(ctx = getStContext()) {
    return ctx?.extensionSettings || ctx?.extension_settings || {};
}

export function saveExtensionSettings(ctx = getStContext()) {
    if (typeof window === 'undefined') {
        if (typeof ctx?.saveSettingsDebounced === 'function') {
            ctx.saveSettingsDebounced();
        }
        return Promise.resolve();
    }
    if (_saveInFlight) {
        _saveQueued = true;
        return _saveInFlight;
    }
    _saveInFlight = runSerializedSave(ctx).finally(() => {
        _saveInFlight = null;
    });
    return _saveInFlight;
}
