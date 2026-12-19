/**
 * Safe expression evaluator & deterministic dice roller for core flow directives:
 *   @if(expr) / @else / @endif
 *   @show_if(target, expr) / @hide_if(target, expr)
 *   @roll(diceExpr, varPath)
 *
 * Uses a recursive-descent parser with zero eval / new Function.
 */

function _parseListOrString(raw) {
    if (Array.isArray(raw)) return raw.map(x => String(x ?? '').trim());
    const str = String(raw ?? '').trim();
    if (!str) return [];
    if (str.startsWith('[')) {
        try {
            const arr = JSON.parse(str);
            if (Array.isArray(arr)) return arr.map(x => String(x ?? '').trim());
        } catch { /* fallback below */ }
    }
    return null;
}

function _tokenize(expr) {
    const src = String(expr || '');
    const tokens = [];
    let i = 0;
    while (i < src.length) {
        const ch = src[i];
        if (/\s/.test(ch)) { i++; continue; }
        if (ch === '(' || ch === ')') { tokens.push({ t: ch }); i++; continue; }
        const two = src.slice(i, i + 2);
        if (two === '&&' || two === '||' || two === '==' || two === '!=' || two === '>=' || two === '<=') {
            tokens.push({ t: 'op', v: two });
            i += 2;
            continue;
        }
        if (ch === '>' || ch === '<' || ch === '!') {
            tokens.push({ t: 'op', v: ch });
            i++;
            continue;
        }
        if (ch === '"' || ch === "'") {
            const q = ch;
            let s = '';
            i++;
            while (i < src.length && src[i] !== q) {
                if (src[i] === '\\' && i + 1 < src.length) { s += src[i + 1]; i += 2; continue; }
                s += src[i++];
            }
            if (i < src.length) i++;
            tokens.push({ t: 'str', v: s });
            continue;
        }
        // Numbers (including negative only when not preceded by value token)
        if (/[0-9]/.test(ch) || (ch === '-' && /[0-9]/.test(src[i + 1] || '') && (!tokens.length || tokens[tokens.length - 1].t === 'op' || tokens[tokens.length - 1].t === '('))) {
            let num = ch;
            i++;
            while (i < src.length && /[0-9.]/.test(src[i])) num += src[i++];
            tokens.push({ t: 'num', v: Number(num) });
            continue;
        }
        // Identifiers / variable paths (supports unicode, :, ., -, _)
        let id = '';
        while (i < src.length && !/[\s()&|=!<>]/.test(src[i])) {
            id += src[i++];
        }
        if (id) {
            const low = id.toLowerCase();
            if (low === 'and') tokens.push({ t: 'op', v: '&&' });
            else if (low === 'or') tokens.push({ t: 'op', v: '||' });
            else if (low === 'not') tokens.push({ t: 'op', v: '!' });
            else if (low === 'contains' || low === 'includes') tokens.push({ t: 'op', v: 'contains' });
            else if (low === 'true') tokens.push({ t: 'lit', v: true });
            else if (low === 'false') tokens.push({ t: 'lit', v: false });
            else if (low === 'null') tokens.push({ t: 'lit', v: null });
            else if (low === 'undefined') tokens.push({ t: 'lit', v: undefined });
            else tokens.push({ t: 'id', v: id });
        }
    }
    return tokens;
}

function _toBool(v) {
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'string') {
        const s = v.trim();
        if (!s || s === '0' || s.toLowerCase() === 'false' || s === '[]' || s === '{}') return false;
        return true;
    }
    return Boolean(v);
}

function _compareValues(a, op, b) {
    if (op === 'contains') {
        const target = String(b ?? '').trim();
        if (!target) return false;
        const arr = _parseListOrString(a);
        if (arr) return arr.includes(target);
        return String(a ?? '').includes(target);
    }
    const na = Number(a);
    const nb = Number(b);
    const bothNum = a !== '' && b !== '' && a !== null && b !== null && !Number.isNaN(na) && !Number.isNaN(nb);
    if (op === '==') return bothNum ? na === nb : String(a ?? '') === String(b ?? '');
    if (op === '!=') return bothNum ? na !== nb : String(a ?? '') !== String(b ?? '');
    if (op === '>') return bothNum ? na > nb : String(a ?? '') > String(b ?? '');
    if (op === '>=') return bothNum ? na >= nb : String(a ?? '') >= String(b ?? '');
    if (op === '<') return bothNum ? na < nb : String(a ?? '') < String(b ?? '');
    if (op === '<=') return bothNum ? na <= nb : String(a ?? '') <= String(b ?? '');
    return false;
}

export function evaluateCondition(expr, resolveVar = () => undefined) {
    const tokens = _tokenize(expr);
    if (!tokens.length) return false;
    let pos = 0;

    const peek = () => tokens[pos];
    const eat = () => tokens[pos++];

    function parseOr() {
        let left = parseAnd();
        while (peek()?.t === 'op' && peek().v === '||') {
            eat();
            const right = parseAnd();
            left = _toBool(left) || _toBool(right);
        }
        return left;
    }

    function parseAnd() {
        let left = parseNot();
        while (peek()?.t === 'op' && peek().v === '&&') {
            eat();
            const right = parseNot();
            left = _toBool(left) && _toBool(right);
        }
        return left;
    }

    function parseNot() {
        if (peek()?.t === 'op' && peek().v === '!') {
            eat();
            return !_toBool(parseNot());
        }
        return parseCompare();
    }

    function parseCompare() {
        const left = parsePrimary();
        const opTok = peek();
        if (opTok?.t === 'op' && ['==', '!=', '>', '>=', '<', '<=', 'contains'].includes(opTok.v)) {
            eat();
            const nextTok = peek();
            let right;
            if (nextTok?.t === 'id' && (opTok.v === 'contains' || opTok.v === '==' || opTok.v === '!=')) {
                eat();
                let resolved;
                try { resolved = resolveVar(nextTok.v); } catch { resolved = undefined; }
                right = resolved !== undefined ? resolved : nextTok.v;
            } else {
                right = parsePrimary();
            }
            return _compareValues(left, opTok.v, right);
        }
        return left;
    }

    function parsePrimary() {
        const tok = peek();
        if (!tok) return undefined;
        if (tok.t === '(') {
            eat();
            const val = parseOr();
            if (peek()?.t === ')') eat();
            return val;
        }
        if (tok.t === 'num' || tok.t === 'str' || tok.t === 'lit') {
            eat();
            return tok.v;
        }
        if (tok.t === 'id') {
            eat();
            try { return resolveVar(tok.v); } catch { return undefined; }
        }
        eat();
        return undefined;
    }

    return _toBool(parseOr());
}

export function applyChoiceVisibilityToOverlay(overlayEl, rules = [], resolveVar = () => undefined) {
    if (!overlayEl || !Array.isArray(rules) || !rules.length) return;
    const buttons = Array.from(overlayEl.querySelectorAll('.stge-choice-btn'));
    if (!buttons.length) return;
    for (const rule of rules) {
        const idx = Math.max(0, Math.min(buttons.length - 1, (Math.floor(Number(rule?.target) || 1)) - 1));
        const btn = buttons[idx];
        if (!btn) continue;
        const matched = evaluateCondition(rule.expr, resolveVar);
        const shouldHide = rule.mode === 'show' ? !matched : matched;
        if (shouldHide) {
            btn.hidden = true;
            btn.disabled = true;
            btn.style.display = 'none';
            btn.classList.add('is-cond-hidden');
        }
    }
}

export function rollDiceExpression(expr, rng = Math.random) {
    const raw = String(expr || '1d100').trim().replace(/\s+/g, '');
    const m = raw.match(/^(\d*)[dD](\d+)([+-]\d+)?$/);
    if (!m) {
        const fallbackMax = Math.max(1, Number(raw) || 100);
        const val = Math.floor(rng() * fallbackMax) + 1;
        return { expr: `1d${fallbackMax}`, count: 1, sides: fallbackMax, modifier: 0, rolls: [val], total: val };
    }
    const count = Math.max(1, Math.min(100, Number(m[1] || 1) || 1));
    const sides = Math.max(1, Math.min(10000, Number(m[2]) || 6));
    const modifier = m[3] ? Number(m[3]) : 0;
    const rolls = [];
    let sum = 0;
    for (let i = 0; i < count; i++) {
        const r = Math.floor(rng() * sides) + 1;
        rolls.push(r);
        sum += r;
    }
    return {
        expr: `${count}d${sides}${modifier ? (modifier > 0 ? '+' + modifier : modifier) : ''}`,
        count,
        sides,
        modifier,
        rolls,
        total: sum + modifier,
    };
}

export function applyRuntimeVarMutation(runtimeMap, cue, resolveBase = () => undefined) {
    if (!runtimeMap || !cue) return undefined;
    const cleanPath = String(cue.path || '').trim();
    if (!cleanPath || /^(local|global):/i.test(cleanPath)) return undefined;
    const op = String(cue.op || 'add').trim().toLowerCase();
    const cleanKey = String(cue.key || '').trim();
    const value = cue.value;
    const prev = runtimeMap.has(cleanPath) ? runtimeMap.get(cleanPath) : resolveBase(cleanPath);
    let next;
    if (op === 'remove') {
        if (value === undefined) next = undefined;
        else if (Array.isArray(prev)) next = prev.filter((item) => item !== value);
        else if (prev && typeof prev === 'object') { next = { ...prev }; delete next[String(value)]; }
        else next = undefined;
    } else if (op === 'assign' || op === 'insert') {
        if (cleanKey) {
            const baseObj = (prev && typeof prev === 'object' && !Array.isArray(prev)) ? { ...prev } : {};
            baseObj[cleanKey] = value; next = baseObj;
        } else if (Array.isArray(prev)) next = [...prev, value];
        else if (prev && typeof prev === 'object' && value && typeof value === 'object' && !Array.isArray(value)) next = { ...prev, ...value };
        else next = value;
    } else if (op === 'set') {
        next = value;
    } else {
        const numPrev = (typeof prev === 'number' && Number.isFinite(prev)) ? prev : (Number(prev) || 0);
        next = numPrev + (Number(value) || 0);
    }
    runtimeMap.set(cleanPath, next);
    return next;
}
