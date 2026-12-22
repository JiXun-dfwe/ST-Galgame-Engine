import { CUE_TYPE } from '../../core/constants.js';

export const stageAndAudioCueHandlers = {
    async [CUE_TYPE.BG]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        if (!cue._skipCutscene) this.audioManager?.stopSfxLoop?.();
        const hasCutscene = Boolean(!cue._skipCutscene && String(cue.subtitle || '').trim());
        let bgOk = true;
        try {
            bgOk = await this.stageRenderer.setBackground(cue.tag, cue.transition || 'crossfade', {
                subtitle: cue.subtitle || '',
                skipCutscene: Boolean(cue._skipCutscene),
            });
        } finally {
            if (hasCutscene && mesId !== null && mesId !== undefined) {
                const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
            }
        }
        if (bgOk === false) {
            reportRuntimeErr(`背景 "${cue.tag}" 在映射表与酒馆背景库中均未找到`);
        }
    },

    async [CUE_TYPE.BGM]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = this.audioManager?.playBgm(cue.tag);
        if (ok === false) reportRuntimeErr(`BGM 标签 "${cue.tag}" 未在音频池中绑定`);
    },

    async [CUE_TYPE.AMB]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = this.audioManager?.playAmbience(cue.tag);
        if (ok === false) reportRuntimeErr(`环境音标签 "${cue.tag}" 未在音频池中绑定`);
    },

    async [CUE_TYPE.SFX]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = this.audioManager?.playSfx(cue.tag);
        if (ok === false) reportRuntimeErr(`音效标签 "${cue.tag}" 未在音频池中绑定`);
    },

    async [CUE_TYPE.BGM_FILTER]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.audioManager?.setBgmFilter?.(cue.preset || 'off');
    },

    async [CUE_TYPE.BGM_VOL]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.audioManager?.setBgmDuckVolume?.(cue.volume ?? 1.0, cue.fadeSeconds ?? 0.5);
    },

    async [CUE_TYPE.SFX_LOOP]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = this.audioManager?.playSfxLoop?.(cue.tag);
        if (ok === false) reportRuntimeErr(`循环音效标签 "${cue.tag}" 未在音频池中绑定`);
    },

    async [CUE_TYPE.COSTUME]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = await this.tavernBridge?.setCostumeOverride(cue.speaker, cue.folder || null);
        if (ok === false) reportRuntimeErr(`角色 "${cue.speaker}" 切换服装目录 "${cue.folder || 'default'}" 失败`);
    },

    async [CUE_TYPE.SHOW]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const tok = this._nextExprToken(cue.speaker);
        const ok = await this.tavernBridge?.setSpriteVisibility(
            cue.speaker,
            true,
            cue.expression || null,
            cue.position || null,
            cue.distance || null,
            { transition: cue.transition || 'fade', silhouette: cue.silhouette ?? null, frame: cue.frame || null }
        );
        if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘或舞台槽位`);
        if (!this._isExprTokenCurrent(tok)) return;
    },

    async [CUE_TYPE.MOVE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const okPos = this.tavernBridge?.setSpritePosition(cue.speaker, cue.position);
        const okDist = cue.distance ? this.tavernBridge?.setSpriteDistance(cue.speaker, cue.distance) : true;
        const okFrame = cue.frame ? this.tavernBridge?.setSpriteFrame(cue.speaker, cue.frame) : true;
        if (okPos === false || okDist === false || okFrame === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法调整站位`);
    },

    async [CUE_TYPE.DISTANCE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = this.tavernBridge?.setSpriteDistance(cue.speaker, cue.distance);
        if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法调整景深`);
    },

    async [CUE_TYPE.FRAME]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = this.tavernBridge?.setSpriteFrame(cue.speaker, cue.frame);
        if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法切换取景 "${cue.frame}"`);
    },

    async [CUE_TYPE.SILHOUETTE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = this.tavernBridge?.setSpriteSilhouette(cue.speaker, cue.enabled);
        if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法切换剪影`);
    },

    async [CUE_TYPE.PORTRAIT]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        if (cue.visible && cue.speaker) {
            const ok = await this.stageRenderer?.showPortrait(cue.speaker, cue.expression || 'neutral', {
                silhouette: Boolean(cue.silhouette),
            });
            if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的特写立绘或头像`);
        } else {
            this.stageRenderer?.hidePortrait();
        }
    },

    async [CUE_TYPE.CAMERA]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setCamera({
            zoom: cue.zoom,
            pan: cue.pan,
            vpan: cue.vpan,
            panX: cue.panX,
            panY: cue.panY,
            dutch: cue.dutch ?? 0,
            motion: cue.motion || null,
            focusSpeaker: cue.focusSpeaker || null,
        });
    },

    async [CUE_TYPE.SHAKE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.playShake(cue.intensity || 'medium', cue.target || 'all');
    },

    async [CUE_TYPE.FLASH]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.playFlash(cue.color || 'white', cue.durationMs || 250);
    },

    async [CUE_TYPE.FILTER]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setFilter(cue.preset || 'off');
    },

    async [CUE_TYPE.WEATHER]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setWeather(cue.weather || 'off', cue.intensity || 'medium');
    },

    async [CUE_TYPE.CINEMA]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setCinema(Boolean(cue.enabled));
    },

    async [CUE_TYPE.VIGNETTE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setVignette(cue.preset || 'off');
    },

    async [CUE_TYPE.OVERLAY]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setOverlay(cue.preset || 'off');
    },

    async [CUE_TYPE.EYELID]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setEyelid(cue.action || 'open');
    },

    async [CUE_TYPE.UI]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setUiHidden(cue.action === 'hide');
    },

    async [CUE_TYPE.POV]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.tavernBridge?.setPovSpeaker?.(cue.speaker || null);
    },

    async [CUE_TYPE.TITLE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const hasTitle = Boolean(!cue._skipCutscene && String(cue.title || '').trim());
        try {
            if (hasTitle) {
                await this.stageRenderer?.playTitle({
                    title: cue.title,
                    subtitle: cue.subtitle || '',
                });
            }
        } finally {
            if (hasTitle && mesId !== null && mesId !== undefined) {
                const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
            }
        }
    },

    async [CUE_TYPE.CAPTION]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const hasCap = Boolean(!cue._skipCutscene && String(cue.text || '').trim());
        try {
            if (hasCap) {
                await this.stageRenderer?.playCaption({
                    text: cue.text,
                    style: cue.style || 'dim',
                    speed: this.getSettings().typewriterSpeed || 36,
                });
            }
        } finally {
            if (hasCap && mesId !== null && mesId !== undefined) {
                const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
            }
        }
    },

    async [CUE_TYPE.ANIM]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const ok = await this.tavernBridge?.playSpriteAnim?.(cue.speaker, cue.anim);
        if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的立绘槽位，无法播放动作 "${cue.anim}"`);
    },

    async [CUE_TYPE.BANNER]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        if (!cue._skipCutscene) {
            this.stageRenderer?.playBanner({
                title: cue.title,
                subtitle: cue.subtitle || '',
            });
        }
    },

    async [CUE_TYPE.CUTSCENE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const hasCutscene = Boolean(!cue._skipCutscene && String(cue.title || '').trim());
        try {
            if (hasCutscene) {
                await this.stageRenderer?.playCutscene({
                    title: cue.title,
                    subtitle: cue.subtitle || '',
                    theme: cue.theme || 'dark',
                });
            }
        } finally {
            if (hasCutscene && mesId !== null && mesId !== undefined) {
                const mesEl = document.querySelector(`#chat .mes[mesid="${mesId}"]`);
                if (mesEl) this.sendCommandToMessage(mesEl, 'cutscene_done');
            }
        }
    },

    async [CUE_TYPE.HIDE]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this._nextExprToken(cue.speaker);
        if (/^(all|\*|全部|全员)$/i.test(String(cue.speaker || '').trim())) {
            this.stageRenderer?.hidePortrait();
        }
        await this.tavernBridge?.setSpriteVisibility(cue.speaker, false, null, null, null, {
            transition: cue.transition || 'fade',
        });
    },

    async [CUE_TYPE.EXPRESSION]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        const tok = this._nextExprToken(cue.speaker);
        this._lastDialogueCue = { speaker: cue.speaker, expression: cue.expression, mesId };
        const ok = await this.tavernBridge?.triggerExternalExpression(cue.speaker, cue.expression);
        if (ok === false) reportRuntimeErr(`找不到角色 "${cue.speaker}" 的表情 "${cue.expression}" 或对应立绘`);
        if (!this._isExprTokenCurrent(tok)) return;
    },

    async [CUE_TYPE.CG]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        await this.cgOrchestrator?.handleCgCue(cue, { mesId });
    },

    async [CUE_TYPE.CG_MOTION]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setCgMotion?.(cue.motion || 'off');
    },

    async [CUE_TYPE.SPOTLIGHT]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setSpotlight?.(cue.speaker || 'off', cue.mode || 'normal');
    },

    async [CUE_TYPE.BG_BLUR]({ cue, nextSpeakable, mesId, session, resolveVar, resolveBaseVar, trackRuntimeErr, reportRuntimeErr }) {
        this.stageRenderer?.setBgBlur?.(cue.strength || 0);
    },
};
