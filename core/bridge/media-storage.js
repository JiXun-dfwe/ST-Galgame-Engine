import { getProxyBase } from '../proxy-config.js';
import { readBlobAsBase64 } from '../utils.js';
import { fuzzyMatchTag, hasExactTagAlias } from '../tag-matcher.js';

export const mediaStorageMethods = {
    async fetchBackgroundFiles(forceRefresh = false) {
        if (!forceRefresh && Array.isArray(this.backgroundListCache)) return this.backgroundListCache;
        try {
            const ctx = this.getContext();
            const headers = typeof ctx.getRequestHeaders === 'function'
                ? ctx.getRequestHeaders()
                : { 'Content-Type': 'application/json' };
            const res = await fetch('/api/backgrounds/all', { method: 'POST', headers, body: JSON.stringify({}) });
            if (!res.ok) return [];
            const data = await res.json();
            const rawList = Array.isArray(data?.images) ? data.images : (Array.isArray(data) ? data : []);
            const files = rawList
                .map(item => (typeof item === 'string' ? item : (item?.filename || item?.name || '')))
                .filter(Boolean);
            this.backgroundListCache = files;
            return files;
        } catch (err) {
            console.warn('[ST-Galgame-Engine] Failed to fetch backgrounds:', err);
            return [];
        }
    },

    async getKnownBackgroundTags(bgMappings = {}) {
        const mappedKeys = Object.keys(bgMappings || {}).filter(Boolean);
        if (mappedKeys.length > 0) {
            return [...new Set(mappedKeys)];
        }
        const tagSet = new Set();
        const files = await this.fetchBackgroundFiles();
        for (const f of files) {
            const stem = String(f).replace(/\.[^.]+$/, '');
            if (stem) tagSet.add(stem);
        }
        return [...tagSet];
    },

    _encodeBackgroundPath(filePath) {
        return String(filePath || '')
            .replace(/^\/+/, '')
            .split('/')
            .filter(Boolean)
            .map(seg => encodeURIComponent(seg))
            .join('/');
    },

    _loadPersistentBgCache() {
        try {
            if (typeof localStorage === 'undefined') return;
            const raw = localStorage.getItem(this._persistentBgCacheKey);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (!parsed || typeof parsed !== 'object') return;
            for (const [cacheKey, entry] of Object.entries(parsed)) {
                if (entry?.url) this._remoteBgCache.set(cacheKey, entry.url);
            }
        } catch {}
    },

    _savePersistentBgCacheEntry(cacheKey, url) {
        try {
            if (typeof localStorage === 'undefined') return;
            const raw = localStorage.getItem(this._persistentBgCacheKey);
            const store = raw ? JSON.parse(raw) : {};
            const next = (store && typeof store === 'object') ? store : {};
            next[cacheKey] = { url, savedAt: Date.now() };
            const keys = Object.keys(next);
            if (keys.length > 200) {
                keys.sort((a, b) => (next[a]?.savedAt || 0) - (next[b]?.savedAt || 0));
                for (let i = 0; i < keys.length - 200; i++) delete next[keys[i]];
            }
            localStorage.setItem(this._persistentBgCacheKey, JSON.stringify(next));
        } catch {}
    },

    invalidateBackgroundCache(tag, { sourceMode = 'local', emptyOnly = true, failedUrl = null } = {}) {
        const cleanTag = String(tag || '').trim();
        if (!cleanTag) return;
        const provider = ['wallhaven', 'safebooru', 'konachan', 'yandere'].includes(sourceMode) ? sourceMode : '';
        if (!provider) return;
        const cacheKey = `${provider}:${emptyOnly ? '1' : '0'}:${cleanTag.toLowerCase()}`;
        const cur = this._remoteBgCache.get(cacheKey);
        if (failedUrl && cur && cur !== failedUrl) return;
        this._remoteBgCache.delete(cacheKey);
        try {
            if (typeof localStorage === 'undefined') return;
            const raw = localStorage.getItem(this._persistentBgCacheKey);
            if (!raw) return;
            const store = JSON.parse(raw);
            if (store && typeof store === 'object' && Object.prototype.hasOwnProperty.call(store, cacheKey)) {
                delete store[cacheKey];
                localStorage.setItem(this._persistentBgCacheKey, JSON.stringify(store));
            }
        } catch {}
    },

    async _searchPictureProxyBg(cleanTag, provider, { emptyOnly = true, forceRefresh = false } = {}) {
        const lowerTag = cleanTag.toLowerCase();
        const cacheKey = `${provider}:${emptyOnly ? '1' : '0'}:${lowerTag}`;
        if (!forceRefresh && this._remoteBgCache.has(cacheKey)) {
            return this._remoteBgCache.get(cacheKey);
        }
        if (this._remoteBgInFlight.has(cacheKey)) {
            return this._remoteBgInFlight.get(cacheKey);
        }
        const task = (async () => {
            try {
                const q = cleanTag.replace(/[_-]+/g, ' ').trim() || cleanTag;
                const params = new URLSearchParams({
                    q,
                    page: '1',
                    emptyOnly: emptyOnly ? '1' : '0',
                });
                if (provider === 'wallhaven') {
                    params.set('categories', '010');
                    params.set('ratios', '16x9,16x10');
                    params.set('sorting', 'favorites');
                }
                const resp = await fetch(`${getProxyBase('picture')}/${provider}/search?${params.toString()}`);
                if (!resp.ok) return null;
                const data = await resp.json().catch(() => null);
                const items = Array.isArray(data?.results) ? data.results : [];
                const item = items.find(it => it && (it.streamUrl || it.imageUrl));
                if (!item) return null;
                const resolvedUrl = item.streamUrl
                    ? `${item.streamUrl}?url=${encodeURIComponent(item.imageUrl || '')}&ext=${encodeURIComponent(item.ext || 'jpg')}`
                    : item.imageUrl;
                if (!resolvedUrl) return null;
                this._remoteBgCache.set(cacheKey, resolvedUrl);
                this._savePersistentBgCacheEntry(cacheKey, resolvedUrl);
                return resolvedUrl;
            } catch {
                return null;
            }
        })().finally(() => {
            this._remoteBgInFlight.delete(cacheKey);
        });
        this._remoteBgInFlight.set(cacheKey, task);
        return task;
    },

    async resolveBackgroundUrl(tag, bgMappings = {}, { sourceMode = 'local', emptyOnly = true, forceRefresh = false, fuzzyMatch = true } = {}) {
        if (!tag) return this.getCurrentTavernBackgroundUrl();
        const cleanTag = tag.trim();
        if (bgMappings?.[cleanTag]) return bgMappings[cleanTag];
        const lowerTag = cleanTag.toLowerCase();
        for (const [k, v] of Object.entries(bgMappings || {})) {
            if (v && hasExactTagAlias(cleanTag, k)) return v;
        }
        if (/^(https?:|data:|blob:|\/)/i.test(cleanTag)) return cleanTag;

        if (fuzzyMatch !== false && bgMappings && typeof bgMappings === 'object') {
            const validKeys = Object.keys(bgMappings).filter(k => Boolean(bgMappings[k]));
            const hit = fuzzyMatchTag(cleanTag, validKeys, { threshold: 0.48 });
            if (hit && bgMappings[hit.key]) return bgMappings[hit.key];
        }

        const files = await this.fetchBackgroundFiles();
        const exact = files.find(f => f.replace(/\.[^.]+$/, '').toLowerCase() === lowerTag || f.toLowerCase() === lowerTag);
        if (exact) return `/backgrounds/${this._encodeBackgroundPath(exact)}`;
        if (fuzzyMatch !== false && files.length > 0) {
            const stemToFile = new Map();
            for (const f of files) {
                const stem = String(f).replace(/\.[^.]+$/, '');
                if (stem && !stemToFile.has(stem)) stemToFile.set(stem, f);
            }
            const fileHit = fuzzyMatchTag(cleanTag, [...stemToFile.keys()], { threshold: 0.52 });
            if (fileHit) return `/backgrounds/${this._encodeBackgroundPath(stemToFile.get(fileHit.key))}`;
        }
        const partial = files.find(f => f.toLowerCase().includes(lowerTag));
        if (partial) return `/backgrounds/${this._encodeBackgroundPath(partial)}`;

        if (['wallhaven', 'safebooru', 'konachan', 'yandere'].includes(sourceMode)) {
            const remoteUrl = await this._searchPictureProxyBg(cleanTag, sourceMode, { emptyOnly, forceRefresh });
            if (remoteUrl) return remoteUrl;
        }
        return this.getCurrentTavernBackgroundUrl();
    },

    getCurrentTavernBackgroundUrl() {
        const bgEl = document.getElementById('bg1');
        if (!bgEl) return null;
        const bgImg = getComputedStyle(bgEl).backgroundImage;
        const m = bgImg && bgImg.match(/url\(["']?(.+?)["']?\)/);
        return m ? m[1] : null;
    },

    async saveUserImage(base64Data, { format = 'png', chName = 'GalgameCG', filename = null } = {}) {
        const ctx = this.getContext();
        const cleanBase64 = base64Data.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, '');
        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };

        const res = await fetch('/api/images/upload', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                image: cleanBase64,
                format,
                ch_name: chName,
                filename: filename || `cg_${Date.now()}`,
            }),
        });
        if (!res.ok) throw new Error(`Failed to save CG image (${res.status})`);
        const data = await res.json();
        return data?.path ? `/${data.path.replace(/^\/+/, '')}` : null;
    },

    async uploadAudioFile(file) {
        if (!file) throw new Error('No audio file provided');
        const ctx = this.getContext();
        const base64Data = await readBlobAsBase64(file, '读取音频文件失败');
        const extMatch = String(file.name || '').match(/\.[a-zA-Z0-9]+$/);
        const ext = extMatch ? extMatch[0].toLowerCase() : '.mp3';
        const rawStem = String(file.name || 'audio').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'audio';
        const safeName = `stge_${Date.now()}_${rawStem}${ext}`;
        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };
        const res = await fetch('/api/files/upload', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: safeName, data: base64Data }),
        });
        if (!res.ok) throw new Error(`Audio upload failed (${res.status})`);
        const data = await res.json();
        return data?.path ? `/${data.path.replace(/^\/+/, '')}` : null;
    },

    async uploadImageBlob(blob, stem = 'bg') {
        if (!blob) return null;
        const ctx = this.getContext();
        const base64Data = await readBlobAsBase64(blob, '读取图片数据失败');
        const mime = String(blob.type || '').toLowerCase();
        const ext = mime.includes('jpeg') || mime.includes('jpg') ? '.jpg' : (mime.includes('webp') ? '.webp' : '.png');
        const safeStem = String(stem || 'bg').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'bg';
        const safeName = `stge_${Date.now()}_${safeStem}${ext}`;
        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };
        const res = await fetch('/api/files/upload', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: safeName, data: base64Data }),
        });
        if (!res.ok) throw new Error(`Image upload failed (${res.status})`);
        const data = await res.json();
        return data?.path ? `/${data.path.replace(/^\/+/, '')}` : null;
    },

    async deleteUserFile(fileUrl) {
        const raw = String(fileUrl || '').trim().split('?')[0].split('#')[0];
        let relPath = raw.replace(/^\/+/, '');
        try { relPath = decodeURIComponent(relPath); } catch (_) {}
        if (!/^user\/files\/stge_[^/\\]+$/i.test(relPath)) return false;

        const ctx = this.getContext();
        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };
        try {
            const res = await fetch('/api/files/delete', {
                method: 'POST',
                headers,
                body: JSON.stringify({ path: relPath }),
            });
            return res.ok;
        } catch (err) {
            console.warn('[ST-Galgame-Engine] Failed to delete user file:', relPath, err);
            return false;
        }
    },

    async verifyUserFiles(fileUrls) {
        const list = Array.isArray(fileUrls) ? fileUrls : [];
        const relList = list.map((u) => {
            const raw = String(u || '').trim().split('?')[0].split('#')[0];
            let rel = raw.replace(/^\/+/, '');
            try { rel = decodeURIComponent(rel); } catch (_) {}
            return rel;
        }).filter(Boolean);
        if (relList.length === 0) return {};
        const ctx = this.getContext();
        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };
        const res = await fetch('/api/files/verify', {
            method: 'POST',
            headers,
            body: JSON.stringify({ urls: relList }),
        });
        if (!res.ok) throw new Error(`Verify files failed (${res.status})`);
        return await res.json();
    },

    async uploadNativeBackground(urlOrBlob, stem = 'bg', { folderName = null } = {}) {
        const ctx = this.getContext();
        const jsonHeaders = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };
        const uploadHeaders = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders({ omitContentType: true })
            : {};

        const files = await this.fetchBackgroundFiles(true);
        let filename = null;
        let alreadyExisted = false;

        if (typeof urlOrBlob === 'string') {
            const cleanUrl = urlOrBlob.trim();
            if (/^\/backgrounds\//i.test(cleanUrl)) {
                const candidate = decodeURIComponent(cleanUrl.replace(/^\/backgrounds\//i, '').split('?')[0]);
                const matched = files.find(f => f.toLowerCase() === candidate.toLowerCase());
                if (matched) {
                    filename = matched;
                    alreadyExisted = true;
                }
            }
        }

        const safeStem = String(stem || 'bg')
            .trim()
            .replace(/[^a-zA-Z0-9_\-\u4e00-\u9fff]/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 64) || 'bg';

        if (!filename) {
            const existingByStem = files.find(f => f.replace(/\.[^.]+$/, '').toLowerCase() === safeStem.toLowerCase());
            if (existingByStem) {
                filename = existingByStem;
                alreadyExisted = true;
            }
        }

        if (!filename) {
            let blob = urlOrBlob instanceof Blob ? urlOrBlob : null;
            if (!blob && typeof urlOrBlob === 'string' && urlOrBlob.trim()) {
                const resp = await fetch(urlOrBlob.trim());
                if (!resp.ok) throw new Error(`读取图片失败 (${resp.status})`);
                blob = await resp.blob();
            }
            if (!blob) throw new Error('无效的图片内容');

            const mime = String(blob.type || '').toLowerCase();
            const ext = mime.includes('jpeg') || mime.includes('jpg') ? '.jpg' : (mime.includes('webp') ? '.webp' : '.png');
            const fileObj = new File([blob], `${safeStem}${ext}`, { type: blob.type || 'image/png' });
            const formData = new FormData();
            formData.append('avatar', fileObj);

            const upRes = await fetch('/api/backgrounds/upload', {
                method: 'POST',
                headers: uploadHeaders,
                body: formData,
                cache: 'no-cache',
            });
            if (!upRes.ok) throw new Error(`上传背景库失败 (${upRes.status})`);
            filename = String(await upRes.text() || '').trim();
            if (!filename) throw new Error('背景库未返回文件名');
            this.backgroundListCache = null;
        }

        let assignedFolder = null;
        if (folderName && String(folderName).trim()) {
            const targetName = String(folderName).trim();
            const fRes = await fetch('/api/backgrounds/folders', {
                method: 'POST',
                headers: jsonHeaders,
                body: JSON.stringify({}),
            });
            if (fRes.ok) {
                const fData = await fRes.json();
                const folders = Array.isArray(fData?.folders) ? fData.folders : [];
                const imgMap = fData?.imageFolderMap || {};
                let folder = folders.find(f => String(f?.name || '').trim() === targetName);
                if (!folder) {
                    const cRes = await fetch('/api/image-metadata/folders/create', {
                        method: 'POST',
                        headers: jsonHeaders,
                        body: JSON.stringify({ name: targetName }),
                    });
                    if (cRes.ok) folder = await cRes.json();
                }
                if (folder?.id) {
                    const assignedList = Array.isArray(imgMap[filename]) ? imgMap[filename] : [];
                    if (!assignedList.includes(folder.id)) {
                        await fetch('/api/image-metadata/folders/assign', {
                            method: 'POST',
                            headers: jsonHeaders,
                            body: JSON.stringify({ id: folder.id, paths: [`backgrounds/${filename}`] }),
                        });
                    }
                    assignedFolder = targetName;
                }
            }
        }

        return {
            filename,
            url: `/backgrounds/${this._encodeBackgroundPath(filename)}`,
            alreadyExisted,
            assignedFolder,
        };
    },

    async uploadAudioBlob(blob, stem = 'tts') {
        if (!blob) return null;
        const ctx = this.getContext();
        const base64Data = await readBlobAsBase64(blob, '读取音频数据失败');
        const mime = String(blob.type || '').toLowerCase();
        const ext = mime.includes('wav') ? '.wav' : (mime.includes('ogg') ? '.ogg' : '.mp3');
        const safeStem = String(stem || 'tts').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'tts';
        const safeName = `stge_tts_${Date.now()}_${safeStem}${ext}`;
        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };
        const res = await fetch('/api/files/upload', {
            method: 'POST',
            headers,
            body: JSON.stringify({ name: safeName, data: base64Data }),
        });
        if (!res.ok) throw new Error(`TTS audio upload failed (${res.status})`);
        const data = await res.json();
        return data?.path ? `/${data.path.replace(/^\/+/, '')}` : null;
    },
};
