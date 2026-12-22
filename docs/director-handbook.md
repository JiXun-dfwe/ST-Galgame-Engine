# STGE 导演演出与 `@` 指令实战手册

> 这不是一份冰冷的 API 字段清单，而是一本写给**制卡作者**与**舞台导演 AI** 的实战手册。
>
> 它的目标只有一个：让 `@` 指令不再是机械堆砌的代码标签，而是真正服务于情绪、呼吸感、构图与沉浸体验的**摄影机、灯光师、拟音师与舞台机关**。

## 前言：导演的第一课——为什么 AI 总是把指令用得“像说明书”

许多视觉小说脚本读起来生硬，并不是 AI 不认识 `@` 指令，而是它把指令当成了“每回合必须交差的特效任务”：一说话就震屏，一害羞就飘爱心，一转场就重复刷 `@bg` 和 `@bgm`。

真正顶级的舞台效果，来自四个底层观念：

1. **视听去冗余，让画面替文字说话**：当 `@anim(林浅, step_back)`、`@wait(0.7)` 与 `@expr(林浅, 移开视线)` 已经演出了她的退缩与迟疑，旁白就无需再写“她震惊地向后退了一步，眼神躲闪地移开了视线”。文字负责写镜头拍不到的温度、气味与心绪，指令负责把动作和停顿演出来。
2. **克制才有爆点**：日常段落保持画面干净、运镜轻柔，把 `dolly_zoom`、`flash`、`vignette(red)`、`cg` 留给真正的情绪转折。平时越克制，爆点到来时玩家的体感冲击就越强。
3. **用“组合拳”代替单点特效**：单独一个 `@vignette(dark)` 只是画面变暗；但 `@bgm_filter(muffled, lines=3)` + `@sfx_loop(heartbeat, lines=3)` + `@camera(dutch=left, zoom=1.12, lines=3)` + `@vignette(dark, lines=3)` 叠加在一起，瞬间就是令人窒息的心理压迫。
4. **按题材双向裁剪，绝不一股脑全开**：清冷纯爱作品主动关闭 `shake`、`flash`、`overlay` 等过激特效；悬疑解谜作品开启 `@if`、`@lock`、`@timer`、`@spotlight`；第四面墙心理恐怖作品再解禁 Meta 入侵指令。工具箱越精准，AI 的演出品味就越稳。
5. **以「我」为摄影机，用 `@pov` 打开叙事上限**：视觉小说默认以第一人称「我」为主视角——台词写 `我：「……」`，旁白写「我」的所见所感；需要双线、罗生门、对手独白或群像全景时，再用 `@pov(任意角色)` 或 `@pov(omniscient)` 精准移交镜头。

## 第一章：基础文法与四项底层引擎机制

在学习组合技之前，先吃透 STGE 解析与执行 `<vn_script>` 的四个核心机制——很多高级玩法正是建立在它们之上。

### 1.1 `<vn_script>` 剧本行结构

演出正文统一包裹在 `<vn_script>...</vn_script>` 内部，支持四种自然行语法：

* **默认主视角（第一人称「我」）**：视觉小说默认透过**「我」**的眼睛看舞台、听声音、感受情绪。「我」的台词直接写 `我：「台词」`（默认不占中央立绘位），配合 `@pov(角色名)` 可随时把「我」无缝切换给任意角色。
* **角色对白**：`角色名(表情)：「台词」`。同一角色连续发言时，后续行可简写为 `(表情)「台词」` 或 `「台词」`。
* **角色心声**：`角色名(表情)：（心声内容）` 或独占一行 `@thought(角色名, 内容, expr=表情)`。
* **第一人称心声**：直接写 `（心声内容）`。引擎会自动将其归属给当前的「我」（默认玩家，或 `@pov(角色名)` 指定的任意视角角色），并隐藏外层括号以心声样式渲染。
* **旁白叙述**：直接写纯文本行，优先使用第一人称感官（我看到的构图、听到的停顿、手心的温度），与对白交替推进，每行保持 1–2 句。

### 1.2 机制一：`lines=N` 临时状态自动复位

带有临时持续特性的镜头、光影、声场与入侵指令，都支持追加 `lines=N` 参数。它表示“**播完 N 句台词/旁白后自动平滑复原**”（若本楼层剩余句数不足 N，也会在本楼结束时兜底复位），彻底解放 AI 手动写 `off` / `reset` 的记忆负担。

支持 `lines=N` 的内置指令共有 **14 条**：

| 分类 | 支持 `lines=N` 的指令 | 典型临时演出用途 |
| :--- | :--- | :--- |
| 场景与角色 | `@bg_blur`、`@silhouette`、`@portrait` | 短暂浅景深聚焦、两句黑影悬念、两句画外特写窗 |
| 镜头与光影 | `@camera`、`@cinema`、`@filter`、`@weather`、`@vignette`、`@overlay`、`@spotlight` | 缓推两句、回忆滤镜三句、短暂压迫暗角、单人聚光灯 |
| 声音声场 | `@sfx_loop`、`@bgm_filter`、`@bgm_vol` | 短暂心跳循环、隔门闷音两句、压低音乐听耳语 |
| 入侵特效 | `@ui_hijack`、`@cursor`、`@backlog_glitch` | 短暂改标题/按钮、视线跟踪两句、短暂污染回看 |

**实用原则**：长驻状态（如整场雨夜的 `@weather(rain)`、整段回忆的 `@filter(sepia)`）省略 `lines`；只在某几句台词间生效的情绪峰值（如心跳、闷音、缓推、暗角）一律带上 `lines=2` 或 `lines=3`。

### 1.3 机制二：句内内联卡点（Inline Execution）

大部分角色动作、镜头特效、音频与节奏指令（如 `@wait`、`@expr`、`@anim`、`@sfx`、`@camera`、`@speed`、`@textstyle`、`@flash`、`@shake`、`@rand` 等）都支持**直接嵌在台词句子中间**，引擎会在打字机逐字敲到该位置时精准触发。

对比一下“独立行”与“句内卡点”的体感差距：

```text
// 普通写法（动作与台词割裂，像念完再做动作）
@expr(林浅, 动摇)
@anim(林浅, flinch)
林浅：「我没事，真的……你别再问了。」

// 句内卡点写法（打字机走到省略号处停顿、变脸、轻颤，呼吸感拉满）
林浅(平静)：「我没事，真的……@wait(0.6)@expr(林浅, 动摇)@anim(林浅, flinch)你别再问了。」
```

### 1.4 机制三：持久状态保持与切景自动清理

* **跨回合自动保持**：`@bg`、`@bgm`、`@amb`、`@show`（含站位/表情/景深/景别/服装）在下一回合自动延续。场景、音乐或站位没变时直接接着演，无需重复刷一遍旧状态。
* **切景自动清理**：触发新的 `@bg(...)` 时，引擎会自动收起全屏 `@cg` 并清除残留的 `@sfx_loop`，避免上一幕的钟表滴答或心跳声串进新场景。
* **句末自动复位**：`@speed` 与 `@textstyle` 仅作用于当前这句台词，句末自动恢复正常语速与字体样式。
* **`@pov` 的特殊规则**：`@pov` 刻意不支持 `lines=N`，视角一旦切走就会稳定保持，直到显式写 `@pov(reset)` 才回到默认主角，防止幕中视角乱跳。

### 1.5 机制四：默认开启 vs 按题材开启（20 条进阶与 Meta 指令）

STGE 内置 **66 条** `@` 指令（含 `@branch`/`@endbranch`）。其中常规舞台指令默认开启，而 **20 条进阶流程、聚光灯/背景虚化与 Meta 入侵指令**默认关闭，需要在工作台或配置中按题材显式开启后再交由 AI 使用：

* **进阶视觉（2 条）**：`@bg_blur`、`@spotlight`
* **进阶流程与互动（10 条）**：`@if`、`@else`、`@endif`、`@show_if`、`@hide_if`、`@lock`、`@timer`、`@roll`、`@jump`、`@node`、`@slash`（共 11 个指令名，其中 `if/else/endif` 为条件组）
* **第四面墙 Meta 入侵（8 条）**：`@ghost_type`、`@ui_hijack`、`@fake_alert`、`@choice_tamper`、`@cursor`、`@toast_whisper`、`@backlog_glitch`、`@meta_sense`

## 第二章：舞台调度艺术——把每组指令用出“电影感”

### 2.1 空间、站位与角色调度

**核心指令**：`@show`、`@hide`、`@move`、`@distance`、`@frame`、`@costume`、`@silhouette`、`@portrait`、`@pov`

#### 用站位与景深演“心理距离”

舞台横向支持 7 个标准站位：`far_left / left / center_left / center / center_right / right / far_right`（也支持百分比定位，内置防重叠解算）；景深支持 `far / normal / close`；景别支持 `full / bust / face / legs`（默认 `bust`）。

不要把角色永远钉死在 `center + normal`。随着关系推进，用 `@move` 和 `@distance` 画出一条可见的距离弧光：

* **初见 / 疏离 / 戒备**：让角色待在 `right` 或 `center_right`，配 `dist=far`，留出大片空背景强调隔阂。
* **开始对话 / 敞开心扉**：用 `@move(角色, center, dist=normal)` 自然拉回视觉中心。
* **摊牌 / 暧昧 / 贴耳低语**：切入 `@distance(角色, close)`，甚至配合 `@frame(角色, face)`，让压迫感或心动感扑面而来。

#### 四种景别 `@frame` 的叙事分工

* `full`（全身）：首次登场交代穿搭、换装后展示全身造型（配合 `@costume`）、或在空旷场景表现孤单感。
* `bust`（半身，默认）：日常对白最舒服的黄金比例，兼顾表情与手势。
* `face`（大头特写）：极近距离对视、揭穿谎言、强忍泪水的一瞬间。
* `legs`（腿部/下身）：极具电影感的留白镜头——用于表现“低头不敢看人”“鞋尖不安地蹭地”“雨中停在眼前的双脚”或悬疑人物先露脚步再现身。

#### `@silhouette` 剪影与 `@portrait` 特写窗的妙用

* **黑影悬念到揭面**：`@show(陌生人, pos=center, silhouette=true)` 登场压低信息量，等走进灯光下再 `@silhouette(陌生人, off)` 配合 `@sfx(light switch)` 揭晓真容。
* **特写窗的 3 种高阶用法**：
  1. **隔空通话 / 对讲机**：舞台上只有主角与背景，左上角弹出 `@portrait(林浅, expr=担忧, lines=3)` 配合 `@bgm_filter(radio, lines=3)`，立刻做出“接通电话”的画面。
  2. **画外插话 / 偷听反应**：台前两人在争执，用 `@portrait(星野, expr=偷笑, lines=1)` 闪现门外偷听者的表情。
  3. **第一人称主角露脸**：主角平时不站舞台中央，但在关键瞬间用 `@portrait(主角名, expr=决意, lines=2)` 给自己一个情绪特写。

#### `@pov`：把「我」交给任意角色，拉满叙事上限

新版 `@pov` 可以直接选择**任意已登场角色**作为第一人称「我」的主视角，让同一套舞台瞬间拥有远超传统单线 Galgame 的叙事弹性：

* **默认主角视角（无需显式调用）**：`我：「……」`、`（心声）` 与第一人称旁白全部绑定默认玩家角色，画面正中央留给眼前正在对话的她/他。
* **任意角色主观视角 `@pov(角色名)`**：执行后，剧本里的第一人称「我」、无主心声 `（……）` 与发言人映射都会无缝切换到该角色。切换视角**不会**自动把她的立绘放上台——此时玩家可以真正“借她的眼睛”去看主角和其他人，非常适用于：
  1. **罗生门 / 同一场戏的双重视角**：刚演完“我”以为她冷漠转身离开，下一幕切 `@pov(林浅)`，重演她躲在楼梯间强忍委屈的内心独白；
  2. **换人控场 / 幕间番外**：在主线间隙切到配角、反派或青梅竹马视角，让玩家亲历隐藏暗线；
  3. **错位悬疑**：把视角悄悄交给失忆者或“叙述性诡计”角色，让第一人称心声本身成为谜题。
* **上帝群像视角 `@pov(omniscient)`**：进入全知群像模式，所有角色（含主角本人）均可同台站位演出；此时角色心声请用 `@thought(角色名, 内容, expr=表情)` 明确归属，未指定则默认承接上一位说话人。
* **切回主角 `@pov(reset)`**：视角切换刻意不支持 `lines=N` 自动复位，一旦移交就会稳定保持，直到显式写 `@pov(reset)` 才回到默认玩家，防止幕中视角乱跳。

### 2.2 表情、微动作与台词节奏

**核心指令**：`@expr`、`@anim`、`@wait`、`@speed`、`@autonext`、`@textstyle`、`@thought`

#### 11 种 `@anim` 物理微动作的情绪词典

| 动作名 | 视觉效果 | 最佳卡点时机 |
| :--- | :--- | :--- |
| `flinch` | 猛地一颤/畏缩 | 被戳中痛处、听见巨响、话锋突变的一瞬间 |
| `tremble` | 持续细微颤抖 | 强忍恐惧、压抑怒火、寒冷或委屈到发抖 |
| `lean_in` | 身体前倾逼近 | 好奇探身、压低声音说秘密、逼问或挑衅 |
| `step_back` | 后撤半步 | 防备、被吓到、突然拉开距离 |
| `nod` | 轻轻点头 | 答应、认可、故作镇定地附和 |
| `breath` | 深呼吸起伏 | 整理情绪、欲言又止、松一口气 |
| `jump` | 轻跳一惊 | 突然被叫到名字、惊喜、呆萌受惊 |
| `bounce` | 轻快弹跳 | 雀跃、得意、兴冲冲提出主意 |
| `sway` | 轻轻摇晃 | 困倦、微醺、犹豫不决、哼歌晃身 |
| `slump` | 泄气垮下 | 认输、疲惫、梦想破灭、无奈叹气 |
| `collapse` | 失力倒下 | 晕厥、脱力跪倒、重大打击后站立不稳 |

#### “口是心非”的表情反差法

最动人的表演往往不是“台词说开心就切开心”，而是**台词、表情、停顿、心声互相错位**：

* 嘴上说着“我没事”，先保持 `微笑`，在句尾 `@wait(0.6)` 后悄悄切 `@expr(角色, 移开视线)` 或接一句 `@thought` 暴露真实动摇。
* 先出动作再出词：先 `@anim(角色, breath)` + `@wait(0.5)`，再开口说话，人物立刻有了“活人思考的延迟”。

#### `@speed`、`@textstyle` 与 `@autonext` 的节奏魔术

* **一字一顿的压迫感**：`@speed(0.25)` 让打字机慢下来，每个字像钉子一样敲在屏幕上。
* **瞬间砸出的冲击词**：`@speed(instant)` + `@textstyle(shout)` 配合 `@shake(medium)`，让怒吼或惊呼零延迟糊脸。
* **耳语与回声**：`@textstyle(whisper)` 字体变轻变细，最适合搭配 `@bgm_vol(0.25, fade=0.8, lines=2)`；`@textstyle(echo)` 适合回忆残响、空旷走廊或梦中呼唤；`@textstyle(glitch)` 适合精神崩坏或电波干扰。
* **用 `@autonext` 演“打断与抢白”**：把 `@autonext(delay=0.15)` 放在被打断那句台词的句末（或前一行），打字机刚打到破折号就不等玩家点击，立刻被下一句强行截断，戏剧张力瞬间翻倍：

```text
林浅(慌乱)：「等等，那件事不是你想的——@autonext(delay=0.1)」
@sfx(slam desk)
@shake(light, target=stage)
星野(生气)：「@speed(instant)@textstyle(shout)够了！别再替他圆谎了！」
```

### 2.3 镜头语言与光影氛围

**核心指令**：`@camera`、`@bg_blur`、`@spotlight`、`@cinema`、`@filter`、`@weather`、`@vignette`、`@overlay`、`@eyelid`、`@shake`、`@flash`、`@cg`、`@cg_motion`

#### `@camera` 的 4 种运镜曲线

* `motion=slow_push`：缓慢推近。用于暧昧对视、真相渐近、情绪悄悄升温。
* `motion=slow_pull`：缓慢拉远。用于告别、抽离、一人独坐空教室的孤寂感。
* `motion=dolly_zoom`：希区柯克式滑动变焦。强烈的心理眩晕与认知崩塌，专留给重大反转或惊骇瞬间。
* `motion=snap_in`：急推追焦。配合 `focus=角色名`，像摄影机猛然甩向说话人，适合法庭对峙、抓包或突然回头。
* 叠加 `dutch=left/right`（荷兰角倾斜）：画面失衡，天生带着不安、疯狂、醉意或梦境的倾斜感。

#### 浅景深与舞台聚光灯（`@bg_blur` + `@spotlight`）

想做出“喧闹的人群突然退去，眼里只剩眼前这个人”的效果：

* `@bg_blur(medium, lines=3)` 只虚化背景层，保持前景立绘锐利清晰；
* 开启 `@spotlight(角色名, soft/normal/dramatic, lines=3)` 压暗周围与他人、只打亮主角，瞬间把日常舞台变成剧场独白空间。

#### `@eyelid` 主观眼睑演出

* 昏迷/入睡：`@eyelid(close)` 缓缓合眼，趁黑屏切 `@bg` 与 `@amb`，再 `@eyelid(open)` 睁眼醒来。
* 恍惚/强忍泪水/重逢不敢相信：`@eyelid(blink)` 眨眼一次，配合在眨眼前后切换立绘表情或让幻影 `@hide(角色)` 消失，做出“一眨眼人就不见了”的惊艳魔术！

#### 滤镜、粒子与叠层的克制叠法

* **温润日常**：`@weather(dust, intensity=light)`（阳光微尘）或 `@weather(sakura, intensity=light)`，不加过重暗角。
* **回忆/梦境**：`@filter(sepia)` 或 `@filter(dream)` + `@cinema(on)`（宽银幕黑边），需要胶片感可加 `@overlay(film)`。
* **危险/战损**：`@vignette(red, lines=3)` + `@overlay(blood, lines=2)` + `@flash(red, duration=0.25)`。
* **信号异常/精神污染**：`@overlay(scanlines/glitch, lines=2)` + `@textstyle(glitch)`。
* **剧情高潮 CG**：`@cg(林浅, 夕阳天台转身回眸的侧脸, transition=fade)` 触发全屏插画，紧接着加一句 `@cg_motion(slow_pan)` 或 `@cg_motion(zoom_in)` 让静止画缓缓流动起来，告别幻灯片感。

### 2.4 声音导演与声场魔术

**核心指令**：`@bgm`、`@amb`、`@sfx`、`@sfx_loop`、`@bgm_filter`、`@bgm_vol`

三轨音频各司其职，互相不顶替：

1. **BGM（情绪底色）**：切场景不必每次都换 BGM；同一段情绪延续时保留音乐，情绪彻底翻转或进入静默留白时用 `@bgm(stop, fade=1.5)` 优雅淡出——**“音乐突然停掉”往往比换一首激烈的歌更有杀伤力**。
2. **AMB（空间感）**：雨声、蝉鸣、教室嘈杂、海浪、夜风。一进新场景立刻配一条合适的 `@amb`，空镜立刻活过来。
3. **SFX 与 `sfx_loop`（物理实感）**：
   * `@sfx` 写 1–3 个具体拟音词或音频池标签，嵌在句中卡点（如倒茶、翻书、门响、快门、手机震动）。
   * `@sfx_loop` 专门处理不顶替 `@amb` 的局部循环声：钟表滴答（`tick`）、心跳（`heartbeat`）、电流嗡鸣（`static`），记得带 `lines=N` 或切景自动清除。

**两个被严重低估的高级声场指令**：

* `@bgm_vol(0.25, fade=0.8, lines=2)`：不关音乐，而是把 BGM 轻轻压低，让贴耳低语、叹息或一记清脆的 `@sfx` 浮到最前景。
* `@bgm_filter(muffled / underwater / radio, lines=N)`：
  * `muffled`：隔着一扇门听屋里的音乐、戴上耳机、或捂住耳朵。
  * `underwater`：溺水、脑中嗡鸣、遭受打击后听觉发闷失真。
  * `radio`：老式收音机、广播喇叭、电话听筒另一端。

### 2.5 叙事转场与仪式感阶梯

按“打断感由轻到重”，选对转场工具能极大提升流畅度：

| 级别 | 指令 | 适用时机 |
| :--- | :--- | :--- |
| 1 级（最轻） | `@banner(放学后, sub=旧教学楼三层)` | 不黑屏、不打断节奏的时间/地点轻提示 |
| 2 级（柔和） | `@bg(活动室_黄昏, transition=blur_dissolve, caption=夕阳落进窗框的时候)` | 思绪飘远、温柔切景、回忆滑入 |
| 3 级（片头） | `@title(第二幕 没寄出的信, sub=Act II)` | 透出实景柔焦的电影式章节开幕卡 |
| 4 级（硬切） | `@cutscene(三天后, sub=梅雨季, theme=black)` | 大跨度时间跳跃、场景彻底切换、黑白幕收束 |
| 5 级（凝视） | `@caption(那一年夏天，我们谁也没有回头。, style=dark)` | 隐藏聊天框的居中大字金句独白，用于幕末余韵 |

想在开场或高潮给玩家看 2 秒纯净空镜，还可以组合 `@ui(hide)` → `@wait(1.8)` → `@ui(show)`。

## 第三章：10 套即抄即用的“黄金组合拳”（以「我」为主视角）

以下分镜范例均严格遵循引擎语法，可直接作为作品世界书里的导演示范或灵感母版。

### 组合 1：清冷纯爱 / 午后留白（克制美学）

**核心思路**：不用任何重特效，只靠微尘粒子、缓慢推镜、停顿与轻微表情反差营造电影呼吸感。

```text
@bg(图书馆_午后, transition=crossfade)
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
我：「大概是因为，这里能刚好看见风吹动窗帘。」
```

### 组合 2：暧昧靠近 / 世界静音

**核心思路**：背景虚化 + 景深拉近 + 音量压低 + 耳语字效，把空间收窄到只剩彼此呼吸。

```text
@move(林浅, center, dist=close)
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
我：「……一定是空调坏了吧。」
```

### 组合 3：争执升温与抢话打断

**核心思路**：用 `@autonext` 制造真正的“话没说完就被截断”，配合拍桌音效与瞬间砸出的怒吼。

```text
@show(林浅, pos=center, expr=委屈, dist=normal)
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
（话一出口我就后悔了，但空气已经像被那一声拍桌劈成了两半。）
```

### 组合 4：真相撞击 / 意识抽离

**核心思路**：希区柯克变焦 + 水下声场滤镜 + 心跳循环 + 荷兰角，把“脑子嗡的一声”直接演出来。

```text
@sfx(ear ringing)
@bgm_filter(underwater, lines=3)
@sfx_loop(heartbeat, lines=3)
@camera(zoom=1.22, dutch=left, motion=dolly_zoom, lines=3)
@vignette(dark, lines=3)
照片背面的日期，比她宣称认识我的那天整整早了两年。
@speed(0.3)
（……不对。如果那天她就在现场，那站在楼梯口的人是谁？）
@anim(林浅, step_back)
林浅(平静)：「@textstyle(echo)你终于翻到背面了啊。」
我：「……这上面的人，真的是你吗？」
```

### 组合 5：隔门偷听 / 电话那头

**核心思路**：舞台保持空场景，用 `@portrait` 弹出对方特写，配合 `radio` 或 `muffled` 声场滤镜。

```text
@bg(走廊_夜, transition=crossfade)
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
听筒里只剩下一声干脆的忙音，我攥紧手机站在冷风里。
```

### 组合 6：昏迷苏醒与一眨眼幻影

**核心思路**：利用 `@eyelid` 遮挡切景，再借一次 `blink` 让人物凭空消失。

```text
@eyelid(close)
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
再睁眼时，床边只有被风吹动的白色帘布，空无一人。
```

### 组合 7：回忆与梦境滑入

**核心思路**：柔焦切景 + 怀旧滤镜 + 宽银幕黑边 + 胶片质感，进出回忆有明确边界。

```text
@cutscene(三年前的夏夜, sub=旧车站, theme=white)
@bg(站台_夏夜, transition=blur_dissolve)
@filter(sepia)
@cinema(on)
@overlay(film)
@amb(夏夜虫鸣与远方列车)
@bgm(怀旧钢琴曲, fade=1.5)
@show(林浅, pos=center_left, expr=微笑, dist=normal)
@costume(林浅, summer_uniform)
林浅(微笑)：「等下一班车过去，我们就再也不会来这里了吧。」
```

### 组合 8：双人夹击修罗场（「我」被夹在镜头中间）

**核心思路**：保持默认第一人称「我」不占立绘位，左右站满两位角色，镜头随她们的交锋来回追焦，压迫感和代入感远胜旁观视角。

```text
@show(林浅, pos=left, expr=平静, dist=normal)
@show(星野, pos=right, expr=冷笑, dist=normal)
@camera(zoom=1.12, focus=星野, motion=snap_in, lines=1)
星野(冷笑)：「真巧，你也刚好顺路？」
@camera(zoom=1.12, focus=林浅, motion=snap_in, lines=1)
林浅(微笑)：「嗯，毕竟我比你早十分钟到这里。」
@wait(0.6)
（左右两道视线同时钉在我身上，手里的汽水罐突然变得有千斤重。）
我：「那个……我突然想起值日还没倒垃圾——」
@camera(reset)
```

### 组合 9：`@pov` 任意角色换魂 / 双重视角罗生门

**核心思路**：同一场告别刚以「我」的视角演完，立刻用 `@cutscene` + `@pov(林浅)` 把「我」移交给她——隐藏她的立绘，让玩家亲身感受她藏在微笑背后的委屈与心声，幕末再 `@pov(reset)` 交还主角。

```text
@cutscene(同一天的傍晚, sub=Lin's Side, theme=white)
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
@pov(reset)
```

### 组合 10：高潮 CG 与电影感落幕

**核心思路**：纯享空镜 → 全屏 CG + 动态运镜 → 居中金句 → 结局卡点亮图鉴。

```text
@bgm(终章主题曲, fade=2.0)
@cg(林浅, 飘雪的站台前她转身笑着挥手, transition=fade)
@cg_motion(slow_pan)
@weather(snow, intensity=medium)
@ui(hide)
@wait(2.0)
@ui(show)
林浅(微笑)：「明年雪再下起来的时候，记得把那本书还给我。」
@caption(有些告别没有声音，只是像雪一样落满了整个冬天。, style=dark)
@ending(true, 雪落之前的借书卡, True End · 感谢游玩)
```

## 第四章：进阶玩法与“意想不到的好玩套路”

当常规舞台已经驾轻就熟，下面这批进阶指令和 Meta 机制可以把视觉小说玩成**解谜轮回、跑团冒险，甚至打破第四面墙的心理游戏**。

### 4.1 互动机制组合玩法（使用前先在工作台开启对应开关）

#### 玩法 1：跨周目“带钥匙轮回”解谜

**组合**：`@choice(anchor=...)` + `@lock` + `@var(local:keys, assign, ...)` + `@jump`

核心机制：`local:` 变量归属当前聊天持久化，即使玩家跳回锚点或重走分支，`local:keys` 里的钥匙也不会丢失。

* **注意顺序**：`@lock`、`@timer`、`@show_if`、`@hide_if`、`@choice_tamper` 必须紧贴在目标 `@choice` **之前**，选项序号从 `1` 开始。

```text
@lock(2, 门禁记录, 质问她昨晚十点去过哪里)
@choice(A: 先顺着她的话聊下去, B: 拿出门禁记录当场对质, anchor=天台对质)
@branch(A)
  @var(local:keys, assign, 门禁记录)
  你在她离开后捡到了保安室掉出的出入单。
  @jump(天台对质)
@branch(B)
  @anim(林浅, flinch)
  林浅(动摇)：「……你怎么会有那张单子？」
@endbranch
```

#### 玩法 2：不可逆的极限限时抉择

**组合**：`@timer(秒数, 超时序号)` + `@sfx_loop(tick)` + `@choice`

`@timer(8, 3)` 会在选项旁显示 8 秒倒计时；一旦超时，引擎自动替玩家选中第 3 项，并且**永久锁定其余选项**（连回溯都改不了错过的结果），最适合紧急拆弹、生死一瞬间或压迫审讯。

```text
@sfx_loop(tick, lines=2)
@vignette(red, lines=2)
列车进站的强风已经卷起了站台上的落叶。
@timer(8, 3)
@choice(伸手拉住她, 大喊她的名字, 僵在原地没能动弹)
```

#### 玩法 3：视觉小说跑团（前端真掷骰 + 条件分流）

**组合**：`@roll` + `@if` / `@else` / `@endif` + `@rand`

* `@roll(1d20, check)` 在前端真实掷骰并写入变量 `check`（默认 `once=true` 同楼层防刷），紧接着用 `@if(check >= 15)` 直接当场判定大成功或失败。
* 单参 `@roll(1d6)` 或 `@rand(候选1, 候选2, ...)` 还支持内联嵌套，给重复场景增加细腻的随机变化：

```text
你深吸一口气，试着在保安转头前把门推开一条缝。
@roll(1d20, stealth)
@if(stealth >= 14)
  @sfx(door creak soft)
  门轴几乎没有发出声音，你顺利闪进了档案室。
@else
  @sfx(door bang)
  @shake(light, target=all)
  生锈的合页发出一声刺耳的尖叫，走廊尽头的手电筒光瞬间扫了过来！
@endif
```

随机微动作与台词变体（确定性随机，同一楼层回看不会乱变）：

```text
@rand(@anim(星野, bounce), @anim(星野, sway))
星野(得意)：「@rand(哼，我就知道你会来。, 迟到了三分钟，罚你请我喝汽水！)」
```

#### 玩法 4：隐藏条件选项与好感暗线

**组合**：`@show_if` / `@hide_if` + `@var`（对接 MVU `stat_data`）

好感不够时不显示表白选项，或拥有特定线索时才浮现隐藏质问：

```text
@show_if(2, 角色.林浅.好感度 >= 60)
@hide_if(3, local:keys contains 门禁记录)
@choice(礼貌告别, 轻轻拉住她的袖口, 假装什么都没发现)
```

#### 玩法 5：无剧透剧本状态机（`@node`）

当作品配置了剧情节点图（Story Graph）时，每个节点只向 AI 注入当前幕的导演目标与合法出口的一句话路标，彻底隔离后续剧透。AI 在达成条件时于幕末或 `@branch` 内写一句 `@node(act2_confront)`，下一回合便无缝切换到第二幕的剧本与演出指示。

#### 玩法 6：安全封装酒馆斜杠命令（`@slash`）

`@slash(/命令)` 默认关闭。最佳实践不是直接把裸 `@slash` 交给 AI，而是用**自定义组合宏**把某条固定的 QuickReply 或 `/echo` 封装成具名语义指令，再暴露给 AI。

### 4.2 第四面墙 Meta 入侵玩法（8 条 Meta 指令协同）

Meta 指令全部默认关闭，只在**心理恐怖、病娇觉醒、赛博电波、破壁喜剧**等题材按需开启。切忌一开局就狂轰滥炸，最绝的用法是**从细微异样层层递进**：

#### 递进 1：轻微异常（让玩家怀疑“是我看花眼了吗？”）

* `@cursor(gaze, lines=3)`：鼠标移动时，台上角色的立绘视线会微微跟着指针转动。
* `@ui_hijack(title, 她正在看着你, lines=2)`：悄悄把浏览器标签页标题改掉，几句后自动恢复。
* `@toast_whisper(别走太远, sender=她, notify=true)`：屏幕右下角弹出一句低语气泡（玩家切到别的标签页时甚至能触发系统通知）。

#### 递进 2：剥夺控制权（“你以为你在玩游戏？”）

* `@ghost_type(我不会离开你的, lock=true, send_label=回答我)`：输入框自动一个字一个字敲出角色想让你说的话，并短暂锁定输入、把发送按钮文案改成“回答我”。
* `@choice_tamper` 四段式玩弄选项（紧贴在 `@choice` 之前）：
  * `evade`：鼠标一靠近目标选项，按钮就躲开；
  * `rewrite`：鼠标悬停上去，选项文字瞬间变成 `text=...`（例如把“拒绝她”改成“留下来陪我”）；
  * `force`：无视玩家犹豫，延迟 `delay` 毫秒后强制选中目标项；
  * `countdown`：带倒计时逼选目标项。

```text
@cursor(eye, lines=3)
@ui_hijack(send_btn, 别点那里, lines=2)
@choice_tamper(rewrite, target=2, text=我哪儿也不去)
@choice(留下来陪她, 转身离开房间)
```

#### 递进 3：篡改记忆与反抓包读心

* `@backlog_glitch(strike, 你记错了, lines=3)`：视觉污染历史回看记录（`redact` 涂黑 / `strike` 红字删改 / `corrupt` 乱码），不破坏真实聊天数据，但玩家一翻回看毛骨悚然。
* `@fake_alert(记忆校验失败, 检测到未授权的回溯行为, buttons=对不起|我错了, style=system)`：弹出仿系统报错弹窗，不管点哪个按钮都是她想听的答案。
* `@meta_sense`：开启后被动记录玩家的**SL 回溯、重 roll、编辑/删除消息、长时间犹豫、切后台、切角色、按 Esc/F5**等元行为。在世界书或提示词模板里读取这些记录，角色就能在下一回合冷不丁地说出一句：“刚才你删掉重来的那句话，其实我看见了。”

## 第五章：把这本手册真正“教会 AI”——世界书落地与调教指南

写完手册只是第一步，**绝对不要把整本几千字的手册直接贴进全局预设**——那既浪费 Token，又会让 AI 在清冷纯爱卡里忍不住想试探恐怖特效。

最稳的落地方法遵循 **“三层解耦 + 指令入卡 + 双向裁剪”**：

1. **全局预设保持极简**：只保留最通用的视觉小说叙事范式（短行节奏、视听去冗余、主角驱动、静默思考不泄出）。
2. **引擎自动注入负责“工具箱”**：只提供当前卡此刻开启的指令签名与实际入库的立绘/背景/音频标签。
3. **单卡世界书负责“教 AI 演好这部戏”**：把本手册的方法论拆成三块融进世界书——**作品导演圣经（含 1–2 段黄金分镜示范）**、**角色表演手册（表情/景深/动作倾向）**、**绿灯场景声画机关表（按场景触发）**。

### 5.1 不同题材的指令双向裁剪参考表

| 作品题材 | 推荐开启的进阶指令 | 推荐主动关闭的默认指令 | 演出主色调 |
| :--- | :--- | :--- | :--- |
| 清冷纯爱 / 文艺日常 | `@bg_blur` | `@shake`、`@flash`、`@overlay`、`@vignette` | 留白、`slow_push`、微尘/樱花、轻压音量 |
| 校园轻喜剧 / 群像 | `@spotlight`、`@pov` | `@vignette`、`@overlay` | `autonext` 抢话、`bounce`/`jump`、`focus` 追焦 |
| 悬疑推理 / 轮回解谜 | `@if/@else/@endif`、`@lock`、`@timer`、`@show_if/@hide_if`、`@jump`、`@node`、`@spotlight` | 无（按需保留全部声画） | `dolly_zoom`、`bgm_filter`、`sfx_loop`、剪影与钥匙锁 |
| 跑团冒险 / 数值养成 | `@roll`、`@if/@else/@endif`、`@show_if/@hide_if`、`@node` | `@overlay`（非科幻时） | 暗骰判定、状态分流、换装与多结局 |
| 病娇 / 第四面墙 Meta | 8 条 Meta 指令按剧情阶段逐步解禁 + `@bg_blur` | 无 | `gaze` 视线跟踪、`choice_tamper`、`ghost_type`、`backlog_glitch` |

### 5.2 把高频组合拳封装成“导演意图宏”（自定义指令）

如果某套 3–4 条指令的组合在你的卡里反复出现，与其每次盼着 AI 记全所有参数，不如在工作台封装成**自定义组合指令**（支持 `{{参数}}`、`$1`、`$*` 与多模板随机抽取），让 AI 直接调用导演意图：

* **宏示例 1：`@心跳骤停(char)`**
  * 展开模板：`@sfx(ear ringing) @bgm_filter(underwater, lines=3) @sfx_loop(heartbeat, lines=3) @camera(zoom=1.18, dutch=left, motion=dolly_zoom, lines=3) @vignette(dark, lines=3) @anim({{char}}, flinch)`
  * 作用：AI 只需写一句 `@心跳骤停(林浅)`，六重声画瞬间同步到位。
* **宏示例 2：`@贴耳低语(char)`**
  * 展开模板：`@move({{char}}, center, dist=close) @bg_blur(medium, lines=2) @bgm_vol(0.25, fade=0.8, lines=2) @anim({{char}}, lean_in) @textstyle(whisper)`
  * 作用：一键切入私密浅景深与耳语声场。
* **宏示例 3：`@切入回忆(scene, title)`**
  * 展开模板：`@cutscene({{title}}, theme=white) @bg({{scene}}, transition=blur_dissolve) @filter(sepia) @cinema(on) @overlay(film)`
  * 作用：保证全剧回忆段落的视觉语言 100% 统一。

### 5.3 可直接粘贴到世界书的三段正向引导模板

> 以下模板采用正向导演口吻，未包含任何内部工具缩写，可直接改写角色名与场景名后放入核心世界书。

#### 模板 A：作品导演圣经（常驻条目）

```markdown
【演出与分镜风格】
本作品以第一人称「我」为主视角，追求细腻克制的视觉小说电影感。旁白与心声优先从「我」的感官出发，让镜头、停顿、声场与表情替旁白说话；画面与微动作已经演出的情绪，文字专注写气温、光线与潜台词。需要切换其他角色的隐藏视角时，使用 @pov(角色名) 并在幕末用 @pov(reset) 交还主角。
- 节奏与卡点：在台词情绪转折、犹豫或被戳中心事的瞬间，在句中顺滑插入 @wait、@expr、@anim 或 @sfx，打出活人的呼吸与延迟。
- 空间与距离：用站位与景深体现心理距离——疏离时保持侧位与 dist=far，关系靠近或坦白时用 @move 与 dist=close 自然拉近。
- 临时状态自觉复原：情绪峰值用的 @camera、@bg_blur、@bgm_vol、@bgm_filter、@vignette 等统一附带 lines=2~3 自动回正；持续整幕的背景、音乐与站位保持即可。
```

#### 模板 B：角色表演手册片段（按角色建条）

```markdown
【演员表演指导：林浅】
- 表情反差：她习惯用礼貌掩饰真实情绪。被触及心事时先停顿 @wait(0.6)，保持平静或浅笑说完前半句，再在句尾切「移开视线」或通过内心独白流露动摇。
- 肢体倾向：紧张时倾向 @anim(林浅, breath) 或轻退 @anim(林浅, step_back)；真正放松凑近时才用 @anim(林浅, lean_in) 配合 @textstyle(whisper)。
- 景深弧光：前期多停留在 right 与 dist=far；信任建立后逐渐移向 center 与 dist=normal/close。
```

#### 模板 C：场景声画机关表（绿灯关键词条目）

```markdown
【场景声画机关：摄影部活动室（黄昏）】
空间与光影：西向落地窗洒进橘红斜阳，尘埃在光柱里缓慢浮动，长桌摆着旧显影盘与胶卷盒。
可联动调度：
- 初入空镜或沉默对视：配合 @weather(dust, intensity=light, lines=3) 与 @camera(motion=slow_push, lines=2) 定格午后余温。
- 拉上遮光帘进入暗房状态：用 @sfx(curtain) 切入暗房背景，叠加 @vignette(dark, lines=3) 与 @bgm_vol(0.35, fade=1.0, lines=3) 营造私密空间。
```

## 附录：全量 66 条内置 `@` 指令速查矩阵

> 说明：**默认**列中“开”表示默认注入、“关”表示需在工作台按题材开启、“伴生”表示随 `@choice` 自动生效；**内联**列表示能否嵌在台词句中精准卡点；**`lines`** 列表示是否支持 `lines=N` 自动复原。

### 场景（Scene）

| 指令签名 | 默认 | 内联 | `lines` | 舞台用途 |
| :--- | :---: | :---: | :---: | :--- |
| `@bg(背景标签, transition=?, caption=?)` | 开 | 否 | 否 | 切背景（自动清 CG 与 `sfx_loop`），支持 9 种过渡与过场字幕 |
| `@cg(角色1/角色2\|off, 画面描述?, transition=?)` | 开 | 否 | 否 | 触发/退出全屏剧情 CG（勿放在 `@branch` 块内） |
| `@cg_motion(zoom_in/zoom_out/pan_up/pan_down/slow_pan/off)` | 开 | 是 | 否 | 为当前剧情 CG 增加缓慢推拉或扫镜动态 |
| `@bg_blur(off/light/medium/heavy\|像素值, lines=?)` | 关 | 否 | 是 | 单独虚化背景层而保持前景立绘锐利 |

### 角色（Character）

| 指令签名 | 默认 | 内联 | `lines` | 舞台用途 |
| :--- | :---: | :---: | :---: | :--- |
| `@show(角色名, pos=?, expr=?, dist=?, frame=?, anim=?, silhouette=?)` | 开 | 是 | 否 | 角色登场并设置站位、表情、景深、景别、进场与剪影 |
| `@hide(角色名\|all, anim=?)` | 开 | 是 | 否 | 指定角色或全员退场 |
| `@expr(角色名, 表情)` | 开 | 是 | 否 | 切换在场角色表情差分，支持句内卡点变脸 |
| `@costume(角色名, 服装名\|default)` | 开 | 是 | 否 | 切换服装/形态套组 |
| `@move(角色名, 站位, dist=?, frame=?)` | 开 | 是 | 否 | 平滑走位，可同步调整景深与景别 |
| `@distance(角色名, close/normal/far)` | 开 | 是 | 否 | 单独调整角色立绘景深远近 |
| `@frame(角色名, bust/full/face/legs)` | 开 | 是 | 否 | 切换立绘构图景别（默认 `bust`） |
| `@silhouette(角色名, on/off, lines=?)` | 开 | 是 | 是 | 切换黑影剪影状态（制造神秘人物/揭面） |
| `@portrait(角色名\|off, expr=?, silhouette=?, lines=?)` | 开 | 是 | 是 | 左上角弹出特写窗（通话、画外反应、主角露脸） |
| `@anim(角色名, 动作名)` | 开 | 是 | 否 | 播放 11 种物理微动作（`tremble/flinch/lean_in/nod/breath/jump/slump/step_back/bounce/sway/collapse`） |
| `@pov(角色名\|omniscient\|reset)` | 开 | 是 | 否 | 切换第一人称视角或进入上帝群像模式（需手动 `reset`） |

### 镜头与特效（Camera & FX）

| 指令签名 | 默认 | 内联 | `lines` | 舞台用途 |
| :--- | :---: | :---: | :---: | :--- |
| `@camera(zoom=?, pan=?, vpan=?, focus=?, dutch=?, motion=?, lines=?)` | 开 | 是 | 是 | 舞台全局推拉、平移、聚焦、荷兰角与 4 种运镜曲线；`@camera(reset)` 复原 |
| `@shake(light/medium/heavy, target=all/stage/sprite?)` | 开 | 是 | 否 | 瞬时震屏冲击 |
| `@cinema(on/off, lines=?)` | 开 | 是 | 是 | 上下压入电影宽银幕黑边 |
| `@flash(white/red/black/gold, duration=?)` | 开 | 是 | 否 | 瞬时全屏闪光 |
| `@filter(off/sepia/noir/night/dream/blur/vignette, lines=?)` | 开 | 是 | 是 | 全局色彩与氛围滤镜 |
| `@weather(off/rain/snow/fog/embers/dust/sakura/hearts, intensity=?, lines=?)` | 开 | 是 | 是 | 前景环境粒子氛围 |
| `@vignette(dark/red/pink/off, lines=?)` | 开 | 是 | 是 | 屏幕边缘压迫/危险/心动晕影 |
| `@overlay(scanlines/film/glitch/blood/dream/off, lines=?)` | 开 | 是 | 是 | 全屏质感叠层 |
| `@eyelid(close/open/blink)` | 开 | 是 | 否 | 第一人称闭眼、睁眼或眨眼主观镜头 |
| `@spotlight(角色名\|off, soft/normal/dramatic?, lines=?)` | 关 | 否 | 是 | 聚光灯打亮指定角色并压暗背景与他人 |

### 音频（Audio）

| 指令签名 | 默认 | 内联 | `lines` | 舞台用途 |
| :--- | :---: | :---: | :---: | :--- |
| `@bgm(曲名或标签\|stop, fade=?)` | 开 | 是 | 否 | 切换或淡出停止背景音乐 |
| `@amb(关键词或标签\|stop)` | 开 | 是 | 否 | 切换或停止环境白噪音 |
| `@sfx(英文拟音词或标签)` | 开 | 是 | 否 | 一次性音效，适合句内精准卡点 |
| `@sfx_loop(音效标签\|off, lines=?)` | 开 | 是 | 是 | 循环氛围音效（不顶替 `@amb`，切景自动清除） |
| `@bgm_filter(muffled/underwater/radio/off, lines=?)` | 开 | 是 | 是 | 给当前 BGM 施加隔墙闷音/水下/收音机空间声场 |
| `@bgm_vol(0.0~1.0, fade=?, lines=?)` | 开 | 是 | 是 | 临时压低或恢复 BGM 音量 |

### 界面与文字节奏（UI & Text）

| 指令签名 | 默认 | 内联 | `lines` | 舞台用途 |
| :--- | :---: | :---: | :---: | :--- |
| `@ui(hide/show)` | 开 | 否 | 否 | 隐藏或恢复聊天框与顶栏，展示纯享空镜 |
| `@banner(主文字, sub=?)` | 开 | 否 | 否 | 顶部轻量时空横幅（不黑屏） |
| `@title(主标题, sub=?)` | 开 | 否 | 否 | 透出实景柔焦的电影片头式章节标题卡 |
| `@caption(文本, style=clear/dark?)` | 开 | 否 | 否 | 隐藏聊天框的居中大字打字机独白 |
| `@cutscene(主标题, sub=?, theme=black/white?)` | 开 | 否 | 否 | 全屏黑幕/白幕转场卡 |
| `@wait(0.2~3.0)` | 开 | 是 | 否 | 节奏停顿，支持句内与动作串联 |
| `@speed(0.15~2.5\|slow/normal/fast/instant)` | 开 | 是 | 否 | 调整当前句打字机语速，句末自动恢复 |
| `@autonext(delay=?)` | 开 | 是 | 否 | 打字完毕不等点击自动切入下一句（抢白/打断） |
| `@textstyle(shout/whisper/echo/glitch/normal)` | 开 | 是 | 否 | 改变当前句文字特效，句末自动恢复 |
| `@thought(角色名, 内容, expr=?)` | 开 | 否 | 否 | 独占一行输出指定角色内心独白 |

### 流程与交互（Flow）

| 指令签名 | 默认 | 内联 | `lines` | 舞台用途 |
| :--- | :---: | :---: | :---: | :--- |
| `@choice(选项A, 选项B, anchor=?)` | 开 | 否 | 否 | 弹出分支选项；支持 `A: 文案` 本地分流与 `anchor` 锚点 |
| `@branch(分支键)` | 伴生 | 否 | 否 | 开始与 `@choice` 键名对应的本地分流块 |
| `@endbranch` | 伴生 | 否 | 否 | 结束当前 `@branch` 分流块 |
| `@var(变量路径, 操作/值, 参数?)` | 开 | 否 | 否 | 修改剧情变量（无前缀桥接 MVU；`local:`/`global:` 读写酒馆原生变量） |
| `@rand(候选1, 候选2, ...)` | 开 | 是 | 否 | 确定性随机抽选 1 项，支持嵌套指令 |
| `@ending(true/happy/good/normal/bad/secret, 标题, 副标题?)` | 开 | 否 | 否 | 触发电影级结局落幕卡并点亮图鉴 |
| `@if(条件表达式)` | 关 | 否 | 否 | 按变量条件控制剧本分支（支持比较符、`contains`、`&&`、`\|\|`、`!`） |
| `@else` | 关 | 否 | 否 | `@if` 条件不成立时的分支 |
| `@endif` | 关 | 否 | 否 | 结束最近的 `@if` 分支 |
| `@show_if(序号, 条件表达式)` | 关 | 否 | 否 | 紧贴 `@choice` 前，满足条件才显示该选项 |
| `@hide_if(序号, 条件表达式)` | 关 | 否 | 否 | 紧贴 `@choice` 前，满足条件时隐藏该选项 |
| `@lock(序号, 钥匙ID, 提示?)` | 关 | 否 | 否 | 紧贴 `@choice` 前，给选项上锁（需 `local:keys` 含对应钥匙） |
| `@timer(秒数, 超时序号?)` | 关 | 否 | 否 | 紧贴 `@choice` 前，限时倒计时，超时自动选默认项并永久锁死其余项 |
| `@roll(骰子表达式, 目标变量?, once=?)` | 关 | 是 | 否 | 前端掷骰（单参内联返回数字，双参写入变量） |
| `@jump(锚点名, once=?)` | 关 | 否 | 否 | 跳回同楼或跨楼 `anchor` 锚点（跨楼自动开新分支） |
| `@node(节点ID)` | 关 | 否 | 否 | 推进至剧情节点图中的下一个合法节点，无剧透切换下一幕注入 |
| `@slash(/命令, once=?)` | 关 | 是 | 否 | 执行酒馆原生斜杠命令或 QuickReply（推荐封装为自定义宏使用） |

### 入侵与第四面墙（Meta）

| 指令签名 | 默认 | 内联 | `lines` | 舞台用途 |
| :--- | :---: | :---: | :---: | :--- |
| `@ghost_type(文本\|off, lock=?, send_label=?)` | 关 | 否 | 否 | 劫持输入框逐字幽灵打字，可短暂锁定并替换发送键提示 |
| `@ui_hijack(title/send_btn/char_name/off, 文本?, lines=?)` | 关 | 否 | 是 | 临时篡改浏览器标签标题、发送按钮文案或角色显示名 |
| `@fake_alert(标题, 正文, buttons=?, style=native/system?)` | 关 | 否 | 否 | 弹出仿原生或系统报错风格的假弹窗并记录点击 |
| `@choice_tamper(evade/rewrite/force/countdown/off, target=?, text=?, delay=?)` | 关 | 否 | 否 | 紧贴 `@choice` 前，篡改选项交互（闪避/悬停改字/强制选/倒计时） |
| `@cursor(eye/glitch/hide/gaze/off, lines=?)` | 关 | 否 | 是 | 切换光标样式或开启立绘视线微跟随指针 |
| `@toast_whisper(内容, sender=?, notify=?)` | 关 | 否 | 否 | 右下角弹出私信气泡，切后台时可发系统通知 |
| `@backlog_glitch(redact/strike/corrupt/off, 文本?, lines=?)` | 关 | 否 | 是 | 视觉污染回看记录（涂黑/删改/乱码），不改动真实聊天 |
| `@meta_sense` | 关 | 否 | 否 | 被动抓包玩家 SL、重 roll、删改、犹豫、切后台、Esc/F5 等元行为 |
