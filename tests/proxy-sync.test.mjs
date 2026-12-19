import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStgePatchToSettings } from '../core/proxy-sync.js';

test('core/proxy-sync', async (t) => {
    await t.test('merges bgMappings, deduplicated audioPools, customDirectives, and toggles into global scope', () => {
        const settings = {
            bgMappings: { classroom: '/old/classroom.jpg' },
            audioPools: { bgm: { daily: ['/a.mp3'] }, amb: {}, sfx: {} },
            customDirectives: [{ name: 'old_fx', template: '@shake(light)' }],
            enabledDirectives: {},
        };
        const res = applyStgePatchToSettings(settings, {
            scope: 'global',
            bgMappings: { rooftop: '/api/plugins/stge-proxy/picture/safebooru/favorite/1' },
            audioPools: { bgm: { daily: ['/a.mp3', '/b.mp3'] }, sfx: { chime: '/c.mp3' } },
            customDirectives: [{ name: 'old_fx', template: '@shake(heavy)' }, { name: 'new_fx', template: '@flash(white)' }],
            enabledDirectives: { spotlight: true },
        });
        assert.equal(res.changed, true);
        assert.equal(res.bgAdded, 1);
        assert.equal(res.audioAdded, 2);
        assert.equal(res.directivesUpserted, 2);
        assert.equal(res.togglesUpdated, 1);
        assert.equal(settings.bgMappings.rooftop, '/api/plugins/stge-proxy/picture/safebooru/favorite/1');
        assert.deepEqual(settings.audioPools.bgm.daily, ['/a.mp3', '/b.mp3']);
        assert.deepEqual(settings.audioPools.sfx.chime, ['/c.mp3']);
        assert.equal(settings.customDirectives.length, 2);
        assert.equal(settings.customDirectives[0].template, '@shake(heavy)');
        assert.equal(settings.enabledDirectives.spotlight, true);
    });

    await t.test('writes scoped patches into settings.scopedConfigs without polluting global', () => {
        const settings = { bgMappings: {}, scopedConfigs: {} };
        const res = applyStgePatchToSettings(settings, {
            scope: 'char:Seraphina.png',
            bgMappings: { shrine: '/shrine.jpg' },
            customDirectives: [{ name: 'blush_pop', template: '@expr(shy)' }],
        });
        assert.equal(res.changed, true);
        assert.equal(settings.bgMappings.shrine, undefined);
        assert.equal(settings.scopedConfigs['char:Seraphina.png'].bgMappings.shrine, '/shrine.jpg');
        assert.equal(settings.scopedConfigs['char:Seraphina.png'].customDirectives[0].name, 'blush_pop');
    });

    await t.test('renames and optimizes bgMappings and audioPools keys without losing URLs', () => {
        const settings = {
            bgMappings: { '教室': '/bg/classroom.jpg' },
            audioPools: { bgm: { '日常': ['/bgm/1.mp3'], '日常, daily': ['/bgm/2.mp3'] }, amb: {}, sfx: {} },
        };
        const res = applyStgePatchToSettings(settings, {
            scope: 'global',
            bgRenames: { '教室': '教室, 黄昏教室, classroom, classroom_sunset' },
            audioRenames: { bgm: { '日常': '日常, daily' } },
            promptTemplates: { directorPromptTemplate: 'custom director', thoughtRuleTemplate: 'ignored', audioRuleTemplate: 'ignored', varStateTemplate: 'ignored' },
            customCss: '.stge-dialogue-box { border-radius: 16px; }',
        });
        assert.equal(res.changed, true);
        assert.equal(res.bgRenamed, 1);
        assert.equal(res.audioRenamed, 1);
        assert.equal(res.templatesUpdated, 1);
        assert.equal(settings.bgMappings['教室'], undefined);
        assert.equal(settings.bgMappings['教室, 黄昏教室, classroom, classroom_sunset'], '/bg/classroom.jpg');
        assert.equal(settings.audioPools.bgm['日常'], undefined);
        assert.deepEqual(settings.audioPools.bgm['日常, daily'], ['/bgm/2.mp3', '/bgm/1.mp3']);
        assert.equal(settings.directorPromptTemplate, 'custom director');
        assert.equal(settings.thoughtRuleTemplate, undefined);
        assert.equal(settings.audioRuleTemplate, undefined);
        assert.equal(settings.varStateTemplate, undefined);
        assert.equal(res.cssUpdated, true);
        assert.equal(settings.agentCustomCss, '.stge-dialogue-box { border-radius: 16px; }');
    });
});
