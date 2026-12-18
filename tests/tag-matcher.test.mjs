import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    splitMultiTags,
    hasExactTagAlias,
    fuzzyMatchTag,
    getEmotionGroup,
    resolveBestExpressionMatch,
} from '../core/tag-matcher.js';

describe('core/tag-matcher', () => {
    it('splits multi-tags and checks exact aliases', () => {
        assert.deepEqual(splitMultiTags('happy, smile，开心'), ['happy', 'smile', '开心']);
        assert.equal(hasExactTagAlias('rain', 'rain, indoor_rain'), true);
    });

    it('fuzzyMatchTag matches close candidates and rejects unrelated ones', () => {
        const keys = ['school_rooftop', 'night_street', 'library'];
        assert.equal(fuzzyMatchTag('rooftop', keys)?.key, 'school_rooftop');
        assert.equal(fuzzyMatchTag('zzzz_unrelated_xyz', keys, { threshold: 0.6 }), null);
    });

    it('resolves emotion group and best expression match', () => {
        assert.equal(getEmotionGroup('joyful'), 'joy');
        assert.equal(resolveBestExpressionMatch('joyful', ['neutral', 'happy', 'sad']), 'happy');
    });
});
