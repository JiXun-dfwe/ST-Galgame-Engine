import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    splitMultiTags,
    hasExactTagAlias,
    fuzzyMatchTag,
    getEmotionGroup,
    resolveBestExpressionMatch,
    resolveSpriteWithTagMap,
    getBuiltinTagsForLabel,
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

    it('prefers exact expression match over emotion group (微笑 vs 开心)', () => {
        assert.equal(resolveBestExpressionMatch('微笑', ['开心', '微笑', '平静']), '微笑');
    });

    it('resolveSpriteWithTagMap matches custom tags and falls back to isDefault or 平静', () => {
        const sprites = [
            { label: '开心', path: '/sprites/happy.png' },
            { label: '微笑', path: '/sprites/smile.png' },
            { label: '平静', path: '/sprites/calm.png' },
        ];
        const tagMap = {
            happy: { tags: ['开心', '大笑'] },
            smile: { tags: ['微笑', '轻笑'] },
            calm: { tags: ['平静'], isDefault: true },
        };
        assert.equal(resolveSpriteWithTagMap('微笑', sprites, tagMap)?.sprite.path, '/sprites/smile.png');
        assert.equal(resolveSpriteWithTagMap('大笑', sprites, tagMap)?.sprite.path, '/sprites/happy.png');
        assert.equal(resolveSpriteWithTagMap('凝视', sprites, tagMap)?.sprite.path, '/sprites/calm.png');
        assert.equal(resolveSpriteWithTagMap('凝视', sprites, tagMap)?.isFallback, true);
    });

    it('getBuiltinTagsForLabel exports built-in synonyms for import', () => {
        const tags = getBuiltinTagsForLabel('微笑');
        assert.equal(tags[0], '微笑');
        assert.equal(tags.includes('开心'), true);
    });
});
