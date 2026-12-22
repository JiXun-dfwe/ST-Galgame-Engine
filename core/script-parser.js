import {
    CUE_TYPE,
    AT_DIRECTIVE_NAMES,
    TRANSITION_PRESETS,
    POV_RESET_RE,
    POV_OMNISCIENT,
    isOmniscientPov,
    normalizeStagePosition,
    normalizeStageDistance,
    normalizeFramePreset,
    normalizeSilhouetteState,
    parseCameraDirective,
    normalizeFilterPreset,
    normalizeWeatherPreset,
    normalizeSpriteAnim,
    normalizeEntranceTransition,
    parseShakeDirective,
    parseFlashDirective,
    normalizeVignettePreset,
    normalizeOverlayPreset,
    normalizeEyelidAction,
    normalizeSpeedDirective,
    parseAutoNextDirective,
    normalizeTextStylePreset,
    normalizeBgmFilterPreset,
    parseBgmVolDirective,
    normalizeCgMotionPreset,
    AUTO_RESET_DIRECTIVES,
    getAutoResetMeta,
} from './constants.js';
import { normalizeCustomDirectiveDef } from './directive-registry.js';
import { rollDiceExpression } from './condition-eval.js';

const _AT_ALL_SET = new Set(AT_DIRECTIVE_NAMES.map(n => n.toLowerCase()));
const RE_DLG_NAME_EXPR = /^([^\s:：()（）@\[\]]{1,24})\s*[（(]([a-zA-Z0-9_\-\u4e00-\u9fff]+)[)）]\s*(?:[:：]\s*|(?=「|『|"|“|（|\())([\s\S]+)$/;
const RE_DLG_NAME_ONLY = /^([^\s:：()（）@\[\]]{1,24})\s*[:：]\s*([\s\S]+)$/;
const RE_DLG_STICKY_EXPR = /^[（(]([a-zA-Z0-9_\-\u4e00-\u9fff]+)[)）]\s*(?:[:：]\s*|(?=「|『|"|“|（|\())([\s\S]+)$/;
const RE_DLG_STICKY_QUOTE = /^「([\s\S]+)」$/;
const RE_SPEAKER_FORBIDDEN_PUNCT = /[，,。！？!?；;、…—–“”""''‘’「」『』《》<>【】\[\]]/;
const RE_NARRATIVE_CLAUSE_END = /(?:写着|写道|印着|刻着|贴着|挂着|标着|签着|落款|显示|提示|说道|问道|答道|笑道|叹道|低语道|轻声道|喃喃道|想道|如下)$/;

function isValidDialogueSpeaker(speaker, body = '', { hasExpr = false } = {}) {
    const s = String(speaker || '').trim();
    if (!s || /^https?$/i.test(s)) return false;
    if (RE_SPEAKER_FORBIDDEN_PUNCT.test(s)) return false;
    if (!hasExpr) {
        if (RE_NARRATIVE_CLAUSE_END.test(s)) return false;
        const bodyTrim = String(body || '').trim();
        const startsWithQuote = /^[「『“"（(]/.test(bodyTrim);
        if (!startsWithQuote && s.length > 12) return false;
    }
    return true;
}

function _findMatchingDirectiveParen(str, openIdx, respectQuotes = true) {
    let depth = 1, quote = '';
    const quotePairs = { '"': '"', "'": "'", '「': '」', '『': '』', '“': '”' };
    for (let j = openIdx + 1; j < str.length; j++) {
        const ch = str[j];
        if (respectQuotes) {
            if (quote) { if (ch === quote && str[j - 1] !== '\\') quote = ''; continue; }
            if (quotePairs[ch] && (j === openIdx + 1 || /[\s,，=:：\(（]/.test(str[j - 1]))) { quote = quotePairs[ch]; continue; }
        }
        if (ch === '(' || ch === '（') depth++;
        else if (ch === ')' || ch === '）') { depth--; if (depth === 0) return j; }
    }
    return -1;
}

export function scanAtDirectiveCalls(text, { allowedNames = _AT_ALL_SET, allowBare = false } = {}) {
    const str = String(text ?? '');
    const results = [];
    const reName = /^@([a-zA-Z_\u4e00-\u9fff][a-zA-Z0-9_\u4e00-\u9fff]*)/;
    for (let i = 0; i < str.length; i++) {
        if (str[i] !== '@' || (i > 0 && /[a-zA-Z0-9_.]/.test(str[i - 1]))) continue;
        const nm = reName.exec(str.slice(i));
        if (!nm) continue;
        const cmd = nm[1].toLowerCase();
        if (allowedNames && !allowedNames.has(cmd)) continue;
        let pos = i + nm[0].length;
        while (pos < str.length && (str[pos] === ' ' || str[pos] === '\t')) pos++;
        if (pos < str.length && (str[pos] === '(' || str[pos] === '（')) {
            let closeIdx = _findMatchingDirectiveParen(str, pos, true);
            if (closeIdx === -1) closeIdx = _findMatchingDirectiveParen(str, pos, false);
            if (closeIdx !== -1) {
                results.push({ cmd, rawInner: str.slice(pos + 1, closeIdx), rawTag: str.slice(i, closeIdx + 1), start: i, end: closeIdx + 1, bare: false });
                i = closeIdx;
                continue;
            }
        }
        if (allowBare || cmd === 'endbranch' || cmd === 'else' || cmd === 'endif' || cmd === 'autonext') {
            results.push({ cmd, rawInner: '', rawTag: nm[0], start: i, end: i + nm[0].length, bare: true });
            i = i + nm[0].length - 1;
        }
    }
    return results;
}

function parseSingleAtDirective(trimmed, { allowedNames = _AT_ALL_SET } = {}) {
    const str = String(trimmed ?? '').trim();
    if (!str.startsWith('@')) return null;
    const spans = scanAtDirectiveCalls(str, { allowedNames, allowBare: true });
    return (spans.length === 1 && spans[0].start === 0 && spans[0].end === str.length) ? spans[0] : null;
}

const _RAND_SET = new Set(['rand']);

function _hashSeed(str) {
    let h = 2166136261;
    const s = String(str ?? '');
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

function _deterministicPick(items, seedStr) {
    if (!Array.isArray(items) || items.length === 0) return '';
    if (items.length === 1) return items[0];
    return items[_hashSeed(seedStr) % items.length];
}

export function resolveRandDirectives(text, seedPrefix = 'default', depth = 0) {
    const str = String(text ?? '');
    if (!str.includes('@rand') || depth > 5) return str;
    const spans = scanAtDirectiveCalls(str, { allowedNames: _RAND_SET, allowBare: false });
    if (spans.length === 0) return str;

    let out = '';
    let last = 0;
    for (let idx = 0; idx < spans.length; idx++) {
        const sp = spans[idx];
        out += str.slice(last, sp.start);
        const innerResolved = resolveRandDirectives(sp.rawInner, `${seedPrefix}:d${depth}:i${idx}`, depth + 1);
        const { rawTokens } = parseDirectiveArgs(innerResolved);
        const options = rawTokens.map(tok => stripOuterQuotes(tok)).filter(Boolean);
        if (options.length > 0) {
            out += _deterministicPick(options, `${seedPrefix}:d${depth}:i${idx}`);
        } else {
            out += sp.rawTag;
        }
        last = sp.end;
    }
    out += str.slice(last);
    return out;
}


const _ROLL_SET = new Set(['roll']);

function _createSeededRng(seedStr) {
    let state = _hashSeed(seedStr) || 1;
    return () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
    };
}

function resolveInlineRollDirectives(text, seedPrefix = 'default') {
    const str = String(text ?? '');
    if (!str.includes('@roll')) return str;
    const spans = scanAtDirectiveCalls(str, { allowedNames: _ROLL_SET, allowBare: false });
    if (spans.length === 0) return str;

    let out = '';
    let last = 0;
    for (let idx = 0; idx < spans.length; idx++) {
        const sp = spans[idx];
        out += str.slice(last, sp.start);
        const { positional = [], named = {} } = parseDirectiveArgs(sp.rawInner); const args = positional;
        const varPath = stripOuterQuotes(String(named.var || named.to || args[1] || '')).trim();
        if (varPath) {
            out += sp.rawTag;
        } else {
            const expr = stripOuterQuotes(String(named.expr || named.dice || args[0] || '1d100')).trim();
            const rawOnce = named.once;
            const once = rawOnce === undefined ? true : !/^(false|0|no|off)$/i.test(String(rawOnce).trim());
            const rng = once ? _createSeededRng(`${seedPrefix}:roll:${idx}`) : Math.random;
            out += String(rollDiceExpression(expr, rng).total);
        }
        last = sp.end;
    }
    out += str.slice(last);
    return out;
}

export function expandCustomDirectives(text, customDirectives = [], seedPrefix = 'default') {
    const str = String(text ?? '');
    if (!str.includes('@') || !Array.isArray(customDirectives) || customDirectives.length === 0) {
        return str;
    }
    const customMap = new Map();
    for (const raw of customDirectives) {
        const norm = raw?.isBuiltin === false && Array.isArray(raw?.templates)
            ? raw
            : normalizeCustomDirectiveDef(raw);
        if (norm) customMap.set(norm.name, norm);
    }
    if (customMap.size === 0) return str;
    const allowedNames = new Set(customMap.keys());

    let cur = str;
    for (let depth = 0; depth < 5; depth++) {
        const spans = scanAtDirectiveCalls(cur, { allowedNames, allowBare: true });
        if (spans.length === 0) break;
        let out = '';
        let last = 0;
        let changed = false;
        for (let idx = 0; idx < spans.length; idx++) {
            const sp = spans[idx];
            const def = customMap.get(sp.cmd);
            if (!def) continue;
            if (sp.bare && !def.allowBare) continue;
            changed = true;
            out += cur.slice(last, sp.start);

            const tpl = _deterministicPick(def.templates, `${seedPrefix}:m${depth}:i${idx}`);
            const { positional, named } = parseDirectiveArgs(sp.rawInner);
            const paramValues = new Map();
            def.params.forEach((param, pIdx) => {
                const key = param.name.toLowerCase();
                const val = named[key] !== undefined
                    ? named[key]
                    : (positional[pIdx] !== undefined ? positional[pIdx] : (param.defaultValue ?? ''));
                paramValues.set(key, val);
            });

            let expanded = tpl.replace(/\{\{([a-zA-Z_\u4e00-\u9fff][a-zA-Z0-9_\u4e00-\u9fff]*)\}\}/g, (_, k) => {
                const key = k.toLowerCase();
                if (paramValues.has(key)) return paramValues.get(key);
                if (named[key] !== undefined) return named[key];
                return '';
            });
            expanded = expanded.replace(/\$(\d+|\*)/g, (_, token) => {
                if (token === '*') return sp.rawInner;
                const pIdx = Number(token) - 1;
                return positional[pIdx] !== undefined ? positional[pIdx] : '';
            });
            out += expanded;
            last = sp.end;
        }
        if (!changed) break;
        out += cur.slice(last);
        cur = out;
    }
    return cur;
}

export function stripCueMarkup(text) {
    const raw = String(text || '').replace(/<\/?vn_script>/gi, '');
    const spans = scanAtDirectiveCalls(raw, { allowedNames: _AT_ALL_SET, allowBare: false });
    let out = '', last = 0;
    for (const sp of spans) { out += raw.slice(last, sp.start); last = sp.end; }
    out += raw.slice(last);
    return out
        .replace(/^([^\s:：()（）@\[\]]{1,24})\s*[（(][a-zA-Z0-9_\-\u4e00-\u9fff]+[)）]\s*[:：]?/gm, '$1：')
        .replace(/^[（(][a-zA-Z0-9_\-\u4e00-\u9fff]+[)）]\s*[:：]?/gm, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function isFullyWrappedInParens(str) {
    const t = String(str ?? '').trim();
    if (t.length < 3) return false;
    const pairs = [['（', '）'], ['(', ')']];
    for (const [open, close] of pairs) {
        if (t.startsWith(open) && t.endsWith(close)) {
            let depth = 0;
            for (let i = 0; i < t.length; i++) {
                if (t[i] === open) depth++;
                else if (t[i] === close) {
                    depth--;
                    if (depth === 0 && i < t.length - 1) return false;
                }
            }
            return depth === 0;
        }
    }
    return false;
}

function stripOuterQuotes(str) {
    const t = String(str ?? '').trim();
    if ((t.startsWith('「') && t.endsWith('」')) || (t.startsWith('『') && t.endsWith('』')) || (t.startsWith('“') && t.endsWith('”')) || (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
        return t.slice(1, -1).trim();
    }
    if (isFullyWrappedInParens(t)) {
        return t.slice(1, -1).trim();
    }
    return t;
}

export function extractGalDataBlock(rawText) {
    const str = String(rawText ?? '').replace(/\r\n/g, '\n');
    const openMatch = /<vn_script>/i.exec(str);
    if (!openMatch) return { found: false, closed: false, content: str };
    const start = openMatch.index + openMatch[0].length;
    const closeIdx = str.toLowerCase().indexOf('</vn_script>', start);
    if (closeIdx !== -1) {
        return { found: true, closed: true, content: str.slice(start, closeIdx) };
    }
    return { found: true, closed: false, content: str.slice(start) };
}

function preSanitizeText(rawText, options = {}) {
    let text = String(rawText ?? '').replace(/\r\n/g, '\n');
    const extracted = extractGalDataBlock(text);
    if (extracted.found) {
        text = extracted.content;
    } else {
        text = text.replace(/<\/?vn_script>/gi, '');
    }
    const statusBlocks = [];

    for (const pat of (options.preSanitizePatterns ?? [])) {
        if (!pat) continue;
        try { text = text.replace(new RegExp(pat, 'gi'), ''); }
        catch (err) { console.warn('[ST-Galgame-Engine] Invalid preSanitize regex:', pat, err); }
    }

    for (const pat of (options.statusDrawerPatterns ?? [])) {
        if (!pat) continue;
        try {
            text = text.replace(new RegExp(pat, 'gi'), (match) => {
                const trimmed = match.trim();
                if (trimmed) statusBlocks.push(trimmed);
                return '';
            });
        } catch (err) { console.warn('[ST-Galgame-Engine] Invalid statusDrawer regex:', pat, err); }
    }

    return { cleanText: text.trim(), statusBlocks };
}

/**
 * Unified directive argument tokenizer:
 * Splits comma-separated arguments (respecting quotes) into positional args and key=value named args.
 */
export function parseDirectiveArgs(rawInner) {
    const src = String(rawInner ?? '').trim();
    if (!src) return { positional: [], named: {}, rawTokens: [] };

    const rawTokens = [];
    let cur = '';
    let quoteChar = '';
    let parenDepth = 0;
    const quotePairs = { '"': '"', "'": "'", '「': '」', '『': '』', '“': '”' };

    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (quoteChar) {
            cur += ch;
            if (ch === quoteChar && src[i - 1] !== '\\') quoteChar = '';
            continue;
        }
        if (quotePairs[ch] && (!cur.trim() || /[=:：]\s*$/.test(cur))) {
            quoteChar = quotePairs[ch];
            cur += ch;
            continue;
        }
        if (ch === '(' || ch === '（') { parenDepth++; cur += ch; continue; }
        if (ch === ')' || ch === '）') { if (parenDepth > 0) parenDepth--; cur += ch; continue; }
        if (parenDepth === 0 && (ch === ',' || ch === '，')) {
            const tok = cur.trim();
            if (tok) rawTokens.push(tok);
            cur = '';
            continue;
        }
        cur += ch;
    }
    const lastTok = cur.trim();
    if (lastTok) rawTokens.push(lastTok);

    const positional = [];
    const named = {};
    for (const tok of rawTokens) {
        const kv = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*=\s*(.*)$/.exec(tok);
        if (kv) {
            named[kv[1].toLowerCase()] = stripOuterQuotes(kv[2].trim());
        } else {
            positional.push(stripOuterQuotes(tok));
        }
    }
    return { positional, named, rawTokens };
}
function parseBooleanLike(val) {
    if (val === undefined || val === null || val === '') return null;
    const v = String(val).trim().toLowerCase();
    if (/^(on|true|1|yes|show|开启|开)$/.test(v)) return true;
    if (/^(off|false|0|no|hide|关闭|关)$/.test(v)) return false;
    return null;
}

const STANDALONE_ONLY_DIRECTIVES = new Set([
    'bg', 'cg', 'choice', 'branch', 'endbranch', 'var',
    'thought', 'cutscene', 'title', 'caption', 'ui',
]);

function extractLinesParam(named) {
    const rawLines = named?.lines ?? named?.for ?? named?.turns;
    if (rawLines === undefined || rawLines === null || rawLines === '') return null;
    const n = Number(String(rawLines).trim());
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.max(1, Math.round(n));
}

export function parseDirectiveTag(tagStr) {
    const trimmed = String(tagStr ?? '').trim();
    if (!trimmed) return null;

    const m = parseSingleAtDirective(trimmed);
    if (!m) return null;

    const cmd = m.cmd;
    const rawInner = String(m.rawInner ?? '').trim();
    if (cmd === 'endbranch') {
        return { type: CUE_TYPE.ENDBRANCH, blocking: false };
    }
    if (cmd === 'else') {
        return { type: CUE_TYPE.ELSE, blocking: false };
    }
    if (cmd === 'endif') {
        return { type: CUE_TYPE.ENDIF, blocking: false };
    }
    if (cmd === 'if' && rawInner) {
        return { type: CUE_TYPE.IF, expr: rawInner.trim(), blocking: false };
    }

    const { positional: args, named, rawTokens } = parseDirectiveArgs(rawInner);
    const cue = _parseDirectiveTagBody(cmd, rawInner, args, named, rawTokens);
    if (!cue) return null;

    if (AUTO_RESET_DIRECTIVES.has(cmd)) {
        const lines = extractLinesParam(named);
        if (lines !== null) {
            const meta = getAutoResetMeta(cue);
            if (meta && !meta.cancelOnly) {
                cue.lines = lines;
            }
        }
    }
    return cue;
}

function _parseDirectiveTagBody(cmd, rawInner, args, named, rawTokens) {

    if (cmd === 'choice' && rawInner) {
        const anchor = String(named.anchor || named.id || '').trim();
        const items = (args.length > 0 ? args : rawTokens)
            .map(s => String(s || '').trim())
            .filter(s => s && !/^anchor\s*=/i.test(s));
        const options = items.map(rawItem => {
            let cleanRaw = rawItem;
            let nodeTarget = '';
            const arrowMatch = /^(.*?)\s*(?:->|→)\s*([a-zA-Z0-9_\-\u4e00-\u9fff]+)\s*$/.exec(rawItem);
            if (arrowMatch && arrowMatch[1].trim()) {
                cleanRaw = arrowMatch[1].trim();
                nodeTarget = arrowMatch[2].trim();
            }
            const kv = /^([^:：]{1,16})\s*[:：]\s*(.+)$/.exec(cleanRaw);
            if (kv) {
                const label = kv[2].trim().replace(/^(['"])([\s\S]*)\1$/, '$2').trim();
                return { key: kv[1].trim(), label, raw: cleanRaw, ...(nodeTarget ? { nodeTarget } : {}) };
            }
            return { key: cleanRaw, label: cleanRaw, raw: cleanRaw, ...(nodeTarget ? { nodeTarget } : {}) };
        });
        return options.length > 0 ? { type: CUE_TYPE.CHOICE, options, ...(anchor ? { anchor } : {}), blocking: true } : null;
    }

    if (cmd === 'branch') {
        const key = named.key || named.branch || args[0];
        return key ? { type: CUE_TYPE.BRANCH, key, blocking: false } : null;
    }

    if (cmd === 'var' && rawTokens.length >= 1) {
        let once = true;
        if (named.once !== undefined) {
            once = /^(true|1|yes|on)$/i.test(String(named.once).trim());
        }
        const parseVarValue = (rawStr) => {
            const trimmed = String(rawStr ?? '').trim();
            if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
            if (/^(true|false)$/i.test(trimmed)) return trimmed.toLowerCase() === 'true';
            if (/^null$/i.test(trimmed)) return null;
            if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
                try { return JSON.parse(trimmed); } catch {}
            }
            return stripOuterQuotes(trimmed);
        };
        let path = '';
        let expr = '';
        const innerNoOnce = rawInner.replace(/,\s*once\s*=\s*(true|false|1|0|yes|no|on|off)\s*$/i, '').trim();
        const eqSplit = /^([a-zA-Z0-9_.:\u4e00-\u9fff]+)\s*=\s*(.+)$/.exec(innerNoOnce);
        if (args.length >= 2) {
            path = args[0];
            expr = args.slice(1).join(',').trim();
            const opToken = String(args[1] || '').trim().toLowerCase();
            if (opToken === 'assign' || opToken === 'push' || opToken === 'insert') {
                const canonicalOp = opToken === 'insert' ? 'insert' : 'assign';
                if (args.length === 3) {
                    return { type: CUE_TYPE.VAR, path, op: canonicalOp, value: parseVarValue(args[2]), rawExpr: expr, once, blocking: false };
                }
                if (args.length >= 4) {
                    return { type: CUE_TYPE.VAR, path, op: canonicalOp, key: stripOuterQuotes(args[2]), value: parseVarValue(args.slice(3).join(',').trim()), rawExpr: expr, once, blocking: false };
                }
                return null;
            }
            if (opToken === 'remove' || opToken === 'del' || opToken === 'delete') {
                const targetVal = args.length >= 3 ? parseVarValue(args.slice(2).join(',').trim()) : undefined;
                return { type: CUE_TYPE.VAR, path, op: 'remove', value: targetVal, rawExpr: expr, once, blocking: false };
            }
        } else if (eqSplit) {
            path = eqSplit[1].trim();
            expr = eqSplit[2].trim();
        } else {
            return null;
        }
        const numMatch = /^([+-])\s*(\d+(?:\.\d+)?)$/.exec(expr);
        if (numMatch) {
            const delta = (numMatch[1] === '-' ? -1 : 1) * Number(numMatch[2]);
            return { type: CUE_TYPE.VAR, path, op: 'add', value: delta, rawExpr: expr, once, blocking: false };
        }
        const eqMatch = /^=\s*(.+)$/.exec(expr);
        const rawVal = eqMatch ? eqMatch[1].trim() : expr;
        return { type: CUE_TYPE.VAR, path, op: 'set', value: parseVarValue(rawVal), rawExpr: expr, once, blocking: false };
    }

    if (cmd === 'slash' && rawInner) {
        let command = rawInner.trim();
        let once = true;
        const onceMatch = /,\s*once\s*=\s*(true|false|1|0|yes|no|on|off)\s*$/i.exec(command);
        if (onceMatch) {
            once = /^(true|1|yes|on)$/i.test(onceMatch[1]);
            command = command.slice(0, onceMatch.index).trim();
        }
        command = stripOuterQuotes(command).trim();
        return command ? { type: CUE_TYPE.SLASH, command, once, blocking: false } : null;
    }

    if (cmd === 'jump' && rawInner) {
        const anchor = String(named.anchor || named.target || args[0] || '').trim();
        let once = true;
        if (named.once !== undefined) {
            once = /^(true|1|yes|on)$/i.test(String(named.once).trim());
        }
        return anchor ? { type: CUE_TYPE.JUMP, anchor: stripOuterQuotes(anchor).trim(), once, blocking: false } : null;
    }

    if (cmd === 'node' && rawInner) {
        const nodeId = stripOuterQuotes(String(named.id || named.node || named.target || args[0] || '')).trim();
        return nodeId ? { type: CUE_TYPE.NODE, nodeId, blocking: false } : null;
    }

    if (cmd === 'ghost_type' && rawInner) {
        const text = stripOuterQuotes(String(named.text || args[0] || '')).trim();
        const lock = /^(true|1|yes|on)$/i.test(String(named.lock || 'false').trim());
        const sendLabel = stripOuterQuotes(String(named.send_label || named.sendLabel || named.label || '')).trim();
        const speed = Number(named.speed) || 55;
        return { type: CUE_TYPE.GHOST_TYPE, text, lock, sendLabel, speed, blocking: false };
    }

    if (cmd === 'ui_hijack' && rawInner) {
        const target = stripOuterQuotes(String(named.target || args[0] || 'title')).trim().toLowerCase();
        const text = stripOuterQuotes(String(named.text || args[1] || '')).trim();
        const cue = { type: CUE_TYPE.UI_HIJACK, target, text, blocking: false };
        if (named.lines !== undefined) cue.lines = Number(named.lines) || undefined;
        return cue;
    }

    if (cmd === 'fake_alert' && rawInner) {
        const title = stripOuterQuotes(String(named.title || args[0] || '系统提示')).trim();
        const body = stripOuterQuotes(String(named.body || named.text || args[1] || '')).trim();
        const rawBtns = stripOuterQuotes(String(named.buttons || named.btn || args[2] || '确定')).trim();
        const buttons = rawBtns.split('|').map(x => x.trim()).filter(Boolean);
        const style = String(named.style || 'native').trim().toLowerCase();
        return { type: CUE_TYPE.FAKE_ALERT, title, body, buttons: buttons.length ? buttons : ['确定'], style, blocking: true };
    }

    if (cmd === 'lock' && rawInner) {
        const target = Math.max(1, Number(named.target ?? args[0] ?? 1) || 1);
        const key = stripOuterQuotes(String(named.key || args[1] || '')).trim();
        const desc = stripOuterQuotes(String(named.desc || named.hint || args.slice(2).join(', ') || '')).trim();
        return key ? { type: CUE_TYPE.LOCK, target, key, desc, blocking: false } : null;
    }

    if (cmd === 'timer' && rawInner) {
        const seconds = Math.max(1, Number(named.seconds ?? named.sec ?? args[0] ?? 10) || 10);
        const rawTarget = named.target ?? named.fallback ?? args[1];
        const target = rawTarget !== undefined && rawTarget !== '' ? Math.max(1, Number(rawTarget) || 1) : 0;
        return { type: CUE_TYPE.TIMER, seconds, target, blocking: false };
    }

    if ((cmd === 'show_if' || cmd === 'hide_if') && rawInner) {
        const target = Math.max(1, Number(named.target ?? args[0] ?? 1) || 1);
        const commaIdx = rawInner.search(/[,，]/);
        const expr = commaIdx >= 0 ? rawInner.slice(commaIdx + 1).trim() : String(named.cond || named.expr || '').trim();
        return expr ? { type: cmd === 'show_if' ? CUE_TYPE.SHOW_IF : CUE_TYPE.HIDE_IF, target, expr, blocking: false } : null;
    }

    if (cmd === 'roll' && rawInner) {
        const expr = stripOuterQuotes(String(named.expr || named.dice || args[0] || '1d100')).trim();
        const varPath = stripOuterQuotes(String(named.var || named.to || args[1] || '')).trim();
        const rawOnce = named.once;
        const once = rawOnce === undefined ? true : !/^(false|0|no|off)$/i.test(String(rawOnce).trim());
        return { type: CUE_TYPE.ROLL, expr, varPath, once, blocking: false };
    }

    if (cmd === 'spotlight' && rawInner) {
        const speaker = stripOuterQuotes(String(named.speaker || named.target || args[0] || 'off')).trim();
        const rawMode = stripOuterQuotes(String(named.mode || named.style || args[1] || 'normal')).trim().toLowerCase();
        const isOff = !speaker || /^(off|none|reset|关闭)$/i.test(speaker) || /^(off|none|reset|关闭)$/i.test(rawMode);
        const mode = isOff ? 'off' : (['soft', 'normal', 'dramatic'].includes(rawMode) ? rawMode : 'normal');
        return { type: CUE_TYPE.SPOTLIGHT, speaker: isOff ? 'off' : speaker, mode, blocking: false };
    }

    if (cmd === 'bg_blur' && rawInner) {
        const raw = stripOuterQuotes(String(named.strength || named.level || args[0] || 'off')).trim().toLowerCase();
        let strength = 0;
        if (/^(off|none|reset|关闭|0)$/.test(raw)) strength = 0;
        else if (/^(light|soft|轻|微)$/.test(raw)) strength = 4;
        else if (/^(medium|normal|on|中|默认)$/.test(raw)) strength = 8;
        else if (/^(heavy|strong|重|强)$/.test(raw)) strength = 14;
        else strength = Math.max(0, Math.min(24, Number(raw.replace(/px$/i, '')) || 0));
        return { type: CUE_TYPE.BG_BLUR, strength, blocking: false };
    }

    if (cmd === 'choice_tamper' && rawInner) {
        const mode = stripOuterQuotes(String(named.mode || args[0] || 'off')).trim().toLowerCase();
        const target = Number(named.target ?? args[1] ?? 1) || 1;
        const text = stripOuterQuotes(String(named.text || '')).trim();
        const delay = Number(named.delay) || 2200;
        return { type: CUE_TYPE.CHOICE_TAMPER, mode, target, text, delay, blocking: false };
    }

    if (cmd === 'cursor' && rawInner) {
        const style = stripOuterQuotes(String(named.style || named.mode || args[0] || 'off')).trim().toLowerCase();
        const cue = { type: CUE_TYPE.CURSOR, style, blocking: false };
        if (named.lines !== undefined) cue.lines = Number(named.lines) || undefined;
        return cue;
    }

    if (cmd === 'toast_whisper' && rawInner) {
        const text = stripOuterQuotes(String(named.text || args[0] || '')).trim();
        const sender = stripOuterQuotes(String(named.sender || named.from || '')).trim();
        const notify = /^(true|1|yes|on)$/i.test(String(named.notify || 'false').trim());
        return text ? { type: CUE_TYPE.TOAST_WHISPER, text, sender, notify, blocking: false } : null;
    }

    if (cmd === 'backlog_glitch' && rawInner) {
        const mode = stripOuterQuotes(String(named.mode || args[0] || 'off')).trim().toLowerCase();
        const text = stripOuterQuotes(String(named.text || args[1] || '')).trim();
        const cue = { type: CUE_TYPE.BACKLOG_GLITCH, mode, text, blocking: false };
        if (named.lines !== undefined) cue.lines = Number(named.lines) || undefined;
        return cue;
    }

    if (cmd === 'ending' && rawInner) {
        const validTypes = new Set(['true', 'happy', 'good', 'normal', 'bad', 'secret']);
        let endType = String(named.type || '').trim().toLowerCase();
        let title = String(named.title || '').trim();
        let subtitle = String(named.subtitle || named.sub || named.tip || '').trim();
        const pos = args.slice();
        if (!endType && pos.length > 0 && validTypes.has(pos[0].toLowerCase())) {
            endType = pos.shift().toLowerCase();
        }
        if (!endType) endType = 'normal';
        if (!title && pos.length > 0) title = pos.shift();
        if (!subtitle && pos.length > 0) subtitle = pos.join(' · ');
        title = stripOuterQuotes(title).trim() || (endType === 'bad' ? 'BAD END' : 'THE END');
        subtitle = stripOuterQuotes(subtitle).trim();
        return { type: CUE_TYPE.ENDING, endType, title, subtitle, blocking: true };
    }

    if (cmd === 'bg') {
        const tag = named.tag || args[0];
        if (!tag) return null;
        const namedTrans = (named.transition || named.trans || '').toLowerCase();
        const namedSub = named.subtitle || named.sub || '';
        if (namedTrans && TRANSITION_PRESETS.includes(namedTrans)) {
            const sub = namedSub || args.slice(1).join(' · ').trim();
            return { type: CUE_TYPE.BG, tag, transition: namedTrans, subtitle: sub, blocking: false };
        }
        const second = (args[1] || '').toLowerCase();
        if (TRANSITION_PRESETS.includes(second)) {
            const sub = namedSub || args.slice(2).join(' · ').trim();
            return { type: CUE_TYPE.BG, tag, transition: second, subtitle: sub, blocking: false };
        }
        const sub = namedSub || args.slice(1).join(' · ').trim();
        return { type: CUE_TYPE.BG, tag, transition: 'crossfade', subtitle: sub, blocking: false };
    }

    if (cmd === 'bgm') { const tag = named.tag || args[0]; return tag ? { type: CUE_TYPE.BGM, tag, blocking: false } : null; }
    if (cmd === 'amb') { const tag = named.tag || args[0]; return tag ? { type: CUE_TYPE.AMB, tag, blocking: false } : null; }
    if (cmd === 'sfx') { const tag = named.tag || args[0]; return tag ? { type: CUE_TYPE.SFX, tag, blocking: false } : null; }
    if (cmd === 'sfx_loop') { const tag = named.tag || args[0]; return tag ? { type: CUE_TYPE.SFX_LOOP, tag, blocking: false } : null; }

    if (cmd === 'cg' && rawInner) {
        if (/^(off|hide|close|none|clear|exit|关闭|退出|结束|收起)$/i.test(rawInner)) {
            return { type: CUE_TYPE.CG, action: 'close', chars: [], desc: '', blocking: false };
        }
        let transition = 'fade';
        const rawTrans = (named.transition || named.trans || '').toLowerCase();
        if (rawTrans) {
            if (/^(flash|white|闪白)$/.test(rawTrans)) transition = 'flash';
            else if (/^(black|dark|黑场)$/.test(rawTrans)) transition = 'black';
        }
        const splitChars = (s) => String(s || '').split(/[\/、]/).map(x => x.trim()).filter(Boolean);
        if (named.desc || named.chars) {
            const chars = named.chars ? splitChars(named.chars) : (args[0] ? splitChars(args[0]) : []);
            const desc = named.desc || args.slice(named.chars ? 0 : 1).join(', ').trim() || rawInner;
            return { type: CUE_TYPE.CG, chars, desc, transition, blocking: false };
        }
        const parts = [...args];
        if (parts.length > 1) {
            const tail = parts[parts.length - 1].toLowerCase();
            if (/^(flash|white|闪白|black|dark|黑场|fade|soft|crossfade|淡入)$/.test(tail)) {
                if (/^(flash|white|闪白)$/.test(tail)) transition = 'flash';
                else if (/^(black|dark|黑场)$/.test(tail)) transition = 'black';
                parts.pop();
            }
        }
        const isLikelyCharName = (seg) => {
            const s = String(seg || '').trim();
            if (!s || s.length > 20) return false;
            if (/[，。！？；：""''（）()【】\[\]……]/.test(s)) return false;
            if (/(?:的|在|着|了|时|中|下|上|里|背景|画面|场景|特写|视角|光线|月光|星空|阳光|夕阳|黄昏|夜晚|少女|少年|女孩|男孩|手持|靠在|日系|视觉小说|CG)/i.test(s)) return false;
            return true;
        };
        const chars = [];
        let descStart = 0;
        if (parts.length >= 2) {
            while (descStart < parts.length - 1 && isLikelyCharName(parts[descStart])) {
                chars.push(...splitChars(parts[descStart]));
                descStart++;
            }
        }
        const desc = parts.slice(descStart).join(', ').trim() || rawInner;
        return { type: CUE_TYPE.CG, chars, desc, transition, blocking: false };
    }
    if (cmd === 'costume') {
        const speaker = named.speaker || named.char || args[0];
        if (!speaker) return null;
        const folder = named.folder ?? named.costume ?? args[1] ?? '';
        return { type: CUE_TYPE.COSTUME, speaker, folder, blocking: false };
    }

    if (cmd === 'expr') {
        const speaker = named.speaker || named.char || args[0];
        const expr = named.expr || named.expression || args[1];
        if (!speaker || !expr) return null;
        return { type: CUE_TYPE.EXPRESSION, speaker, expression: expr.toLowerCase(), blocking: false };
    }

    if (cmd === 'show') {
        const speaker = named.speaker || named.char || args[0];
        if (!speaker) return null;
        let expression = (named.expr || named.expression || '').toLowerCase() || null;
        let position = normalizeStagePosition(named.pos || named.position) || null;
        let distance = normalizeStageDistance(named.dist || named.distance) || null;
        let transition = normalizeEntranceTransition(named.transition || named.trans) || 'fade';
        let silhouette = parseBooleanLike(named.silhouette);
        let frame = normalizeFramePreset(named.frame) || null;
        const extras = (named.speaker || named.char) ? args : args.slice(1);
        for (const extra of extras) {
            const pos = normalizeStagePosition(extra);
            const dist = normalizeStageDistance(extra);
            const trans = normalizeEntranceTransition(extra);
            const frm = (!pos && !dist && !trans && /^(full|body|全身|全画幅|bust|half|upper|waist|chest|torso|半身|胸像|上半身|face|head|面部|脸部|大头|legs|leg|lower|feet|foot|腿|腿部|下半身|足部)$/i.test(String(extra).trim()))
                ? normalizeFramePreset(extra)
                : null;
            if (/^(silhouette|mystery|剪影|神秘)$/i.test(extra)) silhouette = true;
            else if (pos && !position) position = pos;
            else if (dist && !distance) distance = dist;
            else if (trans) transition = trans;
            else if (frm && !frame) frame = frm;
            else if (extra && !expression) expression = extra.toLowerCase();
        }
        return { type: CUE_TYPE.SHOW, speaker, expression, position, distance, frame, transition, silhouette, blocking: false };
    }

    if (cmd === 'move') {
        const speaker = named.speaker || named.char || args[0];
        const rawPos = named.pos || named.position || args[1];
        const position = normalizeStagePosition(rawPos);
        if (!speaker || !position) return null;
        let distance = normalizeStageDistance(named.dist || named.distance) || null;
        let frame = normalizeFramePreset(named.frame) || null;
        const extras = args.slice(named.pos || named.position ? 1 : 2);
        for (const extra of extras) {
            const dist = normalizeStageDistance(extra);
            const frm = normalizeFramePreset(extra);
            if (dist && !distance) distance = dist;
            else if (frm && !frame) frame = frm;
        }
        return { type: CUE_TYPE.MOVE, speaker, position, distance, frame, blocking: false };
    }

    if (cmd === 'frame') {
        const speaker = named.speaker || named.char || args[0];
        if (!speaker) return null;
        const frame = normalizeFramePreset(named.frame || args[1] || 'bust');
        return frame ? { type: CUE_TYPE.FRAME, speaker, frame, blocking: false } : null;
    }

    if (cmd === 'distance') {
        const speaker = named.speaker || named.char || args[0];
        const distance = normalizeStageDistance(named.dist || named.distance || args[1]);
        return (speaker && distance) ? { type: CUE_TYPE.DISTANCE, speaker, distance, blocking: false } : null;
    }

    if (cmd === 'silhouette') {
        const speaker = named.speaker || named.char || args[0];
        const enabled = normalizeSilhouetteState(named.enabled ?? named.state ?? args[1]);
        return (speaker && enabled !== null) ? { type: CUE_TYPE.SILHOUETTE, speaker, enabled, blocking: false } : null;
    }

    if (cmd === 'portrait') {
        const first = named.speaker || named.char || args[0];
        if (!first) return null;
        if (/^(off|hide|none|close|关闭|隐藏|收起)$/i.test(first)) {
            return { type: CUE_TYPE.PORTRAIT, speaker: null, expression: null, silhouette: false, visible: false, blocking: false };
        }
        let expression = (named.expr || named.expression || '').toLowerCase() || null;
        let silhouette = Boolean(parseBooleanLike(named.silhouette));
        const extras = (named.speaker || named.char) ? args : args.slice(1);
        for (const extra of extras) {
            if (/^(silhouette|mystery|剪影|神秘)$/i.test(extra)) silhouette = true;
            else if (extra && !expression) expression = extra.toLowerCase();
        }
        return { type: CUE_TYPE.PORTRAIT, speaker: first, expression, silhouette, visible: true, blocking: false };
    }

    if (cmd === 'pov') {
        const first = (named.speaker || named.char || named.target || args[0] || '').trim();
        if (!first) return null;
        if (POV_RESET_RE.test(first)) {
            return { type: CUE_TYPE.POV, speaker: null, blocking: false };
        }
        if (isOmniscientPov(first)) {
            return { type: CUE_TYPE.POV, speaker: POV_OMNISCIENT, blocking: false };
        }
        return { type: CUE_TYPE.POV, speaker: first, blocking: false };
    }

    if (cmd === 'camera') {
        const cam = parseCameraDirective(rawTokens);
        return cam ? { type: CUE_TYPE.CAMERA, ...cam, blocking: false } : null;
    }
    if (cmd === 'cutscene') {
        const parts = [...args];
        let theme = (named.theme || '').toLowerCase();
        if (theme) {
            theme = /^(white|flashback|dream|light|白幕|白闪|回忆)$/.test(theme) ? 'white' : 'dark';
        } else {
            theme = 'dark';
            if (parts.length > 1) {
                const last = parts[parts.length - 1].toLowerCase();
                if (/^(white|flashback|dream|light|白幕|白闪|回忆)$/.test(last)) { theme = 'white'; parts.pop(); }
                else if (/^(dark|black|night|黑幕|暗幕)$/.test(last)) { theme = 'dark'; parts.pop(); }
            }
        }
        const title = named.title || parts[0] || '';
        const subtitle = named.subtitle || named.sub || parts.slice(named.title ? 0 : 1).join(' · ').trim();
        return title ? { type: CUE_TYPE.CUTSCENE, title, subtitle, theme, blocking: false } : null;
    }

    if (cmd === 'ui') {
        const act = (named.action || args[0] || '').toLowerCase();
        if (/^(show|on|restore|恢复|显示)$/.test(act)) return { type: CUE_TYPE.UI, action: 'show', blocking: false };
        if (/^(hide|off|pure|隐藏)$/.test(act)) return { type: CUE_TYPE.UI, action: 'hide', blocking: false };
        return null;
    }

    if (cmd === 'caption' && rawInner) {
        const parts = [...args];
        let style = (named.style || '').toLowerCase();
        if (style) {
            if (/^(clear|transparent|light|无底|透明)$/.test(style)) style = 'clear';
            else if (/^(dark|black|solid|黑底|黑幕)$/.test(style)) style = 'dark';
            else style = 'dim';
        } else {
            style = 'dim';
            if (parts.length > 1) {
                const last = parts[parts.length - 1].toLowerCase();
                if (/^(clear|transparent|light|无底|透明)$/.test(last)) { style = 'clear'; parts.pop(); }
                else if (/^(dark|black|solid|黑底|黑幕)$/.test(last)) { style = 'dark'; parts.pop(); }
                else if (/^(dim|blur|半透明)$/.test(last)) { style = 'dim'; parts.pop(); }
            }
        }
        const text = (named.text || parts.join('，')).trim();
        return text ? { type: CUE_TYPE.CAPTION, text, style, blocking: false } : null;
    }

    if (cmd === 'title') {
        const title = (named.title || args[0] || '').trim();
        const subtitle = (named.subtitle || named.sub || args.slice(named.title ? 0 : 1).join(' · ')).trim();
        return title ? { type: CUE_TYPE.TITLE, title, subtitle, blocking: false } : null;
    }

    if (cmd === 'cinema') {
        const enabled = parseBooleanLike(named.enabled ?? named.state ?? args[0]);
        return enabled !== null ? { type: CUE_TYPE.CINEMA, enabled, blocking: false } : null;
    }

    if (cmd === 'vignette') { const p = normalizeVignettePreset(named.preset || args[0]); return p ? { type: CUE_TYPE.VIGNETTE, preset: p, blocking: false } : null; }
    if (cmd === 'overlay') { const p = normalizeOverlayPreset(named.preset || args[0]); return p ? { type: CUE_TYPE.OVERLAY, preset: p, blocking: false } : null; }
    if (cmd === 'eyelid') { const a = normalizeEyelidAction(named.action || args[0]); return a ? { type: CUE_TYPE.EYELID, action: a, blocking: false } : null; }
    if (cmd === 'speed') { const sp = normalizeSpeedDirective(named.speed || named.rate || args[0]); return sp ? { type: CUE_TYPE.SPEED, ...sp, blocking: false } : null; }
    if (cmd === 'autonext') { const an = parseAutoNextDirective(rawTokens); return an ? { type: CUE_TYPE.AUTONEXT, ...an, blocking: false } : null; }
    if (cmd === 'textstyle') { const st = normalizeTextStylePreset(named.style || named.preset || args[0]); return st ? { type: CUE_TYPE.TEXTSTYLE, style: st, blocking: false } : null; }
    if (cmd === 'bgm_filter') { const p = normalizeBgmFilterPreset(named.preset || named.filter || args[0]); return p ? { type: CUE_TYPE.BGM_FILTER, preset: p, blocking: false } : null; }
    if (cmd === 'bgm_vol' && rawTokens.length > 0) { const p = parseBgmVolDirective(rawTokens); return p ? { type: CUE_TYPE.BGM_VOL, ...p, blocking: false } : null; }
    if (cmd === 'cg_motion') { const mo = normalizeCgMotionPreset(named.motion || named.preset || args[0]); return mo ? { type: CUE_TYPE.CG_MOTION, motion: mo, blocking: false } : null; }

    if (cmd === 'wait') {
        const raw = (named.duration || named.ms || named.time || args[0] || '').toLowerCase();
        if (!raw) return null;
        const ms = raw.endsWith('ms') ? Number(raw.slice(0, -2).trim()) : Number(raw.replace(/s$/, '').trim()) * 1000;
        return (Number.isFinite(ms) && ms > 0)
            ? { type: CUE_TYPE.WAIT, durationMs: Math.max(50, Math.min(10000, Math.round(ms))), blocking: false }
            : null;
    }
    if (cmd === 'shake') { const { intensity, target } = parseShakeDirective(rawTokens); return { type: CUE_TYPE.SHAKE, intensity, target, blocking: false }; }
    if (cmd === 'flash') { const { color, durationMs } = parseFlashDirective(rawTokens); return { type: CUE_TYPE.FLASH, color, durationMs, blocking: false }; }
    if (cmd === 'filter') { const p = normalizeFilterPreset(named.preset || named.filter || args[0]); return p ? { type: CUE_TYPE.FILTER, preset: p, blocking: false } : null; }
    if (cmd === 'weather') {
        const weather = normalizeWeatherPreset(named.type || named.weather || args[0]);
        if (!weather) return null;
        const rawInt = (named.intensity || named.level || args[1] || '').toLowerCase();
        const intensity = /^(light|weak|small|微|轻|弱)$/.test(rawInt) ? 'light' : (/^(heavy|strong|high|强|重|浓)$/.test(rawInt) ? 'heavy' : 'medium');
        return { type: CUE_TYPE.WEATHER, weather, intensity, blocking: false };
    }
    if (cmd === 'anim') {
        const speaker = named.speaker || named.char || args[0];
        const anim = normalizeSpriteAnim(named.anim || named.action || args[1]);
        return (speaker && anim) ? { type: CUE_TYPE.ANIM, speaker, anim, blocking: false } : null;
    }
    if (cmd === 'banner') {
        const title = named.title || args[0];
        if (!title) return null;
        const subtitle = named.subtitle || named.sub || args.slice(named.title ? 0 : 1).join(' · ').trim();
        return { type: CUE_TYPE.BANNER, title, subtitle, blocking: false };
    }
    if (cmd === 'hide') {
        const speaker = named.speaker || named.char || args[0];
        if (!speaker) return null;
        const transition = normalizeEntranceTransition(named.transition || named.trans || args[1]) || 'fade';
        return { type: CUE_TYPE.HIDE, speaker, transition, blocking: false };
    }
    if (cmd === 'thought' && (args.length > 0 || named.text)) {
        if (named.text) return buildDialogueCue(named.speaker || named.char || '', (named.expr || named.expression || '').toLowerCase() || null, named.text, { forceThought: true })[0] || null;
        if (args.length === 1) return buildDialogueCue('', null, args[0], { forceThought: true })[0] || null;
        if (args.length === 2) return buildDialogueCue(args[0], null, args[1], { forceThought: true })[0] || null;
        return buildDialogueCue(args[0], args[1] ? args[1].toLowerCase() : null, args.slice(2).join('，'), { forceThought: true })[0] || null;
    }

    return null;
}
function extractInlineCues(text, { inlineOnly = false } = {}) {
    const str = String(text ?? '');
    const inlineCues = [];
    let clean = '';
    let lastIndex = 0;

    const spans = scanAtDirectiveCalls(str, { allowedNames: _AT_ALL_SET, allowBare: false });
    for (const sp of spans) {
        if (inlineOnly && STANDALONE_ONLY_DIRECTIVES.has(sp.cmd)) continue;
        const parsed = parseDirectiveTag(sp.rawTag);
        if (!parsed) continue;
        clean += str.slice(lastIndex, sp.start);
        inlineCues.push({ offset: clean.length, cue: parsed });
        lastIndex = sp.end;
    }
    clean += str.slice(lastIndex);

    const leadingTrim = clean.length - clean.trimStart().length;
    const trimmed = clean.trim();
    const maxOffset = trimmed.length;
    for (const ic of inlineCues) {
        ic.offset = Math.max(0, Math.min(maxOffset, ic.offset - leadingTrim));
    }
    return { cleanText: trimmed, inlineCues };
}

function buildDialogueCue(speaker, expression, rawText, { forceThought = false } = {}) {
    const raw = String(rawText ?? '').trim();
    const isThought = forceThought || isFullyWrappedInParens(raw);
    const unquoted = stripOuterQuotes(raw);
    const { cleanText, inlineCues } = extractInlineCues(unquoted, { inlineOnly: true });
    if (!cleanText) {
        const res = [];
        if (speaker && expression) {
            res.push({ type: CUE_TYPE.EXPRESSION, speaker, expression: expression.toLowerCase(), blocking: false });
        }
        for (const ic of inlineCues) res.push(ic.cue);
        return res;
    }
    return [{
        type: isThought ? CUE_TYPE.THOUGHT : CUE_TYPE.DIALOGUE,
        speaker,
        expression: expression ? expression.toLowerCase() : null,
        position: null,
        text: cleanText,
        blocking: true,
        inlineCues,
    }];
}

function parseLineToCues(rawLine, state = { lastSpeaker: '' }) {
    const trimmed = String(rawLine ?? '').trim();
    if (!trimmed) return [];

    const standalone = parseDirectiveTag(trimmed);
    if (standalone) return [standalone];
    if (trimmed.startsWith('@')) {
        const multi = extractInlineCues(trimmed);
        if (!multi.cleanText && multi.inlineCues.length > 0) {
            return multi.inlineCues.map(ic => ic.cue);
        }
    }

    let m;
    if ((m = RE_DLG_NAME_EXPR.exec(trimmed)) && isValidDialogueSpeaker(m[1], m[3], { hasExpr: true })) {
        state.lastSpeaker = m[1].trim();
        return buildDialogueCue(state.lastSpeaker, m[2].trim().toLowerCase(), m[3].trim());
    }
    if ((m = RE_DLG_STICKY_EXPR.exec(trimmed)) && state.lastSpeaker) {
        return buildDialogueCue(state.lastSpeaker, m[1].trim().toLowerCase(), m[2].trim());
    }
    if ((m = RE_DLG_NAME_ONLY.exec(trimmed)) && isValidDialogueSpeaker(m[1], m[2], { hasExpr: false })) {
        state.lastSpeaker = m[1].trim();
        return buildDialogueCue(state.lastSpeaker, null, m[2].trim());
    }
    if (state.lastSpeaker && RE_DLG_STICKY_QUOTE.test(trimmed)) {
        return buildDialogueCue(state.lastSpeaker, null, trimmed);
    }

    if (isFullyWrappedInParens(trimmed)) {
        const { cleanText, inlineCues } = extractInlineCues(stripOuterQuotes(trimmed), { inlineOnly: true });
        if (!cleanText && inlineCues.length > 0) return inlineCues.map(ic => ic.cue);
        return [{
            type: CUE_TYPE.THOUGHT,
            speaker: '',
            expression: null,
            position: null,
            text: cleanText,
            blocking: true,
            inlineCues,
        }];
    }
    const { cleanText: narText, inlineCues: narInline } = extractInlineCues(trimmed, { inlineOnly: true });
    if (!narText && narInline.length > 0) return narInline.map(ic => ic.cue);
    return [{ type: CUE_TYPE.NARRATION, speaker: '', text: narText, blocking: true, inlineCues: narInline }];
}

function detectUnclosedDialogueQuote(trimmed) {
    if (!trimmed) return null;
    const mExpr = RE_DLG_NAME_EXPR.exec(trimmed);
    const mOnly = RE_DLG_NAME_ONLY.exec(trimmed);
    const isDlgOpener = Boolean(mExpr && isValidDialogueSpeaker(mExpr[1], mExpr[3], { hasExpr: true }))
        || RE_DLG_STICKY_EXPR.test(trimmed)
        || Boolean(mOnly && isValidDialogueSpeaker(mOnly[1], mOnly[2], { hasExpr: false }))
        || /^[「『“"]/.test(trimmed);
    if (!isDlgOpener) return null;
    for (const [open, close] of [['「', '」'], ['『', '』'], ['“', '”']]) {
        const oIdx = trimmed.lastIndexOf(open);
        const cIdx = trimmed.lastIndexOf(close);
        if (oIdx !== -1 && oIdx > cIdx) return close;
    }
    const doubleQuotes = (trimmed.match(/(?<!\\)"/g) || []).length;
    if (doubleQuotes % 2 === 1) return '"';
    return null;
}

function coalesceLogicalLines(rawLines, isComplete = true) {
    const logical = [];
    let buf = null;
    let closeChar = null;
    let bufLineCount = 0;
    for (const rawLine of rawLines) {
        const trimmed = String(rawLine ?? '').trim();
        if (buf !== null) {
            const startsNewRecord = Boolean(parseSingleAtDirective(trimmed)) || trimmed.startsWith('@') || RE_DLG_NAME_EXPR.test(trimmed);
            if (startsNewRecord || bufLineCount >= 16) {
                logical.push(buf);
                buf = null;
                closeChar = null;
                bufLineCount = 0;
            } else {
                buf += '\n' + rawLine;
                bufLineCount++;
                if (rawLine.includes(closeChar)) {
                    logical.push(buf);
                    buf = null;
                    closeChar = null;
                    bufLineCount = 0;
                }
                continue;
            }
        }
        const unclosed = detectUnclosedDialogueQuote(trimmed);
        if (unclosed) {
            buf = rawLine;
            closeChar = unclosed;
            bufLineCount = 1;
        } else {
            logical.push(rawLine);
        }
    }
    if (buf !== null && isComplete) logical.push(buf);
    return logical;
}
function createLogicalLineCoalescer() {
    let buf = null;
    let closeChar = null;
    let bufLineCount = 0;

    return {
        pushRawLine(rawLine, out) {
            const trimmed = String(rawLine ?? '').trim();
            if (buf !== null) {
                const startsNewRecord = Boolean(parseSingleAtDirective(trimmed)) || trimmed.startsWith('@') || RE_DLG_NAME_EXPR.test(trimmed);
                if (startsNewRecord || bufLineCount >= 16) {
                    out.push(buf);
                    buf = null;
                    closeChar = null;
                    bufLineCount = 0;
                } else {
                    buf += '\n' + rawLine;
                    bufLineCount++;
                    if (rawLine.includes(closeChar)) {
                        out.push(buf);
                        buf = null;
                        closeChar = null;
                        bufLineCount = 0;
                    }
                    return;
                }
            }
            const unclosed = detectUnclosedDialogueQuote(trimmed);
            if (unclosed) {
                buf = rawLine;
                closeChar = unclosed;
                bufLineCount = 1;
            } else {
                out.push(rawLine);
            }
        },
        flush(out) {
            if (buf !== null) {
                out.push(buf);
                buf = null;
                closeChar = null;
                bufLineCount = 0;
            }
        },
    };
}

export function parseGalDataCues(rawContent, options = null) {
    let content = String(rawContent ?? '');
    if (options && (options.preSanitizePatterns?.length || options.statusDrawerPatterns?.length)) {
        content = preSanitizeText(content, options).cleanText;
    }
    const rawLines = content.replace(/\r\n/g, '\n').split('\n');
    const lines = coalesceLogicalLines(rawLines, true);
    const state = { lastSpeaker: '' };
    const cues = [];
    for (const rawLine of lines) cues.push(...parseLineToCues(rawLine, state));
    let cgSlot = 0;
    cues.forEach((cue, idx) => {
        cue.index = idx;
        if (cue?.type === CUE_TYPE.CG && cue.action !== 'close') cue.slotIndex = cgSlot++;
    });
    return cues;
}

export function parseScriptWithErrors(rawText, options = {}) {
    const text = String(rawText ?? '');
    if (!text.trim()) {
        return { cues: [], cleanText: '', statusBlocks: [], hasGalData: false, errors: [] };
    }

    const hasGalData = extractGalDataBlock(text).found;
    const { cleanText, statusBlocks } = preSanitizeText(text, options);
    if (!cleanText.trim()) {
        return { cues: [], cleanText, statusBlocks, hasGalData, errors: [] };
    }

    const seedPrefix = options.seedPrefix ?? String(options.messageId ?? 'script');
    const customDirectives = Array.isArray(options.customDirectives) ? options.customDirectives : [];
    const preprocessedText = cleanText
        .split('\n')
        .map((line, idx) => {
            const lineSeed = `${seedPrefix}:L${idx}`;
            const expanded = expandCustomDirectives(line, customDirectives, lineSeed);
            return resolveInlineRollDirectives(resolveRandDirectives(expanded, lineSeed), lineSeed);
        })
        .join('\n');

    const errors = [];
    const seenErr = new Set();
    const recordErr = (rawCmd, reason, lineNo) => {
        const cleanRaw = String(rawCmd || '').trim();
        const key = `${lineNo}:${cleanRaw}:${reason}`;
        if (seenErr.has(key)) return;
        seenErr.add(key);
        errors.push({ raw: cleanRaw, reason, line: lineNo });
    };

    const validateAtSpan = (sp, lineNo) => {
        if (!sp) return;
        if (!_AT_ALL_SET.has(sp.cmd)) {
            recordErr(sp.rawTag, `未知指令 @${sp.cmd}`, lineNo);
            return;
        }
        if (!parseDirectiveTag(sp.rawTag)) {
            const rawInner = String(sp.rawInner ?? '').trim();
            recordErr(sp.rawTag, `@${sp.cmd} 参数无效：${rawInner || '空'}`, lineNo);
        }
    };

    if (hasGalData) {
        const rawLines = preprocessedText.split('\n');
        for (let idx = 0; idx < rawLines.length; idx++) {
            const trimmed = rawLines[idx].trim();
            if (!trimmed || !trimmed.startsWith('@')) continue;
            const spans = scanAtDirectiveCalls(trimmed, { allowedNames: null, allowBare: true });
            if (spans.length === 0) continue;
            let rest = '', last = 0;
            for (const sp of spans) { rest += trimmed.slice(last, sp.start); last = sp.end; }
            rest += trimmed.slice(last);
            if (!rest.trim()) {
                for (const sp of spans) validateAtSpan(sp, idx + 1);
            }
        }
    }

    const rawLines = preprocessedText.split('\n');
    const lines = coalesceLogicalLines(rawLines, true);
    const state = { lastSpeaker: options.defaultSpeaker || '' };
    const cues = [];
    for (const rawLine of lines) cues.push(...parseLineToCues(rawLine, state));
    let cgSlot = 0;
    cues.forEach((cue, idx) => {
        cue.index = idx;
        if (cue?.type === CUE_TYPE.CG && cue.action !== 'close') cue.slotIndex = cgSlot++;
    });

    return { cues, cleanText, statusBlocks, hasGalData, errors };
}

export function parseScript(rawText, options = {}) {
    const { cues, cleanText, statusBlocks, hasGalData } = parseScriptWithErrors(rawText, options);
    return { cues, cleanText, statusBlocks, hasGalData };
}

export class StreamingCueScanner {
    constructor(options = {}) {
        this.options = {
            preSanitizePatterns: options.preSanitizePatterns || [],
            statusDrawerPatterns: options.statusDrawerPatterns || [],
            customDirectives: options.customDirectives || [],
            seedPrefix: options.seedPrefix || 'stream',
        };
        this.reset();
    }

    configure(options = {}) {
        this.options = {
            preSanitizePatterns: options.preSanitizePatterns || [],
            statusDrawerPatterns: options.statusDrawerPatterns || [],
            customDirectives: options.customDirectives || [],
            seedPrefix: options.seedPrefix || 'stream',
        };
    }

    reset() {
        this.processedLines = 0;
        this.emittedCount = 0;
        this.cgSlot = 0;
        this.closed = false;
        this.state = { lastSpeaker: '' };
        this.coalescer = createLogicalLineCoalescer();
    }

    feed(fullText) {
        const extracted = extractGalDataBlock(fullText);
        if (!extracted.found) {
            return { inGalData: false, newCues: [], closed: false };
        }

        let content = extracted.content;
        if (this.options.preSanitizePatterns?.length || this.options.statusDrawerPatterns?.length) {
            content = preSanitizeText(content, this.options).cleanText;
        }

        const rawLines = content.split('\n');
        const safeLineCount = extracted.closed ? rawLines.length : Math.max(0, rawLines.length - 1);
        const logicalLines = [];
        for (let i = this.processedLines; i < safeLineCount; i++) {
            const lineSeed = `${this.options.seedPrefix || 'stream'}:L${i}`;
            const expanded = expandCustomDirectives(rawLines[i], this.options.customDirectives || [], lineSeed);
            const resolved = resolveInlineRollDirectives(resolveRandDirectives(expanded, lineSeed), lineSeed);
            for (const subLine of resolved.split('\n')) {
                this.coalescer.pushRawLine(subLine, logicalLines);
            }
        }
        this.processedLines = Math.max(this.processedLines, safeLineCount);
        if (extracted.closed) {
            this.coalescer.flush(logicalLines);
            this.closed = true;
        }

        const newCues = [];
        for (const line of logicalLines) {
            const parsed = parseLineToCues(line, this.state);
            for (const cue of parsed) {
                cue.index = this.emittedCount++;
                if (cue?.type === CUE_TYPE.CG && cue.action !== 'close') cue.slotIndex = this.cgSlot++;
                newCues.push(cue);
            }
        }

        return {
            inGalData: true,
            newCues,
            closed: extracted.closed,
        };
    }
}