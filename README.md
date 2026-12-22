# ST-Galgame-Engine

面向 SillyTavern 的视觉小说演出引擎扩展，提供内置舞台、单句推进、三轨音频、多角色配音、剧情节点图与可视化资源工作台。

在线文档：https://jixun-dfwe.github.io/ST-Galgame-Engine/

## 主要功能

- **内置舞台**：支持背景转场、立绘站位与防重叠、景别切换、镜头推拉平移、背景亮度自适应、CG 与过场字幕。
- **单句演出**：点击逐句推进，内置打字机、流式渲染、历史回顾、沉浸模式与分支树视图。
- **剧本指令**：通过 `@bg`、`@show`、`@hide`、`@camera`、`@frame`、`@choice`、`@node`、`@pov` 等指令编排演出，附带非侵入式语法诊断。
- **剧情节点图**：提供可视化节点编辑器，按当前节点注入专属提示词与出口摘要。
- **三轨音频与配音**：背景音乐、环境音与音效独立控音，支持标签模糊匹配、多角色 TTS 预取与参考音频裁剪。
- **可视化工作台**：集中管理背景映射、立绘与表情标签、音频池、提示词模板、生图抠图与搜图入库。
- **扩展玩法**：支持选项锁定、定时机制、AI 接管预生成与 Meta 演出。

## 安装

在 SillyTavern 的 **扩展 → 安装扩展** 中填入仓库地址：

```text
https://github.com/JiXun-dfwe/ST-Galgame-Engine.git
```

或手动克隆到扩展目录后刷新页面：

```bash
cd SillyTavern/public/scripts/extensions/third-party
git clone https://github.com/JiXun-dfwe/ST-Galgame-Engine.git
```

## 配套插件

如需图片搜索、Pixiv 反代、音频检索缓存或 MCP 热同步，可配合安装 [stge-proxy](https://github.com/JiXun-dfwe/stge-proxy)。

## 目录结构

- `core/`：指令解析、状态快照、剧情节点图、提示词注入、舞台适配与同步桥接
- `engine/`：对话播放器、舞台渲染、音频管理、TTS 路由、流式播放与特效
- `ui/`：分支树弹窗、指令控制台、楼层控制与剧情节点编辑器
- `workbench/`：资源编辑器、立绘工作台、音频裁剪与搜图抽屉
- `styles/`：模块化样式表
- `docs/`：静态文档站
- `scripts/`：文档同步脚本
- `tests/`：单元测试

## 开发与测试

运行单元测试：

```bash
node --test
```

同步文档资源镜像：

```bash
node scripts/sync-docs.mjs
```

## 许可证

本项目基于 [GNU AGPL-3.0](./LICENSE) 开源。
