---
name: stge-card-authoring
description: Author, maintain, and tune ST-Galgame-Engine (STGE) character cards, User Personas, multi-character group chats, MVU/EJS dynamic worldbooks (including director bibles, character acting/expression guides, green-light scene audiovisual mechanics, and story-graph @node flows), persona-tailored sprite & unified-style background batch generation, <vn_script> openings, @ directives, sprite/background/audio media tag optimization, prompt templates, themes, presets, and QuickReplies via the stge-proxy MCP server. Use whenever the user asks to build an STGE card from scratch or edit an existing one, generate character sprites/backgrounds via workbench MCP, write or debug <vn_script> / @ directives, structure a Narrator-card + Group-chat + Worldbook setup, configure MVU/EJS dynamic prompt injection or story-graph nodes, or tune STGE sprite/background/audio tags and UI assets.
---

# STGE 制卡与演出工作流 Skill

本 Skill 用于指导 Agent 通过 `stge-proxy` MCP 工具，按照 **ST-Galgame-Engine（STGE）** 的核心架构与导演演出文法，完成群聊式 STGE 卡的策划、世界书编排（MVU + EJS 动态注入 + 导演调度入卡 + 剧情节点图）、`<vn_script>` 开场白与 `@` 指令编写、视听素材配置及热同步调优。

---

## 一、核心架构认知：三层解耦 + 旁白主控群聊 + 指令入卡

**STGE 卡不是换皮的 AIRP 角色卡，而是独立的可游玩视觉小说作品。设计时必须坚持「三层解耦」与「指令入卡」：**

### 1. 三层提示词职责边界
- **全局预设（极简底层宪法）**：只负责最通用的 VN 演艺范式（短行节奏、视听去冗余、主角驱动、防全知、静默思考不泄出），**严禁把单卡题材基调、防媚强度或具体 `@` 指令清单写死在全局预设里**。
- **STGE 引擎注入（瘦身工具箱）**：只提供当前卡此时此刻可用的 `@` 指令签名、表情/服装表、背景/音频标签和当前舞台状态；它是 API 清单，不承担“教 AI 如何演好这部作品”的任务。
- **STGE 卡世界书（真正的导演分镜圣经）**：**指令是导演在该幕下用来增强画面感与表现力的工具**，必须融入单卡的题材基调、角色表演手册、场景声画机关、剧情节点与黄金分镜示范中，而不是孤零零留在底部指令表里让 AI 盲猜。

### 2. 「旁白主控 + 演员空壳 + 单世界书驱动」结构
1. **旁白卡（Narrator Card / 主控卡）**
   - 负责承载开场白（`first_mes` / `alternate_greetings`）的 `<vn_script>` 首幕演出。
   - **唯一绑定核心世界书**（`extensions.world`）。
   - **改世界书 = 改 STGE 卡**：绝大多数卡体迭代只需通过 `st_upsert_worldbook_entry` 修改绑定世界书，无需频繁改写角色卡本体。
2. **演员卡（Member Cards / 角色卡）**
   - 仅需提供**角色姓名**和**头像**加入群聊，对应本地立绘目录 `characters/<角色名>/`（换装放子目录）。
   - **不在演员卡本体堆砌人设或绑定各自世界书**；所有角色人设、表演与表情调度法则、关系网、阶段变化全部收拢到旁白卡绑定的核心世界书中统一管理。
   - 加入群聊后，STGE 的 `getActiveCharacters()` 会自动收集所有群成员及当前激活的 User Persona，将全员可用表情表与服装表注入导演提示词，支持同台多角色调度。
3. **核心世界书（Master Worldbook）**
   - 存放：MVU 初始化条目（`[InitVar]`）与变量读写规则、**作品导演圣经（含题材边界与分镜范例）**、**角色演员表演手册（含表情/景深/动作调度）**、**绿灯按需触发的场景声画机关表**、以及基于 **EJS / 剧情节点图（`story-graph`）** 的分幕推进与演出引导。
4. **作用域隔离（Scope）**
   - 群聊的 STGE 配置（背景映射、音频池、指令开关、自定义指令、提示词模板、剧情节点图）统一写入 `scope = "group:<groupId>"`。
   - 单卡模式使用 `scope = "char:<avatar.png>"`；通用默认配置用 `scope = "global"`。
   - 多角色 TTS 音色、台词配色与 `spriteTagMap` 立绘标签映射为全局共享。

---

## 二、MCP 工具与操作铁律

### 操作铁律
1. **先盘点，再动手**：任何写操作前，必须先读取群聊/旁白卡/世界书/本地立绘/当前 STGE 配置，严禁凭空猜测角色名、立绘表情名、背景标签或已有变量路径。
2. **分阶段推进，严守人工确认闸门**：从零制卡不是单轮一口气跑完的任务；每个关键阶段完成后必须停下来向玩家汇报成果并等待确认，切勿跳过玩家审美与人设核对直接一路写到开场白。
3. **场景前置规划，四端 1:1 对齐**：禁止把背景留到开聊后让 AI 随意发挥。制卡时必须先定好故事发生的所有地点与时段，做到「**绿灯场景世界书（空间/陈设/光影/可交互物件/声画联动）↔ 批量生成的统一画风背景图 ↔ `bgMappings` 场景标签 ↔ 仅本地映射强约束导演提示词**」四端对齐，避免角色与场景互动穿帮或跳出已规划场景。
4. **指令入卡与双向裁剪**：必须把本卡的镜头偏好、角色表情/景深表演法、场景声画机关写进核心世界书，并在阶段 4 按题材**双向配置指令开关（开所需、关冗余）**以压缩模型噪音；写调度指导时坚持写「情境倾向与导演意图」，**严禁写死成“每说一句话必触发某指令”的机械宏**。
5. **基准图免路径复用 & 无参考图纯文生图**：调用 `stge_generate_sprites` / `stge_generate_backgrounds` 时，基准图按「显式 `refSprite` / `refBg` → 工作台内存基准图 → 角色/作用域首张已有图 → **纯文生图生成首张并自动作为同批后续参考图**」自动解析，绝不索要绝对路径。若需强制忽略所有参考图、每张都纯文生图（例如从零抽多张候选定画风），传 `ignoreRef: true`。
6. **预览区不落盘边界 & 先素材后开场白**：AI 批量生成的立绘与背景**一律只进入工作台预览区，绝不自动写入磁盘/映射库**。严禁在汇报中宣称「已保存到立绘库/背景库」，必须停下等玩家在预览区筛选并手动入库，并在阶段 4 **先把背景映射与音频池全部配置完成后再编写开场白**，防止开场白因素材未就位而出现空白背景或静音。
7. **严守校验反馈**：`st_write_opening`、`directive_write`、`st_upsert_qr` 均内置真实解析器校验。一旦返回 `ok: false` 与错误列表，必须逐条修复后重新调用，绝不忽略报错。
8. **免刷新热同步**：所有写操作都会自动备份 `.stge_bak` 并经 SSE 队列热重载到浏览器端，无需让用户手动重启 SillyTavern。

### 常用 MCP 工具分组
- **盘点读取**：`st_list_characters`、`st_read_group`、`st_read_character`、`st_read_chat_context`（含最新 MVU `stat_data`）、`st_read_worldbook`、`st_list_local_sprites`、`st_read_stge_config`、`directive_list`、`st_slash_list`
- **建卡、人设与建群**：`st_upsert_character`（建/改旁白卡与演员卡、绑世界书）、`st_upsert_persona`（读写/切换主角 User 人设并热同步）、`st_upsert_group`（建/改群聊并拿 `groupId`）
- **世界书与开场白**：`st_upsert_worldbook_entry`、`st_write_opening`
- **AI 批量生图（仅进预览区）**：`stge_generate_sprites`、`stge_generate_backgrounds`、`stge_job_status`
- **STGE 演出配置**：`directive_toggle`、`directive_write`、`stge_update_media_tags`、`stge_update_prompt_templates`
- **剧情节点图（导演剧本状态机）**：`stge_read_story_graph`、`stge_upsert_story_graph`
- **视听素材**：`audio_list_favorites`（先查本地收藏）、`audio_search`、`audio_favorite`、`audio_unfavorite`
- **酒馆周边**：`st_read_theme` / `st_write_theme`、`st_read_preset` / `st_write_preset`、`st_read_qr` / `st_upsert_qr`

---

## 三、常用工作流 SOP

### SOP 1：从零制作 / 改造一套 STGE 群聊卡（4 阶段 + 3 道人工确认闸门）

> 改造已有卡时，先执行资产盘点（`st_list_characters` / `st_read_group` / `st_read_character` / `st_read_worldbook` / `st_list_local_sprites` / `st_read_stge_config`），再直接切入对应阶段。从零制卡必须按以下 4 个阶段分段推进，**绝不跳过人工确认闸门**。

#### 阶段 1：企划、角色卡、主角 User 人设与建群
1. **企划与演出定调**：先盘点现有卡/群（`st_list_characters`），与玩家确认题材、核心冲突、画风基调、出场角色名单、主角 `{{user}}` 定位、**故事发生的核心地点清单**，以及**本作品的视听演出风格与指令预算**（明确主打哪些镜头/氛围手法、禁用哪些过激特效、是否采用 `story-graph` 剧情节点图推进）。
2. **创建角色卡（`st_upsert_character`）**：
   - 创建 **1 张旁白卡**（绑定核心世界书名 `world`，如 `<作品名>_世界书`）；
   - 创建 **N 张演员空壳卡**（仅提供角色姓名与极简标识，**不堆砌人设、不单独绑世界书**）。
3. **创建/更新主角 User 人设（`st_upsert_persona`）**：
   - 为主角 `{{user}}` 写入身份、性格底色与故事切入点，并确认是否设为当前激活 Persona。
4. **组建群聊（`st_upsert_group`）**：
   - 将旁白卡与全部演员卡加入同一个群聊，传入 `narrator: 旁白卡名`（或将旁白卡放在 `members[0]`），默认**只允许旁白主控卡发言、全部演员卡自动禁言（`disabled_members`）**，并保持 `hideMutedSprites: false` 以免隐藏演员立绘；获取 `groupId` 并锁定后续作用域 `scope = "group:<groupId>"`。
5. **🛑 确认闸门 1**：汇报已创建的旁白卡、演员卡、User 人设要点、视听演出定调及群聊 `scope`，等待玩家确认无误后再进入阶段 2。

#### 阶段 2：搭建核心世界书、导演圣经与剧情骨架（仅绑旁白卡）
1. 按 SOP 2 通过 `st_upsert_worldbook_entry` 逐条写入核心世界书（强剧本结构卡同步用 `stge_upsert_story_graph` 搭建剧情节点图）：
   - `[InitVar]` 变量初始化条目（**必须 `disabled: true`**）；
   - 变量状态注入条目（EJS 实时渲染当前 `stat_data`）；
   - 变量变动规则条目（精确路径、幅度、上下限与 `@var` 写法）；
   - **作品导演圣经条目**（题材边界、人物防媚/防御心基调、视听禁忌与偏好、1–2 段本卡专属 `<vn_script>` 黄金分镜示范）；
   - **角色演员表演手册条目**（人设 + EJS 分层 + 表情克制/反差语法 + 站位/景深弧光 + 动作语气倾向）；
   - **场景声画机关条目（绿灯按需触发，`constant: false`）**：为每个规划好的场景单独建条，写明**空间布局、标志性陈设、光线氛围、可交互物件及对应的声画联动调度**；触发关键词（`key`）与后续背景主标签及自然词对齐；
   - 阶段剧情 / 分支解锁与演出引导条目（或 `story-graph` 节点提示词与出边条件）。
2. **🛑 确认闸门 2**：将作品导演圣经、角色表演与表情法则、**场景/地点清单及声画机关**、变量树与阶段/节点推进规则呈现给玩家审阅；按反馈调整完毕并获确认后，再进入阶段 3（**此时先不写开场白，等背景与音频全部就位后再写**）。

#### 阶段 3：定画风、定制立绘与背景（批量生图，仅进预览区）
1. **确认基准图来源（零文件路径，支持从零文生图）**：
   - 先调 `st_list_local_sprites` 与 `st_read_stge_config(scope)` 检查是否已有可用立绘或背景；
   - **从零开卡无任何参考图时**：可直接通过提示词生图——不传 `ignoreRef` 时会自动先纯文生图生成第 1 张，并拿第 1 张结果自动作为同批后续图的参考图以保持角色长相/画风一致；若只想纯文生图抽几张候选定画风，传 `ignoreRef: true` 即可（也可由玩家往工作台拖入一次性基准图）；
   - 一旦已有 1 张定调立绘或背景入库，后续扩展差分/新场景直接通过 `refSprite` / `refBg` 复用，画风自动保持统一。
2. **立绘提示词定制（`stge_generate_sprites`）**：
   - **拒绝呆板的纯面部换表情**：必须结合该角色在世界书中的性格、身份与标志性道具，为每个表情单独设计「**面部微表情 + 头部倾角 + 上半身姿态 + 手势动作**」。
   - 反例（禁止）：`开心：微笑表情` / `生气：皱眉生气`。
   - 正例（推荐）：`微笑：开朗直率的温柔微笑，眉眼弯起，头部微微倾斜，单手轻搭胸前复古胶片相机背带，展现出摄影部部长的元气与亲和力`。
   - 默认沿用工作台基底模板（或传 `basePrompt` 覆盖）；若需 100% 裸提示词直出、不拼任何内置模板，传 `rawPrompt: true`。
3. **背景提示词定制（`stge_generate_backgrounds`）**：
   - **与阶段 2 场景档案 1:1 对齐**：严格按已定好的地点清单（含时段差分如晨/黄昏/夜）批量生成统一画风的无人物空镜，把场景档案里的关键陈设、光影方向与空间结构写进生图提示词，保证文字设定与实际画面一致（默认 `16:9`，可传 `stylePrompt` 覆盖或 `rawPrompt: true` 裸直出）。
   - **禁止**留到开聊后靠随机模糊匹配或零散远程搜图拼凑不同画风。
4. **进度跟踪（`stge_job_status`）**：入队后用 `stge_job_status(jobId)` 确认执行状态与 `refSource`（前端右下角会同步弹出进度条浮窗，支持一键打开预览区或中止）。
5. **🛑 确认闸门 3（硬性停顿）**：提醒玩家前往立绘/背景工作台的**「生成预览」**区筛选、重绘并**手动写入库**（如先出基准图再补全套，可分轮次复用 `refSprite` / `refBg`）。等玩家确认素材已全部入库后，才进入阶段 4。

#### 阶段 4：视听配置、指令开关与旁白卡开场白交付
1. **复核已入库资产**：重新调用 `st_list_local_sprites` 与 `st_read_stge_config(scope)`，确认玩家实际手动入库的立绘表情名与背景标签（切勿盲信阶段 3 的预期列表）。
2. **确认背景模式并优化三类媒体标签（SOP 5）**：
   - 确认当前背景图片来源模式为**「仅本地映射」**（`bgSourceMode = "local"`）。该模式下，只要当前作用域配置了 `bgMappings`，STGE 导演提示词的 `{{backgrounds_block}}` 会自动转为强约束措辞，常驻告知 AI 故事严格限定在列表场景内展开、`@bg` 只能从中选用，严禁编造列表外地点。
   - 调用 `stge_update_media_tags(scope, ...)` 完成三类媒体标签优化：**立绘（`spriteTagMap` 补别名 + `isDefault: true`）**、**背景（`bgRenames` / `bgMappings` 主标签放首位并与绿灯世界书关键词一致）**、**音频（先查 `audio_list_favorites` 复用本地收藏，不够再搜，写入 `audioPools` + `audioRenames`）**。
3. **双向配置指令开关与封装语义宏**：按题材用 `directive_toggle(scope)` **开所需、关冗余**——例如清冷日常/纯爱卡主动关闭 `shake`/`flash`/`overlay`/`vignette` 等破坏氛围的默认指令；悬疑卡开启 `if`/`else`/`endif`/`lock`/`timer`/`show_if`/`hide_if`/`spotlight`；Meta 恐怖卡开启 `ghost_type`/`ui_hijack`/`fake_alert`/`choice_tamper`/`cursor`/`toast_whisper`/`backlog_glitch`/`meta_sense`。高频招牌组合用 `directive_write(scope)` 封装为意图型自定义宏（SOP 4），让 AI 直接调用导演意图而非拼底层参数。
4. **编写旁白卡开场白（必须等背景、立绘与音频全部配置完成后执行）**：
   - 按 SOP 3 基于**已入库并完成标签配置的背景、立绘与音频**编写 `<vn_script>...</vn_script>`，把开场白写成**全卡的首幕黄金演出范例**（完整示范本卡的镜头节奏、表情反差、站位景深与视听去冗余），调用 `st_write_opening(character=旁白卡, mode="first_mes" | "append_alternate", scope="group:<id>")`，确保语法校验 `ok: true` 且开场演出无空白背景、无缺失音效。
5. **周边精修（按需）**：按 SOP 6 调整 STGE 6 个提示词模板、主题 CSS、预设或 QuickReply，核对第四节自检清单后交付开聊。

---

### SOP 2：编写核心世界书（MVU + EJS 动态注入）

#### 1. 变量系统（纯 MVU 桥接 + 酒馆原生 `local:`/`global:`）
- **MVU 桥接**：
  - 在世界书中维护 `[InitVar]` 条目，**必须设为默认禁用状态（`disabled: true`、`constant: false`）**，仅供 MVU 开局初始化 `stat_data` 使用，不直接注入上下文。
  - 剧本内执行无前缀 `@var(路径, 操作)` 时，STGE 直接转译为 MVU 命令（`_.set` / `_.assign` / `_.insert` / `_.remove`）写回当前楼层 `stat_data`（兼容 `[值, "说明"]` 元组结构）。
  - **关键机制**：STGE 不自带变量状态注入，世界书中**必须**显式提供「**变量状态注入条目**（EJS 实时渲染当前 `stat_data`）」与「**变量变动规则条目**」，否则 AI 看不到当前变量与路径，就无法正确使用 `@var` 更新！
- **`@var` 作用域分工**：
  | 写法 | 作用域 | 典型用途 |
  | :--- | :--- | :--- |
  | `@var(角色.Alice.好感度, +5)` | 桥接 MVU `stat_data` | 常规剧情数值，支持 SL 回溯还原 |
  | `@var(local:keys, assign, 不在场证明)` | 当前聊天持久化（酒馆原生） | 跨分支保留记忆（`@lock` 钥匙、轮回记忆、真结局前置） |
  | `@var(global:通关数, +1)` | 全局跨聊天持久化（酒馆原生） | 多周目/跨卡联动数据 |

#### 2. 推荐的世界书条目分层（全部绑定旁白卡）
1. **`[InitVar]`（`disabled: true`、`constant: false`）**：
   - 默认禁用，仅供 MVU 开局初始化 `stat_data`（不参与提示词发送）。
   - 定义全局状态（时间/地点/章节/标志位）与各角色独立状态树（好感度、关系阶段、是否在场、服装、隐藏数值）。
2. **变量状态注入条目（`constant: true`，必配）**：
   - 负责每回合通过 EJS 把当前 `stat_data` 注入给 LLM，让 AI 明确知道**当前有哪些变量、精确点路径是什么、当前值是多少**，才能正确调用 `@var(...)`。
   - 示例（全量或按需裁剪渲染）：
     ```ejs
     <当前变量状态>
     <%- JSON.stringify(getvar('stat_data') || {}, null, 2) %>
     </当前变量状态>
     ```
   - 进阶优化：若 `stat_data` 庞大，可用 EJS 只输出全局状态 + 当前在场角色的子树，避免无关变量占 Token。
3. **变量变动规则条目（`constant: true`，必配）**：
   - 明确告诉 AI 每个变量**什么时候变、怎么变、单次变动幅度、上下限、取值枚举**，并给出精确的 `@var(...)` 写法，防止 AI 乱造路径或数值膨胀。
   - 示例：
     ```markdown
     <变量变动规则>
     所有变量更新统一在 <vn_script> 内使用 @var(...) 指令触发，禁止编造未定义的路径：
     - 角色.<角色名>.好感度（范围 0~100）：产生正向互动时 @var(角色.Alice.好感度, +2~+5)，冷淡或伤害时 -3~-10；单回合变动不超过 ±10。
     - 剧情.当前阶段（枚举：日常 / 异变 / 真相揭露）：仅在完成阶段关键事件时用 @var(剧情.当前阶段, 异变) 切换。
     - 背包（数组）：获得道具用 @var(背包, assign, 钥匙)，消耗/丢弃用 @var(背包, remove, 钥匙)。
     - local:keys（跨分支钥匙集）：获得关键线索时用 @var(local:keys, assign, 线索ID)，用于解锁 @lock 选项。
     </变量变动规则>
     ```
4. **作品导演圣经（`constant: true`，必配）**：
   - 承接原本不应塞进全局预设的单卡专属规则：**故事背景、题材边界、人物防媚/防御心基调、文风与对白占比**；
   - 明确**本卡视听风格与镜头禁忌**（主打哪些调度、禁用哪些特效；不要重复抄写 STGE 自动注入的基础指令签名）；
   - **强制附带 1–2 段 6–8 行的本卡专属 `<vn_script>` 黄金分镜示范**，直接展示本卡理想的“视听去冗余 + 表情反差 + 精准卡点”节奏，为长对话提供正向锚点。
5. **角色「演员表演手册」（每个主要角色独立条目）**：
   - 使用 **关键词触发** 或 **常驻 + EJS 条件判断**，仅在角色在场、被提及或达到对应剧情阶段时注入详细内容。
   - **EJS 作用域防坑**：SillyTavern 会把同轮命中的多条世界书拼进同一个 EJS 编译作用域，条目内任何 `const`/`let` 声明**必须**包在 `<% { ... } %>` 块级作用域内，防止报 `Identifier '...' has already been declared`。
   - **不止写性格，必写「表演与调度指导」**：说明该角色的**表情克制与反差语法**、**站位/景深随关系变化的弧光**、以及**标志性小动作对应的指令倾向**（写情境倾向与导演意图，不写死成机械触发器）。
   - 示例（EJS 动态分层 + 演员表演法）：
     ```ejs
     <% {
       const aff = Number(getvar('stat_data.角色.Alice.好感度') ?? 0);
       const stage = String(getvar('stat_data.剧情.当前阶段') ?? '日常');
     %>
     【角色：Alice】
     基础设定：表面冷静克制的学生会长……
     【表演与调度指导】
     - 表情语法：被戳中心事时不直接切「悲伤」，优先用「平静/移开视线」配合 @wait(0.6~0.8) 留白，仅在防线松动的一瞬切「动摇/微红眼眶」。
     - 空间景深：关系尚浅时倾向保持 right 与 dist=far；好感推进或独处倾诉时再通过 @move 靠近并切入 dist=normal/close。
     - 动作倾向：戒备时偶发 @anim(Alice, step_back)，低声自语时配合 @textstyle(whisper)。
     <% if (aff >= 60) { %>
     【高好感补充】她在独处时会卸下防备，语气变软，容易因 User 的靠近而害羞。
     <% } %>
     <% if (stage === '真相揭露') { %>
     【当前阶段秘密】她其实早已察觉时间循环，可在合适时机通过心声或微表情流露破绽。
     <% } %>
     <% } %>
     ```
6. **场景「声画机关表」（每个已规划场景独立条目，绿灯按需触发：`constant: false`）**：
   - **目的**：底部导演提示词常驻只提供「有哪些可用场景标签」（节省 Token 并锁定范围），而当上下文提及或切换到某个场景时，绿灯条目按关键词自动触发，向 AI 精确注入该画面的空间细节与**专属声画联动方案**，让角色与环境的互动和实际视听演出严丝合缝。
   - **关键词规范**：`key` 填入 `bgMappings` 的**第一个主标签**，并额外补上玩家/剧情里常说的自然词（如 `["活动室_黄昏", "活动室", "摄影部"]`）。这样不仅 `@bg(活动室_黄昏)` 在后续楼层能持续命中，当玩家主动提出「去活动室」时也能在当回合提前触发。
   - 示例：
     ```markdown
     【场景档案：摄影部活动室（黄昏）】
     对应背景标签：活动室_黄昏
     空间与光影：旧教学楼三层西侧角落，落地窗被斜照的橘红夕阳染暖，长影拖过木地板。
     固定陈设：靠墙铁皮柜贴满拍立得，中央长木桌散落暗房显影盘、胶卷盒与老式放大机；窗边有一张略微摇晃的高脚木凳。
     可交互细节与声画机关：
     - 拉合遮光窗帘：触发 @sfx(curtain) + 切暗房背景 + @vignette(dark, lines=3)，压低环境音营造私密暗房感。
     - 夕阳微尘与沉默对视：可用 @weather(dust, intensity=light, lines=3) 配合 @camera(motion=slow_push, lines=2) 定格情绪。
     - 借窗边光线检查底片 / 翻阅旧部刊相册：作为自然推进对话与揭示线索的物理动作载体。
     ```
7. **剧情推进与分幕演出（EJS 阶段条目 / `story-graph` 剧情节点图）**：
   - **轻量自由卡**：用 EJS 根据 MVU `stat_data` 或 `local:` 变量动态注入当前阶段目标、结局触发条件与演出烈度升级（例如日常保持克制，异变期才解禁 `@overlay(glitch)`、`@vignette(red)`、`@bgm_filter(muffled)`）。
   - **强剧本结构卡（推荐）**：通过 `stge_read_story_graph` / `stge_upsert_story_graph` 搭建**剧情节点图**并开启 `@node`。每个节点只写**当前幕的核心目标、本幕专属演出手法、以及合法出边 `@node(目标节点ID)` 的一句话触发路标**——物理隔离后续剧透，既防止低频输入下原地打转，也防止 AI 提前抖光秘密。

---

### SOP 3：编写 `<vn_script>` 与 `@` 指令规范

#### 1. 基本格式
- **标签包裹**：演出正文全部放进 `<vn_script>...</vn_script>` 内；状态栏、思考块或场外说明放外面。
- **台词 / 心声 / 旁白**：
  - 对白：`角色名(表情)：「台词」`（每段 1~2 句；同角色连说简写为 `(表情)「台词」` 或 `「台词」`）。
  - 心声：`角色名(表情)：（心声内容）`、无主心声 `（心声内容）`，或独占一行 `@thought(角色名, 内容, expr=表情)`。
  - 旁白：直接写纯文本行，与对白交替。
- **指令格式**：`@指令名(位置参数, key=value)`，逗号分隔。优先独立成行，同行可连写多个；支持内联的指令可嵌在台词句中精准卡点（如 `Alice(惊讶)：「等等……@wait(0.5)@anim(Alice, flinch)你刚才说什么？」`）。
- **`lines=N` 自动复位**：带 `lines` 能力的持久指令附加 `lines=N` 后，播完 N 句阻塞台词（或本楼结束）自动复原，无需手写关闭。

#### 2. 公共参数枚举
- `pos`（站位）：`far_left / left / center_left / center / center_right / right / far_right`（或 `5%~95%`）
- `dist`（景深）：`close / normal / far`
- `frame`（景别）：`bust / full / face / legs`
- `anim`（进退动画）：`fade / slide_left / slide_right`
- `intensity`（强度）：`light / medium / heavy`
- `transition`（切景过渡）：`crossfade / fade_black / fade_white / blur_dissolve / wipe_left / wipe_right / iris_in / slide_left / slide_right`

#### 3. 内置 `@` 指令分类速查

**场景（Scene）**
- `@bg(背景标签, transition=?, caption=?)`：切背景（切景自动清 CG、清 `sfx_loop`）。
- `@cg(角色1/角色2|off, 画面描述?, transition=fade/flash/instant?)`：触发/关闭全屏剧情 CG。
- `@cg_motion(zoom_in/zoom_out/pan_up/pan_down/slow_pan/off)`（内联）
- `@bg_blur(off/light/medium/heavy|0~24, lines=?)`（默认关闭）

**角色（Character，均支持内联）**
- `@show(角色名, pos=?, expr=?, dist=?, frame=?, anim=?, silhouette=?)`：登场；群聊多角色务必错开站位（如 `left` / `center` / `right`）。
- `@hide(角色名|all, anim=?)`：退场。
- `@expr(角色名, 表情)`：变脸。
- `@costume(角色名, 服装目录|default)`：换装。
- `@move(角色名, 站位, dist=?, frame=?)`：走位。
- `@distance(角色名, close/normal/far)` / `@frame(角色名, bust/full/face/legs)`
- `@silhouette(角色名, on/off, lines=?)` / `@portrait(角色名|off, expr=?, silhouette=?, lines=?)`
- `@anim(角色名, tremble/flinch/lean_in/nod/breath/jump/slump/step_back/bounce/sway/collapse)`

**镜头与特效（Camera & FX）**
- `@camera(zoom=1.0~1.6?, pan=left/right/center?, vpan=up/down/center?, focus=角色名?, dutch=left/right/off?, motion=slow_push/slow_pull/dolly_zoom/snap_in?, lines=?)` / `@camera(reset)`（内联）
- `@shake(intensity, target=all/stage/sprite?)`（内联）
- `@flash(white/red/black/gold, duration=?)`（内联）
- `@filter(off/sepia/noir/night/dream/blur/vignette, lines=?)`（内联）
- `@weather(off/rain/snow/fog/embers/dust/sakura/hearts, intensity=?, lines=?)`（内联）
- `@cinema(on/off, lines=?)` / `@vignette(dark/red/pink/off, lines=?)` / `@overlay(scanlines/film/glitch/blood/dream/off, lines=?)` / `@eyelid(close/open/blink)`（均内联）
- `@spotlight(角色名|off, soft/normal/dramatic?, lines=?)`（默认关闭）

**音频（Audio，均支持内联）**
- `@bgm(曲名或标签|stop, fade=?)` / `@amb(关键词或标签|stop)` / `@sfx(英文拟音词或标签)`
- `@sfx_loop(音效标签|off, lines=?)` / `@bgm_filter(muffled/underwater/radio/off, lines=?)` / `@bgm_vol(0.0~1.0, fade=?, lines=?)`

**界面与文字（UI & Text）**
- `@ui(hide/show)`、`@banner(主文字, sub=?)`、`@title(主标题, sub=?)`、`@caption(文本, style=clear/dark?)`、`@cutscene(主标题, sub=?, theme=black/white?)`
- `@wait(0.2~3.0)`、`@speed(0.15~2.5|slow/normal/fast/instant)`、`@autonext(delay=?)`、`@textstyle(shout/whisper/echo/glitch/normal)`（均内联）
- `@thought(角色名, 内容, expr=?)`

**流程与分支（Flow）**
- `@choice(A: 文案A -> 目标节点ID?, B: 文案B, anchor=锚点名?)` + `@branch(A)` ... `@endbranch`：本轮内分流；选项末尾可选写 `-> 目标节点ID`（或 `→`），玩家选中即直接切幕（界面自动隐藏箭头与节点 ID，可无缝配合 `@show_if` / `@hide_if` / `@lock`）；接管预热会自动携带选中分支里的 `@var` 与节点切换预生成下一楼，历史上下文自动剔除未选中分支。
- `@var(变量路径, +N/-N/值/assign/insert/remove, 参数?, once=?)`
- `@rand(候选1, 候选2, ...)`（内联，确定性随机，可嵌套指令）
- `@ending(true/happy/good/normal/bad/secret, 结局标题, 副标题?)`
- `@node(目标节点ID)`（启用剧情节点图时自动激活）：手动推进剧情到下一个合法出边节点；连线支持 `varExpr` 变量门控（同 `@if` 语法，内置 `turns` 停留幕数）与 `autoTrigger` 满足条件自动切幕，未切幕前自动按变量条件过滤并注入可用出边路标。
- **默认关闭进阶指令**：`@if(条件)` / `@else` / `@endif`（支持 `== != < > <= >= contains && || !`）、`@show_if(序号, 条件)`、`@hide_if(序号, 条件)`、`@roll(1d20, 目标变量?, once=?)`、`@lock(序号, 钥匙ID, 提示?)`、`@timer(秒数, 超时序号?)`、`@jump(锚点名, once=?)`、`@slash(/命令, once=?)`

**Meta 第四面墙（全部默认关闭）**
- `@ghost_type(文本|off, lock=?, send_label=?)`
- `@ui_hijack(title/send_btn/char_name/off, 文本?, lines=?)`
- `@fake_alert(标题, 正文, buttons=按钮1|按钮2?, style=native/system?)`
- `@choice_tamper(evade/rewrite/force/countdown/off, target=?, text=?, delay=?)`
- `@cursor(eye/glitch/hide/gaze/off, lines=?)`
- `@toast_whisper(内容, sender=?, notify=?)`
- `@backlog_glitch(redact/strike/corrupt/off, 文本?, lines=?)`
- `@meta_sense`（被动抓包 SL/重 roll/犹豫/切后台等元行为供模板读取）

#### 4. 常用导演组合拳范式（供抽取写入单卡世界书或封装为自定义宏）
- **克制留白 / 沉默拉扯**：`@wait(0.6~1.0)` + 微表情切换 + `@camera(motion=slow_push, lines=2)` + 突显环境音或 `@bgm_vol(0.3, fade=1.0, lines=2)`，用停顿和景深代替形容词堆砌。
- **句中情绪卡点**：在台词转折字眼内联插入 `@wait` / `@anim` / `@sfx` / `@expr`（如 `角色(平静)：「我没事……@wait(0.6)@expr(角色, 动摇)@anim(角色, flinch)你别再问了。」`），打出呼吸感与突发冲击。
- **心理压迫 / 异变切入**：`@bgm_filter(muffled, lines=3)` + `@vignette(dark/red, lines=3)` + `@camera(dutch=left, zoom=1.12, lines=3)` + `@sfx_loop(heartbeat, lines=3)`，制造封闭与窒息感。
- **回忆 / 梦境转场**：`@filter(sepia/dream)` + `@cinema(on)` + `@bg(回忆场景, transition=blur_dissolve)`，离开回忆时统一复位。

#### 5. 不可违背的硬约束
1. **禁止在 `@branch(...) ... @endbranch` 内写 `@cg(...)`**。
2. **20 条默认关闭指令必须先开后用**：先 `directive_toggle` 开启，再写进脚本或世界书引导。
3. **修饰 `@choice` 的指令顺序**：`@lock`、`@timer`、`@show_if`、`@hide_if`、`@choice_tamper` 必须紧贴在目标 `@choice` **之前**，选项序号从 `1` 开始；`@lock` 依赖 `local:keys` 包含对应钥匙 ID。
4. **不要重复刷持久状态**：`@bg` / `@bgm` / `@show` 跨回合自动保持，未切换时不要重复输出。
5. **只用已存在的立绘表情名**：对照 `st_list_local_sprites` 结果，或确保中文基础情绪词能命中同义词映射。

---

### SOP 4：封装自定义组合宏指令（`directive_write`）

当某套演出反复出现（如「震屏+闪红+心跳音效」「回忆黑白滤镜+电影黑边」）时，封装为自定义宏以减少 LLM 负担：
- 定义字段：`name`（字母/数字/下划线/中文，不与内置重名）、`description`、`params`（如 `["char", "intensity=heavy"]`）、`templates`（支持多条模板确定性随机抽取）、`injectToPrompt: true`、`example`。
- 占位符：`{{paramName}}`、位置 `$1` / `$2`、全参 `$*`。
- 调用 `directive_write(scope, directive, testScript)`，工具会展开并用真实解析器验证，返回 `ok: true` 即自动热同步。

---

### SOP 5：视听素材采购与三类媒体标签优化

所有三类媒体标签均通过 `stge_update_media_tags(scope, { bgMappings, bgRenames, audioPools, audioRenames, spriteTagMap })` 热同步更新。

1. **立绘标签优化（`spriteTagMap`，全局生效）**：
   - 先调 `st_list_local_sprites(character)` 检查实际入库的文件名、现有 `tags` 与 `isDefault` 状态。
   - 对非标准命名或带动作后缀的差分，通过 `spriteTagMap: { [角色目录]: { [立绘名]: { tags: [...], isDefault?: true } } }` 覆写高频中英/口语情绪别名，并确保每个角色有且仅有 1 张基础立绘标记 `isDefault: true` 作为未命中兜底（`tags` 为单张立绘整组覆写，传 `[]` 清空自定义标签；同组情绪不同动作变体可共享情绪主词以触发随机抽选）。
2. **背景标签优化（`bgMappings` / `bgRenames`，按 `scope` 隔离）**：
   - 确认工作台「背景图片来源模式」设为**仅本地映射**（`local`）。
   - 用 `bgRenames` 将单语或晦涩文件名无损改名为「**主场景名 + 中英多别名逗号分隔**」（保留原 URL 并移除旧键，如 `"bg_01": "活动室_黄昏, 摄影部活动室_黄昏, clubroom_sunset"`）。STGE 注入 `{{backgrounds_block}}` 时只会提取逗号前的**第一个主标签**（省 Token 且防止 AI 抄写整串别名），其余别名仍保留用于运行时匹配；务必把最规范、与绿灯世界书 `key` 对齐的主场景名放在第一位。
3. **音频盘点、检索与标签优化（`audioPools` / `audioRenames`，按 `scope` 隔离）**：
   - **先查本地收藏再补搜**：配音前必须先调 `audio_list_favorites` 盘点本地已收藏的网易云/Freesound 音频，**优先直接复用已有曲目/音效的 `favoriteUrl`**，避免忽略本地库存重复下载同类素材；确无合适素材时，再用 `audio_search(provider="netease", ...)`（BGM/AMB）或 `audio_search(provider="sfx", ..., mode="oneshot" | "loop")`（SFX）补搜并 `audio_favorite` 持久化。
   - 写入 `audioPools` 后用 `audioRenames` 无损优化三轨标签：`bgm` 保留曲名+氛围别名，`amb` 用中英环境词多别名，`sfx` 用英文拟音词+中文拟音多别名（如 `"camera shutter, 快门声, 拍照"`）。

---

### SOP 6：提示词模板、预设、主题与 QuickReply 调优

1. **STGE 提示词模板**（`stge_update_prompt_templates`）：仅接受 6 个活动字段：`directorPromptTemplate`、`stageStateTemplate`、`takeoverContinuePrompt`、`takeoverBranchPrompt`、`choiceNudgeSoftTemplate`、`choiceNudgeHardTemplate`。修改 `directorPromptTemplate` 时务必保留 `{{shared_params}}`、`{{directives_block}}`、`{{expressions_block}}`、`{{costumes_block}}`、`{{audio_tags_block}}`、`{{backgrounds_block}}`、`{{stage_state}}` 等动态宏。
2. **QuickReply（STscript）**：先用 `st_slash_list` 查清当前酒馆已注册斜杠命令，再用 `st_upsert_qr` 写入（自动校验语法与命令存在性并热更新）。
3. **主题 CSS 与预设**：用 `st_read_theme` / `st_write_theme` 调整视觉氛围（编辑当前激活主题时 CSS 实时热生效）；注意**不要**在自定义 CSS 中覆盖 `#bg1` 的 `transition` 简写以免破坏 `@camera` 运镜。用 `st_read_preset` / `st_write_preset` 调整预设时，遵守**预设边界原则**：不把单卡题材、人物防媚强度或具体 `@` 指令教学写死在全局预设，将其收拢到单卡世界书的导演圣经中。

---

## 四、交付前自检清单（Checklist）

在向用户汇报完成前，逐项核对：
- [ ] **架构与人设对齐**：群聊由「1 张旁白卡 + N 张演员空壳卡」组成，**仅旁白卡允许发言、演员卡全部禁言且 `hideMutedSprites: false`**；已配置主角 User Persona；世界书**仅绑定旁白卡**，所有角色人设与动态逻辑均在世界书中。
- [ ] **作用域正确**：群聊配置写在 `group:<groupId>`，未误写到单卡或污染 `global`。
- [ ] **导演文法入卡**：世界书已包含「作品导演圣经（含题材边界、视听禁忌与 1–2 段黄金分镜范例）」「角色演员表演手册（含表情/景深/动作倾向）」「绿灯场景声画机关表」；调度写法为情境意图而非死板机械宏。
- [ ] **指令双向裁剪**：已按题材通过 `directive_toggle(scope)` 开启所需进阶指令并**反向关闭冗余默认指令**；高频组合已按需封装为语义宏。
- [ ] **变量闭环完整**：`[InitVar]` 已设为**默认禁用（`disabled: true`）**，且已配套写入「变量状态注入条目（EJS 输出当前 `stat_data`）」与「变量变动规则条目（含精确路径、幅度与 `@var` 写法）」；多条目 EJS 均已包在 `<% { ... } %>` 块级作用域内；`local:`/`global:` 分工清晰。
- [ ] **生图与入库边界**：立绘提示词均结合人设包含自然上半身/手势动作，背景按绿灯场景档案 1:1 生成；所有生图结果均已由玩家在预览区手动入库，并在背景与音频配置完成后再写入开场白。
- [ ] **脚本零报错**：`st_write_opening` 与 `directive_write` 均返回 `ok: true`，无 `@branch` 内 `@cg`，无未开启的进阶指令。
- [ ] **场景四端对齐**：背景图片来源模式为**仅本地映射**；阶段 2 绿灯场景世界书（`constant: false`，含布局/陈设/光影/可交互物件/声画联动）、阶段 3 统一画风背景图、阶段 4 `bgMappings` 标签与导演提示词强约束场景列表四者 1:1 对齐。
- [ ] **三类媒体标签已优化**：立绘已通过 `spriteTagMap` 补全常用别名并设置 `isDefault: true`；背景已通过 `bgRenames` 完成中英多别名优化并与绿灯世界书关键词一致；音频已通过 `audioPools` / `audioRenames` 完成 BGM/AMB/SFX 标签优化。
- [ ] **素材可命中**：开场白用到的背景、BGM/AMB/SFX 标签和立绘表情均经复核与实际入库结果一致。
