export const EXTENSION_NAME = 'ST-Galgame-Engine';
export const SNAPSHOT_KEY = 'galgameSnapshot';

export const AT_DIRECTIVE_NAMES = Object.freeze([
    'bg', 'bgm', 'amb', 'sfx', 'cg', 'costume', 'expr', 'show', 'hide',
    'move', 'distance', 'frame', 'silhouette', 'portrait', 'camera', 'shake', 'flash',
    'filter', 'weather', 'anim', 'banner', 'cutscene', 'wait', 'thought',
    'ui', 'caption', 'title', 'cinema', 'vignette', 'eyelid', 'speed', 'autonext', 'textstyle', 'bgm_filter', 'bgm_vol', 'sfx_loop', 'cg_motion', 'overlay',
    'choice', 'branch', 'endbranch', 'var', 'rand', 'slash', 'jump', 'ending',
    'ghost_type', 'ui_hijack', 'fake_alert', 'choice_tamper', 'cursor', 'toast_whisper', 'backlog_glitch', 'meta_sense',
    'lock',
    'timer',
    'if', 'else', 'endif', 'show_if', 'hide_if', 'roll',
    'spotlight', 'bg_blur', 'speedlines', 'parallax',
]);

export const CUE_TYPE = Object.freeze({
    BG: 'bg',
    BGM: 'bgm',
    AMB: 'amb',
    SFX: 'sfx',
    CG: 'cg',
    EXPRESSION: 'expression',
    COSTUME: 'costume',
    SHOW: 'show',
    HIDE: 'hide',
    MOVE: 'move',
    DISTANCE: 'distance',
    FRAME: 'frame',
    SILHOUETTE: 'silhouette',
    PORTRAIT: 'portrait',
    CAMERA: 'camera',
    SHAKE: 'shake',
    FLASH: 'flash',
    FILTER: 'filter',
    WEATHER: 'weather',
    ANIM: 'anim',
    BANNER: 'banner',
    CUTSCENE: 'cutscene',
    WAIT: 'wait',
    UI: 'ui',
    CAPTION: 'caption',
    TITLE: 'title',
    CINEMA: 'cinema',
    VIGNETTE: 'vignette',
    EYELID: 'eyelid',
    SPEED: 'speed',
    AUTONEXT: 'autonext',
    TEXTSTYLE: 'textstyle',
    BGM_FILTER: 'bgm_filter',
    BGM_VOL: 'bgm_vol',
    SFX_LOOP: 'sfx_loop',
    CG_MOTION: 'cg_motion',
    OVERLAY: 'overlay',
    CHOICE: 'choice',
    BRANCH: 'branch',
    ENDBRANCH: 'endbranch',
    VAR: 'var',
    SLASH: 'slash',
    JUMP: 'jump',
    ENDING: 'ending',
    GHOST_TYPE: 'ghost_type',
    UI_HIJACK: 'ui_hijack',
    FAKE_ALERT: 'fake_alert',
    CHOICE_TAMPER: 'choice_tamper',
    CURSOR: 'cursor',
    TOAST_WHISPER: 'toast_whisper',
    BACKLOG_GLITCH: 'backlog_glitch',
    LOCK: 'lock',
    TIMER: 'timer',
    IF: 'if',
    ELSE: 'else',
    ENDIF: 'endif',
    SHOW_IF: 'show_if',
    HIDE_IF: 'hide_if',
    ROLL: 'roll',
    SPOTLIGHT: 'spotlight',
    BG_BLUR: 'bg_blur',
    SPEEDLINES: 'speedlines',
    PARALLAX: 'parallax',
    DIALOGUE: 'dialogue',
    THOUGHT: 'thought',
    NARRATION: 'narration',
});

export const TRANSITION_PRESETS = Object.freeze([
    'crossfade',
    'fade_black',
    'fade_white',
    'blur_dissolve',
    'wipe_left',
    'wipe_right',
    'iris_in',
    'slide_left',
    'slide_right',
]);

export const STAGE_POSITIONS = Object.freeze([
    'far_left',
    'left',
    'center_left',
    'center',
    'center_right',
    'right',
    'far_right',
]);

export const STAGE_POSITION_X = Object.freeze({
    far_left: 12,
    left: 24,
    center_left: 37,
    center: 50,
    center_right: 63,
    right: 76,
    far_right: 88,
});

export const STAGE_DISTANCES = Object.freeze(['close', 'normal', 'far']);
export const STAGE_FRAMES = Object.freeze(['full', 'bust', 'face', 'legs']);

export function normalizeFramePreset(raw) {
    const v = String(raw || '').trim().toLowerCase();
    if (/^(full|body|全身|全画幅)$/.test(v)) return 'full';
    if (!v || /^(bust|half|upper|waist|chest|torso|半身|胸像|上半身|reset|normal|default|标准|恢复|重置)$/.test(v)) return 'bust';
    if (/^(face|head|closeup|close_up|portrait|面部|脸部|大头|特写)$/.test(v)) return 'face';
    if (/^(legs|leg|lower|feet|foot|skirt|knees|腿|腿部|下半身|足部)$/.test(v)) return 'legs';
    return null;
}

export function normalizeSilhouetteState(raw) {
    if (raw === undefined || raw === null || String(raw).trim() === '') return true;
    const val = String(raw).trim().toLowerCase();
    if (/^(on|true|1|yes|show|enable|开|开启|是|剪影)$/.test(val)) return true;
    if (/^(off|false|0|no|hide|disable|none|关|关闭|否|解除|恢复)$/.test(val)) return false;
    return null;
}

export function normalizeStagePosition(raw) {
    const val = String(raw ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
    if (!val) return null;
    if (/^(far_left|fl|极左|最左|最左侧)$/.test(val)) return 'far_left';
    if (/^(center_left|mid_left|cl|ml|偏左|中左|左中)$/.test(val)) return 'center_left';
    if (/^(left|l|左|左侧)$/.test(val)) return 'left';
    if (/^(center|c|middle|mid|中|中间|居中)$/.test(val)) return 'center';
    if (/^(center_right|mid_right|cr|mr|偏右|中右|右中)$/.test(val)) return 'center_right';
    if (/^(far_right|fr|极右|最右|最右侧)$/.test(val)) return 'far_right';
    if (/^(right|r|右|右侧)$/.test(val)) return 'right';
    const numMatch = val.match(/^(\d{1,3})%?$/);
    if (numMatch) {
        const n = Number(numMatch[1]);
        if (n >= 5 && n <= 95) return `${n}%`;
    }
    return null;
}

export function resolvePositionPercent(pos) {
    if (!pos) return null;
    if (Object.prototype.hasOwnProperty.call(STAGE_POSITION_X, pos)) {
        return STAGE_POSITION_X[pos];
    }
    const m = String(pos).match(/^(\d{1,3})%$/);
    if (m) {
        const n = Number(m[1]);
        if (n >= 5 && n <= 95) return n;
    }
    return null;
}

export function normalizeStageDistance(raw) {
    const val = String(raw ?? '').trim().toLowerCase();
    if (!val) return null;
    if (/^(close|closeup|near|特写|近景|凑近|近)$/.test(val)) return 'close';
    if (/^(far|distant|wide|远景|远|退远)$/.test(val)) return 'far';
    if (/^(normal|medium|mid|default|中景|标准|正常)$/.test(val)) return 'normal';
    return null;
}

export function parseCameraDirective(args = []) {
    const rawTokens = [];
    for (const item of (Array.isArray(args) ? args : [args])) {
        const s = String(item ?? '').trim();
        if (!s) continue;
        const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(s);
        if (kv) {
            const k = kv[1].trim().toLowerCase();
            if (k === 'lines' || k === 'for' || k === 'turns') continue;
            rawTokens.push(k, kv[2].trim().replace(/^['"]|['"]$/g, ''));
        } else {
            rawTokens.push(s);
        }
    }
    const tokens = rawTokens.map(x => x.toLowerCase());
    if (!tokens.length) return null;

    if (tokens.length === 1 && /^(reset|normal|default|off|none|恢复|还原|重置|默认)$/.test(tokens[0])) {
        return { zoom: 1, pan: 'center', vpan: 'center', panX: 0, panY: 0, dutch: 0, motion: null, focusSpeaker: null };
    }

    let zoom = null;
    let pan = null;
    let vpan = null;
    let dutch = null;
    let motion = null;
    let focusSpeaker = null;

    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (tok === 'zoom' || tok === 'pan' || tok === 'vpan' || tok === 'motion' || tok === '推镜' || tok === '拉镜' || tok === '平移') continue;
        if (/^(reset|normal|default|off|none|恢复|还原|重置|默认)$/.test(tok)) {
            if (i > 0 && /^(dutch|tilt|倾斜|歪斜)$/.test(tokens[i - 1])) { dutch = 0; continue; }
            return { zoom: 1, pan: 'center', vpan: 'center', panX: 0, panY: 0, dutch: 0, motion: null, focusSpeaker: null };
        }
        if (/^(focus|聚焦|特写角色|对准)$/.test(tok)) {
            const candidate = rawTokens[i + 1];
            if (candidate && !/^(zoom|pan|dutch|tilt|slow_push|slow_pull|left|right|up|down|top|bottom|upper|lower|face|legs|center|\d+(\.\d+)?x?)$/i.test(candidate)) {
                focusSpeaker = candidate;
                i++;
            }
            if (zoom === null) zoom = 1.22;
            continue;
        }
        if (/^(dutch|tilt|倾斜|歪斜)$/.test(tok)) {
            const dir = tokens[i + 1] || 'left';
            if (/^(off|none|0|reset|恢复|关闭)$/.test(dir)) { dutch = 0; i++; }
            else if (/^(right|r|右)$/.test(dir)) { dutch = 2.5; i++; }
            else if (/^(left|l|左)$/.test(dir)) { dutch = -2.5; i++; }
            else { dutch = -2.5; }
            continue;
        }
        if (/^(slow_push|slowin|缓推|慢推)$/.test(tok)) { motion = 'slow_push'; zoom = zoom ?? 1.16; continue; }
        if (/^(slow_pull|slowout|缓拉|慢拉)$/.test(tok)) { motion = 'slow_pull'; zoom = 1.0; pan = 'center'; vpan = 'center'; continue; }
        if (/^(zoom_in|in|push|特写|拉近|推进)$/.test(tok)) { zoom = 1.18; continue; }
        if (/^(zoom_out|out|pull|wide|拉远|全景)$/.test(tok)) { zoom = 1.0; pan = 'center'; vpan = 'center'; continue; }
        if (/^(left|l|左|左侧|向左)$/.test(tok)) { pan = 'left'; continue; }
        if (/^(right|r|右|右侧|向右)$/.test(tok)) { pan = 'right'; continue; }
        if (/^(up|top|upper|head|face|上|上方|向上|头部|脸部)$/.test(tok)) { vpan = 'up'; continue; }
        if (/^(down|bottom|lower|legs|leg|feet|下|下方|向下|腿部|下半身)$/.test(tok)) { vpan = 'down'; continue; }
        if (/^(center|c|mid|middle|中|居中|回中)$/.test(tok)) { if (pan === null) pan = 'center'; if (vpan === null) vpan = 'center'; continue; }
        const num = Number(tok.replace(/x$/, ''));
        if (Number.isFinite(num) && num >= 0.9 && num <= 1.5) {
            zoom = Math.max(1.0, Math.min(1.45, Number(num.toFixed(2))));
        }
    }

    if (zoom === null && pan === null && vpan === null && dutch === null && motion === null && !focusSpeaker) return null;
    const finalPan = pan || 'center';
    const finalVpan = vpan || 'center';
    const hasOffset = finalPan !== 'center' || finalVpan !== 'center' || Boolean(dutch);
    const minZoomForPan = hasOffset ? 1.14 : 1.0;
    const finalZoom = zoom !== null ? Math.max(zoom, minZoomForPan) : (dutch ? 1.08 : minZoomForPan);
    const maxPanX = Math.min(8, Math.max(0, ((finalZoom - 1) / (2 * finalZoom)) * 100 * 0.85));
    const maxPanY = Math.min(14, Math.max(0, ((finalZoom - 1) / (2 * finalZoom)) * 100 * 1.25));
    const panX = finalPan === 'left' ? Number(maxPanX.toFixed(2)) : (finalPan === 'right' ? Number((-maxPanX).toFixed(2)) : 0);
    const panY = finalVpan === 'up' ? Number(maxPanY.toFixed(2)) : (finalVpan === 'down' ? Number((-maxPanY).toFixed(2)) : 0);

    return {
        zoom: finalZoom,
        pan: finalPan,
        vpan: finalVpan,
        panX,
        panY,
        dutch: dutch ?? 0,
        motion: motion || null,
        focusSpeaker: focusSpeaker || null,
    };
}

export const STAGE_FILTERS = Object.freeze(['off', 'sepia', 'noir', 'night', 'dream', 'blur', 'vignette']);
export const STAGE_WEATHERS = Object.freeze(['off', 'rain', 'snow', 'fog', 'embers', 'dust', 'sakura', 'hearts', 'speedlines']);
export const STAGE_VIGNETTES = Object.freeze(['off', 'dark', 'red', 'pink']);
export const STAGE_OVERLAYS = Object.freeze(['off', 'scanlines', 'film', 'speedlines', 'glitch', 'blood', 'dream']);

export function normalizeOverlayPreset(raw) {
    const v = String(raw || '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
    if (!v || /^(off|none|clear|reset|关闭|无)$/.test(v)) return 'off';
    if (/^(scanlines|scanline|crt|tv|monitor|rec|扫描线|监控|录像)$/.test(v)) return 'scanlines';
    if (/^(film|grain|cinema|retro|old_film|胶片|颗粒|复古)$/.test(v)) return 'film';
    if (/^(speedlines|speed_lines|speed|impact|focus_lines|速度线|集中线|冲击)$/.test(v)) return 'speedlines';
    if (/^(glitch|noise|static|corrupt|error|故障|花屏|干扰)$/.test(v)) return 'glitch';
    if (/^(blood|splatter|bleed|gore|血迹|溅血|血)$/.test(v)) return 'blood';
    if (/^(dream|bloom|halcyon|haze|glow|梦境|柔光|光晕)$/.test(v)) return 'dream';
    return null;
}

export function normalizeVignettePreset(raw) {
    const v = String(raw || '').trim().toLowerCase();
    if (!v || /^(off|none|clear|reset|关闭|无)$/.test(v)) return 'off';
    if (/^(dark|black|shadow|dim|暗角|黑|压迫)$/.test(v)) return 'dark';
    if (/^(red|blood|crimson|danger|红|血|危险|受伤)$/.test(v)) return 'red';
    if (/^(pink|rose|heart|blush|love|粉|心动|晕眩)$/.test(v)) return 'pink';
    return null;
}

export function normalizeEyelidAction(raw) {
    const v = String(raw || '').trim().toLowerCase();
    if (!v) return null;
    if (/^(open|wake|up|off|睁眼|睁开|醒来)$/.test(v)) return 'open';
    if (/^(close|shut|sleep|down|闭眼|闭上|合眼)$/.test(v)) return 'close';
    if (/^(blink|wink|眨眼|失神)$/.test(v)) return 'blink';
    return null;
}

export function normalizeSpeedDirective(raw) {
    const v = String(raw ?? '').trim().toLowerCase();
    if (!v) return null;
    if (/^(instant|immediate|now|snap|瞬时|秒出|立即|瞬间)$/.test(v)) return { multiplier: 1, instant: true };
    if (/^(normal|reset|default|off|正常|恢复|重置|默认)$/.test(v)) return { multiplier: 1, instant: false };
    if (/^(very_slow|crawl|one_by_one|极慢|一字一顿|逐字)$/.test(v)) return { multiplier: 0.15, instant: false };
    if (/^(slow|low|慢|低速|缓慢)$/.test(v)) return { multiplier: 0.45, instant: false };
    if (/^(fast|quick|快|高速|急促)$/.test(v)) return { multiplier: 1.8, instant: false };
    if (/^(very_fast|rush|极快|飞快)$/.test(v)) return { multiplier: 3.0, instant: false };
    const num = Number(v.replace(/x$/, ''));
    if (Number.isFinite(num) && num >= 0.05 && num <= 8) {
        return { multiplier: Math.max(0.08, Math.min(5.0, Number(num.toFixed(2)))), instant: false };
    }
    return null;
}

export function parseAutoNextDirective(args = []) {
    const raw = String(args?.[0] ?? '').trim().replace(/^(?:delay|ms|time)\s*=\s*/i, '').trim().toLowerCase();
    if (!raw) return { enabled: true, delayMs: 160 };
    if (/^(off|false|cancel|none|no|关|关闭|取消)$/.test(raw)) return { enabled: false, delayMs: 0 };
    if (/^(instant|now|0|0ms|0s|立即|马上)$/.test(raw)) return { enabled: true, delayMs: 50 };
    let ms = NaN;
    if (raw.endsWith('ms')) {
        ms = Number(raw.slice(0, -2).trim());
    } else if (raw.endsWith('s')) {
        ms = Number(raw.slice(0, -1).trim()) * 1000;
    } else {
        const n = Number(raw);
        if (Number.isFinite(n)) ms = n <= 5 ? n * 1000 : n;
    }
    if (Number.isFinite(ms) && ms >= 0) {
        return { enabled: true, delayMs: Math.max(50, Math.min(2000, Math.round(ms))) };
    }
    return null;
}

export const BGM_FILTERS = Object.freeze(['off', 'muffled', 'underwater', 'radio']);

export function normalizeBgmFilterPreset(raw) {
    const v = String(raw ?? '').trim().toLowerCase();
    if (!v || /^(off|none|normal|clear|reset|关闭|恢复|正常|无)$/.test(v)) return 'off';
    if (/^(muffled|door|wall|隔墙|闷音|门外)$/.test(v)) return 'muffled';
    if (/^(underwater|water|drown|水下|潜水)$/.test(v)) return 'underwater';
    if (/^(radio|phone|walkie|广播|收音机|电话|对讲机)$/.test(v)) return 'radio';
    return null;
}

export function parseBgmVolDirective(args = []) {
    const arr = Array.isArray(args) ? args : [args];
    let raw = '';
    let rawFade = '';
    for (const item of arr) {
        const s = String(item ?? '').trim();
        if (!s) continue;
        const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.+)$/.exec(s);
        if (kv) {
            const k = kv[1].toLowerCase();
            const v = kv[2].trim().toLowerCase();
            if (k === 'vol' || k === 'volume' || k === 'level') raw = v;
            else if (k === 'fade' || k === 'duration') rawFade = v;
        } else if (!raw) {
            raw = s.toLowerCase();
        } else if (!rawFade) {
            rawFade = s.toLowerCase();
        }
    }
    if (!raw) return null;
    let volume = NaN;
    if (/^(normal|reset|full|off|恢复|正常|还原)$/.test(raw)) volume = 1.0;
    else if (/^(mute|silent|静音)$/.test(raw)) volume = 0.0;
    else if (/^(duck|low|压低|轻)$/.test(raw)) volume = 0.22;
    else if (raw.endsWith('%')) {
        const pct = Number(raw.slice(0, -1).trim());
        if (Number.isFinite(pct)) volume = pct / 100;
    } else {
        volume = Number(raw);
    }
    if (!Number.isFinite(volume)) return null;
    volume = Math.max(0, Math.min(1, Number(volume.toFixed(2))));
    let fadeSeconds = 0.5;
    if (rawFade) {
        const sec = rawFade.endsWith('ms')
            ? Number(rawFade.slice(0, -2).trim()) / 1000
            : Number(rawFade.replace(/s$/, '').trim());
        if (Number.isFinite(sec) && sec >= 0 && sec <= 6) {
            fadeSeconds = Number(sec.toFixed(2));
        }
    }
    return { volume, fadeSeconds };
}

export function normalizeTextStylePreset(raw) {
    const v = String(raw ?? '').trim().toLowerCase();
    if (!v || /^(normal|reset|off|none|default|正常|恢复|重置|无)$/.test(v)) return 'normal';
    if (/^(shout|yell|scream|roar|怒吼|吼叫|大喊|咆哮|震动)$/.test(v)) return 'shout';
    if (/^(whisper|murmur|soft|weak|耳语|气音|轻声|微弱|细语)$/.test(v)) return 'whisper';
    if (/^(echo|reverb|memory|回声|回响|残响)$/.test(v)) return 'echo';
    if (/^(glitch|corrupt|static|故障|乱码|失真|精神污染)$/.test(v)) return 'glitch';
    return null;
}
export const SPRITE_ANIMS = Object.freeze(['tremble', 'flinch', 'lean_in', 'nod', 'breath', 'jump', 'slump', 'step_back', 'bounce', 'sway', 'collapse']);
export const CG_MOTIONS = Object.freeze(['off', 'zoom_in', 'zoom_out', 'pan_up', 'pan_down', 'slow_pan']);

export function normalizeCgMotionPreset(raw) {
    const v = String(raw ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
    if (!v || /^(off|none|static|reset|stop|关闭|停止|无|静止)$/.test(v)) return 'off';
    if (/^(zoom_in|push|in|推近|拉近|放大)$/.test(v)) return 'zoom_in';
    if (/^(zoom_out|pull|out|拉远|缩小)$/.test(v)) return 'zoom_out';
    if (/^(pan_up|up|上移|上扫)$/.test(v)) return 'pan_up';
    if (/^(pan_down|down|下移|下扫)$/.test(v)) return 'pan_down';
    if (/^(slow_pan|pan|横移|平摇|慢扫)$/.test(v)) return 'slow_pan';
    return null;
}
export const ENTRANCE_TRANSITIONS = Object.freeze(['fade', 'slide_left', 'slide_right']);

export function normalizeFilterPreset(raw) {
    const val = String(raw ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
    if (!val || /^(off|none|normal|clear|reset|关闭|恢复|正常|无)$/.test(val)) return 'off';
    if (/^(sepia|retro|memory|flashback|怀旧|泛黄|回忆)$/.test(val)) return 'sepia';
    if (/^(noir|bw|b&w|monochrome|grayscale|黑白)$/.test(val)) return 'noir';
    if (/^(night|dark|cold|midnight|夜色|夜晚|冷色调)$/.test(val)) return 'night';
    if (/^(dream|soft|glow|dreamy|柔焦|梦境|梦幻)$/.test(val)) return 'dream';
    if (/^(blur|dizzy|haze|模糊|眩晕|失神)$/.test(val)) return 'blur';
    if (/^(vignette|focus|tension|暗角|压迫)$/.test(val)) return 'vignette';
    return null;
}

export function normalizeWeatherPreset(raw) {
    const val = String(raw ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
    if (!val || /^(off|none|stop|clear|关闭|停止|无)$/.test(val)) return 'off';
    if (/^(rain|rainy|drizzle|downpour|雨|下雨|雨丝)$/.test(val)) return 'rain';
    if (/^(snow|snowy|snowfall|雪|下雪|飘雪)$/.test(val)) return 'snow';
    if (/^(fog|mist|smoke|薄雾|雾|烟霭|雾气)$/.test(val)) return 'fog';
    if (/^(embers|fire|sparks|ash|火星|余烬|火花)$/.test(val)) return 'embers';
    if (/^(dust|motes|light_dust|浮尘|光尘|微尘)$/.test(val)) return 'dust';
    if (/^(sakura|petals|blossom|樱花|落英|花瓣)$/.test(val)) return 'sakura';
    if (/^(hearts?|love|rose_hearts?|爱心|红心|心形|飘心)$/.test(val)) return 'hearts';
    if (/^(speedlines|speed|action|冲击线|速度线|集中线)$/.test(val)) return 'speedlines';
    return null;
}

export function normalizeSpriteAnim(raw) {
    const val = String(raw ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
    if (!val) return null;
    if (/^(tremble|shiver|shake|fear|颤抖|战栗|发抖)$/.test(val)) return 'tremble';
    if (/^(flinch|stagger|recoil|hit|退缩|受创|后仰|晃动)$/.test(val)) return 'flinch';
    if (/^(lean_in|lean|approach|closer|压近|前倾|逼近|凑近)$/.test(val)) return 'lean_in';
    if (/^(nod|agree|点头|颔首)$/.test(val)) return 'nod';
    if (/^(breath|breathe|pant|sigh|深呼吸|喘息|起伏)$/.test(val)) return 'breath';
    if (/^(jump|hop|leap|跳|轻跳|弹跳)$/.test(val)) return 'jump';
    if (/^(slump|droop|sink|sag|低落|泄气|下沉|沮丧)$/.test(val)) return 'slump';
    if (/^(step_back|stepback|back|retreat|后退|退一步)$/.test(val)) return 'step_back';
    if (/^(bounce|cheer|bob|欢呼|雀跃|轻晃)$/.test(val)) return 'bounce';
    if (/^(sway|rock|wobble|摇晃|晃动|微醺)$/.test(val)) return 'sway';
    if (/^(collapse|fall|faint|drop|倒下|晕倒|跌倒|滑落)$/.test(val)) return 'collapse';
    return null;
}

export function normalizeEntranceTransition(raw) {
    const val = String(raw ?? '').trim().toLowerCase().replace(/[\s\-]+/g, '_');
    if (!val) return null;
    if (/^(fade|crossfade|soft|淡入|淡出|渐隐|渐显)$/.test(val)) return 'fade';
    if (/^(slide_left|from_left|left_in|left_out|左滑|左侧滑入|向左滑出)$/.test(val)) return 'slide_left';
    if (/^(slide_right|from_right|right_in|right_out|右滑|右侧滑入|向右滑出)$/.test(val)) return 'slide_right';
    return null;
}

export function parseShakeDirective(args = []) {
    const tokens = (Array.isArray(args) ? args : [args])
        .map(x => String(x ?? '').trim().replace(/^(?:intensity|level|target|scope)\s*=\s*/i, '').trim().toLowerCase())
        .filter(Boolean);
    let intensity = 'medium';
    let target = 'all';
    for (const tok of tokens) {
        if (/^(light|weak|small|微震|轻震|轻)$/.test(tok)) intensity = 'light';
        else if (/^(medium|mid|normal|中震|中)$/.test(tok)) intensity = 'medium';
        else if (/^(heavy|strong|hard|强震|重震|重|剧烈)$/.test(tok)) intensity = 'heavy';
        else if (/^(stage|bg|background|背景|舞台)$/.test(tok)) target = 'stage';
        else if (/^(sprite|char|character|立绘|人物)$/.test(tok)) target = 'sprite';
        else if (/^(all|both|全部|全舞台)$/.test(tok)) target = 'all';
    }
    return { intensity, target };
}

export function parseFlashDirective(args = []) {
    const tokens = (Array.isArray(args) ? args : [args])
        .map(x => String(x ?? '').trim().replace(/^(?:color|duration|ms|time)\s*=\s*/i, '').trim().toLowerCase())
        .filter(Boolean);
    let color = 'white';
    let durationMs = 250;
    for (const tok of tokens) {
        if (/^(white|白|白闪)$/.test(tok)) color = 'white';
        else if (/^(red|blood|danger|红|红闪)$/.test(tok)) color = 'red';
        else if (/^(black|dark|blink|黑|黑闪)$/.test(tok)) color = 'black';
        else if (/^(gold|amber|light|金|金闪)$/.test(tok)) color = 'gold';
        else {
            const msMatch = tok.endsWith('ms') ? Number(tok.slice(0, -2)) : Number(tok.replace(/s$/, '')) * 1000;
            if (Number.isFinite(msMatch) && msMatch >= 80 && msMatch <= 2000) {
                durationMs = Math.round(msMatch);
            }
        }
    }
    return { color, durationMs };
}

export const DIRECTIVE_TOGGLE_DEFS = Object.freeze([
    { key: 'cutscene', label: '@cutscene 转场幕', group: '舞台与节奏' },
    { key: 'banner', label: '@banner 时空横幅', group: '舞台与节奏' },
    { key: 'wait', label: '@wait 节奏停顿', group: '舞台与节奏' },
    { key: 'speed', label: '@speed 打字速度', group: '舞台与节奏' },
    { key: 'autonext', label: '@autonext 抢话连播', group: '舞台与节奏' },
    { key: 'textstyle', label: '@textstyle 文字特效', group: '舞台与节奏' },
    { key: 'bgm_filter', label: '@bgm_filter BGM 声场滤镜', group: '舞台与节奏' },
    { key: 'bgm_vol', label: '@bgm_vol BGM 动态音量', group: '舞台与节奏' },
    { key: 'sfx_loop', label: '@sfx_loop 循环音效', group: '舞台与节奏' },
    { key: 'cg_motion', label: '@cg_motion CG 运镜', group: '镜头与视觉' },
    { key: 'ui', label: '@ui 隐藏界面', group: '舞台与节奏' },
    { key: 'caption', label: '@caption 居中大字独白', group: '舞台与节奏' },
    { key: 'title', label: '@title 章节开幕标题', group: '舞台与节奏' },
    { key: 'choice', label: '@choice 分支选项', group: '舞台与节奏' },
    { key: 'portrait', label: '@portrait 特写窗', group: '舞台与节奏' },
    { key: 'silhouette', label: '@silhouette 剪影', group: '舞台与节奏' },
    { key: 'camera', label: '@camera 运镜', group: '镜头与视觉' },
    { key: 'frame', label: '@frame 立绘景别', group: '镜头与视觉' },
    { key: 'shake', label: '@shake 震屏', group: '镜头与视觉' },
    { key: 'flash', label: '@flash 闪屏', group: '镜头与视觉' },
    { key: 'filter', label: '@filter 画面滤镜', group: '镜头与视觉' },
    { key: 'weather', label: '@weather 氛围粒子', group: '镜头与视觉' },
    { key: 'cinema', label: '@cinema 电影黑边', group: '镜头与视觉' },
    { key: 'vignette', label: '@vignette 边缘晕影', group: '镜头与视觉' },
    { key: 'overlay', label: '@overlay 屏幕叠层', group: '镜头与视觉' },
    { key: 'eyelid', label: '@eyelid 睁闭眼睑', group: '镜头与视觉' },
    { key: 'anim', label: '@anim 立绘微动作', group: '立绘动作' },
    { key: 'slide', label: '@show/hide 滑入滑出', group: '立绘动作' },
    { key: 'slash', label: '@slash 酒馆斜杠命令', group: '舞台与节奏', defaultEnabled: false },
    { key: 'jump', label: '@jump 剧情锚点跳跃', group: '舞台与节奏', defaultEnabled: false },
    { key: 'ending', label: '@ending 结局落幕演出', group: '舞台与节奏', defaultEnabled: true },
    { key: 'ghost_type', label: '@ghost_type 输入框幽灵打字', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'ui_hijack', label: '@ui_hijack 宿主界面劫持', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'fake_alert', label: '@fake_alert 伪造系统弹窗', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'choice_tamper', label: '@choice_tamper 选项篡改', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'cursor', label: '@cursor 光标与视线跟随', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'toast_whisper', label: '@toast_whisper 私信气泡通知', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'backlog_glitch', label: '@backlog_glitch 回看记录污染', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'meta_sense', label: '@meta_sense 元行为抓包感知', group: '入侵与第四面墙', defaultEnabled: false },
    { key: 'lock', label: '@lock 钥匙锁选项', group: '舞台与节奏', defaultEnabled: false },
    { key: 'timer', label: '@timer 限时抉择倒计时', group: '舞台与节奏', defaultEnabled: false },
    { key: 'if', label: '@if 条件分支开始', group: '舞台与节奏', defaultEnabled: false },
    { key: 'else', label: '@else 条件分支否则', group: '舞台与节奏', defaultEnabled: false },
    { key: 'endif', label: '@endif 条件分支结束', group: '舞台与节奏', defaultEnabled: false },
    { key: 'show_if', label: '@show_if 条件显示选项', group: '舞台与节奏', defaultEnabled: false },
    { key: 'hide_if', label: '@hide_if 条件隐藏选项', group: '舞台与节奏', defaultEnabled: false },
    { key: 'roll', label: '@roll 确定性掷骰写变量', group: '舞台与节奏', defaultEnabled: false },
    { key: 'spotlight', label: '@spotlight 聚光灯聚焦压暗', group: '镜头与视觉', defaultEnabled: false },
    { key: 'bg_blur', label: '@bg_blur 背景独立景深虚化', group: '镜头与视觉', defaultEnabled: false },
    { key: 'speedlines', label: '@speedlines 集中线/速度线', group: '镜头与视觉', defaultEnabled: false },
    { key: 'parallax', label: '@parallax 鼠标微视差景深', group: '镜头与视觉', defaultEnabled: false },
]);

export const DEFAULT_ENABLED_DIRECTIVES = Object.freeze(
    Object.fromEntries(DIRECTIVE_TOGGLE_DEFS.map(d => [d.key, d.defaultEnabled !== false]))
);

export const DEFAULT_EXPRESSIONS = Object.freeze([
    'neutral', 'joy', 'amusement', 'love', 'embarrassment', 'surprise',
    'curiosity', 'sadness', 'grief', 'anger', 'annoyance', 'fear',
    'nervousness', 'confusion', 'pride', 'relief', 'excitement', 'disappointment',
]);

export const WORKBENCH_CORE_EXPRESSIONS = Object.freeze([
    { id: '平静', label: '平静', prompt: '平静自然的表情，神态放松温和，注视镜头' },
    { id: '开心', label: '开心', prompt: '明朗愉快的笑容，眼睛弯起，温暖开心的表情' },
    { id: '害羞', label: '害羞', prompt: '双颊泛红，害羞局促的表情，视线微微躲闪' },
    { id: '惊讶', label: '惊讶', prompt: '眼睛睁大，惊讶吃惊的表情，嘴唇微张' },
    { id: '生气', label: '生气', prompt: '眉头紧锁，生气恼怒的表情，眼神锐利' },
    { id: '悲伤', label: '悲伤', prompt: '眼神垂落，悲伤低落的表情，嘴角微抿' },
    { id: '爱慕', label: '爱慕', prompt: '含情脉脉的注视，柔和红晕，温柔爱意的微笑' },
    { id: '害怕', label: '害怕', prompt: '惊恐害怕的表情，眉毛紧绷，眼神不安' },
    { id: '困惑', label: '困惑', prompt: '微微歪头，困惑不解的表情，眼神疑惑' },
    { id: '愉悦', label: '愉悦', prompt: '俏皮轻笑，带点调侃与愉悦的表情' },
    { id: '紧张', label: '紧张', prompt: '紧张忐忑的表情，额角微汗，神情拘谨' },
    { id: '自豪', label: '自豪', prompt: '自信自豪的微笑，微微扬起下巴，眼神闪亮' },
]);

export const STANDARD_BGM_TAGS = Object.freeze([
    'daily_calm', 'daily_cheerful', 'romantic_soft', 'melancholy', 'tension',
    'battle', 'mystery', 'comedy', 'night_chill', 'emotional_climax', 'stop',
]);

export const STANDARD_AMB_TAGS = Object.freeze([
    'rain', 'wind', 'cafe_chatter', 'school_bell', 'night_crickets',
    'ocean_waves', 'city_traffic', 'fireplace', 'stop',
]);

export const STANDARD_SFX_TAGS = Object.freeze([
    'door_open', 'door_close', 'footsteps', 'knock', 'phone_ring',
    'message_ding', 'heartbeat', 'gasp', 'slap', 'impact', 'chime', 'page_turn',
    'tinnitus', 'glitch_noise', 'camera_shutter', 'tick', 'whoosh', 'beep',
]);

export const POSITIONS = STAGE_POSITIONS;

export const DEFAULT_SPRITE_BASE_PROMPT = '视觉小说角色立绘，上半身半身像，保持角色设定一致，服装与发型完全相同，纯亮绿色色键背景（#00FF00），居中构图，无文字，无水印';

export const DEFAULT_SETTINGS = Object.freeze({
    enabled: false,
    enhanceWaifuMode: true,
    autoSpriteLighting: true,
    immersiveMode: false,
    aiTakeoverMode: false,
    takeoverContinuePrompt: '',
    takeoverBranchPrompt: '',
    choiceNudgeEnabled: true,
    choiceNudgeSoftThreshold: 2,
    choiceNudgeHardThreshold: 3,
    choiceNudgePosition: 'in_chat', // 'in_chat' | 'before_chat' | 'system_top'
    choiceNudgeDepth: 0,
    choiceNudgeRole: 'system', // 'system' | 'user' | 'assistant'
    choiceNudgeSoftTemplate: '',
    choiceNudgeHardTemplate: '',
    singleFloorMode: false,
    autoSyncRegexPresets: true,
    injectPrompt: true,
    injectPosition: 'in_chat', // 'in_chat' | 'before_chat' | 'system_top'
    injectRole: 'system', // 'system' | 'user' | 'assistant'
    injectDepth: 1,
    directorPromptTemplate: '',
      thoughtRuleTemplate: '',
      audioRuleTemplate: '',
    injectStageState: true,
    stageStatePosition: 'follow', // 'follow' | 'in_chat' | 'before_chat' | 'system_top'
    stageStateDepth: 1,
    stageStateRole: 'system', // 'system' | 'user' | 'assistant'
    varBridgeMvu: true,
    injectVarState: true,
    varStatePosition: 'follow_stage', // 'follow_stage' | 'in_chat' | 'before_chat' | 'system_top'
    varStateDepth: 1,
    varStateRole: 'system', // 'system' | 'user' | 'assistant'
    varStateTemplate: '',
    varSchemaEntries: [],
    varRulesText: '',
    includeNativeLocalVars: true,
    enabledDirectives: { ...DEFAULT_ENABLED_DIRECTIVES },
    directivePromptOverrides: {},
    stageStateTemplate: '',
    customExpressions: [],
    selectedWorkbenchExpressions: null,
    expressionPromptOverrides: {},
    expressionNameOverrides: {},
    customBgStylePresets: [],
    bgStylePromptOverrides: {},
    stripHistoryCues: true,
    historyKeepTurns: 1,
    thoughtMode: false,
    hideNarratorIdentity: true,
    choiceSendMode: 'auto',
    typewriterSpeed: 36,
    typewriterPunctuationPause: true,
    typewriterBlip: true,
    dialogueColorEnabled: false,
    thoughtTextColor: '#9fb3c8',
    preSanitizePatterns: [
        '<thinking>[\\s\\S]*?<\\/thinking>',
        '<thought>[\\s\\S]*?<\\/thought>',
        '<reasoning>[\\s\\S]*?<\\/reasoning>',
    ],
    statusDrawerPatterns: [
        '<status[^>]*>[\\s\\S]*?<\\/status>',
        '<details[^>]*class=["\'][^"\']*status[^"\']*["\'][^>]*>[\\s\\S]*?<\\/details>',
    ],
    bgMappings: {},
    bgSourceMode: 'local',
    bgSearchEmptyOnly: true,
    fuzzyTagMatch: true,
    omitPromptResourceTags: false,
    omitPromptExpressions: false,
    audioSourceModes: { bgm: 'pool', amb: 'pool', sfx: 'pool' },
    freesoundApiKey: '',
    audioPools: { bgm: {}, amb: {}, sfx: {} },
    customDirectives: [],
    workbenchDirectivesScope: '',
    atAutocompleteAlways: true,
    scopedConfigs: {},
    characterCostumes: {},
    audioVolume: { master: 0.85, bgm: 0.45, amb: 0.35, sfx: 0.8, tts: 0.95 },
    audioMuted: false,
    audioDuckingEnabled: true,
    audioDuckingLevel: 0.3,
    ttsVoiceEnhance: true,
    tts: {
        enabled: false,
        generationMode: 'stream_preload',
        streamPreload: true,
        persistAudio: false,
        savedAudioMap: {},
        blobCacheLimit: 40,
        defaultProvider: 'st_builtin',
        endpoints: {
            openai: { url: 'https://api.openai.com/v1/audio/speech', apiKey: '', model: 'tts-1' },
            fish_audio: { url: 'https://api.fish.audio/v1/tts', apiKey: '', model: 'speech-1.6' },
            gpt_sovits: { url: 'http://127.0.0.1:9880/tts', textLang: 'auto', refAudioPath: '', promptText: '', promptLang: 'zh' },
        },
        voiceBindings: {
            Narrator: { provider: 'st_builtin', voiceId: '', speed: 1.0, textColor: '', emotionMap: {} },
            User: { provider: 'st_builtin', voiceId: '', speed: 1.0, textColor: '', emotionMap: {} },
        },
    },
    imageApi: {
        provider: 'openai_edit',
        openai: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-image-1', size: '1024x1536' },
        gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: '', model: 'gemini-2.5-flash-image-preview' },
        sdWebui: { baseUrl: 'http://127.0.0.1:7860', denoisingStrength: 0.55, steps: 26, cfgScale: 7, sampler: 'DPM++ 2M Karras' },
        comfyui: { baseUrl: 'http://127.0.0.1:8188', workflowJson: '' },
    },
    cgImageApi: {
        provider: 'openai_edit',
        openai: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-image-1', size: '1536x1024' },
        gemini: { baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: '', model: 'gemini-2.5-flash-image-preview' },
        sdWebui: { baseUrl: 'http://127.0.0.1:7860', denoisingStrength: 0.55, steps: 26, cfgScale: 7, sampler: 'DPM++ 2M Karras' },
        comfyui: { baseUrl: 'http://127.0.0.1:8188', workflowJson: '' },
    },
    spriteBasePrompt: DEFAULT_SPRITE_BASE_PROMPT,
    bgRemover: {
        mode: 'chromakey',
        keyColor: '#00FF00',
        tolerance: 42,
        feather: 14,
        spillSuppression: 0.5,
        externalUrl: '',
        externalApiKey: '',
    },
    cg: {
        enabled: true,
        mode: 'auto',
        cooldownSeconds: 45,
        aspectRatio: '16:9',
        stylePrompt: '视觉小说剧情CG插画，日系二次元动漫厚涂风格，电影级光影，细节丰富，高画质杰作',
        promptTemplate: '{{style}}。{{chars}}。{{bg}}。场景画面：{{desc}}',
        rulePrompt: '',
        album: [],
    },
});

export function deepMergeDefaults(target, defaults = DEFAULT_SETTINGS) {
    if (!target || typeof target !== 'object') return structuredClone(defaults);
    const out = Array.isArray(defaults) ? [...target] : { ...target };
    for (const [key, defVal] of Object.entries(defaults)) {
        if (out[key] === undefined) {
            out[key] = structuredClone(defVal);
        } else if (
            defVal && typeof defVal === 'object' && !Array.isArray(defVal) &&
            typeof out[key] === 'object' && !Array.isArray(out[key])
        ) {
            out[key] = deepMergeDefaults(out[key], defVal);
        }
    }
    return out;
}

export function ensureDefaultsInPlace(target, defaults = DEFAULT_SETTINGS) {
    if (!target || typeof target !== 'object' || Array.isArray(target)) {
        return structuredClone(defaults);
    }
    for (const [key, defVal] of Object.entries(defaults)) {
        if (target[key] === undefined) {
            target[key] = structuredClone(defVal);
        } else if (
            defVal && typeof defVal === 'object' && !Array.isArray(defVal) &&
            target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])
        ) {
            ensureDefaultsInPlace(target[key], defVal);
        }
    }
    return target;
}

export function getChatScopeInfo(ctx) {
    if (!ctx) return { key: 'global', type: 'global', label: '全局默认', name: '全局默认' };
    if (ctx.groupId) {
        const gid = String(ctx.groupId);
        const group = Array.isArray(ctx.groups) ? ctx.groups.find(g => String(g.id) === gid) : null;
        const name = group?.name || gid;
        return { key: `group:${gid}`, type: 'group', label: name, name };
    }
    const chars = Array.isArray(ctx.characters) ? ctx.characters : [];
    if (ctx.characterId !== undefined && ctx.characterId !== null && chars[ctx.characterId]) {
        const ch = chars[ctx.characterId];
        const idPart = ch.avatar || ch.name || String(ctx.characterId);
        const name = ch.name || idPart;
        return { key: `char:${idPart}`, type: 'char', label: name, name };
    }
    return { key: 'global', type: 'global', label: '全局默认', name: '全局默认' };
}

export function getScopedBgMappings(settings, ctx) {
    const preferred = String(settings?.workbenchBgScope || '').trim();
    if (preferred === 'global') {
        return settings?.bgMappings || {};
    }
    if (preferred) {
        const prefScoped = settings?.scopedConfigs?.[preferred];
        if (prefScoped && prefScoped.bgMappings !== undefined) {
            return prefScoped.bgMappings || {};
        }
    }
    const scope = getChatScopeInfo(ctx);
    const scoped = scope.key !== 'global' ? settings?.scopedConfigs?.[scope.key] : null;
    if (scoped && scoped.bgMappings !== undefined) return scoped.bgMappings || {};
    return settings?.bgMappings || {};
}

export function getScopedAudioPools(settings, ctx) {
    const preferred = String(settings?.workbenchAudioScope || '').trim();
    if (preferred === 'global') {
        return settings?.audioPools || { bgm: {}, amb: {}, sfx: {} };
    }
    if (preferred) {
        const prefScoped = settings?.scopedConfigs?.[preferred];
        if (prefScoped && prefScoped.audioPools !== undefined) {
            return prefScoped.audioPools || { bgm: {}, amb: {}, sfx: {} };
        }
    }
    const scope = getChatScopeInfo(ctx);
    const scoped = scope.key !== 'global' ? settings?.scopedConfigs?.[scope.key] : null;
    if (scoped && scoped.audioPools !== undefined) return scoped.audioPools || { bgm: {}, amb: {}, sfx: {} };
    return settings?.audioPools || { bgm: {}, amb: {}, sfx: {} };
}

export function resolveTargetAudioPools(settings, ctx, { create = false, scopeOverride = '' } = {}) {
    const chatScope = getChatScopeInfo(ctx);
    let targetKey = String(scopeOverride || settings?.workbenchAudioScope || '').trim();
    if (!targetKey) {
        const hasScoped = chatScope.key !== 'global' && settings?.scopedConfigs?.[chatScope.key]?.audioPools !== undefined;
        targetKey = hasScoped ? chatScope.key : 'global';
    }
    if (targetKey === 'global') {
        if (create && !settings.audioPools) settings.audioPools = { bgm: {}, amb: {}, sfx: {} };
        return { scopeKey: 'global', pools: settings?.audioPools || { bgm: {}, amb: {}, sfx: {} } };
    }
    if (create) {
        settings.scopedConfigs = settings.scopedConfigs || {};
        const curEntry = settings.scopedConfigs[targetKey] || {};
        settings.scopedConfigs[targetKey] = {
            ...curEntry,
            label: curEntry.label || (targetKey === chatScope.key ? chatScope.label : targetKey.replace(/^(char|group):/, '')),
            type: curEntry.type || (targetKey.startsWith('group:') ? 'group' : 'char'),
            audioPools: curEntry.audioPools || { bgm: {}, amb: {}, sfx: {} },
        };
        return { scopeKey: targetKey, pools: settings.scopedConfigs[targetKey].audioPools };
    }
    const scopedPools = settings?.scopedConfigs?.[targetKey]?.audioPools;
    return { scopeKey: targetKey, pools: scopedPools || { bgm: {}, amb: {}, sfx: {} } };
}

export function isAudioTagInPool(settings, ctx, cueTypeOrChannel, tag, { scopeOverride = '' } = {}) {
    const cleanTag = String(tag || '').trim().toLowerCase();
    if (!cleanTag) return false;
    const ch = cueTypeOrChannel === 'sfx_loop' ? 'sfx' : cueTypeOrChannel;
    const map = resolveTargetAudioPools(settings, ctx, { create: false, scopeOverride }).pools?.[ch] || {};
    const key = Object.keys(map).find((k) => {
        const parts = String(k || '').split(/[,，、;|/]+/).map(p => p.trim().toLowerCase()).filter(Boolean);
        return parts.length > 0 ? parts.includes(cleanTag) : String(k || '').trim().toLowerCase() === cleanTag;
    });
    const raw = key ? map[key] : null;
    return Array.isArray(raw) ? raw.length > 0 : Boolean(raw);
}

export function mergeLegacyScopedVoiceBindings(settings) {
    if (!settings || typeof settings !== 'object') return false;
    const scopedConfigs = settings.scopedConfigs;
    if (!scopedConfigs || typeof scopedConfigs !== 'object') return false;
    settings.tts = settings.tts || {};
    const globalMap = (settings.tts.voiceBindings && typeof settings.tts.voiceBindings === 'object') ? settings.tts.voiceBindings : {};
    settings.tts.voiceBindings = globalMap;
    const lowerExists = new Set(Object.keys(globalMap).map(k => k.trim().toLowerCase()).filter(Boolean));
    let changed = false;
    for (const [scopeKey, sc] of Object.entries(scopedConfigs)) {
        if (!sc || typeof sc !== 'object' || sc.voiceBindings === undefined) continue;
        const legacy = sc.voiceBindings;
        if (legacy && typeof legacy === 'object') {
            for (const [speaker, cfg] of Object.entries(legacy)) {
                const clean = String(speaker || '').trim();
                if (!clean || !cfg || typeof cfg !== 'object') continue;
                const low = clean.toLowerCase();
                if (!lowerExists.has(low)) {
                    globalMap[clean] = structuredClone(cfg);
                    lowerExists.add(low);
                }
            }
        }
        delete sc.voiceBindings;
        changed = true;
        const hasOther = Object.keys(sc).some(k => !['label', 'type'].includes(k) && sc[k] !== undefined);
        if (!hasOther) delete scopedConfigs[scopeKey];
    }
    return changed;
}

export function getScopedVoiceBindings(settings, _ctx) {
    const globalMap = settings?.tts?.voiceBindings || {};
    const scopedConfigs = settings?.scopedConfigs;
    if (!scopedConfigs || typeof scopedConfigs !== 'object') return globalMap;
    let hasLegacy = false;
    for (const sc of Object.values(scopedConfigs)) {
        if (sc && sc.voiceBindings && typeof sc.voiceBindings === 'object' && Object.keys(sc.voiceBindings).length) {
            hasLegacy = true; break;
        }
    }
    if (!hasLegacy) return globalMap;
    const merged = { ...globalMap };
    const lowerExists = new Set(Object.keys(merged).map(k => k.trim().toLowerCase()).filter(Boolean));
    for (const sc of Object.values(scopedConfigs)) {
        if (!sc?.voiceBindings || typeof sc.voiceBindings !== 'object') continue;
        for (const [speaker, cfg] of Object.entries(sc.voiceBindings)) {
            const clean = String(speaker || '').trim();
            if (!clean || lowerExists.has(clean.toLowerCase())) continue;
            merged[clean] = cfg;
            lowerExists.add(clean.toLowerCase());
        }
    }
    return merged;
}

export function getScopedCgAlbum(settings, ctx) {
    const scope = getChatScopeInfo(ctx);
    if (scope.key !== 'global') {
        return settings?.scopedConfigs?.[scope.key]?.cgAlbum || [];
    }
    return settings?.cg?.album || [];
}
export const AUTO_RESET_DIRECTIVES = new Set([
    'filter',
    'weather',
    'cinema',
    'vignette',
    'overlay',
    'spotlight',
    'bg_blur',
    'speedlines',
    'parallax',
    'camera',
    'portrait',
    'silhouette',
    'bgm_filter',
    'bgm_vol',
    'sfx_loop',
    'ui_hijack',
    'cursor',
    'backlog_glitch',
]);

export function getAutoResetMeta(cue) {
    if (!cue || !cue.type) return null;
    switch (cue.type) {
        case CUE_TYPE.FILTER: {
            const off = !cue.preset || cue.preset === 'off';
            return {
                slotKey: 'filter',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.FILTER, preset: 'off', blocking: false },
            };
        }
        case CUE_TYPE.WEATHER: {
            const off = !cue.weather || cue.weather === 'off';
            return {
                slotKey: 'weather',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.WEATHER, weather: 'off', intensity: 'medium', blocking: false },
            };
        }
        case CUE_TYPE.CINEMA: {
            const off = !cue.enabled;
            return {
                slotKey: 'cinema',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.CINEMA, enabled: false, blocking: false },
            };
        }
        case CUE_TYPE.VIGNETTE: {
            const off = !cue.preset || cue.preset === 'off';
            return {
                slotKey: 'vignette',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.VIGNETTE, preset: 'off', blocking: false },
            };
        }
        case CUE_TYPE.SPOTLIGHT: {
            const off = !cue.speaker || /^(off|none|reset|关闭)$/i.test(String(cue.speaker)) || /^(off|none|reset|关闭)$/i.test(String(cue.mode || ''));
            return {
                slotKey: 'spotlight',
                isReset: off,
                resetCue: off ? null : { type: CUE_TYPE.SPOTLIGHT, speaker: 'off', mode: 'off', blocking: false },
            };
        }
        case CUE_TYPE.BG_BLUR: {
            const off = !cue.strength || cue.strength <= 0;
            return {
                slotKey: 'bg_blur',
                isReset: off,
                resetCue: off ? null : { type: CUE_TYPE.BG_BLUR, strength: 0, blocking: false },
            };
        }
        case CUE_TYPE.SPEEDLINES: {
            const off = !cue.style || cue.style === 'off';
            return {
                slotKey: 'speedlines',
                isReset: off,
                resetCue: off ? null : { type: CUE_TYPE.SPEEDLINES, style: 'off', blocking: false },
            };
        }
        case CUE_TYPE.PARALLAX: {
            const off = !cue.strength || cue.strength <= 0;
            return {
                slotKey: 'parallax',
                isReset: off,
                resetCue: off ? null : { type: CUE_TYPE.PARALLAX, strength: 0, blocking: false },
            };
        }
        case CUE_TYPE.OVERLAY: {
            const off = !cue.preset || cue.preset === 'off';
            return {
                slotKey: 'overlay',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.OVERLAY, preset: 'off', blocking: false },
            };
        }
        case CUE_TYPE.CAMERA: {
            const off = Number(cue.zoom ?? 1) <= 1.001
                && Math.abs(Number(cue.panX ?? 0)) < 0.01
                && Math.abs(Number(cue.panY ?? 0)) < 0.01
                && Math.abs(Number(cue.dutch ?? 0)) < 0.01
                && !cue.focusSpeaker
                && !cue.motion;
            return {
                slotKey: 'camera',
                cancelOnly: off,
                resetCue: off ? null : {
                    type: CUE_TYPE.CAMERA,
                    zoom: 1,
                    pan: 'center',
                    vpan: 'center',
                    panX: 0,
                    panY: 0,
                    dutch: 0,
                    motion: null,
                    focusSpeaker: null,
                    blocking: false,
                },
            };
        }
        case CUE_TYPE.PORTRAIT: {
            const off = cue.action === 'close';
            return {
                slotKey: 'portrait',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.PORTRAIT, action: 'close', speaker: '', blocking: false },
            };
        }
        case CUE_TYPE.SILHOUETTE: {
            const speaker = String(cue.speaker || '').trim();
            if (!speaker) return null;
            const off = !cue.enabled;
            return {
                slotKey: `silhouette:${speaker}`,
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.SILHOUETTE, speaker, enabled: false, blocking: false },
            };
        }
        case CUE_TYPE.BGM_FILTER: {
            const off = !cue.preset || cue.preset === 'off';
            return {
                slotKey: 'bgm_filter',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.BGM_FILTER, preset: 'off', blocking: false },
            };
        }
        case CUE_TYPE.BGM_VOL: {
            const v = Number(cue.volume ?? 1);
            const off = !Number.isFinite(v) || Math.abs(v - 1) < 0.01;
            return {
                slotKey: 'bgm_vol',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.BGM_VOL, volume: 1.0, fadeSeconds: 0.5, blocking: false },
            };
        }
        case CUE_TYPE.SFX_LOOP: {
            const t = String(cue.tag || '').trim().toLowerCase();
            const off = cue.action === 'off' || !t || /^(off|stop|none|clear|关闭|停止|无)$/.test(t);
            return {
                slotKey: 'sfx_loop',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.SFX_LOOP, action: 'off', tag: '', blocking: false },
            };
        }
        case CUE_TYPE.UI_HIJACK: {
            const t = String(cue.target || '').trim().toLowerCase();
            const off = !t || /^(off|reset|clear|关闭|恢复)$/.test(t) || /^(off|reset|clear|关闭|恢复)$/i.test(String(cue.text || '').trim());
            return {
                slotKey: `ui_hijack:${t || 'all'}`,
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.UI_HIJACK, target: t || 'title', text: 'off', blocking: false },
            };
        }
        case CUE_TYPE.CURSOR: {
            const st = String(cue.style || '').trim().toLowerCase();
            const off = !st || /^(off|reset|none|关闭)$/.test(st);
            return {
                slotKey: 'cursor',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.CURSOR, style: 'off', blocking: false },
            };
        }
        case CUE_TYPE.BACKLOG_GLITCH: {
            const m = String(cue.mode || '').trim().toLowerCase();
            const off = !m || /^(off|reset|clear|关闭)$/.test(m);
            return {
                slotKey: 'backlog_glitch',
                cancelOnly: off,
                resetCue: off ? null : { type: CUE_TYPE.BACKLOG_GLITCH, mode: 'off', text: '', blocking: false },
            };
        }
        case CUE_TYPE.BG:
            return { slotKey: 'sfx_loop', cancelOnly: true, resetCue: null };
        case CUE_TYPE.HIDE:
            if (/^(all|\*|全部|全员)$/i.test(String(cue.speaker || '').trim())) {
                return { slotKey: 'portrait', cancelOnly: true, resetCue: null };
            }
            return null;
        default:
            return null;
    }
}
export const DEFAULT_TAKEOVER_CONTINUE_PROMPT = [
    '[系统推进] 请保持当前场景与时间线，自然向前推进一个新的剧情节点（新动作、新对话或新转折），不要复述上一楼已经发生的内容。',
    '若已连续两段没有交互，请在本段中段安排一个有意义的 @choice（含 @branch 即时反应与后续缓冲台词），禁止只在末尾单独抛选项。',
].join('\n');

export const DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE = [
    '[选项节奏提醒] 当前已连续 {{streak}} 段剧情没有互动选项（软提醒阈值 {{threshold}}）。',
    '如果本幕节奏合适，请自然插入一个有意义的 @choice 分支选项，让玩家参与推进。',
].join('\n');

export const DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE = [
    '[选项节奏强制提醒] 当前已连续 {{streak}} 段剧情没有互动选项（已达到强制阈值 {{threshold}}）。',
    '请务必在本幕合适位置给出一个有意义的 @choice 分支选项，避免长时间单向播片。',
].join('\n');

export function renderChoiceNudgeTemplate(template, { streak = 0, threshold = 0, level = 'soft' } = {}) {
    return String(template || '')
        .replace(/\{\{\s*streak\s*\}\}/gi, String(streak))
        .replace(/\{\{\s*threshold\s*\}\}/gi, String(threshold))
        .replace(/\{\{\s*level\s*\}\}/gi, String(level));
}

export const DEFAULT_TAKEOVER_BRANCH_PROMPT = [
    '[分支承接] 玩家刚刚在「{{anchor}}」选择了：「{{pickedOption}}」。',
    '请只基于玩家实际选中的分支继续向后推进剧情，切勿复述上一楼台词或提及未选中的分支。',
    '如需下一次抉择，请放在本段中段并附带 @branch 与后续缓冲台词，禁止末尾裸出 @choice。',
].join('\n');

export function getScopedDirectiveConfig(settings, ctx = null) {
    const preferred = String(settings?.workbenchDirectivesScope || '').trim();
    const chatScope = getChatScopeInfo(ctx);
    let activeKey = chatScope.key;
    if (preferred === 'global') {
        activeKey = 'global';
    } else if (preferred) {
        activeKey = preferred;
    }
    const sc = activeKey !== 'global' ? settings?.scopedConfigs?.[activeKey] : null;
    const hasScoped = Boolean(
        sc && (
            sc.enabledDirectives !== undefined
            || sc.directivePromptOverrides !== undefined
            || sc.customDirectives !== undefined
        )
    );
    if (hasScoped) {
        return {
            enabledDirectives: {
                ...DEFAULT_ENABLED_DIRECTIVES,
                ...(sc.enabledDirectives !== undefined ? sc.enabledDirectives : (settings?.enabledDirectives || {})),
            },
            directivePromptOverrides: sc.directivePromptOverrides !== undefined
                ? (sc.directivePromptOverrides || {})
                : (settings?.directivePromptOverrides || {}),
            customDirectives: Array.isArray(sc.customDirectives) ? sc.customDirectives : [],
            scopeKey: activeKey,
            requestedScopeKey: activeKey,
            isScoped: true,
        };
    }
    return {
        enabledDirectives: { ...DEFAULT_ENABLED_DIRECTIVES, ...(settings?.enabledDirectives || {}) },
        directivePromptOverrides: settings?.directivePromptOverrides || {},
        customDirectives: Array.isArray(settings?.customDirectives) ? settings.customDirectives : [],
        scopeKey: 'global',
        requestedScopeKey: activeKey,
        isScoped: false,
    };
}

export function getScopedPromptTemplates(settings, ctx = null) {
    const preferred = String(settings?.workbenchPromptScope || '').trim();
    const chatScope = getChatScopeInfo(ctx);
    let activeKey = chatScope.key;
    let activeLabel = chatScope.label;
    if (preferred === 'global') {
        activeKey = 'global';
        activeLabel = '全局默认';
    } else if (preferred) {
        activeKey = preferred;
        activeLabel = settings?.scopedConfigs?.[preferred]?.label || (preferred === chatScope.key ? chatScope.label : preferred.replace(/^(char|group):/, ''));
    }
    const pt = activeKey !== 'global' ? settings?.scopedConfigs?.[activeKey]?.promptTemplates : null;
    const legacyTo = activeKey !== 'global' ? settings?.scopedConfigs?.[activeKey]?.takeoverPrompts : null;
    const pick = (scopedVal, globalVal) => {
        if (typeof scopedVal === 'string' && scopedVal.trim()) return scopedVal;
        return typeof globalVal === 'string' ? globalVal : '';
    };
    return {
        directorPromptTemplate: pick(pt?.directorPromptTemplate, settings?.directorPromptTemplate),
        thoughtRuleTemplate: pick(pt?.thoughtRuleTemplate, settings?.thoughtRuleTemplate),
        cgRulePrompt: pick(pt?.cgRulePrompt, settings?.cg?.rulePrompt),
        audioRuleTemplate: pick(pt?.audioRuleTemplate, settings?.audioRuleTemplate),
        stageStateTemplate: pick(pt?.stageStateTemplate, settings?.stageStateTemplate),
        varStateTemplate: pick(pt?.varStateTemplate, settings?.varStateTemplate),
        takeoverContinuePrompt: pick(pt?.takeoverContinuePrompt ?? legacyTo?.continuePrompt, settings?.takeoverContinuePrompt),
        takeoverBranchPrompt: pick(pt?.takeoverBranchPrompt ?? legacyTo?.branchPrompt, settings?.takeoverBranchPrompt),
        choiceNudgeSoftTemplate: pick(pt?.choiceNudgeSoftTemplate, settings?.choiceNudgeSoftTemplate),
        choiceNudgeHardTemplate: pick(pt?.choiceNudgeHardTemplate, settings?.choiceNudgeHardTemplate),
        scopeKey: activeKey,
        scopeLabel: activeLabel,
        isScoped: Boolean(pt && Object.values(pt).some(v => typeof v === 'string' && v.trim())),
    };
}

export function getScopedMetaWhisperPools(settings, ctx = null) {
    const chatScope = getChatScopeInfo(ctx);
    const activeKey = chatScope?.key || 'global';
    const scoped = activeKey !== 'global' ? settings?.scopedConfigs?.[activeKey]?.metaWhisperPools : null;
    const globalPools = settings?.metaWhisperPools || null;
    return { ...(globalPools || {}), ...(scoped || {}) };
}

export function getScopedTakeoverPrompts(settings, ctx = null) {
    const tpls = getScopedPromptTemplates(settings, ctx);
    const pt = tpls.scopeKey !== 'global' ? settings?.scopedConfigs?.[tpls.scopeKey]?.promptTemplates : null;
    const legacyTo = tpls.scopeKey !== 'global' ? settings?.scopedConfigs?.[tpls.scopeKey]?.takeoverPrompts : null;
    const hasScoped = Boolean(
        (pt && (pt.takeoverContinuePrompt?.trim() || pt.takeoverBranchPrompt?.trim()))
        || (legacyTo && (legacyTo.continuePrompt?.trim() || legacyTo.branchPrompt?.trim()))
    );
    return {
        continuePrompt: tpls.takeoverContinuePrompt?.trim() ? tpls.takeoverContinuePrompt : DEFAULT_TAKEOVER_CONTINUE_PROMPT,
        branchPrompt: tpls.takeoverBranchPrompt?.trim() ? tpls.takeoverBranchPrompt : DEFAULT_TAKEOVER_BRANCH_PROMPT,
        scopeKey: tpls.scopeKey,
        scopeLabel: tpls.scopeLabel,
        isScoped: hasScoped,
    };
}

export function renderTakeoverPromptTemplate(template, { pickedOption = '', anchor = '' } = {}) {
    return String(template || '')
        .replace(/\{\{\s*pickedOption\s*\}\}/gi, String(pickedOption || ''))
        .replace(/\{\{\s*anchor\s*\}\}/gi, String(anchor || '当前场景'));
}
