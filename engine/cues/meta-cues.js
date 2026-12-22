import { CUE_TYPE } from '../../core/constants.js';

export const metaCueHandlers = {
    async [CUE_TYPE.GHOST_TYPE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.metaEffects?.ghostType({
            text: cue.text || '',
            lock: Boolean(cue.lock),
            sendLabel: cue.sendLabel || '',
            speed: cue.speed || 55,
        });
    },

    async [CUE_TYPE.UI_HIJACK]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.metaEffects?.applyUiHijack({
            target: cue.target || 'title',
            text: cue.text || '',
        });
    },

    async [CUE_TYPE.FAKE_ALERT]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        await this.metaEffects?.showFakeAlert({
            title: cue.title || '系统提示',
            body: cue.body || '',
            buttons: cue.buttons || ['确定'],
            style: cue.style || 'native',
        });
    },

    async [CUE_TYPE.CHOICE_TAMPER]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.metaEffects?.setChoiceTamper({
            mode: cue.mode || 'off',
            target: cue.target || 1,
            text: cue.text || '',
            delay: cue.delay || 2200,
        });
    },

    async [CUE_TYPE.CURSOR]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.metaEffects?.setCursorStyle(cue.style || 'off');
    },

    async [CUE_TYPE.TOAST_WHISPER]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.metaEffects?.showToastWhisper({
            text: cue.text || '',
            sender: cue.sender || '',
            notify: Boolean(cue.notify),
        });
    },

    async [CUE_TYPE.BACKLOG_GLITCH]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.metaEffects?.setBacklogGlitch({
            mode: cue.mode || 'off',
            text: cue.text || '',
        });
    },
};
