# 右栏旁路问答（Side Question）

右栏的第六类内容：对当前会话开一次旁路问答，继承主栏当前上下文的一份**静态快照**。
本文件是这条链路的设计真值——内存会话的种子怎么取、显示水位怎么裁、哪些地方必须绕开、
以及为什么它不进会话列表。

## 1. 范围与口径

四条产品口径，都是「与主栏彻底解耦」这一个决定的推论：

| 口径 | 含义 |
| --- | --- |
| 只展示本次问答 | 继承来的历史**不进投影**，界面从空状态开始（§4） |
| 快照固定，关 tab 才销毁 | 不与主栏同步：主栏后续对话不流入，侧栏也不回写；生命周期只挂在右栏标签上 |
| 工具不限制 | 与主栏同一套工具集，共享同一个 `cwd`（§5.5） |
| 入口与其它右栏一致 | 是 `RightPanelTab` 的一个值，从 `+` 菜单与启动清单打开，一主会话最多一个实例 |

不在范围内：出现在侧栏列表、写 `session.db`、归档、断线重连后恢复、跨主会话复用、ACP 源会话。
这些不是「暂时没做」，而是内存会话的**定义性后果**——见 §5.1。

## 2. 核心机制

一次旁路问答就是一个**没有会话文件的内存会话**：

- 会话本体：`SessionManager.inMemory(cwd)`。`persist = false`、`sessionFile = undefined`，
  构造不建目录，`_persist()` / `_rewriteFile()` 直接返回，`isPersisted()` 为假。
- 种子：主栏 `sessionManager.buildContextEntries()` 的深拷贝，作为 `SessionEntry[]` 传进
  `inMemory(cwd, options, entries)`。不含 `SessionHeader`，所以 `_loadEntries()` 会走
  `newSession()` 分支，**生成新的 `sessionId` 与新头部**——这是它不进侧栏列表的前置条件。
- 登记：`hub.attach(agent)`。通道、行、订阅、销毁与普通会话完全同构，只有 `row.file` 是空的。
- 名字：种子里带有来源会话的 `session_info`，建会话时追加一条空名字盖掉它（§5.2）。
- 模型与档位：显式传主栏 `snapshot()` 的 `model` 与 `thinkingLevel`。种子里本来就有
  `model_change` / `thinking_level_change`，`createAgentSession` 会自动恢复；显式传是为了让
  「跟随主栏当前模型」成为**代码里的约定**而不是条目顺序的副作用。

### 2.1 种子必须用 `buildContextEntries()`，不是 `getBranch()`

`getBranch()` 返回原始分支，**压缩之前的历史全在里面**。主栏跑长之后开旁路问答，侧栏会
一口气继承压缩前的全部原文，直接顶爆上下文窗口。

`buildContextEntries()` 保留最新 `compaction` 条目与 `firstKeptEntryId` 之后的条目，
`context_edit` 与 `branch_summary` 也在里面——模型看到的就是主栏此刻真正在用的那份上下文。
两者条数可能差一个数量级，这不是优化，是正确性。

### 2.2 流式期间开启取到的是什么

`pi-coding-agent` 在 `message_end` 之后才 `appendMessage`（`pi-agent.ts` 的
`pendingContextCommits` 一节说明同一件事），所以继承的是**所有已完成的轮次**，不含正在流式
输出的那半句。同理，若主栏刚结束一轮、`facet:context` 的补写还没落到 `sessionManager`，
侧栏会少最后一条结构化引用条目。两者都可接受，不额外做等待或同步。

## 3. 分层改动

依赖方向不变：`protocol ← agent / client-core / transport ← ui ← apps`。

| 层 | 文件 | 改动 |
| --- | --- | --- |
| Agent | `packages/agent/src/runtime.ts` | `PiAgentFactory.createInMemory({ cwd, entries, model, thinkingLevel, skipBuiltinExtensions })`，复用现有 `launch()`；`PiAgentLaunchOptions` 加按名字跳过内置扩展的选项 |
| Agent | `packages/agent/src/pi-agent.ts` | `cloneContextEntries(sessionManager)` 取 `buildContextEntries()` 的深拷贝，`cloneAgentBranchEntries(agent)` 作为包内桥接；**不过滤条目**（§5.2） |
| 协议 | `packages/protocol/src/schema/contracts.ts`、`wire.ts`、`session.ts`、`action.ts` | 新增 `createSideSession`（`fromSessionId`、可选模型/档位与 `forceNew`）与 `releaseSession`；`SessionSnapshot` 加 `inheritFrom` 与 `sideSessionId`；`SessionAction` 新增 `session/sideSessionChanged`。改完跑 `npm run gen:checks -w @facet/protocol` |
| 服务端 | `apps/server/src/session-hub.ts`、`session-archive.ts`、`index.ts` | `hub.ensureSideSession()` 维护 `sideByParent` 与 `openingSide` 并发锁，按主会话幂等复用或重开并往主会话通道推 `session/sideSessionChanged`；`deleteSession` 与 `archiveEvict` 级联清理旁路；`releaseInMemory()` 拒绝误释放持久化会话 |
| 服务端 | `apps/server/src/rpc/handlers/session-handlers.ts` | 两个入口；`createSideSession` **不复用** `createSession`——后者耦合项目登记与 worktree 创建；`releaseSession` 经 `releaseInMemory` 守卫 |
| 客户端 | `packages/client-core/src/session-handle.ts`、`side-session.ts`、`state.ts`、`reduce.ts` | `ChatSessionHandle` 抽象主栏与旁路共同契约；`reduceSession` 同步主会话 `sideSessionId`；`SideSessionClient` 走 `entriesAfter` 拉取新条目，分离只退订的 `detach()` 与主动销毁 `dispose()` |
| 界面 | `packages/ui/src/panel/panel-state.ts`、`apps/desktop/.../workspace-tabs.ts`、`workspace-shortcuts.ts`、`side-sessions.ts`、`host-runtime.ts`、`workbench.tsx`、`workspace-body.tsx` | `RightPanelTab` 加 `"side-question"`；`SideSessionPool` 按主会话 `openedSessionId` 缓存本地订阅并与服务端 `sideSessionId` 对齐；欢迎屏与 ACP 会话禁开并拦快捷键 |
| 界面 | `apps/desktop/src/renderer/src/views/workspace/side-question-tab.tsx` + `chat-area.tsx` | **直接复用 `useTranscript`、`useComposer`、`useNoticeBridge` 与 `ChatArea`**（关掉 `canFork` / `showOutline` / `canRetry` 与 `/name`，草稿走隔离内存存储，其余交互与主聊天区一致） |

不动的部分（已核对，靠 `file === undefined` 早退覆盖）：`session-hub.ts` 的 `noteSessions`、
`session-hub/record-bridge.ts` 的 `noteEvent`（含 `noteIdentity`）、`session-hub/status-reporter.ts`。
内存会话因此不会污染侧栏列表、不会写库、不会推状态。

## 4. 显示水位

继承条目在服务端会话里真实存在，因此「从空状态开始」通过按边界拉取而非全量拉取再裁剪实现：

- 协议：`SessionSnapshot.inheritFrom?: { sessionId: string; leafId: string }`。`leafId` 是主栏
  种子来源的活动分支末条目，建会话时一并回给客户端。
- 客户端：`SideSessionClient` 初次装载与 `branchMoved` / `resync` 对齐历史时，直接调用
  `entriesAfter(sessionId, inheritFrom.leafId)`，只把继承点之后的新条目写入本地 `SessionStore`
  （起始为空视图，既不把主栏长历史拉进前端，也避免 >50 条时的窗口截断）。
- 边界口径：
  - 归约与上下文保持完整：模型的上下文、`contextUsage`、`compaction` 都在服务端包含完整继承条目；
  - `chatView()` 引用稳定：`toTranscript` 的 `useMemo` 不会在无关渲染时失效；
  - 无向前翻页：`hasMore` 为 `false`，不允许翻回继承段历史。

## 5. 坑与护栏

### 5.1 内存会话不会出现在任何列表里

`file === undefined` 让 `noteSessions`（不推清单）、`recordBridge.noteEvent`（不写 `session.db`）、
`status-reporter`（不推状态）三处直接返回。所以「不进列表」不需要额外开关，也不会因为将来加
字段而漏水——`row.file === undefined` 是这条链路的唯一判据。

### 5.2 名字会串台

`getSessionName()` 倒扫 `fileEntries` 找最新的 `session_info`，继承来的那一条也在里面，
于是侧栏 `snapshot.name` 会显示主栏的名字。处理办法是**追加一条空名字**盖掉它
（`appendSessionInfo("")` 后 `getSessionName()` 返回 `undefined`），**不要过滤掉继承来的条目**：

`buildSessionPath()` 从叶子沿 `parentId` 往回走，中间少一条就断一次链，断点之前的历史会被
静默丢掉。所以种子阶段对条目只做一件事——深拷贝，一条都不删。右栏标签标题用固定 i18n 文案、
不读 `name`。

### 5.3 `facet:context` 的 `custom` 条目会被继承（无害）

`attachTurnContextToEntry` 会把 `facet:context` 挂回对应消息，侧栏因此可能渲染出主栏的引用胶囊。
但那些消息都在显示水位之前（§4），根本进不了投影，所以不需要为此删条目——删了反而会
触发 §5.2 的断链。`label` 同理：`toEntry` 对它只给出 `id` / `parentId` / `kind`，不渲染。

### 5.4 `session-names` 会额外花一次模型调用

`plugins/extensions/session-names/auto-name.ts` 的 `hasOwnName` 明确把「继承来的 `session_info`
不算自己的名字」，所以每次 `agent_end` 都会尝试命名。不传 `parentSession` 挡不住——它看的是条目。
`BUILTIN_EXTENSIONS`（`runtime.ts`）是模块常量，给 `launch()` 加按会话跳过的选项，
旁路问答跳过 `session-names`。

### 5.5 工具不限制 = 与主栏共享 `cwd`

两侧都能 `edit` / `write` / `bash` 同一棵工作树，并发改文件是这条口径的既定后果，不是缺陷。
不做写锁、不做只读降级：旁路问答的用途本来就是「顺手问一句、顺手让我改」，加锁反而要解释
`cwd` 的归属。文档在这里说清即可。

### 5.6 欢迎屏与 ACP 源会话不支持

`cloneAgentBranchEntries` 依赖 pi-agent 内部的 `AGENT_SESSIONS`（`PiAgent` → `AgentSession`），
ACP 会话（`file` 是 `acp://`）与尚未创建/打开会话的欢迎屏（`sessionView === undefined`）都没有可继承的源分支。
`createSideSession` 对 ACP 会话报错，界面在欢迎屏与 ACP 会话下同时禁用该入口并拦截对应快捷键
（靠控件状态表达，不写说明文字）。

### 5.7 生命周期与多端回收路径

- **服务端权威归属**：`SessionHub` 维护 `sideByParent`（`mainSessionId → sideSessionId`）与 `openingSide`
  并发锁；Pi 主会话 `sessionId` 来自 `.jsonl` 文件头且跨空闲重载稳定，因此主会话即便被 `idleCloseMs`
  卸载后再重开，依然带着原 `sideSessionId`。
- **多端复用与显式关闭**：
  - 任意一端打开旁路时，服务端 `ensureSideSession` 幂等返回既有旁路并订阅同一对通道；
  - 切走主会话（A ↔ B）、折叠右栏、页面刷新或 `HostRuntime.dispose()` 只调用 `SideSessionClient.detach()`（退订但不销毁服务端）；
  - 用户显式点击关闭标签（`×`）时，工作台调用 `SideSessionPool.destroy()` → `SideSessionClient.dispose()` → `releaseSession` → `hub.releaseInMemory` 立即回收，并通过主会话通道的 `session/sideSessionChanged(undefined)` 同步通知其它端收起标签。
- **级联清理边界**：主会话空闲卸载（`release()`）与旁路各自按 `holders` / `isBusy` 独立走 `idleCloseMs`；只有主会话被显式删除（`deleteSession`）或归档（`archiveEvict`）时才由服务端级联销毁挂在名下的旁路。
- **兜底与不阻塞主栏**：全端断连且不忙后由 `idleCloseMs`（缺省 5 分钟）与 `enforceLimits` 兜底回收；旁路与主栏在 `SessionHub` 中各自独立串行执行，互不阻塞。

## 6. 客户端双实现与 `ChatSessionHandle`

`packages/client-core/src/client.ts` 已超 1800 行，按 `AGENTS.md` 的红线不往里堆新分支，
而是抽出公共会话契约接口 `ChatSessionHandle`（`packages/client-core/src/session-handle.ts`），
主栏继续用 `SessionClient`，旁路问答使用独立轻量的 `SideSessionClient`（`side-session.ts`），
二者通过 `ChatSessionHandle` 无缝接入同一套 `useTranscript`、`useComposer` 与 `ChatArea`。

侧栏客户端**不**复用主栏的 `activeId`、`exclusive` 队列或全局清单订阅，
而是由 `SideSessionClient` 按单实例只订阅它自己的 `session:<id>` 与 `chat:<id>` 两条通道，
由 `HostRuntime.sideSessions`（`SideSessionPool`）按服务端返回的 `sideSessionId` 作为本地缓存接入，互不顶掉主机级通道。

## 7. 实施顺序与自检

| 序 | 模块 | 自检 |
| :-- | :--- | :--- |
| 0 | `packages/agent` | `npm run test -w @facet/agent`、`typecheck` |
| 1 | `packages/protocol` | `gen:checks`、`mock:check`、`typecheck` |
| 2 | `apps/server` | `npm run test -w @facet/server` |
| 3 | `packages/client-core`（拆分） | `test`、`typecheck` |
| 4 | `packages/client-core`（功能） | `test`、`typecheck` |
| 5 | `packages/ui` + `apps/desktop` | `typecheck`、`lint`、`test`，`npm run dev` 手动看一次 |

一次提交只动一个模块；跨模块的导入路径与类型定义在同一提交里点名。五条命令的口径见
`docs/testing.md`。

## 8. 未决

- **主栏正在跑时能否开旁路问答**：建议允许——继承到的只是已完成轮次（§2.2），不需要等。
  若要禁止，入口按 `snapshot().phase !== "idle"` 置灰，与 `forkSession` 对 `isBusy` 的处理对齐。
- **同一主会话是否允许多个实例**：建议一个。多实例需要把 `sideSessionId` 从单值改成数组，
  右栏标签栏也得支持同类标签并排——那是另一套信息架构，不在本期。
