import test from 'node:test';
import assert from 'node:assert/strict';
import { applyStgePatchToSettings, executeStReload } from '../core/proxy-sync.js';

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
    });

    await t.test('strips accidental wrapping quotes from bgMappings and audioPools keys', () => {
        const settings = {
            bgMappings: { '"old_bg"': '/bg/1.jpg' },
            audioPools: { bgm: {}, amb: {}, sfx: {} },
        };
        const res = applyStgePatchToSettings(settings, {
            scope: 'global',
            bgMappings: { '"new_bg, 新背景"': '/bg/2.jpg' },
            bgRenames: { '"old_bg"': '"old_bg, 旧背景"' },
            audioPools: {
                bgm: { '"victorian_waltz, 维多利亚圆舞曲"': ['/api/plugins/stge-proxy/audio/netease/favorite/554926447'] },
                sfx: { '“door_open, 开门”': ['/sfx/door.mp3'] },
            },
        });
        assert.equal(res.changed, true);
        assert.equal(res.bgRenamed, 1);
        assert.equal(settings.bgMappings['old_bg, 旧背景'], '/bg/1.jpg');
        assert.equal(settings.bgMappings['"old_bg"'], undefined);
        assert.equal(settings.bgMappings['new_bg, 新背景'], '/bg/2.jpg');
        assert.deepEqual(settings.audioPools.bgm['victorian_waltz, 维多利亚圆舞曲'], ['/api/plugins/stge-proxy/audio/netease/favorite/554926447']);
        assert.deepEqual(settings.audioPools.sfx['door_open, 开门'], ['/sfx/door.mp3']);
    });

    await t.test('executeStReload: targeted worldbook reload only evicts target book & reloads matching editor', async () => {
        const cache = new Map([['BookA', { entries: {} }], ['BookB', { entries: {} }]]);
        let listUpdated = false;
        let reloadedEditor = null;
        const loadedBooks = [];
        const toasts = [];
        const res = await executeStReload(
            { type: 'worldbook', name: 'BookA' },
            {
                importModule: async (p) => {
                    assert.equal(p, '/scripts/world-info.js');
                    return {
                        worldInfoCache: cache,
                        selected_world_info: ['BookA', 'BookB'],
                        updateWorldInfoList: async () => { listUpdated = true; },
                        reloadEditor: (name, force) => { reloadedEditor = { name, force }; },
                        loadWorldInfo: async (name) => { loadedBooks.push(name); },
                    };
                },
                getEditorWorldbookName: () => 'BookA',
                toastr: { success: (m) => toasts.push(m) },
            },
        );
        assert.equal(res.ok, true);
        assert.equal(res.editorReloaded, true);
        assert.equal(cache.has('BookA'), false);
        assert.equal(cache.has('BookB'), true);
        assert.equal(listUpdated, true);
        assert.deepEqual(reloadedEditor, { name: 'BookA', force: true });
        assert.deepEqual(loadedBooks, ['BookA']);
        assert.equal(toasts.length, 1);
    });

    await t.test('executeStReload: preset reload updates list and only reselects when active', async () => {
        const updated = [];
        const selected = [];
        const makeDeps = (activeName) => ({
            importModule: async (p) => {
                assert.equal(p, '/scripts/preset-manager.js');
                return {
                    getPresetManager: () => ({
                        getSelectedPresetName: () => activeName,
                        updateList: (name, obj) => updated.push({ name, obj }),
                        findPreset: (name) => `idx:${name}`,
                        selectPreset: async (val) => selected.push(val),
                    }),
                };
            },
            getHeaders: () => ({ 'X-Test': '1' }),
            fetchFn: async () => ({
                ok: true,
                json: async () => ({
                    openai_settings: {
                        preset_names: { Default: 0, AltPreset: 1 },
                        presets: [{ temp: 0.7 }, { temp: 1.0 }],
                    },
                }),
            }),
            toastr: { success: () => {} },
        });

        const r1 = await executeStReload({ type: 'preset', name: 'AltPreset' }, makeDeps('Default'));
        assert.equal(r1.ok, true);
        assert.equal(r1.listUpdated, true);
        assert.equal(r1.reselected, false);
        assert.equal(selected.length, 0);

        const r2 = await executeStReload({ type: 'preset', name: 'Default' }, makeDeps('Default'));
        assert.equal(r2.ok, true);
        assert.equal(r2.reselected, true);
        assert.deepEqual(selected, ['idx:Default']);
        assert.equal(updated.length, 2);
    });

    await t.test('executeStReload: character refreshes list and theme shows info toast', async () => {
        let charsRefreshed = false;
        const infoToasts = [];
        const rChar = await executeStReload(
            { type: 'character', name: 'Seraphina' },
            {
                getContext: () => ({ getCharacters: async () => { charsRefreshed = true; } }),
                toastr: { success: () => {} },
            },
        );
        assert.equal(rChar.ok, true);
        assert.equal(charsRefreshed, true);

        const styleEl = { textContent: '', setAttribute() {} };
        const textareaEl = { value: '' };
        const fakeDoc = {
            getElementById: (id) => (id === 'custom-style' ? styleEl : (id === 'customCSS' ? textareaEl : null)),
        };
        const fakePowerUser = { theme: 'ST-Galgame-VN', custom_css: '' };
        let savedDebounced = false;
        const successToasts = [];
        const rThemeActive = await executeStReload(
            { type: 'theme', name: 'ST-Galgame-VN', customCss: '.vn-box { color: #fff; }' },
            {
                importModule: async () => ({ power_user: fakePowerUser }),
                document: fakeDoc,
                getContext: () => ({ saveSettingsDebounced: () => { savedDebounced = true; } }),
                toastr: { success: (m) => successToasts.push(m), info: (m) => infoToasts.push(m) },
            },
        );
        assert.equal(rThemeActive.ok, true);
        assert.equal(rThemeActive.cssApplied, true);
        assert.equal(styleEl.textContent, '.vn-box { color: #fff; }');
        assert.equal(textareaEl.value, '.vn-box { color: #fff; }');
        assert.equal(fakePowerUser.custom_css, '.vn-box { color: #fff; }');
        assert.equal(savedDebounced, true);
        assert.equal(successToasts.length, 1);

        const rThemeOther = await executeStReload(
            { type: 'theme', name: 'OtherTheme', customCss: '.other {}' },
            {
                importModule: async () => ({ power_user: fakePowerUser }),
                document: fakeDoc,
                toastr: { success: (m) => successToasts.push(m), info: (m) => infoToasts.push(m) },
            },
        );
        assert.equal(rThemeOther.ok, true);
        assert.equal(rThemeOther.cssApplied, false);
        assert.equal(styleEl.textContent, '.vn-box { color: #fff; }');
        assert.equal(infoToasts.length, 1);
    });

    await t.test('executeStReload: qr creates missing set & upserts QuickReply via quickReplyApi', async () => {
        const sets = new Map();
        const api = {
            getSetByName: (n) => sets.get(n) || null,
            createSet: async (n) => { sets.set(n, new Map()); },
            getQrByLabel: (s, l) => sets.get(s)?.get(l) || null,
            createQuickReply: (s, l, p) => { sets.get(s).set(l, { ...p, label: l }); },
            updateQuickReply: (s, l, p) => { sets.get(s).set(l, { ...p, label: l, updated: true }); },
        };
        const r1 = await executeStReload(
            { type: 'qr', name: 'STGE工具', label: '跳转', qr: { label: '跳转', message: '/echo hi' } },
            { quickReplyApi: api, toastr: { success: () => {} } },
        );
        assert.equal(r1.ok, true);
        assert.equal(r1.liveUpdated, true);
        assert.equal(sets.get('STGE工具').get('跳转').message, '/echo hi');

        const r2 = await executeStReload(
            { type: 'qr', name: 'STGE工具', label: '跳转', qr: { label: '跳转', message: '/echo ok' } },
            { quickReplyApi: api, toastr: { success: () => {} } },
        );
        assert.equal(r2.ok, true);
        assert.equal(sets.get('STGE工具').get('跳转').updated, true);
        assert.equal(sets.get('STGE工具').get('跳转').message, '/echo ok');
    });

    await t.test('executeStReload: persona updates power_user and refreshes active persona UI', async () => {
        const fakePowerUser = {
            personas: { 'user-default.png': 'OldUser' },
            persona_descriptions: { 'user-default.png': { description: 'old', position: 0, depth: 2, role: 0, lorebook: '', title: '' } },
            default_persona: 'user-default.png',
            persona_description: 'old',
        };
        let setUserNameArg = '';
        let descRefreshed = false;
        let avatarsRefreshed = false;
        let savedDebounced = false;
        const r = await executeStReload(
            {
                type: 'persona',
                avatar: 'user-default.png',
                name: '林深',
                description: '高二转校生，随身带着旧相机。',
                title: '主线主角',
                lorebook: 'STGE主世界书',
                position: 0,
                depth: 2,
                role: 0,
                isDefault: true,
                setActive: false,
            },
            {
                importModule: async (p) => {
                    if (p === '/scripts/power-user.js') return { power_user: fakePowerUser };
                    if (p === '/scripts/personas.js') {
                        return {
                            user_avatar: 'user-default.png',
                            setPersonaDescription: () => { descRefreshed = true; },
                            getUserAvatars: async () => { avatarsRefreshed = true; },
                        };
                    }
                    if (p === '/script.js') return { setUserName: (n) => { setUserNameArg = n; } };
                    return {};
                },
                getContext: () => ({ saveSettingsDebounced: () => { savedDebounced = true; } }),
                toastr: { success: () => {} },
            },
        );
        assert.equal(r.ok, true);
        assert.equal(r.liveUpdated, true);
        assert.equal(fakePowerUser.personas['user-default.png'], '林深');
        assert.equal(fakePowerUser.persona_descriptions['user-default.png'].description, '高二转校生，随身带着旧相机。');
        assert.equal(fakePowerUser.persona_description, '高二转校生，随身带着旧相机。');
        assert.equal(setUserNameArg, '林深');
        assert.equal(descRefreshed, true);
        assert.equal(avatarsRefreshed, true);
        assert.equal(savedDebounced, true);
    });
});
