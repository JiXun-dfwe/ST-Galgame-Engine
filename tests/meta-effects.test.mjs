import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_ENABLED_DIRECTIVES, CUE_TYPE, getAutoResetMeta } from '../core/constants.js';
import { parseScriptWithErrors } from '../core/script-parser.js';
import { createMetaBehaviorTracker, createMetaEffectsController, pickMetaWhisperLine, DEFAULT_META_WHISPER_POOLS } from '../core/meta-effects.js';

describe('core/meta-effects & fourth-wall directives', () => {
    it('registers all meta directives with defaultEnabled=false', () => {
        for (const key of ['ghost_type', 'ui_hijack', 'fake_alert', 'choice_tamper', 'cursor', 'toast_whisper', 'backlog_glitch', 'meta_sense']) {
            assert.equal(DEFAULT_ENABLED_DIRECTIVES[key], false, `Expected @${key} to default to false`);
        }
    });

    it('parses all executable meta directives cleanly', () => {
        const script = `<vn_script>
@ghost_type(我不会离开你的, lock=true, send_label=回答我)
@ui_hijack(title, 不要关掉我, lines=2)
@fake_alert(记忆校验失败, 检测到未授权的回溯行为, buttons=我错了|重试, style=system)
@choice_tamper(rewrite, target=2, text=你不能选这个, delay=1500)
@cursor(eye, lines=3)
@toast_whisper(别走太远, sender=她, notify=true)
@backlog_glitch(strike, 你记错了, lines=2)
</vn_script>`;
        const { cues, errors } = parseScriptWithErrors(script);
        assert.equal(errors.length, 0, JSON.stringify(errors));
        assert.equal(cues.length, 7);
        assert.equal(cues[0].type, CUE_TYPE.GHOST_TYPE);
        assert.equal(cues[0].lock, true);
        assert.equal(cues[0].sendLabel, '回答我');
        assert.equal(cues[1].type, CUE_TYPE.UI_HIJACK);
        assert.equal(cues[1].target, 'title');
        assert.equal(cues[1].lines, 2);
        assert.equal(cues[2].type, CUE_TYPE.FAKE_ALERT);
        assert.deepEqual(cues[2].buttons, ['我错了', '重试']);
        assert.equal(cues[2].style, 'system');
        assert.equal(cues[3].type, CUE_TYPE.CHOICE_TAMPER);
        assert.equal(cues[3].mode, 'rewrite');
        assert.equal(cues[3].target, 2);
        assert.equal(cues[4].type, CUE_TYPE.CURSOR);
        assert.equal(cues[4].style, 'eye');
        assert.equal(cues[5].type, CUE_TYPE.TOAST_WHISPER);
        assert.equal(cues[5].notify, true);
        assert.equal(cues[6].type, CUE_TYPE.BACKLOG_GLITCH);
        assert.equal(cues[6].mode, 'strike');
    });

    it('provides auto-reset metadata for ui_hijack, cursor, and backlog_glitch', () => {
        const uiMeta = getAutoResetMeta({ type: CUE_TYPE.UI_HIJACK, target: 'title', text: 'x' });
        assert.equal(uiMeta?.slotKey, 'ui_hijack:title');
        assert.equal(uiMeta?.resetCue?.text, 'off');

        const curMeta = getAutoResetMeta({ type: CUE_TYPE.CURSOR, style: 'eye' });
        assert.equal(curMeta?.slotKey, 'cursor');
        assert.equal(curMeta?.resetCue?.style, 'off');

        const logMeta = getAutoResetMeta({ type: CUE_TYPE.BACKLOG_GLITCH, mode: 'redact' });
        assert.equal(logMeta?.slotKey, 'backlog_glitch');
        assert.equal(logMeta?.resetCue?.mode, 'off');
    });

    it('tracks SL jumps, swipe streaks, and late-night time hints', () => {
        const tracker = createMetaBehaviorTracker();
        const lateNight = new Date('2026-12-19T02:15:00+09:00');
        tracker.recordBranchJump(lateNight.getTime());
        tracker.recordSwipe(lateNight.getTime());
        tracker.recordSwipe(lateNight.getTime() + 1000);
        tracker.recordAlertChoice('我错了');
        const hint = tracker.formatHint({ now: lateNight.getTime() + 1000, date: lateNight });
        assert.ok(hint.includes('深夜'));
        assert.ok(hint.includes('1 次 SL'));
        assert.ok(hint.includes('2 次'));
        assert.ok(hint.includes('我错了'));
        tracker.recordUserMessage();
        assert.equal(tracker.getSnapshot().swipeStreak, 0);
    });

    it('tracks message edits, deletions, draft hesitation, and cross-character switching', () => {
        const store = new Map();
        const storage = {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => store.set(k, v),
        };
        const t0 = new Date('2026-12-19T14:00:00+09:00').getTime();
        const tracker = createMetaBehaviorTracker();
        tracker.recordChatSwitch({ charName: '爱丽丝', now: t0, storage });
        tracker.recordChatSwitch({ charName: '露西', now: t0 + 10000, storage });
        tracker.recordChatSwitch({ charName: '爱丽丝', now: t0 + 130000, storage });
        tracker.recordMessageEdited({ isUser: false, now: t0 + 131000 });
        tracker.recordMessageDeleted({ count: 2, now: t0 + 132000 });
        tracker.recordDraftHesitation({ peakLength: 14, now: t0 + 133000 });

        const hint = tracker.formatHint({ now: t0 + 134000, date: new Date(t0 + 134000) });
        assert.ok(hint.includes('露西'));
        assert.ok(hint.includes('2分钟'));
        assert.ok(hint.includes('编辑/修改了角色的历史台词'));
        assert.ok(hint.includes('删除了 2 条对话记录'));
        assert.ok(hint.includes('14 个字'));
    });

    it('detects F5 reloads via storage and applies Esc resistance before hard reset', () => {
        const store = new Map();
        const storage = {
            getItem: (k) => store.get(k) ?? null,
            setItem: (k, v) => store.set(k, v),
        };
        const t0 = new Date('2026-12-19T14:00:00+09:00').getTime();
        const tracker = createMetaBehaviorTracker();
        tracker.markReloadPending(t0, storage);
        const boot = tracker.detectReloadOnBoot(t0 + 3000, storage);
        assert.equal(boot.reloaded, true);
        assert.equal(boot.count, 1);

        const controller = createMetaEffectsController({ tracker });
        controller.setBacklogGlitch({ mode: 'redact' });
        assert.equal(controller.hasActiveEffects(), true);

        const r1 = controller.handleEscapeKey(null, t0 + 4000);
        const r2 = controller.handleEscapeKey(null, t0 + 4500);
        assert.equal(r1.reset, false);
        assert.equal(r2.reset, false);
        assert.equal(controller.hasActiveEffects(), true);

        const r3 = controller.handleEscapeKey(null, t0 + 5000);
        assert.equal(r3.reset, true);
        assert.equal(controller.hasActiveEffects(), false);

        const hint = tracker.formatHint({ now: t0 + 5500, date: new Date(t0 + 5500) });
        assert.ok(hint.includes('刷新了页面'));
        assert.ok(hint.includes('试图按 Esc'));
    });

    it('picks random custom whisper lines with {count} interpolation and falls back to defaults', () => {
        const def = pickMetaWhisperLine('esc1', { rng: () => 0 });
        assert.equal(def, DEFAULT_META_WHISPER_POOLS.esc1[0]);

        const custom = pickMetaWhisperLine('reloadRepeat', {
            customPools: { reloadRepeat: '别刷了第{count}次|放弃吧第{count}次' },
            count: 3,
            rng: () => 0.9,
        });
        assert.equal(custom, '放弃吧第3次');
    });
});