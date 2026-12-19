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
});
