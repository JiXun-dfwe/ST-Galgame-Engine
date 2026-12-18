import { DEFAULT_EXPRESSIONS, resolvePositionPercent, STAGE_DISTANCES, STAGE_FRAMES } from '../constants.js';
import { fuzzyMatchTag, hasExactTagAlias, resolveBestExpressionMatch } from '../tag-matcher.js';

const EXPRESSION_SYNONYMS = Object.freeze({
    happy: ['joy', 'amusement', 'excitement', 'love'],
    smile: ['joy', 'amusement', 'caring'],
    laugh: ['amusement', 'joy', 'excitement'],
    smug: ['amusement', 'pride', 'joy'],
    teasing: ['amusement', 'joy'],
    shy: ['embarrassment', 'love', 'nervousness'],
    blush: ['embarrassment', 'love'],
    flustered: ['embarrassment', 'nervousness', 'surprise'],
    sad: ['sadness', 'grief', 'disappointment'],
    cry: ['grief', 'sadness'],
    tears: ['grief', 'sadness'],
    angry: ['anger', 'annoyance'],
    mad: ['anger', 'annoyance'],
    furious: ['anger'],
    annoyed: ['annoyance', 'anger'],
    pout: ['annoyance', 'embarrassment'],
    shocked: ['surprise', 'fear'],
    shock: ['surprise', 'fear'],
    surprised: ['surprise'],
    scared: ['fear', 'nervousness'],
    afraid: ['fear', 'nervousness'],
    worried: ['nervousness', 'fear', 'sadness'],
    anxious: ['nervousness', 'fear'],
    confused: ['confusion', 'curiosity'],
    puzzled: ['confusion', 'curiosity'],
    curious: ['curiosity', 'confusion'],
    proud: ['pride', 'joy'],
    relieved: ['relief', 'joy'],
    excited: ['excitement', 'joy'],
    calm: ['neutral', 'relief'],
    normal: ['neutral'],
    serious: ['neutral', 'annoyance', '平静'],
    neutral: ['平静', 'calm', 'normal'],
    joy: ['开心', 'happy', 'amusement', '愉悦'],
    embarrassment: ['害羞', 'shy', 'blush'],
    surprise: ['惊讶', 'shocked', 'surprised'],
    anger: ['生气', 'angry', 'mad'],
    sadness: ['悲伤', 'sad', 'grief'],
    love: ['爱慕', 'blush', 'shy'],
    fear: ['害怕', 'scared', 'afraid'],
    confusion: ['困惑', 'confused', 'puzzled'],
    amusement: ['愉悦', '开心', 'happy', 'smug'],
    nervousness: ['紧张', 'worried', 'anxious'],
    pride: ['自豪', 'proud'],
    '平静': ['neutral', 'calm', 'normal', 'relief'],
    '开心': ['joy', 'happy', 'amusement', 'smile', '愉悦'],
    '害羞': ['embarrassment', 'shy', 'blush', 'flustered'],
    '惊讶': ['surprise', 'shocked', 'surprised'],
    '生气': ['anger', 'angry', 'mad', 'annoyed'],
    '悲伤': ['sadness', 'sad', 'grief', 'disappointment'],
    '爱慕': ['love', 'blush', 'shy'],
    '害怕': ['fear', 'scared', 'afraid'],
    '困惑': ['confusion', 'confused', 'puzzled', 'curious'],
    '愉悦': ['amusement', 'joy', 'happy', 'smug'],
    '紧张': ['nervousness', 'worried', 'anxious', 'fear'],
    '自豪': ['pride', 'proud', 'joy'],
    thinking: ['curiosity', 'confusion', 'neutral'],
});

function stripParentheticalSuffix(name) {
    return String(name || '').replace(/\s*[（(][^）)]*[）)]\s*$/, '').trim().toLowerCase();
}

export const characterSpriteMethods = {
    getUserActor() {
        const ctx = this.getContext();
        const userName = String(ctx?.name1 || '').trim();
        if (!userName) return null;
        const prome = this._getExtensionSettings()['Prome-VN-Extension'] || {};
        const folderName = this._costumeOverrides.get(userName.toLowerCase()) || prome.userSprite || userName;
        return {
            name: userName,
            avatar: null,
            actorId: 'persona',
            isUser: true,
            folderName,
        };
    },

    getActiveCharacters() {
        const ctx = this.getContext();
        const chars = ctx?.characters || [];
        const result = [];

        if (ctx?.groupId && Array.isArray(ctx.groups)) {
            const group = ctx.groups.find(g => String(g.id) === String(ctx.groupId));
            if (group && Array.isArray(group.members)) {
                for (const memberAvatar of group.members) {
                    const idx = chars.findIndex(c => c.avatar === memberAvatar);
                    if (idx !== -1) {
                        const ch = chars[idx];
                        result.push({
                            name: ch.name,
                            avatar: ch.avatar,
                            actorId: `character:${ch.avatar}`,
                            folderName: this.resolveSpriteFolderName(ch.name, ch.avatar),
                            chid: idx,
                        });
                    }
                }
            }
        } else if (ctx?.characterId !== undefined && ctx.characterId !== null && chars[ctx.characterId]) {
            const ch = chars[ctx.characterId];
            result.push({
                name: ch.name,
                avatar: ch.avatar,
                actorId: `character:${ch.avatar}`,
                folderName: this.resolveSpriteFolderName(ch.name, ch.avatar),
                chid: ctx.characterId,
            });
        }
        return result;
    },

    /**
     * Resolve a script speaker name (e.g. "白石千夏") to an active SillyTavern character
     * (even when the card is named "白石千夏 (Gal测试)").
     */
    resolveCharacter(speaker) {
        const active = this.getActiveCharacters();
        const raw = String(speaker || '').trim();
        if (!raw) return active.length === 1 ? active[0] : null;

        const lower = raw.toLowerCase();
        const stripped = stripParentheticalSuffix(raw);

        // 0. Check User / Persona first
        const ctx = this.getContext();
        const userActor = this.getUserActor();
        const userName = String(userActor?.name || '').trim().toLowerCase();
        if (userActor && (lower === userName || lower === 'user' || lower === '{{user}}' || lower === 'persona' || stripped === userName)) {
            return userActor;
        }

        // 1. Exact match on active character name or avatar
        let hit = active.find(c => c.name?.toLowerCase() === lower || c.avatar?.toLowerCase() === lower);
        if (hit) return hit;

        // 2. Match ignoring parenthetical suffixes like "白石千夏 (Gal测试)" <-> "白石千夏"
        hit = active.find(c => {
            const cStripped = stripParentheticalSuffix(c.name);
            return cStripped === lower || cStripped === stripped || c.name?.toLowerCase().startsWith(lower);
        });
        if (hit) return hit;

        // 3. In solo chat, fallback to the sole active character
        if (active.length === 1) {
            return active[0];
        }

        // 4. Fallback scan across all loaded characters
        const allChars = ctx?.characters || [];
        const globalHit = allChars.find(c =>
            c.name?.toLowerCase() === lower || stripParentheticalSuffix(c.name) === stripped
        );
        if (globalHit) {
            return {
                name: globalHit.name,
                avatar: globalHit.avatar,
                actorId: `character:${globalHit.avatar}`,
                folderName: this.resolveSpriteFolderName(globalHit.name, globalHit.avatar),
            };
        }
        return null;
    },

    resolveSpriteFolderName(charName, avatar = null) {
        if (!charName && !avatar) return '';
        const lower = String(charName || '').trim().toLowerCase();
        if (lower && this._costumeOverrides.has(lower)) {
            return this._costumeOverrides.get(lower);
        }

        const ctx = this.getContext();
        const extSettings = this._getExtensionSettings();
        const chars = ctx?.characters || [];
        const stripped = stripParentheticalSuffix(charName);
        const matchedChar = chars.find(c =>
            (avatar && c.avatar === avatar) ||
            (lower && c.name?.toLowerCase() === lower) ||
            (stripped && stripParentheticalSuffix(c.name) === stripped)
        );
        const charAvatar = avatar || matchedChar?.avatar || '';
        const avatarStem = charAvatar ? charAvatar.replace(/\.[^/.]+$/, '') : '';

        // 1. Prome sprite folder override (keyed by "character:<avatar>")
        const promeOverrides = extSettings['Prome-VN-Extension']?.spriteFolderOverrides;
        if (promeOverrides && charAvatar) {
            const promeFolder = promeOverrides[`character:${charAvatar}`];
            if (promeFolder) return promeFolder;
        }

        // 2. Native SillyTavern expressionOverrides (keyed by avatar stem or character name)
        const nativeOverrides = extSettings.expressionOverrides || [];
        if (Array.isArray(nativeOverrides)) {
            const ov = nativeOverrides.find(o =>
                (avatarStem && o.name === avatarStem) ||
                (charAvatar && o.name === charAvatar) ||
                (matchedChar?.name && o.name === matchedChar.name)
            );
            if (ov?.path) return ov.path;
        }

        return matchedChar?.name || charName || avatarStem;
    },
    async setCostumeOverride(charName, folder) {
        if (!charName) return false;
        const resolved = this.resolveCharacter(charName);
        const key = (resolved?.name || charName).trim().toLowerCase();
        const rawKey = charName.trim().toLowerCase();
        const rawFolder = String(folder || '').trim();
        let normalizedFolder = (!rawFolder || /^(?:default|\u9ed8\u8ba4|reset|off)$/i.test(rawFolder)) ? '' : rawFolder;

        if (!normalizedFolder) {
            this._costumeOverrides.delete(key);
            this._costumeOverrides.delete(rawKey);
        } else {
            // Verify target folder actually has sprites before overriding (also try <baseFolder>/<subFolder>)
            let candidate = normalizedFolder;
            let sprites = await this.getSpritesForFolder(candidate);
            if ((!sprites || sprites.length === 0) && !candidate.includes('/')) {
                this._costumeOverrides.delete(key);
                this._costumeOverrides.delete(rawKey);
                const baseFolder = resolved
                    ? this.resolveSpriteFolderName(resolved.name, resolved.avatar)
                    : this.resolveSpriteFolderName(charName);
                if (baseFolder) {
                    const nested = `${baseFolder}/${candidate}`;
                    const nestedSprites = await this.getSpritesForFolder(nested);
                    if (nestedSprites && nestedSprites.length > 0) {
                        candidate = nested;
                        sprites = nestedSprites;
                    }
                }
            }
            if (!sprites || sprites.length === 0) {
                console.warn(`[ST-Galgame-Engine] Costume folder "${normalizedFolder}" has no sprites; keeping current costume.`);
                return false;
            }
            normalizedFolder = candidate;
            this._costumeOverrides.set(key, normalizedFolder);
            this._costumeOverrides.set(rawKey, normalizedFolder);
        }

        this.invalidateSpriteCache(normalizedFolder || null);
        this.clearAppliedExpressionCache(resolved?.actorId || key);

        const ctx = this.getContext();
        const exec = ctx.executeSlashCommandsWithOptions;
        if (typeof exec !== 'function') return;

        const safeFolder = normalizedFolder;
        try {
            if (this._isPromeActive() && ctx.SlashCommandParser?.commands?.['prome-costume']) {
                const actorArg = resolved?.actorId ? `actor="${resolved.actorId}" ` : '';
                await exec(`/prome-costume ${actorArg}${safeFolder}`, { handleParserErrors: false, showOutput: false });
            } else if (ctx.SlashCommandParser?.commands?.['expression-folder-override']) {
                const targetName = (resolved?.name || charName).replace(/"/g, '');
                await exec(`/spriteoverride name="${targetName}" ${safeFolder}`, { handleParserErrors: false, showOutput: false });
            }
        } catch { /* ignore */ }
    },

    async getSpritesForFolder(folderName, forceRefresh = false) {
        if (!folderName) return [];
        if (!forceRefresh && this.spriteCache.has(folderName)) return this.spriteCache.get(folderName);
        try {
            const res = await fetch(`/api/sprites/get?name=${encodeURIComponent(folderName)}`, {
                cache: forceRefresh ? 'no-cache' : 'default',
            });
            const list = res.ok ? await res.json() : [];
            const normalized = Array.isArray(list) ? list : [];
            this.spriteCache.set(folderName, normalized);
            return normalized;
        } catch (err) {
            console.warn('[ST-Galgame-Engine] Failed to fetch sprites for', folderName, err);
            return [];
        }
    },

    invalidateSpriteCache(folderName = null) {
        if (folderName) this.spriteCache.delete(folderName);
        else this.spriteCache.clear();
    },

    clearAppliedExpressionCache(actorKey = null) {
        if (actorKey) this._lastAppliedExpression.delete(actorKey);
        else this._lastAppliedExpression.clear();
    },

    async getAvailableExpressionLabels(charName) {
        const resolved = this.resolveCharacter(charName);
        const folder = resolved
            ? this.resolveSpriteFolderName(resolved.name, resolved.avatar)
            : this.resolveSpriteFolderName(charName);
        const sprites = await this.getSpritesForFolder(folder);
        return [...new Set(sprites.map(s => s.label).filter(Boolean))];
    },

    async resolveBestExpression(charName, requestedExpr, { lastApplied = '' } = {}) {
        const clean = String(requestedExpr || 'neutral').trim().toLowerCase();
        const available = await this.getAvailableExpressionLabels(charName);
        if (!available.length) return clean;
        return resolveBestExpressionMatch(clean, available, { lastApplied });
    },

    async resolveSpriteUrl(charName, expression = 'neutral') {
        const resolved = this.resolveCharacter(charName);
        const folder = resolved
            ? this.resolveSpriteFolderName(resolved.name, resolved.avatar)
            : this.resolveSpriteFolderName(charName);
        const sprites = await this.getSpritesForFolder(folder);
        const target = (await this.resolveBestExpression(charName, expression)).toLowerCase();

        if (sprites.length > 0) {
            const exact = sprites.filter(s => s.label?.toLowerCase() === target);
            if (exact.length > 0) return exact[Math.floor(Math.random() * exact.length)].path;
            const neutral = sprites.find(s => { const l = s.label?.toLowerCase(); return l === 'neutral' || l === '平静'; });
            if (neutral) return neutral.path;
            return sprites[0].path;
        }
        return this.getCharacterAvatarUrl(resolved?.name || charName);
    },

    getCharacterAvatarUrl(charName) {
        const resolved = this.resolveCharacter(charName);
        if (resolved?.avatar) return `/characters/${encodeURIComponent(resolved.avatar)}`;
        const ctx = this.getContext();
        const chars = ctx?.characters || [];
        const lower = (charName || '').trim().toLowerCase();
        const ch = chars.find(c => c.name?.toLowerCase() === lower);
        return ch?.avatar ? `/characters/${encodeURIComponent(ch.avatar)}` : null;
    },
    async uploadSprite(folderName, label, pngBlob, spriteName = null) {
        if (!(pngBlob instanceof Blob) || pngBlob.size < 64) {
            throw new Error(`Invalid sprite PNG blob for ${spriteName || label} (size=${pngBlob?.size ?? 'invalid'})`);
        }
        const ctx = this.getContext();
        const fileName = `${spriteName || label}.png`;
        const file = new File([pngBlob], fileName, { type: 'image/png' });

        const formData = new FormData();
        formData.append('name', folderName);
        formData.append('label', label);
        formData.append('avatar', file);
        formData.append('spriteName', spriteName || label);

        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders({ omitContentType: true })
            : {};

        const res = await fetch('/api/sprites/upload', {
            method: 'POST',
            headers,
            body: formData,
            cache: 'no-cache',
        });
        if (!res.ok) throw new Error(`Sprite upload failed (${res.status})`);

        this.invalidateSpriteCache(folderName);
        await this.getSpritesForFolder(folderName, true);

        const exprMod = await this._loadNativeExpressionsModule();
        if (typeof exprMod?.sendExpressionCall === 'function') {
            try { await exprMod.sendExpressionCall(folderName, label, { force: true }); } catch { /* optional */ }
        }
        return true;
    },

    async deleteSprite(folderName, label, spriteName = null) {
        const targetFolder = String(folderName || '').trim();
        const targetSprite = String(spriteName || label || '').trim();
        const targetLabel = String(label || spriteName || '').trim();
        if (!targetFolder || !targetSprite) {
            throw new Error('缺少角色目录名或立绘名称');
        }
        const ctx = this.getContext();
        const headers = typeof ctx.getRequestHeaders === 'function'
            ? ctx.getRequestHeaders()
            : { 'Content-Type': 'application/json' };
        const res = await fetch('/api/sprites/delete', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                name: targetFolder,
                label: targetLabel,
                spriteName: targetSprite,
            }),
            cache: 'no-cache',
        });
        if (!res.ok) throw new Error(`Sprite delete failed (${res.status})`);
        this.invalidateSpriteCache(targetFolder);
        await this.getSpritesForFolder(targetFolder, true);
        return true;
    },

    async renameSprite(folderName, pngBlob, oldLabel, oldSpriteName, newLabel, newSpriteName = null) {
        const targetFolder = String(folderName || '').trim();
        const prevSprite = String(oldSpriteName || oldLabel || '').trim();
        const nextSprite = String(newSpriteName || newLabel || '').trim();
        const nextLabel = String(newLabel || nextSprite).trim();
        if (!targetFolder || !prevSprite || !nextSprite || !pngBlob) {
            throw new Error('重命名参数不完整');
        }
        await this.uploadSprite(targetFolder, nextLabel, pngBlob, nextSprite);
        if (nextSprite !== prevSprite) {
            await this.deleteSprite(targetFolder, oldLabel || prevSprite, prevSprite);
        }
        return true;
    },

    async triggerExternalExpression(speaker, expression, { force = false } = {}) {
        if (!expression) return false;
        const ctx = this.getContext();
        const resolved = this.resolveCharacter(speaker);
        const folder = resolved
            ? this.resolveSpriteFolderName(resolved.name, resolved.avatar)
            : this.resolveSpriteFolderName(speaker);
        if (!folder) return false;

        // Silently bail out if this character has no local sprites at all (prevents SillyTavern/Prome warning toasts)
        const available = await this.getAvailableExpressionLabels(resolved?.name || speaker);
        if (!available.length) return false;

        const actorKey = resolved?.actorId || (folder || speaker || 'default').toLowerCase();
        const prev = this._lastAppliedExpression.get(actorKey);
        const bestExpr = await this.resolveBestExpression(resolved?.name || speaker, expression, {
            lastApplied: prev?.folder === folder ? prev.expression : '',
        });
        if (!force && prev && prev.folder === folder && prev.expression.toLowerCase() === bestExpr.toLowerCase()) {
            return true;
        }

        // Route 1: Prome-VN-Extension active
        if (this._isPromeActive() && ctx.SlashCommandParser?.commands?.['prome-expression']) {
            const exec = ctx.executeSlashCommandsWithOptions;
            if (typeof exec === 'function') {
                const actorArg = resolved?.actorId ? `actor="${resolved.actorId}" ` : '';
                try {
                    await exec(`/prome-expression ${actorArg}${bestExpr}`, { handleParserErrors: false, showOutput: false });
                    this._lastAppliedExpression.set(actorKey, { folder, expression: bestExpr });
                    return true;
                } catch { /* fall through */ }
            }
        }

        // Native SillyTavern expressions extension only renders AI character sprites; skip for user persona
        if (resolved?.isUser) return false;

        // Route 2: Direct SillyTavern native expressions module call
        const exprMod = await this._loadNativeExpressionsModule();
        if (typeof exprMod?.sendExpressionCall === 'function' && folder) {
            try {
                await exprMod.sendExpressionCall(folder, bestExpr, { force: true });
                this._lastAppliedExpression.set(actorKey, { folder, expression: bestExpr });
                return true;
            } catch { /* fall through */ }
        }

        // Route 3: Slash command fallback
        if (typeof ctx.executeSlashCommandsWithOptions === 'function') {
            try {
                await ctx.executeSlashCommandsWithOptions(`/emote ${bestExpr}`, { handleParserErrors: false, showOutput: false });
                this._lastAppliedExpression.set(actorKey, { folder, expression: bestExpr });
                return true;
            } catch { /* ignore */ }
        }
        return false;
    },

    getSpeakerAvatarUrl(speaker) {
        const ctx = this.getContext();
        const resolved = this.resolveCharacter(speaker);
        if (!resolved) return { name: speaker, avatarUrl: null };
        if (resolved.isUser) {
            const toPersonaThumb = (file) => {
                if (!file) return null;
                return typeof ctx?.getThumbnailUrl === 'function'
                    ? ctx.getThumbnailUrl('persona', file)
                    : `/thumbnail?type=persona&file=${encodeURIComponent(file)}`;
            };
            let avatarUrl = null;
            if (ctx?.user_avatar) {
                avatarUrl = toPersonaThumb(ctx.user_avatar);
            }
            if (!avatarUrl) {
                const selContainer = document.querySelector('#user_avatar_block .avatar-container.selected');
                const selFile = selContainer?.getAttribute('data-avatar-id') || selContainer?.getAttribute('data-avatar');
                const selImg = selContainer?.querySelector('img')?.getAttribute('src');
                avatarUrl = selImg || toPersonaThumb(selFile) || null;
            }
            if (!avatarUrl) {
                const userSlot = document.querySelector('#prome-stage .prome-actor-slot[data-actor-id^="persona:"]');
                const personaFile = userSlot?.getAttribute('data-actor-id')?.slice('persona:'.length);
                if (personaFile) avatarUrl = toPersonaThumb(personaFile);
            }
            if (!avatarUrl) {
                const domUserImg = document.querySelector('#chat .mes[is_user="true"] .mesAvatarWrapper .avatar img');
                avatarUrl = domUserImg?.getAttribute('src') || null;
            }
            if (!avatarUrl) {
                const pu = ctx?.powerUserSettings;
                const userNameLower = String(resolved.name || ctx?.name1 || '').trim().toLowerCase();
                let personaFile = ctx?.chatMetadata?.persona || '';
                if (!personaFile && pu?.personas && userNameLower) {
                    const matched = Object.entries(pu.personas).find(([, n]) => String(n || '').trim().toLowerCase() === userNameLower);
                    if (matched) personaFile = matched[0];
                }
                if (!personaFile && pu?.default_persona) {
                    personaFile = pu.default_persona;
                }
                if (personaFile) avatarUrl = toPersonaThumb(personaFile);
            }
            return { name: resolved.name || speaker, avatarUrl };
        }
        if (resolved.avatar && resolved.avatar !== 'none') {
            const avatarUrl = typeof ctx?.getThumbnailUrl === 'function'
                ? ctx.getThumbnailUrl('avatar', resolved.avatar)
                : `/thumbnail?type=avatar&file=${encodeURIComponent(resolved.avatar)}`;
            return { name: resolved.name || speaker, avatarUrl };
        }
        return { name: resolved.name || speaker, avatarUrl: null };
    },

    syncFloorAvatar(mesId, speaker, { hideNarrator = false } = {}) {
        if (mesId === null || mesId === undefined || Number.isNaN(Number(mesId))) return false;
        const mesEl = document.querySelector(`#chat .mes[mesid="${Number(mesId)}"]`);
        if (!mesEl) return false;
        const imgEl = mesEl.querySelector('.mesAvatarWrapper .avatar img');
        const nameEl = mesEl.querySelector('.mes_block .ch_name .name_text');
        if (imgEl && mesEl.dataset.stgeOrigAvatar === undefined) mesEl.dataset.stgeOrigAvatar = imgEl.getAttribute('src') || '';
        if (nameEl && mesEl.dataset.stgeOrigName === undefined) mesEl.dataset.stgeOrigName = nameEl.textContent || '';
        if (!speaker) {
            if (imgEl && mesEl.dataset.stgeOrigAvatar) imgEl.src = mesEl.dataset.stgeOrigAvatar;
            if (nameEl && mesEl.dataset.stgeOrigName !== undefined) nameEl.textContent = mesEl.dataset.stgeOrigName;
            mesEl.classList.toggle('stge-is-narration', Boolean(hideNarrator));
            return true;
        }
        mesEl.classList.remove('stge-is-narration');
        const { name, avatarUrl } = this.getSpeakerAvatarUrl(speaker);
        if (nameEl && name) nameEl.textContent = name;
        if (imgEl) {
            if (avatarUrl) imgEl.src = avatarUrl;
            else if (mesEl.dataset.stgeOrigAvatar) imgEl.src = mesEl.dataset.stgeOrigAvatar;
        }
        return true;
    },

    async restoreSpritesFromSnapshot(snapshot, { force = true } = {}) {
        const sprites = snapshot?.activeSprites;
        const entries = (sprites && typeof sprites === 'object') ? Object.entries(sprites) : [];
        const targetVisibleIds = new Set();
        const targetInfoByActorId = new Map();
        let hasVisibleNative = false;

        for (const [speaker, info] of entries) {
            if (info?.visible === false) continue;
            const resolved = this.resolveCharacter(speaker);
            const actorId = this._resolvePromeActorId(speaker) || (resolved?.isUser ? 'persona' : null);
            if (actorId) {
                targetVisibleIds.add(actorId);
                targetInfoByActorId.set(actorId, info || {});
            }
            if (!resolved?.isUser) hasVisibleNative = true;
        }

        // Synchronously align whitelist & layout in-place (without clearing stage layout first)
        // so already-visible target sprites never jump back to default center or flash.
        const allEnterExit = ['stge-prome-fade-in', 'stge-enter-slide-left', 'stge-enter-slide-right', 'stge-exit-slide-left', 'stge-exit-slide-right'];
        this._allSpritesHidden = true;
        this._shownActorIds.clear();
        this._hiddenActorIds.clear();
        for (const id of targetVisibleIds) this._shownActorIds.add(id);
        this._ensurePromeStageObserver();

        const promeStage = document.getElementById('prome-stage');
        const nativeHolder = document.querySelector('#expression-holder, .expression-holder');
        if (promeStage) promeStage.classList.add('stge-no-transition');
        if (nativeHolder) nativeHolder.classList.add('stge-no-transition');

        document.querySelectorAll('#prome-stage .prome-actor-slot').forEach((slot) => {
            if (slot._stgeExitTimer) { clearTimeout(slot._stgeExitTimer); slot._stgeExitTimer = null; }
            if (slot._stgeEnterTimer) { clearTimeout(slot._stgeEnterTimer); slot._stgeEnterTimer = null; }
            const actorId = slot.dataset.actorId || '';
            if (this._isActorIdShown(actorId)) {
                slot.classList.remove('stge-prome-hidden', ...allEnterExit);
                slot.classList.add('stge-prome-visible');
                const info = targetInfoByActorId.get(actorId) || (actorId.startsWith('persona:') ? targetInfoByActorId.get('persona') : null);
                const pct = info?.position ? resolvePositionPercent(info.position) : null;
                if (pct !== null) {
                    slot.dataset.stgePos = String(info.position).trim().toLowerCase();
                    slot.dataset.stgeTargetX = String(pct);
                } else {
                    delete slot.dataset.stgePos;
                    delete slot.dataset.stgeTargetX;
                    slot.style.removeProperty('--stge-pos-x');
                }
                const dist = info?.distance ? String(info.distance).trim().toLowerCase() : '';
                if (STAGE_DISTANCES.includes(dist)) {
                    slot.dataset.stgeDist = dist;
                } else {
                    delete slot.dataset.stgeDist;
                }
                const frm = info?.frame ? String(info.frame).trim().toLowerCase() : 'bust';
                slot.dataset.stgeFrame = STAGE_FRAMES.includes(frm) ? frm : 'bust';
                if (info?.silhouette) {
                    slot.dataset.stgeSilhouette = 'on';
                } else {
                    delete slot.dataset.stgeSilhouette;
                }
            } else {
                slot.classList.remove('stge-prome-visible', ...allEnterExit);
                slot.classList.add('stge-prome-hidden');
                delete slot.dataset.stgePos;
                delete slot.dataset.stgeTargetX;
                delete slot.dataset.stgeDist;
                delete slot.dataset.stgeSilhouette;
                slot.style.removeProperty('--stge-pos-x');
                if (actorId) this._hiddenActorIds.add(actorId);
            }
        });
        if (!hasVisibleNative) {
            const holder = document.querySelector('#expression-holder, .expression-holder');
            if (holder) {
                holder.style.display = 'none';
                delete holder.dataset.stgePos;
                delete holder.dataset.stgeDist;
                delete holder.dataset.stgeFrame;
                delete holder.dataset.stgeSilhouette;
                holder.style.removeProperty('--stge-pos-x');
            }
        }
        this._syncPromeStageLayout();
        if (promeStage) void promeStage.offsetWidth;
        if (nativeHolder) void nativeHolder.offsetWidth;
        const releaseNoTransition = () => {
            if (promeStage) promeStage.classList.remove('stge-no-transition');
            if (nativeHolder) nativeHolder.classList.remove('stge-no-transition');
        };
        if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => requestAnimationFrame(releaseNoTransition));
        } else {
            setTimeout(releaseNoTransition, 32);
        }

        if (entries.length === 0) return;
        await Promise.all(entries.map(async ([speaker, info]) => {
            if (info?.costume !== undefined) {
                await this.setCostumeOverride(speaker, info.costume || null);
            }
            if (info?.visible === false) {
                await this.setSpriteVisibility(speaker, false);
                return;
            }
            await this.setSpriteVisibility(speaker, true, null, info?.position || null, info?.distance || null, {
                transition: 'none',
                silhouette: Boolean(info?.silhouette),
            });
            this.setSpriteFrame(speaker, info?.frame || 'bust');
            if (info?.expression) {
                await this.triggerExternalExpression(speaker, info.expression, { force });
            }
        }));
        if (snapshot?.lastSpeaker && snapshot.activeSprites?.[snapshot.lastSpeaker]?.visible !== false) {
            await this.focusPromeSpeaker(snapshot.lastSpeaker);
        }
    },

    async preloadExpressionsForCues(cues) {
        if (!Array.isArray(cues) || cues.length === 0 || typeof Image === 'undefined') return;
        const pairs = new Map();
        const collect = (c) => {
            if (!c) return;
            if ((c.type === 'dialogue' || c.type === 'expression' || c.type === 'show') && c.speaker && c.expression) {
                const key = `${c.speaker}::${c.expression}`.toLowerCase();
                if (!pairs.has(key)) pairs.set(key, { speaker: c.speaker, expression: c.expression });
            }
        };
        for (const cue of cues) {
            collect(cue);
            for (const ic of (cue?.inlineCues || [])) collect(ic?.cue);
        }
        for (const { speaker, expression } of pairs.values()) {
            try {
                const url = await this.resolveSpriteUrl(speaker, expression);
                if (!url || this._preloadedUrls.has(url)) continue;
                this._preloadedUrls.add(url);
                if (this._preloadedUrls.size > 160) this._preloadedUrls.clear();
                const img = new Image();
                img.decoding = 'async';
                img.src = url;
            } catch { /* ignore */ }
        }
    },

    getDefaultExpressions() {
        return [...DEFAULT_EXPRESSIONS];
    },
};
