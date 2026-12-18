import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_DIRECTIVES, CUE_TYPE } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import {
    computeTimerChoiceId,
    recordExpiredTimer,
    serializeExpiredTimers,
    getExpiredTimerTarget,
} from '../core/timer-system.js';

describe('core/timer-system', () => {
    it('registers @timer with defaultEnabled=false', () => {
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.timer, false);
    });

    it('parses @timer with explicit and optional timeout target', () => {
        const script = `<vn_script>
@timer(10, 3)
@choice(立刻反击, 往后退, 保持沉默)
@timer(5)
@choice(开门, 不开)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0, JSON.stringify(errors));
        assert.equal(cues[0].type, CUE_TYPE.TIMER);
        assert.equal(cues[0].seconds, 10);
        assert.equal(cues[0].target, 3);
        assert.equal(cues[2].type, CUE_TYPE.TIMER);
        assert.equal(cues[2].seconds, 5);
        assert.equal(cues[2].target, 0);
    });

    it('computes stable choice IDs using anchor or options hash', () => {
        const byAnchor = computeTimerChoiceId({ anchor: 'hallway_ambush', options: [{ label: 'A' }] });
        assert.equal(byAnchor, 'anchor:hallway_ambush');
        const h1 = computeTimerChoiceId({ options: [{ label: '立刻反击' }, { label: '保持沉默' }] });
        const h2 = computeTimerChoiceId({ options: [{ label: '立刻反击' }, { label: '保持沉默' }] });
        const h3 = computeTimerChoiceId({ options: [{ label: '另一组' }, { label: '选项' }] });
        assert.equal(h1, h2);
        assert.notEqual(h1, h3);
    });

    it('records, serializes, and retrieves expired timers permanently', () => {
        const id = computeTimerChoiceId({ anchor: 'roof_jump' });
        let raw = '';
        raw = serializeExpiredTimers(recordExpiredTimer(raw, id, 3));
        assert.equal(getExpiredTimerTarget(raw, id), 3);
        assert.equal(getExpiredTimerTarget(raw, 'anchor:other'), null);
        assert.deepEqual(JSON.parse(raw), { 'anchor:roof_jump': 3 });
    });
});
