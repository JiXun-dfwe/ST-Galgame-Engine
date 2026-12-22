export const DOC_PAGES = [
    {
        id: 'overview',
        title: '简介与快速上手',
        lead: '将 SillyTavern 聊天实时演译为带立绘差分、背景灯光、镜头运镜、多角色 TTS 与分支选项的 Galgame 演出引擎。',
        html: `
<h2>核心特性</h2>
<ul>
    <li><strong>零侵入原生舞台</strong>：直接驱动 SillyTavern 背景层与内置多角色立绘舞台（#stge-stage），不破坏原有聊天记录。</li>
    <li><strong>统一 <code>@指令</code> 演出脚本</strong>：在 <code>&lt;vn_script&gt;...&lt;/vn_script&gt;</code> 内用声明式指令控制场景、角色、镜头、音频、特效、分支与变量。</li>
    <li><strong>一体化工作台</strong>：内置立绘差分生成与去背、背景/音频池管理、多角色 TTS 与音频剪辑、CG 相册、指令库与作用域配置。</li>
    <li><strong>实时流式演译</strong>：支持流式逐句打字机、N+1 语音静默预加载、分支接管预热与楼层快照回溯。</li>
</ul>

<h2>安装与启用</h2>
<ol>
    <li>将仓库放入 SillyTavern 第三方扩展目录：<code>public/scripts/extensions/third-party/ST-Galgame-Engine</code>。</li>
    <li>重启或刷新 SillyTavern，在扩展面板找到 <strong>ST Galgame Engine</strong> 并勾选启用。</li>
    <li>推荐同时启用 <code>expressions</code>（立绘）与 <code>regex</code>（正则清理）扩展；按需配置本地代理（如生图、音频、GPT-SoVITS）。</li>
</ol>

<div class="callout tip">
    <strong>首次使用建议</strong>
    打开任意角色对话，点击消息右上角「工作台」按钮（场记板图标）：先在 <strong>脚本提示词</strong> 确认已开启导演提示词注入，再去 <strong>背景 / 音频 / TTS</strong> 绑定常用资源即可开玩。
</div>

<h2>同步文档数据</h2>
<p>本站的指令速查与在线自查直接复用扩展核心解析器（<code>core/directive-registry.js</code> 与 <code>core/script-parser.js</code>）。修改核心指令后，在仓库根目录执行以下命令同步后再提交即可：</p>
<pre><code>node scripts/sync-docs.mjs</code></pre>
`
    },
    {
        id: 'syntax',
        title: '演出脚本语法',
        lead: '所有演出内容包裹在 <vn_script>...</vn_script> 标签内，支持位置参数、key=value 具名参数、句中内联指令与 lines=N 自动复位。',
        html: `
<h2>基本结构</h2>
<pre><code>&lt;vn_script&gt;
@bg(classroom_sunset, crossfade)
@bgm(daily_soft)
@show(Alice, 微笑, left, close)
Alice(微笑)：「放学后的教室，总觉得格外安静呢。」
@camera(zoom=1.3, pan=left, lines=2)
Alice(害羞)：「那个……@anim(Alice, flinch) @wait(400)其实我一直想问你一件事。」
（她的指尖轻轻攥紧了书包带。）
&lt;/vn_script&gt;</code></pre>

<h2>对白、独白与旁白</h2>
<table class="doc-table">
    <thead><tr><th>类型</th><th>写法</th><th>说明</th></tr></thead>
    <tbody>
        <tr><td>对白</td><td><code>角色名(表情)：「台词」</code></td><td>支持中英文冒号与括号；省略表情沿用上一句表情</td></tr>
        <tr><td>角色独白</td><td><code>角色名(表情)：（内心独白）</code></td><td>全角括号包裹，需开启内心独白模式或 <code>@thought</code></td></tr>
        <tr><td>旁白</td><td>直接写纯文本行</td><td>无说话人，居中或按旁白样式显示</td></tr>
    </tbody>
</table>

<h2>参数规则与通用修饰</h2>
<ul>
    <li><strong>位置参数 + 具名参数混写</strong>：例如 <code>@camera(zoom=1.4, pan=left, motion=dolly_zoom, lines=2)</code> 或 <code>@shake(heavy, target=stage)</code>。</li>
    <li><strong>内联指令</strong>：标记为「支持内联」的指令（如 <code>@wait</code>、<code>@sfx</code>、<code>@anim</code>、<code>@camera</code>、<code>@shake</code>）可直接嵌在台词中间，打字机走到对应字位置时精准触发。</li>
    <li><strong><code>lines=N</code> 自动复位</strong>：标记为「支持 lines=N」的持久镜头/氛围/音频滤镜指令，附加 <code>lines=N</code> 后会在经过 N 句阻塞台词（或本楼结束）时自动复原，无需手写关闭指令。</li>
    <li><strong>嵌套与随机</strong>：支持 <code>@rand(A, B, C)</code> 确定性随机选一，也支持在参数中嵌套内联指令或自定义组合指令。</li>
</ul>

<div class="callout warn">
    <strong>关于默认关闭的指令</strong>
    共有 20 条进阶指令（如 <code>@if</code>、<code>@roll</code>、<code>@lock</code>、<code>@timer</code>、<code>@spotlight</code>、<code>@bg_blur</code> 以及全部 Meta 入侵指令）默认关闭，不会自动注入提示词。可在工作台 <strong>指令库</strong> 勾选开启。
</div>
`
    },
    {
        id: 'workbench',
        title: '工作台 8 大模块',
        lead: '点击消息右上角场记板按钮打开 STGE 工作台，覆盖从素材生产到提示词注入的完整链路。',
        html: `
<table class="doc-table">
    <thead><tr><th>标签页</th><th>核心用途</th></tr></thead>
    <tbody>
        <tr><td><strong>立绘差分</strong></td><td>以参考图批量生成多表情立绘、一键自动抠图去背、色调亮度统一、写入角色目录与服装目录切换。</td></tr>
        <tr><td><strong>背景工作台</strong></td><td>管理「背景标签 → 图片/目录」映射，支持本地图库、代理搜图、AI 生图，支持按角色/群聊作用域独立绑定。</td></tr>
        <tr><td><strong>音频工作台</strong></td><td>维护 <code>bgm</code> / <code>amb</code> / <code>sfx</code> 三轨标签池，支持多曲随机轮换、试听收藏与作用域隔离。</td></tr>
        <tr><td><strong>多角色 TTS</strong></td><td>全局管理角色音色、情绪映射、语速与台词配色，内置波形剪辑器制作 GPT-SoVITS 参考音频。</td></tr>
        <tr><td><strong>生图与 CG</strong></td><td>配置生图接口、提示词模板与事件 CG 触发规则。</td></tr>
        <tr><td><strong>脚本提示词</strong></td><td>自定义导演主提示词、舞台状态模板、变量状态模板、接管预热与选项催促模板，支持按角色/群聊覆盖。</td></tr>
        <tr><td><strong>CG 相册</strong></td><td>按角色或路线浏览、放大、管理已收录的剧情事件 CG。</td></tr>
        <tr><td><strong>指令库</strong></td><td>开关内置可选指令、覆写任意指令的提示词说明、创建 <code>$1/$2</code> 自定义组合宏指令。</td></tr>
    </tbody>
</table>

<h2>作用域机制（全局 vs 角色/群聊）</h2>
<p>背景映射、音频池、指令库配置与脚本提示词均支持 <strong>全局默认</strong> 与 <strong>当前角色/群聊独立绑定</strong>，并可通过面板内的「导入配置」在不同作用域之间合并或覆盖迁移；多角色 TTS 音色与配色为全局共享。</p>
`
    },
    {
        id: 'advanced',
        title: '进阶机制（变量、分支与 Meta）',
        lead: '深入使用 3 层变量、分支接管预热、条件/掷骰/锁/计时器与第四面墙演出。',
        html: `
<h2><code>@var</code> 变量桥接（MVU + 酒馆原生变量）</h2>
<table class="doc-table">
    <thead><tr><th>写法</th><th>作用域</th><th>典型用途</th></tr></thead>
    <tbody>
        <tr><td><code>@var(好感度, +5)</code></td><td>桥接 MVU（<code>window.Mvu</code> <code>stat_data</code>）</td><td>常规剧情数值，由 MVU 管理初始化、楼层快照与 EJS 注入</td></tr>
        <tr><td><code>@var(local:已看过彩蛋, true)</code></td><td>当前聊天持久化（酒馆原生）</td><td>跨分支保留记忆（如真结局钥匙、周目计数）</td></tr>
        <tr><td><code>@var(global:通关数, +1)</code></td><td>全局跨聊天持久化（酒馆原生）</td><td>多周目/跨角色卡联动数据</td></tr>
    </tbody>
</table>
<p>无前缀的 <code>@var(...)</code> 统一桥接至 MVU 插件，变量初始化（<code>[InitVar]</code>）、状态展示与更新规则请在 MVU 及世界书中维护。</p>

<h2>分支与接管预热（<code>@choice</code> + <code>@branch</code>）</h2>
<pre><code>@choice(牵住她的手, 沉默转身, anchor=天台抉择)
@branch(牵住她的手)
@var(好感度, +10)
Alice(害羞)：「诶……突然这么主动，会让人不知所措的啦。」
@endbranch
@branch(沉默转身)
Alice(悲伤)：「……这样啊，那明天见吧。」
@endbranch</code></pre>
<p>启用接管预热后，玩家在阅读当前分支缓冲台词时，引擎会在后台携带选定分支的变量模拟结果静默预生成下一楼，并自动剔除未选中的 <code>@branch</code> 历史文本以节省上下文。</p>

<h2>镜头与视觉演出升级</h2>
<ul>
    <li><strong><code>@camera</code> 变焦范围</strong>：支持 <code>zoom=1.0~1.6</code>，默认带前后景差速缩放（背景走立绘缩放增量的 72%、位移的 62%）以呈现空间纵深感。</li>
    <li><strong><code>motion</code> 运镜预设</strong>：<code>slow_push</code>（缓推）、<code>slow_pull</code>（缓拉）、<code>dolly_zoom</code>（希区柯克眩晕变焦）、<code>snap_in</code>（急推过冲 + 追焦脉冲）。</li>
    <li><strong>独立扩展开关</strong>：鼠标微视差景深已收进扩展面板开关（<code>鼠标微视差景深</code>），无需在脚本里写指令。</li>
</ul>

<h2>条件、掷骰、锁、计时器与 Meta</h2>
<ul>
    <li><strong>流程控制</strong>：<code>@if</code> / <code>@else</code> / <code>@endif</code>、<code>@show_if</code> / <code>@hide_if</code>（控制选项显隐）、<code>@roll(1d20, dice)</code>（支持内联嵌套与确定性单次掷骰）。</li>
    <li><strong>限时抉择</strong>：<code>@timer(10, 2)</code> 为紧随其后的 <code>@choice</code> 挂上倒计时，超时后自动选中默认项并永久记录。</li>
    <li><strong>条件锁</strong>：<code>@lock(key_id, 解锁提示)</code> 锁定分支或剧情，需通过 <code>local:keys</code> 匹配对应钥匙解锁。</li>
    <li><strong>第四面墙 Meta 演出</strong>：包含 <code>@meta_whisper</code>、<code>@ui_hijack</code>、<code>@cursor</code>、<code>@choice_tamper</code>、<code>@backlog_glitch</code>、<code>@window_title</code> 等，默认全部关闭，可在指令库按需启用。</li>
</ul>
`
    },
    {
        id: 'controls',
        title: '界面操作与排错',
        lead: '消息右上角按钮、剧情回顾、分支树、指令诊断与常见问题排查。',
        html: `
<h2>消息右上角按钮一览</h2>
<ul>
    <li><strong>工作台（场记板）</strong>：打开 STGE 8 标签页工作台。</li>
    <li><strong>TTS 喇叭</strong>：暗态表示未生成；转圈表示生成中；纯白高亮表示已有缓存（单击重播，长按强制重新生成）；纯白微光声波表示正在播放（单击停止）。</li>
    <li><strong>剧情回顾</strong>：按楼层查看清洗后的对白/旁白、回放单句 TTS、查看/收藏单句音频与 CG，支持点击台词精准跳转到对应楼层与句位。</li>
    <li><strong>分支树</strong>：可视化查看当前聊天的分支拓扑与未探索选项。</li>
    <li><strong>指令诊断</strong>：当前楼层出现语法错误或未知指令时高亮提示，点击可查看出错行与原文。</li>
</ul>

<h2>常见问题排查</h2>
<table class="doc-table">
    <thead><tr><th>现象</th><th>排查方向</th></tr></thead>
    <tbody>
        <tr><td>AI 输出了指令但没生效</td><td>先去 <a href="#checker">在线命令自查</a> 粘贴原文检查语法；再确认该指令在工作台「指令库」是否处于开启状态。</td></tr>
        <tr><td>背景/立绘不显示</td><td>检查背景标签是否在「背景工作台」映射，立绘名与表情名是否与角色目录一致（支持模糊匹配，但目录需先存在）。</td></tr>
        <tr><td>镜头放大卡顿或跳变</td><td>确保未在其他自定义 CSS 中覆盖 <code>#bg1</code> 的 <code>transition</code> 简写；尽量用 <code>@camera</code> 搭配显式 <code>@bg_blur</code>。</td></tr>
        <tr><td>TTS 点击无声音</td><td>确认已在「多角色 TTS」绑定角色音色，且本地 GPT-SoVITS / 音频代理服务已启动。</td></tr>
    </tbody>
</table>
`
    },
    {
        id: 'director-handbook',
        title: '导演演出与指令实战手册',
        lead: '以「我」为主视角，把 @ 指令当成摄影机、灯光师、拟音师与舞台机关——含 @pov 任意角色换视角、10 套黄金组合拳、进阶与第四面墙玩法及世界书模板。',
        html: `
<div class="callout tip">
<p>这不是一份冰冷的 API 字段清单，而是一本写给<strong>制卡作者</strong>与<strong>舞台导演 AI</strong> 的实战手册。</p>
<p>它的目标只有一个：让 <code>@</code> 指令不再是机械堆砌的代码标签，而是真正服务于情绪、呼吸感、构图与沉浸体验的<strong>摄影机、灯光师、拟音师与舞台机关</strong>。</p>
</div>

<h2>前言：导演的第一课——为什么 AI 总是把指令用得“像说明书”</h2>

<p>许多视觉小说脚本读起来生硬，并不是 AI 不认识 <code>@</code> 指令，而是它把指令当成了“每回合必须交差的特效任务”：一说话就震屏，一害羞就飘爱心，一转场就重复刷 <code>@bg</code> 和 <code>@bgm</code>。</p>

<p>真正顶级的舞台效果，来自四个底层观念：</p>

<ol>
<li><strong>视听去冗余，让画面替文字说话</strong>：当 <code>@anim(林浅, step_back)</code>、<code>@wait(0.7)</code> 与 <code>@expr(林浅, 移开视线)</code> 已经演出了她的退缩与迟疑，旁白就无需再写“她震惊地向后退了一步，眼神躲闪地移开了视线”。文字负责写镜头拍不到的温度、气味与心绪，指令负责把动作和停顿演出来。</li>
<li><strong>克制才有爆点</strong>：日常段落保持画面干净、运镜轻柔，把 <code>dolly_zoom</code>、<code>flash</code>、<code>vignette(red)</code>、<code>cg</code> 留给真正的情绪转折。平时越克制，爆点到来时玩家的体感冲击就越强。</li>
<li><strong>用“组合拳”代替单点特效</strong>：单独一个 <code>@vignette(dark)</code> 只是画面变暗；但 <code>@bgm_filter(muffled, lines=3)</code> + <code>@sfx_loop(heartbeat, lines=3)</code> + <code>@camera(dutch=left, zoom=1.12, lines=3)</code> + <code>@vignette(dark, lines=3)</code> 叠加在一起，瞬间就是令人窒息的心理压迫。</li>
<li><strong>按题材双向裁剪，绝不一股脑全开</strong>：清冷纯爱作品主动关闭 <code>shake</code>、<code>flash</code>、<code>overlay</code> 等过激特效；悬疑解谜作品开启 <code>@if</code>、<code>@lock</code>、<code>@timer</code>、<code>@spotlight</code>；第四面墙心理恐怖作品再解禁 Meta 入侵指令。工具箱越精准，AI 的演出品味就越稳。</li>
<li>**以「我」为摄影机，用 <code>@pov</code> 打开叙事上限**：视觉小说默认以第一人称「我」为主视角——台词写 <code>我：「……」</code>，旁白写「我」的所见所感；需要双线、罗生门、对手独白或群像全景时，再用 <code>@pov(任意角色)</code> 或 <code>@pov(omniscient)</code> 精准移交镜头。</li>
</ol>

<h2>第一章：基础文法与四项底层引擎机制</h2>

<p>在学习组合技之前，先吃透 STGE 解析与执行 <code>&lt;vn_script&gt;</code> 的四个核心机制——很多高级玩法正是建立在它们之上。</p>

<h3>1.1 <code>&lt;vn_script&gt;</code> 剧本行结构</h3>

<p>演出正文统一包裹在 <code>&lt;vn_script&gt;...&lt;/vn_script&gt;</code> 内部，支持四种自然行语法：</p>

<ul>
<li><strong>默认主视角（第一人称「我」）</strong>：视觉小说默认透过<strong>「我」</strong>的眼睛看舞台、听声音、感受情绪。「我」的台词直接写 <code>我：「台词」</code>（默认不占中央立绘位），配合 <code>@pov(角色名)</code> 可随时把「我」无缝切换给任意角色。</li>
<li><strong>角色对白</strong>：<code>角色名(表情)：「台词」</code>。同一角色连续发言时，后续行可简写为 <code>(表情)「台词」</code> 或 <code>「台词」</code>。</li>
<li><strong>角色心声</strong>：<code>角色名(表情)：（心声内容）</code> 或独占一行 <code>@thought(角色名, 内容, expr=表情)</code>。</li>
<li><strong>第一人称心声</strong>：直接写 <code>（心声内容）</code>。引擎会自动将其归属给当前的「我」（默认玩家，或 <code>@pov(角色名)</code> 指定的任意视角角色），并隐藏外层括号以心声样式渲染。</li>
<li><strong>旁白叙述</strong>：直接写纯文本行，优先使用第一人称感官（我看到的构图、听到的停顿、手心的温度），与对白交替推进，每行保持 1–2 句。</li>
</ul>

<h3>1.2 机制一：<code>lines=N</code> 临时状态自动复位</h3>

<p>带有临时持续特性的镜头、光影、声场与入侵指令，都支持追加 <code>lines=N</code> 参数。它表示“<strong>播完 N 句台词/旁白后自动平滑复原</strong>”（若本楼层剩余句数不足 N，也会在本楼结束时兜底复位），彻底解放 AI 手动写 <code>off</code> / <code>reset</code> 的记忆负担。</p>

<p>支持 <code>lines=N</code> 的内置指令共有 <strong>14 条</strong>：</p>

<table class="doc-table">
<thead><tr><th>分类</th><th>支持 <code>lines=N</code> 的指令</th><th>典型临时演出用途</th></tr></thead>
<tbody>
<tr><td>场景与角色</td><td><code>@bg_blur</code>、<code>@silhouette</code>、<code>@portrait</code></td><td>短暂浅景深聚焦、两句黑影悬念、两句画外特写窗</td></tr>
<tr><td>镜头与光影</td><td><code>@camera</code>、<code>@cinema</code>、<code>@filter</code>、<code>@weather</code>、<code>@vignette</code>、<code>@overlay</code>、<code>@spotlight</code></td><td>缓推两句、回忆滤镜三句、短暂压迫暗角、单人聚光灯</td></tr>
<tr><td>声音声场</td><td><code>@sfx_loop</code>、<code>@bgm_filter</code>、<code>@bgm_vol</code></td><td>短暂心跳循环、隔门闷音两句、压低音乐听耳语</td></tr>
<tr><td>入侵特效</td><td><code>@ui_hijack</code>、<code>@cursor</code>、<code>@backlog_glitch</code></td><td>短暂改标题/按钮、视线跟踪两句、短暂污染回看</td></tr>
</tbody>
</table>

<p><strong>实用原则</strong>：长驻状态（如整场雨夜的 <code>@weather(rain)</code>、整段回忆的 <code>@filter(sepia)</code>）省略 <code>lines</code>；只在某几句台词间生效的情绪峰值（如心跳、闷音、缓推、暗角）一律带上 <code>lines=2</code> 或 <code>lines=3</code>。</p>

<h3>1.3 机制二：句内内联卡点（Inline Execution）</h3>

<p>大部分角色动作、镜头特效、音频与节奏指令（如 <code>@wait</code>、<code>@expr</code>、<code>@anim</code>、<code>@sfx</code>、<code>@camera</code>、<code>@speed</code>、<code>@textstyle</code>、<code>@flash</code>、<code>@shake</code>、<code>@rand</code> 等）都支持<strong>直接嵌在台词句子中间</strong>，引擎会在打字机逐字敲到该位置时精准触发。</p>

<p>对比一下“独立行”与“句内卡点”的体感差距：</p>

<pre><code>// 普通写法（动作与台词割裂，像念完再做动作）
@expr(林浅, 动摇)
@anim(林浅, flinch)
林浅：「我没事，真的……你别再问了。」

// 句内卡点写法（打字机走到省略号处停顿、变脸、轻颤，呼吸感拉满）
林浅(平静)：「我没事，真的……@wait(0.6)@expr(林浅, 动摇)@anim(林浅, flinch)你别再问了。」</code></pre>

<h3>1.4 机制三：持久状态保持与切景自动清理</h3>

<ul>
<li><strong>跨回合自动保持</strong>：<code>@bg</code>、<code>@bgm</code>、<code>@amb</code>、<code>@show</code>（含站位/表情/景深/景别/服装）在下一回合自动延续。场景、音乐或站位没变时直接接着演，无需重复刷一遍旧状态。</li>
<li><strong>切景自动清理</strong>：触发新的 <code>@bg(...)</code> 时，引擎会自动收起全屏 <code>@cg</code> 并清除残留的 <code>@sfx_loop</code>，避免上一幕的钟表滴答或心跳声串进新场景。</li>
<li><strong>句末自动复位</strong>：<code>@speed</code> 与 <code>@textstyle</code> 仅作用于当前这句台词，句末自动恢复正常语速与字体样式。</li>
<li>**<code>@pov</code> 的特殊规则**：<code>@pov</code> 刻意不支持 <code>lines=N</code>，视角一旦切走就会稳定保持，直到显式写 <code>@pov(reset)</code> 才回到默认主角，防止幕中视角乱跳。</li>
</ul>

<h3>1.5 机制四：默认开启 vs 按题材开启（20 条进阶与 Meta 指令）</h3>

<p>STGE 内置 <strong>66 条</strong> <code>@</code> 指令（含 <code>@branch</code>/<code>@endbranch</code>）。其中常规舞台指令默认开启，而 <strong>20 条进阶流程、聚光灯/背景虚化与 Meta 入侵指令</strong>默认关闭，需要在工作台或配置中按题材显式开启后再交由 AI 使用：</p>

<ul>
<li><strong>进阶视觉（2 条）</strong>：<code>@bg_blur</code>、<code>@spotlight</code></li>
<li><strong>进阶流程与互动（10 条）</strong>：<code>@if</code>、<code>@else</code>、<code>@endif</code>、<code>@show_if</code>、<code>@hide_if</code>、<code>@lock</code>、<code>@timer</code>、<code>@roll</code>、<code>@jump</code>、<code>@node</code>、<code>@slash</code>（共 11 个指令名，其中 <code>if/else/endif</code> 为条件组）</li>
<li><strong>第四面墙 Meta 入侵（8 条）</strong>：<code>@ghost_type</code>、<code>@ui_hijack</code>、<code>@fake_alert</code>、<code>@choice_tamper</code>、<code>@cursor</code>、<code>@toast_whisper</code>、<code>@backlog_glitch</code>、<code>@meta_sense</code></li>
</ul>

<h2>第二章：舞台调度艺术——把每组指令用出“电影感”</h2>

<h3>2.1 空间、站位与角色调度</h3>

<p><strong>核心指令</strong>：<code>@show</code>、<code>@hide</code>、<code>@move</code>、<code>@distance</code>、<code>@frame</code>、<code>@costume</code>、<code>@silhouette</code>、<code>@portrait</code>、<code>@pov</code></p>

<h4>用站位与景深演“心理距离”</h4>

<p>舞台横向支持 7 个标准站位：<code>far_left / left / center_left / center / center_right / right / far_right</code>（也支持百分比定位，内置防重叠解算）；景深支持 <code>far / normal / close</code>；景别支持 <code>full / bust / face / legs</code>（默认 <code>bust</code>）。</p>

<p>不要把角色永远钉死在 <code>center + normal</code>。随着关系推进，用 <code>@move</code> 和 <code>@distance</code> 画出一条可见的距离弧光：</p>

<ul>
<li><strong>初见 / 疏离 / 戒备</strong>：让角色待在 <code>right</code> 或 <code>center_right</code>，配 <code>dist=far</code>，留出大片空背景强调隔阂。</li>
<li><strong>开始对话 / 敞开心扉</strong>：用 <code>@move(角色, center, dist=normal)</code> 自然拉回视觉中心。</li>
<li><strong>摊牌 / 暧昧 / 贴耳低语</strong>：切入 <code>@distance(角色, close)</code>，甚至配合 <code>@frame(角色, face)</code>，让压迫感或心动感扑面而来。</li>
</ul>

<h4>四种景别 <code>@frame</code> 的叙事分工</h4>

<ul>
<li><code>full</code>（全身）：首次登场交代穿搭、换装后展示全身造型（配合 <code>@costume</code>）、或在空旷场景表现孤单感。</li>
<li><code>bust</code>（半身，默认）：日常对白最舒服的黄金比例，兼顾表情与手势。</li>
<li><code>face</code>（大头特写）：极近距离对视、揭穿谎言、强忍泪水的一瞬间。</li>
<li><code>legs</code>（腿部/下身）：极具电影感的留白镜头——用于表现“低头不敢看人”“鞋尖不安地蹭地”“雨中停在眼前的双脚”或悬疑人物先露脚步再现身。</li>
</ul>

<h4><code>@silhouette</code> 剪影与 <code>@portrait</code> 特写窗的妙用</h4>

<ul>
<li><strong>黑影悬念到揭面</strong>：<code>@show(陌生人, pos=center, silhouette=true)</code> 登场压低信息量，等走进灯光下再 <code>@silhouette(陌生人, off)</code> 配合 <code>@sfx(light switch)</code> 揭晓真容。</li>
<li><strong>特写窗的 3 种高阶用法</strong>：<ol><li><strong>隔空通话 / 对讲机</strong>：舞台上只有主角与背景，左上角弹出 <code>@portrait(林浅, expr=担忧, lines=3)</code> 配合 <code>@bgm_filter(radio, lines=3)</code>，立刻做出“接通电话”的画面。</li><li><strong>画外插话 / 偷听反应</strong>：台前两人在争执，用 <code>@portrait(星野, expr=偷笑, lines=1)</code> 闪现门外偷听者的表情。</li><li><strong>第一人称主角露脸</strong>：主角平时不站舞台中央，但在关键瞬间用 <code>@portrait(主角名, expr=决意, lines=2)</code> 给自己一个情绪特写。</li></ol></li>
</ul>

<h4><code>@pov</code>：把「我」交给任意角色，拉满叙事上限</h4>

<p>新版 <code>@pov</code> 可以直接选择<strong>任意已登场角色</strong>作为第一人称「我」的主视角，让同一套舞台瞬间拥有远超传统单线 Galgame 的叙事弹性：</p>

<ul>
<li><strong>默认主角视角（无需显式调用）</strong>：<code>我：「……」</code>、<code>（心声）</code> 与第一人称旁白全部绑定默认玩家角色，画面正中央留给眼前正在对话的她/他。</li>
<li>**任意角色主观视角 <code>@pov(角色名)</code>**：执行后，剧本里的第一人称「我」、无主心声 <code>（……）</code> 与发言人映射都会无缝切换到该角色。切换视角<strong>不会</strong>自动把她的立绘放上台——此时玩家可以真正“借她的眼睛”去看主角和其他人，非常适用于：<ol><li><strong>罗生门 / 同一场戏的双重视角</strong>：刚演完“我”以为她冷漠转身离开，下一幕切 <code>@pov(林浅)</code>，重演她躲在楼梯间强忍委屈的内心独白；</li><li><strong>换人控场 / 幕间番外</strong>：在主线间隙切到配角、反派或青梅竹马视角，让玩家亲历隐藏暗线；</li><li><strong>错位悬疑</strong>：把视角悄悄交给失忆者或“叙述性诡计”角色，让第一人称心声本身成为谜题。</li></ol></li>
<li>**上帝群像视角 <code>@pov(omniscient)</code>**：进入全知群像模式，所有角色（含主角本人）均可同台站位演出；此时角色心声请用 <code>@thought(角色名, 内容, expr=表情)</code> 明确归属，未指定则默认承接上一位说话人。</li>
<li>**切回主角 <code>@pov(reset)</code>**：视角切换刻意不支持 <code>lines=N</code> 自动复位，一旦移交就会稳定保持，直到显式写 <code>@pov(reset)</code> 才回到默认玩家，防止幕中视角乱跳。</li>
</ul>

<h3>2.2 表情、微动作与台词节奏</h3>

<p><strong>核心指令</strong>：<code>@expr</code>、<code>@anim</code>、<code>@wait</code>、<code>@speed</code>、<code>@autonext</code>、<code>@textstyle</code>、<code>@thought</code></p>

<h4>11 种 <code>@anim</code> 物理微动作的情绪词典</h4>

<table class="doc-table">
<thead><tr><th>动作名</th><th>视觉效果</th><th>最佳卡点时机</th></tr></thead>
<tbody>
<tr><td><code>flinch</code></td><td>猛地一颤/畏缩</td><td>被戳中痛处、听见巨响、话锋突变的一瞬间</td></tr>
<tr><td><code>tremble</code></td><td>持续细微颤抖</td><td>强忍恐惧、压抑怒火、寒冷或委屈到发抖</td></tr>
<tr><td><code>lean_in</code></td><td>身体前倾逼近</td><td>好奇探身、压低声音说秘密、逼问或挑衅</td></tr>
<tr><td><code>step_back</code></td><td>后撤半步</td><td>防备、被吓到、突然拉开距离</td></tr>
<tr><td><code>nod</code></td><td>轻轻点头</td><td>答应、认可、故作镇定地附和</td></tr>
<tr><td><code>breath</code></td><td>深呼吸起伏</td><td>整理情绪、欲言又止、松一口气</td></tr>
<tr><td><code>jump</code></td><td>轻跳一惊</td><td>突然被叫到名字、惊喜、呆萌受惊</td></tr>
<tr><td><code>bounce</code></td><td>轻快弹跳</td><td>雀跃、得意、兴冲冲提出主意</td></tr>
<tr><td><code>sway</code></td><td>轻轻摇晃</td><td>困倦、微醺、犹豫不决、哼歌晃身</td></tr>
<tr><td><code>slump</code></td><td>泄气垮下</td><td>认输、疲惫、梦想破灭、无奈叹气</td></tr>
<tr><td><code>collapse</code></td><td>失力倒下</td><td>晕厥、脱力跪倒、重大打击后站立不稳</td></tr>
</tbody>
</table>

<h4>“口是心非”的表情反差法</h4>

<p>最动人的表演往往不是“台词说开心就切开心”，而是<strong>台词、表情、停顿、心声互相错位</strong>：</p>

<ul>
<li>嘴上说着“我没事”，先保持 <code>微笑</code>，在句尾 <code>@wait(0.6)</code> 后悄悄切 <code>@expr(角色, 移开视线)</code> 或接一句 <code>@thought</code> 暴露真实动摇。</li>
<li>先出动作再出词：先 <code>@anim(角色, breath)</code> + <code>@wait(0.5)</code>，再开口说话，人物立刻有了“活人思考的延迟”。</li>
</ul>

<h4><code>@speed</code>、<code>@textstyle</code> 与 <code>@autonext</code> 的节奏魔术</h4>

<ul>
<li><strong>一字一顿的压迫感</strong>：<code>@speed(0.25)</code> 让打字机慢下来，每个字像钉子一样敲在屏幕上。</li>
<li><strong>瞬间砸出的冲击词</strong>：<code>@speed(instant)</code> + <code>@textstyle(shout)</code> 配合 <code>@shake(medium)</code>，让怒吼或惊呼零延迟糊脸。</li>
<li><strong>耳语与回声</strong>：<code>@textstyle(whisper)</code> 字体变轻变细，最适合搭配 <code>@bgm_vol(0.25, fade=0.8, lines=2)</code>；<code>@textstyle(echo)</code> 适合回忆残响、空旷走廊或梦中呼唤；<code>@textstyle(glitch)</code> 适合精神崩坏或电波干扰。</li>
<li>**用 <code>@autonext</code> 演“打断与抢白”**：把 <code>@autonext(delay=0.15)</code> 放在被打断那句台词的句末（或前一行），打字机刚打到破折号就不等玩家点击，立刻被下一句强行截断，戏剧张力瞬间翻倍：</li>
</ul>

<pre><code>林浅(慌乱)：「等等，那件事不是你想的——@autonext(delay=0.1)」
@sfx(slam desk)
@shake(light, target=stage)
星野(生气)：「@speed(instant)@textstyle(shout)够了！别再替他圆谎了！」</code></pre>

<h3>2.3 镜头语言与光影氛围</h3>

<p><strong>核心指令</strong>：<code>@camera</code>、<code>@bg_blur</code>、<code>@spotlight</code>、<code>@cinema</code>、<code>@filter</code>、<code>@weather</code>、<code>@vignette</code>、<code>@overlay</code>、<code>@eyelid</code>、<code>@shake</code>、<code>@flash</code>、<code>@cg</code>、<code>@cg_motion</code></p>

<h4><code>@camera</code> 的 4 种运镜曲线</h4>

<ul>
<li><code>motion=slow_push</code>：缓慢推近。用于暧昧对视、真相渐近、情绪悄悄升温。</li>
<li><code>motion=slow_pull</code>：缓慢拉远。用于告别、抽离、一人独坐空教室的孤寂感。</li>
<li><code>motion=dolly_zoom</code>：希区柯克式滑动变焦。强烈的心理眩晕与认知崩塌，专留给重大反转或惊骇瞬间。</li>
<li><code>motion=snap_in</code>：急推追焦。配合 <code>focus=角色名</code>，像摄影机猛然甩向说话人，适合法庭对峙、抓包或突然回头。</li>
<li>叠加 <code>dutch=left/right</code>（荷兰角倾斜）：画面失衡，天生带着不安、疯狂、醉意或梦境的倾斜感。</li>
</ul>

<h4>浅景深与舞台聚光灯（<code>@bg_blur</code> + <code>@spotlight</code>）</h4>

<p>想做出“喧闹的人群突然退去，眼里只剩眼前这个人”的效果：</p>

<ul>
<li><code>@bg_blur(medium, lines=3)</code> 只虚化背景层，保持前景立绘锐利清晰；</li>
<li>开启 <code>@spotlight(角色名, soft/normal/dramatic, lines=3)</code> 压暗周围与他人、只打亮主角，瞬间把日常舞台变成剧场独白空间。</li>
</ul>

<h4><code>@eyelid</code> 主观眼睑演出</h4>

<ul>
<li>昏迷/入睡：<code>@eyelid(close)</code> 缓缓合眼，趁黑屏切 <code>@bg</code> 与 <code>@amb</code>，再 <code>@eyelid(open)</code> 睁眼醒来。</li>
<li>恍惚/强忍泪水/重逢不敢相信：<code>@eyelid(blink)</code> 眨眼一次，配合在眨眼前后切换立绘表情或让幻影 <code>@hide(角色)</code> 消失，做出“一眨眼人就不见了”的惊艳魔术！</li>
</ul>

<h4>滤镜、粒子与叠层的克制叠法</h4>

<ul>
<li><strong>温润日常</strong>：<code>@weather(dust, intensity=light)</code>（阳光微尘）或 <code>@weather(sakura, intensity=light)</code>，不加过重暗角。</li>
<li><strong>回忆/梦境</strong>：<code>@filter(sepia)</code> 或 <code>@filter(dream)</code> + <code>@cinema(on)</code>（宽银幕黑边），需要胶片感可加 <code>@overlay(film)</code>。</li>
<li><strong>危险/战损</strong>：<code>@vignette(red, lines=3)</code> + <code>@overlay(blood, lines=2)</code> + <code>@flash(red, duration=0.25)</code>。</li>
<li><strong>信号异常/精神污染</strong>：<code>@overlay(scanlines/glitch, lines=2)</code> + <code>@textstyle(glitch)</code>。</li>
<li><strong>剧情高潮 CG</strong>：<code>@cg(林浅, 夕阳天台转身回眸的侧脸, transition=fade)</code> 触发全屏插画，紧接着加一句 <code>@cg_motion(slow_pan)</code> 或 <code>@cg_motion(zoom_in)</code> 让静止画缓缓流动起来，告别幻灯片感。</li>
</ul>

<h3>2.4 声音导演与声场魔术</h3>

<p><strong>核心指令</strong>：<code>@bgm</code>、<code>@amb</code>、<code>@sfx</code>、<code>@sfx_loop</code>、<code>@bgm_filter</code>、<code>@bgm_vol</code></p>

<p>三轨音频各司其职，互相不顶替：</p>

<ol>
<li><strong>BGM（情绪底色）</strong>：切场景不必每次都换 BGM；同一段情绪延续时保留音乐，情绪彻底翻转或进入静默留白时用 <code>@bgm(stop, fade=1.5)</code> 优雅淡出——<strong>“音乐突然停掉”往往比换一首激烈的歌更有杀伤力</strong>。</li>
<li><strong>AMB（空间感）</strong>：雨声、蝉鸣、教室嘈杂、海浪、夜风。一进新场景立刻配一条合适的 <code>@amb</code>，空镜立刻活过来。</li>
<li>**SFX 与 <code>sfx_loop</code>（物理实感）**：<ul><li><code>@sfx</code> 写 1–3 个具体拟音词或音频池标签，嵌在句中卡点（如倒茶、翻书、门响、快门、手机震动）。</li><li><code>@sfx_loop</code> 专门处理不顶替 <code>@amb</code> 的局部循环声：钟表滴答（<code>tick</code>）、心跳（<code>heartbeat</code>）、电流嗡鸣（<code>static</code>），记得带 <code>lines=N</code> 或切景自动清除。</li></ul></li>
</ol>

<p><strong>两个被严重低估的高级声场指令</strong>：</p>

<ul>
<li><code>@bgm_vol(0.25, fade=0.8, lines=2)</code>：不关音乐，而是把 BGM 轻轻压低，让贴耳低语、叹息或一记清脆的 <code>@sfx</code> 浮到最前景。</li>
<li><code>@bgm_filter(muffled / underwater / radio, lines=N)</code>：<ul><li><code>muffled</code>：隔着一扇门听屋里的音乐、戴上耳机、或捂住耳朵。</li><li><code>underwater</code>：溺水、脑中嗡鸣、遭受打击后听觉发闷失真。</li><li><code>radio</code>：老式收音机、广播喇叭、电话听筒另一端。</li></ul></li>
</ul>

<h3>2.5 叙事转场与仪式感阶梯</h3>

<p>按“打断感由轻到重”，选对转场工具能极大提升流畅度：</p>

<table class="doc-table">
<thead><tr><th>级别</th><th>指令</th><th>适用时机</th></tr></thead>
<tbody>
<tr><td>1 级（最轻）</td><td><code>@banner(放学后, sub=旧教学楼三层)</code></td><td>不黑屏、不打断节奏的时间/地点轻提示</td></tr>
<tr><td>2 级（柔和）</td><td><code>@bg(活动室_黄昏, transition=blur_dissolve, caption=夕阳落进窗框的时候)</code></td><td>思绪飘远、温柔切景、回忆滑入</td></tr>
<tr><td>3 级（片头）</td><td><code>@title(第二幕 没寄出的信, sub=Act II)</code></td><td>透出实景柔焦的电影式章节开幕卡</td></tr>
<tr><td>4 级（硬切）</td><td><code>@cutscene(三天后, sub=梅雨季, theme=black)</code></td><td>大跨度时间跳跃、场景彻底切换、黑白幕收束</td></tr>
<tr><td>5 级（凝视）</td><td><code>@caption(那一年夏天，我们谁也没有回头。, style=dark)</code></td><td>隐藏聊天框的居中大字金句独白，用于幕末余韵</td></tr>
</tbody>
</table>

<p>想在开场或高潮给玩家看 2 秒纯净空镜，还可以组合 <code>@ui(hide)</code> → <code>@wait(1.8)</code> → <code>@ui(show)</code>。</p>

<h2>第三章：10 套即抄即用的“黄金组合拳”（以「我」为主视角）</h2>

<p>以下分镜范例均严格遵循引擎语法，可直接作为作品世界书里的导演示范或灵感母版。</p>

<h3>组合 1：清冷纯爱 / 午后留白（克制美学）</h3>

<p><strong>核心思路</strong>：不用任何重特效，只靠微尘粒子、缓慢推镜、停顿与轻微表情反差营造电影呼吸感。</p>

<pre><code>@bg(图书馆_午后, transition=crossfade)
@amb(翻书与微风)
@weather(dust, intensity=light, lines=4)
@show(沈清言, pos=right, expr=平静, dist=far)
窗帘被风吹起一角，阳光落在她手边那本翻旧的借书卡上。
@camera(zoom=1.12, focus=沈清言, motion=slow_push, lines=3)
@bgm_vol(0.45, fade=1.2, lines=3)
沈清言(平静)：「你每次都坐在这个位置。」
@wait(0.7)
@expr(沈清言, 移开视线)
「……@speed(0.55)是因为这里晒不到太阳吗？」
（她没有抬头，但我看见她的指尖在书页边缘停了半秒。）
我：「大概是因为，这里能刚好看见风吹动窗帘。」</code></pre>

<h3>组合 2：暧昧靠近 / 世界静音</h3>

<p><strong>核心思路</strong>：背景虚化 + 景深拉近 + 音量压低 + 耳语字效，把空间收窄到只剩彼此呼吸。</p>

<pre><code>@move(林浅, center, dist=close)
@bg_blur(medium, lines=3)
@bgm_vol(0.25, fade=0.8, lines=3)
@camera(zoom=1.18, motion=slow_push, lines=3)
@anim(林浅, lean_in)
林浅(害羞)：「@speed(0.5)@textstyle(whisper)别动……你领口歪了。」
@wait(0.6)
@sfx(cloth rustle)
指尖隔着衬衫布料轻轻擦过锁骨，空气里突然安静得能听见窗外的蝉鸣。
（我下意识屏住了呼吸，不敢乱动。）
@expr(林浅, 微笑)
林浅：「好了。@wait(0.4)……你心跳好快。」
我：「……一定是空调坏了吧。」</code></pre>

<h3>组合 3：争执升温与抢话打断</h3>

<p><strong>核心思路</strong>：用 <code>@autonext</code> 制造真正的“话没说完就被截断”，配合拍桌音效与瞬间砸出的怒吼。</p>

<pre><code>@show(林浅, pos=center, expr=委屈, dist=normal)
我：「你到底为什么不肯早点告诉我？」
林浅(委屈)：「我只是怕你多想，所以才没告诉你——@autonext(delay=0.12)」
@sfx(desk slam)
@shake(light, target=stage)
@camera(zoom=1.18, focus=林浅, motion=snap_in, lines=2)
我：「@speed(instant)@textstyle(shout)所以你就瞒了我整整三个月？！」
@anim(林浅, flinch)
@expr(林浅, 动摇)
@bgm(stop, fade=0.3)
@wait(0.8)
（话一出口我就后悔了，但空气已经像被那一声拍桌劈成了两半。）</code></pre>

<h3>组合 4：真相撞击 / 意识抽离</h3>

<p><strong>核心思路</strong>：希区柯克变焦 + 水下声场滤镜 + 心跳循环 + 荷兰角，把“脑子嗡的一声”直接演出来。</p>

<pre><code>@sfx(ear ringing)
@bgm_filter(underwater, lines=3)
@sfx_loop(heartbeat, lines=3)
@camera(zoom=1.22, dutch=left, motion=dolly_zoom, lines=3)
@vignette(dark, lines=3)
照片背面的日期，比她宣称认识我的那天整整早了两年。
@speed(0.3)
（……不对。如果那天她就在现场，那站在楼梯口的人是谁？）
@anim(林浅, step_back)
林浅(平静)：「@textstyle(echo)你终于翻到背面了啊。」
我：「……这上面的人，真的是你吗？」</code></pre>

<h3>组合 5：隔门偷听 / 电话那头</h3>

<p><strong>核心思路</strong>：舞台保持空场景，用 <code>@portrait</code> 弹出对方特写，配合 <code>radio</code> 或 <code>muffled</code> 声场滤镜。</p>

<pre><code>@bg(走廊_夜, transition=crossfade)
@amb(夜风)
@sfx(phone vibrate)
@wait(0.5)
@sfx(phone pickup)
@bgm_filter(radio, lines=3)
@portrait(星野, expr=担忧, lines=3)
星野(担忧)：「喂？听得见吗？信号不太好……你千万别回活动室。」
@wait(0.4)
@sfx(static noise)
星野(惊恐)：「@textstyle(glitch)刚刚有人用你的名字刷了门禁——@autonext(delay=0.1)」
@sfx(call drop)
@portrait(off)
我：「喂？星野！喂——」
听筒里只剩下一声干脆的忙音，我攥紧手机站在冷风里。</code></pre>

<h3>组合 6：昏迷苏醒与一眨眼幻影</h3>

<p><strong>核心思路</strong>：利用 <code>@eyelid</code> 遮挡切景，再借一次 <code>blink</code> 让人物凭空消失。</p>

<pre><code>@eyelid(close)
@bgm_filter(underwater, lines=2)
@bg(保健室_黄昏, transition=fade_black)
@amb(电扇嗡鸣)
@show(白川, pos=center, expr=温柔, dist=close)
@wait(0.8)
@eyelid(open)
消毒水的味道混着橘色夕阳涌进鼻腔。
白川(温柔)：「醒了？刚才吓死我了。」
@wait(0.5)
@eyelid(blink)
@hide(白川, anim=fade)
@sfx(curtain wind)
再睁眼时，床边只有被风吹动的白色帘布，空无一人。</code></pre>

<h3>组合 7：回忆与梦境滑入</h3>

<p><strong>核心思路</strong>：柔焦切景 + 怀旧滤镜 + 宽银幕黑边 + 胶片质感，进出回忆有明确边界。</p>

<pre><code>@cutscene(三年前的夏夜, sub=旧车站, theme=white)
@bg(站台_夏夜, transition=blur_dissolve)
@filter(sepia)
@cinema(on)
@overlay(film)
@amb(夏夜虫鸣与远方列车)
@bgm(怀旧钢琴曲, fade=1.5)
@show(林浅, pos=center_left, expr=微笑, dist=normal)
@costume(林浅, summer_uniform)
林浅(微笑)：「等下一班车过去，我们就再也不会来这里了吧。」</code></pre>

<h3>组合 8：双人夹击修罗场（「我」被夹在镜头中间）</h3>

<p><strong>核心思路</strong>：保持默认第一人称「我」不占立绘位，左右站满两位角色，镜头随她们的交锋来回追焦，压迫感和代入感远胜旁观视角。</p>

<pre><code>@show(林浅, pos=left, expr=平静, dist=normal)
@show(星野, pos=right, expr=冷笑, dist=normal)
@camera(zoom=1.12, focus=星野, motion=snap_in, lines=1)
星野(冷笑)：「真巧，你也刚好顺路？」
@camera(zoom=1.12, focus=林浅, motion=snap_in, lines=1)
林浅(微笑)：「嗯，毕竟我比你早十分钟到这里。」
@wait(0.6)
（左右两道视线同时钉在我身上，手里的汽水罐突然变得有千斤重。）
我：「那个……我突然想起值日还没倒垃圾——」
@camera(reset)</code></pre>

<h3>组合 9：<code>@pov</code> 任意角色换魂 / 双重视角罗生门</h3>

<p><strong>核心思路</strong>：同一场告别刚以「我」的视角演完，立刻用 <code>@cutscene</code> + <code>@pov(林浅)</code> 把「我」移交给她——隐藏她的立绘，让玩家亲身感受她藏在微笑背后的委屈与心声，幕末再 <code>@pov(reset)</code> 交还主角。</p>

<pre><code>@cutscene(同一天的傍晚, sub=Lin's Side, theme=white)
@bg(走廊_黄昏, transition=blur_dissolve)
@pov(林浅)
@filter(sepia, lines=4)
@bgm(怀旧钢琴曲, fade=1.2)
@hide(林浅)
@show(顾燃, pos=center, expr=困惑, dist=far)
（其实我早就看见他手里捏着那张车票了。）
@camera(zoom=1.12, focus=顾燃, motion=slow_push, lines=2)
顾燃(困惑)：「……你真的没关系吗？」
我：「没事啊，反正只是换个城市读书而已。」
@wait(0.7)
（只要我笑得够自然，他就不会发现我的声音在发抖吧。）
@pov(reset)</code></pre>

<h3>组合 10：高潮 CG 与电影感落幕</h3>

<p><strong>核心思路</strong>：纯享空镜 → 全屏 CG + 动态运镜 → 居中金句 → 结局卡点亮图鉴。</p>

<pre><code>@bgm(终章主题曲, fade=2.0)
@cg(林浅, 飘雪的站台前她转身笑着挥手, transition=fade)
@cg_motion(slow_pan)
@weather(snow, intensity=medium)
@ui(hide)
@wait(2.0)
@ui(show)
林浅(微笑)：「明年雪再下起来的时候，记得把那本书还给我。」
@caption(有些告别没有声音，只是像雪一样落满了整个冬天。, style=dark)
@ending(true, 雪落之前的借书卡, True End · 感谢游玩)</code></pre>

<h2>第四章：进阶玩法与“意想不到的好玩套路”</h2>

<p>当常规舞台已经驾轻就熟，下面这批进阶指令和 Meta 机制可以把视觉小说玩成<strong>解谜轮回、跑团冒险，甚至打破第四面墙的心理游戏</strong>。</p>

<h3>4.1 互动机制组合玩法（使用前先在工作台开启对应开关）</h3>

<h4>玩法 1：跨周目“带钥匙轮回”解谜</h4>

<p><strong>组合</strong>：<code>@choice(anchor=...)</code> + <code>@lock</code> + <code>@var(local:keys, assign, ...)</code> + <code>@jump</code></p>

<p>核心机制：<code>local:</code> 变量归属当前聊天持久化，即使玩家跳回锚点或重走分支，<code>local:keys</code> 里的钥匙也不会丢失。</p>

<ul>
<li><strong>注意顺序</strong>：<code>@lock</code>、<code>@timer</code>、<code>@show_if</code>、<code>@hide_if</code>、<code>@choice_tamper</code> 必须紧贴在目标 <code>@choice</code> <strong>之前</strong>，选项序号从 <code>1</code> 开始。</li>
</ul>

<pre><code>@lock(2, 门禁记录, 质问她昨晚十点去过哪里)
@choice(A: 先顺着她的话聊下去, B: 拿出门禁记录当场对质, anchor=天台对质)
@branch(A)
  @var(local:keys, assign, 门禁记录)
  你在她离开后捡到了保安室掉出的出入单。
  @jump(天台对质)
@branch(B)
  @anim(林浅, flinch)
  林浅(动摇)：「……你怎么会有那张单子？」
@endbranch</code></pre>

<h4>玩法 2：不可逆的极限限时抉择</h4>

<p><strong>组合</strong>：<code>@timer(秒数, 超时序号)</code> + <code>@sfx_loop(tick)</code> + <code>@choice</code></p>

<p><code>@timer(8, 3)</code> 会在选项旁显示 8 秒倒计时；一旦超时，引擎自动替玩家选中第 3 项，并且<strong>永久锁定其余选项</strong>（连回溯都改不了错过的结果），最适合紧急拆弹、生死一瞬间或压迫审讯。</p>

<pre><code>@sfx_loop(tick, lines=2)
@vignette(red, lines=2)
列车进站的强风已经卷起了站台上的落叶。
@timer(8, 3)
@choice(伸手拉住她, 大喊她的名字, 僵在原地没能动弹)</code></pre>

<h4>玩法 3：视觉小说跑团（前端真掷骰 + 条件分流）</h4>

<p><strong>组合</strong>：<code>@roll</code> + <code>@if</code> / <code>@else</code> / <code>@endif</code> + <code>@rand</code></p>

<ul>
<li><code>@roll(1d20, check)</code> 在前端真实掷骰并写入变量 <code>check</code>（默认 <code>once=true</code> 同楼层防刷），紧接着用 <code>@if(check &gt;= 15)</code> 直接当场判定大成功或失败。</li>
<li>单参 <code>@roll(1d6)</code> 或 <code>@rand(候选1, 候选2, ...)</code> 还支持内联嵌套，给重复场景增加细腻的随机变化：</li>
</ul>

<pre><code>你深吸一口气，试着在保安转头前把门推开一条缝。
@roll(1d20, stealth)
@if(stealth &gt;= 14)
  @sfx(door creak soft)
  门轴几乎没有发出声音，你顺利闪进了档案室。
@else
  @sfx(door bang)
  @shake(light, target=all)
  生锈的合页发出一声刺耳的尖叫，走廊尽头的手电筒光瞬间扫了过来！
@endif</code></pre>

<p>随机微动作与台词变体（确定性随机，同一楼层回看不会乱变）：</p>

<pre><code>@rand(@anim(星野, bounce), @anim(星野, sway))
星野(得意)：「@rand(哼，我就知道你会来。, 迟到了三分钟，罚你请我喝汽水！)」</code></pre>

<h4>玩法 4：隐藏条件选项与好感暗线</h4>

<p><strong>组合</strong>：<code>@show_if</code> / <code>@hide_if</code> + <code>@var</code>（对接 MVU <code>stat_data</code>）</p>

<p>好感不够时不显示表白选项，或拥有特定线索时才浮现隐藏质问：</p>

<pre><code>@show_if(2, 角色.林浅.好感度 &gt;= 60)
@hide_if(3, local:keys contains 门禁记录)
@choice(礼貌告别, 轻轻拉住她的袖口, 假装什么都没发现)</code></pre>

<h4>玩法 5：无剧透剧本状态机（<code>@node</code>）</h4>

<p>当作品配置了剧情节点图（Story Graph）时，每个节点只向 AI 注入当前幕的导演目标与合法出口的一句话路标，彻底隔离后续剧透。AI 在达成条件时于幕末或 <code>@branch</code> 内写一句 <code>@node(act2_confront)</code>，下一回合便无缝切换到第二幕的剧本与演出指示。</p>

<h4>玩法 6：安全封装酒馆斜杠命令（<code>@slash</code>）</h4>

<p><code>@slash(/命令)</code> 默认关闭。最佳实践不是直接把裸 <code>@slash</code> 交给 AI，而是用<strong>自定义组合宏</strong>把某条固定的 QuickReply 或 <code>/echo</code> 封装成具名语义指令，再暴露给 AI。</p>

<h3>4.2 第四面墙 Meta 入侵玩法（8 条 Meta 指令协同）</h3>

<p>Meta 指令全部默认关闭，只在<strong>心理恐怖、病娇觉醒、赛博电波、破壁喜剧</strong>等题材按需开启。切忌一开局就狂轰滥炸，最绝的用法是<strong>从细微异样层层递进</strong>：</p>

<h4>递进 1：轻微异常（让玩家怀疑“是我看花眼了吗？”）</h4>

<ul>
<li><code>@cursor(gaze, lines=3)</code>：鼠标移动时，台上角色的立绘视线会微微跟着指针转动。</li>
<li><code>@ui_hijack(title, 她正在看着你, lines=2)</code>：悄悄把浏览器标签页标题改掉，几句后自动恢复。</li>
<li><code>@toast_whisper(别走太远, sender=她, notify=true)</code>：屏幕右下角弹出一句低语气泡（玩家切到别的标签页时甚至能触发系统通知）。</li>
</ul>

<h4>递进 2：剥夺控制权（“你以为你在玩游戏？”）</h4>

<ul>
<li><code>@ghost_type(我不会离开你的, lock=true, send_label=回答我)</code>：输入框自动一个字一个字敲出角色想让你说的话，并短暂锁定输入、把发送按钮文案改成“回答我”。</li>
<li><code>@choice_tamper</code> 四段式玩弄选项（紧贴在 <code>@choice</code> 之前）：<ul><li><code>evade</code>：鼠标一靠近目标选项，按钮就躲开；</li><li><code>rewrite</code>：鼠标悬停上去，选项文字瞬间变成 <code>text=...</code>（例如把“拒绝她”改成“留下来陪我”）；</li><li><code>force</code>：无视玩家犹豫，延迟 <code>delay</code> 毫秒后强制选中目标项；</li><li><code>countdown</code>：带倒计时逼选目标项。</li></ul></li>
</ul>

<pre><code>@cursor(eye, lines=3)
@ui_hijack(send_btn, 别点那里, lines=2)
@choice_tamper(rewrite, target=2, text=我哪儿也不去)
@choice(留下来陪她, 转身离开房间)</code></pre>

<h4>递进 3：篡改记忆与反抓包读心</h4>

<ul>
<li><code>@backlog_glitch(strike, 你记错了, lines=3)</code>：视觉污染历史回看记录（<code>redact</code> 涂黑 / <code>strike</code> 红字删改 / <code>corrupt</code> 乱码），不破坏真实聊天数据，但玩家一翻回看毛骨悚然。</li>
<li><code>@fake_alert(记忆校验失败, 检测到未授权的回溯行为, buttons=对不起|我错了, style=system)</code>：弹出仿系统报错弹窗，不管点哪个按钮都是她想听的答案。</li>
<li><code>@meta_sense</code>：开启后被动记录玩家的<strong>SL 回溯、重 roll、编辑/删除消息、长时间犹豫、切后台、切角色、按 Esc/F5</strong>等元行为。在世界书或提示词模板里读取这些记录，角色就能在下一回合冷不丁地说出一句：“刚才你删掉重来的那句话，其实我看见了。”</li>
</ul>

<h2>第五章：把这本手册真正“教会 AI”——世界书落地与调教指南</h2>

<p>写完手册只是第一步，<strong>绝对不要把整本几千字的手册直接贴进全局预设</strong>——那既浪费 Token，又会让 AI 在清冷纯爱卡里忍不住想试探恐怖特效。</p>

<p>最稳的落地方法遵循 <strong>“三层解耦 + 指令入卡 + 双向裁剪”</strong>：</p>

<ol>
<li><strong>全局预设保持极简</strong>：只保留最通用的视觉小说叙事范式（短行节奏、视听去冗余、主角驱动、静默思考不泄出）。</li>
<li><strong>引擎自动注入负责“工具箱”</strong>：只提供当前卡此刻开启的指令签名与实际入库的立绘/背景/音频标签。</li>
<li><strong>单卡世界书负责“教 AI 演好这部戏”</strong>：把本手册的方法论拆成三块融进世界书——<strong>作品导演圣经（含 1–2 段黄金分镜示范）</strong>、<strong>角色表演手册（表情/景深/动作倾向）</strong>、<strong>绿灯场景声画机关表（按场景触发）</strong>。</li>
</ol>

<h3>5.1 不同题材的指令双向裁剪参考表</h3>

<table class="doc-table">
<thead><tr><th>作品题材</th><th>推荐开启的进阶指令</th><th>推荐主动关闭的默认指令</th><th>演出主色调</th></tr></thead>
<tbody>
<tr><td>清冷纯爱 / 文艺日常</td><td><code>@bg_blur</code></td><td><code>@shake</code>、<code>@flash</code>、<code>@overlay</code>、<code>@vignette</code></td><td>留白、<code>slow_push</code>、微尘/樱花、轻压音量</td></tr>
<tr><td>校园轻喜剧 / 群像</td><td><code>@spotlight</code>、<code>@pov</code></td><td><code>@vignette</code>、<code>@overlay</code></td><td><code>autonext</code> 抢话、<code>bounce</code>/<code>jump</code>、<code>focus</code> 追焦</td></tr>
<tr><td>悬疑推理 / 轮回解谜</td><td><code>@if/@else/@endif</code>、<code>@lock</code>、<code>@timer</code>、<code>@show_if/@hide_if</code>、<code>@jump</code>、<code>@node</code>、<code>@spotlight</code></td><td>无（按需保留全部声画）</td><td><code>dolly_zoom</code>、<code>bgm_filter</code>、<code>sfx_loop</code>、剪影与钥匙锁</td></tr>
<tr><td>跑团冒险 / 数值养成</td><td><code>@roll</code>、<code>@if/@else/@endif</code>、<code>@show_if/@hide_if</code>、<code>@node</code></td><td><code>@overlay</code>（非科幻时）</td><td>暗骰判定、状态分流、换装与多结局</td></tr>
<tr><td>病娇 / 第四面墙 Meta</td><td>8 条 Meta 指令按剧情阶段逐步解禁 + <code>@bg_blur</code></td><td>无</td><td><code>gaze</code> 视线跟踪、<code>choice_tamper</code>、<code>ghost_type</code>、<code>backlog_glitch</code></td></tr>
</tbody>
</table>

<h3>5.2 把高频组合拳封装成“导演意图宏”（自定义指令）</h3>

<p>如果某套 3–4 条指令的组合在你的卡里反复出现，与其每次盼着 AI 记全所有参数，不如在工作台封装成<strong>自定义组合指令</strong>（支持 <code>{{参数}}</code>、<code>$1</code>、<code>$*</code> 与多模板随机抽取），让 AI 直接调用导演意图：</p>

<ul>
<li>**宏示例 1：<code>@心跳骤停(char)</code>**<ul><li>展开模板：<code>@sfx(ear ringing) @bgm_filter(underwater, lines=3) @sfx_loop(heartbeat, lines=3) @camera(zoom=1.18, dutch=left, motion=dolly_zoom, lines=3) @vignette(dark, lines=3) @anim({{char}}, flinch)</code></li><li>作用：AI 只需写一句 <code>@心跳骤停(林浅)</code>，六重声画瞬间同步到位。</li></ul></li>
<li>**宏示例 2：<code>@贴耳低语(char)</code>**<ul><li>展开模板：<code>@move({{char}}, center, dist=close) @bg_blur(medium, lines=2) @bgm_vol(0.25, fade=0.8, lines=2) @anim({{char}}, lean_in) @textstyle(whisper)</code></li><li>作用：一键切入私密浅景深与耳语声场。</li></ul></li>
<li>**宏示例 3：<code>@切入回忆(scene, title)</code>**<ul><li>展开模板：<code>@cutscene({{title}}, theme=white) @bg({{scene}}, transition=blur_dissolve) @filter(sepia) @cinema(on) @overlay(film)</code></li><li>作用：保证全剧回忆段落的视觉语言 100% 统一。</li></ul></li>
</ul>

<h3>5.3 可直接粘贴到世界书的三段正向引导模板</h3>

<div class="callout tip">
<p>以下模板采用正向导演口吻，未包含任何内部工具缩写，可直接改写角色名与场景名后放入核心世界书。</p>
</div>

<h4>模板 A：作品导演圣经（常驻条目）</h4>

<pre><code>【演出与分镜风格】
本作品以第一人称「我」为主视角，追求细腻克制的视觉小说电影感。旁白与心声优先从「我」的感官出发，让镜头、停顿、声场与表情替旁白说话；画面与微动作已经演出的情绪，文字专注写气温、光线与潜台词。需要切换其他角色的隐藏视角时，使用 @pov(角色名) 并在幕末用 @pov(reset) 交还主角。
- 节奏与卡点：在台词情绪转折、犹豫或被戳中心事的瞬间，在句中顺滑插入 @wait、@expr、@anim 或 @sfx，打出活人的呼吸与延迟。
- 空间与距离：用站位与景深体现心理距离——疏离时保持侧位与 dist=far，关系靠近或坦白时用 @move 与 dist=close 自然拉近。
- 临时状态自觉复原：情绪峰值用的 @camera、@bg_blur、@bgm_vol、@bgm_filter、@vignette 等统一附带 lines=2~3 自动回正；持续整幕的背景、音乐与站位保持即可。</code></pre>

<h4>模板 B：角色表演手册片段（按角色建条）</h4>

<pre><code>【演员表演指导：林浅】
- 表情反差：她习惯用礼貌掩饰真实情绪。被触及心事时先停顿 @wait(0.6)，保持平静或浅笑说完前半句，再在句尾切「移开视线」或通过内心独白流露动摇。
- 肢体倾向：紧张时倾向 @anim(林浅, breath) 或轻退 @anim(林浅, step_back)；真正放松凑近时才用 @anim(林浅, lean_in) 配合 @textstyle(whisper)。
- 景深弧光：前期多停留在 right 与 dist=far；信任建立后逐渐移向 center 与 dist=normal/close。</code></pre>

<h4>模板 C：场景声画机关表（绿灯关键词条目）</h4>

<pre><code>【场景声画机关：摄影部活动室（黄昏）】
空间与光影：西向落地窗洒进橘红斜阳，尘埃在光柱里缓慢浮动，长桌摆着旧显影盘与胶卷盒。
可联动调度：
- 初入空镜或沉默对视：配合 @weather(dust, intensity=light, lines=3) 与 @camera(motion=slow_push, lines=2) 定格午后余温。
- 拉上遮光帘进入暗房状态：用 @sfx(curtain) 切入暗房背景，叠加 @vignette(dark, lines=3) 与 @bgm_vol(0.35, fade=1.0, lines=3) 营造私密空间。</code></pre>

<h2>附录：全量 66 条内置 <code>@</code> 指令速查矩阵</h2>

<div class="callout tip">
<p>说明：<strong>默认</strong>列中“开”表示默认注入、“关”表示需在工作台按题材开启、“伴生”表示随 <code>@choice</code> 自动生效；<strong>内联</strong>列表示能否嵌在台词句中精准卡点；<strong><code>lines</code></strong> 列表示是否支持 <code>lines=N</code> 自动复原。</p>
</div>

<h3>场景（Scene）</h3>

<table class="doc-table">
<thead><tr><th>指令签名</th><th>默认</th><th>内联</th><th><code>lines</code></th><th>舞台用途</th></tr></thead>
<tbody>
<tr><td><code>@bg(背景标签, transition=?, caption=?)</code></td><td>开</td><td>否</td><td>否</td><td>切背景（自动清 CG 与 <code>sfx_loop</code>），支持 9 种过渡与过场字幕</td></tr>
<tr><td><code>@cg(角色1/角色2|off, 画面描述?, transition=?)</code></td><td>开</td><td>否</td><td>否</td><td>触发/退出全屏剧情 CG（勿放在 <code>@branch</code> 块内）</td></tr>
<tr><td><code>@cg_motion(zoom_in/zoom_out/pan_up/pan_down/slow_pan/off)</code></td><td>开</td><td>是</td><td>否</td><td>为当前剧情 CG 增加缓慢推拉或扫镜动态</td></tr>
<tr><td><code>@bg_blur(off/light/medium/heavy|像素值, lines=?)</code></td><td>关</td><td>否</td><td>是</td><td>单独虚化背景层而保持前景立绘锐利</td></tr>
</tbody>
</table>

<h3>角色（Character）</h3>

<table class="doc-table">
<thead><tr><th>指令签名</th><th>默认</th><th>内联</th><th><code>lines</code></th><th>舞台用途</th></tr></thead>
<tbody>
<tr><td><code>@show(角色名, pos=?, expr=?, dist=?, frame=?, anim=?, silhouette=?)</code></td><td>开</td><td>是</td><td>否</td><td>角色登场并设置站位、表情、景深、景别、进场与剪影</td></tr>
<tr><td><code>@hide(角色名|all, anim=?)</code></td><td>开</td><td>是</td><td>否</td><td>指定角色或全员退场</td></tr>
<tr><td><code>@expr(角色名, 表情)</code></td><td>开</td><td>是</td><td>否</td><td>切换在场角色表情差分，支持句内卡点变脸</td></tr>
<tr><td><code>@costume(角色名, 服装名|default)</code></td><td>开</td><td>是</td><td>否</td><td>切换服装/形态套组</td></tr>
<tr><td><code>@move(角色名, 站位, dist=?, frame=?)</code></td><td>开</td><td>是</td><td>否</td><td>平滑走位，可同步调整景深与景别</td></tr>
<tr><td><code>@distance(角色名, close/normal/far)</code></td><td>开</td><td>是</td><td>否</td><td>单独调整角色立绘景深远近</td></tr>
<tr><td><code>@frame(角色名, bust/full/face/legs)</code></td><td>开</td><td>是</td><td>否</td><td>切换立绘构图景别（默认 <code>bust</code>）</td></tr>
<tr><td><code>@silhouette(角色名, on/off, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>切换黑影剪影状态（制造神秘人物/揭面）</td></tr>
<tr><td><code>@portrait(角色名|off, expr=?, silhouette=?, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>左上角弹出特写窗（通话、画外反应、主角露脸）</td></tr>
<tr><td><code>@anim(角色名, 动作名)</code></td><td>开</td><td>是</td><td>否</td><td>播放 11 种物理微动作（<code>tremble/flinch/lean_in/nod/breath/jump/slump/step_back/bounce/sway/collapse</code>）</td></tr>
<tr><td><code>@pov(角色名|omniscient|reset)</code></td><td>开</td><td>是</td><td>否</td><td>切换第一人称视角或进入上帝群像模式（需手动 <code>reset</code>）</td></tr>
</tbody>
</table>

<h3>镜头与特效（Camera &amp; FX）</h3>

<table class="doc-table">
<thead><tr><th>指令签名</th><th>默认</th><th>内联</th><th><code>lines</code></th><th>舞台用途</th></tr></thead>
<tbody>
<tr><td><code>@camera(zoom=?, pan=?, vpan=?, focus=?, dutch=?, motion=?, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>舞台全局推拉、平移、聚焦、荷兰角与 4 种运镜曲线；<code>@camera(reset)</code> 复原</td></tr>
<tr><td><code>@shake(light/medium/heavy, target=all/stage/sprite?)</code></td><td>开</td><td>是</td><td>否</td><td>瞬时震屏冲击</td></tr>
<tr><td><code>@cinema(on/off, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>上下压入电影宽银幕黑边</td></tr>
<tr><td><code>@flash(white/red/black/gold, duration=?)</code></td><td>开</td><td>是</td><td>否</td><td>瞬时全屏闪光</td></tr>
<tr><td><code>@filter(off/sepia/noir/night/dream/blur/vignette, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>全局色彩与氛围滤镜</td></tr>
<tr><td><code>@weather(off/rain/snow/fog/embers/dust/sakura/hearts, intensity=?, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>前景环境粒子氛围</td></tr>
<tr><td><code>@vignette(dark/red/pink/off, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>屏幕边缘压迫/危险/心动晕影</td></tr>
<tr><td><code>@overlay(scanlines/film/glitch/blood/dream/off, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>全屏质感叠层</td></tr>
<tr><td><code>@eyelid(close/open/blink)</code></td><td>开</td><td>是</td><td>否</td><td>第一人称闭眼、睁眼或眨眼主观镜头</td></tr>
<tr><td><code>@spotlight(角色名|off, soft/normal/dramatic?, lines=?)</code></td><td>关</td><td>否</td><td>是</td><td>聚光灯打亮指定角色并压暗背景与他人</td></tr>
</tbody>
</table>

<h3>音频（Audio）</h3>

<table class="doc-table">
<thead><tr><th>指令签名</th><th>默认</th><th>内联</th><th><code>lines</code></th><th>舞台用途</th></tr></thead>
<tbody>
<tr><td><code>@bgm(曲名或标签|stop, fade=?)</code></td><td>开</td><td>是</td><td>否</td><td>切换或淡出停止背景音乐</td></tr>
<tr><td><code>@amb(关键词或标签|stop)</code></td><td>开</td><td>是</td><td>否</td><td>切换或停止环境白噪音</td></tr>
<tr><td><code>@sfx(英文拟音词或标签)</code></td><td>开</td><td>是</td><td>否</td><td>一次性音效，适合句内精准卡点</td></tr>
<tr><td><code>@sfx_loop(音效标签|off, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>循环氛围音效（不顶替 <code>@amb</code>，切景自动清除）</td></tr>
<tr><td><code>@bgm_filter(muffled/underwater/radio/off, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>给当前 BGM 施加隔墙闷音/水下/收音机空间声场</td></tr>
<tr><td><code>@bgm_vol(0.0~1.0, fade=?, lines=?)</code></td><td>开</td><td>是</td><td>是</td><td>临时压低或恢复 BGM 音量</td></tr>
</tbody>
</table>

<h3>界面与文字节奏（UI &amp; Text）</h3>

<table class="doc-table">
<thead><tr><th>指令签名</th><th>默认</th><th>内联</th><th><code>lines</code></th><th>舞台用途</th></tr></thead>
<tbody>
<tr><td><code>@ui(hide/show)</code></td><td>开</td><td>否</td><td>否</td><td>隐藏或恢复聊天框与顶栏，展示纯享空镜</td></tr>
<tr><td><code>@banner(主文字, sub=?)</code></td><td>开</td><td>否</td><td>否</td><td>顶部轻量时空横幅（不黑屏）</td></tr>
<tr><td><code>@title(主标题, sub=?)</code></td><td>开</td><td>否</td><td>否</td><td>透出实景柔焦的电影片头式章节标题卡</td></tr>
<tr><td><code>@caption(文本, style=clear/dark?)</code></td><td>开</td><td>否</td><td>否</td><td>隐藏聊天框的居中大字打字机独白</td></tr>
<tr><td><code>@cutscene(主标题, sub=?, theme=black/white?)</code></td><td>开</td><td>否</td><td>否</td><td>全屏黑幕/白幕转场卡</td></tr>
<tr><td><code>@wait(0.2~3.0)</code></td><td>开</td><td>是</td><td>否</td><td>节奏停顿，支持句内与动作串联</td></tr>
<tr><td><code>@speed(0.15~2.5|slow/normal/fast/instant)</code></td><td>开</td><td>是</td><td>否</td><td>调整当前句打字机语速，句末自动恢复</td></tr>
<tr><td><code>@autonext(delay=?)</code></td><td>开</td><td>是</td><td>否</td><td>打字完毕不等点击自动切入下一句（抢白/打断）</td></tr>
<tr><td><code>@textstyle(shout/whisper/echo/glitch/normal)</code></td><td>开</td><td>是</td><td>否</td><td>改变当前句文字特效，句末自动恢复</td></tr>
<tr><td><code>@thought(角色名, 内容, expr=?)</code></td><td>开</td><td>否</td><td>否</td><td>独占一行输出指定角色内心独白</td></tr>
</tbody>
</table>

<h3>流程与交互（Flow）</h3>

<table class="doc-table">
<thead><tr><th>指令签名</th><th>默认</th><th>内联</th><th><code>lines</code></th><th>舞台用途</th></tr></thead>
<tbody>
<tr><td><code>@choice(选项A, 选项B, anchor=?)</code></td><td>开</td><td>否</td><td>否</td><td>弹出分支选项；支持 <code>A: 文案</code> 本地分流与 <code>anchor</code> 锚点</td></tr>
<tr><td><code>@branch(分支键)</code></td><td>伴生</td><td>否</td><td>否</td><td>开始与 <code>@choice</code> 键名对应的本地分流块</td></tr>
<tr><td><code>@endbranch</code></td><td>伴生</td><td>否</td><td>否</td><td>结束当前 <code>@branch</code> 分流块</td></tr>
<tr><td><code>@var(变量路径, 操作/值, 参数?)</code></td><td>开</td><td>否</td><td>否</td><td>修改剧情变量（无前缀桥接 MVU；<code>local:</code>/<code>global:</code> 读写酒馆原生变量）</td></tr>
<tr><td><code>@rand(候选1, 候选2, ...)</code></td><td>开</td><td>是</td><td>否</td><td>确定性随机抽选 1 项，支持嵌套指令</td></tr>
<tr><td><code>@ending(true/happy/good/normal/bad/secret, 标题, 副标题?)</code></td><td>开</td><td>否</td><td>否</td><td>触发电影级结局落幕卡并点亮图鉴</td></tr>
<tr><td><code>@if(条件表达式)</code></td><td>关</td><td>否</td><td>否</td><td>按变量条件控制剧本分支（支持比较符、<code>contains</code>、<code>&amp;&amp;</code>、<code>||</code>、<code>!</code>）</td></tr>
<tr><td><code>@else</code></td><td>关</td><td>否</td><td>否</td><td><code>@if</code> 条件不成立时的分支</td></tr>
<tr><td><code>@endif</code></td><td>关</td><td>否</td><td>否</td><td>结束最近的 <code>@if</code> 分支</td></tr>
<tr><td><code>@show_if(序号, 条件表达式)</code></td><td>关</td><td>否</td><td>否</td><td>紧贴 <code>@choice</code> 前，满足条件才显示该选项</td></tr>
<tr><td><code>@hide_if(序号, 条件表达式)</code></td><td>关</td><td>否</td><td>否</td><td>紧贴 <code>@choice</code> 前，满足条件时隐藏该选项</td></tr>
<tr><td><code>@lock(序号, 钥匙ID, 提示?)</code></td><td>关</td><td>否</td><td>否</td><td>紧贴 <code>@choice</code> 前，给选项上锁（需 <code>local:keys</code> 含对应钥匙）</td></tr>
<tr><td><code>@timer(秒数, 超时序号?)</code></td><td>关</td><td>否</td><td>否</td><td>紧贴 <code>@choice</code> 前，限时倒计时，超时自动选默认项并永久锁死其余项</td></tr>
<tr><td><code>@roll(骰子表达式, 目标变量?, once=?)</code></td><td>关</td><td>是</td><td>否</td><td>前端掷骰（单参内联返回数字，双参写入变量）</td></tr>
<tr><td><code>@jump(锚点名, once=?)</code></td><td>关</td><td>否</td><td>否</td><td>跳回同楼或跨楼 <code>anchor</code> 锚点（跨楼自动开新分支）</td></tr>
<tr><td><code>@node(节点ID)</code></td><td>关</td><td>否</td><td>否</td><td>推进至剧情节点图中的下一个合法节点，无剧透切换下一幕注入</td></tr>
<tr><td><code>@slash(/命令, once=?)</code></td><td>关</td><td>是</td><td>否</td><td>执行酒馆原生斜杠命令或 QuickReply（推荐封装为自定义宏使用）</td></tr>
</tbody>
</table>

<h3>入侵与第四面墙（Meta）</h3>

<table class="doc-table">
<thead><tr><th>指令签名</th><th>默认</th><th>内联</th><th><code>lines</code></th><th>舞台用途</th></tr></thead>
<tbody>
<tr><td><code>@ghost_type(文本|off, lock=?, send_label=?)</code></td><td>关</td><td>否</td><td>否</td><td>劫持输入框逐字幽灵打字，可短暂锁定并替换发送键提示</td></tr>
<tr><td><code>@ui_hijack(title/send_btn/char_name/off, 文本?, lines=?)</code></td><td>关</td><td>否</td><td>是</td><td>临时篡改浏览器标签标题、发送按钮文案或角色显示名</td></tr>
<tr><td><code>@fake_alert(标题, 正文, buttons=?, style=native/system?)</code></td><td>关</td><td>否</td><td>否</td><td>弹出仿原生或系统报错风格的假弹窗并记录点击</td></tr>
<tr><td><code>@choice_tamper(evade/rewrite/force/countdown/off, target=?, text=?, delay=?)</code></td><td>关</td><td>否</td><td>否</td><td>紧贴 <code>@choice</code> 前，篡改选项交互（闪避/悬停改字/强制选/倒计时）</td></tr>
<tr><td><code>@cursor(eye/glitch/hide/gaze/off, lines=?)</code></td><td>关</td><td>否</td><td>是</td><td>切换光标样式或开启立绘视线微跟随指针</td></tr>
<tr><td><code>@toast_whisper(内容, sender=?, notify=?)</code></td><td>关</td><td>否</td><td>否</td><td>右下角弹出私信气泡，切后台时可发系统通知</td></tr>
<tr><td><code>@backlog_glitch(redact/strike/corrupt/off, 文本?, lines=?)</code></td><td>关</td><td>否</td><td>是</td><td>视觉污染回看记录（涂黑/删改/乱码），不改动真实聊天</td></tr>
<tr><td><code>@meta_sense</code></td><td>关</td><td>否</td><td>否</td><td>被动抓包玩家 SL、重 roll、删改、犹豫、切后台、Esc/F5 等元行为</td></tr>
</tbody>
</table>
`
    }
];
