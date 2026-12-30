# 宿主插件（Host Plugins）

本文是 facet 宿主插件扩展点的设计真值：插件边界、清单契约、目录与存储、服务端 `PluginHost` 生命周期、协议契约、UI 槽位与桥接规范、安全边界与分期路线。

## 1. 定位与边界

facet 里存在两类生命周期完全不同的插件，二者分工清晰、互不替代：

| 维度 | pi 会话级扩展 / 技能（`plugins/extensions`、`plugins/skills`） | 宿主级插件（本文，`<FACET_HOME>/plugins`） |
| :--- | :--- | :--- |
| 生命周期 | 绑定单次 Agent 会话 | 随 `apps/server` host daemon 常驻启停 |
| 典型场景 | 工具注入、`SKILL.md`、提示词模板、会话交互表单 | IM 机器人桥接、外部 Webhook / 长连接、独立管理台页面 |
| 界面入口 | 会话内斜杠命令、设置页「主机 → 技能」 | 侧栏「插件」中心、最多 2 个固定（Pinned）快捷入口、`更多` 溢出菜单、中栏整页视图 |
| 配置与凭据 | `<agentDir>` 与项目 `.pi/` | `<FACET_HOME>/plugins/registry.json` 与 `.secrets/<id>.json`（`0600`） |

核心原则：**facet 核心源码零业务耦合**。核心只提供通用的宿主扩展点、受控运行时上下文与沙箱页面容器，IM 等重型集成全部留在独立插件包内演进。

## 2. 清单契约（`facet-plugin.json`）

每个宿主插件根目录必须包含 `facet-plugin.json`：

```json
{
  "id": "facet-im",
  "name": "IM 机器人",
  "version": "0.1.0",
  "description": "接入微信、飞书、钉钉、企微、Telegram 等 IM 渠道。",
  "icon": "message-square",
  "entry": "./dist/server.mjs",
  "readme": "README.md",
  "permissions": ["sessions:read", "sessions:write", "secrets"],
  "ui": {
    "pages": [
      {
        "id": "main",
        "title": "IM 机器人",
        "icon": "message-square",
        "mode": "declarative",
        "viewRpc": "ui.render",
        "sidebarDefault": false
      }
    ]
  }
}
```

字段约束：

- `id` / `ui.pages[].id`：必须满足 `/^[a-z0-9][a-z0-9._-]{0,63}$/`，同插件内页面 `id` 不得重复；
- `name` / `version`：非空字符串；
- `description`：可选，缺省空串；
- `icon`：可选，取值对应内置线性图标映射表，未识别时回退 `Puzzle`；
- `entry`：可选的 Node ESM 后端入口相对路径；缺少时视为纯 UI 插件；
- `readme`：可选的 Markdown 文档相对路径，缺省读取根目录 `README.md`；
- `permissions`：可选字符串数组，用于详情页展示声明的能力；
- `ui.pages[].mode`：可选，取值 `"declarative" | "webview"`（缺省 `"webview"`）；
- `ui.pages[].viewRpc`：`mode: "declarative"` 时获取视图文档的插件 RPC 方法名，缺省 `"ui.render"`；
- `ui.pages[].entry`：插件目录内的相对 HTML 入口路径（禁止绝对路径与 `..` 逃逸）。`mode: "declarative"` 时可省略，解析后归一化为空串。

## 3. 目录与存储

缺省位于 `<FACET_HOME>/plugins/`，支持环境变量 `FACET_PLUGINS_DIR` 覆盖：

| 路径 | 含义 |
| :--- | :--- |
| `<pluginsDir>/<pluginId>/` | 远程安装（如 Git 克隆）的托管插件目录，卸载时随插件删除 |
| `<pluginsDir>/registry.json` | 插件注册表：记录来源（`local:<path>` / `git:<url>` / `dir:<id>`）、启用态 `enabled`、侧栏固定态 `pinned` 与安装时间 |
| `<pluginsDir>/.data/<pluginId>/` | 插件独立数据目录，激活时自动创建并注入 `ctx.dataDir` |
| `<pluginsDir>/.secrets/<pluginId>.json` | 插件私有凭据文件（POSIX 权限 `0600`），仅后端可读写，绝不回传前端 |

本地目录直挂的插件以 `local:<resolvedPath>` 登记，卸载时只移除注册表项与停用后端，不删除用户开发目录。

## 4. 服务端 `PluginHost` 生命周期

实现在 `apps/server/src/plugin-host.ts`，清单解析与资源内联在 `apps/server/src/plugin-manifest.ts`：

1. **启动与自动发现（`start()`）**：读取 `registry.json` 并扫描 `pluginsDir/*/facet-plugin.json`（跳过 `.data`、`.secrets` 等隐藏目录），对已启用插件执行后端模块动态加载与 `activate(ctx)`；
2. **错误隔离**：任意插件的清单非法、入口缺失或 `activate()` 抛错，仅将该插件标记为 `status: "error"` 并记录事实 `error` 字符串，不阻断其他插件或主机启动；
3. **动态启停与卸载**：
   - `setPluginEnabled(id, enabled)`：运行时调用 `activate(ctx)` 或 `deactivate()`，写回 `registry.json` 并广播 `plugins/changed`；
   - `setPluginPinned(id, pinned)`：更新固定态、写回 `registry.json` 并广播 `plugins/changed`；
   - `removePlugin(id)`：先停用并清理注册的 RPC，再移除注册表项；托管目录一并删除；
4. **插件安装（`installPlugin(source)`）**：
   - 直接归档 URL（`archive:https://...` 或 `.tar.gz` / `.tgz`）：纯 Node（`apps/server/src/plugin-archive.ts`）下载并安全解压到临时目录（拒绝符号链接、硬链接与路径穿越，自动剥离单层包裹目录），校验清单后移入 `pluginsDir/<id>`；
   - GitHub 仓库（`github:<owner>/<repo>` 或 `https://github.com/<owner>/<repo>(.git)`）：**优先拉取最新 GitHub Release 的 `.tar.gz` / `.tgz` 产物包**并记录 `releaseTag`（源码仓库无需提交 `dist/`）；仓库尚未发布 Release 时自动回退 `git clone --depth 1`；
   - 本地路径（存在 `facet-plugin.json`）：按 `local:<resolvedPath>` 登记并立即激活；
   - 其他 Git 地址（`git:`、`https://...` 或 `.git`）：经统一出口 `apps/server/src/git-exec.ts` 执行 `git clone --depth 1` 到临时目录，校验清单后移入 `pluginsDir/<id>`，并记录当前 `commit` SHA；
5. **插件更新检测与更新/热重载（`checkPluginUpdates()` / `updatePlugin(pluginId?)`）**：
   - `checkPluginUpdates()`：对 `github:` 插件查询 GitHub `/releases/latest` 对比 `releaseTag` 并写入 `latestVersion`；对 `git:` 插件并发执行 `git ls-remote <url> HEAD` 对比本地 `commit`；单条失败安静跳过；
   - `updatePlugin(pluginId)`：
     - `github:` / `archive:` / `git:` 托管插件：拉取最新 Release 归档包或浅克隆至临时目录并校验 `manifest.id === pluginId` → 停用旧实例 → 备份旧目录并原子替换 → 保留 `enabled`、`pinned`、`.data`、`.secrets` 与隐藏会话 → 破 ESM 缓存加载新版本；若新版本激活失败则自动回滚旧目录并抛出错误；
     - `local:` / `dir:` 插件：不修改用户目录，停用旧实例并重新读取清单与模块热重载；
   - `updatePlugin()`（省略 `pluginId`）：先执行更新检测，再依次更新全部存在新版本的 `github:` / `git:` 插件；
6. **后端运行时上下文（`FacetPluginRuntimeContext`）**：
   - `pluginId`：插件标识；
   - `dataDir`：插件私有数据目录；
   - `secrets`：`get(key)` / `set(key, value)` / `delete(key)`，`0600` 持久化；
   - `registerRpc(method, handler)`：注册前端页面可调用的插件 RPC（仅在插件启用期间有效）；
   - `registerMcpTool(tool)`：为当前插件独立的 MCP 服务器注册工具（服务器名即 `pluginId`，路由为 `/mcp/plugin/<pluginId>`，不混入默认 `facet` MCP，可在设置页按插件独立启停与调整暴露策略，并在插件停用或卸载时自动下线）；非破坏性工具可声明 `allowInAutomation: true` 以在自动化只读端点暴露，适用于 IM 主动推送等安全外发场景；
   - `setBadge(badge)`：更新侧栏与插件页的状态点或计数（`{ tone?, count? }`），并广播变化；
   - `emitChanged()`：通知所有订阅端触发 `plugins/changed`；
   - `log`：`info` / `warn` / `error` 日志出口；
   - `sessions`：按 `pluginId` 隔离的受控会话门面（底层通过 `session.db` 的通用 `owner` + `hidden` 与 `automation` 工具隔离解耦）：
     - `listSessions()`：列出对侧栏可见的普通活跃会话；
     - `listOwnedSessions(scope?)`：只列出当前插件（或子 scope `plugin:<id>:<scope>`）名下会话；
     - `createSession({ cwd?, name?, agentId?, model?, thinkingLevel?, scope?, hidden = true })`：创建会话，默认对侧栏隐藏且保留完整交互工具；
     - `openSession(sessionFile, { cwd?, scope?, hidden? })`：打开已有会话继续对话；仅对尚无归属的新记录或本插件自有会话更新归属，不改写既有非本插件会话（如用户普通可见会话）；`hidden` 未传时保留既有可见性，新记录默认 `false`；
     - `sendMessage(sessionId, text, { images?, streamingBehavior? })`：发送消息（支持图片附件与 `steer` / `followUp`）；
     - `abortSession(sessionId)`：中止当前回合与排队任务；
     - `subscribeSession(sessionId, listener)`：同时订阅 `chat:/<id>` 与 `session:/<id>` 通道（含 `chat/delta`、`chat/messageUpdated`、`chat/turnFinished` 等流式动作），插件停用/卸载时自动兜底退订；
     - `holdSession(sessionId)`：持有租约防止长对话期间空闲回收，停用/卸载时自动兜底释放；
     - `listModels()` / `setModel(sessionId, model)` / `setThinkingLevel(sessionId, level)`：查询与切换模型/思考档位；
     - `compactSession(sessionId, customInstructions?)` / `getSessionHistory(sessionId, limit?)`：手动压缩较早上下文与读取最近历史条目；
     - `getSessionStatus(sessionFile)` / `listAllSessions(opts?)` / `renameSession(sessionFile, name)` / `waitForSessionIdle(sessionId, sessionFile, timeoutMs?)`：支撑 Subagent 派发与跨会话协作；
     - `deleteOwnedSessions(scope?)`：删除当前插件名下归属会话（卸载插件时自动执行，避免留下隐藏孤儿会话）；
   - `projects`：项目与 Git worktree 受控门面（按清单权限 `projects` / `worktrees` 校验，`git` 操作统一经 `git-exec.ts` 单出口并自动广播 UI 刷新）：
     - `listProjects()` / `registerProject(cwd, name?)` / `unregisterProject(path)`；
     - `listWorktrees(projectPath?)` / `createWorktree(projectPath, baseRef?)` / `removeWorktree(path, opts?)`；
   - `terminals`：内置终端受控门面（需声明 `terminals` 权限）：
     - `list()` / `get(id)` / `readOutput(id, maxChars?)` / `create(opts?)` / `write(id, data)` / `kill(id)`；
   - `automations`：自动化调度受控门面（需声明 `automations` 权限）：
     - `list()` / `listRuns(automationId, limit?)` / `save(draft)` / `remove(id)` / `runNow(id)` / `cancelRun(runId)`；
   - `host`：宿主通用工具门面：
     - `listAgents()`（只读枚举 Pi 与已注册 ACP 后端）；
     - `revealPath(path)`（在系统文件管理器中定位路径，需声明 `host` 权限）；
   - `acp`：外部 ACP 代理后端动态注册与运维门面（通用 ACP 协议引擎留在宿主，具体 CLI 客户端各自做成独立轻量插件，保持单 Desktop 本机管理）：
     - `registerAgent({ id, name, icon, command, args, env?, enabled?, loginHint?, adapter? })`：异步动态注册一个 ACP 后端并返回注销函数。`adapter` 采用纯 JSON 声明式契约（`AcpDeclarativeAdapter`，可安全跨进程序列化并在主进程由 `compileDeclarativeAcpAdapter` 编译为运行时 `AcpAgentAdapter`）。**`icon` 为必填项**（支持 `png`/`webp`/`jpeg`/`gif` base64、不含脚本与内联事件的 `svg+xml` data URL，或内置线性图标 slug），`id` 禁止占用 `pi` 或与其他已启用插件冲突；停用、卸载或热重载插件时自动注销后端并在内存中释放对应活跃会话，但**保留 `acp-sessions.json` 与 `session.db` 历史记录**（未启用期间在工作区侧栏隐藏，重新启用后自动恢复）；
     - `updateAgent(agentId, patch)`：异步更新当前插件已注册的后端配置或声明式适配器（传入 `icon` 时同样必须合法）；
     - `getAvailability(agentId)` / `probeAgent(agentId)`：探测当前插件已注册后端的可执行性与握手状态；
     - `loginStart(agentId)` / `loginSubmit(loginId, code)` / `loginCancel(loginId)`：代理适配器声明的交互式登录流程。
   - **多进程隔离与管制（`PluginWorkerSupervisor` + `plugin-host-child`）**：
     - 所有插件后端 ESM 模块统一运行在独立的 Node.js `Plugin Host` 子进程中（对标 VS Code Extension Host，零 `in-process` 后门），与 `apps/server` 核心（`SessionHub`、`session.db`、PTY）进程隔离；
     - 主进程通过对称双向 IPC 协议（`worker-protocol.ts`）代理所有门面调用（全异步 `Promise`）与单端口插件 MCP 路由（`/mcp/plugin/<pluginId>`），权限校验与单出口留在主进程；
     - 内置启动握手超时、周期心跳/事件循环卡顿监测、优雅退场（`worker.shutdown` → `SIGTERM` → `SIGKILL`）、崩溃指数退避自动拉起重激活与滑动窗口崩溃熔断（5 分钟内连续崩溃达上限自动停用并标 `error`）。
7. **页面文档内联（`inlinePluginPageHtml`）**：读取入口 HTML，将插件目录内相对路径的 `<link rel="stylesheet" href="./...">` 与 `<script src="./...">` 安全内联（跳过 `http(s):` 外链，总上限 `2 MiB`）。产物可直接通过 RPC 跨本机 socket、SSH 隧道、远程直连与 Web 端传输，无需额外 HTTP 静态端口。

## 5. 协议契约（兼容 v3）

- **类型定义**：`packages/protocol/src/plugin.ts`，定义 `PluginBadge`、`PluginPageContribution`、`PluginStatus`、`PluginSummary`、`PluginDetail`、`PluginPageDocument`、`PluginRpcResult` 与 ID 校验纯函数。
- **变更推送**：不新增 `ChannelKind`（保持 v3 封闭联合兼容），在开放联合 `Action` 中追加 `PluginAction = { type: "plugins/changed" }`，沿主机级通道 `sessions:/<hostId>` 推送；客户端收到后递增 `pluginRevisionCount` 并重拉清单。
- **RPC 方法**（`packages/protocol/src/schema/contracts.ts`）：

| 方法 | 权限档 | 说明 |
| :--- | :--- | :--- |
| `listPlugins` | public | 列出本机全部已安装插件摘要 |
| `getPluginDetail` | public | 读取插件详情、`README.md` 与权限声明 |
| `installPlugin` | admin | 从本地目录或 Git 地址安装插件 |
| `checkPluginUpdates` | public | 并发检测全部 GitHub Release 与 Git 托管插件是否存在远端新版本 |
| `updatePlugin` | admin | 更新指定/全部可更新插件，或热重载本地直挂插件 |
| `removePlugin` | admin | 停用并卸载插件 |
| `setPluginEnabled` | admin | 启用或停用插件 |
| `setPluginPinned` | write | 固定或取消固定插件入口到侧栏 |
| `getPluginPageHtml` | public | 获取内联后的插件页面 HTML 文档 |
| `invokePluginRpc` | write | 路由调用已启用插件注册的 RPC 方法 |

## 6. 界面与交互规范

### 6.1 侧栏入口（`.sb-actions`）

自上而下固定顺序：

1. `+ 新建会话`（`secondary` 卡片按钮，唯一主入口，不可被插件替换）；
2. `自动化`（`ghost` 行）；
3. `插件`（`ghost` 行，存在 `status === "error"` 插件时右侧显示错误色 `StatusDot`）；
4. 已固定（Pinned）的启用插件页快捷项（最多 `MAX_PINNED_SIDEBAR_PLUGINS = 2` 个，保持侧栏收件箱高度克制）；
5. 当存在未固定或超出上限的启用插件页时，出现 `更多` 按钮，点击弹出紧凑菜单列出全部溢出页面。

状态只由颜色、图标与等宽数字计数表达，不在侧栏写入状态文字。

### 6.2 中栏主视图路由

`apps/desktop/src/renderer/src/hooks/workspace-shell/chrome-routes.ts` 将主栏视图泛化为：

```ts
type ShellMainView =
  | "chat"
  | "automations"
  | "plugins"
  | { kind: "plugin"; pluginId: string; pageId: string };
```

所有非 `chat` 视图均与设置弹窗正交，进入后清空侧栏会话高亮与顶栏标题；点任意会话卡或新建会话立即切回 `chat`。

### 6.3 插件中心页（`PluginsPage`）

- **列表视图**：页头含标题、`刷新`（同时检测远端更新）、存在可更新项时的 `全部更新`、`+ 添加插件`（支持填写本地路径 / Git 地址或直接选择本地目录）；列表行展示图标、名称、版本徽标、`可更新` 徽标、描述、错误状态点、`打开` 入口与启停 `Switch`。
- **详情视图**：顶部 `< 插件` 返回，操作行集中提供 `打开 <页面名>`、`更新`（Git 来源）/ `重新加载`（本地来源）、`固定到侧栏` / `取消固定`、`卸载`（走 `ConfirmDialog`）、启停开关；展示版本、来源路径、权限标签与错误事实（附重试热重载入口）；正文复用 `<Markdown>` 原生渲染插件自带的 `README.md`。

### 6.4 双轨页面容器（`PluginPageView`）：声明式原生为主、沙箱 Webview 为逃生舱

对齐 VS Code 的插件 UI 架构原则：**能不让插件自己画 UI，就由宿主原生组件渲染；仅在自由排版/画布场景使用沙箱 iframe 逃生舱。**

#### A. 声明式原生页（`mode: "declarative"`，推荐主通道）

- 插件无需编写 HTML/CSS 或打包前端资产，后端通过 `viewRpc`（缺省 `ui.render`）返回符合 `PluginViewDocument`（定义于 `packages/protocol/src/plugin-view.ts`）的纯 JSON 视图描述；
- 宿主在 `PluginDeclarativePage` 中直接复用 `Button`、`Input`、`Select`、`Switch`、`Badge`、`StatusDot`、`ScrollArea`、`Modal`、`ConfirmDialog`、`Markdown` 渲染，字体、动效、主题与无障碍行为 100% 原生一致；
- 支持单顶栏（标题、副标、`headerActions`、刷新）、可选左侧双栏导航（`nav` + `activeNavId`）、受控轮询（`pollIntervalMs` 最小 1000ms + `pollRpc`）以及 6 类内容区块：
  - `empty`：居中图标盒空态与主按钮；
  - `card`：设置风格卡片（头部状态点/图标/开关、错误条、`.set-item` 行原语 `text` / `select` / `model` / `thinking` / `directory` / `switch` / `readonly`、底栏操作与 `subList`）；
  - `qr`：扫码面板（SVG 经 `toSafeSvgImageSrc` 校验后以 `<img>` 安全渲染，禁止 `dangerouslySetInnerHTML`）；
  - `form`：内联表单或按钮 `openModal` 拉起的原生表单弹窗；
  - `list`：紧凑条目列表；
  - `markdown`：原生 `Markdown` 正文。
- 界面表达遵循 `AGENTS.md`：状态一律用 `StatusDot` 颜色/圆点表达，不在标题或卡片中堆砌「运行正常」「未开启」等状态词。

#### B. 沙箱 Webview 逃生舱（`mode: "webview"`，缺省）

- 使用 `<iframe sandbox="allow-scripts" srcDoc={...} />` 隔离插件 DOM、样式与脚本，崩溃或报错局限在页面内，不影响主对话与外壳。
- 宿主监听根元素 `data-theme` / `data-theme-base` / `style` 变化，实时将 `--bg-*`、`--fg-*`、`--border-*`、`--accent-*`、`--status-*`、`--radius-*`、`--font-*` 等 CSS 变量同步到 iframe，使插件无缝跟随 8 套深浅主题。
- 双向通信采用 `facet-plugin-bridge/v1` `postMessage` 协议（校验 `event.source === iframe.contentWindow`）：
  - `rpc:call`：转发到 `invokePluginRpc(pluginId, method, params)`；
  - `host:openSession`：切回主栏并打开指定会话文件；
  - `host:pickDirectory`：调用原生目录选择器；
  - `host:confirm`：拉起宿主原生 `ConfirmDialog` 并回传布尔结果；
  - `host:toast`：触发宿主轻提示；
  - `host:listProjects` / `host:listModels`：读取主机项目与模型列表；
  - 宿主推送 `event: "plugins/changed"` 通知插件页按需刷新。

## 7. 安全边界

1. **路径逃逸防护**：`resolveSafePluginPath` 拒绝绝对路径及归一化后越出插件根目录的任何路径。
2. **凭据不落地前端**：插件 API Key / Token / Cookie 只经 `ctx.secrets` 读写 `.secrets/<id>.json`（`0600`），RPC 只回传脱敏状态。
3. **Iframe 沙箱**：禁用 `allow-same-origin` 与顶层导航，插件脚本只能通过受控 `facet-plugin-bridge/v1` 消息与宿主交互。
4. **权限分档**：安装、卸载、启停限定 `admin` 档（本机管理连接）；固定状态与插件 RPC 为 `write` 档；只读查询为 `public` 档。

## 8. 分期路线

- **P1（已完成，本次交付）**：协议契约、服务端 `PluginHost` 与清单/内联器、`client-core` 订阅与请求、侧栏 `插件` + 固定项 + `更多` 菜单、`PluginsPage`（列表 / 详情 / README / 安装 / 启停 / 卸载）、`PluginPageView` 沙箱与主题/桥接、桌面端路由接线。
- **P2（后续）**：独立仓库实现 IM 桥接插件（如飞书、微信、Telegram），并按需扩展侧栏收件箱的来源小标与筛选维度。
- **P3（后续）**：插件页目标主机切换（管理 24h 远端主机上的常驻插件）、插件市场/索引元插件、自动更新检查与细粒度权限审批。
