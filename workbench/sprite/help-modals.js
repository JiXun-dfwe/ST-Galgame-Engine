import { DEFAULT_DIRECTOR_PROMPT_TEMPLATE } from '../../core/prompt-injector.js';
import { escHtml, openModalDialog, closeModalDialog, bindBackdropClose } from '../../ui/floor-controls.js';

export function createHelpModals({ getSettings, runtime }) {
function openMacroHelpModal() {
    let dialog = document.getElementById('stge-macro-help-modal');
    if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'stge-macro-help-modal';
        dialog.className = 'stge-wb-dialog';
        dialog.innerHTML = `
            <div class="stge-wb-window" style="width:min(680px,92vw);height:auto;max-height:82vh;">
                <div class="stge-wb-header">
                    <div class="stge-wb-title"><i class="fa-solid fa-circle-question"></i> 宏与模板变量说明</div>
                    <button type="button" class="menu_button stge-wb-close" style="margin-left:auto;" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="stge-wb-body" style="font-size:0.88em;line-height:1.55;">
                    <div class="stge-wb-block" style="margin-bottom:8px;">
                        <div class="stge-block-title">脚本规范变量</div>
                        <div><code>{{expressions}}</code>：当前在场角色与用户角色的可用表情标签列表</div>
                        <div><code>{{costumes_block}}</code>：已登记的角色服装目录列表（用于 @costume 换装）</div>
                        <div><code>{{backgrounds_block}}</code>：背景标签块（开启精简/模糊匹配时自动省略整行）</div>
                        <div><code>{{backgrounds}}</code>：已知背景标签列表，最多取前 60 个（兼容旧模板）</div>
                        <div><code>{{bgm_tags}}</code>：内置 BGM 参考标签</div>
                        <div><code>{{amb_tags}}</code>：内置环境音参考标签</div>
                        <div><code>{{sfx_tags}}</code>：内置音效参考标签</div>
                        <div><code>{{transitions}}</code>：可用的切景过渡预设</div>
                    </div>
                    <div class="stge-wb-block" style="margin-bottom:8px;">
                        <div class="stge-block-title">舞台状态变量</div>
                        <div><code>{{bg}}</code>：当前背景标签</div>
                        <div><code>{{bgm}}</code>：当前 BGM 标签</div>
                        <div><code>{{amb}}</code>：当前环境音标签</div>
                        <div><code>{{camera}}</code>：当前镜头缩放与平移状态</div>
                        <div><code>{{portrait}}</code>：当前特写窗角色与表情</div>
                        <div><code>{{cg}}</code>：当前剧情 CG 状态与描述</div>
                        <div><code>{{on_stage}}</code>：当前在场角色及表情、站位、景深、剪影、服装</div>
                        <div><code>{{off_stage}}</code>：已知但当前未出场角色列表</div>
                        <div><code>{{last_speaker}}</code>：上一位说话的角色名</div>
                    </div>
                    <div class="stge-wb-block" style="margin-bottom:8px;">
                        <div class="stge-block-title">模块化条件宏（按功能开关自动显隐）</div>
                        <div><code>{{shared_params}}</code>：公共参数速查行（自动汇总多条启用指令共用的站位/景深/景别/lines=N 等枚举）</div>
                        <div><code>{{directives_block}}</code>：按分类自动编译的核心指令、联动指令（<code>@thought</code>/<code>@cg</code>/音频，随对应功能开关自动显隐）、已启用演出指令与自定义指令（均可在指令库中自定义规则）</div>
                        <div><code>{{audio_tags_block}}</code>：音频参考标签列表（仅配置了音频时输出）</div>
                        <div><code>{{stage_state}}</code>：当前舞台状态整块（含背景、音频、镜头、在场/未出场角色）</div>
                        <div><code>{{vars}}</code>（舞台状态宏）/ <code>{{vars_json}}</code> <code>{{vars_rules}}</code> <code>{{vars_lines}}</code>（变量状态宏）：当前楼层与世界书定义的变量实时 JSON、范围说明与更新规则</div>
                    </div>
                    <div class="stge-wb-block">
                        <div class="stge-block-title">ComfyUI 工作流变量</div>
                        <div><code>{{PROMPT}}</code>：生图正向提示词</div>
                        <div><code>{{REF_IMAGE}}</code>：上传到 ComfyUI 的参考图文件名</div>
                    </div>
                </div>
            </div>
        `;
        dialog.querySelector('.stge-wb-close').addEventListener('click', () => closeModalDialog(dialog));
        bindBackdropClose(dialog);
        document.body.appendChild(dialog);
    }
    openModalDialog(dialog);
}

async function openPromptPreviewModal() {
    let dialog = document.getElementById('stge-prompt-preview-modal');
    if (!dialog) {
        dialog = document.createElement('dialog');
        dialog.id = 'stge-prompt-preview-modal';
        dialog.className = 'stge-wb-dialog';
        dialog.innerHTML = `
            <div class="stge-wb-window" style="width:min(760px,94vw);height:auto;max-height:84vh;">
                <div class="stge-wb-header">
                    <div class="stge-wb-title"><i class="fa-solid fa-eye"></i> 当前实际注入提示词预览</div>
                    <span id="stge-prompt-preview-meta" class="stge-scope-badge" style="margin-left:6px;"></span>
                    <div style="margin-left:auto;display:flex;align-items:center;gap:6px;flex-shrink:0;">
                        <button type="button" class="menu_button" id="stge-prompt-preview-copy" style="width:auto;white-space:nowrap;display:inline-flex;align-items:center;gap:5px;padding:4px 10px;margin:0;" title="复制到剪贴板"><i class="fa-solid fa-copy"></i><span>复制</span></button>
                        <button type="button" class="menu_button stge-wb-close" style="margin-left:0 !important;" title="关闭"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                </div>
                <div class="stge-wb-body" style="padding:10px;">
                    <div class="stge-row-gap" style="margin-bottom:8px;">
                        <button type="button" class="menu_button is-active" data-preview-mode="director" style="width:auto;white-space:nowrap;padding:4px 12px;margin:0;">演出脚本注入</button>
                        <button type="button" class="menu_button" data-preview-mode="prefetch" style="width:auto;white-space:nowrap;padding:4px 12px;margin:0;">接管预热预览</button>
                    </div>
                    <textarea id="stge-prompt-preview-text" class="text_pole" readonly rows="20" style="width:100%;font-family:monospace;font-size:0.85em;line-height:1.5;resize:vertical;"></textarea>
                </div>
            </div>
        `;
        dialog.querySelector('.stge-wb-close').addEventListener('click', () => closeModalDialog(dialog));
        dialog.querySelector('#stge-prompt-preview-copy').addEventListener('click', async () => {
            const text = dialog.querySelector('#stge-prompt-preview-text')?.value || '';
            try {
                await navigator.clipboard.writeText(text);
                window.toastr?.success('已复制到剪贴板', 'ST Galgame Engine');
            } catch {
                window.toastr?.warning('复制失败，请手动全选复制', 'ST Galgame Engine');
            }
        });
        bindBackdropClose(dialog);
        document.body.appendChild(dialog);
    }

    const metaEl = dialog.querySelector('#stge-prompt-preview-meta');
    const textEl = dialog.querySelector('#stge-prompt-preview-text');
    const loadMode = async (mode) => {
        dialog.querySelectorAll('[data-preview-mode]').forEach(b => b.classList.toggle('is-active', b.dataset.previewMode === mode));
        if (mode === 'prefetch') {
            const pf = runtime.takeoverPrefetcher?.buildPrefetchPreview?.();
            if (metaEl) metaEl.textContent = pf?.meta || '接管预热预览';
            if (textEl) textEl.value = pf?.text || '（预热模块尚未就绪）';
            return;
        }
        if (textEl) textEl.value = '正在生成当前注入提示词预览...';
        try {
            const res = await runtime.promptInjector?.previewComposedPrompt?.();
            const statusText = !res?.enabled
                ? '插件总开关已关闭'
                : (res?.injectPrompt ? `自动注入已开启 · ${res.locationLabel || ('深度 ' + res.injectDepth)} · ${res.charCount ?? (res.directorPrompt?.length || 0)} 字符` : `自动注入已关闭（预渲染 · ${res?.charCount ?? (res?.directorPrompt?.length || 0)} 字符）`);
            if (metaEl) metaEl.textContent = statusText;
            if (textEl) textEl.value = res?.directorPrompt || '（当前无注入内容）';
        } catch (err) {
            if (metaEl) metaEl.textContent = '预览失败';
            if (textEl) textEl.value = `生成预览失败: ${err.message}`;
        }
    };
    if (!dialog.dataset.stgePreviewTabsBound) {
        dialog.dataset.stgePreviewTabsBound = '1';
        dialog.querySelectorAll('[data-preview-mode]').forEach((btn) => {
            btn.addEventListener('click', () => loadMode(btn.dataset.previewMode || 'director'));
        });
    }
    openModalDialog(dialog);
    await loadMode('director');
}
    return { openMacroHelpModal, openPromptPreviewModal };
}
