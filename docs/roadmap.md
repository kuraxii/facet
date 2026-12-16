# 功能演进路线：MCP 与特定场景工作流

本文档记录 facet 在「**MCP 全链路闭环**」与「**Workflow（特定场景工作流）**」两条路线上的现状基线、核心缺口与分阶段演进方向，作为后续设计拆解与排期的上位参考；既有零散待办仍记在 `docs/backlog.md`。

两条路线均遵循既定架构红线：

- 依赖单向：`protocol ← agent / client-core / transport ← ui ← apps`；
- `plugins/` 下的 pi 扩展与 skill 只依赖 pi SDK、pi-tui 与 typebox，不引用 `@facet/*`，适配 facet 专有能力时走运行时能力检测；
- 客户端与纯状态转换不碰 Node / Electron / DOM 副作用。

---

## 一、路线方向 A：MCP 全链路闭环

### 1.1 当前基线

- **运行时已内置**：`packages/agent/src/runtime.ts` 的 `BUILTIN_EXTENSIONS` 已注入 pi SDK 的 `createMcpExtension()`、`createCodemodeExtension()` 与 `createToolSearchExtension()`，会话启动时会自动读取 `<agentDir>/mcp.json` 与项目 `.pi/mcp.json`。
- **单会话可观测与工具控制已打通（M1）**：
  - `ContextPopover.tsx` 已支持按 token 统计展示 `mcp-tools` 分类；
  - `SessionSnapshot` 与 `session/toolsChanged` 已承载 `tools` 与 `extensionIssues`，`client-core` 与 `ComposerToolsPopover` 支持单会话勾选启停工具、`reloadSession` 热重载及会话内诊断横幅。

### 1.2 核心缺口

| 缺口 | 现状与问题 |
| --- | --- |
| **配置与管理界面缺失** | 无设置页入口与 RPC 契约，用户只能手改 `mcp.json`；无法在界面增删改 Server（stdio / Streamable HTTP）、启停、配置环境变量/请求头或调整 `exposure`（`codemode` / `deferred` / `direct` / `hidden`） |
| **`/mcp` 内置命令不可用** | pi SDK 自带的 `/mcp` 依赖 `ctx.ui.custom(...)` 渲染 `pi-tui` 视图，而 `packages/agent/src/extension-ui.ts` 不支持 `custom`，导致 GUI 中无法使用 `/mcp` 的重连、切换 exposure 与 **MCP OAuth 授权**流程 |
| **连接状态与故障不可见** | Server 连接失败、鉴权过期、配置错误以及各 Server 暴露的 tools / resources 清单未进 `SessionSnapshot` 或设置状态面板 |
| **单会话工具控制已接通（M1 达成）** | 会话内支持查看与逐项勾选启停工具、触发 `reloadSession` 热重载并展示扩展诊断；仍缺按 Server 分组与全局默认持久化配置 |
| **ACP 后端未接入 MCP** | `packages/agent/src/acp/acp-agent.ts` 与 `acp-probe-session.ts` 调 `session/new` / `session/load` 时硬编码 `mcpServers: []`，外部 ACP Agent 无法复用主机配好的 MCP Server |
| **项目级加载信任门禁缺失** | `runtime.ts` 当前固定传入 `resolveProjectTrust: async () => true`，目录一打开即直接加载 `.pi/mcp.json` 与 `.pi/extensions`，缺少显式信任确认与高危工具确认机制 |

### 1.3 分阶段路线

1. **M1 — 可观测与单会话工具控制（已完成）**
   - 已将 `extensionIssues` 与 `tools` 接入 `SessionSnapshot` / `session/toolsChanged` 与界面诊断条；
   - 已接通 `client-core` 与 `ComposerToolsPopover` 的单会话工具勾选（`session/configChanged.activeToolNames`）；
   - 已接入 `reloadSession`（`session.reload()`）实现会话级配置热重载。
2. **M2 — GUI MCP 管理中心与 OAuth 闭环（替代 `/mcp` TUI）**
   - 在协议与服务端补齐 MCP 配置读写、连接探测、重连/断开、工具与资源列表查询接口；
   - 设置页（主机级）与会话入口（项目级 `.pi/mcp.json`）提供图形化管理，支持 stdio / HTTP Server 配置、`exposure` 策略切换与单个工具覆盖；
   - 将 pi MCP OAuth 流程桥接到 facet 交互通道（浏览器跳转 + 回调输入/取消重试），使带 OAuth 的远程 MCP Server 在界面内可用；
   - 同步补齐项目 `.pi/mcp.json` / `.pi/extensions` 的首次加载信任确认。
3. **M3 — ACP 后端 MCP 透传**
   - 评估外部 ACP 协议与各代理对 `mcpServers`（stdio / http / sse）的传输支持范围，将主机/项目选中的 MCP Server 透传至 `AcpAgent` 的 `session/new` / `session/load`。

---

## 二、路线方向 B：Workflow（特定场景工作流）

### 2.1 当前基线

- **已有基础积木**：`/` 菜单可触发本地命令（`/model`、`/thinking`、`/compact`、`/name`）以及 `.pi/prompts` 模板和 `skills`（`skill:<name>`）；内置 `ask-user-question` 扩展支持结构化多题表单（`askForm`）；支持分支回退、会话分叉（`forkSession`）、Worktree 隔离、右栏 `side-question` 旁路问答，以及结构化 `ContextRef`（`file` / `file-comment` / `quote` / `note`）。
- **核心短板**：目前仍以「单会话自由对话 + 提示词文本展开」为主，`plugins/skills/` 尚未收录任何内置 skill，缺少长任务状态承接、多步编排、子代理协同以及高频工程场景的端到端界面闭环。

### 2.2 核心缺口

| 维度 | 现状与目标 |
| --- | --- |
| **内置场景资产（Skills / Templates）** | 目前为空白；需要沉淀高频研发场景的开箱即用工作流（需求澄清与方案规划、PR/Diff Code Review、Bug 根因定位、大仓库探索、重构迁移等） |
| **任务清单与阶段状态机（Plan / Task Runbook）** | 长任务目前无持久任务清单与阶段门禁（如确认方案前禁止写文件），压缩上下文后容易丢失进度；需要可随会话持久化、抗压缩的 Task/Plan 工具、实时进度面板与带确认门禁的多步 Runbook |
| **单会话内 Subagent 编排** | 目前只能手动多开会话或 Worktree；缺少主会话派生只读调研、并发多文件审查或后台执行子代理的能力，以及对应的折叠进度/汇总卡片 |
| **代码审查与批注闭环** | 右栏已有 `changes` 与 `git-graph`、输入区有 `FileCommentRef`，仍缺少逐文件 Review 标记与批量批注回流工作流（由于 Agent 常通过脚本直接改写文件，不按工具调用做轮次文件统计收尾行） |
| **自动化与事件触发** | 缺少定时巡检（Cron）或本地事件触发（如 Git Hook、命令失败）自动唤醒后台会话并汇总结果的机制 |

### 2.3 分阶段路线

1. **W1 — 持久任务面与高频内置工作流（夯实长任务）**
   - 落地 Task / Plan 工具与会话内任务面板（随会话持久化，压缩后自动保留并恢复进度）；
   - 在 `plugins/skills/`（及必要扩展）沉淀第一批特定场景工作流，如：`clarify → plan → implement → verify` 研发流、基于 `ask_user_question` 的方案对齐流、结构化 Diff Review 流。
2. **W2 — 结构化 Workflow Runner 与 Subagent 并行**
   - 探索轻量编排原语（步骤定义、门禁审批卡、校验命令与失败回环）以及单会话内 Subagent 派发与结果聚合；
   - 为子代理执行与特定工作流步骤提供专属折叠卡片 / 进度视图（需要与 UI 扩展槽位设计协同）。
3. **W3 — 扩展管理与自动化场景延伸**
   - 补齐扩展/Skill 包的发现、安装与卸载管理，以及定时/事件驱动的后台工作流能力。

---

## 三、两条路线的共性前置依赖

推进上述两条路线时，需顺带解决 `docs/backlog.md` 中影响底层可用性的前置项：

1. **打包后扩展导入 pi SDK 路径修复**：保证外部扩展与复杂工作流扩展在独立 server 产物中可正常加载。
2. **`ExtensionUIContext` 与 `commandContextActions` 补全**：按需补齐 `setStatus` / `setWidget` / `reload` / `newSession` / `fork` 等上下文动作，支撑工作流扩展自驱控制。
3. **UI 扩展槽位**：为 MCP 授权/状态卡、任务清单面板、Subagent 嵌套卡与工作流步骤卡提供稳定的渲染与交互边界。
