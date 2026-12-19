import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_DIRECTIVES, DEFAULT_SETTINGS, CUE_TYPE, AUTO_RESET_DIRECTIVES, getAutoResetMeta, STAGE_WEATHERS, STAGE_OVERLAYS } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import { createEmptySnapshot, applySingleCueToSnapshot } from '../core/state-snapshot.js';

describe('core/stage-fx directives (@spotlight, @bg_blur) & mouseParallax setting', () => {
    it('registers @spotlight and @bg_blur with defaultEnabled=false, without @speedlines or @parallax directive', () => {
        for (const k of ['spotlight', 'bg_blur']) {
            assert.equal(DEFAULT_ENABLED_DIRECTIVES[k], false, `expected ${k} defaultEnabled=false`);
            assert.equal(AUTO_RESET_DIRECTIVES.has(k), true, `expected ${k} in AUTO_RESET_DIRECTIVES`);
        }
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.speedlines, undefined);
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.parallax, undefined);
        assert.equal(DEFAULT_SETTINGS.mouseParallax, false);
        assert.equal(STAGE_WEATHERS.includes('speedlines'), false);
        assert.equal(STAGE_OVERLAYS.includes('speedlines'), false);
    });

    it('parses @spotlight and @bg_blur with lines=N cleanly', () => {
        const script = `<vn_script>
@spotlight(Alice, dramatic, lines=2)
@bg_blur(medium, lines=3)
Alice：测试台词。
@spotlight(off)
@bg_blur(off)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0);

        assert.equal(cues[0].type, CUE_TYPE.SPOTLIGHT);
        assert.equal(cues[0].speaker, 'Alice');
        assert.equal(cues[0].mode, 'dramatic');
        assert.equal(cues[0].lines, 2);

        assert.equal(cues[1].type, CUE_TYPE.BG_BLUR);
        assert.equal(cues[1].strength, 8);
        assert.equal(cues[1].lines, 3);

        assert.equal(getAutoResetMeta(cues[0])?.slotKey, 'spotlight');
        assert.equal(getAutoResetMeta(cues[1])?.slotKey, 'bg_blur');
    });

    it('tracks and resets @spotlight and @bg_blur in stage snapshots', () => {
        const snap = createEmptySnapshot();
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.SPOTLIGHT, speaker: 'Alice', mode: 'dramatic' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.BG_BLUR, strength: 8 });
        assert.deepEqual(snap.spotlight, { speaker: 'Alice', mode: 'dramatic' });
        assert.equal(snap.bgBlur, 8);

        applySingleCueToSnapshot(snap, { type: CUE_TYPE.SPOTLIGHT, speaker: 'off', mode: 'off' });
        applySingleCueToSnapshot(snap, { type: CUE_TYPE.BG_BLUR, strength: 0 });
        assert.equal(snap.spotlight, null);
        assert.equal(snap.bgBlur, 0);
    });
});
