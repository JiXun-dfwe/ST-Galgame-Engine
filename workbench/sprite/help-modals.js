import { DEFAULT_DIRECTOR_PROMPT_TEMPLATE } from '../../core/prompt-injector.js';
import { openModalDialog, closeModalDialog, bindBackdropClose } from '../../ui/modal.js';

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
                        <div class="stge-block-title">酒馆全局宏（可直接在预设条目、世界书、角色卡中单独注入）</div>
                        <div><code>{{stge_director_prompt}}</code>：演出脚本指令规范整块（不含当前舞台状态；配合关闭自动注入可自由控制插入顺序）</div>
                        <div><code>{{stge_backgrounds}}</code>：可用场景背景标签约束块（受「隐藏背景标签」开关控制）</div>
                        <div><code>{{stge_audio_tags}}</code>：音频参考标签块（BGM/AMB/SFX，受「不注入音频标签」开关控制）</div>
                        <div><code>{{stge_stage_state}}</code>：当前舞台状态整块（跟随自定义舞台状态模板或默认稀疏输出）</div>
                    </div>
                    <div class="stge-wb-block" style="margin-bottom:8px;">
                        <div class="stge-block-title">脚本规范与资源块变量（演出脚本模板与舞台状态模板均可使用）</div>
                        <div><code>{{expressions_block}}</code>：可用角色表情整块（开启「精简表情提示」时自动省略整行）</div>
                        <div><code>{{expressions}}</code>：当前有效角色与用户角色的可用表情标签列表</div>
                        <div><code>{{expression_hint}}</code>：开启「不注入表情标签」时输出的情绪词简短提示</div>
                        <div><code>{{costumes_block}}</code>：已登记的角色服装目录列表（用于 <code>@costume</code> 换装，无配置时省略整行）</div>
                        <div><code>{{backgrounds_block}}</code>：背景标签块（开启「隐藏背景标签」时自动省略整行）</div>
                        <div><code>{{backgrounds}}</code>：已知背景标签列表，最多取前 60 个</div>
                        <div><code>{{audio_tags_block}}</code>：音频参考标签整块（仅配置了音频且未开启「不注入音频标签」时输出）</div>
                        <div><code>{{bgm_tags}}</code> / <code>{{amb_tags}}</code> / <code>{{sfx_tags}}</code>：已配置的 BGM / 环境音 / 音效参考标签列表</div>
                        <div><code>{{transitions}}</code>：可用的切景过渡预设</div>
                    </div>
                    <div class="stge-wb-block" style="margin-bottom:8px;">
                        <div class="stge-block-title">舞台状态变量（舞台状态模板与演出脚本模板均可使用）</div>
                        <div><code>{{bg}}</code> / <code>{{bgm}}</code> / <code>{{amb}}</code>：当前背景、BGM、环境音标签</div>
                        <div><code>{{camera}}</code> / <code>{{filter}}</code> / <code>{{weather}}</code>：当前镜头缩放平移、滤镜、天气氛围状态</div>
                        <div><code>{{portrait}}</code> / <code>{{cg}}</code>：当前特写窗角色表情、剧情 CG 状态与描述</div>
                        <div><code>{{ui}}</code> / <code>{{cinema}}</code> / <code>{{vignette}}</code> / <code>{{overlay}}</code> / <code>{{eyelid}}</code>：界面显隐、电影黑边、晕影、叠层、眼睑状态</div>
                        <div><code>{{on_stage}}</code> / <code>{{off_stage}}</code>：当前在场 / 未出场有效角色卡（群聊有禁言成员时自动排除未禁言主控/旁白卡，无卡 NPC 不计入）</div>
                        <div><code>{{pov}}</code> / <code>{{last_speaker}}</code>：当前视角（玩家 / 角色名 / 上帝视角）、上一位说话的角色名</div>
                    </div>
                    <div class="stge-wb-block" style="margin-bottom:8px;">
                        <div class="stge-block-title">指令编译与模块化宏（演出脚本模板专用）</div>
                        <div><code>{{shared_params}}</code>：公共参数速查行（自动汇总多条启用指令共用的站位/景深/景别/lines=N 等枚举）</div>
                        <div><code>{{directives_block}}</code>：按分类自动编译的核心指令、联动指令（<code>@thought</code>/<code>@cg</code>/音频，随对应功能开关自动显隐）、已启用演出指令与自定义指令</div>
                        <div><code>{{stage_state}}</code> / <code>{{snapshot}}</code>：当前舞台状态整块（<code>{{snapshot}}</code> 额外附带剧情锚点摘要）</div>
                        <div><code>{{slide_param}}</code> / <code>{{slide_hide_param}}</code> / <code>{{silhouette_param}}</code>：按指令开关动态拼接的动画/剪影参数片段</div>
                    </div>
                    <div class="stge-wb-block" style="margin-bottom:8px;">
                        <div class="stge-block-title">接管、选项催促与剧情节点变量</div>
                        <div><code>{{pickedOption}}</code> / <code>{{anchor}}</code>：楼中分支承接模板中玩家选中的选项文本与锚点名</div>
                        <div><code>{{streak}}</code> / <code>{{threshold}}</code>：选项催促模板中连续未出 <code>@choice</code> 的楼层数与触发阈值</div>
                        <div><code>{{exits_list}}</code>：剧情节点出口提示模板中的可用出口列表</div>
                        <div><code>{{vars}}</code> / <code>{{vars_json}}</code> <code>{{vars_rules}}</code> <code>{{vars_lines}}</code>：当前楼层与世界书定义的变量实时 JSON、范围说明与更新规则</div>
                    </div>
                    <div class="stge-wb-block">
                        <div class="stge-block-title">CG / ComfyUI 生图工作流变量</div>
                        <div><code>{{PROMPT}}</code> / <code>{{REF_IMAGE}}</code>：ComfyUI 工作流生图正向提示词与上传参考图文件名</div>
                        <div><code>{{chars}}</code> / <code>{{desc}}</code> / <code>{{style}}</code>：剧情 CG 生图提示词模板中的出场角色、画面描述与画风</div>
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
