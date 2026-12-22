import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
    parseScriptWithErrors,
    parseDirectiveTag,
    parseDirectiveArgs,
    stripCueMarkup,
    scanAtDirectiveCalls,
    resolveRandDirectives,
    expandCustomDirectives,
    StreamingCueScanner,
} from '../core/script-parser.js';

describe('core/script-parser', () => {
    it('parses <vn_script> cues including bg, show, expr, bgm, dialogue, thought, narration and comma-separated choice', () => {
        const script = `<vn_script>
@bg(school_rooftop, transition=crossfade)
@bgm(daily_calm)
@show(Alice, pos=center, expr=happy, dist=close)
@expr(Alice, happy)
Alice: "今天天气真好啊。"
@thought(Alice, 其实有点紧张)
【微风吹过天台。】
@choice(继续聊天, 离开天台)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script, { defaultSpeaker: 'Alice' });
        assert.equal(errors.length, 0);
        assert.ok(cues.some(c => c.type === 'bg' && c.tag === 'school_rooftop' && c.transition === 'crossfade'));
        assert.ok(cues.some(c => c.type === 'bgm' && c.tag === 'daily_calm'));
        assert.ok(cues.some(c => c.type === 'show' && c.speaker === 'Alice' && c.position === 'center' && c.expression === 'happy' && c.distance === 'close'));
        assert.ok(cues.some(c => c.type === 'expression' && c.speaker === 'Alice' && c.expression === 'happy'));
        assert.ok(cues.some(c => c.type === 'dialogue' && c.speaker === 'Alice' && c.text.includes('今天天气真好啊')));
        assert.ok(cues.some(c => c.type === 'thought' && c.text.includes('其实有点紧张')));
        assert.ok(cues.some(c => c.type === 'narration' && c.text.includes('微风吹过天台')));
        const choiceCue = cues.find(c => c.type === 'choice');
        assert.ok(choiceCue);
        assert.deepEqual(choiceCue.options.map(o => o.label), ['继续聊天', '离开天台']);
    });

    it('does not treat legacy [tag] brackets as directives and preserves them in text', () => {
        const script = `<vn_script>
[系统提示] 好感度已更新
[bg:old_room]
[bgm:old_track]
Alice: "[10:30] 我们出发吧。"
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script, { defaultSpeaker: 'Alice' });
        assert.equal(errors.length, 0);
        assert.equal(cues.some(c => c.type === 'bg' || c.type === 'bgm'), false);
        assert.ok(cues.some(c => c.type === 'narration' && c.text.includes('[系统提示]')));
        assert.ok(cues.some(c => c.type === 'narration' && c.text.includes('[bg:old_room]')));
        assert.ok(cues.some(c => c.type === 'dialogue' && c.text.includes('[10:30]')));

        const cleaned = stripCueMarkup('@sfx(door_open)\n[系统提示] 你好 [bgm:calm]');
        assert.equal(cleaned.trim(), '[系统提示] 你好 [bgm:calm]');
    });

    it('parses unified positional + key=value directive arguments cleanly', () => {
        const parsed = parseDirectiveArgs('Alice, pos=left, expr="warm smile", silhouette=true');
        assert.deepEqual(parsed.positional, ['Alice']);
        assert.equal(parsed.named.pos, 'left');
        assert.equal(parsed.named.expr, 'warm smile');
        assert.equal(parsed.named.silhouette, 'true');

        const cam = parseDirectiveTag('@camera(zoom=1.35, pan=left, vpan=up, motion=slow_push)');
        assert.equal(cam.type, 'camera');
        assert.equal(cam.zoom, 1.35);
        assert.equal(cam.pan, 'left');
        assert.equal(cam.vpan, 'up');
        assert.equal(cam.motion, 'slow_push');

        const cg = parseDirectiveTag('@cg(Alice/Bob, 夕阳下的天台拥抱, transition=flash)');
        assert.equal(cg.type, 'cg');
        assert.deepEqual(cg.chars, ['Alice', 'Bob']);
        assert.equal(cg.desc, '夕阳下的天台拥抱');
        assert.equal(cg.transition, 'flash');

        const shake = parseDirectiveTag('@shake(heavy, target=sprite)');
        assert.equal(shake.type, 'shake');
        assert.equal(shake.intensity, 'heavy');
        assert.equal(shake.target, 'sprite');

        const flash = parseDirectiveTag('@flash(red, duration=0.8)');
        assert.equal(flash.type, 'flash');
        assert.equal(flash.color, 'red');
        assert.equal(flash.durationMs, 800);

        const weather = parseDirectiveTag('@weather(rain, intensity=heavy)');
        assert.equal(weather.type, 'weather');
        assert.equal(weather.weather, 'rain');
        assert.equal(weather.intensity, 'heavy');

        const bgmVol = parseDirectiveTag('@bgm_vol(0.25, fade=0.6)');
        assert.equal(bgmVol.type, 'bgm_vol');
        assert.equal(bgmVol.volume, 0.25);
        assert.equal(bgmVol.fadeSeconds, 0.6);

        const choice = parseDirectiveTag('@choice(A: "先去天台, 吹吹风", B: 回教室)');
        assert.equal(choice.type, 'choice');
        assert.deepEqual(choice.options.map(({ key, label }) => ({ key, label })), [
            { key: 'A', label: '先去天台, 吹吹风' },
            { key: 'B', label: '回教室' },
        ]);

        const filter = parseDirectiveTag('@filter(sepia)');
        assert.equal(filter.type, 'filter');
        assert.equal(filter.preset, 'sepia');
    });

    it('extracts inline @directives inside dialogue while preserving emails and standalone-only directives', () => {
        const script = `<vn_script>
@sfx(door open) @expr(Alice, smile)
Alice: "联系我请发 a@b.com，我……@wait(0.8)@anim(Alice, flinch)其实早就知道了。"
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script, { defaultSpeaker: 'Alice' });
        assert.equal(errors.length, 0);
        assert.equal(cues[0].type, 'sfx');
        assert.equal(cues[0].tag, 'door open');
        assert.equal(cues[1].type, 'expression');
        assert.equal(cues[1].expression, 'smile');
        assert.equal(cues[2].type, 'dialogue');
        assert.ok(cues[2].text.includes('a@b.com'));
        assert.equal(cues[2].text.includes('@wait'), false);
        assert.equal(cues[2].inlineCues.length, 2);
        assert.equal(cues[2].inlineCues[0].cue.type, 'wait');
        assert.equal(cues[2].inlineCues[0].cue.durationMs, 800);
        assert.equal(cues[2].inlineCues[1].cue.type, 'anim');
        assert.equal(cues[2].inlineCues[1].cue.anim, 'flinch');
    });

    it('parses lines=N auto-reset parameter only on persistent atmosphere/camera/audio directives', () => {
        const f = parseDirectiveTag('@filter(sepia, lines=2)');
        assert.equal(f.preset, 'sepia');
        assert.equal(f.lines, 2);

        const cam = parseDirectiveTag('@camera(zoom=1.3, pan=left, lines=3)');
        assert.equal(cam.zoom, 1.3);
        assert.equal(cam.pan, 'left');
        assert.equal(cam.lines, 3);

        const offFilter = parseDirectiveTag('@filter(off, lines=2)');
        assert.equal(offFilter.preset, 'off');
        assert.equal(offFilter.lines, undefined);

        const eyelid = parseDirectiveTag('@eyelid(close, lines=2)');
        assert.equal(eyelid.action, 'close');
        assert.equal(eyelid.lines, undefined);
    });

    it('StreamingCueScanner incrementally emits cues and marks closed on </vn_script>', () => {
        const scanner = new StreamingCueScanner();
        const s1 = scanner.feed('<vn_script>\n@bg(room)\nAlice: "第一句"\n');
        assert.equal(s1.inGalData, true);
        assert.equal(s1.closed, false);
        assert.ok(s1.newCues.some(c => c.type === 'bg' && c.tag === 'room'));
        assert.ok(s1.newCues.some(c => c.type === 'dialogue' && c.text.includes('第一句')));

        const s2 = scanner.feed('<vn_script>\n@bg(room)\nAlice: "第一句"\nAlice: "第二句"\n</vn_script>');
        assert.equal(s2.closed, true);
        assert.ok(s2.newCues.some(c => c.type === 'dialogue' && c.text.includes('第二句')));
        assert.equal(s2.newCues.some(c => c.type === 'bg'), false);
    });

    it('supports nested directives inside outer directive arguments with balanced parens and quotes', () => {
        const spans = scanAtDirectiveCalls('@怒吼(Alice, "你@wait(0.3)给我站住！") 联系a@b.com', { allowedNames: null });
        assert.equal(spans.length, 1);
        assert.equal(spans[0].cmd, '怒吼');
        assert.equal(spans[0].rawInner, 'Alice, "你@wait(0.3)给我站住！"');

        const args = parseDirectiveArgs('Alice, 你@expr(Alice, angry)给我站住');
        assert.deepEqual(args.positional, ['Alice', '你@expr(Alice, angry)给我站住']);

        const thought = parseDirectiveTag('@thought(Alice, "你@wait(0.3)给我站住！")');
        assert.equal(thought.type, 'thought');
        assert.equal(thought.speaker, 'Alice');
        assert.equal(thought.text, '你给我站住！');
        assert.equal(thought.inlineCues.length, 1);
        assert.equal(thought.inlineCues[0].cue.type, 'wait');
        assert.equal(thought.inlineCues[0].cue.durationMs, 300);

        const stripped = stripCueMarkup('@thought(Alice, "你@wait(0.3)笑死:)") 你好');
        assert.equal(stripped, '你好');

        const { errors } = parseScriptWithErrors('<vn_script>\n@thought(Alice, "你@wait(0.3)给我站住！")\n</vn_script>');
        assert.equal(errors.length, 0);
    });

    it('resolves @rand(...) deterministically per seed and supports nested directives inside @rand', () => {
        const script = `<vn_script>
@anim(Alice, @rand(flinch, step_back, tremble))
@rand(@shake(light), @flash(white, duration=0.2))
</vn_script>`;
        const r1 = parseScriptWithErrors(script, { seedPrefix: 'msg_42' });
        const r2 = parseScriptWithErrors(script, { seedPrefix: 'msg_42' });
        assert.equal(r1.errors.length, 0);
        assert.deepEqual(r1.cues, r2.cues);
        assert.equal(r1.cues[0].type, 'anim');
        assert.ok(['flinch', 'step_back', 'tremble'].includes(r1.cues[0].anim));
        assert.ok(['shake', 'flash'].includes(r1.cues[1].type));
    });

    it('expands custom directive functions with 0-arg bare, $1/$2 positional, named defaults, nested inline cues, and random variants', () => {
        const customDirectives = [
            {
                name: '回忆杀',
                params: [{ name: 'lines', defaultValue: '2' }, { name: 'tone', defaultValue: 'sepia' }],
                template: '@cinema(on, lines={{lines}}) @filter({{tone}}, lines={{lines}})',
            },
            {
                name: '怒吼',
                params: [{ name: 'speaker' }, { name: 'text' }],
                templates: [
                    '@shake(heavy) @textstyle(shout)\n$1(angry)：「$2」',
                    '@shake(medium) @textstyle(shout)\n$1(angry)：「$2」',
                ],
            },
        ];
        const script = `<vn_script>
@回忆杀
@怒吼(Alice, "你@wait(0.3)给我站住！")
</vn_script>`;
        const res1 = parseScriptWithErrors(script, { customDirectives, seedPrefix: 'msg_99' });
        const res2 = parseScriptWithErrors(script, { customDirectives, seedPrefix: 'msg_99' });
        assert.equal(res1.errors.length, 0);
        assert.deepEqual(res1.cues, res2.cues);
        assert.ok(res1.cues.some(c => c.type === 'cinema' && c.enabled === true && c.lines === 2));
        assert.ok(res1.cues.some(c => c.type === 'filter' && c.preset === 'sepia' && c.lines === 2));
        assert.ok(res1.cues.some(c => c.type === 'shake'));
        const dlg = res1.cues.find(c => c.type === 'dialogue');
        assert.ok(dlg);
        assert.equal(dlg.speaker, 'Alice');
        assert.equal(dlg.expression, 'angry');
        assert.equal(dlg.text, '你给我站住！');
        assert.equal(dlg.inlineCues.length, 1);
        assert.equal(dlg.inlineCues[0].cue.type, 'wait');
        assert.equal(dlg.inlineCues[0].cue.durationMs, 300);
    });

    it('parses @slash with commas, pipes, once flag, and custom directive wrapping', () => {
        const customDirectives = [
            {
                name: '切换私聊',
                params: [{ name: 'target' }],
                template: '@slash(/go {{target}})',
            },
        ];
        const script = `<vn_script>
@slash(/echo hello, world | /setvar key=1)
@slash("/run 占卜师查验, 参数1", once=false)
@切换私聊(爱丽丝)
@var(global:线索进度=3)
</vn_script>`;
        const res = parseScriptWithErrors(script, { customDirectives, seedPrefix: 'slash_test' });
        assert.equal(res.errors.length, 0);
        const slashes = res.cues.filter(c => c.type === 'slash');
        assert.equal(slashes.length, 3);
        assert.equal(slashes[0].command, '/echo hello, world | /setvar key=1');
        assert.equal(slashes[0].once, true);
        assert.equal(slashes[1].command, '/run 占卜师查验, 参数1');
        assert.equal(slashes[1].once, false);
        assert.equal(slashes[2].command, '/go 爱丽丝');
        assert.equal(slashes[2].once, true);
        const v = res.cues.find(c => c.type === 'var');
        assert.ok(v);
        assert.equal(v.path, 'global:线索进度');
        assert.equal(v.op, 'set');
        assert.equal(v.value, 3);
    });

    it('parses @choice anchor= and @jump directives', () => {
        const script = `<vn_script>
@choice(A: 跳下天台, B: 抓住栏杆, anchor=天台抉择)
@jump(天台抉择, once=false)
</vn_script>`;
        const res = parseScriptWithErrors(script, { seedPrefix: 'anchor_test' });
        assert.equal(res.errors.length, 0);
        const ch = res.cues.find(c => c.type === 'choice');
        assert.ok(ch);
        assert.equal(ch.anchor, '天台抉择');
        assert.equal(ch.options.length, 2);
        const jp = res.cues.find(c => c.type === 'jump');
        assert.ok(jp);
        assert.equal(jp.anchor, '天台抉择');
        assert.equal(jp.once, false);
    });

    it('parses @ending with preset type, title, and optional subtitle', () => {
        const script = `<vn_script>
@ending(bad, 天台的最后一秒, 提示：也许该先检查栏杆)
</vn_script>`;
        const res = parseScriptWithErrors(script, { seedPrefix: 'ending_test' });
        assert.equal(res.errors.length, 0);
        const endCue = res.cues.find(c => c.type === 'ending');
        assert.ok(endCue);
        assert.equal(endCue.endType, 'bad');
        assert.equal(endCue.title, '天台的最后一秒');
        assert.equal(endCue.subtitle, '提示：也许该先检查栏杆');
        assert.equal(endCue.blocking, true);
    });

    it('parses @var assign, insert, and remove operations including JSON values', () => {
        const { cues } = parseScriptWithErrors([
            '<vn_script>',
            '@var(背包, assign, 龙纹灵剑)',
            '@var(角色, insert, 新角色, {"好感度": 10})',
            '@var(背包, remove, 旧钥匙)',
            '@var(角色.临时状态, del)',
            '</vn_script>',
        ].join('\n'));
        assert.equal(cues.length, 4);
        assert.deepEqual({ path: cues[0].path, op: cues[0].op, value: cues[0].value }, { path: '背包', op: 'assign', value: '龙纹灵剑' });
        assert.deepEqual({ path: cues[1].path, op: cues[1].op, key: cues[1].key, value: cues[1].value }, { path: '角色', op: 'insert', key: '新角色', value: { 好感度: 10 } });
        assert.deepEqual({ path: cues[2].path, op: cues[2].op, value: cues[2].value }, { path: '背包', op: 'remove', value: '旧钥匙' });
        assert.deepEqual({ path: cues[3].path, op: cues[3].op, value: cues[3].value }, { path: '角色.临时状态', op: 'remove', value: undefined });
    });

    it('keeps narrative lines containing colons as narration instead of mistaking clauses for speakers', () => {
        const { cues } = parseScriptWithErrors([
            '<vn_script>',
            '而紧挨着我下面那一行日期，签着工整清秀的三个字：朝仓汐。',
            '泛黄的借书卡背面写着：1998年5月。',
            '朝仓汐(轻叹)：「好久不见。」',
            '朝仓汐：「嗯。」',
            '</vn_script>',
        ].join('\n'));
        assert.equal(cues.length, 4);
        assert.equal(cues[0].type, 'narration');
        assert.equal(cues[0].speaker, '');
        assert.equal(cues[1].type, 'narration');
        assert.equal(cues[1].speaker, '');
        assert.equal(cues[2].type, 'dialogue');
        assert.equal(cues[2].speaker, '朝仓汐');
        assert.equal(cues[3].type, 'dialogue');
        assert.equal(cues[3].speaker, '朝仓汐');
    });
});
