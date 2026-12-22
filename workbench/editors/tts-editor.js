import { createTtsAudioClipper } from './tts-audio-clipper.js';

export function createTtsEditor({ getSettings, saveSettings, tavernBridge }) {
    let ttsRows = [];
    let otherSectionOpen = null;
    let ttsAutoSaveTimer = null;
    let saveTtsNow = () => {};
    let audioClipper = null;
    let cleanupClipper = () => {};

    function getClipperSpeakerOptions() {
        const activeNames = getCurrentChatSpeakerNames();
        const boundNames = ttsRows.map(r => String(r.speaker || '').trim()).filter(Boolean);
        const seen = new Set();
        const out = [];
        for (const n of activeNames) {
            const low = n.toLowerCase();
            if (seen.has(low)) continue;
            seen.add(low);
            out.push({ value: n, label: `${n}（当前对话）` });
        }
        for (const n of boundNames) {
            const low = n.toLowerCase();
            if (seen.has(low)) continue;
            seen.add(low);
            out.push({ value: n, label: `${n}（已配置）` });
        }
        return out;
    }

    function getCurrentChatSpeakerNames() {
        const ctx = tavernBridge.getContext?.() || {};
        const userName = String(ctx.name1 || '').trim() || 'User';
        const raw = [...(tavernBridge.getActiveCharacters?.() || []).map(c => String(c?.name || '').trim()), userName, 'Narrator'];
        const seen = new Set();
        const out = [];
        for (const n of raw) {
            if (!n) continue;
            const low = n.toLowerCase();
            if (seen.has(low)) continue;
            seen.add(low);
            out.push(n);
        }
        return out;
    }

    const PROMPT_LANG_OPTIONS = [
        ['', '跟随全局'], ['zh', '中文 (zh)'], ['all_zh', '纯中文 (all_zh)'],
        ['ja', '日文 (ja)'], ['all_ja', '纯日文 (all_ja)'], ['en', '英文 (en)'],
        ['yue', '粤语 (yue)'], ['ko', '韩文 (ko)'], ['auto', '自动 (auto)'],
    ];

    function getSovitsBaseKey(modal) {
        const rawUrl = String(modal.querySelector('#stge-wb-tts-sovits-url')?.value || getSettings()?.tts?.endpoints?.gpt_sovits?.url || 'http://127.0.0.1:9880/tts').trim();
        return rawUrl.replace(/\/tts\/?$/i, '').replace(/\/+$/, '').toLowerCase();
    }

    async function uploadRefAudioToSoVits(modal, file) {
        const rawUrl = String(modal.querySelector('#stge-wb-tts-sovits-url')?.value || getSettings()?.tts?.endpoints?.gpt_sovits?.url || 'http://127.0.0.1:9880/tts').trim();
        const uploadUrl = rawUrl.replace(/\/tts\/?$/i, '').replace(/\/+$/, '') + '/upload_ref_audio';
        const fd = new FormData();
        fd.append('file', file);
        let res;
        try {
            res = await fetch(uploadUrl, { method: 'POST', body: fd });
        } catch {
            throw new Error('无法连接 GPT-SoVITS（请确认已启动 api_v2.py 9880 端口）');
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data?.path) {
            throw new Error(data?.message || data?.Exception || `上传失败 HTTP ${res.status}`);
        }
        return data.path;
    }

    async function resolveClipPathForProvider(modal, clip, fallbackName = 'clip') {
        const provider = modal.querySelector('#stge-wb-tts-provider')?.value || 'st_builtin';
        if (provider !== 'gpt_sovits') {
            return { targetPath: clip.url || '', provider, reusedCache: false };
        }
        const endpointKey = getSovitsBaseKey(modal);
        const cachedPath = clip?.sovitsPaths?.[endpointKey];
        if (cachedPath) {
            return { targetPath: cachedPath, provider, reusedCache: true };
        }
        const res = await fetch(clip.url);
        if (!res.ok) throw new Error(`读取本地音频失败 (${res.status})`);
        const blob = await res.blob();
        const safeBase = String(clip.name || fallbackName || 'clip').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'clip';
        const extMatch = String(clip.url || '').match(/\.([a-zA-Z0-9]{2,5})(?:[?#]|$)/);
        const ext = extMatch ? extMatch[1].toLowerCase() : 'wav';
        const file = new File([blob], `${safeBase}.${ext}`, { type: blob.type || 'audio/wav' });
        const uploadedPath = await uploadRefAudioToSoVits(modal, file);
        const s = getSettings();
        if (Array.isArray(s?.tts?.savedRefClips)) {
            const idx = s.tts.savedRefClips.findIndex(c => c.id === clip.id);
            if (idx !== -1) {
                const cur = s.tts.savedRefClips[idx];
                cur.sovitsPaths = { ...(cur.sovitsPaths || {}), [endpointKey]: uploadedPath };
                clip.sovitsPaths = cur.sovitsPaths;
                saveSettings();
            }
        }
        return { targetPath: uploadedPath, provider, reusedCache: false };
    }

    let activePickerEl = null;
    let activePickerAudio = null;
    let activePickerOutsideHandler = null;

    function closeLocalClipPicker() {
        if (activePickerAudio) {
            try { activePickerAudio.pause(); } catch { /* ignore */ }
            activePickerAudio = null;
        }
        if (activePickerOutsideHandler) {
            document.removeEventListener('pointerdown', activePickerOutsideHandler, true);
            activePickerOutsideHandler = null;
        }
        if (activePickerEl) {
            activePickerEl.remove();
            activePickerEl = null;
        }
    }

    function openLocalClipPicker(modal, anchorBtn, onPick) {
        if (activePickerEl && activePickerEl._anchorBtn === anchorBtn) {
            closeLocalClipPicker();
            return;
        }
        closeLocalClipPicker();
        const clips = Array.isArray(getSettings()?.tts?.savedRefClips) ? getSettings().tts.savedRefClips : [];
        const pop = document.createElement('div');
        pop.className = 'stge-tts-lib-picker';
        pop._anchorBtn = anchorBtn;

        const head = document.createElement('div');
        head.className = 'stge-tts-lib-picker-head';
        head.innerHTML = `<span><i class="fa-solid fa-hard-drive"></i> 从本地参考库选择 (${clips.length})</span>`;
        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'menu_button';
        closeBtn.textContent = '×';
        closeBtn.addEventListener('click', closeLocalClipPicker);
        head.appendChild(closeBtn);
        pop.appendChild(head);

        const body = document.createElement('div');
        body.className = 'stge-tts-lib-picker-body';
        if (clips.length === 0) {
            body.innerHTML = '<div class="stge-empty" style="padding:10px;">本地参考音频库为空，请先在下方剪辑并点击「存到本地库」</div>';
        } else {
            for (const clip of clips) {
                const item = document.createElement('div');
                item.className = 'stge-tts-lib-picker-item';

                const playBtn = document.createElement('button');
                playBtn.type = 'button';
                playBtn.className = 'menu_button';
                playBtn.title = '试听';
                playBtn.innerHTML = '<i class="fa-solid fa-play"></i>';
                playBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (activePickerAudio) { try { activePickerAudio.pause(); } catch {} activePickerAudio = null; }
                    const a = new Audio(clip.url);
                    activePickerAudio = a;
                    a.play().catch(() => {});
                });

                const textWrap = document.createElement('div');
                textWrap.className = 'stge-tts-lib-picker-text';
                const t1 = document.createElement('div');
                t1.className = 'stge-tts-lib-picker-name';
                const dur = Number.isFinite(Number(clip.duration)) ? ` (${Number(clip.duration).toFixed(2)}s)` : '';
                t1.textContent = `${clip.name || '未命名音频'}${dur}`;
                const t2 = document.createElement('div');
                t2.className = 'stge-tts-lib-picker-sub';
                t2.textContent = clip.promptText ? `「${clip.promptText}」` : (clip.url || '');
                textWrap.append(t1, t2);

                item.append(playBtn, textWrap);
                item.addEventListener('click', async () => {
                    closeLocalClipPicker();
                    await onPick(clip);
                });
                body.appendChild(item);
            }
        }
        pop.appendChild(body);
        (modal || document.body).appendChild(pop);
        activePickerEl = pop;

        const r = anchorBtn.getBoundingClientRect();
        const popW = Math.min(340, window.innerWidth - 16);
        pop.style.width = `${popW}px`;
        const left = Math.max(8, Math.min(window.innerWidth - popW - 8, r.right - popW));
        const top = (r.bottom + 260 > window.innerHeight && r.top > 200)
            ? Math.max(8, r.top - Math.min(260, pop.offsetHeight || 220) - 4)
            : r.bottom + 4;
        pop.style.left = `${left}px`;
        pop.style.top = `${top}px`;

        activePickerOutsideHandler = (e) => {
            if (!pop.contains(e.target) && !anchorBtn.contains(e.target)) {
                closeLocalClipPicker();
            }
        };
        document.addEventListener('pointerdown', activePickerOutsideHandler, true);
    }

    function buildTtsCard(modal, row, index) {
            const card = document.createElement('div');
            card.className = 'stge-tts-card';

            const top = document.createElement('div');
            top.className = 'stge-tts-card-top';

            const nameInput = document.createElement('input');
            nameInput.type = 'text';
            nameInput.className = 'text_pole';
            nameInput.style.flex = '1';
            nameInput.placeholder = '角色名 (或 Narrator)';
            nameInput.value = row.speaker || '';
            nameInput.addEventListener('input', (e) => { row.speaker = e.target.value; });

            const speedLabel = document.createElement('span');
            speedLabel.className = 'stge-tts-speed-label';
            speedLabel.textContent = '语速';

            const speedInput = document.createElement('input');
            speedInput.type = 'number';
            speedInput.className = 'text_pole stge-tts-speed-input';
            speedInput.min = '0.5';
            speedInput.max = '2.0';
            speedInput.step = '0.05';
            speedInput.value = String(row.speed ?? 1.0);
            speedInput.addEventListener('change', (e) => {
                row.speed = Math.max(0.5, Math.min(2.0, Number(e.target.value) || 1.0));
                e.target.value = String(row.speed);
            });

            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'menu_button';
            delBtn.title = '删除';
            delBtn.innerHTML = '<i class="fa-solid fa-trash-can"></i>';
            delBtn.addEventListener('click', () => {
                ttsRows.splice(index, 1);
                renderTtsList(modal);
                saveTtsNow();
            });

            const colorWrap = document.createElement('div');
            colorWrap.className = 'stge-tts-color-wrap' + (row.textColor ? '' : ' is-unset');
            const colorInput = document.createElement('input');
            colorInput.type = 'color';
            colorInput.className = 'stge-tts-color-input';
            colorInput.value = /^#[0-9a-fA-F]{6}$/.test(String(row.textColor || '').trim()) ? String(row.textColor).trim() : '#e5e5e5';
            colorInput.title = row.textColor ? `台词颜色：${row.textColor}` : '未设置台词颜色（点击选择）';
            const clearColorBtn = document.createElement('button');
            clearColorBtn.type = 'button';
            clearColorBtn.className = 'menu_button stge-tts-color-clear';
            clearColorBtn.title = '清除台词颜色';
            clearColorBtn.textContent = '×';
            clearColorBtn.style.display = row.textColor ? '' : 'none';
            const onColorPick = (e) => {
                row.textColor = String(e.target.value || '').trim();
                colorWrap.classList.toggle('is-unset', !row.textColor);
                colorInput.title = row.textColor ? `台词颜色：${row.textColor}` : '未设置台词颜色（点击选择）';
                clearColorBtn.style.display = row.textColor ? '' : 'none';
            };
            colorInput.addEventListener('input', onColorPick);
            colorInput.addEventListener('change', onColorPick);
            clearColorBtn.addEventListener('click', () => {
                row.textColor = '';
                colorInput.value = '#e5e5e5';
                colorWrap.classList.add('is-unset');
                colorInput.title = '未设置台词颜色（点击选择）';
                clearColorBtn.style.display = 'none';
            });
            colorWrap.append(colorInput, clearColorBtn);

            top.append(nameInput, colorWrap, speedLabel, speedInput, delBtn);

            const isSovits = (modal.querySelector('#stge-wb-tts-provider')?.value || 'st_builtin') === 'gpt_sovits';
            const bottom = document.createElement('div');
            bottom.className = 'stge-tts-card-bottom stge-row-gap';
            bottom.style.alignItems = 'center';

            const voiceInput = document.createElement('input');
            voiceInput.type = 'text';
            voiceInput.className = 'text_pole';
            voiceInput.style.flex = '1';
            voiceInput.placeholder = isSovits ? '参考音频路径 (如 ref_audios/xxx.wav) 或点右侧上传' : '音色 ID / 参考音频路径 (如 nova)';
            voiceInput.value = row.voiceId || '';
            voiceInput.addEventListener('input', (e) => { row.voiceId = e.target.value; });

            const uploadBtn = document.createElement('button');
            uploadBtn.type = 'button';
            uploadBtn.className = 'menu_button';
            uploadBtn.dataset.ttsProvider = 'gpt_sovits';
            uploadBtn.style.display = isSovits ? '' : 'none';
            uploadBtn.title = '上传该角色的参考音频到 GPT-SoVITS';
            uploadBtn.innerHTML = '<i class="fa-solid fa-upload"></i>';

            const fileInput = document.createElement('input');
            fileInput.type = 'file';
            fileInput.accept = 'audio/*';
            fileInput.style.display = 'none';
            uploadBtn.addEventListener('click', () => { fileInput.value = ''; fileInput.click(); });
            fileInput.addEventListener('change', async () => {
                const file = fileInput.files?.[0];
                if (!file) return;
                uploadBtn.disabled = true;
                try {
                    const savedPath = await uploadRefAudioToSoVits(modal, file);
                    row.voiceId = savedPath;
                    voiceInput.value = savedPath;
                    voiceInput.dispatchEvent(new Event('input', { bubbles: true }));
                    window.toastr?.success(`已上传参考音频：${file.name}`, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(err.message || '参考音频上传失败', 'ST Galgame Engine');
                } finally {
                    uploadBtn.disabled = false;
                }
            });
            const libPickBtn = document.createElement('button');
            libPickBtn.type = 'button';
            libPickBtn.className = 'menu_button';
            libPickBtn.title = '从酒馆本地参考音频库选择';
            libPickBtn.innerHTML = '<i class="fa-solid fa-hard-drive"></i>';
            libPickBtn.addEventListener('click', () => {
                openLocalClipPicker(modal, libPickBtn, async (clip) => {
                    libPickBtn.disabled = true;
                    try {
                        const { targetPath, reusedCache } = await resolveClipPathForProvider(modal, clip, row.speaker || 'clip');
                        row.voiceId = targetPath;
                        voiceInput.value = targetPath;
                        if (clip.promptText) {
                            row.promptText = clip.promptText;
                            promptTextInput.value = clip.promptText;
                        }
                        if (clip.promptLang !== undefined && clip.promptLang !== '') {
                            row.promptLang = clip.promptLang;
                            promptLangSel.value = clip.promptLang;
                        }
                        saveTtsNow();
                        const tip = reusedCache ? `已复用已上传音色：${clip.name}` : `已载入本地参考音频：${clip.name}`;
                        window.toastr?.success(tip, 'ST Galgame Engine');
                    } catch (err) {
                        window.toastr?.error(err.message || '载入本地参考音频失败', 'ST Galgame Engine');
                    } finally {
                        libPickBtn.disabled = false;
                    }
                });
            });
            bottom.append(voiceInput, libPickBtn, uploadBtn, fileInput);

            const sovitsRow = document.createElement('div');
            sovitsRow.className = 'stge-row-gap';
            sovitsRow.dataset.ttsProvider = 'gpt_sovits';
            sovitsRow.style.display = isSovits ? '' : 'none';
            sovitsRow.style.marginTop = '4px';

            const promptTextInput = document.createElement('input');
            promptTextInput.type = 'text';
            promptTextInput.className = 'text_pole';
            promptTextInput.style.flex = '1';
            promptTextInput.placeholder = '该角色参考文本 (留空用全局)';
            promptTextInput.value = row.promptText || '';
            promptTextInput.addEventListener('input', (e) => { row.promptText = e.target.value; });

            const promptLangSel = document.createElement('select');
            promptLangSel.className = 'text_pole';
            promptLangSel.style.width = '118px';
            for (const [val, label] of PROMPT_LANG_OPTIONS) {
                const opt = document.createElement('option');
                opt.value = val;
                opt.textContent = label;
                promptLangSel.appendChild(opt);
            }
            promptLangSel.value = row.promptLang || '';
            promptLangSel.addEventListener('change', (e) => { row.promptLang = e.target.value; });

            sovitsRow.append(promptTextInput, promptLangSel);
            card.append(top, bottom, sovitsRow);
            return card;
    }

    function renderTtsList(modal) {
        const list = modal.querySelector('#stge-wb-tts-list');
        if (!list) return;
        const q = String(modal.querySelector('#stge-wb-tts-search')?.value || '').trim().toLowerCase();
        const activeNames = getCurrentChatSpeakerNames();
        const activeSet = new Set(activeNames.map(n => n.toLowerCase()));
        const boundSet = new Set(ttsRows.map(r => String(r.speaker || '').trim().toLowerCase()).filter(Boolean));
        const missingActive = q ? [] : activeNames.filter(n => !boundSet.has(n.toLowerCase()));
        const currentItems = [];
        const otherItems = [];
        ttsRows.forEach((row, index) => {
            const sp = String(row.speaker || '').trim();
            if (q && !sp.toLowerCase().includes(q) && !String(row.voiceId || '').toLowerCase().includes(q)) return;
            if (!sp || activeSet.has(sp.toLowerCase())) currentItems.push({ row, index });
            else otherItems.push({ row, index });
        });
        list.innerHTML = '';
        if (!ttsRows.length && !missingActive.length) {
            list.innerHTML = '<div class="stge-empty">暂无角色音色绑定，点击「添加角色」或「抓取当前聊天角色」</div>';
            return;
        }
        if (q && !currentItems.length && !otherItems.length) {
            list.innerHTML = '<div class="stge-empty">没有匹配筛选条件的角色</div>';
            return;
        }
        const curHead = document.createElement('div');
        curHead.className = 'stge-tts-section-head';
        curHead.innerHTML = `<span><i class="fa-solid fa-comments"></i> 当前对话角色 (${currentItems.length})</span>`;
        list.appendChild(curHead);
        if (missingActive.length) {
            const bar = document.createElement('div');
            bar.className = 'stge-tts-missing-bar';
            const lbl = document.createElement('span');
            lbl.className = 'stge-hint';
            lbl.style.margin = '0';
            lbl.textContent = '未绑定：';
            bar.appendChild(lbl);
            for (const name of missingActive) {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = 'menu_button stge-tts-missing-chip';
                chip.title = `为「${name}」添加全局音色绑定`;
                chip.innerHTML = `<i class="fa-solid fa-plus"></i> ${name.replace(/[<>&"]/g, c => ({ '<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;' }[c]))}`;
                chip.addEventListener('click', () => {
                    ttsRows.unshift({ speaker: name, provider: '', voiceId: '', promptText: '', promptLang: '', speed: 1.0, textColor: '', emotionMap: {} });
                    renderTtsList(modal);
                    saveTtsNow();
                });
                bar.appendChild(chip);
            }
            list.appendChild(bar);
        }
        if (currentItems.length) {
            for (const { row, index } of currentItems) list.appendChild(buildTtsCard(modal, row, index));
        } else if (!q) {
            const emp = document.createElement('div');
            emp.className = 'stge-empty';
            emp.style.padding = '8px';
            emp.textContent = '当前对话角色尚未配置音色，可点击上方角色标签快速添加';
            list.appendChild(emp);
        }
        if (otherItems.length) {
            const details = document.createElement('details');
            details.className = 'stge-tts-other-details';
            details.open = q ? true : (otherSectionOpen !== null ? otherSectionOpen : otherItems.length <= 4);
            details.addEventListener('toggle', () => { if (!q) otherSectionOpen = details.open; });
            const sum = document.createElement('summary');
            sum.className = 'stge-tts-section-head';
            sum.innerHTML = `<span><i class="fa-solid fa-users"></i> 其他已配置角色 / NPC (${otherItems.length})</span>`;
            details.appendChild(sum);
            const body = document.createElement('div');
            body.className = 'stge-tts-other-body';
            for (const { row, index } of otherItems) body.appendChild(buildTtsCard(modal, row, index));
            details.appendChild(body);
            list.appendChild(details);
        }
        audioClipper?.refreshSpeakers(modal);
    }

    function wire(modal) {
        const globalRefUploadBtn = modal.querySelector('#stge-wb-tts-sovits-ref-upload');
        const globalRefFileInput = modal.querySelector('#stge-wb-tts-sovits-ref-file');
        const globalRefInput = modal.querySelector('#stge-wb-tts-sovits-ref-audio');
        const globalRefLibBtn = modal.querySelector('#stge-wb-tts-sovits-ref-pick-lib');
        const globalPromptTextInput = modal.querySelector('#stge-wb-tts-sovits-prompt-text');
        const globalPromptLangSel = modal.querySelector('#stge-wb-tts-sovits-prompt-lang');
        globalRefLibBtn?.addEventListener('click', () => {
            openLocalClipPicker(modal, globalRefLibBtn, async (clip) => {
                globalRefLibBtn.disabled = true;
                try {
                    const { targetPath, reusedCache } = await resolveClipPathForProvider(modal, clip, 'default_ref');
                    if (globalRefInput) globalRefInput.value = targetPath;
                    if (clip.promptText && globalPromptTextInput) globalPromptTextInput.value = clip.promptText;
                    if (clip.promptLang && globalPromptLangSel) globalPromptLangSel.value = clip.promptLang;
                    saveTtsNow();
                    const tip = reusedCache ? `已复用已上传默认参考音频：${clip.name}` : `已载入默认参考音频：${clip.name}`;
                    window.toastr?.success(tip, 'ST Galgame Engine');
                } catch (err) {
                    window.toastr?.error(err.message || '载入默认参考音频失败', 'ST Galgame Engine');
                } finally {
                    globalRefLibBtn.disabled = false;
                }
            });
        });
        globalRefUploadBtn?.addEventListener('click', () => {
            if (globalRefFileInput) { globalRefFileInput.value = ''; globalRefFileInput.click(); }
        });
        globalRefFileInput?.addEventListener('change', async () => {
            const file = globalRefFileInput.files?.[0];
            if (!file) return;
            if (globalRefUploadBtn) globalRefUploadBtn.disabled = true;
            try {
                const savedPath = await uploadRefAudioToSoVits(modal, file);
                if (globalRefInput) {
                    globalRefInput.value = savedPath;
                    globalRefInput.dispatchEvent(new Event('input', { bubbles: true }));
                }
                window.toastr?.success(`已上传默认参考音频：${file.name}`, 'ST Galgame Engine');
            } catch (err) {
                window.toastr?.error(err.message || '默认参考音频上传失败', 'ST Galgame Engine');
            } finally {
                if (globalRefUploadBtn) globalRefUploadBtn.disabled = false;
            }
        });

        modal.querySelector('#stge-wb-add-tts-row').addEventListener('click', () => {
            ttsRows.push({ speaker: '', provider: '', voiceId: '', promptText: '', promptLang: '', speed: 1.0, textColor: '', emotionMap: {} });
            renderTtsList(modal);
        });

        modal.querySelector('#stge-wb-grab-tts-chars').addEventListener('click', () => {
            const existing = new Set(ttsRows.map(r => r.speaker.trim().toLowerCase()).filter(Boolean));
            const ctx = tavernBridge.getContext?.() || {};
            const userName = String(ctx.name1 || '').trim() || 'User';
            const candidates = [
                ...tavernBridge.getActiveCharacters().map(c => c.name),
                userName,
                'Narrator',
            ];
            let added = 0;
            for (const name of candidates) {
                if (!name || existing.has(name.toLowerCase())) continue;
                ttsRows.push({ speaker: name, provider: '', voiceId: '', promptText: '', promptLang: '', speed: 1.0, textColor: '', emotionMap: {} });
                existing.add(name.toLowerCase());
                added++;
            }
            renderTtsList(modal);
            if (added > 0) saveTtsNow();
            window.toastr?.success(added > 0 ? `已添加 ${added} 个角色音色槽位` : '当前聊天角色均已在列表中', 'ST Galgame Engine');
        });

        saveTtsNow = () => {
            const s = getSettings();
            s.tts.enabled = Boolean(modal.querySelector('#stge-wb-tts-enabled')?.checked);
            s.dialogueColorEnabled = Boolean(modal.querySelector('#stge-wb-dialogue-color-enabled')?.checked);
            const thoughtColorVal = String(modal.querySelector('#stge-wb-thought-color')?.value || '').trim();
            if (/^#[0-9a-fA-F]{6}$/.test(thoughtColorVal)) s.thoughtTextColor = thoughtColorVal;
            const genMode = modal.querySelector('#stge-wb-tts-gen-mode')?.value || 'stream_preload';
            s.tts.generationMode = genMode;
            s.tts.streamPreload = genMode === 'stream_preload';
            s.tts.persistAudio = Boolean(modal.querySelector('#stge-wb-tts-persist')?.checked);
            s.tts.defaultProvider = modal.querySelector('#stge-wb-tts-provider')?.value || s.tts.defaultProvider;
            const rawCacheLimit = Number(modal.querySelector('#stge-wb-tts-cache-limit')?.value);
            s.tts.blobCacheLimit = Number.isFinite(rawCacheLimit) ? Math.max(5, Math.min(300, Math.round(rawCacheLimit))) : 40;
            s.tts.endpoints.openai.url = modal.querySelector('#stge-wb-tts-oai-url')?.value.trim() ?? s.tts.endpoints.openai.url;
            s.tts.endpoints.openai.apiKey = modal.querySelector('#stge-wb-tts-oai-key')?.value.trim() ?? s.tts.endpoints.openai.apiKey;
            s.tts.endpoints.fish_audio.url = modal.querySelector('#stge-wb-tts-fish-url')?.value.trim() ?? s.tts.endpoints.fish_audio.url;
            s.tts.endpoints.fish_audio.apiKey = modal.querySelector('#stge-wb-tts-fish-key')?.value.trim() ?? s.tts.endpoints.fish_audio.apiKey;
            s.tts.endpoints.gpt_sovits.url = modal.querySelector('#stge-wb-tts-sovits-url')?.value.trim() ?? s.tts.endpoints.gpt_sovits.url;
            s.tts.endpoints.gpt_sovits.refAudioPath = modal.querySelector('#stge-wb-tts-sovits-ref-audio')?.value.trim() || '';
            s.tts.endpoints.gpt_sovits.promptText = modal.querySelector('#stge-wb-tts-sovits-prompt-text')?.value.trim() || '';
            s.tts.endpoints.gpt_sovits.promptLang = modal.querySelector('#stge-wb-tts-sovits-prompt-lang')?.value || 'zh';
            s.tts.endpoints.gpt_sovits.textLang = modal.querySelector('#stge-wb-tts-sovits-text-lang')?.value || 'auto';

            const nextBindings = {};
            for (const row of ttsRows) {
                const name = String(row.speaker || '').trim();
                if (!name) continue;
                nextBindings[name] = {
                    provider: '',
                    voiceId: String(row.voiceId || '').trim(),
                    promptText: String(row.promptText || '').trim(),
                    promptLang: String(row.promptLang || '').trim(),
                    speed: Math.max(0.5, Math.min(2.0, Number(row.speed) || 1.0)),
                    textColor: String(row.textColor || '').trim(),
                    emotionMap: (row.emotionMap && typeof row.emotionMap === 'object') ? row.emotionMap : {},
                };
            }
            s.tts.voiceBindings = nextBindings;
            saveSettings();
        };

        const scheduleTtsAutoSave = () => {
            clearTimeout(ttsAutoSaveTimer);
            ttsAutoSaveTimer = setTimeout(() => { ttsAutoSaveTimer = null; saveTtsNow(); }, 250);
        };

        const ttsPane = modal.querySelector('[data-pane="tts"]');
        ttsPane?.addEventListener('input', scheduleTtsAutoSave);
        ttsPane?.addEventListener('change', () => {
            clearTimeout(ttsAutoSaveTimer);
            ttsAutoSaveTimer = null;
            saveTtsNow();
        });
        modal.querySelector('#stge-wb-thought-color-reset')?.addEventListener('click', () => {
            const el = modal.querySelector('#stge-wb-thought-color');
            if (el) el.value = '#9fb3c8';
            clearTimeout(ttsAutoSaveTimer);
            ttsAutoSaveTimer = null;
            saveTtsNow();
        });
        modal.querySelector('#stge-wb-tts-list')?.addEventListener('click', (e) => {
            if (e.target?.closest?.('button')) setTimeout(scheduleTtsAutoSave, 50);
        });
        const ttsSearchEl = modal.querySelector('#stge-wb-tts-search');
        ttsSearchEl?.addEventListener('input', (e) => {
            e.stopPropagation();
            renderTtsList(modal);
        });
        ttsSearchEl?.addEventListener('change', (e) => e.stopPropagation());

        audioClipper = createTtsAudioClipper({
            promptLangOptions: PROMPT_LANG_OPTIONS,
            uploadRefAudio: uploadRefAudioToSoVits,
            resolveClipForProvider: resolveClipPathForProvider,
            saveLocalAudioFile: (file) => tavernBridge.uploadAudioFile(file),
            deleteLocalAudioFile: (url) => tavernBridge.deleteUserFile(url),
            verifyLocalAudioFiles: (urls) => tavernBridge.verifyUserFiles(urls),
            getSavedClips: () => {
                const s = getSettings();
                return Array.isArray(s?.tts?.savedRefClips) ? s.tts.savedRefClips : [];
            },
            saveSavedClips: (clips) => {
                const s = getSettings();
                s.tts = s.tts || {};
                s.tts.savedRefClips = Array.isArray(clips) ? clips : [];
                saveSettings();
            },
            getSpeakerOptions: getClipperSpeakerOptions,
            onImportClip: ({ speaker, savedPath, promptText, promptLang }) => {
                const targetLow = speaker.toLowerCase();
                let row = ttsRows.find(r => String(r.speaker || '').trim().toLowerCase() === targetLow);
                if (row) {
                    row.voiceId = savedPath;
                    if (promptText) row.promptText = promptText;
                    if (promptLang) row.promptLang = promptLang;
                } else {
                    row = {
                        speaker,
                        provider: '',
                        voiceId: savedPath,
                        promptText: promptText || '',
                        promptLang: promptLang || '',
                        speed: 1.0,
                        textColor: '',
                        emotionMap: {},
                    };
                    ttsRows.unshift(row);
                }
                renderTtsList(modal);
                saveTtsNow();
            },
        });
        cleanupClipper = audioClipper.wire(modal);

        return () => {
            closeLocalClipPicker();
            cleanupClipper?.();
            if (ttsAutoSaveTimer) {
                clearTimeout(ttsAutoSaveTimer);
                ttsAutoSaveTimer = null;
                saveTtsNow();
            }
        };
    }

    function loadRows(modal) {
        const s = getSettings();
        const bindingsSource = s.tts?.voiceBindings || {};
        ttsRows = Object.entries(bindingsSource).map(([speaker, cfg]) => ({
            speaker,
            provider: '',
            voiceId: cfg?.voiceId || '',
            promptText: cfg?.promptText || '',
            promptLang: cfg?.promptLang || '',
            speed: Number(cfg?.speed ?? 1.0),
            textColor: String(cfg?.textColor || '').trim(),
            emotionMap: (cfg?.emotionMap && typeof cfg.emotionMap === 'object') ? structuredClone(cfg.emotionMap) : {},
        }));
        renderTtsList(modal);
    }

    return { wire, loadRows };
}
