import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_DIRECTIVES, CUE_TYPE } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import { evaluateCondition, rollDiceExpression, applyRuntimeVarMutation } from '../core/condition-eval.js';

describe('core/condition-eval & core flow primitives', () => {
    it('registers @if, @else, @endif, @show_if, @hide_if, @roll with defaultEnabled=false', () => {
        for (const k of ['if', 'else', 'endif', 'show_if', 'hide_if', 'roll']) {
            assert.equal(DEFAULT_ENABLED_DIRECTIVES[k], false, `expected ${k} defaultEnabled=false`);
        }
    });

    it('parses @if/@else/@endif, @show_if/@hide_if, and @roll cleanly', () => {
        const script = `<vn_script>
@roll(2d6+3, local:dice)
@if(local:dice >= 10)
Alice：运气不错。
@else
Alice：这下糟了。
@endif
@show_if(2, local:keys contains 不在场证明)
@hide_if(3, 好感度 < 20)
@choice(继续, 质问, 靠近)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0, JSON.stringify(errors));
        assert.equal(cues[0].type, CUE_TYPE.ROLL);
        assert.equal(cues[0].expr, '2d6+3');
        assert.equal(cues[0].varPath, 'local:dice');
        assert.equal(cues[1].type, CUE_TYPE.IF);
        assert.equal(cues[3].type, CUE_TYPE.ELSE);
        assert.equal(cues[5].type, CUE_TYPE.ENDIF);
        assert.equal(cues[6].type, CUE_TYPE.SHOW_IF);
        assert.equal(cues[6].target, 2);
        assert.equal(cues[7].type, CUE_TYPE.HIDE_IF);
        assert.equal(cues[7].target, 3);
    });

    it('evaluates numeric, string, contains, boolean, and parenthesized expressions safely', () => {
        const vars = {
            '好感度': 72,
            'local:keys': '["不在场证明","天台钥匙"]',
            'local:flag': true,
            'local:empty': '',
        };
        const resolve = (k) => vars[k];
        assert.equal(evaluateCondition('好感度 >= 60', resolve), true);
        assert.equal(evaluateCondition('好感度 < 50', resolve), false);
        assert.equal(evaluateCondition('local:keys contains 不在场证明', resolve), true);
        assert.equal(evaluateCondition('local:keys contains 其他', resolve), false);
        assert.equal(evaluateCondition('!(local:keys contains 其他) && 好感度 > 70', resolve), true);
        assert.equal(evaluateCondition('(好感度 < 10 || local:flag) && !local:empty', resolve), true);
        assert.equal(evaluateCondition('local:empty', resolve), false);
        assert.equal(evaluateCondition('$pipe == happy', (k) => k === '$pipe' ? 'happy' : undefined), true);
    });

    it('expands inline 1-arg @roll inside @if while keeping 2-arg @roll as a statement with once=false', () => {
        const script = `<vn_script>
@if(@roll(1d100) > 0)
Alice：触发了。
@endif
@roll(1d100, local:rare_roll, once=false)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script, { seedPrefix: 'test_seed' });
        assert.equal(errors.length, 0, JSON.stringify(errors));
        assert.equal(cues[0].type, CUE_TYPE.IF);
        assert.match(cues[0].expr, /^\d+\s*>\s*0$/);
        assert.equal(evaluateCondition(cues[0].expr), true);
        assert.equal(cues[3].type, CUE_TYPE.ROLL);
        assert.equal(cues[3].varPath, 'local:rare_roll');
        assert.equal(cues[3].once, false);
    });

    it('keeps inline @roll deterministic when once=true (default)', () => {
        const s = '<vn_script>\n@if(@roll(1d1000) == 1)\n@endif\n</vn_script>';
        const a = parseScriptWithErrors(s, { seedPrefix: 'same_floor' }).cues[0].expr;
        const b = parseScriptWithErrors(s, { seedPrefix: 'same_floor' }).cues[0].expr;
        assert.equal(a, b);
    });

    it('rolls deterministic dice expressions accurately', () => {
        const seq = [0.0, 0.99];
        let idx = 0;
        const rng = () => seq[idx++ % seq.length];
        const res = rollDiceExpression('2d6+3', rng);
        assert.equal(res.expr, '2d6+3');
        assert.deepEqual(res.rolls, [1, 6]);
        assert.equal(res.total, 10);
        const d100 = rollDiceExpression('d100', () => 0.5);
        assert.equal(d100.total, 51);
    });

    it('replays in-floor @var mutations causally without leaking later floor state backward', () => {
        const prevFloor = { '拿到剑': false, hp: 100 };
        const runtimeMap = new Map();
        const resolve = (k) => runtimeMap.has(k) ? runtimeMap.get(k) : prevFloor[k];

        assert.equal(evaluateCondition('拿到剑 == true', resolve), false);
        assert.equal(evaluateCondition('hp == 100', resolve), true);

        applyRuntimeVarMutation(runtimeMap, { path: '拿到剑', op: 'assign', value: true }, (k) => prevFloor[k]);
        applyRuntimeVarMutation(runtimeMap, { path: 'hp', op: 'add', value: -30 }, (k) => prevFloor[k]);
        assert.equal(evaluateCondition('拿到剑 == true && hp == 70', resolve), true);

        assert.equal(applyRuntimeVarMutation(runtimeMap, { path: 'local:keys', op: 'assign', value: 'k1' }, () => undefined), undefined);
        assert.equal(runtimeMap.has('local:keys'), false);
    });
});
