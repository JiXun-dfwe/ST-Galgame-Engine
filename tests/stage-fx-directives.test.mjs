import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_DIRECTIVES, CUE_TYPE, AUTO_RESET_DIRECTIVES, getAutoResetMeta } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import { createEmptySnapshot, applySingleCueToSnapshot } from '../core/state-snapshot.js';

describe('core/stage-fx directives (@spotlight, @bg_blur, @speedlines, @parallax)', () => {
    it('registers all 4 stage-fx directives with defaultEnabled=false and AUTO_RESET support', () => {
        for (const k of ['spotlight', 'bg_blur', 'speedlines', 'parallax']) {
            assert.equal(DEFAULT_ENABLED_DIRECTIVES[k], false, `expected ${k} defaultEnabled=false`);
            assert.equal(AUTO_RESET_DIRECTIVES.has(k), true, `expected ${k} in AUTO_RESET_DIRECTIVES`);
        }
    });

    it('parses @spotlight, @bg_blur, @speedlines, and @parallax with lines=N cleanly', () => {
        const script = `<vn_script>
@spotlight(Alice, dramatic, lines=2)
@bg_blur(medium, lines=3)
@speedlines(rush, lines=1)
@parallax(subtle)
Alice：测试演出。
@spotlight(off)
@bg_blur(off)
@speedlines(off)
@parallax(off)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0, JSON.stringify(errors));

        assert.equal(cues[0].type, CUE_TYPE.SPOTLIGHT);
        assert.equal(cues[0].speaker, 'Alice');
        assert.equal(cues[0].mode, 'dramatic');
        assert.equal(cues[0].lines, 2);
        assert.equal(getAutoResetMeta(cues[0]).resetCue.speaker, 'off');

        assert.equal(cues[1].type, CUE_TYPE.BG_BLUR);
        assert.equal(cues[1].strength, 8);
        assert.equal(cues[1].lines, 3);
        assert.equal(getAutoResetMeta(cues[1]).resetCue.strength, 0);

        assert.equal(cues[2].type, CUE_TYPE.SPEEDLINES);
        assert.equal(cues[2].style, 'rush');
        assert.equal(cues[2].lines, 1);
        assert.equal(getAutoResetMeta(cues[2]).resetCue.style, 'off');

        assert.equal(cues[3].type, CUE_TYPE.PARALLAX);
        assert.equal(cues[3].strength, 0.6);
        assert.equal(getAutoResetMeta(cues[3]).resetCue.strength, 0);

        assert.equal(getAutoResetMeta(cues[5]).isReset, true);
        assert.equal(getAutoResetMeta(cues[6]).isReset, true);
        assert.equal(getAutoResetMeta(cues[7]).isReset, true);
        assert.equal(getAutoResetMeta(cues[8]).isReset, true);
    });

    it('tracks and resets @spotlight, @bg_blur, @speedlines, and @parallax in stage snapshots', () => {
        const snap = createEmptySnapshot();
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.SPOTLIGHT, speaker: 'Alice', mode: 'dramatic' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.BG_BLUR, strength: 8 });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.SPEEDLINES, style: 'focus' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.PARALLAX, strength: 1 });
        assert.deepEqual(snap.spotlight, { speaker: 'Alice', mode: 'dramatic' });
        assert.equal(snap.bgBlur, 8);
        assert.equal(snap.speedlines, 'focus');
        assert.equal(snap.parallax, 1);

        applySingleCueToSnapshot(snap, { type: CUE_TYPE.SPOTLIGHT, speaker: 'off', mode: 'off' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.BG_BLUR, strength: 0 });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.SPEEDLINES, style: 'off' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.PARALLAX, strength: 0 });
        assert.equal(snap.spotlight, null);
        assert.equal(snap.bgBlur, 0);
        assert.equal(snap.speedlines, null);
        assert.equal(snap.parallax, 0);
    });
});
