import { getProxyRoot } from './proxy-config.js';
import { getRequestHeaders } from './st-context.js';

export function applyStgePatchToSettings(settings, patch) {
    if (!settings || typeof settings !== 'object' || !patch || typeof patch !== 'object') {
        return { changed: false, bgAdded: 0, audioAdded: 0, directivesUpserted: 0, togglesUpdated: 0 };
    }
    const scope = String(patch.scope || 'global').trim() || 'global';
    let target = settings;
    if (scope !== 'global') {
        if (!settings.scopedConfigs || typeof settings.scopedConfigs !== 'object') settings.scopedConfigs = {};
        if (!settings.scopedConfigs[scope] || typeof settings.scopedConfigs[scope] !== 'object') {
            settings.scopedConfigs[scope] = {};
        }
        target = settings.scopedConfigs[scope];
    }

    let bgAdded = 0;
    let audioAdded = 0;
    let directivesUpserted = 0;
    let togglesUpdated = 0;

    if (patch.bgMappings && typeof patch.bgMappings === 'object') {
        if (!target.bgMappings || typeof target.bgMappings !== 'object') target.bgMappings = {};
        for (const [tag, url] of Object.entries(patch.bgMappings)) {
            const k = String(tag || '').trim();
            const v = String(url || '').trim();
            if (!k || !v) continue;
            if (target.bgMappings[k] !== v) {
                target.bgMappings[k] = v;
                bgAdded++;
            }
        }
    }

    if (patch.audioPools && typeof patch.audioPools === 'object') {
        if (!target.audioPools || typeof target.audioPools !== 'object') target.audioPools = { bgm: {}, amb: {}, sfx: {} };
        for (const ch of ['bgm', 'amb', 'sfx']) {
            const incoming = patch.audioPools[ch];
            if (!incoming || typeof incoming !== 'object') continue;
            if (!target.audioPools[ch] || typeof target.audioPools[ch] !== 'object') target.audioPools[ch] = {};
            for (const [tag, urls] of Object.entries(incoming)) {
                const k = String(tag || '').trim();
                if (!k) continue;
                const list = Array.isArray(urls) ? urls : [urls];
                const existing = Array.isArray(target.audioPools[ch][k])
                    ? [...target.audioPools[ch][k]]
                    : (target.audioPools[ch][k] ? [target.audioPools[ch][k]] : []);
                let added = false;
                for (const rawU of list) {
                    const u = String(rawU || '').trim();
                    if (u && !existing.includes(u)) {
                        existing.push(u);
                        audioAdded++;
                        added = true;
                    }
                }
                if (added) target.audioPools[ch][k] = existing;
            }
        }
    }

    if (Array.isArray(patch.customDirectives) && patch.customDirectives.length) {
        if (!Array.isArray(target.customDirectives)) target.customDirectives = [];
        for (const rawDef of patch.customDirectives) {
            const name = String(rawDef?.name || '').trim();
            if (!name) continue;
            const lower = name.toLowerCase();
            const idx = target.customDirectives.findIndex((d) => String(d?.name || '').trim().toLowerCase() === lower);
            const entry = { ...rawDef, scope };
            if (idx >= 0) target.customDirectives[idx] = entry;
            else target.customDirectives.push(entry);
            directivesUpserted++;
        }
    }

    if (patch.enabledDirectives && typeof patch.enabledDirectives === 'object') {
        if (!target.enabledDirectives || typeof target.enabledDirectives !== 'object') target.enabledDirectives = {};
        for (const [k, v] of Object.entries(patch.enabledDirectives)) {
            const key = String(k || '').trim();
            if (!key) continue;
            const boolVal = Boolean(v);
            if (target.enabledDirectives[key] !== boolVal) {
                target.enabledDirectives[key] = boolVal;
                togglesUpdated++;
            }
        }
    }

    const changed = (bgAdded + audioAdded + directivesUpserted + togglesUpdated) > 0;
    return { changed, scope, bgAdded, audioAdded, directivesUpserted, togglesUpdated };
}

let _eventSource = null;
let _opts = null;
const _appliedIds = new Set();

async function ackPatchRemote(base, id) {
    try {
        await fetch(`${base}/mcp/patches/${encodeURIComponent(id)}/ack`, {
            method: 'POST',
            headers: getRequestHeaders(),
        });
    } catch { /* ignore */ }
}

async function handleIncomingPatches(patches) {
    if (!Array.isArray(patches) || !patches.length || !_opts) return;
    const base = getProxyRoot();
    for (const patch of patches) {
        if (!patch?.id || _appliedIds.has(patch.id)) continue;
        _appliedIds.add(patch.id);
        const s = _opts.getSettings?.();
        const summary = applyStgePatchToSettings(s, patch);
        if (summary.changed) {
            _opts.saveSettings?.();
            try { _opts.onApplied?.(patch, summary); } catch { /* ignore */ }
            const parts = [];
            if (summary.bgAdded) parts.push(`背景+${summary.bgAdded}`);
            if (summary.audioAdded) parts.push(`音频+${summary.audioAdded}`);
            if (summary.directivesUpserted) parts.push(`自定义指令+${summary.directivesUpserted}`);
            if (summary.togglesUpdated) parts.push(`开关+${summary.togglesUpdated}`);
            const label = patch.note || `热同步 (${summary.scope})`;
            window.toastr?.success(`${label}：${parts.join('，')}`, 'ST Galgame Engine');
        }
        await ackPatchRemote(base, patch.id);
    }
}

export function stopProxyHotSync() {
    if (_eventSource) {
        try { _eventSource.close(); } catch { /* ignore */ }
        _eventSource = null;
    }
}

export function startProxyHotSync(opts) {
    _opts = opts || _opts;
    stopProxyHotSync();
    if (!_opts || typeof window === 'undefined') return;
    const base = getProxyRoot();

    // 1. Pull any patches queued while SillyTavern was closed
    fetch(`${base}/mcp/patches/pending`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => { if (data?.ok && Array.isArray(data.patches)) return handleIncomingPatches(data.patches); })
        .catch(() => {});

    // 2. Subscribe to live SSE updates
    if (typeof EventSource === 'function') {
        try {
            const es = new EventSource(`${base}/mcp/events`);
            es.addEventListener('patch', (ev) => {
                try {
                    const data = JSON.parse(ev.data || '{}');
                    if (Array.isArray(data.patches)) handleIncomingPatches(data.patches);
                } catch { /* ignore */ }
            });
            es.onerror = () => { /* EventSource auto-retries silently */ };
            _eventSource = es;
        } catch { /* ignore */ }
    }
}

export function restartProxyHotSync() {
    if (_opts) startProxyHotSync(_opts);
}
