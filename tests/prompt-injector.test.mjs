import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    stripUnselectedBranches,
    stripUnselectedBranchesFromChat,
    injectPromptMessage,
    buildDirectorPrompt,
    countNoChoiceAiStreak,
    buildChoiceNudgeBlock,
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

    it('omits backgrounds block when omitResourceTags=true and includes it when false', () => {
        const omitted = buildDirectorPrompt({
            omitResourceTags: true,
            backgroundTags: ['教室_黄昏', '雨夜咖啡馆'],
        });
        assert.doesNotMatch(omitted, /已知背景标签，优先复用：/);
        assert.doesNotMatch(omitted, /教室_黄昏/);

        const included = buildDirectorPrompt({
            omitResourceTags: false,
            backgroundTags: ['教室_黄昏', '雨夜咖啡馆'],
        });
        assert.ok(included.includes('已知背景标签，优先复用：教室_黄昏, 雨夜咖啡馆'));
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
});
