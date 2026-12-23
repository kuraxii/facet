# 功能演进路线：MCP 与特定场景工作流

本文档记录 facet 在「**MCP 全链路闭环**」与「**Workflow（特定场景工作流）**」两条路线上的现状基线、核心缺口与分阶段演进方向，作为后续设计拆解与排期的上位参考；既有零散待办仍记在 `docs/backlog.md`。

两条路线均遵循既定架构红线：

- 依赖单向：`protocol ← agent / client-core / transport ← ui ← apps`；
- `plugins/` 下的 pi 扩展与 skill 只依赖 pi SDK、pi-tui 与 typebox，不引用 `@facet/*`，适配 facet 专有能力时走运行时能力检测；
- 客户端与纯状态转换不碰 Node / Electron / DOM 副作用。

---

## 一、路线方向 A：MCP 全链路闭环

### 1.1 当前基线

- **运行时已内置**：`packages/agent/src/runtime.ts` 的 `BUILTIN_EXTENSIONS` 已注入 pi SDK 的 `createMcpExtension()`、`createCodemodeExtension()` 与 `createToolSearchExtension()`，会话启动时读取 `<agentDir>/mcp.json`；项目 `.pi/mcp.json` 与 `.pi/extensions` 一并加载。
- **可观测与单会话状态（M1）**：
  - `ContextPopover.tsx` 按 token 统计展示 `mcp-tools` 分类；
  - `SessionSnapshot` 与 `session/toolsChanged` 承载 `tools` 与 `extensionIssues`，`client-core` 提供 `setActiveTools` 与 `reloadSession`；会话内工具浮层已从界面移除。
- **配置管理中心与 OAuth 授权（M2）**：
  - 设置页「主机 → MCP」分节（`SettingsMcpSection.tsx`）管理全局 `<agentDir>/mcp.json` 与项目 `.pi/mcp.json`：增删改、重命名、JSON 批量导入、项目轻量化覆写、启用开关、`exposure` 与单工具覆盖、实时连接探测与工具清单；
  - `mcpOAuth*` 系列接口完成浏览器授权，支持本地回环自动回调与粘贴重定向 URL 两种完成方式，可取消与清除 Token；
  - 项目 `.pi/mcp.json`、`.pi/extensions` 与设置页的项目级覆写直接生效，不设信任门禁。
- **运行期状态与破坏性确认（M2 尾项）**：
  - 会话启动时按 `mcp.json` 列出各服务器，传输层旁听跟踪 `connecting` / `connected` / `needs_auth` / `failed` / `disconnected` / `disabled`、已注册工具数量与 Resources 能力，写入 `SessionSnapshot.mcpServers` 并由 `session/mcpChanged` 推送；
  - `probeMcpServer` 返回 resources 与 resource templates 摘要（各最多 100 条）；设置页探测结果展示资源数量与清单；
  - 带 `destructiveHint` 且非只读的工具在调用前经界面确认，无可用界面时直接拦截。
- **ACP 后端 MCP 透传（M3）**：`AcpAgent` 的 `session/new` 与 `session/load` 按后端 `mcpCapabilities.http` 透传启用的 stdio / Streamable HTTP 服务器，跳过 `hidden` 与禁用条目，已授权的 HTTP 服务器附带存储的 Bearer Token。
- **内置 `facet` MCP 服务端**：
  - 主机进程启动进程内回环 Streamable HTTP MCP 服务端（固定名 `facet`，监听 `127.0.0.1` 临时端口并校验每次启动生成的随机 Bearer Token），分流完整端点 `/mcp`（交互会话）与只读端点 `/mcp/readonly`（自动化无人值守会话）；
  - 工具覆盖自动化管理（`list_automations` / `get_automation_runs` / `save_automation` / `delete_automation` / `run_automation_now` / `cancel_automation_run`）、MCP 配置管理（`list_mcp_servers` / `probe_mcp_server` / `save_mcp_http_server` / `save_mcp_stdio_server` / `remove_mcp_server`）与主机只读查询（`list_projects` / `list_models` / `list_agents` / `list_skills`）；高风险写工具标记 `destructiveHint: true`，交互会话自动确认、自动化会话直接隔离；
  - 用户偏好（`enabled` 与 `exposure`）独立保存在 `<agentDir>/builtin-mcp.json`，通过内联扩展注入 Pi 会话并随 ACP HTTP 能力透传；设置页以内置条目（`builtin: true`）展示，只允许开关、探测与调整暴露策略，禁止覆盖或删除。

### 1.2 分阶段路线

1. **M1 — 可观测与单会话工具控制（已完成）**
   - `extensionIssues` 与 `tools` 已接入 `SessionSnapshot` / `session/toolsChanged` 与界面诊断条；
   - `client-core` 提供 `setActiveTools`（`session/configChanged.activeToolNames`）与 `reloadSession`（`session.reload()`）实现会话级工具切换与配置热重载。
2. **M2 — GUI MCP 管理中心与 OAuth 授权（已完成）**
   - 协议与服务端补齐 `getMcpConfig` / `saveMcpServer` / `setMcpProjectOverride` / `removeMcpServer` / `probeMcpServer` / `importMcpServers` / `mcpOAuth*` 共 11 个请求；
   - 设置页主机 MCP 分节支持全局与项目作用域、stdio / HTTP 配置、`exposure` 与单工具覆盖、连接探测与工具清单、JSON 导入；
   - MCP OAuth 经浏览器授权，本地回环自动回调或粘贴重定向 URL 完成，支持取消与清除 Token；
   - 项目 `.pi/mcp.json` / `.pi/extensions` 直接加载；
   - 会话快照承载各服务器运行期状态，会话内对需要处理的服务器给出提示；探测返回资源清单；破坏性工具调用前经界面确认。
3. **M3 — ACP 后端 MCP 透传（已完成）**
   - 已按外部代理声明的 `mcpCapabilities.http` 透传 stdio / HTTP 服务器，OAuth 已授权服务器附带 Bearer Token。

---

## 二、路线方向 B：Workflow（特定场景工作流）

### 2.1 当前基线

- **已有基础积木**：`/` 菜单可触发本地命令（`/compact`）以及 `.pi/prompts` 模板和 `skills`（`skill:<name>`）；内置 `ask-user-question` 扩展支持结构化多题表单（`askForm`）；支持分支回退、会话分叉（`forkSession`）、Worktree 隔离、右栏 `side-question` 旁路问答，以及结构化 `ContextRef`（`file` / `file-comment` / `quote` / `note`）。
- **核心短板**：目前仍以「单会话自由对话 + 提示词文本展开」为主，`plugins/skills/` 已内置文档类与工程协作类共 17 个 skill，缺少长任务状态承接、多步编排、子代理协同以及高频工程场景的端到端界面闭环。

### 2.2 核心缺口

| 维度 | 现状与目标 |
| --- | --- |
| **内置场景资产（Skills / Templates）** | 现状为 17 个来自外部仓库的内置 skill（清单见 `plugins/skills/README.md`），覆盖文档、需求澄清、评审与原型；需要的是与 facet 自身交互面结合的场景资产，以及随包分发 skill 的更新与合并流程 |
| **任务清单与阶段状态机（Plan / Task Runbook）** | 长任务目前无持久任务清单与阶段门禁（如确认方案前禁止写文件），压缩上下文后容易丢失进度；需要可随会话持久化、抗压缩的 Task/Plan 工具、实时进度面板与带确认门禁的多步 Runbook |
| **单会话内 Subagent 编排** | 目前只能手动多开会话或 Worktree；缺少主会话派生只读调研、并发多文件审查或后台执行子代理的能力，以及对应的折叠进度/汇总卡片 |
| **代码审查与批注闭环** | 右栏已有 `changes` 与 `git-graph`、输入区有 `FileCommentRef`，仍缺少逐文件 Review 标记与批量批注回流工作流（由于 Agent 常通过脚本直接改写文件，不按工具调用做轮次文件统计收尾行） |
| **自动化与事件触发** | 本机定时自动化（含多行复合多时间点日程、precheck、会话复用、每 run worktree、本地事件触发 `git-commit` / `file-change` / `command-failed` 与内置 `facet` MCP 管理）已落地（详见 `docs/automations.md`）；后续按需再评估外部事件源与跨主机调度 |

### 2.3 分阶段路线

1. **W1 — 持久任务面（夯实长任务）**
   - 落地 Task / Plan 工具与会话内任务面板（随会话持久化，压缩后自动保留并恢复进度）；
   - 内置场景工作流 Skills 暂缓；需要时再在 `plugins/skills/`（及必要扩展）沉淀第一批特定场景工作流，如：`clarify → plan → implement → verify` 研发流、基于 `ask_user_question` 的方案对齐流、结构化 Diff Review 流。
2. **W2 — 结构化 Workflow Runner 与 Subagent 并行**
   - 探索轻量编排原语（步骤定义、门禁审批卡、校验命令与失败回环）以及单会话内 Subagent 派发与结果聚合；
   - 为子代理执行与特定工作流步骤提供专属折叠卡片 / 进度视图（需要与 UI 扩展槽位设计协同）。
3. **W3 — 扩展管理与自动化场景延伸**
   - 补齐扩展/Skill 包的发现、安装与卸载管理，以及定时/事件驱动的后台工作流能力。

---

## 三、推进 Workflow 的前置依赖

推进 Workflow 路线时，需顺带解决 `docs/backlog.md` 中影响底层可用性的前置项：

1. **`ExtensionUIContext` 与 `commandContextActions` 按需补全**：常用界面交互（选择、确认、输入、多行编辑、多题表单、通知、状态、文本 widget、写入输入框）与 `waitForIdle` / `reload` / `navigateTree` 已接入；组件工厂型 `setWidget` / `custom` / header / footer / editor、原始终端输入、补全与 pi 主题属终端专用，不接。若工作流扩展需要主动开关会话，再补 `newSession` / `fork` / `switchSession` 的路由回调。
2. **UI 扩展槽位**：为任务清单面板、Subagent 嵌套卡与工作流步骤卡提供稳定的渲染与交互边界（MCP 会话状态已有会话内横幅提示）。
