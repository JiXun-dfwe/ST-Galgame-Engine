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
    }
];
