import { getStContext } from '../../core/st-context.js';
import { CUE_TYPE, getScopedCgAlbum } from '../../core/constants.js';
import { collectEndingCgSlides } from '../../core/state-snapshot.js';
import { applyChoiceLocksToOverlay } from '../../core/lock-system.js';
import { computeTimerChoiceId, attachChoiceTimer } from '../../core/timer-system.js';
import { applyChoiceVisibilityToOverlay, rollDiceExpression, applyRuntimeVarMutation } from '../../core/condition-eval.js';

export const flowAndChoiceCueHandlers = {
    async [CUE_TYPE.CHOICE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const anchorName = String(cue.anchor || '').trim();
        if (anchorName) {
            this._anchorRuntimeVars.set(anchorName, new Map(this._floorRuntimeVars));
            await this.tavernBridge?.registerChoiceAnchor(anchorName, mesId, cue.options || []);
        }
        const anchorInfo = anchorName ? this.tavernBridge?.getChoiceAnchorInfo(anchorName) : null;
        const chosenLabels = typeof this.tavernBridge?.getChosenLabelsForFloor === 'function'
            ? this.tavernBridge.getChosenLabelsForFloor(mesId, { anchor: anchorName, options: cue.options || [] })
            : (Array.isArray(anchorInfo?.chosen) ? anchorInfo.chosen : []);
        const tamper = this.metaEffects?.consumeChoiceTamper?.() || null;
        const locks = this._pendingChoiceLocks.splice(0, this._pendingChoiceLocks.length);
        const visRules = this._pendingChoiceVisibility.splice(0, this._pendingChoiceVisibility.length);
        const applyVisibility = visRules.length ? (el) => applyChoiceVisibilityToOverlay(el, visRules, resolveVar) : null;
        window.STGalgameEngine?.prunePendingLocks?.();
        const localKeys = window.STGalgameEngine?.getLocalKeys?.() || [];
        const applyLocks = locks.length ? (el) => applyChoiceLocksToOverlay(el, locks, localKeys) : null;
        const timerCfg = this._pendingChoiceTimer;
        this._pendingChoiceTimer = null;
        const timerChoiceId = timerCfg ? computeTimerChoiceId({ anchor: anchorName, options: cue.options || [] }) : '';
        const expiredTarget = timerChoiceId ? (window.STGalgameEngine?.getExpiredTimerTarget?.(timerChoiceId) ?? null) : null;
        const attachTimer = timerCfg
            ? (el, opts, onPick) => attachChoiceTimer(el, opts, timerCfg, {
                expiredTarget,
                onExpire: (timeoutTarget) => window.STGalgameEngine?.markTimerExpired?.(timerChoiceId, timeoutTarget),
                onPick,
            })
            : null;
        const picked = await this.stageRenderer?.showChoices(cue.options || [], { chosenLabels, tamper, attachTamper: this.metaEffects?.attachChoiceTamper, applyLocks, applyVisibility, attachTimer });
        if (!picked || session !== this._sessionId) return;
        const settings = this.getSettings();
        const pickedLabel = picked.label || picked.raw;
        const pickedKey = String(picked.key || picked.label || '').trim().toLowerCase();
        const pickedLabelKey = String(picked.label || '').trim().toLowerCase();
        const branchKeySet = Array.isArray(cue.branchKeys)
            ? new Set(cue.branchKeys.map((k) => String(k || '').trim().toLowerCase()).filter(Boolean))
            : null;
        const pickedHasBranch = Boolean(cue.hasBranch) && (
            !branchKeySet
                ? true
                : (branchKeySet.has(pickedKey) || Boolean(pickedLabelKey && branchKeySet.has(pickedLabelKey)))
        );
        const stCtx = getStContext();
        const ctx = (stCtx && Array.isArray(stCtx.chat)) ? stCtx : (this.tavernBridge?.getContext?.() || stCtx || {});
        const chat = ctx.chat || [];
        const effectiveMesId = (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)))
            ? Number(mesId)
            : this.activeMesId;
        const isHistoryFloor = !pickedHasBranch && effectiveMesId !== null && effectiveMesId !== undefined && effectiveMesId >= 0 && effectiveMesId < chat.length - 1;
        if (isHistoryFloor) {
            const resolution = await this.tavernBridge?.resolveExistingChoiceBranch?.(effectiveMesId, picked);
            if (session !== this._sessionId) return;
            if (resolution?.action === 'continue_current') {
                await this._continueReadingAfterChoice(effectiveMesId, resolution.nextAiFloorIdx, { waitForChatRender: false });
                return;
            }
            if (resolution?.action === 'switch_branch' && resolution.chatName) {
                const switched = await this.tavernBridge?.openChatByName?.(resolution.chatName);
                if (!switched) {
                    window.toastr?.warning?.('未能切换到已有分支，请稍后重试', 'ST Galgame Engine');
                    return;
                }
                this.stageRenderer?.showToast?.('已跳转至该选项的最新分支');
                await this._continueReadingAfterChoice(effectiveMesId, resolution.nextAiFloorIdx, { waitForChatRender: true });
                return;
            }
            let ok = false;
            if (ctx?.Popup?.show?.confirm) {
                const res = await ctx.Popup.show.confirm('开启新分支', `从第 ${effectiveMesId} 楼新建分支并选择【${pickedLabel}】吗？`);
                ok = res === (ctx.POPUP_RESULT?.AFFIRMATIVE ?? 1) || res === true;
            } else if (typeof ctx?.callGenericPopup === 'function') {
                const res = await ctx.callGenericPopup(`<h3>开启新分支</h3><p>从第 ${effectiveMesId} 楼新建分支并选择【${pickedLabel}】吗？</p>`, ctx.POPUP_TYPE?.CONFIRM ?? 2);
                ok = res === (ctx.POPUP_RESULT?.AFFIRMATIVE ?? 1) || res === true;
            }
            if (!ok) return;
            const brRes = await this.tavernBridge?.executeSlashCommand(`/branch-create ${effectiveMesId}`, { mesId: effectiveMesId, once: false, force: true });
            const branchName = String(brRes?.pipe || '').trim();
            const afterStCtx = getStContext();
            const afterCtx = (afterStCtx && Array.isArray(afterStCtx.chat)) ? afterStCtx : (this.tavernBridge?.getContext?.() || afterStCtx || {});
            const afterChat = afterCtx.chat || [];
            if (!brRes?.ok || (!branchName && afterChat.length > effectiveMesId + 1)) {
                window.toastr?.warning?.('未能创建新分支，已取消提交选项', 'ST Galgame Engine');
                return;
            }
            if (anchorName) {
                await this.tavernBridge?.recordChoiceAnchor(anchorName, effectiveMesId, pickedLabel, { options: cue.options || [], branchName });
            } else if (branchName) {
                this.tavernBridge?.recordBranchChoiceEdge?.(effectiveMesId, pickedLabel, branchName);
            }
            await this.tavernBridge?.recordSelectedChoice(picked.raw || pickedLabel, effectiveMesId);
            if (picked.nodeTarget) {
                this._persistStoryNodeToSnapshot(picked.nodeTarget, effectiveMesId, resolveVar);
            }
            const sendMode = settings.choiceSendMode || 'auto';
            if (sendMode !== 'fill') {
                window.STGalgameEngine?.markChoiceSubmitting?.(pickedLabel);
            }
            this.tavernBridge?.submitChoiceText(pickedLabel, sendMode);
            return;
        }
        if (anchorName) await this.tavernBridge?.recordChoiceAnchor(anchorName, mesId, pickedLabel, { options: cue.options || [] });
        await this.tavernBridge?.recordSelectedChoice(picked.raw || pickedLabel, mesId);
        if (picked.nodeTarget) {
            this._persistStoryNodeToSnapshot(picked.nodeTarget, mesId, resolveVar);
        }
        if (pickedHasBranch) {
            const mesEl = (mesId !== null && mesId !== undefined)
                ? document.querySelector(`#chat .mes[mesid="${mesId}"]`)
                : null;
            this.sendCommandToMessage(mesEl, 'resolve_choice', { key: picked.key, label: picked.label });
            this.onBranchSelected?.(mesId, { pickedChoice: picked.raw || pickedLabel, pickedLabel, anchor: anchorName });
        } else {
            const sendMode = settings.choiceSendMode || 'auto';
            if (sendMode !== 'fill') {
                window.STGalgameEngine?.markChoiceSubmitting?.(pickedLabel);
            }
            this.tavernBridge?.submitChoiceText(pickedLabel, sendMode);
        }
    },

    async [CUE_TYPE.VAR]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const resolvedValue = cue.value === '$pipe' ? this._pipe : (typeof cue.value === 'string' && cue.value.includes('$pipe') ? cue.value.replaceAll('$pipe', String(this._pipe ?? '')) : cue.value);
        const effCue = resolvedValue === cue.value ? cue : { ...cue, value: resolvedValue };
        const res = await this.tavernBridge?.applyVariableMutation(effCue, mesId);
        const cleanVarPath = String(cue.path || '').trim();
        if (cleanVarPath && !/^(local|global):/i.test(cleanVarPath)) {
            if (res && !res.skipped) this._floorRuntimeVars.set(cleanVarPath, res.newVal);
            else if (res && res.skipped) applyRuntimeVarMutation(this._floorRuntimeVars, effCue, resolveBaseVar);
        }
        if (res && !res.skipped) {
            const fmtVal = (v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? ''));
            let deltaText = `= ${fmtVal(res.newVal)}`;
            if (res.op === 'add') deltaText = `${res.value >= 0 ? '+' : ''}${res.value} (当前: ${res.newVal})`;
            else if (res.op === 'assign' || res.op === 'insert') deltaText = res.key ? `+ ${res.key}: ${fmtVal(res.value)}` : `+ ${fmtVal(res.value)}`;
            else if (res.op === 'remove') deltaText = res.value !== undefined ? `- ${fmtVal(res.value)}` : '已删除';
            this.stageRenderer?.showToast(`${res.path} ${deltaText}`);
            this._checkAutoTriggerStoryNode(mesId, resolveVar);
        }
    },

    async [CUE_TYPE.SLASH]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const rawCmd = String(cue.command || '').trim();
        if (!rawCmd) return;
        const displayCmd = rawCmd.startsWith('/') ? rawCmd : `/${rawCmd}`;
        if (cue._debugDryRun) {
            this.stageRenderer?.showToast(`[调试空跑] ${displayCmd}`);
            return;
        }
        const res = await this.tavernBridge?.executeSlashCommand(displayCmd, {
            mesId,
            once: cue.once !== false,
            force: Boolean(cue._debugForceSlash),
        });
        if (res && res.ok && !res.skipped) {
            this._pipe = res.pipe ?? '';
        } else if (res && !res.ok && !res.skipped) {
            this.stageRenderer?.showToast(`斜杠命令失败：${res.reason || displayCmd}`);
        }
    },

    async [CUE_TYPE.JUMP]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const anchorName = String(cue.anchor || '').trim();
        if (!anchorName) return;
        if (cue._debugDryRun) {
            this.stageRenderer?.showToast(`[调试空跑] @jump(${anchorName})`);
            return;
        }
        const res = await this.tavernBridge?.jumpToAnchor(anchorName, {
            mesId,
            once: cue.once !== false,
            force: Boolean(cue._debugForceSlash),
        });
        if (res?.skipped) return;
        if (!res?.ok) {
            this.stageRenderer?.showToast(`跳跃失败：${res?.reason || anchorName}`);
        } else if (res.mode === 'same_floor') {
            const saved = this._anchorRuntimeVars.get(anchorName);
            this._floorRuntimeVars = saved ? new Map(saved) : new Map();
            this._ifStack = [];
            this.stageRenderer?.showToast(`已回到锚点：${anchorName}`);
        } else if (res.mode === 'branch') {
            this.stageRenderer?.showToast(`已跃迁至锚点「${anchorName}」新分支`);
        }
    },

    async [CUE_TYPE.TIMER]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this._pendingChoiceTimer = { seconds: cue.seconds || 10, target: cue.target || 0 };
    },

    async [CUE_TYPE.SHOW_IF]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        if (cue.expr) {
            this._pendingChoiceVisibility.push({
                mode: cue.type === CUE_TYPE.SHOW_IF ? 'show' : 'hide',
                target: cue.target || 1,
                expr: cue.expr,
            });
        }
    },

    async [CUE_TYPE.ROLL]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const rolled = rollDiceExpression(cue.expr || '1d100');
        this._pipe = rolled.total;
        if (cue.varPath) {
            const isOnce = cue.once !== false;
            const rollRes = await this.tavernBridge?.applyVariableMutation?.({
                path: cue.varPath,
                op: 'assign',
                value: rolled.total,
                once: isOnce,
                force: !isOnce,
                cueKey: `roll:${cue.expr}:${cue.varPath}`,
            }, mesId);
            if (!/^(local|global):/i.test(cue.varPath)) {
                if (rollRes && !rollRes.skipped) this._floorRuntimeVars.set(cue.varPath, rollRes.newVal);
                else if (rollRes && rollRes.skipped) {
                    const persisted = window.STGalgameEngine?.resolveVarValue?.(cue.varPath, mesId, { includeCurrentFloor: true });
                    if (persisted !== undefined) { this._floorRuntimeVars.set(cue.varPath, persisted); this._pipe = persisted; }
                }
            }
        }
    },

    async [CUE_TYPE.LOCK]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const lockEntry = { target: cue.target || 1, key: cue.key || '', desc: cue.desc || '' };
        if (lockEntry.key) {
            this._pendingChoiceLocks.push(lockEntry);
            window.STGalgameEngine?.registerPendingLock?.({ key: lockEntry.key, desc: lockEntry.desc, mesId });
        }
    },

    async [CUE_TYPE.NODE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        if (cue.nodeId) {
            this._persistStoryNodeToSnapshot(cue.nodeId, mesId, resolveVar);
        }
    },

    async [CUE_TYPE.ENDING]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const settings = this.getSettings();
        await this.tavernBridge?.recordUnlockedEnding({
            endType: cue.endType || 'normal',
            title: cue.title || '',
            subtitle: cue.subtitle || '',
            mesId,
        });
        const latestAnchor = this.tavernBridge?.getLatestAnchorName?.() || '';
        const endTypeNorm = String(cue.endType || 'normal').toLowerCase();
        const ctx = getStContext();
        const cgSlides = (endTypeNorm === 'true' || endTypeNorm === 'good')
            ? collectEndingCgSlides(ctx?.chat, {
                maxMesId: mesId,
                fallbackAlbum: getScopedCgAlbum(settings, ctx),
            })
            : [];
        await this.stageRenderer?.showEndingCard?.({
            endType: endTypeNorm,
            title: cue.title || 'THE END',
            subtitle: cue.subtitle || '',
            latestAnchor,
            cgSlides,
            onRewind: latestAnchor
                ? () => this.tavernBridge?.jumpToAnchor(latestAnchor, { mesId, once: false, force: true })
                : null,
            onEpilogue: () => this.tavernBridge?.submitChoiceText('（进入本结局的日后谈 Epilogue）', settings.choiceSendMode || 'auto'),
            onOpenTree: () => window.STGalgameEngine?.openBranchTree?.(),
        });
    },
};

flowAndChoiceCueHandlers[CUE_TYPE.HIDE_IF] = flowAndChoiceCueHandlers[CUE_TYPE.SHOW_IF];
