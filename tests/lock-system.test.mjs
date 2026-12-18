import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_DIRECTIVES, CUE_TYPE } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import {
    parseLocalKeys,
    hasUnlockedKey,
    registerPendingLock,
    pruneUnlockedLocks,
    formatPendingLocksHint,
} from '../core/lock-system.js';

describe('core/lock-system', () => {
    it('registers @lock with defaultEnabled=false', () => {
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.lock, false);
    });

    it('parses @lock with optional description cleanly', () => {
        const script = `<vn_script>
@lock(2, 不在场证明, 质问她昨晚到底在哪里)
@lock(3, 千枝实是狼)
@choice(保持沉默, 质问她的不在场证明, 指认她)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0, JSON.stringify(errors));
        assert.equal(cues[0].type, CUE_TYPE.LOCK);
        assert.equal(cues[0].target, 2);
        assert.equal(cues[0].key, '不在场证明');
        assert.equal(cues[0].desc, '质问她昨晚到底在哪里');
        assert.equal(cues[1].type, CUE_TYPE.LOCK);
        assert.equal(cues[1].target, 3);
        assert.equal(cues[1].key, '千枝实是狼');
        assert.equal(cues[1].desc, '');
    });

    it('parses local:keys formats and matches keys exactly', () => {
        assert.deepEqual(parseLocalKeys('["不在场证明","钥匙A"]'), ['不在场证明', '钥匙A']);
        assert.deepEqual(parseLocalKeys('不在场证明, 钥匙A|钥匙B'), ['不在场证明', '钥匙A', '钥匙B']);
        assert.equal(hasUnlockedKey(['不在场证明'], '不在场证明'), true);
        assert.equal(hasUnlockedKey(['不在场证明'], '其他'), false);
    });

    it('registers pending locks, formats AI hint, and prunes unlocked locks', () => {
        let map = {};
        map = registerPendingLock(map, { key: '不在场证明', desc: '质问她昨晚到底在哪里', mesId: 2 });
        map = registerPendingLock(map, { key: '千枝实是狼', desc: '', mesId: 5 });

        const hint = formatPendingLocksHint(map, []);
        assert.ok(hint.includes('不在场证明：质问她昨晚到底在哪里'));
        assert.ok(hint.includes('千枝实是狼'));
        assert.ok(hint.includes('@var(local:keys, assign, 对应钥匙ID)'));

        const pruned = pruneUnlockedLocks(map, ['不在场证明']);
        assert.equal(Object.keys(pruned).length, 1);
        assert.ok(pruned['千枝实是狼']);
        assert.equal(formatPendingLocksHint(pruned, ['千枝实是狼']), '');
    });
});
