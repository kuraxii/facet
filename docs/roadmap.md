# 功能演进路线：MCP 与特定场景工作流

本文档记录 facet 在「**MCP 全链路闭环**」与「**Workflow（特定场景工作流）**」两条路线上的现状基线、核心缺口与分阶段演进方向，作为后续设计拆解与排期的上位参考；既有零散待办仍记在 `docs/backlog.md`。

两条路线均遵循既定架构红线：

- 依赖单向：`protocol ← agent / client-core / transport ← ui ← apps`；
- `plugins/` 下的 pi 扩展与 skill 只依赖 pi SDK、pi-tui 与 typebox，不引用 `@facet/*`，适配 facet 专有能力时走运行时能力检测；
- 客户端与纯状态转换不碰 Node / Electron / DOM 副作用。

---

## 一、路线方向 A：MCP 全链路闭环

### 1.1 当前基线

- **运行时已内置**：`packages/agent/src/runtime.ts` 的 `BUILTIN_EXTENSIONS` 已注入 pi SDK 的 `createMcpExtension()`、`createCodemodeExtension()` 与 `createToolSearchExtension()`，会话启动时读取 `<agentDir>/mcp.json`；项目 `.pi/mcp.json` 与 `.pi/extensions` 只在目录已被信任时加载。
- **可观测与单会话状态（M1）**：
  - `ContextPopover.tsx` 按 token 统计展示 `mcp-tools` 分类；
  - `SessionSnapshot` 与 `session/toolsChanged` 承载 `tools` 与 `extensionIssues`，`client-core` 提供 `setActiveTools` 与 `reloadSession`；会话内工具浮层已从界面移除，单会话工具勾选界面待后续重新设计。
- **配置管理中心与 OAuth 授权（M2）**：
  - 设置页「主机 → MCP」分节（`SettingsMcpSection.tsx`）管理全局 `<agentDir>/mcp.json` 与项目 `.pi/mcp.json`：增删改、重命名、JSON 批量导入、项目轻量化覆写、启用开关、`exposure` 与单工具覆盖、实时连接探测与工具清单；
  - `mcpOAuth*` 系列接口完成浏览器授权，支持本地回环自动回调与粘贴重定向 URL 两种完成方式，可取消与清除 Token；
  - 项目信任由 `ProjectTrustStore` 记录，`getProjectTrust` / `setProjectTrust` 读写三态决定；设置页可切换信任，会话在待确认目录打开时给出信任横幅，信任后重载会话使项目扩展与 MCP 配置生效。
- **运行期状态与破坏性确认（M2 尾项）**：
  - 会话启动时按 `mcp.json` 列出各服务器，传输层旁听跟踪 `connecting` / `connected` / `needs_auth` / `failed` / `disconnected` / `disabled`、已注册工具数量与 Resources 能力，写入 `SessionSnapshot.mcpServers` 并由 `session/mcpChanged` 推送；
  - `probeMcpServer` 返回 resources 与 resource templates 摘要（各最多 100 条）；设置页探测结果展示资源数量与清单；
  - 带 `destructiveHint` 且非只读的工具在调用前经界面确认，无可用界面时直接拦截。
- **ACP 后端 MCP 透传（M3）**：`AcpAgent` 的 `session/new` 与 `session/load` 按后端 `mcpCapabilities.http` 透传启用的 stdio / Streamable HTTP 服务器，跳过 `hidden` 与禁用条目，已授权的 HTTP 服务器附带存储的 Bearer Token。

### 1.2 核心缺口

| 缺口 | 现状与问题 |
| --- | --- |
| **`/mcp` 内置命令已移除** | pi MCP 扩展注册的 `/mcp` 依赖 `ctx.ui.custom(...)` 渲染 `pi-tui` 视图，`packages/agent/src/extension-ui.ts` 不支持 `custom`；内置 MCP 扩展现屏蔽该命令，服务器管理全部走设置页 MCP 分节 |
| **单会话工具勾选界面与分组策略** | `client-core` 的 `setActiveTools` / `reloadSession` 与协议字段保留，界面浮层已移除；按 Server 分组的全局默认工具策略尚未提供 |
| **ACP 传输范围** | 透传覆盖 stdio 与 Streamable HTTP；SSE 传输未接入（pi `mcp.json` 本身只支持 stdio / HTTP） |

### 1.3 分阶段路线

1. **M1 — 可观测与单会话工具控制（已完成）**
   - `extensionIssues` 与 `tools` 已接入 `SessionSnapshot` / `session/toolsChanged` 与界面诊断条；
   - `client-core` 提供 `setActiveTools`（`session/configChanged.activeToolNames`）与 `reloadSession`（`session.reload()`）实现会话级工具切换与配置热重载。
2. **M2 — GUI MCP 管理中心与 OAuth 授权（已完成）**
   - 协议与服务端补齐 `getMcpConfig` / `saveMcpServer` / `setMcpProjectOverride` / `removeMcpServer` / `probeMcpServer` / `importMcpServers` / `getProjectTrust` / `setProjectTrust` / `mcpOAuth*` 共 13 个请求；
   - 设置页主机 MCP 分节支持全局与项目作用域、stdio / HTTP 配置、`exposure` 与单工具覆盖、连接探测与工具清单、JSON 导入；
   - MCP OAuth 经浏览器授权，本地回环自动回调或粘贴重定向 URL 完成，支持取消与清除 Token；
   - 项目 `.pi/mcp.json` / `.pi/extensions` 首次加载需确认信任，设置页与会话内横幅均可决策；
   - 会话快照承载各服务器运行期状态，会话内对需要处理的服务器给出提示；探测返回资源清单；破坏性工具调用前经界面确认。
3. **M3 — ACP 后端 MCP 透传（已完成）**
   - 已按外部代理声明的 `mcpCapabilities.http` 透传 stdio / HTTP 服务器，OAuth 已授权服务器附带 Bearer Token；SSE 传输按外部代理支持范围再评估。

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
3. **UI 扩展槽位**：为 MCP 会话状态卡、任务清单面板、Subagent 嵌套卡与工作流步骤卡提供稳定的渲染与交互边界。
