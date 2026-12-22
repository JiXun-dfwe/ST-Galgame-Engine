import { escapeHtml } from '../core/utils.js';
import {
    parseScriptWithErrors,
    parseGalDataCues,
} from '../core/script-parser.js';
import {
    resolveScopedCustomDirectives,
    searchDirectiveSpecs,
    DIRECTIVE_CATEGORY_LABELS,
} from '../core/directive-registry.js';
import { resolveLatestSnapshot } from '../core/state-snapshot.js';
import { FloorController } from '../engine/floor-controller.js';

const CATEGORY_LABELS = DIRECTIVE_CATEGORY_LABELS;

export function createDirectiveConsole({
    getSettings,
    runtime,
    getContext,
    restoreSnapshot,
    openDirectivesTab,
}) {
    let debugMode = false;
    let savedSnapshot = null;
    let savedMesId = null;
    let sandboxController = null;

    const history = [];
    let historyCursor = -1;

    let acOpen = false;
    let acItems = [];
    let acIndex = 0;
    let acTokenRange = null; // { start, end }
    let acQuery = '';

    let barEl = null;
    let previewEl = null;
    let previewTextEl = null;
    let previewSpeakerEl = null;
    let statusEl = null;
    let acEl = null;
    let toggleBtnEl = null;

    const getTextarea = () => document.getElementById('send_textarea');
    const getSendBtn = () => document.getElementById('send_but');

    const notify = (msg, type = 'info') => {
        if (statusEl) {
            statusEl.textContent = msg;
            statusEl.dataset.level = type;
        }
        if (window.toastr && type === 'error') {
            window.toastr.warning(msg, '舞台调试模式');
        }
    };

    const stopSandbox = () => {
        if (sandboxController) {
            sandboxController.destroy?.();
            sandboxController = null;
        }
        if (previewEl) {
            previewEl.classList.remove('is-visible');
        }
    };

    const captureCurrentSnapshot = () => {
        const ctx = getContext?.() || {};
        const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
        let targetIdx = runtime.dialoguePlayer?.activeMesId;
        if (targetIdx === null || targetIdx === undefined || Number.isNaN(Number(targetIdx))) {
            targetIdx = chat.length - 1;
            for (let i = chat.length - 1; i >= 0; i--) {
                if (!chat[i]?.is_user) { targetIdx = i; break; }
            }
        }
        const s = getSettings();
        const customDirectives = resolveScopedCustomDirectives(s, ctx);
        savedMesId = targetIdx >= 0 ? targetIdx : null;
        const baseSnap = resolveLatestSnapshot(chat, Math.max(0, targetIdx), (text, mesIdx) => parseGalDataCues(text, {
            preSanitizePatterns: s.preSanitizePatterns,
            statusDrawerPatterns: s.statusDrawerPatterns,
            customDirectives,
            seedPrefix: String(chat[mesIdx]?.send_date || mesIdx),
        }));
        const sr = runtime.stageRenderer;
        const am = runtime.audioManager;
        const liveAudio = am?.captureAudioState?.() || {};
        const cgVisible = Boolean(sr?.activeCg && sr?.cgLayerEl?.classList?.contains('is-visible'));
        savedSnapshot = {
            ...(baseSnap || {}),
            bg: sr?.currentBgTag ?? baseSnap?.bg ?? null,
            activeCg: cgVisible ? { ...sr.activeCg } : null,
            activePortrait: sr?.activePortrait ? { ...sr.activePortrait } : null,
            filter: sr?.activeFilter || 'off',
            overlay: sr?.overlayLayerEl?.dataset?.overlay || null,
            spotlight: sr?._activeSpotlight ? { ...sr._activeSpotlight } : null,
            bgBlur: Number(sr?._activeBgBlur) || 0,
            weather: sr?.activeWeather ? { ...sr.activeWeather } : null,
            camera: sr?.cameraState ? { ...sr.cameraState } : null,
            bgm: liveAudio.bgm ?? null,
            amb: liveAudio.amb ?? null,
        };
    };

    const restoreSavedSnapshot = async () => {
        stopSandbox();
        if (savedSnapshot && typeof restoreSnapshot === 'function') {
            await restoreSnapshot(savedSnapshot, savedMesId);
            notify('已还原至进入调试前的舞台快照', 'ok');
        }
    };

    const ensureBar = () => {
        if (barEl && document.body.contains(barEl)) return barEl;
        const form = document.getElementById('send_form') || getTextarea()?.parentElement;
        if (!form) return null;

        barEl = document.createElement('div');
        barEl.id = 'stge-debug-bar';
        barEl.className = 'stge-debug-bar';
        barEl.innerHTML = `
            <div class="stge-debug-bar-row">
                <span class="stge-debug-badge"><i class="fa-solid fa-terminal"></i> 舞台调试模式</span>
                <span class="stge-debug-status" data-level="info">输入 @指令 或测试脚本回车直接预览，不发给 AI</span>
                <div class="stge-debug-actions">
                    <label class="stge-debug-live-slash" title="勾选后，调试模式中的 @slash(...) 会真实执行酒馆斜杠命令；默认空跑预览防止误切角色或发消息"><input type="checkbox" id="stge-debug-live-slash" /> 真跑 /</label>
                    <button type="button" class="menu_button stge-debug-act" data-act="library" title="打开指令库"><i class="fa-solid fa-book"></i> 指令库</button>
                    <button type="button" class="menu_button stge-debug-act" data-act="restore" title="还原进入调试前的舞台快照"><i class="fa-solid fa-rotate-left"></i> 还原快照</button>
                    <button type="button" class="menu_button stge-debug-act is-exit" data-act="exit" title="退出调试模式并还原舞台"><i class="fa-solid fa-xmark"></i> 退出</button>
                </div>
            </div>
            <div class="stge-debug-preview">
                <span class="stge-debug-preview-speaker"></span>
                <span class="stge-debug-preview-text"></span>
                <div class="stge-debug-preview-btns">
                    <button type="button" class="menu_button stge-debug-act" data-act="next"><i class="fa-solid fa-forward-step"></i> 下一句</button>
                    <button type="button" class="menu_button stge-debug-act" data-act="stop-preview"><i class="fa-solid fa-stop"></i></button>
                </div>
            </div>
        `;
        const host = form.parentElement || document.getElementById('form_sheld');
        if (host && host !== form) host.insertBefore(barEl, form);
        else form.insertBefore(barEl, form.firstChild);
        statusEl = barEl.querySelector('.stge-debug-status');
        previewEl = barEl.querySelector('.stge-debug-preview');
        previewSpeakerEl = barEl.querySelector('.stge-debug-preview-speaker');
        previewTextEl = barEl.querySelector('.stge-debug-preview-text');

        barEl.addEventListener('click', (e) => {
            const btn = e.target.closest('[data-act]');
            if (!btn) return;
            const act = btn.dataset.act;
            if (act === 'library') openDirectivesTab?.();
            else if (act === 'restore') restoreSavedSnapshot();
            else if (act === 'exit') exitDebugMode();
            else if (act === 'next') sandboxController?.advance(false);
            else if (act === 'stop-preview') stopSandbox();
        });
        return barEl;
    };

    const ensureAutocompleteEl = () => {
        if (acEl && document.body.contains(acEl)) return acEl;
        acEl = document.createElement('div');
        acEl.id = 'stge-at-autocomplete';
        acEl.className = 'stge-at-autocomplete';
        acEl.addEventListener('mousedown', (e) => {
            e.preventDefault();
            const item = e.target.closest('.item[data-idx]');
            if (!item) return;
            const idx = Number(item.dataset.idx);
            if (!Number.isNaN(idx) && acItems[idx]) {
                applyAutocomplete(acItems[idx]);
            }
        });
        acEl.addEventListener('mouseover', (e) => {
            const item = e.target.closest('.item[data-idx]');
            if (!item) return;
            const idx = Number(item.dataset.idx);
            if (!Number.isNaN(idx) && idx !== acIndex && acItems[idx]) {
                selectAutocompleteIndex(idx, { scroll: false });
            }
        });
        document.body.appendChild(acEl);
        return acEl;
    };

    const closeAutocomplete = () => {
        acOpen = false;
        acItems = [];
        acTokenRange = null;
        if (acEl) acEl.classList.remove('is-open');
    };

    const highlightMatch = (text, q) => {
        const safe = escapeHtml(text);
        if (!q) return safe;
        const idx = text.toLowerCase().indexOf(q.toLowerCase());
        if (idx < 0) return safe;
        return escapeHtml(text.slice(0, idx))
            + '<span class="matched">' + escapeHtml(text.slice(idx, idx + q.length)) + '</span>'
            + escapeHtml(text.slice(idx + q.length));
    };

    const buildDetailInnerHtml = (active) => {
        if (!active) return '';
        const cat = CATEGORY_LABELS[active.category] || active.category;
        const metaParts = [
            cat,
            active.isBuiltin ? '内置' : '自定义',
            active.supportsLines ? '支持 lines=N' : '',
            active.inlineAllowed ? '可句内' : '仅独立行',
        ].filter(Boolean).join(' · ');
        return `
            <div class="stge-ac-detail-sig">${escapeHtml(active.signature)}</div>
            <div class="stge-ac-detail-meta">${escapeHtml(metaParts)}</div>
            <div class="stge-ac-detail-desc">${escapeHtml(active.description)}</div>
            <div class="stge-ac-detail-ex"><span class="stge-ac-ex-label">示例</span><code>${escapeHtml(active.example)}</code></div>
        `;
    };

    const selectAutocompleteIndex = (nextIdx, { scroll = true } = {}) => {
        if (!acEl || !acOpen) return;
        const visibleCount = Math.min(50, acItems.length);
        if (visibleCount === 0) return;
        const clamped = ((nextIdx % visibleCount) + visibleCount) % visibleCount;
        acIndex = clamped;

        const prev = acEl.querySelector('.item.selected');
        if (prev) prev.classList.remove('selected');
        const next = acEl.querySelector(`.item[data-idx="${clamped}"]`);
        if (next) {
            next.classList.add('selected');
            if (scroll) {
                const anchor = next.querySelector('.specs') || next.firstElementChild;
                anchor?.scrollIntoView({ block: 'nearest' });
            }
        }
        const detailBox = acEl.querySelector('.stge-ac-details');
        if (detailBox && acItems[clamped]) {
            detailBox.innerHTML = buildDetailInnerHtml(acItems[clamped]);
        }
    };

    const renderAutocomplete = () => {
        const el = ensureAutocompleteEl();
        const ta = getTextarea();
        if (!ta || acItems.length === 0) {
            closeAutocomplete();
            return;
        }
        const anchorEl = (debugMode && barEl && barEl.classList.contains('is-open')) ? barEl : ta;
        const rect = anchorEl.getBoundingClientRect();
        const visibleItems = acItems.slice(0, 50);
        if (acIndex >= visibleItems.length) acIndex = 0;

        const maxW = Math.min(Math.max(460, rect.width), window.innerWidth - 16);
        el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - maxW - 8))}px`;
        el.style.width = `${maxW}px`;
        el.style.bottom = `${Math.max(8, window.innerHeight - rect.top + 4)}px`;

        const active = visibleItems[acIndex] || visibleItems[0];
        const listHtml = visibleItems.map((spec, idx) => {
            const optType = spec.isBuiltin ? 'command' : 'macro';
            const badge = spec.isBuiltin ? '@' : 'fn';
            return `<li class="item ${idx === acIndex ? 'selected' : ''}" data-idx="${idx}" data-option-type="${optType}">
                <span class="type">${badge}</span>
                <span class="specs"><span class="name">@${highlightMatch(spec.name, acQuery)}</span></span>
                <span class="help">${escapeHtml(spec.description)}</span>
            </li>`;
        }).join('');

        const detailHtml = `<div class="autoComplete-details stge-ac-details">${buildDetailInnerHtml(active)}</div>`;
        el.innerHTML = `<ul class="autoComplete stge-ac-ul">${listHtml}</ul>${detailHtml}`;
        el.classList.add('is-open');
        acOpen = true;
        const selAnchor = el.querySelector('.item.selected > .specs');
        selAnchor?.scrollIntoView({ block: 'nearest' });
    };
    const applyAutocomplete = (spec) => {
        const ta = getTextarea();
        if (!ta || !spec || !acTokenRange) return;
        const val = ta.value || '';
        const before = val.slice(0, acTokenRange.start);
        const after = val.slice(acTokenRange.end);
        const insert = (spec.allowBare && (!spec.params || spec.params.length === 0) && spec.name === 'endbranch')
            ? `@${spec.name} `
            : `@${spec.name}()`;
        const caretPos = insert.endsWith('()')
            ? before.length + insert.length - 1
            : before.length + insert.length;
        ta.value = before + insert + after;
        ta.focus();
        ta.setSelectionRange(caretPos, caretPos);
        closeAutocomplete();
        ta.dispatchEvent(new Event('input', { bubbles: true }));
    };

    const updateAutocompleteFromTextarea = () => {
        const s = getSettings();
        if (!debugMode && s.atAutocompleteAlways === false) {
            closeAutocomplete();
            return;
        }
        const ta = getTextarea();
        if (!ta || document.activeElement !== ta) {
            closeAutocomplete();
            return;
        }
        const caret = ta.selectionStart ?? 0;
        const before = (ta.value || '').slice(0, caret);
        const m = /(?:^|[\s「『"“(（])@([a-zA-Z0-9_\u4e00-\u9fff]*)$/.exec(before);
        if (!m) {
            closeAutocomplete();
            return;
        }
        const query = m[1] || '';
        const atPos = caret - query.length - 1;
        const ctx = getContext?.() || {};
        const customDirectives = resolveScopedCustomDirectives(s, ctx);
        const matches = searchDirectiveSpecs(query, customDirectives);
        if (matches.length === 0) {
            closeAutocomplete();
            return;
        }
        acItems = matches;
        acIndex = 0;
        acQuery = query;
        acTokenRange = { start: atPos, end: caret };
        renderAutocomplete();
    };

    const executeDebugInput = (rawText) => {
        const input = String(rawText || '').trim();
        if (!input) return;
        if (history[history.length - 1] !== input) history.push(input);
        historyCursor = history.length;

        const ctx = getContext?.() || {};
        const s = getSettings();
        const customDirectives = resolveScopedCustomDirectives(s, ctx);
        const wrapped = /<vn_script>/i.test(input) ? input : `<vn_script>\n${input}\n</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(wrapped, {
            defaultSpeaker: ctx.name2 || '',
            customDirectives,
            seedPrefix: `debug_${Date.now()}`,
        });

        if (errors.length > 0) {
            const firstErr = errors[0];
            notify(`语法提示：${firstErr.reason} (${firstErr.raw})`, 'error');
        }
        if (cues.length === 0) {
            if (errors.length === 0) notify('未解析到可执行指令', 'error');
            return;
        }

        const liveSlash = Boolean(barEl?.querySelector('#stge-debug-live-slash')?.checked);
        let dryRunSlashCount = 0;
        const tagSlashCues = (list) => {
            for (const c of list || []) {
                if (c?.type === 'slash' || c?.type === 'jump') {
                    c._debugDryRun = !liveSlash;
                    c._debugForceSlash = liveSlash;
                    if (!liveSlash) dryRunSlashCount += 1;
                }
                if (Array.isArray(c?.inlineCues)) tagSlashCues(c.inlineCues);
            }
        };
        tagSlashCues(cues);

        const hasBlockingOrTimed = cues.some(c => c.blocking || c.type === 'wait');
        if (!hasBlockingOrTimed) {
            for (const cue of cues) {
                if (cue?.type === 'textstyle') {
                    if (previewEl) previewEl.classList.add('is-visible');
                    if (previewSpeakerEl) previewSpeakerEl.textContent = '文字特效预览：';
                    if (previewTextEl) {
                        previewTextEl.dataset.textStyle = cue.style || 'normal';
                        previewTextEl.textContent = `当前 @textstyle(${cue.style || 'normal'}) 视觉效果示例`;
                    }
                    continue;
                }
                runtime.dialoguePlayer?.handleCue?.(cue, null, savedMesId);
            }
            if (errors.length === 0) {
                notify(dryRunSlashCount > 0 ? `已预览 ${cues.length} 条（${dryRunSlashCount} 条 @slash 空跑，勾选「真跑 /」可实际执行）` : `已执行 ${cues.length} 条舞台指令`, 'ok');
            }
            return;
        }

        stopSandbox();
        if (previewEl) previewEl.classList.add('is-visible');
        sandboxController = new FloorController({
            getTypewriterSpeed: () => Number(getSettings().typewriterSpeed) || 36,
            isPunctuationPauseEnabled: () => getSettings().punctuationPause !== false,
            setCueMeta: (meta) => {
                if (previewSpeakerEl) {
                    previewSpeakerEl.textContent = meta?.speaker ? `${meta.speaker}：` : '旁白：';
                }
            },
            setText: (text) => {
                if (previewTextEl) previewTextEl.textContent = text || '';
            },
            setTextStyle: (style) => {
                if (previewTextEl) previewTextEl.dataset.textStyle = style || 'normal';
            },
            onCue: (cue, nextSpeakable) => {
                runtime.dialoguePlayer?.handleCue?.(cue, nextSpeakable, savedMesId);
            },
            onReachEnd: () => {
                notify('沙盒剧本播放完毕（点「还原快照」可复原舞台）', 'ok');
                return false;
            },
        });
        sandboxController.setCues(cues);
        sandboxController.advance(false);
        if (errors.length === 0) {
            notify(`沙盒预览中（共 ${cues.length} 条 cue，点「下一句」继续）`, 'ok');
        }
    };

    const syncToggleUi = () => {
        const ta = getTextarea();
        if (ta) ta.classList.toggle('stge-debug-active', debugMode);
        if (barEl) barEl.classList.toggle('is-open', debugMode);
        if (toggleBtnEl) toggleBtnEl.classList.toggle('is-active', debugMode);
        window.dispatchEvent(new CustomEvent('stge-debug-mode-changed', { detail: { active: debugMode } }));
    };

    const enterDebugMode = (prefillText = '') => {
        if (!debugMode) {
            captureCurrentSnapshot();
            debugMode = true;
            ensureBar();
            syncToggleUi();
            notify('已进入舞台调试模式 · 回车直接作用于当前舞台，退出自动还原快照', 'ok');
        }
        const ta = getTextarea();
        if (ta) {
            if (prefillText) {
                ta.value = prefillText;
                ta.dispatchEvent(new Event('input', { bubbles: true }));
                ta.setSelectionRange(ta.value.length, ta.value.length);
            }
            ta.focus();
        }
    };

    const exitDebugMode = async () => {
        if (!debugMode) return;
        debugMode = false;
        stopSandbox();
        closeAutocomplete();
        syncToggleUi();
        try {
            await restoreSavedSnapshot();
        } catch (err) {
            console.error('[ST-Galgame-Engine] restoreSavedSnapshot error:', err);
        } finally {
            savedSnapshot = null;
            savedMesId = null;
        }
    };

    const toggleDebugMode = () => {
        if (debugMode) exitDebugMode();
        else enterDebugMode();
    };

    const onKeyDownCapture = (e) => {
        const ta = getTextarea();
        if (!ta || e.target !== ta) return;

        if (acOpen) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                selectAutocompleteIndex(acIndex + 1, { scroll: true });
                return;
            }
            if (e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                selectAutocompleteIndex(acIndex - 1, { scroll: true });
                return;
            }
            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                e.preventDefault();
                e.stopPropagation();
                applyAutocomplete(acItems[acIndex] || acItems[0]);
                return;
            }
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeAutocomplete();
                return;
            }
        }

        if (!debugMode) return;

        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            exitDebugMode();
            return;
        }
        if (e.key === 'ArrowUp' && !e.shiftKey && !ta.value.includes('\n') && history.length > 0) {
            e.preventDefault();
            historyCursor = Math.max(0, historyCursor - 1);
            ta.value = history[historyCursor] || '';
            return;
        }
        if (e.key === 'ArrowDown' && !e.shiftKey && !ta.value.includes('\n') && history.length > 0) {
            e.preventDefault();
            historyCursor = Math.min(history.length, historyCursor + 1);
            ta.value = history[historyCursor] || '';
            return;
        }
        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
            e.preventDefault();
            e.stopImmediatePropagation();
            const val = ta.value;
            ta.value = '';
            ta.dispatchEvent(new Event('input', { bubbles: true }));
            executeDebugInput(val);
        }
    };

    const onSendClickCapture = (e) => {
        if (!debugMode) return;
        const sendBtn = getSendBtn();
        if (!sendBtn || (e.target !== sendBtn && !sendBtn.contains(e.target))) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        const ta = getTextarea();
        if (!ta) return;
        const val = ta.value;
        ta.value = '';
        ta.dispatchEvent(new Event('input', { bubbles: true }));
        executeDebugInput(val);
    };

    const mountToggleButton = () => {
        if (toggleBtnEl && document.body.contains(toggleBtnEl)) return;
        const leftForm = document.getElementById('leftSendForm');
        if (!leftForm) return;
        toggleBtnEl = document.createElement('div');
        toggleBtnEl.id = 'stge-debug-toggle-btn';
        toggleBtnEl.className = 'fa-solid fa-terminal interactable stge-debug-toggle-btn';
        toggleBtnEl.title = '切换 Galgame 舞台调试模式（直接输入 @指令 预览效果）';
        toggleBtnEl.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            toggleDebugMode();
        });
        leftForm.appendChild(toggleBtnEl);
        syncToggleUi();
    };

    let _mounted = false;
    const onDocInput = (e) => {
        if (e.target === getTextarea()) updateAutocompleteFromTextarea();
    };
    const onDocKeyUp = (e) => {
        if (e.target === getTextarea() && !['ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
            updateAutocompleteFromTextarea();
        }
    };
    const onDocClick = (e) => {
        const ta = getTextarea();
        if (e.target === ta) {
            updateAutocompleteFromTextarea();
        } else if (acOpen && acEl && !acEl.contains(e.target)) {
            closeAutocomplete();
        }
    };
    const destroy = () => {
        if (!_mounted) return;
        _mounted = false;
        document.removeEventListener('keydown', onKeyDownCapture, true);
        document.removeEventListener('click', onSendClickCapture, true);
        document.removeEventListener('input', onDocInput);
        document.removeEventListener('keyup', onDocKeyUp);
        document.removeEventListener('click', onDocClick);
    };
    const mount = () => {
        if (_mounted) return;
        _mounted = true;
        document.addEventListener('keydown', onKeyDownCapture, true);
        document.addEventListener('click', onSendClickCapture, true);
        document.addEventListener('input', onDocInput);
        document.addEventListener('keyup', onDocKeyUp);
        document.addEventListener('click', onDocClick);
        mountToggleButton();
    };

    return {
        mount,
        destroy,
        mountToggleButton,
        enterDebugMode,
        exitDebugMode,
        toggleDebugMode,
        executeDebugInput,
        isDebugMode: () => debugMode,
    };
}