import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DEFAULT_ENABLED_DIRECTIVES, CUE_TYPE } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import {
    parseLocalKeys,
    hasUnlockedKey,
    normalizePendingLocks,
    registerPendingLock,
    pruneUnlockedLocks,
    serializePendingLocks,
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

    it('syncs pending locks through JSON string format and prunes unlocked entries', () => {
        let raw = '';
        raw = serializePendingLocks(registerPendingLock(raw, { key: '不在场证明', desc: '质问她昨晚到底在哪里', mesId: 2 }));
        raw = serializePendingLocks(registerPendingLock(raw, { key: '千枝实是狼', desc: '', mesId: 5 }));

        assert.deepEqual(JSON.parse(raw), {
            '不在场证明': '质问她昨晚到底在哪里',
            '千枝实是狼': '',
        });

        const parsed = normalizePendingLocks(raw);
        assert.equal(parsed['不在场证明'].desc, '质问她昨晚到底在哪里');
        assert.equal(parsed['千枝实是狼'].desc, '');

        const afterOne = serializePendingLocks(pruneUnlockedLocks(raw, ['不在场证明']));
        assert.deepEqual(JSON.parse(afterOne), { '千枝实是狼': '' });

        const afterAll = serializePendingLocks(pruneUnlockedLocks(afterOne, ['千枝实是狼']));
        assert.equal(afterAll, '');
    });

    it('does not inject pending locks automatically in prompt-injector.js', () => {
        const src = fs.readFileSync(new URL('../core/prompt-injector.js', import.meta.url), 'utf8');
        assert.equal(src.includes('getPendingLocksHint'), false);
        assert.equal(src.includes('pendingLocksHint'), false);
    });
});
