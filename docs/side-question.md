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
| 协议 | `packages/protocol/src/schema/contracts.ts`、`wire.ts` | 新增 `createSideSession`（`fromSessionId` + 可选模型与档位）与 `releaseSession`；`SessionSnapshot` 加 `inheritFrom`（§4）。改完跑 `npm run gen:checks -w @facet/protocol` |
| 服务端 | `apps/server/src/session-hub.ts` + `session-hub/types.ts` | `hub.sideSession()`：源行必须在登记表里（未打开的先 `openSession`）、取种子、`attach`、返回带 `inheritFrom` 的快照；`AgentFactory` 加 `createInMemory` 一个方法，同步修 `session-hub.test.ts` 与 `extension-ui.test.ts` 的假工厂 |
| 服务端 | `apps/server/src/rpc/handlers/session-handlers.ts` | 两个入口；`createSideSession` **不复用** `createSession`——后者耦合项目登记与 worktree 创建 |
| 客户端 | `packages/client-core/src/*` | 先拆 `client.ts`（§6），再加 `scope: "session-only"`、`attachSnapshot()`、按 `sessionId` 的释放，以及 §4 的显示水位 |
| 界面 | `packages/ui/src/panel/panel-state.ts`、`apps/desktop/.../workspace-tabs.ts`、`workspace-shortcuts.ts`、`workspace-body.tsx`、`workspace-state.ts` | `RightPanelTab` 加一个值；`PANEL_TABS` / 启动清单 / `+` 菜单 / 快捷键 / i18n 同步；per-session 状态里存 `sideSessionId` |
| 界面 | 新增 `apps/desktop/src/renderer/src/views/workspace/side-question-tab.tsx` | `ChatTranscript` + `Composer` + `QueueStrip` 组合，**不复用 `ChatArea`**（后者带 outline、fork、context 详情、会话错误条这些主栏专属件） |

不动的部分（已核对，靠 `file === undefined` 早退覆盖）：`session-hub.ts` 的 `noteSessions`、
`session-hub/record-bridge.ts` 的 `noteEvent`（含 `noteIdentity`）、`session-hub/status-reporter.ts`。
内存会话因此不会污染侧栏列表、不会写库、不会推状态。

## 4. 显示水位

继承条目会经 `entries` → `toEntryView` → `toTranscript` 投影成消息，所以「从空状态开始」
**不能靠不渲染**，必须显式裁一刀。

- 协议：`SessionSnapshot.inheritFrom?: { sessionId: string; leafId: string }`。`leafId` 是主栏
  种子来源的活动分支末条目，建会话时一并回给客户端。
- 客户端：`beginSubscribed()` 记下它；侧栏的 chat 视图在投影前裁掉 `leafId` **及其之前**的
  条目。纯函数放 `transcript.ts` 或 `state.ts`，配单测。
- 边界口径：
  - `leafId` 不在已载窗口里（窗口比继承段更靠后）→ 原样保留，不裁；
  - 只裁显示，**不裁归约**：`view.items` 与上下文、`contextUsage`、compaction 全都保持完整，
    否则侧栏与主栏的上下文会不一致；
  - 流式消息、`view.toolCalls` 都不受影响——水位在继承段之后，二者不重叠。
- 为什么不裁服务端：`entries` / `entriesAfter` 是通用契约，侧栏是唯一需要这个视角的消费者，
  改它会牵动主栏、历史分页与 mock 冒烟。裁剪放在客户端，代价是一次纯函数调用。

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

### 5.6 ACP 源会话不支持

`cloneAgentBranchEntries` 依赖 pi-agent 内部的 `AGENT_SESSIONS`（`PiAgent` → `AgentSession`），
ACP 会话（`file` 是 `acp://`）没有。第一期按不支持处理：`createSideSession` 直接报错，右栏入口在 ACP 会话下**置灰**
（靠控件表达，不写「暂不支持」这类文字）。

### 5.7 回收路径

- 关标签 → 组件卸载 → `SideSessionClient.dispose()` → `releaseSession` → `hub.release`，立即回收；
- **切走主会话也等于关掉这个标签**：右栏标签状态按会话分开存，另一个会话没有这条标签，
  组件同样会卸载。切回来是一个新的旁路会话（按新快照派生），与关掉重开同义。
- 主栏会话被关闭 / 归档 / 删除 → 连带释放；
- 兜底是 `SessionHub` 的 `idleCloseMs`（缺省 5 分钟）与 `enforceLimits`：只要右栏保持订阅
  （订阅是 holder），两者都不会碰它。
- 主栏正常运行**不受影响**：旁路问答不持有主栏的 row，也不进主栏的串行队列。

## 6. `client.ts` 的前置拆分

`packages/client-core/src/client.ts` 已 1836 行，按 `AGENTS.md` 的红线，新增功能前必须先按职责拆。
旁路问答要加的正是「按 `sessionId` 寻址」这类能力，**先拆再改**：

1. 拆成「会话运行时与订阅」「历史分页与重载」「发送与确认核销」「全局订阅（清单 / 模型 / 工作树）」
   几块纯逻辑与薄容器，`index.ts` 保持现有导出路径与签名不变；
2. 拆分提交只跑 `test` + `typecheck`，确认无行为变化；
3. 再在拆好的文件里加 `scope: "session-only"` 与新入口。

侧栏客户端**不能**复用主栏的 `activeId` 与 `exclusive` 队列（那是主栏标签切换的顺序保证），
也不要在同一个连接上再 `attach()` 一次：`connection.subscriptions` 是
`Map<Channel, ActionSink>`（按连接 × 通道），两个客户端各自再订 `sessions:<hostId>` 与
`models:<hostId>` 会互相顶掉，还会重复刷清单与项目。所以第二个客户端只订它自己的两条会话通道。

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
