export const TRANSITION_PRESETS = Object.freeze(['crossfade', 'fade_black', 'fade_white', 'blur_dissolve', 'wipe_left', 'wipe_right', 'iris_in', 'slide_left', 'slide_right']);
export const STAGE_POSITIONS = Object.freeze(['far_left', 'left', 'center_left', 'center', 'center_right', 'right', 'far_right']);

const DIRECTIVE_CATEGORIES = Object.freeze({
    SCENE: 'scene',
    CHARACTER: 'character',
    CAMERA: 'camera',
    FX: 'fx',
    AUDIO: 'audio',
    UI: 'ui',
    TEXT: 'text',
    FLOW: 'flow',
    META: 'meta',
    CUSTOM: 'custom',
});

export const DIRECTIVE_CATEGORY_META = Object.freeze([
    Object.freeze({ key: DIRECTIVE_CATEGORIES.SCENE, label: '场景' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.CHARACTER, label: '角色' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.CAMERA, label: '镜头' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.FX, label: '特效' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.AUDIO, label: '音频' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.UI, label: '界面' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.TEXT, label: '文字' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.FLOW, label: '流程' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.META, label: '入侵' }),
    Object.freeze({ key: DIRECTIVE_CATEGORIES.CUSTOM, label: '自定义' }),
]);
export const DIRECTIVE_CATEGORY_LABELS = Object.freeze(Object.fromEntries(DIRECTIVE_CATEGORY_META.map(c => [c.key, c.label])));

const PROMPT_CATEGORY_GROUPS = Object.freeze([
    { id: 'scene', label: '场景', categories: ['scene'] },
    { id: 'character', label: '角色', categories: ['character'] },
    { id: 'camera_fx', label: '镜头与特效', categories: ['camera', 'fx'] },
    { id: 'audio', label: '音频', categories: ['audio'] },
    { id: 'ui_flow', label: '界面与节奏', categories: ['ui', 'text', 'flow'] },
    { id: 'meta', label: '入侵与第四面墙', categories: ['meta'] },
    { id: 'custom', label: '自定义指令', categories: ['custom'] },
]);

export const PARAM_ENUMS = Object.freeze({
    pos: Object.freeze({
        key: 'pos',
        label: '站位',
        values: STAGE_POSITIONS.join('/'),
    }),
    dist: Object.freeze({
        key: 'dist',
        label: '景深',
        values: 'close/normal/far',
    }),
    frame: Object.freeze({
        key: 'frame',
        label: '景别',
        values: 'bust/full/face/legs',
    }),
    slide: Object.freeze({
        key: 'slide',
        label: '进退动画',
        values: 'fade/slide_left/slide_right',
    }),
    intensity: Object.freeze({
        key: 'intensity',
        label: '强度',
        values: 'light/medium/heavy',
    }),
    transition: Object.freeze({
        key: 'transition',
        label: '切景过渡',
        values: TRANSITION_PRESETS.join('/'),
    }),
});

const p = (
    name,
    desc = '',
    { values = '', enumRef = '', requires = '', kw = false, required = false, defaultValue = '' } = {}
) => {
    const resolvedValues = values || (enumRef && PARAM_ENUMS[enumRef] ? PARAM_ENUMS[enumRef].values : '');
    return Object.freeze({
        name,
        desc,
        values: resolvedValues,
        enumRef: enumRef || '',
        requires: requires || '',
        kw,
        required,
        defaultValue,
    });
};

const P_LINES = p('lines', '持续句数，播完 N 句台词后自动复原', { values: 'N', kw: true });

function getEffectiveParams(params = [], activeDirectives = null) {
    if (!Array.isArray(params) || params.length === 0) return [];
    if (!activeDirectives || typeof activeDirectives !== 'object') return params;
    return params.filter(param => !param?.requires || Boolean(activeDirectives[param.requires]));
}

export function buildDirectiveSignature(
    name,
    params = [],
    { bare = false, activeDirectives = null, sharedEnums = null } = {}
) {
    const effective = getEffectiveParams(params, activeDirectives);
    if (effective.length === 0) {
        return bare ? `@${name}` : `@${name}()`;
    }
    const parts = effective.map((param) => {
        const opt = param.required ? '' : '?';
        const isShared = Boolean(param.enumRef && sharedEnums && sharedEnums.has(param.enumRef));
        const sharedLabel = isShared ? (PARAM_ENUMS[param.enumRef]?.label || param.name) : '';
        const valPart = isShared ? sharedLabel : (param.values || param.name);
        if (param.kw) {
            return `${param.name}=${isShared ? sharedLabel : (param.values || param.defaultValue || '值')}${opt}`;
        }
        return `${valPart}${opt}`;
    });
    return `@${name}(${parts.join(', ')})`;
}

const reg = (name, category, description, {
    params = [],
    inline = false,
    lines = false,
    bare = false,
    aliases = [],
    example = '',
    promptKey = undefined,
    promptMode = 'core', // 'core' | 'toggle' | 'companion' | 'internal'
    companionOf = null,
    promptNote = '',
    defaultEnabled = true,
} = {}) => {
    const finalParams = lines && !params.some(x => x.name === 'lines')
        ? [...params, P_LINES]
        : [...params];
    const signature = buildDirectiveSignature(name, finalParams, { bare });
    const resolvedPromptKey = promptKey !== undefined
        ? promptKey
        : ((promptMode === 'core' || promptMode === 'toggle') ? name : null);
    return Object.freeze({
        name,
        category,
        signature,
        description,
        inlineAllowed: inline,
        supportsLines: lines,
        allowBare: bare,
        aliases: Object.freeze(aliases),
        example: example || signature,
        params: Object.freeze(finalParams),
        promptKey: resolvedPromptKey,
        promptMode,
        companionOf,
        promptNote,
        defaultEnabled: defaultEnabled !== false,
        isBuiltin: true,
    });
};

export const BUILTIN_DIRECTIVE_REGISTRY = Object.freeze([
    // --- Scene ---
    reg('bg', 'scene', '切换背景场景，支持过渡与可选过场字幕。', {
        params: [
            p('背景标签', '背景名或映射标签', { required: true }),
            p('transition', '切景过渡效果', { enumRef: 'transition', kw: true }),
            p('caption', '切景过场字幕文本', { values: '过场字幕', kw: true }),
        ],
        aliases: ['背景', '场景', '切景'],
        example: '@bg(school_rooftop, transition=crossfade)',
    }),
    reg('cg', 'scene', '高潮或名场面触发全屏剧情 CG ；传 @cg(off) 退回立绘舞台。', {
        params: [
            p('角色/开关', '出场角色（多人用 / 分隔）或 off 退出', { values: '角色1/角色2|off', required: true }),
            p('画面描述', 'CG 构图、光影与动作细节描述', { values: '画面描述' }),
            p('transition', '入场过渡方式', { values: 'fade/flash/instant', kw: true }),
        ],
        promptNote: '禁止在 @branch(...) ... @endbranch 分支块内部使用 @cg(...)。',
        aliases: ['剧情cg', '插画'],
        example: '@cg(Alice, 夕阳下的天台拥抱, transition=flash)',
    }),
    reg('cg_motion', 'scene', '为当前剧情 CG 添加缓慢推拉或扫镜动态运镜。', {
        params: [
            p('运镜模式', 'CG 动态运镜类型，off 关闭', { values: 'zoom_in/zoom_out/pan_up/pan_down/slow_pan/off', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['cg运镜'],
        example: '@cg_motion(zoom_in)',
    }),

    // --- Character ---
    reg('show', 'character', '让角色立绘登场并设置站位、表情、景深、景别与入场效果。', {
        params: [
            p('角色名', '要登场的角色名', { required: true }),
            p('pos', '舞台横向站位', { enumRef: 'pos', kw: true }),
            p('expr', '初始表情差分名', { values: '表情', kw: true }),
            p('dist', '立绘景深远近', { enumRef: 'dist', kw: true }),
            p('frame', '立绘构图景别，默认 bust', { enumRef: 'frame', kw: true }),
            p('anim', '入场动画', { enumRef: 'slide', requires: 'slide', kw: true }),
            p('silhouette', '是否以黑影剪影登场', { values: 'true/false', requires: 'silhouette', kw: true }),
        ],
        inline: true,
        aliases: ['登场', '立绘', '上场'],
        example: '@show(Alice, pos=center, expr=开心, dist=normal)',
    }),
    reg('hide', 'character', '让指定角色或全员立绘退场。', {
        params: [
            p('角色名', '角色名或 all 全员退场', { values: '角色名|all', required: true }),
            p('anim', '退场动画', { enumRef: 'slide', requires: 'slide', kw: true }),
        ],
        inline: true,
        aliases: ['退场', '隐藏立绘'],
        example: '@hide(Alice)',
    }),
    reg('expr', 'character', '切换在场角色的表情差分，支持句内卡点变脸。', {
        params: [
            p('角色名', '在场角色名', { required: true }),
            p('表情', '目标表情差分名', { required: true }),
        ],
        inline: true,
        aliases: ['表情', '变脸'],
        example: '@expr(Alice, 微笑)',
    }),
    reg('costume', 'character', '切换角色的服装或形态差分套组。', {
        params: [
            p('角色名', '角色名', { required: true }),
            p('服装目录', '目标服装名或 default 恢复默认', { values: '服装名|default', required: true }),
        ],
        inline: true,
        aliases: ['换装', '服装'],
        example: '@costume(Alice, casual)',
    }),
    reg('move', 'character', '移动角色站位，并可选同步调整景深与景别。', {
        params: [
            p('角色名', '在场角色名', { required: true }),
            p('站位', '目标站位', { enumRef: 'pos', required: true }),
            p('dist', '同步切换景深', { enumRef: 'dist', kw: true }),
            p('frame', '同步切换景别', { enumRef: 'frame', kw: true }),
        ],
        inline: true,
        aliases: ['走位', '移动'],
        example: '@move(Alice, left, dist=close)',
    }),
    reg('distance', 'character', '调整角色立绘景深远近。', {
        params: [
            p('角色名', '在场角色名', { required: true }),
            p('景深', '近景/中景/远景', { enumRef: 'dist', required: true }),
        ],
        inline: true,
        aliases: ['景深', '远近'],
        example: '@distance(Alice, close)',
    }),
    reg('frame', 'character', '切换立绘构图景别，默认 bust。', {
        params: [
            p('角色名', '在场角色名', { required: true }),
            p('景别', '半身/全身/大头/腿部', { enumRef: 'frame', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['景别', '构图'],
        example: '@frame(Alice, full)',
    }),
    reg('silhouette', 'character', '切换角色立绘剪影黑影状态。', {
        params: [
            p('角色名', '角色名', { required: true }),
            p('开关', '开启或关闭剪影', { values: 'on/off', required: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        promptNote: '也可用 @show(..., silhouette=true) 直接以黑影登场。',
        aliases: ['剪影', '黑影'],
        example: '@silhouette(Alice, on, lines=2)',
    }),
    reg('portrait', 'character', '左上角弹出角色特写窗；传 @portrait(off) 收起。', {
        params: [
            p('角色名/off', '角色名或 off 收起', { values: '角色名|off', required: true }),
            p('expr', '特写表情', { values: '表情', kw: true }),
            p('silhouette', '是否黑影特写', { values: 'true/false', requires: 'silhouette', kw: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['特写', '头像框'],
        example: '@portrait(Alice, expr=生气, lines=2)',
    }),
    reg('anim', 'character', '播放角色立绘物理微动作，支持句内卡点。', {
        params: [
            p('角色名', '在场角色名', { required: true }),
            p('动作', '写实物理微动作名', { values: 'tremble/flinch/lean_in/nod/breath/jump/slump/step_back/bounce/sway/collapse', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['动作', '微动作'],
        example: '@anim(Alice, flinch)',
    }),
    reg('pov', 'character', '切换第一人称「我」映射的视角角色；传 omniscient/上帝视角 进入全知群像模式（所有角色含主角均可同台演出，心声请用 @thought 指定说话人，未指定默认承接上一位说话人）；传 @pov(reset) 恢复为默认玩家角色。', {
        params: [
            p('角色名/omniscient/reset', '目标视角角色名，omniscient/上帝视角 切全知视角，或 off/reset 恢复默认玩家', { values: '角色名|omniscient|reset', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['视角', '人称', '切视角'],
        example: '@pov(Alice)',
    }),

    // --- Camera & FX ---
    reg('camera', 'camera', '控制舞台全局镜头推拉、平移、聚焦与倾斜；复原写 @camera(reset)。', {
        params: [
            p('zoom', '镜头缩放倍率', { values: '1.0~1.6', kw: true }),
            p('pan', '水平平移方向', { values: 'left/right/center', kw: true }),
            p('vpan', '垂直平移方向', { values: 'up/down/center', kw: true }),
            p('focus', '镜头自动聚焦指定角色', { values: '角色名', kw: true }),
            p('dutch', '荷兰角倾斜', { values: 'left/right/off', kw: true }),
            p('motion', '运镜曲线（缓推/缓拉/希区柯克变焦/急推追焦）', { values: 'slow_push/slow_pull/dolly_zoom/snap_in', kw: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['镜头', '运镜', '推镜'],
        example: '@camera(zoom=1.3, pan=left, lines=2)',
    }),
    reg('shake', 'camera', '触发瞬时震屏冲击。', {
        params: [
            p('强度', '震动强度', { enumRef: 'intensity', required: true }),
            p('target', '震动作用对象', { values: 'all/stage/sprite', kw: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['震屏', '震动'],
        example: '@shake(heavy, target=all)',
    }),
    reg('flash', 'fx', '触发瞬时全屏闪光。', {
        params: [
            p('颜色', '闪光颜色', { values: 'white/red/black/gold', required: true }),
            p('duration', '闪光持续秒数', { values: '秒数', kw: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['闪屏', '闪白', '闪红'],
        example: '@flash(white, duration=0.25)',
    }),
    reg('filter', 'fx', '设置全局画面色彩/氛围滤镜。', {
        params: [
            p('滤镜', '滤镜预设，off 关闭', { values: 'off/sepia/noir/night/dream/blur/vignette', required: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['滤镜', '怀旧', '黑白'],
        example: '@filter(sepia, lines=3)',
    }),
    reg('weather', 'fx', '开启前景环境粒子氛围（hearts 为飘浮红心）。', {
        params: [
            p('粒子类型', '氛围粒子种类，off 关闭', { values: 'off/rain/snow/fog/embers/dust/sakura/hearts', required: true }),
            p('intensity', '粒子密度强度', { enumRef: 'intensity', kw: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['天气', '氛围', '粒子', '樱花', '下雨'],
        example: '@weather(rain, intensity=medium, lines=4)',
    }),
    reg('cinema', 'camera', '上下压入电影宽银幕黑边。', {
        params: [
            p('开关', '开启或关闭黑边', { values: 'on/off', required: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['电影黑边', '宽银幕'],
        example: '@cinema(on, lines=3)',
    }),
    reg('vignette', 'fx', '屏幕边缘晕影（dark 压迫 / red 危险 / pink 心动）。', {
        params: [
            p('样式', '晕影配色，off 关闭', { values: 'dark/red/pink/off', required: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['晕影', '暗角'],
        example: '@vignette(dark, lines=2)',
    }),
    reg('overlay', 'fx', '全屏质感叠层（扫描线/胶片/故障/溅血/梦境）。', {
        params: [
            p('叠层类型', '叠层预设，off 关闭', { values: 'scanlines/film/glitch/blood/dream/off', required: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['叠层', '扫描线', '故障'],
        example: '@overlay(scanlines, lines=1)',
    }),
    reg('eyelid', 'fx', '第一人称上下眼睑闭合、睁开或眨眼演出。', {
        params: [
            p('动作', '闭眼/睁眼/眨眼', { values: 'close/open/blink', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['眼睑', '闭眼', '眨眼'],
        example: '@eyelid(blink)',
    }),

    // --- Audio ---
    reg('bgm', 'audio', '切换背景音乐，支持真实曲名/OST 或参考标签；传 @bgm(stop) 停止。', {
        params: [
            p('曲名或标签', '音频池标签、真实曲名或 stop 停止', { values: '曲名或标签|stop', required: true }),
            p('fade', '淡入淡出秒数', { values: '秒数', kw: true }),
        ],
        inline: true,
        aliases: ['音乐', '背景音乐'],
        example: '@bgm(River Flows in You, fade=1.2)',
    }),
    reg('amb', 'audio', '切换环境音（雨声、咖啡馆等关键词或标签）；传 @amb(stop) 停止。', {
        params: [
            p('环境音', '环境音关键词、标签或 stop 停止', { values: '关键词或标签|stop', required: true }),
        ],
        inline: true,
        aliases: ['环境音', '白噪音'],
        example: '@amb(雨声白噪音)',
    }),
    reg('sfx', 'audio', '播放一次性音效（优先 1~3 个英文拟音词或参考标签），支持句内卡点。', {
        params: [
            p('音效', '英文拟音词或音频池标签', { values: '英文拟音词或标签', required: true }),
        ],
        inline: true,
        aliases: ['音效', '声音'],
        example: '@sfx(door open)',
    }),
    reg('sfx_loop', 'audio', '持续循环氛围音效（不顶替 @amb）；传 @sfx_loop(off) 关闭，切景自动清除。', {
        params: [
            p('音效标签', '循环音效关键词或 off 关闭', { values: '音效标签|off', required: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['循环音效'],
        example: '@sfx_loop(tick, lines=3)',
    }),
    reg('bgm_filter', 'audio', '给当前 BGM 施加空间声场滤波（隔墙闷音/水下/收音机）。', {
        params: [
            p('滤镜类型', '声场预设，off 恢复正常', { values: 'muffled/underwater/radio/off', required: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['声场', 'bgm滤镜', '闷音', '水下'],
        example: '@bgm_filter(muffled, lines=2)',
    }),
    reg('bgm_vol', 'audio', '临时压低或恢复 BGM 音量（如耳语或情绪高潮）。', {
        params: [
            p('音量', '相对音量倍率', { values: '0.0~1.0', required: true }),
            p('fade', '音量过渡秒数', { values: '秒数', kw: true }),
        ],
        inline: true, lines: true, promptMode: 'toggle',
        aliases: ['音量', 'bgm音量', '压低音量'],
        example: '@bgm_vol(0.25, fade=0.6, lines=2)',
    }),

    // --- UI ---
    reg('ui', 'ui', '隐藏或恢复聊天框与顶栏以呈现纯画面演出。', {
        params: [
            p('状态', '隐藏或显示界面', { values: 'hide/show', required: true }),
        ],
        promptMode: 'toggle',
        aliases: ['界面', '隐藏界面', '纯享'],
        example: '@ui(hide)',
    }),
    reg('banner', 'ui', '屏幕顶部轻量时空横幅，不黑屏提示时间或地点。', {
        params: [
            p('主文字', '横幅主标题文本', { required: true }),
            p('sub', '副标题文本', { values: '副标题', kw: true }),
        ],
        promptMode: 'toggle',
        aliases: ['横幅', '地点提示', '时间提示'],
        example: '@banner(次日清晨, sub=教学楼天台)',
    }),
    reg('title', 'ui', '透出实景轻柔焦的电影片头式章节/路线标题卡，点击后继续。', {
        params: [
            p('主标题', '章节主标题', { required: true }),
            p('sub', '副标题', { values: '副标题', kw: true }),
        ],
        promptMode: 'toggle',
        aliases: ['章节标题', '开幕标题'],
        example: '@title(第一章 盛夏的告别, sub=Prologue)',
    }),
    reg('caption', 'ui', '隐藏聊天框并在屏幕中央放大打字机展示关键独白，点击后继续。', {
        params: [
            p('文本', '居中大字独白内容', { required: true }),
            p('style', '背景衬底风格', { values: 'clear/dark', kw: true }),
        ],
        promptMode: 'toggle',
        aliases: ['居中独白', '大字独白', '金句'],
        example: '@caption(那一天，所有人都忘记了时间。, style=dark)',
    }),
    reg('cutscene', 'ui', '黑幕或白幕全屏转场卡，默认黑幕。点击或定时后进入下一幕。', {
        params: [
            p('主标题', '转场幕主文字', { required: true }),
            p('sub', '副标题', { values: '副标题', kw: true }),
            p('theme', '底色主题', { values: 'black/white', kw: true }),
        ],
        promptMode: 'toggle',
        aliases: ['转场', '黑幕', '转场幕'],
        example: '@cutscene(三天后, sub=雨夜, theme=black)',
    }),

    // --- Flow ---
    reg('wait', 'text', '插入节奏停顿，支持句内与动作串联。', {
        params: [
            p('秒数', '停顿时长（秒）', { values: '0.2~3.0', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['停顿', '等待', '延时'],
        example: '@wait(0.6)',
    }),
    reg('speed', 'text', '调整当前台词打字速度（0.15 一字一顿 / 1.8 急促 / instant 瞬间砸出），句末自动恢复。', {
        params: [
            p('倍率/预设', '速度倍率或预设名', { values: '0.15~2.5|slow/normal/fast/instant', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['语速', '打字速度'],
        example: '@speed(0.35)',
    }),
    reg('autonext', 'text', '放在被打断台词前一行或句末，打字完成后不等点击自动切入下一句抢白。', {
        params: [
            p('delay', '自动切入前的延时秒数', { values: '秒数', kw: true }),
        ],
        inline: true, bare: true, promptMode: 'toggle',
        aliases: ['抢话', '连播', '自动切句'],
        example: '@autonext(delay=0.15)',
    }),
    reg('textstyle', 'text', '改变当前台词视觉特效（怒吼/耳语/回声/故障），句末自动恢复。', {
        params: [
            p('样式', '文字特效类型', { values: 'shout/whisper/echo/glitch/normal', required: true }),
        ],
        inline: true, promptMode: 'toggle',
        aliases: ['文字特效', '字效', '怒吼', '耳语'],
        example: '@textstyle(shout)',
    }),
    reg('thought', 'text', '独占一行输出角色内心独白，也可用 角色名(表情)：（心声内容） 简写。', {
        params: [
            p('角色名', '心声所属角色', { required: true }),
            p('内容', '心声文本', { required: true }),
            p('expr', '心声表情', { values: '表情', kw: true }),
        ],
        promptNote: '无主心声可直接写（心声内容）。',
        aliases: ['独白', '内心独白', '心声'],
        example: '@thought(Alice, 原来他一直记得, expr=害羞)',
    }),
    reg('choice', 'flow', '弹出玩家分支选项；支持末尾续写，或带键名配合 @branch/@endbranch 本轮内分流。', {
        params: [
            p('选项列表', '多个选项用逗号分隔；带分流键写 A: 文案A, B: 文案B', { values: '选项A, 选项B', required: true }),
            p('anchor', '可选锚点名，供 @jump(锚点名) 回跳及已选标记使用', { kw: true }),
        ],
        promptMode: 'toggle',
        promptNote: '本轮分流：@choice(A: 文案A, B: 文案B) 后接 @branch(A)... @var(角色.好感度, +5) ... @branch(B)... @endbranch。',
        aliases: ['选项', '分支', '选择'],
        example: '@choice(追上去问清楚, 装作没看见)',
    }),
    reg('branch', 'flow', '开始一个与 @choice 键名对应的本地分流分支块。', {
        params: [
            p('分支键', '与 @choice 对应的分支标识（如 A / B）', { required: true }),
        ],
        promptMode: 'companion',
        companionOf: 'choice',
        aliases: ['分支块'],
        example: '@branch(A)',
    }),
    reg('endbranch', 'flow', '结束当前 @branch 分流块。', {
        params: [],
        bare: true,
        promptMode: 'companion',
        companionOf: 'choice',
        aliases: ['结束分支'],
        example: '@endbranch',
    }),
    reg('var', 'flow', '在剧本或分支内修改剧情变量。支持 +N/-N 增减、赋值、assign/insert 增添、remove 删除；local:/global: 读写酒馆原生变量。', {
        params: [
            p('变量名', '点路径（如 角色.神乐光.好感度）；local:/global: 读写酒馆原生变量', { required: true }),
            p('操作或值', '增减/赋值，或 assign/insert/remove 操作', { values: '+5/-3/值/assign/insert/remove', required: true }),
            p('参数', 'assign/insert 的键名或新增值，或 remove 要删除的项（可省）'),
        ],
        aliases: ['变量', '好感度', '数值'],
        example: '@var(Alice.好感度, +5) / @var(背包, assign, 钥匙) / @var(背包, remove, 旧钥匙)',
    }),
    reg('rand', 'flow', '从多个候选片段中确定性随机抽取 1 项，支持嵌套指令。', {
        params: [
            p('候选列表', '至少 2 个候选值或指令，用逗号分隔', { values: '候选1, 候选2, ...', required: true }),
        ],
        inline: true,
        aliases: ['随机', '抽签'],
        example: '@rand(@anim(Alice, flinch), @anim(Alice, step_back))',
    }),
    reg('slash', 'flow', '执行 SillyTavern 原生斜杠命令、管道脚本或 Quick Reply。', {
        params: [
            p('斜杠命令', '完整的 STScript 命令或 /run QR 名称', { values: '/命令 ...', required: true }),
            p('once', '同楼层仅执行一次（默认 true）', { values: 'true/false', kw: true, defaultValue: 'true' }),
        ],
        inline: true, promptMode: 'toggle', defaultEnabled: false,
        promptNote: '默认关闭；建议用自定义指令封装特定命令后再开启。',
        aliases: ['斜杠命令', '酒馆命令', 'stscript', 'qr', '快速回复'],
        example: '@slash(/echo 线索已记录)',
    }),
    reg('jump', 'flow', '跳转到指定 anchor 剧情锚点。同楼回跳菜单；跨楼自动开新分支。', {
        params: [
            p('锚点名', '目标 @choice 的 anchor 名称', { required: true }),
            p('once', '同楼层仅执行一次（默认 true）', { values: 'true/false', kw: true, defaultValue: 'true' }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        promptNote: '跨楼跳跃前可用 @var(local:记忆=...) 记录轮回信息。',
        aliases: ['跳转', '回溯', '时空跳跃'],
        example: '@jump(天台抉择)',
    }),
    reg('node', 'flow', '推进至剧情节点图中的下一个合法节点，切换下一幕的注入模块与导演指示。', {
        params: [
            p('节点ID', '目标剧情节点的 ID（仅限当前节点的合法出口）', { required: true }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        promptNote: '每轮最多触发一次，可放在 @branch 分支块内；未配置剧情节点图时无需使用。',
        aliases: ['节点', '剧情节点', '切幕'],
        example: '@node(act2_confront)',
    }),
    reg('ending', 'flow', '触发电影级结局落幕演出卡，点亮结局图鉴并在分支树标注终点。', {
        params: [
            p('结局类型', '氛围预设', { values: 'true/happy/good/normal/bad/secret', required: true }),
            p('结局标题', '结局主标题', { required: true }),
            p('副标题', '可选副标题、角色寄语或 Bad End 提示', { required: false }),
        ],
        promptMode: 'toggle',
        aliases: ['结局', 'badend', 'happyend', 'trueend', '落幕'],
        example: '@ending(bad, 天台的最后一秒, 提示：也许该先检查栏杆)',
    }),
    reg('ghost_type', 'meta', '劫持输入框逐字幽灵打字，填 off 清空。', {
        params: [
            p('文本', '自动填入输入框的文字，填 off 清空', { required: true }),
            p('lock', '短暂锁定输入框', { values: 'true/false', kw: true }),
            p('send_label', '替换发送按钮悬停文案', { values: '文案', kw: true }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['幽灵打字', '劫持输入'],
        example: '@ghost_type(我不会离开你的, lock=true, send_label=回答我)',
    }),
    reg('ui_hijack', 'meta', '临时篡改标签页标题、发送按钮文案或角色显示名。', {
        params: [
            p('目标', '劫持目标', { values: 'title/send_btn/char_name/off', required: true }),
            p('文本', '替换文案', { required: false }),
        ],
        lines: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['劫持界面', '改标题'],
        example: '@ui_hijack(title, 不要关掉我, lines=2)',
    }),
    reg('fake_alert', 'meta', '弹出仿原生或系统报错风格的假弹窗并记录玩家点击。', {
        params: [
            p('标题', '弹窗标题', { required: true }),
            p('正文', '弹窗内容', { required: true }),
            p('buttons', '竖线分隔的按钮列表', { values: '按钮1|按钮2', kw: true }),
            p('style', '弹窗风格', { values: 'native/system', kw: true }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['假弹窗', '系统警告'],
        example: '@fake_alert(记忆校验失败, 检测到未授权的回溯行为, buttons=我错了|我错了, style=system)',
    }),
    reg('choice_tamper', 'meta', '篡改紧接着的 @choice 选项交互（闪避/悬停改字/强制选择/倒计时）。', {
        params: [
            p('模式', '篡改模式', { values: 'evade/rewrite/force/countdown/off', required: true }),
            p('target', '目标选项序号（从 1 开始）', { values: '序号', kw: true }),
            p('text', 'rewrite 模式下的替换文案', { values: '文案', kw: true }),
            p('delay', 'force/countdown 毫秒数', { values: '毫秒', kw: true }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['篡改选项', '选项劫持'],
        example: '@choice_tamper(rewrite, target=2, text=你不能选这个)',
    }),
    reg('cursor', 'meta', '切换舞台光标样式或启用立绘视线微跟随。', {
        params: [
            p('样式', '光标或视线跟随模式', { values: 'eye/glitch/hide/gaze/off', required: true }),
        ],
        lines: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['光标', '视线跟随'],
        example: '@cursor(eye, lines=2)',
    }),
    reg('toast_whisper', 'meta', '右下角弹出私信气泡，后台已授权时可同步发系统通知。', {
        params: [
            p('内容', '提示文字', { required: true }),
            p('sender', '发送者名称', { values: '发送者', kw: true }),
            p('notify', '切后台时发系统通知', { values: 'true/false', kw: true }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['私信提示', '角落气泡'],
        example: '@toast_whisper(别走太远, sender=她, notify=true)',
    }),
    reg('backlog_glitch', 'meta', '视觉污染回看记录（涂黑/删改/乱码），不改动真实聊天。', {
        params: [
            p('模式', '污染模式', { values: 'redact/strike/corrupt/off', required: true }),
            p('文本', '批注或横幅红字', { required: false }),
        ],
        lines: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['污染记录', '涂黑历史'],
        example: '@backlog_glitch(strike, 你记错了, lines=3)',
    }),
    reg('meta_sense', 'meta', '被动记录玩家元行为（SL 回溯、重 roll、编辑/删除、犹豫、切后台、切角色、Esc/F5 等）到变量供模板读取。', {
        params: [],
        bare: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['元感知', '抓包'],
        example: '@meta_sense',
    }),
    reg('lock', 'flow', '给紧接着的 @choice 选项上锁，需 local:keys 含对应钥匙ID 才解锁。', {
        params: [
            p('选项序号', '要上锁的选项编号（从 1 开始）', { required: true }),
            p('钥匙ID', '解锁所需的钥匙标识', { required: true }),
            p('提示说明', '未解锁时的提示文案', { required: false }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['锁选项', '上锁', '钥匙锁'],
        example: '@lock(2, 不在场证明, 质问她昨晚到底在哪里)',
    }),
    reg('timer', 'flow', '给紧接着的 @choice 添限时倒计时，超时自动选默认项并永久锁定其余项。', {
        params: [
            p('秒数', '倒计时秒数', { required: true }),
            p('超时选项序号', '超时自动选中的选项编号（默认最后一项）', { required: false }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['倒计时', '限时选择', '限时'],
        example: '@timer(10, 3)',
    }),
    reg('if', 'flow', '按变量条件控制后续剧本执行（支持 ==/!=/</>/<=/>=/contains/&&/||/!），需配 @endif。', {
        params: [p('条件表达式', '如 好感度 >= 60 或 local:keys contains 不在场证明', { required: true })],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['如果', '条件'],
        example: '@if(好感度 >= 60)',
    }),
    reg('else', 'flow', '@if 条件不成立时的分支，位于 @if 与 @endif 之间。', {
        params: [],
        bare: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['否则'],
        example: '@else',
    }),
    reg('endif', 'flow', '结束最近的 @if 条件分支。', {
        params: [],
        bare: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['结束条件'],
        example: '@endif',
    }),
    reg('show_if', 'flow', '给紧接着的 @choice 选项设显示条件，不满足时隐藏。', {
        params: [
            p('选项序号', '要控制的选项编号（从 1 开始）', { required: true }),
            p('条件表达式', '如 local:keys contains 不在场证明', { required: true }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['条件显示'],
        example: '@show_if(2, local:keys contains 不在场证明)',
    }),
    reg('hide_if', 'flow', '给紧接着的 @choice 选项设隐藏条件，满足时隐藏。', {
        params: [
            p('选项序号', '要控制的选项编号（从 1 开始）', { required: true }),
            p('条件表达式', '如 好感度 < 20', { required: true }),
        ],
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['条件隐藏'],
        example: '@hide_if(3, 好感度 < 20)',
    }),
    reg('roll', 'flow', '前端掷骰（如 1d20、2d6+3）；单参可内联嵌套，双参写入变量。', {
        params: [
            p('骰子表达式', '如 1d20、2d6+3、d100', { required: true }),
            p('目标变量', '写入结果的变量路径（省略则原地返回数字）', { required: false }),
            p('once', '同楼层仅掷一次（默认 true）', { values: 'true/false', kw: true, defaultValue: 'true' }),
        ],
        inline: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['掷骰', '骰子'],
        example: '@roll(1d20, dice, once=false)',
    }),
    reg('spotlight', 'fx', '聚光灯打亮指定角色并压暗背景与他人。', {
        params: [
            p('角色名', '要打亮的角色名，填 off 关闭', { required: true }),
            p('模式', '聚光灯风格', { values: 'soft/normal/dramatic' }),
        ],
        lines: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['聚光灯', '聚焦'],
        example: '@spotlight(Alice, dramatic, lines=2)',
    }),
    reg('bg_blur', 'scene', '单独虚化背景层而保持立绘锐利。', {
        params: [
            p('强度', '预设或 0-24 像素值，off 关闭', { values: 'off/light/medium/heavy|像素值', required: true }),
        ],
        lines: true,
        promptMode: 'toggle', defaultEnabled: false,
        aliases: ['背景虚化', '景深'],
        example: '@bg_blur(medium, lines=3)',
    }),
]);

export const BUILTIN_DIRECTIVE_MAP = Object.freeze(
    Object.fromEntries(BUILTIN_DIRECTIVE_REGISTRY.map(spec => [spec.name, spec]))
);

export const AT_DIRECTIVE_NAMES = Object.freeze(BUILTIN_DIRECTIVE_REGISTRY.map(spec => spec.name));
export const AUTO_RESET_DIRECTIVES = new Set(BUILTIN_DIRECTIVE_REGISTRY.filter(spec => spec.supportsLines).map(spec => spec.name));
export const DIRECTIVE_TOGGLE_DEFS = Object.freeze([
    ...BUILTIN_DIRECTIVE_REGISTRY.filter(spec => spec.promptMode === 'toggle' && spec.promptKey).map(spec => Object.freeze({ key: spec.promptKey, label: `@${spec.name}`, category: spec.category, defaultEnabled: spec.defaultEnabled !== false })),
    Object.freeze({ key: 'slide', label: '@show/hide 滑入滑出', category: DIRECTIVE_CATEGORIES.CHARACTER, defaultEnabled: true }),
]);
export const DEFAULT_ENABLED_DIRECTIVES = Object.freeze(Object.fromEntries(DIRECTIVE_TOGGLE_DEFS.map(d => [d.key, d.defaultEnabled !== false])));
export function getChatScopeInfo(ctx) {
    if (!ctx) return { key: 'global', type: 'global', label: '全局默认', name: '全局默认' };
    if (ctx.groupId) { const gid = String(ctx.groupId); const group = Array.isArray(ctx.groups) ? ctx.groups.find(g => String(g.id) === gid) : null; const name = group?.name || gid; return { key: `group:${gid}`, type: 'group', label: name, name }; }
    const chars = Array.isArray(ctx.characters) ? ctx.characters : [];
    if (ctx.characterId !== undefined && ctx.characterId !== null && chars[ctx.characterId]) { const ch = chars[ctx.characterId]; const idPart = ch.avatar || ch.name || String(ctx.characterId); const name = ch.name || idPart; return { key: `char:${idPart}`, type: 'char', label: name, name }; }
    return { key: 'global', type: 'global', label: '全局默认', name: '全局默认' };
}
export function getScopedDirectiveConfig(settings, ctx = null) {
    const preferred = String(settings?.workbenchDirectivesScope || '').trim();
    const chatScope = getChatScopeInfo(ctx);
    let activeKey = preferred === 'global' ? 'global' : (preferred || chatScope.key);
    const sc = activeKey !== 'global' ? settings?.scopedConfigs?.[activeKey] : null;
    const hasScoped = Boolean(sc && (sc.enabledDirectives !== undefined || sc.directivePromptOverrides !== undefined || sc.customDirectives !== undefined));
    if (hasScoped) return { enabledDirectives: { ...DEFAULT_ENABLED_DIRECTIVES, ...(sc.enabledDirectives !== undefined ? sc.enabledDirectives : (settings?.enabledDirectives || {})) }, directivePromptOverrides: sc.directivePromptOverrides !== undefined ? (sc.directivePromptOverrides || {}) : (settings?.directivePromptOverrides || {}), customDirectives: Array.isArray(sc.customDirectives) ? sc.customDirectives : [], scopeKey: activeKey, requestedScopeKey: activeKey, isScoped: true };
    return { enabledDirectives: { ...DEFAULT_ENABLED_DIRECTIVES, ...(settings?.enabledDirectives || {}) }, directivePromptOverrides: settings?.directivePromptOverrides || {}, customDirectives: Array.isArray(settings?.customDirectives) ? settings.customDirectives : [], scopeKey: 'global', requestedScopeKey: activeKey, isScoped: false };
}
const BUILTIN_NAME_SET = new Set(AT_DIRECTIVE_NAMES);

export function getBuiltinDirectiveSpec(name) {
    const key = String(name || '').trim().toLowerCase().replace(/^@+/, '');
    return BUILTIN_DIRECTIVE_MAP[key] || null;
}

export function isBuiltinPromptEditable(spec) {
    return Boolean(spec?.isBuiltin && spec.promptKey && (spec.promptMode === 'core' || spec.promptMode === 'toggle'));
}

function collectSharedParamEnums(specs = [], activeDirectives = null) {
    const counts = new Map();
    for (const spec of (specs || [])) {
        if (!spec || !Array.isArray(spec.params)) continue;
        const seenInSpec = new Set();
        for (const param of getEffectiveParams(spec.params, activeDirectives)) {
            if (!param?.enumRef || !PARAM_ENUMS[param.enumRef] || seenInSpec.has(param.enumRef)) continue;
            seenInSpec.add(param.enumRef);
            counts.set(param.enumRef, (counts.get(param.enumRef) || 0) + 1);
        }
    }
    const sharedEnumSet = new Set();
    const entries = [];
    for (const key of Object.keys(PARAM_ENUMS)) {
        if ((counts.get(key) || 0) >= 2) {
            sharedEnumSet.add(key);
            entries.push(PARAM_ENUMS[key]);
        }
    }
    return { sharedEnumSet, entries };
}

export function formatBuiltinPromptSpec(
    spec,
    { activeDirectives = null, sharedEnums = null } = {}
) {
    if (!spec) return '';
    const sig = buildDirectiveSignature(spec.name, spec.params, {
        bare: spec.allowBare,
        activeDirectives,
        sharedEnums,
    });
    const bits = [spec.description];
    if (spec.promptNote) bits.push(spec.promptNote);
    const summary = bits.join('').replace(/。。+/g, '。');
    return `- ${sig}：${summary}`;
}

export function buildDirectiveSpecMap() {
    const out = {};
    for (const spec of BUILTIN_DIRECTIVE_REGISTRY) {
        if (spec.promptMode === 'toggle' && spec.promptKey) {
            out[spec.promptKey] = formatBuiltinPromptSpec(spec);
        }
    }
    return Object.freeze(out);
}

export function compileDirectivesPrompt({
    enabledDirectives = null,
    directivePromptOverrides = null,
    customDirectives = [],
    includeCore = true,
    includeAudio = true,
    includeCg = true,
    includeThought = false,
} = {}) {
    const activeDirs = { ...DEFAULT_ENABLED_DIRECTIVES, ...(enabledDirectives || {}) };
    const overrides = directivePromptOverrides || {};

    const activeBuiltins = [];
    for (const spec of BUILTIN_DIRECTIVE_REGISTRY) {
        if (spec.promptMode === 'companion' || spec.promptMode === 'internal') continue;
        if (spec.name === 'cg' && !includeCg) continue;
        if (spec.name === 'thought' && !includeThought) continue;
        if (!includeAudio && spec.category === DIRECTIVE_CATEGORIES.AUDIO) continue;
        if (spec.promptMode === 'core') {
            if (!includeCore) continue;
            activeBuiltins.push(spec);
        } else if (spec.promptMode === 'toggle') {
            if (activeDirs[spec.promptKey]) activeBuiltins.push(spec);
        }
    }

    const activeCustom = Array.isArray(customDirectives)
        ? customDirectives.filter(cd => cd?.injectToPrompt)
        : [];

    const autoGeneratedSpecs = activeBuiltins.filter(spec => {
        const customSpec = typeof overrides[spec.promptKey] === 'string' ? overrides[spec.promptKey].trim() : '';
        return !customSpec;
    });
    const { sharedEnumSet, entries: sharedEnumEntries } = collectSharedParamEnums(autoGeneratedSpecs, activeDirs);
    const hasLinesDirective = activeBuiltins.some(spec => spec.supportsLines);

    const sharedParts = sharedEnumEntries.map(e => `${e.label}=${e.values}`);
    if (hasLinesDirective) {
        sharedParts.push('lines=N 表示播完 N 句台词后自动复原；省略则持续保持，直至传 off/reset 或被新指令覆盖');
    }
    const sharedParamsLine = sharedParts.length > 0
        ? `- 公共参数：${sharedParts.join('；')}。`
        : '';

    const sections = [];
    for (const group of PROMPT_CATEGORY_GROUPS) {
        const lines = [];
        if (group.id === 'custom') {
            for (const cd of activeCustom) {
                const line = formatDirectivePromptSpec(cd);
                if (line) lines.push(line);
            }
        } else {
            for (const spec of activeBuiltins) {
                if (!group.categories.includes(spec.category)) continue;
                const customSpec = typeof overrides[spec.promptKey] === 'string' ? overrides[spec.promptKey].trim() : '';
                const line = customSpec || formatBuiltinPromptSpec(spec, {
                    activeDirectives: activeDirs,
                    sharedEnums: sharedEnumSet,
                });
                if (line) lines.push(line);
            }
        }
        if (lines.length > 0) {
            sections.push({
                id: group.id,
                label: group.label,
                lines,
            });
        }
    }

    const directivesText = sections
        .map(sec => `【${sec.label}】\n${sec.lines.join('\n')}`)
        .join('\n');

    return {
        sharedParamsLine,
        sharedEnumSet,
        sharedEnumEntries,
        sections,
        directivesText,
        activeBuiltins,
        activeCustom,
    };
}

export function normalizeCustomDirectiveDef(raw, scope = 'global') {
    if (!raw || typeof raw !== 'object') return null;
    const rawName = String(raw.name || '').trim().replace(/^@+/, '');
    if (!rawName || !/^[a-zA-Z0-9_\u4e00-\u9fff]+$/.test(rawName)) return null;
    const name = rawName.toLowerCase();
    if (BUILTIN_NAME_SET.has(name)) return null;

    const templates = (Array.isArray(raw.templates)
        ? raw.templates
        : (typeof raw.template === 'string' ? [raw.template] : []))
        .map(t => String(t || '').trim())
        .filter(Boolean);
    if (templates.length === 0) return null;

    const params = Array.isArray(raw.params)
        ? raw.params.map(item => {
            if (typeof item === 'string') {
                const cleaned = item.trim();
                if (!cleaned) return null;
                const eq = cleaned.indexOf('=');
                if (eq > 0) {
                    return { name: cleaned.slice(0, eq).trim(), defaultValue: cleaned.slice(eq + 1).trim(), required: false, kw: false, values: '', desc: '' };
                }
                return { name: cleaned, defaultValue: '', required: true, kw: false, values: '', desc: '' };
            }
            if (item && typeof item === 'object' && item.name) {
                const defVal = item.defaultValue !== undefined ? String(item.defaultValue) : '';
                return {
                    name: String(item.name).trim(),
                    defaultValue: defVal,
                    required: defVal === '' && item.required !== false,
                    kw: Boolean(item.kw),
                    values: String(item.values || ''),
                    desc: String(item.desc || ''),
                };
            }
            return null;
        }).filter(Boolean)
        : [];

    const sigParams = params.map(item => (item.defaultValue !== '' ? `${item.name}=${item.defaultValue}` : item.name)).join(', ');
    const signature = params.length > 0 ? `@${rawName}(${sigParams})` : `@${rawName}`;
    const description = String(raw.description || '').trim() || '自定义组合指令';
    const example = String(raw.example || '').trim()
        || (params.length > 0
            ? `@${rawName}(${params.map(item => item.defaultValue || item.name).join(', ')})`
            : `@${rawName}`);

    return {
        id: String(raw.id || `cd_${name}`),
        name,
        displayName: rawName,
        category: DIRECTIVE_CATEGORIES.CUSTOM,
        signature,
        description,
        example,
        params,
        templates,
        inlineAllowed: raw.inlineAllowed !== false,
        supportsLines: false,
        allowBare: params.length === 0 || params.every(item => item.defaultValue !== ''),
        aliases: Array.isArray(raw.aliases) ? raw.aliases.map(a => String(a).trim()).filter(Boolean) : [],
        injectToPrompt: Boolean(raw.injectToPrompt),
        promptMode: 'custom',
        scope,
        isBuiltin: false,
    };
}

export function resolveScopedCustomDirectives(settings, ctx = null) {
    const cfg = getScopedDirectiveConfig(settings, ctx);
    const byName = new Map();
    const list = Array.isArray(cfg.customDirectives) ? cfg.customDirectives : [];
    for (const raw of list) {
        const norm = normalizeCustomDirectiveDef(raw, cfg.scopeKey);
        if (norm) byName.set(norm.name, norm);
    }
    return Array.from(byName.values());
}

function getAllDirectiveSpecs(customDirectives = []) {
    return [...customDirectives, ...BUILTIN_DIRECTIVE_REGISTRY];
}

export function searchDirectiveSpecs(query = '', customDirectives = []) {
    const q = String(query || '').trim().toLowerCase().replace(/^@+/, '');
    const all = getAllDirectiveSpecs(customDirectives);
    if (!q) return all;

    const scored = [];
    for (const spec of all) {
        const name = (spec.displayName || spec.name || '').toLowerCase();
        const desc = (spec.description || '').toLowerCase();
        const sig = (spec.signature || '').toLowerCase();
        const aliases = (spec.aliases || []).map(a => a.toLowerCase());

        let score = 0;
        if (name === q) score = 100;
        else if (name.startsWith(q)) score = 85;
        else if (aliases.some(a => a === q)) score = 80;
        else if (aliases.some(a => a.startsWith(q))) score = 70;
        else if (name.includes(q)) score = 60;
        else if (aliases.some(a => a.includes(q))) score = 50;
        else if (desc.includes(q) || sig.includes(q)) score = 30;

        if (score > 0) {
            if (!spec.isBuiltin) score += 5;
            scored.push({ spec, score });
        }
    }
    scored.sort((a, b) => b.score - a.score || a.spec.name.localeCompare(b.spec.name));
    return scored.map(x => x.spec);
}

export function formatDirectivePromptSpec(spec, options = {}) {
    if (!spec) return '';
    if (spec.isBuiltin) return formatBuiltinPromptSpec(spec, options);
    return `- ${spec.signature}：${spec.description}（示例：${spec.example}）`;
}
