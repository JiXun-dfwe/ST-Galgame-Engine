import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FloorController } from '../engine/floor-controller.js';
import { parseScriptWithErrors } from '../core/script-parser.js';

function createClockHarness(speed = 60) {
    let nextRafId = 1;
    let pendingCb = null;
    let text = '';
    const events = [];

    const controller = new FloorController({
        requestFrame(cb) {
            pendingCb = cb;
            return nextRafId++;
        },
        cancelFrame() {
            pendingCb = null;
        },
        getTypewriterSpeed: () => speed,
        isPunctuationPauseEnabled: () => false,
        setText(t) {
            text = t;
            events.push({ kind: 'text', value: t });
        },
        onCue(cue) {
            events.push({ kind: 'cue', cue });
        },
    });

    const tick = (ts) => {
        const cb = pendingCb;
        pendingCb = null;
        if (cb) cb(ts);
    };

    return { controller, tick, getText: () => text, events };
}

describe('engine/floor-controller', () => {
    it('clamps typewriter frames to inline cue offset without overshooting @wait and triggers chained @anim right after wait', () => {
        const { cues } = parseScriptWithErrors('<vn_script>\nAlice: "我……@wait(0.8)@anim(Alice, flinch)不认识你"\n</vn_script>');
        const { controller, tick, getText, events } = createClockHarness(60);
        controller.setCues(cues);
        controller.advance(false);

        // Frame 1 at t=0 -> shows '「'
        tick(0);
        assert.equal(getText(), '「');

        // Large jump dt=100ms (6 chars at 60cps) would overshoot to '「我……不认',
        // but must clamp cleanly at '「我……' where @wait(0.8) lives.
        tick(100);
        assert.equal(getText(), '「我……');
        assert.equal(events.some(e => e.kind === 'cue' && e.cue.type === 'anim'), false);

        // Advance 700ms in 100ms chunks (still inside 800ms wait)
        for (let t = 200; t <= 800; t += 100) tick(t);
        assert.equal(getText(), '「我……');
        assert.equal(events.some(e => e.kind === 'cue' && e.cue.type === 'anim'), false);

        // At t=900 (800ms elapsed since t=100), pause ends -> @anim fires and '不' appears
        tick(900);
        assert.equal(events.some(e => e.kind === 'cue' && e.cue.type === 'anim' && e.cue.anim === 'flinch'), true);
        assert.ok(getText().startsWith('「我……不'));
    });

    it('honors offset-0 inline @wait before revealing the first character of narration', () => {
        const { cues } = parseScriptWithErrors('<vn_script>\n@wait(0.5)你好\n</vn_script>');
        // Use a narration line where @wait is inline at offset 0 (prefixed by space or directly parsed)
        const inlineNarration = [{
            type: 'narration',
            speaker: '',
            text: '你好',
            blocking: true,
            inlineCues: [{ offset: 0, cue: { type: 'wait', durationMs: 500, blocking: false } }],
        }];
        const { controller, tick, getText } = createClockHarness(60);
        controller.setCues(inlineNarration);
        controller.advance(false);

        tick(0);
        assert.equal(getText(), '');
        for (let t = 100; t <= 400; t += 100) tick(t);
        assert.equal(getText(), '');
        tick(500);
        assert.ok(getText().startsWith('你'));
        assert.ok(cues.length >= 1);
    });

    it('auto-resets lines=N cues after N blocking lines and flushes remaining on floor end', () => {
        const { cues } = parseScriptWithErrors(`<vn_script>
@filter(sepia, lines=1)
@cinema(on, lines=5)
Alice: "第一句"
Alice: "第二句"
</vn_script>`);
        const { controller, events } = createClockHarness(60);
        controller.setCues(cues);

        // Show line 1
        controller.advance(false);
        controller._finishTypewriter();
        assert.equal(events.some(e => e.kind === 'cue' && e.cue.type === 'filter' && e.cue.preset === 'off'), false);

        // Advance to line 2 -> filter (lines=1) resets, cinema (lines=5) stays on
        controller.advance(false);
        assert.equal(events.some(e => e.kind === 'cue' && e.cue.type === 'filter' && e.cue.preset === 'off'), true);
        assert.equal(events.some(e => e.kind === 'cue' && e.cue.type === 'cinema' && e.cue.enabled === false), false);

        // Finish line 2 and advance past floor end -> cinema (lines=5) flushes to off
        controller._finishTypewriter();
        controller.advance(false);
        assert.equal(events.some(e => e.kind === 'cue' && e.cue.type === 'cinema' && e.cue.enabled === false), true);
    });

    it('emits exact branchKeys for partial @branch choices and supports per-branch @endbranch', () => {
        const script = [
            '<vn_script>',
            '@choice(A: 选A, B: 选B, C: 直接发消息)',
            '@branch(A)',
            'Alice: "走了A"',
            '@endbranch',
            '@branch(B)',
            'Alice: "走了B"',
            '@endbranch',
            'Alice: "公共结尾"',
            '</vn_script>',
        ].join('\n');
        const { cues } = parseScriptWithErrors(script);
        const { controller, events } = createClockHarness(60);
        controller.setCues(cues);
        controller.advance(false);

        const choiceEvt = events.find(e => e.kind === 'cue' && e.cue.type === 'choice');
        assert.ok(choiceEvt);
        assert.equal(choiceEvt.cue.hasBranch, true);
        assert.deepEqual(choiceEvt.cue.branchKeys, ['a', 'b']);

        controller.resolveChoice('B', '选B');
        controller._finishTypewriter();
        const spoken = events.filter(e => e.kind === 'cue' && e.cue.type === 'dialogue').map(e => e.cue.text);
        assert.deepEqual(spoken, ['走了B']);
    });

    it('keeps bare parenthesized thought unattributed to previous speaker and renders without outer parentheses', () => {
        const script = [
            '<vn_script>',
            'Alice(微笑): "今天天气真好。"',
            '（她看起来心情不错……）',
            '</vn_script>',
        ].join('\n');
        const { cues } = parseScriptWithErrors(script);
        assert.equal(cues[0].type, 'dialogue');
        assert.equal(cues[0].speaker, 'Alice');
        assert.equal(cues[1].type, 'thought');
        assert.equal(cues[1].speaker, '');
        assert.equal(cues[1].text, '她看起来心情不错……');

        const { controller, getText } = createClockHarness(60);
        controller.setCues(cues);
        controller.advance(false);
        controller._finishTypewriter();
        assert.equal(getText(), '「今天天气真好。」');

        controller.advance(false);
        controller._finishTypewriter();
        assert.equal(getText(), '她看起来心情不错……');
    });

    it('notifies onFloorEndStateChange only when final blocking line finishes and clears on @choice', () => {
        const states = [];
        const controller = new FloorController({
            requestFrame: () => 1,
            cancelFrame: () => {},
            getTypewriterSpeed: () => 60,
            isPunctuationPauseEnabled: () => false,
            setText: () => {},
            onCue: () => {},
            onFloorEndStateChange: (isEnd) => states.push(Boolean(isEnd)),
        });
        const { cues } = parseScriptWithErrors('<vn_script>\nAlice: "第一句"\nAlice: "第二句"\n</vn_script>');
        controller.setCues(cues);

        controller.advance(false);
        assert.equal(states.at(-1), false);
        controller._finishTypewriter();
        assert.equal(states.at(-1), false);

        controller.advance(false);
        assert.equal(states.at(-1), false);
        controller._finishTypewriter();
        assert.equal(states.at(-1), true);

        const withChoice = parseScriptWithErrors('<vn_script>\nAlice: "要选哪个？"\n@choice(选A, 选B)\n</vn_script>').cues;
        controller.setCues(withChoice);
        controller.advance(false);
        controller._finishTypewriter();
        assert.equal(states.at(-1), false);
        controller.advance(false);
        assert.equal(states.at(-1), false);
    });

    it('calls onReachStart when goPrev is invoked on the first blocking line and jumpToLastBlocking skips branch internals', () => {
        let reachStartCalls = 0;
        let currentText = '';
        const controller = new FloorController({
            setText: (t) => { currentText = t; },
            onReachStart: () => { reachStartCalls++; return true; },
            requestFrame: () => 1,
            cancelFrame: () => {},
        });
        const cues = parseScriptWithErrors('<vn_script>\n第一句。\n第二句。\n@choice(A: 去走廊, B: 留教室)\n@branch(A)\n走廊分支台词。\n@endbranch\n</vn_script>').cues;
        controller.setCues(cues);

        controller.advance(false);
        controller._finishTypewriter();
        assert.equal(currentText, '第一句。');
        controller.goPrev();
        assert.equal(reachStartCalls, 1);

        const jumped = controller.jumpToLastBlocking();
        assert.equal(jumped, true);
        assert.equal(controller.cues[controller.cueIdx]?.type, 'choice');

        controller.goPrev();
        assert.equal(controller.awaitingChoice, false);
        assert.equal(controller.cues[controller.cueIdx]?.text, '第二句。');
    });
});