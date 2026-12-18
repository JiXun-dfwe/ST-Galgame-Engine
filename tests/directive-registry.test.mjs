import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AT_DIRECTIVE_NAMES, DEFAULT_ENABLED_DIRECTIVES, STAGE_POSITIONS, TRANSITION_PRESETS, getScopedDirectiveConfig } from '../core/constants.js';
import {
    BUILTIN_DIRECTIVE_REGISTRY,
    PARAM_ENUMS,
    getBuiltinDirectiveSpec,
    isBuiltinPromptEditable,
    normalizeCustomDirectiveDef,
    resolveScopedCustomDirectives,
    searchDirectiveSpecs,
    formatDirectivePromptSpec,
    compileDirectivesPrompt,
} from '../core/directive-registry.js';

describe('core/directive-registry', () => {
    it('registers every AT_DIRECTIVE_NAMES entry with complete metadata', () => {
        for (const name of AT_DIRECTIVE_NAMES) {
            const spec = getBuiltinDirectiveSpec(name);
            assert.ok(spec, `Missing registry entry for @${name}`);
            assert.ok(spec.signature.startsWith('@'));
            assert.ok(spec.description.length > 0);
        }
        assert.equal(BUILTIN_DIRECTIVE_REGISTRY.length, AT_DIRECTIVE_NAMES.length);
    });

    it('syncs shared param enums with constants.js STAGE_POSITIONS and TRANSITION_PRESETS', () => {
        assert.equal(PARAM_ENUMS.pos.values, STAGE_POSITIONS.join('/'));
        assert.equal(PARAM_ENUMS.transition.values, TRANSITION_PRESETS.join('/'));
        const showSpec = getBuiltinDirectiveSpec('show');
        const bgSpec = getBuiltinDirectiveSpec('bg');
        assert.ok(showSpec.signature.includes('center_left'));
        assert.ok(bgSpec.signature.includes('blur_dissolve'));
    });

    it('makes core and toggle builtins editable while keeping companion directives grouped', () => {
        assert.equal(isBuiltinPromptEditable(getBuiltinDirectiveSpec('show')), true);
        assert.equal(isBuiltinPromptEditable(getBuiltinDirectiveSpec('bg')), true);
        assert.equal(isBuiltinPromptEditable(getBuiltinDirectiveSpec('camera')), true);
        assert.equal(getBuiltinDirectiveSpec('branch').promptMode, 'companion');
        assert.equal(getBuiltinDirectiveSpec('endbranch').promptMode, 'companion');
        assert.equal(isBuiltinPromptEditable(getBuiltinDirectiveSpec('branch')), false);
    });

    it('extracts shared param enums when used by >=2 active directives and keeps unique enums inline', () => {
        const compiled = compileDirectivesPrompt({
            enabledDirectives: {
                ...DEFAULT_ENABLED_DIRECTIVES,
                slide: false,
                silhouette: false,
                shake: false,
                weather: true,
                filter: true,
            },
        });
        // pos/dist/frame are shared across show/move/distance/frame -> hoisted into sharedParamsLine
        assert.ok(compiled.sharedEnumSet.has('pos'));
        assert.ok(compiled.sharedEnumSet.has('dist'));
        assert.ok(compiled.sharedEnumSet.has('frame'));
        assert.ok(compiled.sharedParamsLine.includes('站位='));
        assert.ok(compiled.sharedParamsLine.includes('景深=close/normal/far'));
        assert.ok(compiled.sharedParamsLine.includes('lines=N'));

        // slide is off -> @show omits anim=..., silhouette is off -> @show omits silhouette=...
        assert.ok(!compiled.directivesText.includes('anim='));
        assert.ok(!compiled.directivesText.includes('silhouette='));
        // shake is off, only weather uses intensity -> intensity stays inline rather than hoisted
        assert.ok(!compiled.sharedEnumSet.has('intensity'));
        assert.ok(compiled.directivesText.includes('intensity=light/medium/heavy?'));
        // unique enum like filter stays inline
        assert.ok(compiled.directivesText.includes('@filter(off/sepia/noir/night/dream/blur/vignette, lines=N?)'));
        // shared enum in @show collapses to label
        assert.ok(compiled.directivesText.includes('@show(角色名, pos=站位?, expr=表情?, dist=景深?, frame=景别?)'));
    });

    it('applies directivePromptOverrides for core directives as well as toggle directives', () => {
        const compiled = compileDirectivesPrompt({
            directivePromptOverrides: {
                bg: '- @bg(场景名)：极简切景覆盖规则',
                camera: '- @camera(zoom=1.2)：极简运镜覆盖规则',
            },
        });
        assert.ok(compiled.directivesText.includes('- @bg(场景名)：极简切景覆盖规则'));
        assert.ok(compiled.directivesText.includes('- @camera(zoom=1.2)：极简运镜覆盖规则'));
    });

    it('normalizes and resolves scoped custom directives over global ones', () => {
        const settings = {
            customDirectives: [
                { name: '回忆杀', params: [{ name: 'lines', defaultValue: '2' }], template: '@cinema(on, lines={{lines}})', injectToPrompt: true },
                { name: 'filter', template: '@filter(off)' }, // builtin collision must be rejected
            ],
            scopedConfigs: {
                'char:Alice': {
                    customDirectives: [
                        { name: '回忆杀', params: [{ name: 'lines', defaultValue: '4' }], template: '@cinema(on, lines={{lines}}) @filter(sepia, lines={{lines}})' },
                    ],
                },
            },
        };
        const resolved = resolveScopedCustomDirectives(settings, { characterId: 0, characters: [{ name: 'Alice' }] });
        assert.equal(resolved.length, 1);
        assert.equal(resolved[0].name, '回忆杀');
        assert.equal(resolved[0].params[0].defaultValue, '4');
        assert.ok(formatDirectivePromptSpec(resolved[0]).includes('@回忆杀(lines=4)'));
    });

    it('searches both builtin and custom directives by name, alias, or description', () => {
        const custom = [normalizeCustomDirectiveDef({ name: '怒吼', description: '震屏加怒吼台词', template: '@shake(heavy)\n$1：「$2」' })];
        assert.ok(searchDirectiveSpecs('镜头', custom).some(s => s.name === 'camera'));
        assert.ok(searchDirectiveSpecs('怒吼', custom).some(s => s.name === '怒吼'));
    });

    it('registers @slash with defaultEnabled=false in DEFAULT_ENABLED_DIRECTIVES', () => {
        const specs = searchDirectiveSpecs('slash');
        assert.ok(specs.some(s => s.name === 'slash' && s.promptMode === 'toggle'));
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.slash, false);
        assert.equal(DEFAULT_ENABLED_DIRECTIVES.camera, true);
    });

    it('resolves independent scoped enabledDirectives, overrides, and customDirectives without cross-leaking global', () => {
        const settings = {
            enabledDirectives: { weather: false, camera: true },
            directivePromptOverrides: { bg: '- @bg(全局覆盖)' },
            customDirectives: [{ name: '全局宏', template: '@wait(1)' }],
            scopedConfigs: {
                'char:Alice': {
                    enabledDirectives: { weather: true, camera: false },
                    directivePromptOverrides: { bg: '- @bg(专属覆盖)' },
                    customDirectives: [{ name: '专属宏', template: '@wait(2)' }],
                },
            },
        };
        const aliceCfg = getScopedDirectiveConfig(settings, { characterId: 0, characters: [{ name: 'Alice' }] });
        assert.equal(aliceCfg.isScoped, true);
        assert.equal(aliceCfg.enabledDirectives.weather, true);
        assert.equal(aliceCfg.enabledDirectives.camera, false);
        assert.equal(aliceCfg.directivePromptOverrides.bg, '- @bg(专属覆盖)');
        assert.deepEqual(aliceCfg.customDirectives.map(d => d.name), ['专属宏']);

        const bobCfg = getScopedDirectiveConfig(settings, { characterId: 1, characters: [{ name: 'Alice' }, { name: 'Bob' }] });
        assert.equal(bobCfg.isScoped, false);
        assert.equal(bobCfg.enabledDirectives.weather, false);
        assert.equal(bobCfg.directivePromptOverrides.bg, '- @bg(全局覆盖)');
        assert.deepEqual(bobCfg.customDirectives.map(d => d.name), ['全局宏']);

        const forcedGlobal = getScopedDirectiveConfig({ ...settings, workbenchDirectivesScope: 'global' }, { characterId: 0, characters: [{ name: 'Alice' }] });
        assert.equal(forcedGlobal.isScoped, false);
        assert.equal(forcedGlobal.enabledDirectives.weather, false);
    });
});
