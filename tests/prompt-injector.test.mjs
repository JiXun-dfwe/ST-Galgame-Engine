import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    stripUnselectedBranches,
    stripUnselectedBranchesFromChat,
    injectPromptMessage,
    buildDirectorPrompt,
    countNoChoiceAiStreak,
    buildChoiceNudgeBlock,
    SCENE_SCAN_PROMPT_KEY,
    STGE_MACRO_DEFS,
    buildBackgroundsBlock,
    buildAudioTagsBlock,
    resolveMatchedBgScanText,
    PromptInjector,
} from '../core/prompt-injector.js';
import {
    DEFAULT_TAKEOVER_CONTINUE_PROMPT,
    DEFAULT_TAKEOVER_BRANCH_PROMPT,
    getScopedPromptTemplates, getScopedTakeoverPrompts,
    renderTakeoverPromptTemplate,
    DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE,
    DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE,
    renderChoiceNudgeTemplate,
} from '../core/constants.js';

describe('core/prompt-injector branch stripping & takeover templates', () => {
    const sample = [
        '<vn_script>',
        '千夏：「要去哪边？」',
        '@choice(A: 去天台, B: 回教室)',
        '@branch(A)',
        '千夏：「天台的风好舒服。」',
        '@endbranch',
        '@branch(B)',
        '千夏：「教室里太闷了。」',
        '@endbranch',
        '旁白：铃声响起。',
        '</vn_script>',
    ].join('\n');

    it('keeps only the selected branch body and removes unselected branches', () => {
        const cleaned = stripUnselectedBranches(sample, 'A: 去天台');
        assert.ok(cleaned.includes('天台的风好舒服'));
        assert.ok(!cleaned.includes('教室里太闷了'));
        assert.ok(!cleaned.includes('@branch('));
        assert.ok(!cleaned.includes('@endbranch'));
        assert.ok(cleaned.includes('铃声响起'));
    });

    it('matches branch by key alone or label alone, and fails safe if unmatched', () => {
        const byKey = stripUnselectedBranches(sample, 'B');
        assert.ok(byKey.includes('教室里太闷了'));
        assert.ok(!byKey.includes('天台的风好舒服'));

        const unmatched = stripUnselectedBranches(sample, 'C: 回家');
        assert.equal(unmatched, sample);
    });

    it('aligns tail assistant messages from eventData.chat with tavernChat snapshots', () => {
        const eventMessages = [
            { role: 'system', content: 'sys' },
            { role: 'assistant', content: sample },
        ];
        const tavernChat = [
            { is_user: false, mes: 'older msg', extra: {} },
            { is_user: true, mes: 'user msg' },
            { is_user: false, mes: sample, extra: { galgameSnapshot: { selectedChoice: 'A: 去天台' } } },
        ];
        stripUnselectedBranchesFromChat(eventMessages, tavernChat);
        assert.ok(eventMessages[1].content.includes('天台的风好舒服'));
        assert.ok(!eventMessages[1].content.includes('教室里太闷了'));
    });

    it('resolves scoped takeover prompt overrides and preserves EJS/macro syntax', () => {
        const ctx = { characterId: 0, characters: [{ name: '白石千夏', avatar: 'chinatsu.png' }] };
        const settings = {
            takeoverContinuePrompt: 'GLOBAL_CONT',
            takeoverBranchPrompt: '',
            scopedConfigs: {
                'char:chinatsu.png': {
                    promptTemplates: {
                        takeoverContinuePrompt: '<% if (getvar("aff") > 50) { %>亲密推进<% } %>',
                        takeoverBranchPrompt: '角色承接 {{anchor}} -> {{pickedOption}} {{getvar::mood}}',
                    },
                },
            },
        };
        const scoped = getScopedTakeoverPrompts(settings, ctx);
        assert.equal(scoped.isScoped, true);
        assert.ok(scoped.continuePrompt.includes('<% if (getvar("aff") > 50)'));
        const rendered = renderTakeoverPromptTemplate(scoped.branchPrompt, { anchor: '天台抉择', pickedOption: '牵住她的手' });
        assert.equal(rendered, '角色承接 天台抉择 -> 牵住她的手 {{getvar::mood}}');

        const globalRes = getScopedTakeoverPrompts({ takeoverContinuePrompt: '', takeoverBranchPrompt: '' }, {});
        assert.equal(globalRes.continuePrompt, DEFAULT_TAKEOVER_CONTINUE_PROMPT);
        assert.equal(globalRes.branchPrompt, DEFAULT_TAKEOVER_BRANCH_PROMPT);
    });

    it('resolves scoped promptTemplates with per-field fallback to global', () => {
        const ctx = { characterId: 0, characters: [{ name: '白石千夏', avatar: 'chinatsu.png' }] };
        const settings = {
            directorPromptTemplate: 'GLOBAL_DIRECTOR',
            thoughtRuleTemplate: 'GLOBAL_THOUGHT',
            cg: { rulePrompt: 'GLOBAL_CG' },
            audioRuleTemplate: 'GLOBAL_AUDIO',
            stageStateTemplate: 'GLOBAL_STAGE',
            takeoverContinuePrompt: 'GLOBAL_CONT',
            takeoverBranchPrompt: 'GLOBAL_BRANCH',
            scopedConfigs: {
                'char:chinatsu.png': {
                    promptTemplates: {
                        directorPromptTemplate: 'SCOPED_DIRECTOR',
                        cgRulePrompt: 'SCOPED_CG',
                        takeoverContinuePrompt: 'SCOPED_CONT',
                    },
                },
            },
        };
        const res = getScopedPromptTemplates(settings, ctx);
        assert.equal(res.isScoped, true);
        assert.equal(res.directorPromptTemplate, 'SCOPED_DIRECTOR');
        assert.equal(res.cgRulePrompt, 'SCOPED_CG');
        assert.equal(res.takeoverContinuePrompt, 'SCOPED_CONT');
        assert.equal(res.thoughtRuleTemplate, 'GLOBAL_THOUGHT');
        assert.equal(res.audioRuleTemplate, 'GLOBAL_AUDIO');
        assert.equal(res.stageStateTemplate, 'GLOBAL_STAGE');
        assert.equal(res.takeoverBranchPrompt, 'GLOBAL_BRANCH');
    });

    it('injects prompt at system_top, before_chat, and in_chat depth with chosen role', () => {
        const baseChat = () => [
            { role: 'system', content: 'sys1' },
            { role: 'system', content: 'sys2' },
            { role: 'user', content: 'hi' },
            { role: 'assistant', content: 'hello' },
            { role: 'user', content: 'next' },
        ];
        const c1 = baseChat();
        injectPromptMessage(c1, 'PROMPT', { position: 'system_top', role: 'system' });
        assert.equal(c1[0].content, 'PROMPT');
        assert.equal(c1[0].role, 'system');

        const c2 = baseChat();
        injectPromptMessage(c2, 'PROMPT', { position: 'before_chat', role: 'user' });
        assert.equal(c2[2].content, 'PROMPT');
        assert.equal(c2[2].role, 'user');
        assert.equal(c2[3].content, 'hi');

        const c3 = baseChat();
        injectPromptMessage(c3, 'PROMPT', { position: 'in_chat', depth: 1, role: 'assistant' });
        assert.equal(c3[4].content, 'PROMPT');
        assert.equal(c3[4].role, 'assistant');
        assert.equal(c3[5].content, 'next');
    });

    it('renders sparse stage state and honors core directive overrides in buildDirectorPrompt', () => {
        const out = buildDirectorPrompt({
            characterExpressions: { Alice: ['平静', '开心'] },
            latestSnapshot: { bg: { tag: '教室_黄昏' }, bgm: 'sunset', activeSprites: { Alice: { expression: '开心', position: 'center', visible: true } } },
            directivePromptOverrides: { bg: '- @bg(场景)：自定义核心切景规则' },
        });
        assert.ok(out.includes('- @bg(场景)：自定义核心切景规则'));
        assert.ok(out.includes('背景: 教室_黄昏 | BGM: sunset'));
        assert.ok(!out.includes('电影黑边: 关闭'));
        assert.ok(!out.includes('眼睑: 睁开'));
    });

    it('omits embedded stage state from main prompt when embedStageState=false', () => {
        const out = buildDirectorPrompt({
            characterExpressions: { Alice: ['平静'] },
            latestSnapshot: { bg: { tag: '教室_黄昏' } },
            stageStateEnabled: true,
            embedStageState: false,
        });
        assert.ok(!out.includes('<当前舞台状态>'));
    });

    it('compiles @thought into directives_block when thoughtMode=true and honors directivePromptOverrides', () => {
        const promptOn = buildDirectorPrompt({
            thoughtMode: true,
            directivePromptOverrides: {
                thought: '- @thought(角色名, 内容): 自定义心声写法覆盖测试',
            },
        });
        assert.match(promptOn, /自定义心声写法覆盖测试/);

        const promptOff = buildDirectorPrompt({
            thoughtMode: false,
            directivePromptOverrides: {
                thought: '- @thought(角色名, 内容): 自定义心声写法覆盖测试',
            },
        });
        assert.doesNotMatch(promptOff, /自定义心声写法覆盖测试/);
        assert.doesNotMatch(promptOff, /@thought\(/);
    });

    it('places concise emotion hint right after dialogue line and omits expressions section when omitExpressions=true', () => {
        const prompt = buildDirectorPrompt({
            omitExpressions: true,
            characterExpressions: {
                Alice: ['平静', '开心', '害羞'],
                Bob: [],
            },
        });
        assert.match(prompt, /- 台词：.*表情按角色人设与当下心境使用简洁中文情绪词/);
        assert.doesNotMatch(prompt, /可用角色表情：/);
        assert.doesNotMatch(prompt, /无需写动作后缀/);
    });

    it('omits backgrounds block when omitResourceTags=true, locks local scenes when bgSourceMode=local, and uses soft reuse in remote mode', () => {
        const omitted = buildDirectorPrompt({
            omitResourceTags: true,
            backgroundTags: ['教室_黄昏', '雨夜咖啡馆'],
            bgmTags: ['清冷钢琴'],
        });
        assert.doesNotMatch(omitted, /已知背景标签，优先复用：|可用场景背景（/);
        assert.doesNotMatch(omitted, /教室_黄昏/);
        assert.doesNotMatch(omitted, /音频参考标签：/);

        const hideAudioOnly = buildDirectorPrompt({
            omitBgTags: false,
            omitAudioTags: true,
            bgSourceMode: 'local',
            backgroundTags: ['教室_黄昏', '雨夜咖啡馆'],
            bgmTags: ['清冷钢琴'],
        });
        assert.ok(hideAudioOnly.includes('教室_黄昏, 雨夜咖啡馆'));
        assert.doesNotMatch(hideAudioOnly, /音频参考标签：/);

        const hideBgOnly = buildDirectorPrompt({
            omitBgTags: true,
            omitAudioTags: false,
            bgSourceMode: 'local',
            backgroundTags: ['教室_黄昏', '雨夜咖啡馆'],
            bgmTags: ['清冷钢琴'],
        });
        assert.doesNotMatch(hideBgOnly, /已知背景标签，优先复用：|可用场景背景（/);
        assert.ok(hideBgOnly.includes('音频参考标签：'));
        assert.ok(hideBgOnly.includes('清冷钢琴'));

        const strictLocal = buildDirectorPrompt({
            omitResourceTags: false,
            bgSourceMode: 'local',
            backgroundTags: ['教室_黄昏', '雨夜咖啡馆'],
        });
        assert.ok(strictLocal.includes('教室_黄昏, 雨夜咖啡馆'));

        const remoteWithTags = buildDirectorPrompt({
            omitResourceTags: false,
            bgSourceMode: 'wallhaven',
            backgroundTags: ['教室_黄昏', '雨夜咖啡馆'],
        });
        assert.ok(remoteWithTags.includes('已知背景标签，优先复用：教室_黄昏, 雨夜咖啡馆'));
    });

    it('suggests English snake_case background tags when bgSourceMode is remote and no tags are configured', () => {
        const remote = buildDirectorPrompt({
            omitResourceTags: false,
            bgSourceMode: 'safebooru',
            backgroundTags: [],
        });
        assert.ok(remote.includes('classroom_sunset'));
        assert.doesNotMatch(remote, /教室_黄昏/);
    });

    it('counts consecutive AI floors without @choice and ignores user messages', () => {
        const chat = [
            { is_user: false, mes: '<vn_script>\n千夏：「选哪个？」\n@choice(A: 去天台, B: 回教室)\n</vn_script>' },
            { is_user: true, mes: '去天台' },
            { is_user: false, mes: '<vn_script>\n千夏：「风好大。」\n</vn_script>' },
            { is_user: true, mes: '是啊' },
            { is_user: false, mes: '<vn_script>\n千夏：「再聊会儿吧。」\n</vn_script>' },
            { is_user: true, mes: '好的' },
        ];
        assert.equal(countNoChoiceAiStreak(chat), 2);

        const ended = [
            ...chat,
            { is_user: false, mes: '<vn_script>\n@ending(Bad End)\n</vn_script>' },
        ];
        assert.equal(countNoChoiceAiStreak(ended), 0);

        const withSwipe = [
            {
                is_user: false,
                swipe_id: 1,
                swipes: [
                    '<vn_script>\n@choice(A: 1, B: 2)\n</vn_script>',
                    '<vn_script>\n千夏：「没有选项的 swipe。」\n</vn_script>',
                ],
                mes: '<vn_script>\n@choice(A: 1, B: 2)\n</vn_script>',
            },
        ];
        assert.equal(countNoChoiceAiStreak(withSwipe), 1);
    });

    it('builds soft and hard choice nudge blocks with separate thresholds, guards, and custom templates', () => {
        const makeChat = (n) => {
            const arr = [];
            for (let i = 0; i < n; i++) {
                arr.push({ is_user: false, mes: '<vn_script>\n千夏：「继续推进。」\n</vn_script>' });
                arr.push({ is_user: true, mes: '嗯' });
            }
            return arr;
        };

        const baseSettings = {
            choiceNudgeEnabled: true,
            choiceNudgeSoftThreshold: 2,
            choiceNudgeHardThreshold: 3,
        };

        const r1 = buildChoiceNudgeBlock({ settings: baseSettings, ctx: { chat: makeChat(1) } });
        assert.equal(r1.level, 'none');
        assert.equal(r1.streak, 1);
        assert.equal(r1.text, '');

        const r2 = buildChoiceNudgeBlock({ settings: baseSettings, ctx: { chat: makeChat(2) } });
        assert.equal(r2.level, 'soft');
        assert.equal(r2.streak, 2);
        assert.equal(r2.threshold, 2);
        assert.equal(r2.text, renderChoiceNudgeTemplate(DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE, { streak: 2, threshold: 2 }));

        const r3 = buildChoiceNudgeBlock({ settings: baseSettings, ctx: { chat: makeChat(3) } });
        assert.equal(r3.level, 'hard');
        assert.equal(r3.streak, 3);
        assert.equal(r3.threshold, 3);
        assert.equal(r3.text, renderChoiceNudgeTemplate(DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE, { streak: 3, threshold: 3 }));

        const custom = buildChoiceNudgeBlock({
            settings: { ...baseSettings, choiceNudgeSoftThreshold: 0, choiceNudgeHardThreshold: 2 },
            ctx: { chat: makeChat(2) },
            scopedPrompts: { choiceNudgeHardTemplate: '自定义硬提醒 streak={{streak}} th={{threshold}}' },
        });
        assert.equal(custom.level, 'hard');
        assert.equal(custom.text, '自定义硬提醒 streak=2 th=2');

        const disabledToggle = buildChoiceNudgeBlock({
            settings: { ...baseSettings, choiceNudgeEnabled: false },
            ctx: { chat: makeChat(5) },
        });
        assert.equal(disabledToggle.level, 'none');
        assert.equal(disabledToggle.text, '');

        const disabledChoiceDirective = buildChoiceNudgeBlock({
            settings: baseSettings,
            ctx: { chat: makeChat(5) },
            enabledDirectives: { choice: false },
        });
        assert.equal(disabledChoiceDirective.level, 'none');
        assert.equal(disabledChoiceDirective.text, '');
    });

    it('resolveMatchedBgScanText returns full bgMappings key on exact/alias/fuzzy hit and empty string when unmapped', () => {
        const bgMappings = {
            '活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset': '/backgrounds/club_sunset.png',
            '天台_昼, 学校天台, school_rooftop': '/backgrounds/rooftop.png',
            '空映射': '',
        };

        assert.equal(
            resolveMatchedBgScanText('活动室_黄昏', bgMappings),
            '活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset',
        );
        assert.equal(
            resolveMatchedBgScanText('clubroom_sunset', bgMappings),
            '活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset',
        );
        assert.equal(
            resolveMatchedBgScanText('摄影部活动室黄昏', bgMappings, { fuzzyMatch: true }),
            '活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset',
        );
        assert.equal(
            resolveMatchedBgScanText('摄影部活动室黄昏', bgMappings, { fuzzyMatch: false }),
            '',
        );
        assert.equal(resolveMatchedBgScanText('海边_夜', bgMappings), '');
        assert.equal(resolveMatchedBgScanText('空映射', bgMappings), '');
        assert.equal(resolveMatchedBgScanText('未设置', bgMappings), '');
        assert.equal(resolveMatchedBgScanText('', bgMappings), '');
    });

    it('PromptInjector feeds matched current bg into NONE/scan=true slot on GENERATION_STARTED, handles swipe, and clears on unmapped/disabled/chat change', () => {
        const calls = [];
        const listeners = new Map();
        const ctx = {
            extension_prompt_types: { NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 },
            event_types: {
                GENERATION_STARTED: 'generation_started',
                CHAT_CHANGED: 'chat_changed',
                CHAT_COMPLETION_PROMPT_READY: 'chat_completion_prompt_ready',
                GENERATE_BEFORE_COMBINE_PROMPTS: 'generate_before_combine_prompts',
            },
            eventSource: {
                on(ev, fn) { listeners.set(ev, fn); },
                removeListener(ev) { listeners.delete(ev); },
            },
            setExtensionPrompt(key, value, pos, depth, scan) {
                calls.push({ key, value, pos, depth, scan });
            },
            chat: [
                { is_user: false, mes: '<vn_script>\n@bg(活动室_黄昏)\n千夏：「夕阳真好看。」\n</vn_script>' },
                { is_user: true, mes: '我们再待一会儿吧。' },
                { is_user: false, mes: '<vn_script>\n千夏：「好呀。」\n</vn_script>' },
                { is_user: true, mes: '窗边那张凳子还在吗？' },
            ],
        };
        const settings = {
            enabled: true,
            fuzzyTagMatch: true,
            bgMappings: {
                '活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset': '/backgrounds/club.png',
                '天台_昼, school_rooftop': '/backgrounds/rooftop.png',
            },
        };

        const injector = new PromptInjector({
            getContext: () => ctx,
            getSettings: () => settings,
            tavernBridge: {},
        });
        injector.attach();

        // Normal generation: bg was set 3 messages ago, still matched and fed to WI scan
        listeners.get('generation_started')('normal');
        assert.deepEqual(calls.at(-1), {
            key: SCENE_SCAN_PROMPT_KEY,
            value: '活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset',
            pos: -1,
            depth: 0,
            scan: true,
        });

        // Swipe: last AI message switched bg to 天台_昼, swiping it must scan previous floor (活动室_黄昏)
        ctx.chat.push({
            is_user: false,
            mes: '<vn_script>\n@bg(天台_昼)\n千夏：「风好大。」\n</vn_script>',
        });
        listeners.get('generation_started')('swipe');
        assert.deepEqual(calls.at(-1), {
            key: SCENE_SCAN_PROMPT_KEY,
            value: '活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset',
            pos: -1,
            depth: 0,
            scan: true,
        });

        // Unmapped bg: must clear slot and disable scan
        ctx.chat.push({
            is_user: false,
            mes: '<vn_script>\n@bg(未知远程背景)\n千夏：「这是哪？」\n</vn_script>',
        });
        listeners.get('generation_started')('normal');
        assert.deepEqual(calls.at(-1), {
            key: SCENE_SCAN_PROMPT_KEY,
            value: '',
            pos: -1,
            depth: 0,
            scan: false,
        });

        // Disabled extension: clears slot
        settings.enabled = false;
        listeners.get('generation_started')('normal');
        assert.deepEqual(calls.at(-1), {
            key: SCENE_SCAN_PROMPT_KEY,
            value: '',
            pos: -1,
            depth: 0,
            scan: false,
        });

        // Chat changed & detach: clears slot and detaches listeners
        settings.enabled = true;
        listeners.get('chat_changed')();
        assert.deepEqual(calls.at(-1), {
            key: SCENE_SCAN_PROMPT_KEY,
            value: '',
            pos: -1,
            depth: 0,
            scan: false,
        });
        injector.detach();
        assert.equal(listeners.size, 0);
    });

    it('registers STGE macros, pre-warms cache on GENERATION_STARTED, and clears on disable/detach', async () => {
        const registered = new Map();
        const listeners = new Map();
        const ctx = {
            extension_prompt_types: { NONE: -1, IN_PROMPT: 0, IN_CHAT: 1, BEFORE_PROMPT: 2 },
            event_types: {
                GENERATION_STARTED: 'generation_started',
                CHAT_CHANGED: 'chat_changed',
            },
            eventSource: {
                on(ev, fn) { listeners.set(ev, fn); },
                removeListener(ev) { listeners.delete(ev); },
            },
            macros: {
                register(name, def) { registered.set(name, def); },
                registry: { unregisterMacro(name) { registered.delete(name); } },
            },
            setExtensionPrompt() {},
            chat: [
                { is_user: false, mes: '<vn_script>\n@bg(活动室_黄昏)\n千夏：「风好大。」\n</vn_script>' },
            ],
        };
        const settings = {
            enabled: true,
            injectPrompt: false,
            injectStageState: true,
            bgSourceMode: 'local',
            omitPromptBgTags: false,
            omitPromptAudioTags: false,
            bgMappings: { '活动室_黄昏, clubroom_sunset': '/backgrounds/club.png' },
            audioPools: { bgm: { '清冷钢琴': ['/a.mp3'] }, amb: {}, sfx: {} },
        };
        const tavernBridge = {
            getActiveCharacters: () => [{ name: '千夏', folderName: '千夏' }],
            getAvailableExpressionLabels: async () => ['平静', '开心'],
            getKnownBackgroundTags: async () => ['活动室_黄昏'],
            resolveCharacter: (n) => ({ name: n }),
        };

        const injector = new PromptInjector({
            getContext: () => ctx,
            getSettings: () => settings,
            tavernBridge,
        });
        injector.attach();

        for (const def of STGE_MACRO_DEFS) {
            assert.ok(registered.has(def.name), `missing macro ${def.name}`);
        }

        await listeners.get('generation_started')('normal');
        const dirText = registered.get('stge_director_prompt').handler();
        const bgText = registered.get('stge_backgrounds').handler();
        const audioText = registered.get('stge_audio_tags').handler();
        const stageText = registered.get('stge_stage_state').handler();

        assert.ok(dirText.includes('<演出脚本指令规范>'));
        assert.ok(!dirText.includes('<当前舞台状态>'));
        assert.equal(bgText, '活动室_黄昏');
        assert.ok(audioText.includes('清冷钢琴'));
        assert.ok(stageText.includes('背景: 活动室_黄昏'));

        assert.ok(buildBackgroundsBlock(['活动室_黄昏'], { bgSourceMode: 'local', omitBgTags: true }) === '');
        assert.ok(buildAudioTagsBlock({ bgmTags: ['清冷钢琴'], omitAudioTags: true }) === '');

        settings.enabled = false;
        assert.equal(registered.get('stge_backgrounds').handler(), '');

        injector.detach();
        assert.equal(registered.size, 0);
    });

    it('excludes unmuted group host/narrator cards and cardless NPCs from stage state, while keeping muted character cards regardless of sprites', async () => {
        const registered = new Map();
        const listeners = new Map();
        const ctx = {
            chat: [{
                is_user: false,
                mes: '<vn_script>\n@bg(旧图书室_窗边)\n@show(朝仓汐, center)\n路人甲：「请问图书馆几点关门？」\n风吹过白纱的午后：「窗外的风吹过。」\n</vn_script>',
            }],
            eventSource: {
                on: (ev, fn) => listeners.set(ev, fn),
                removeListener: () => {},
            },
            event_types: {
                GENERATION_STARTED: 'generation_started',
                CHAT_CHANGED: 'chat_changed',
                GENERATE_BEFORE_COMBINE_PROMPTS: 'before_combine',
            },
            macros: {
                register: (name, cfg) => registered.set(name, cfg),
                unregister: (name) => registered.delete(name),
            },
            setExtensionPrompt: () => {},
            extension_prompt_types: { NONE: -1, IN_CHAT: 1, IN_PROMPT: 0, BEFORE_PROMPT: 2 },
            extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 },
        };
        const settings = {
            enabled: true,
            injectPrompt: false,
            injectStageState: true,
            bgSourceMode: 'local',
            bgMappings: { '旧图书室_窗边': '/bg/lib.png' },
            audioPools: { bgm: {}, amb: {}, sfx: {} },
        };
        const tavernBridge = {
            getActiveCharacters: () => [
                { name: '风吹过白纱的午后', folderName: '风吹过白纱的午后', muted: false },
                { name: '导演主控', folderName: '导演主控', muted: false },
                { name: '朝仓汐', folderName: '朝仓汐', muted: true },
                { name: '白石千夏', folderName: '白石千夏', muted: true },
                { name: '林间', folderName: '林间', muted: true },
            ],
            getAvailableExpressionLabels: async (name) => (
                name === '朝仓汐' ? ['平静', '轻叹'] : (name === '白石千夏' ? ['平静'] : [])
            ),
            getKnownBackgroundTags: async () => ['旧图书室_窗边'],
            resolveCharacter: (n) => ({ name: n }),
        };
        const injector = new PromptInjector({ getContext: () => ctx, getSettings: () => settings, tavernBridge });
        injector.attach();
        await listeners.get('generation_started')('normal');
        const stageText = registered.get('stge_stage_state').handler();
        assert.ok(stageText.includes('在场角色: 朝仓汐'));
        assert.ok(stageText.includes('未出场角色: 白石千夏, 林间'));
        assert.ok(!stageText.includes('风吹过白纱的午后'));
        assert.ok(!stageText.includes('导演主控'));
        assert.ok(!stageText.includes('路人甲'));
        injector.detach();
    });

    it('supports resource placeholders (backgrounds_block, costumes_block, audio_tags_block, expressions_block) inside custom stageStateTemplate in both embedded and standalone/macro modes', async () => {
        const customStageTpl = [
            '<当前舞台状态>',
            '背景: {{bg}} | 在场: {{on_stage}}',
            '{{expressions_block}}',
            '{{costumes_block}}',
            '{{backgrounds_block}}',
            '{{audio_tags_block}}',
            'BGM清单: {{bgm_tags}}',
            '</当前舞台状态>',
        ].join('\n');

        // 1. Embedded stage state via buildDirectorPrompt
        const embedded = buildDirectorPrompt({
            characterExpressions: { '朝仓汐': ['平静', '轻叹'] },
            characterCostumes: { '朝仓汐': ['制服', '私服'] },
            backgroundTags: ['旧图书室_窗边', '天台_黄昏'],
            bgmTags: ['旧日追忆'],
            ambTags: ['夏风_蝉鸣'],
            sfxTags: ['翻书'],
            knownCharacters: ['朝仓汐'],
            latestSnapshot: { bg: { tag: '旧图书室_窗边' }, activeSprites: { '朝仓汐': { visible: true, expression: '平静', pos: 'center' } } },
            customTemplate: '{{stage_state}}',
            stageStateEnabled: true,
            embedStageState: true,
            stageStateTemplate: customStageTpl,
        });
        assert.ok(embedded.includes('背景: 旧图书室_窗边'));
        assert.ok(embedded.includes('可用角色表情：'));
        assert.ok(embedded.includes('朝仓汐: 平静, 轻叹'));
        assert.ok(embedded.includes('可用服装目录'));
        assert.ok(embedded.includes('朝仓汐: 制服, 私服'));
        assert.ok(embedded.includes('旧图书室_窗边, 天台_黄昏'));
        assert.ok(embedded.includes('BGM：旧日追忆'));
        assert.ok(embedded.includes('AMB：夏风_蝉鸣'));
        assert.ok(embedded.includes('SFX：翻书'));
        assert.ok(embedded.includes('BGM清单: 旧日追忆'));

        // Empty resource blocks drop their standalone lines cleanly
        const embeddedEmpty = buildDirectorPrompt({
            characterExpressions: { '朝仓汐': ['平静'] },
            characterCostumes: {},
            backgroundTags: ['旧图书室_窗边'],
            bgmTags: [],
            ambTags: [],
            sfxTags: [],
            omitBgTags: true,
            omitAudioTags: true,
            knownCharacters: ['朝仓汐'],
            latestSnapshot: { bg: { tag: '旧图书室_窗边' } },
            customTemplate: '{{stage_state}}',
            stageStateEnabled: true,
            embedStageState: true,
            stageStateTemplate: [
                '<当前舞台状态>',
                '背景: {{bg}}',
                '{{costumes_block}}',
                '{{backgrounds_block}}',
                '{{audio_tags_block}}',
                '</当前舞台状态>',
            ].join('\n'),
        });
        assert.equal(embeddedEmpty, '<当前舞台状态>\n背景: 旧图书室_窗边\n</当前舞台状态>');

        // 2. Standalone stage state & {{stge_stage_state}} macro via PromptInjector
        const registered = new Map();
        const listeners = new Map();
        const ctx = {
            chat: [{ is_user: false, mes: '<vn_script>\n@bg(旧图书室_窗边)\n@show(朝仓汐, center)\n</vn_script>' }],
            eventSource: {
                on: (ev, fn) => listeners.set(ev, fn),
                removeListener: () => {},
            },
            event_types: {
                GENERATION_STARTED: 'generation_started',
                CHAT_CHANGED: 'chat_changed',
                GENERATE_BEFORE_COMBINE_PROMPTS: 'before_combine',
            },
            macros: {
                register: (name, cfg) => registered.set(name, cfg),
                unregister: (name) => registered.delete(name),
            },
            setExtensionPrompt: () => {},
            extension_prompt_types: { NONE: -1, IN_CHAT: 1, IN_PROMPT: 0, BEFORE_PROMPT: 2 },
            extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 },
        };
        const settings = {
            enabled: true,
            injectPrompt: false,
            injectStageState: true,
            stageStatePosition: 'in_chat',
            stageStateTemplate: customStageTpl,
            characterCostumes: { '朝仓汐': ['制服', '私服'] },
            bgSourceMode: 'local',
            bgMappings: { '旧图书室_窗边': '/bg/lib.png', '天台_黄昏': '/bg/roof.png' },
            audioPools: { bgm: { '旧日追忆': '/a.mp3' }, amb: { '夏风_蝉鸣': '/b.mp3' }, sfx: { '翻书': '/c.mp3' } },
        };
        const tavernBridge = {
            getActiveCharacters: () => [{ name: '朝仓汐', folderName: '朝仓汐' }],
            getAvailableExpressionLabels: async () => ['平静', '轻叹'],
            getKnownBackgroundTags: async () => ['旧图书室_窗边', '天台_黄昏'],
            resolveCharacter: (n) => ({ name: n }),
        };
        const injector = new PromptInjector({ getContext: () => ctx, getSettings: () => settings, tavernBridge });
        injector.attach();
        await listeners.get('generation_started')('normal');
        const stageText = registered.get('stge_stage_state').handler();
        assert.ok(stageText.includes('旧图书室_窗边, 天台_黄昏'));
        assert.ok(stageText.includes('朝仓汐: 制服, 私服'));
        assert.ok(stageText.includes('BGM：旧日追忆'));
        assert.ok(stageText.includes('朝仓汐: 平静, 轻叹'));
        injector.detach();
    });
});
