const PROGRESS_STORAGE_KEY = 'stge_floor_progress_v1';

export function createFloorProgressStore({ getContext }) {
    function getChatProgressKey() {
        const ctx = getContext();
        return String(ctx?.chatId || ctx?.characterId || 'default');
    }

    function readProgressStore() {
        try {
            const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
            const parsed = raw ? JSON.parse(raw) : {};
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    function writeProgressStore(store) {
        try {
            const keys = Object.keys(store);
            if (keys.length > 30) {
                keys.sort((a, b) => (store[b]?._ts || 0) - (store[a]?._ts || 0));
                for (const k of keys.slice(30)) delete store[k];
            }
            localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(store));
        } catch { /* ignore quota */ }
    }

    function saveFloorProgress(mesId, blockingIdx) {
        if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
        const b = Number(blockingIdx);
        if (!Number.isFinite(b) || b < 0) return;
        const store = readProgressStore();
        const chatKey = getChatProgressKey();
        if (!store[chatKey] || typeof store[chatKey] !== 'object') store[chatKey] = {};
        store[chatKey][String(Number(mesId))] = { blockingIdx: b, updatedAt: Date.now() };
        store[chatKey]._ts = Date.now();
        writeProgressStore(store);
    }

    function getSavedFloorProgress(mesId) {
        if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return null;
        const store = readProgressStore();
        const entry = store[getChatProgressKey()]?.[String(Number(mesId))];
        const b = Number(entry?.blockingIdx);
        return Number.isFinite(b) && b >= 0 ? b : null;
    }

    function clearSavedFloorProgress(mesId) {
        if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return;
        const store = readProgressStore();
        const chatKey = getChatProgressKey();
        if (store[chatKey]?.[String(Number(mesId))] !== undefined) {
            delete store[chatKey][String(Number(mesId))];
            writeProgressStore(store);
        }
    }

    return {
        saveFloorProgress,
        getSavedFloorProgress,
        clearSavedFloorProgress,
    };
}
