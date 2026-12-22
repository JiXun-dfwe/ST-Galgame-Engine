import { CUE_TYPE, isFirstPersonSpeaker, isOmniscientPov } from '../../core/constants.js';

export const speechCueHandlers = {
    async [CUE_TYPE.THOUGHT]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const isThought = cue.type === CUE_TYPE.THOUGHT;
        const activePov = this.tavernBridge?.getPovSpeaker?.() || '';
        const isOmniPov = isOmniscientPov(activePov);
        const fallbackUser = (isThought && !cue.speaker)
            ? (isOmniPov
                ? (this._lastDialogueCue?.speaker || '')
                : (activePov || this.tavernBridge?.getUserActor?.()?.name || ''))
            : '';
        const mappedSpeaker = cue.speaker
            ? (this.tavernBridge?.resolvePovSpeaker?.(cue.speaker) || cue.speaker)
            : fallbackUser;
        const effectiveCue = (mappedSpeaker && mappedSpeaker !== cue.speaker)
            ? { ...cue, speaker: mappedSpeaker }
            : cue;
        if (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)) && effectiveCue.text) {
            this._floorCurrentCue.set(Number(mesId), effectiveCue);
            window.STGalgameEngine?.syncFloorTtsButton?.(Number(mesId));
        }
        const dlgSeq = ++this._dialogueSeq;
        const hasExplicitSpeaker = Boolean(cue.speaker);
        const exprTok = hasExplicitSpeaker ? this._nextExprToken(cue.speaker) : null;
        if (hasExplicitSpeaker) {
            const isPovActorLine = !isOmniPov && (isFirstPersonSpeaker(cue.speaker)
                || (Boolean(activePov) && Boolean(mappedSpeaker) && mappedSpeaker.toLowerCase() === activePov.toLowerCase()));
            this._lastDialogueCue = { speaker: cue.speaker, expression: cue.expression || 'neutral', mesId };
            this.tavernBridge?.syncFloorAvatar(mesId, cue.speaker, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
            if (isPovActorLine) {
                if (this.tavernBridge?.isActorVisibleOnStage?.(cue.speaker)) {
                    await this.tavernBridge?.focusStageSpeaker(cue.speaker);
                    if (dlgSeq !== this._dialogueSeq || session !== this._sessionId) return;
                    if (cue.expression && exprTok && this._isExprTokenCurrent(exprTok)) {
                        await this.tavernBridge?.triggerExternalExpression(cue.speaker, cue.expression);
                    }
                }
            } else {
                await this.tavernBridge?.setSpriteVisibility(cue.speaker, true);
                if (dlgSeq !== this._dialogueSeq || session !== this._sessionId) return;
                await this.tavernBridge?.focusStageSpeaker(cue.speaker);
                if (dlgSeq !== this._dialogueSeq || session !== this._sessionId) return;
                if (cue.expression && exprTok && this._isExprTokenCurrent(exprTok)) {
                    await this.tavernBridge?.triggerExternalExpression(cue.speaker, cue.expression);
                }
            }
        } else if (fallbackUser) {
            this.tavernBridge?.syncFloorAvatar(mesId, fallbackUser, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
        } else {
            this.tavernBridge?.syncFloorAvatar(mesId, null, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
        }
        const ttsCfg = this.getSettings().tts;
        const ttsMode = ttsCfg?.generationMode || (ttsCfg?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
        if (dlgSeq === this._dialogueSeq && session === this._sessionId && ttsCfg?.enabled && ttsMode !== 'manual' && effectiveCue.text) {
            this.ttsRouter.speak(effectiveCue, nextSpeakable, () => {
                if (dlgSeq === this._dialogueSeq) this._notifyTtsEnded(session, mesId);
            }, { cacheOnly: Boolean(cue._ttsCacheOnly) })
                .then((started) => {
                    if (!started && dlgSeq === this._dialogueSeq && session === this._sessionId) {
                        this._notifyTtsEnded(session, mesId);
                    }
                })
                .catch(() => {
                    if (dlgSeq === this._dialogueSeq && session === this._sessionId) {
                        this._notifyTtsEnded(session, mesId);
                    }
                });
        }
    },

    async [CUE_TYPE.NARRATION]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        if (mesId !== null && mesId !== undefined && !Number.isNaN(Number(mesId)) && cue.text) {
            this._floorCurrentCue.set(Number(mesId), cue);
        window.STGalgameEngine?.syncFloorTtsButton?.(Number(mesId));
        }
        const dlgSeq = ++this._dialogueSeq;
        this.tavernBridge?.syncFloorAvatar(mesId, null, { hideNarrator: this.getSettings().hideNarratorIdentity !== false });
        const ttsCfg = this.getSettings().tts;
        const ttsMode = ttsCfg?.generationMode || (ttsCfg?.streamPreload === false ? 'n_plus_1' : 'stream_preload');
        if (dlgSeq === this._dialogueSeq && session === this._sessionId && ttsCfg?.enabled && ttsMode !== 'manual' && cue.text) {
            this.ttsRouter.speak(cue, nextSpeakable, () => {
                if (dlgSeq === this._dialogueSeq) this._notifyTtsEnded(session, mesId);
            }, { cacheOnly: Boolean(cue._ttsCacheOnly) })
                .then((started) => {
                    if (!started && dlgSeq === this._dialogueSeq && session === this._sessionId) {
                        this._notifyTtsEnded(session, mesId);
                    }
                })
                .catch(() => {
                    if (dlgSeq === this._dialogueSeq && session === this._sessionId) {
                        this._notifyTtsEnded(session, mesId);
                    }
                });
        }
    },
};

speechCueHandlers[CUE_TYPE.DIALOGUE] = speechCueHandlers[CUE_TYPE.THOUGHT];

export async function handleDefaultCue({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {

}
