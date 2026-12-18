import {
    TRANSITION_PRESETS,
    DEFAULT_ENABLED_DIRECTIVES,
    getScopedBgMappings,
    getScopedAudioPools,
    getScopedPromptTemplates,
    getScopedDirectiveConfig,
    CUE_TYPE,
    DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE,
    DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE,
    renderChoiceNudgeTemplate,
} from './constants.js';
import { stripCueMarkup, parseGalDataCues, parseScript } from './script-parser.js';
import {
    buildDirectiveSpecMap,
    compileDirectivesPrompt,
    resolveScopedCustomDirectives,
} from './directive-registry.js';
import {
    normalizeVarStatePosition,
    mergeVarSchemas,
    buildVarSchemaMap,
    loadWorldInfoVarConfig,
    ensureChatVarsInitialized,
    formatVariableStateBlock,
    collectInitialVarEntries,
    DEFAULT_VAR_STATE_TEMPLATE,
} from './variable-manager.js';
import {
    DEFAULT_STAGE_STATE_TEMPLATE,
    resolveLatestSnapshot,
    formatSnapshotSummary,
    formatSparseStageState,
    buildStageStateVariables,
    formatAnchorsSummary,
} from './state-snapshot.js';

export { DEFAULT_STAGE_STATE_TEMPLATE, DEFAULT_VAR_STATE_TEMPLATE };

export const DEFAULT_THOUGHT_RULE_TEMPLATE = '- 心声：角色名(表情)：（心声内容） 或独占一行写 @thought(角色名, 内容, expr=表情)。无主心声直接写（心声内容）。';
export const DEFAULT_AUDIO_RULE_TEMPLATE = '- 音频：@bgm(曲名或标签)、@amb(环境音关键词或标签)、@sfx(英文音效关键词或标签)，@bgm/@amb 独立成行，@sfx 可独立成行或插在句中卡点触发。其中 @bgm 和 @amb 支持直接写契合场景的真实音乐/OST曲名或环境音关键词（如 @bgm(River Flows in You)、@amb(雨声白噪音)），@sfx 请直接写 1~3 个简洁的英文拟音词（如 @sfx(door open)、@sfx(footsteps)、@sfx(glass shatter)），也可用下方参考标签。';
export const DEFAULT_CG_RULE_TEMPLATE = '- 剧情 CG：高潮或名场面使用中文描述触发：@cg(角色1/角色2, 画面描述, transition=flash) 或 @cg(角色1, 画面描述)。结束时用 @cg(off) 退回立绘舞台。禁止在 @branch(...) ... @endbranch 分支块内部使用 @cg(...)。';

export const DIRECTIVE_SPEC_MAP = buildDirectiveSpecMap();

export const DEFAULT_DIRECTOR_PROMPT_TEMPLATE = [
    '<演出脚本指令规范>',
    '把演出正文放进 <vn_script>...</vn_script> 内，状态栏或场外说明放外面。',
    '- 指令规则：指令优先独立成行，同行可连写多个 @指令；需卡字眼触发时可直接插在台词句中（如「我……@wait(0.8)@anim(Alice, flinch)不认识你」）。参数逗号分隔，核心参数在前、可选参数用 key=value。',
    '- 台词：角色名(表情)：「台词」，每段 1~2 句。同角色连说简写为 (表情)「台词」或「台词」。{{expression_hint}}',
    '- 旁白：直接写纯文本段落，与台词交替。所有在场角色含 User 均可调度。',
    '{{shared_params}}',
    '{{directives_block}}',
    '',
    '{{expressions_block}}',
    '{{costumes_block}}',
    '',
    '{{audio_tags_block}}',
    '{{backgrounds_block}}',
    '</演出脚本指令规范>',
    '{{stage_state}}',
].join('\n');

function normalizeBranchToken(raw) {
    return String(raw || '')
        .replace(/^\s*(?:key|branch)\s*=\s*/i, '')
        .replace(/^["'「『\s]+|["'」』\s]+$/g, '')
        .trim()
        .toLowerCase();
}

function buildSelectedChoiceTokens(selectedChoice) {
    const raw = String(selectedChoice || '').trim();
    if (!raw) return new Set();
    const tokens = new Set();
    const add = (v) => {
        const n = normalizeBranchToken(v);
        if (n) tokens.add(n);
    };
    add(raw);
    const colonMatch = raw.match(/^([^:：]+)[:：](.+)$/);
    if (colonMatch) {
        add(colonMatch[1]);
        add(colonMatch[2]);
    }
    return tokens;
}

export function stripUnselectedBranches(text, selectedChoice) {
    const src = String(text || '');
    if (!src || !/@branch\s*[\(（]/i.test(src)) return src;
    const tokens = buildSelectedChoiceTokens(selectedChoice);
    if (tokens.size === 0) return src;

    const lines = src.split(/\r?\n/);
    const segments = [];
    let current = null;
    let hasMatchedBranch = false;

    for (const line of lines) {
        const trimmed = line.trim();
        const openMatch = trimmed.match(/^@branch\s*[\(（]([^\)）]+)[\)）]\s*$/i);
        if (openMatch) {
            if (current) segments.push(current);
            const rawKey = openMatch[1];
            const keyTokens = buildSelectedChoiceTokens(rawKey);
            let matched = false;
            for (const kt of keyTokens) {
                if (tokens.has(kt)) { matched = true; break; }
            }
            if (matched) hasMatchedBranch = true;
            current = { type: 'branch', matched, lines: [] };
            continue;
        }
        if (/^@endbranch(?:\s*[\(（]\s*[\)）])?\s*$/i.test(trimmed)) {
            if (current) {
                segments.push(current);
                current = null;
            }
            continue;
        }
        if (current) {
            if (/^<\/vn_script>\s*$/i.test(trimmed)) {
                segments.push(current);
                current = null;
                segments.push({ type: 'plain', lines: [line] });
            } else {
                current.lines.push(line);
            }
        } else {
            segments.push({ type: 'plain', lines: [line] });
        }
    }
    if (current) segments.push(current);
    if (!hasMatchedBranch) return src;

    const out = [];
    for (const seg of segments) {
        if (seg.type === 'plain' || seg.matched) {
            out.push(...seg.lines);
        }
    }
    return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function stripUnselectedBranchesFromChat(eventMessages, tavernChat) {
    if (!Array.isArray(eventMessages) || !Array.isArray(tavernChat) || eventMessages.length === 0 || tavernChat.length === 0) {
        return;
    }
    const tavernAssistants = tavernChat.filter(m => m && !m.is_user && !m.is_system);
    const eventAssistantIndices = [];
    for (let i = 0; i < eventMessages.length; i++) {
        if (eventMessages[i]?.role === 'assistant') eventAssistantIndices.push(i);
    }
    if (eventAssistantIndices.length === 0 || tavernAssistants.length === 0) return;

    const offset = tavernAssistants.length - eventAssistantIndices.length;
    for (let k = 0; k < eventAssistantIndices.length; k++) {
        const tIdx = k + offset;
        const tavernMsg = tIdx >= 0 && tIdx < tavernAssistants.length ? tavernAssistants[tIdx] : null;
        const selectedChoice = tavernMsg?.extra?.galgameSnapshot?.selectedChoice;
        if (!selectedChoice) continue;

        const msg = eventMessages[eventAssistantIndices[k]];
        if (!msg) continue;
        if (typeof msg.content === 'string') {
            msg.content = stripUnselectedBranches(msg.content, selectedChoice);
        } else if (Array.isArray(msg.content)) {
            for (const part of msg.content) {
                if (part?.type === 'text' && typeof part.text === 'string') {
                    part.text = stripUnselectedBranches(part.text, selectedChoice);
                }
            }
        }
    }
}

export function stripHistoricalCues(messages, keepTurns = 1) {
    if (!Array.isArray(messages) || messages.length === 0) return;

    const assistantIndices = [];
    for (let i = 0; i < messages.length; i++) {
        if (messages[i]?.role === 'assistant') {
            assistantIndices.push(i);
        }
    }

    const cutoffCount = Math.max(0, assistantIndices.length - Math.max(0, keepTurns));
    for (let k = 0; k < cutoffCount; k++) {
        const idx = assistantIndices[k];
        const msg = messages[idx];
        if (!msg) continue;

        if (typeof msg.content === 'string') {
            msg.content = stripCueMarkup(msg.content);
        } else if (Array.isArray(msg.content)) {
            for (const part of msg.content) {
                if (part?.type === 'text' && typeof part.text === 'string') {
                    part.text = stripCueMarkup(part.text);
                }
            }
        }
    }
}

export function buildDirectorPrompt({
    characterExpressions = {},
    characterCostumes = {},
    backgroundTags = [],
    bgmTags = [],
    ambTags = [],
    sfxTags = [],
    knownCharacters = [],
    latestSnapshot = null,
    chatMetadata = null,
    cgEnabled = true,
    cgRuleTemplate = '',
    thoughtMode = false,
    thoughtRuleTemplate = '',
    audioRuleTemplate = '',
    audioProxyEnabled = false,
    bgSourceMode = 'local',
    omitResourceTags = false,
    omitExpressions = false,
    customTemplate = '',
    stageStateEnabled = true,
    embedStageState = true,
    stageStateTemplate = '',
    varStateBlock = '',
    embedVarStateInStage = true,
    enabledDirectives = null,
    directivePromptOverrides = null,
    customDirectives = [],
    resolveActorName = null,
} = {}) {
    const entries = Object.entries(characterExpressions || {});
    let expressionsBlock = '  - （当前角色均未配置立绘，可直接写 角色名：「台词」，或使用中文基础表情如 平静, 开心, 难过, 生气, 惊讶, 害羞）';
    const expressionHint = omitExpressions
        ? '表情按角色人设与当下心境使用简洁中文情绪词（如 平静、微笑、开心、害羞、困惑、生气、悲伤、惊讶）。'
        : '';
    if (omitExpressions) {
        expressionsBlock = '  - 按角色人设与当下心境使用简洁中文情绪词（如 平静、微笑、开心、害羞、困惑、生气、悲伤、惊讶）。';
    } else if (entries.length > 0) {
        const lines = [];
        for (const [name, exprs] of entries) {
            const list = Array.isArray(exprs) ? exprs.filter(Boolean) : [];
            if (list.length === 0) {
                lines.push(`  - ${name}: （无立绘，可直接写 ${name}：「台词」）`);
            } else if (list.length === 1) {
                lines.push(`  - ${name}: ${list[0]}（仅 1 个立绘，可省略表情直接写 ${name}：「台词」）`);
            } else {
                lines.push(`  - ${name}: ${list.join(', ')}`);
            }
        }
        expressionsBlock = lines.join('\n');
    }

    const isRemoteBgMode = ['wallhaven', 'safebooru', 'konachan', 'yandere'].includes(bgSourceMode);
    const bgList = omitResourceTags
        ? (isRemoteBgMode
            ? '（直接用简洁英文标签描述场景与时段，如 classroom_sunset、rainy_cafe，优先匹配本地收藏，未命中时用于远程搜图）'
            : '（直接用简洁的场景与时段词描述，如 教室_黄昏、雨夜咖啡馆，系统将优先模糊匹配本地收藏）')
        : (backgroundTags.length > 0
            ? backgroundTags.slice(0, 60).join(', ')
            : (isRemoteBgMode
                ? '（尚未配置，请优先使用简洁英文 snake_case 标签，如 classroom_sunset、school_rooftop）'
                : '（尚未配置，请使用简洁的场景词或英文 snake_case 标签，如 教室_黄昏、classroom_day）'));
    const backgroundsBlock = omitResourceTags ? '' : `已知背景标签，优先复用：${bgList}`;

    const hasMappedAudio = bgmTags.length > 0 || ambTags.length > 0 || sfxTags.length > 0;
    const hasAnyAudio = Boolean(audioProxyEnabled) || hasMappedAudio;
    const activeDirs = { ...DEFAULT_ENABLED_DIRECTIVES, ...(enabledDirectives || {}) };

    const thoughtRule = thoughtMode
        ? ((thoughtRuleTemplate && thoughtRuleTemplate.trim()) ? thoughtRuleTemplate.trim() : DEFAULT_THOUGHT_RULE_TEMPLATE)
        : '';
    const cgRule = cgEnabled
        ? ((cgRuleTemplate && cgRuleTemplate.trim()) ? cgRuleTemplate.trim() : DEFAULT_CG_RULE_TEMPLATE)
        : '';
    const audioRule = hasAnyAudio
        ? ((audioRuleTemplate && audioRuleTemplate.trim()) ? audioRuleTemplate.trim() : DEFAULT_AUDIO_RULE_TEMPLATE)
        : '';

    let audioTagsBlock = '';
    if (hasMappedAudio && !omitResourceTags) {
        const audioTagLines = ['音频参考标签：'];
        if (bgmTags.length > 0) audioTagLines.push(`  - BGM：${bgmTags.join(', ')}`);
        if (ambTags.length > 0) audioTagLines.push(`  - AMB：${ambTags.join(', ')}`);
        if (sfxTags.length > 0) audioTagLines.push(`  - SFX：${sfxTags.join(', ')}`);
        audioTagsBlock = audioTagLines.join('\n');
    }

    const costumeEntries = Object.entries(characterCostumes || {})
        .map(([name, folders]) => [name, [...new Set((Array.isArray(folders) ? folders : []).map(f => String(f || '').trim()).filter(Boolean))]])
        .filter(([, folders]) => folders.length > 0);
    const costumesBlock = costumeEntries.length > 0
        ? [
            '可用服装目录（用于 @costume(角色名, 服装目录)，恢复默认填 default）：',
            ...costumeEntries.map(([name, folders]) => `  - ${name}: ${folders.join(', ')}`),
        ].join('\n')
        : '';

    const template = (customTemplate && customTemplate.trim())
        ? customTemplate
        : DEFAULT_DIRECTOR_PROMPT_TEMPLATE;
    const usesCompiledBlock = /\{\{directives_block\}\}/.test(template);

    const hasLegacyThoughtMacro = /\{\{thought_rule\}\}/.test(template);
    const hasLegacyCgMacro = /\{\{cg_rule\}\}/.test(template);
    const hasLegacyAudioMacro = /\{\{audio_rule\}\}/.test(template);

    // 核心 + 已启用的可选指令统一由注册表编译，并自动提取共享参数字典
    // 若用户老模板仍手动写了 {{thought_rule}} / {{cg_rule}} / {{audio_rule}}，自动避让避免重复注入
    const compiled = compileDirectivesPrompt({
        enabledDirectives: activeDirs,
        directivePromptOverrides,
        customDirectives,
        includeCore: usesCompiledBlock,
        includeAudio: hasAnyAudio && !hasLegacyAudioMacro,
        includeCg: Boolean(cgEnabled) && !hasLegacyCgMacro,
        includeThought: Boolean(thoughtMode) && !hasLegacyThoughtMacro,
    });

    // 若用户自定义模板仍使用旧宏 {{stage_fx_block}}，仅编译可选与自定义指令保持兼容
    const legacyFxBlock = usesCompiledBlock
        ? compiled.directivesText
        : compileDirectivesPrompt({
            enabledDirectives: activeDirs,
            directivePromptOverrides,
            customDirectives,
            includeCore: false,
            includeAudio: hasAnyAudio,
            includeCg: false,
            includeThought: false,
        }).sections.flatMap(sec => sec.lines).join('\n');

    const embeddedVars = embedVarStateInStage ? String(varStateBlock || '').trim() : '';
    const stageVars = buildStageStateVariables(latestSnapshot, knownCharacters, resolveActorName, embeddedVars);
    const anchorsLine = stageStateEnabled ? formatAnchorsSummary(chatMetadata) : '';
    const hasCustomStageTpl = Boolean(stageStateTemplate && stageStateTemplate.trim());
    const stageStateBlock = (stageStateEnabled && embedStageState)
        ? (hasCustomStageTpl
            ? formatSnapshotSummary(latestSnapshot, {
                knownCharacters,
                template: stageStateTemplate,
                resolveActorName,
                activeDirectives: activeDirs,
                chatMetadata,
                varStateBlock: embeddedVars,
                omitInlineVars: true,
            })
            : formatSparseStageState(latestSnapshot, {
                knownCharacters,
                activeDirectives: activeDirs,
                resolveActorName,
                chatMetadata,
                varStateBlock: embeddedVars,
                omitInlineVars: true,
            }))
        : '';
    const snapshotWithAnchors = [stageStateBlock, anchorsLine].filter(Boolean).join('\n');

    const replacements = {
        '{{expression_hint}}': expressionHint,
        '{{expressions}}': expressionsBlock,
        '{{expressions_block}}': omitExpressions ? '' : `可用角色表情：\n${expressionsBlock}`,
        '{{costumes_block}}': costumesBlock,
        '{{backgrounds}}': bgList,
        '{{backgrounds_block}}': backgroundsBlock,
        '{{bgm_tags}}': bgmTags.join(', '),
        '{{amb_tags}}': ambTags.join(', '),
        '{{sfx_tags}}': sfxTags.join(', '),
        '{{transitions}}': TRANSITION_PRESETS.join(', '),
        '{{thought_rule}}': thoughtRule,
        '{{cg_rule}}': cgRule,
        '{{audio_rule}}': audioRule,
        '{{audio_tags_block}}': audioTagsBlock,
        '{{shared_params}}': compiled.sharedParamsLine,
        '{{directives_block}}': compiled.directivesText,
        '{{stage_fx_block}}': legacyFxBlock,
        '{{slide_param}}': activeDirs.slide ? ', anim=fade/slide_left/slide_right' : '',
        '{{silhouette_param}}': activeDirs.silhouette ? ', silhouette=true' : '',
        '{{slide_hide_param}}': activeDirs.slide ? ', anim=fade/slide_left/slide_right?' : '',
        '{{stage_state}}': stageStateBlock,
        '{{snapshot}}': snapshotWithAnchors,
    };

    if (stageStateEnabled) {
        for (const [key, val] of Object.entries(stageVars)) {
            replacements[`{{${key}}}`] = val;
        }
    }

    let out = template;
    const hasAudioTagsMacro = /\{\{audio_tags_block\}\}/.test(out);
    const hasAudioRuleMacro = /\{\{audio_rule\}\}/.test(out);
    if (!hasAudioTagsMacro && !hasAnyAudio) {
        out = out.split('\n')
            .filter(line => !/^\s*-\s*音频\s*[:：]|^\s*音频参考标签\s*[:：]|\{\{(?:bgm_tags|amb_tags|sfx_tags)\}\}/i.test(line))
            .join('\n');
    } else if (!hasAnyAudio && !hasAudioRuleMacro) {
        out = out.split('\n').filter(line => !/^\s*-\s*音频\s*[:：]/i.test(line)).join('\n');
    }

    const macroValues = {
        '{{thought_rule}}': thoughtRule,
        '{{cg_rule}}': cgRule,
        '{{audio_rule}}': audioRule,
        '{{audio_tags_block}}': audioTagsBlock,
        '{{shared_params}}': compiled.sharedParamsLine,
        '{{directives_block}}': compiled.directivesText,
        '{{stage_fx_block}}': legacyFxBlock,
        '{{costumes_block}}': costumesBlock,
        '{{stage_state}}': stageStateBlock,
    };

    out = out
        .split('\n')
        .filter(line => {
            const trimmed = line.trim();
            if (Object.prototype.hasOwnProperty.call(macroValues, trimmed) && !macroValues[trimmed]) {
                return false;
            }
            // 仅过滤行首明确定义被禁用指令的行，避免误删包含举例的 @show 等复合行
            const leadingDir = trimmed.match(/^-\s*@([a-z0-9_]+)\s*\(/i);
            if (leadingDir) {
                const key = leadingDir[1].toLowerCase();
                if (Object.prototype.hasOwnProperty.call(DIRECTIVE_SPEC_MAP, key) && !activeDirs[key]) {
                    return false;
                }
            }
            return true;
        })
        .join('\n');

    for (const [token, val] of Object.entries(replacements)) {
        out = out.split(token).join(val);
    }
    return out.replace(/\n{3,}/g, '\n\n').trim();
}

export const PROMPT_INJECT_POSITIONS = Object.freeze({
    IN_CHAT: 'in_chat',
    BEFORE_CHAT: 'before_chat',
    SYSTEM_TOP: 'system_top',
});

export function normalizeStageStatePosition(raw) {
    if (raw === 'follow' || raw === 'in_chat' || raw === 'before_chat' || raw === 'system_top') return raw;
    return 'follow';
}

export function normalizeInjectPosition(raw) {
    if (raw === 'before_chat' || raw === 'system_top' || raw === 'in_chat') return raw;
    return 'in_chat';
}

export function normalizeInjectRole(raw) {
    if (raw === 'user' || raw === 'assistant' || raw === 'system') return raw;
    return 'system';
}

export function formatInjectLocationLabel(position = 'in_chat', depth = 1, role = 'system') {
    const pos = normalizeInjectPosition(position);
    const r = normalizeInjectRole(role);
    const roleLabel = r === 'user' ? 'User' : (r === 'assistant' ? 'Assistant' : 'System');
    if (pos === 'system_top') return `最顶部（系统区开头）· 角色 ${roleLabel}`;
    if (pos === 'before_chat') return `开场前（系统区末尾）· 角色 ${roleLabel}`;
    return `聊天内（深度 ${Math.max(0, Math.floor(Number(depth) || 0))}）· 角色 ${roleLabel}`;
}

export function injectPromptMessage(chatMessages, promptText, { position = 'in_chat', depth = 1, role = 'system' } = {}) {
    if (!Array.isArray(chatMessages) || !promptText) return;
    const pos = normalizeInjectPosition(position);
    const msg = { role: normalizeInjectRole(role), content: promptText };
    if (pos === 'system_top') {
        chatMessages.unshift(msg);
        return;
    }
    if (pos === 'before_chat') {
        let insertIndex = chatMessages.findIndex(m => m && m.role !== 'system');
        if (insertIndex < 0) insertIndex = chatMessages.length;
        chatMessages.splice(insertIndex, 0, msg);
        return;
    }
    const rawDepth = Math.max(0, Math.floor(Number(depth) || 0));
    const clampedDepth = Math.min(rawDepth, chatMessages.length);
    const insertIndex = Math.max(0, chatMessages.length - clampedDepth);
    chatMessages.splice(insertIndex, 0, msg);
}

export function injectAtDepth(chatMessages, promptText, depth = 1) {
    injectPromptMessage(chatMessages, promptText, { position: 'in_chat', depth, role: 'system' });
}

export function countNoChoiceAiStreak(chat = []) {
    if (!Array.isArray(chat) || chat.length === 0) return 0;
    let streak = 0;
    for (let i = chat.length - 1; i >= 0; i--) {
        const msg = chat[i];
        if (!msg || msg.is_user || msg.is_system) continue;
        const raw = (Array.isArray(msg.swipes) && Number.isInteger(msg.swipe_id) && typeof msg.swipes[msg.swipe_id] === 'string')
            ? msg.swipes[msg.swipe_id]
            : String(msg.mes || '');
        if (!raw.trim()) continue;
        const parsed = parseScript(raw);
        const cues = Array.isArray(parsed?.cues) ? parsed.cues : (Array.isArray(parsed) ? parsed : []);
        let hitsReset = false;
        const checkCue = (c) => {
            if (!c) return false;
            if (c.type === CUE_TYPE.CHOICE || c.type === CUE_TYPE.ENDING) return true;
            if (Array.isArray(c.inlineCues)) {
                for (const ic of c.inlineCues) {
                    if (checkCue(ic?.cue)) return true;
                }
            }
            return false;
        };
        for (const c of cues) {
            if (checkCue(c)) { hitsReset = true; break; }
        }
        if (hitsReset) break;
        streak++;
    }
    return streak;
}

export function buildChoiceNudgeBlock({ settings = {}, ctx = null, scopedPrompts = null, enabledDirectives = null } = {}) {
    const streak = countNoChoiceAiStreak(ctx?.chat || []);
    if (settings.choiceNudgeEnabled === false) {
        return { text: '', streak, level: 'none', threshold: 0 };
    }
    if (enabledDirectives && enabledDirectives.choice === false) {
        return { text: '', streak, level: 'none', threshold: 0 };
    }
    const softTh = Math.max(0, Math.floor(Number(settings.choiceNudgeSoftThreshold ?? 2) || 0));
    const hardTh = Math.max(0, Math.floor(Number(settings.choiceNudgeHardThreshold ?? 3) || 0));
    if (hardTh > 0 && streak >= hardTh) {
        const tpl = (scopedPrompts?.choiceNudgeHardTemplate && scopedPrompts.choiceNudgeHardTemplate.trim())
            ? scopedPrompts.choiceNudgeHardTemplate
            : DEFAULT_CHOICE_NUDGE_HARD_TEMPLATE;
        return {
            text: renderChoiceNudgeTemplate(tpl, { streak, threshold: hardTh, level: 'hard' }).trim(),
            streak,
            level: 'hard',
            threshold: hardTh,
        };
    }
    if (softTh > 0 && streak >= softTh) {
        const tpl = (scopedPrompts?.choiceNudgeSoftTemplate && scopedPrompts.choiceNudgeSoftTemplate.trim())
            ? scopedPrompts.choiceNudgeSoftTemplate
            : DEFAULT_CHOICE_NUDGE_SOFT_TEMPLATE;
        return {
            text: renderChoiceNudgeTemplate(tpl, { streak, threshold: softTh, level: 'soft' }).trim(),
            streak,
            level: 'soft',
            threshold: softTh,
        };
    }
    return { text: '', streak, level: 'none', threshold: softTh || hardTh };
}

export class PromptInjector {
    constructor({ getContext, getSettings, tavernBridge }) {
        this.getContext = getContext;
        this.getSettings = getSettings;
        this.tavernBridge = tavernBridge;
        this._boundOnChatPromptReady = this.onChatCompletionPromptReady.bind(this);
        this._boundOnBeforeCombine = this.onBeforeCombinePrompts.bind(this);
    }

    attach() {
        const ctx = this.getContext();
        const { eventSource, event_types } = ctx;
        if (!eventSource || !event_types) return;

        if (event_types.CHAT_COMPLETION_PROMPT_READY) {
            eventSource.on(event_types.CHAT_COMPLETION_PROMPT_READY, this._boundOnChatPromptReady);
        }
        if (event_types.GENERATE_BEFORE_COMBINE_PROMPTS) {
            eventSource.on(event_types.GENERATE_BEFORE_COMBINE_PROMPTS, this._boundOnBeforeCombine);
        }
    }

    detach() {
        const ctx = this.getContext();
        const { eventSource, event_types } = ctx;
        if (!eventSource || !event_types) return;

        if (event_types.CHAT_COMPLETION_PROMPT_READY) {
            eventSource.removeListener(event_types.CHAT_COMPLETION_PROMPT_READY, this._boundOnChatPromptReady);
        }
        if (event_types.GENERATE_BEFORE_COMBINE_PROMPTS) {
            eventSource.removeListener(event_types.GENERATE_BEFORE_COMBINE_PROMPTS, this._boundOnBeforeCombine);
        }
    }

    async _composeParts({ ignoreInjectFlag = false } = {}) {
        const ctx = this.getContext();
        const settings = this.getSettings();
        const activeChars = this.tavernBridge.getActiveCharacters();
        const characterExpressions = {};
        const characterCostumes = {};
        const savedCostumes = settings.characterCostumes || {};
        const collectCostumes = (actorName, folderName = '') => {
            const list = [
                ...(Array.isArray(savedCostumes[actorName]) ? savedCostumes[actorName] : []),
                ...(folderName && folderName !== actorName && Array.isArray(savedCostumes[folderName]) ? savedCostumes[folderName] : []),
            ];
            const unique = [...new Set(list.map(x => String(x || '').trim()).filter(Boolean))];
            if (unique.length > 0) characterCostumes[actorName] = unique;
        };

        for (const ch of activeChars) {
            const labels = await this.tavernBridge.getAvailableExpressionLabels(ch.name);
            characterExpressions[ch.name] = labels;
            collectCostumes(ch.name, ch.folderName);
        }
        const userActor = this.tavernBridge.getUserActor?.();
        if (userActor?.name && !characterExpressions[userActor.name]) {
            const userLabels = await this.tavernBridge.getAvailableExpressionLabels(userActor.name);
            if (userLabels.length > 0) {
                characterExpressions[userActor.name] = userLabels;
            }
            collectCostumes(userActor.name, userActor.folderName);
        }

        const bgTags = await this.tavernBridge.getKnownBackgroundTags(getScopedBgMappings(settings, ctx));
        const audioPools = getScopedAudioPools(settings, ctx);
        const extractPoolTags = (pool) => Object.entries(pool || {})
            .filter(([, v]) => (Array.isArray(v) ? v.some(Boolean) : Boolean(v)))
            .map(([k]) => k)
            .slice(0, 60);
        const bgmTags = extractPoolTags(audioPools?.bgm);
        const ambTags = extractPoolTags(audioPools?.amb);
        const sfxTags = extractPoolTags(audioPools?.sfx);
        const wiVarCfg = await loadWorldInfoVarConfig(ctx);
        const scopedScopeKey = String(settings.workbenchPromptScope || '').trim();
        const scopedVarCfg = (scopedScopeKey && scopedScopeKey !== 'global') ? settings.scopedConfigs?.[scopedScopeKey] : null;
        const pluginSchema = Array.isArray(scopedVarCfg?.varSchemaEntries) && scopedVarCfg.varSchemaEntries.length > 0
            ? scopedVarCfg.varSchemaEntries
            : (Array.isArray(settings.varSchemaEntries) ? settings.varSchemaEntries : []);
        const pluginRules = (typeof scopedVarCfg?.varRulesText === 'string' && scopedVarCfg.varRulesText.trim())
            ? scopedVarCfg.varRulesText.trim()
            : String(settings.varRulesText || '').trim();
        const mergedSchema = mergeVarSchemas(pluginSchema, wiVarCfg.entries);
        const effectiveSchema = collectInitialVarEntries(mergedSchema, ctx?.chat || []);
        const combinedVarRules = [wiVarCfg.rulesText, pluginRules].filter(Boolean).join('\n').trim();
        const mvuBridgeActive = settings.varBridgeMvu !== false && Boolean(this.tavernBridge?.hasActiveMvuData?.());
        if (!ignoreInjectFlag && !mvuBridgeActive) {
            ensureChatVarsInitialized(ctx, effectiveSchema);
        }
        this.tavernBridge?.setVarSchemaMap?.(buildVarSchemaMap(effectiveSchema));

        const latestSnapshot = resolveLatestSnapshot(
            ctx.chat,
            (ctx.chat?.length || 1) - 1,
            (raw) => parseGalDataCues(raw, {
                preSanitizePatterns: settings.preSanitizePatterns,
                statusDrawerPatterns: settings.statusDrawerPatterns,
            })
        );
        const knownCharacters = Object.keys(characterExpressions);
        const injectPrompt = Boolean(settings.injectPrompt);
        const injectPosition = normalizeInjectPosition(settings.injectPosition);
        const injectRole = normalizeInjectRole(settings.injectRole);
        const injectDepth = Math.max(0, Math.floor(Number(settings.injectDepth ?? 1) || 0));
        const stageStateEnabled = settings.injectStageState !== false;
        const stageStatePosition = normalizeStageStatePosition(settings.stageStatePosition);
        const stageStateRole = normalizeInjectRole(settings.stageStateRole);
        const stageStateDepth = Math.max(0, Math.floor(Number(settings.stageStateDepth ?? 1) || 0));
        const stageStateStandalone = stageStateEnabled && (stageStatePosition !== 'follow' || (!injectPrompt && !ignoreInjectFlag));
        const scopedPrompts = getScopedPromptTemplates(settings, ctx);
        const customTemplate = scopedPrompts.directorPromptTemplate || '';
        const dirCfg = getScopedDirectiveConfig(settings, ctx);
        const activeDirs = dirCfg.enabledDirectives;
        const resolveActorName = (name) => this.tavernBridge.resolveCharacter(name)?.name || name;
        const varStateEnabled = !mvuBridgeActive && settings.injectVarState !== false && activeDirs.var !== false;
        const varStatePosition = normalizeVarStatePosition(settings.varStatePosition);
        const varStateRole = normalizeInjectRole(settings.varStateRole);
        const varStateDepth = Math.max(0, Math.floor(Number(settings.varStateDepth ?? 1) || 0));
        const globalVarsObj = ctx?.extensionSettings?.variables?.global || null;
        const varStateBlock = varStateEnabled
            ? formatVariableStateBlock({
                schemaEntries: effectiveSchema,
                rulesText: combinedVarRules,
                snapshotVars: latestSnapshot?.vars || null,
                chatMetadata: ctx?.chatMetadata || null,
                globalVars: globalVarsObj,
                includeNativeLocalVars: settings.includeNativeLocalVars !== false,
                template: scopedPrompts.varStateTemplate || '',
                varDirectiveEnabled: activeDirs.var !== false,
            })
            : '';
        const pendingLocksHint = (activeDirs?.lock && typeof window !== 'undefined')
            ? String(window.STGalgameEngine?.getPendingLocksHint?.() || '').trim()
            : '';
        const metaSenseHint = (activeDirs?.meta_sense && typeof window !== 'undefined')
            ? String(window.STGalgameEngine?.getMetaSenseHint?.() || '').trim()
            : '';
        const extraHints = [metaSenseHint, pendingLocksHint].filter(Boolean).join('\n\n');
        const mergedVarStateBlock = extraHints
            ? (varStateBlock ? `${varStateBlock}\n\n${extraHints}` : extraHints)
            : varStateBlock;
        const varStateStandalone = Boolean(mergedVarStateBlock) && (varStatePosition !== 'follow_stage' || !stageStateEnabled);

        const directorPrompt = (injectPrompt || ignoreInjectFlag)
            ? buildDirectorPrompt({
                characterExpressions,
                characterCostumes,
                backgroundTags: bgTags,
                bgmTags,
                ambTags,
                sfxTags,
                knownCharacters,
                latestSnapshot,
                chatMetadata: ctx?.chatMetadata || null,
                cgEnabled: Boolean(settings.cg?.enabled),
                cgRuleTemplate: scopedPrompts.cgRulePrompt || '',
                thoughtMode: Boolean(settings.thoughtMode),
                thoughtRuleTemplate: scopedPrompts.thoughtRuleTemplate || '',
                audioRuleTemplate: scopedPrompts.audioRuleTemplate || '',
                audioProxyEnabled: Object.values(settings.audioSourceModes || {}).some(m => m === 'netease' || m === 'freesound') || settings.audioSourceMode === 'netease',
                bgSourceMode: settings.bgSourceMode || 'local',
                omitResourceTags: Boolean(settings.omitPromptResourceTags),
                omitExpressions: Boolean(settings.omitPromptExpressions),
                customTemplate,
                stageStateEnabled,
                embedStageState: !stageStateStandalone,
                stageStateTemplate: scopedPrompts.stageStateTemplate || '',
                varStateBlock: mergedVarStateBlock,
                embedVarStateInStage: !varStateStandalone,
                enabledDirectives: activeDirs,
                directivePromptOverrides: dirCfg.directivePromptOverrides,
                customDirectives: resolveScopedCustomDirectives(settings, ctx),
                resolveActorName,
            })
            : '';

        const hasCustomStageTpl = Boolean(scopedPrompts.stageStateTemplate && scopedPrompts.stageStateTemplate.trim());
        const standaloneStageState = stageStateStandalone
            ? (hasCustomStageTpl
                ? formatSnapshotSummary(latestSnapshot, {
                    knownCharacters,
                    template: scopedPrompts.stageStateTemplate,
                    resolveActorName,
                    activeDirectives: activeDirs,
                    chatMetadata: ctx?.chatMetadata || null,
                    varStateBlock: varStateStandalone ? '' : mergedVarStateBlock,
                    omitInlineVars: true,
                })
                : formatSparseStageState(latestSnapshot, {
                    knownCharacters,
                    activeDirectives: activeDirs,
                    resolveActorName,
                    chatMetadata: ctx?.chatMetadata || null,
                    varStateBlock: varStateStandalone ? '' : mergedVarStateBlock,
                    omitInlineVars: true,
                }))
            : '';

        return {
            directorPrompt,
            injectPosition,
            injectRole,
            injectDepth,
            standaloneStageState,
            stageStatePosition: stageStatePosition === 'follow' ? injectPosition : stageStatePosition,
            stageStateRole,
            stageStateDepth,
            stageStateIsStandalone: stageStateStandalone,
            standaloneVarState: varStateStandalone ? mergedVarStateBlock : '',
            varStatePosition: varStatePosition === 'follow_stage' ? (stageStatePosition === 'follow' ? injectPosition : stageStatePosition) : varStatePosition,
            varStateRole,
            varStateDepth,
            varStateIsStandalone: varStateStandalone,
            ...(() => {
                const cn = buildChoiceNudgeBlock({ settings, ctx, scopedPrompts, enabledDirectives: scopedDirCfg.enabledDirectives });
                const cnPos = normalizeInjectPosition(settings.choiceNudgePosition || 'in_chat');
                const cnRole = normalizeInjectRole(settings.choiceNudgeRole || 'system');
                const cnDepth = Math.max(0, Math.floor(Number(settings.choiceNudgeDepth ?? 0) || 0));
                return {
                    choiceNudgeText: cn.text,
                    choiceNudgeStreak: cn.streak,
                    choiceNudgeLevel: cn.level,
                    choiceNudgePosition: cnPos,
                    choiceNudgeRole: cnRole,
                    choiceNudgeDepth: cnDepth,
                };
            })(),
        };
    }

    async previewComposedPrompt() {
        const settings = this.getSettings();
        const parts = await this._composeParts({ ignoreInjectFlag: true });
        const mainLoc = formatInjectLocationLabel(parts.injectPosition, parts.injectDepth, parts.injectRole);
        const stageLoc = parts.stageStateIsStandalone
            ? formatInjectLocationLabel(parts.stageStatePosition, parts.stageStateDepth, parts.stageStateRole)
            : '';
        const varLoc = parts.varStateIsStandalone
            ? formatInjectLocationLabel(parts.varStatePosition, parts.varStateDepth, parts.varStateRole)
            : '';
        const cnLoc = parts.choiceNudgeText
            ? formatInjectLocationLabel(parts.choiceNudgePosition, parts.choiceNudgeDepth, parts.choiceNudgeRole)
            : '';
        const hasExtraBlocks = (parts.stageStateIsStandalone && parts.standaloneStageState) || (parts.varStateIsStandalone && parts.standaloneVarState) || Boolean(parts.choiceNudgeText);
        const sections = [];
        const locParts = [`主规范：${mainLoc}`];
        if (hasExtraBlocks) {
            sections.push(`=== 主规范（${mainLoc}）===`, parts.directorPrompt);
            if (parts.stageStateIsStandalone && parts.standaloneStageState) {
                sections.push('', `=== 独立舞台状态（${stageLoc}）===`, parts.standaloneStageState);
                locParts.push(`舞台状态：${stageLoc}`);
            }
            if (parts.varStateIsStandalone && parts.standaloneVarState) {
                sections.push('', `=== 独立变量状态（${varLoc}）===`, parts.standaloneVarState);
                locParts.push(`变量状态：${varLoc}`);
            }
            if (parts.choiceNudgeText) {
                const lvLabel = parts.choiceNudgeLevel === 'hard' ? '硬提醒' : '软提醒';
                sections.push('', `=== 选项节奏${lvLabel}（连续 ${parts.choiceNudgeStreak} 楼无选项 · ${cnLoc}）===`, parts.choiceNudgeText);
                locParts.push(`选项提醒：${cnLoc}`);
            }
        }
        const previewText = hasExtraBlocks ? sections.join('\n') : parts.directorPrompt;
        const totalChars = (parts.directorPrompt?.length || 0) + (parts.standaloneStageState?.length || 0) + (parts.standaloneVarState?.length || 0) + (parts.choiceNudgeText?.length || 0);
        return {
            directorPrompt: previewText,
            injectPrompt: Boolean(settings.injectPrompt),
            injectPosition: parts.injectPosition,
            injectRole: parts.injectRole,
            injectDepth: parts.injectDepth,
            locationLabel: hasExtraBlocks ? locParts.join(' | ') : mainLoc,
            charCount: totalChars,
            enabled: Boolean(settings.enabled),
        };
    }

    async onChatCompletionPromptReady(eventData) {
        const settings = this.getSettings();
        if (!settings.enabled || (!settings.injectPrompt && settings.injectStageState === false && settings.injectVarState === false && settings.choiceNudgeEnabled === false)) return;
        if (!eventData || !Array.isArray(eventData.chat)) return;

        stripUnselectedBranchesFromChat(eventData.chat, this.getContext()?.chat || []);

        if (settings.stripHistoryCues) {
            stripHistoricalCues(eventData.chat, settings.historyKeepTurns ?? 1);
        }

        const parts = await this._composeParts();
        if (parts.directorPrompt) {
            injectPromptMessage(eventData.chat, parts.directorPrompt, {
                position: parts.injectPosition,
                depth: parts.injectDepth,
                role: parts.injectRole,
            });
        }
        if (parts.standaloneStageState) {
            injectPromptMessage(eventData.chat, parts.standaloneStageState, {
                position: parts.stageStatePosition,
                depth: parts.stageStateDepth,
                role: parts.stageStateRole,
            });
        }
        if (parts.standaloneVarState) {
            injectPromptMessage(eventData.chat, parts.standaloneVarState, {
                position: parts.varStatePosition,
                depth: parts.varStateDepth,
                role: parts.varStateRole,
            });
        }
        if (parts.choiceNudgeText) {
            injectPromptMessage(eventData.chat, parts.choiceNudgeText, {
                position: parts.choiceNudgePosition,
                depth: parts.choiceNudgeDepth,
                role: parts.choiceNudgeRole,
            });
        }
    }

    async onBeforeCombinePrompts(eventData) {
        const ctx = this.getContext();
        const settings = this.getSettings();
        if (typeof ctx.setExtensionPrompt !== 'function') return;

        if (!settings.enabled || (!settings.injectPrompt && settings.injectStageState === false && settings.injectVarState === false && settings.choiceNudgeEnabled === false) || ctx.main_api === 'openai') {
            ctx.setExtensionPrompt('ST-Galgame-Engine', '', 1, 0);
            ctx.setExtensionPrompt('ST-Galgame-Engine-StageState', '', 1, 0);
            ctx.setExtensionPrompt('ST-Galgame-Engine-VarState', '', 1, 0);
            ctx.setExtensionPrompt('ST-Galgame-Engine-ChoiceNudge', '', 1, 0);
            return;
        }

        if (Array.isArray(eventData?.chat)) {
            stripUnselectedBranchesFromChat(eventData.chat, ctx.chat || []);
        }
        if (settings.stripHistoryCues && Array.isArray(eventData?.chat)) {
            stripHistoricalCues(eventData.chat, settings.historyKeepTurns ?? 1);
        }

        const parts = await this._composeParts();
        const toStPos = (p) => (p === 'system_top' ? 2 : (p === 'before_chat' ? 0 : 1));
        const toStRole = (r) => (r === 'user' ? 1 : (r === 'assistant' ? 2 : 0));
        ctx.setExtensionPrompt('ST-Galgame-Engine', parts.directorPrompt, toStPos(parts.injectPosition), parts.injectDepth, false, toStRole(parts.injectRole));
        ctx.setExtensionPrompt('ST-Galgame-Engine-StageState', parts.standaloneStageState, toStPos(parts.stageStatePosition), parts.stageStateDepth, false, toStRole(parts.stageStateRole));
        ctx.setExtensionPrompt('ST-Galgame-Engine-VarState', parts.standaloneVarState, toStPos(parts.varStatePosition), parts.varStateDepth, false, toStRole(parts.varStateRole));
        ctx.setExtensionPrompt('ST-Galgame-Engine-ChoiceNudge', parts.choiceNudgeText || '', toStPos(parts.choiceNudgePosition), parts.choiceNudgeDepth, false, toStRole(parts.choiceNudgeRole));
    }
}
