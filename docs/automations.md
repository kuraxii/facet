# 自动化（定时任务）

本文是 facet 自动化功能的设计真值：范围边界、数据模型、调度语义、执行路径、存储与协议、界面与测试口径，以及分期。

## 1. 范围与决策

自动化 = 在主机上按日程自动跑一条提示词，每个运行都会**新建一个普通 pi 会话**，用户稍后在自动化任务下看它的多次运行与各自会话。已定的边界：

| # | 决策 | 含义 |
| --- | --- | --- |
| 1 | 自动化会话**移除需要确认与交互的工具** | 不注入 `tool-confirm`；交互类工具（`ask_user_question` 等）剔除；扩展询问由「立即取消」的 uiContext 兜底；注解为 destructive 的工具（MCP 等）不激活；pi 内置工具（含 `bash` / `write` / `edit`）默认保留 |
| 2 | 调度器归属与生命周期**不变** | 调度器跑在本机 host daemon 里，随桌面进程启停；**Facet 开着才跑**，关着期间错过的不补跑 |
| 3 | 自动化的会话**挂在自动化任务下** | 一个任务下有多次运行，每次运行对应一个会话；会话本身仍是普通 pi 会话 |
| 4 | 现阶段只做**定时 + 手动 Run now** | 日程为 preset 与 cron/RRULE 受限子集；另有「Run now」手测入口 |
| 5 | **仅管理本机** | 不接受远端主机上的自动化，不做跨主机归属/迁移 |
| 6 | 目标**由用户选项目或执行路径** | 编辑时选已有项目或手填绝对路径，主机按自己的磁盘校验；不自动建 worktree |
| 7 | 测试按**实际实现**设计 | 不复刻 Orca 的测试套件，纯逻辑单测 + 假时钟/假启动器 + 界面组件测试 |

**不做**（后续需要再单独立项）：事件触发（Slack / GitHub / Linear / webhook / Gmail / Calendar）、bot 与一次等待、远端主机调度与跨主机所有权、`surface: terminal`、每 run 新建 worktree、额外 Agent 参数解析、CLI 子命令、错过补跑（missed-run catch-up）与打散（spread）。

## 2. 数据模型

放在 `packages/protocol/src/automation.ts`，与线格式同源。

```ts
/** 一条自动化任务的定义。 */
interface AutomationDefinition {
  /** 任务标识 */
  id: string;
  /** 展示名 */
  name: string;
  /** 每次运行发给会话的提示词 */
  prompt: string;
  /** 日程：规范化表达式（RRULE、完整 5 段 cron，或 `\n` 分隔的多行复合表达式）与起算时刻 */
  schedule: { rrule: string; dtstart: number };
  /** 是否启用；停用的任务不触发定时运行，仍可手动 Run now */
  enabled: boolean;
  /** 下一次定时运行时刻（epoch ms），由主机在保存与每次运行后重算 */
  nextRunAt: number;
  /** 目标目录（主机上的绝对路径，已通过主机磁盘校验） */
  cwd: string;
  /** 运行前校验命令（shell）；退出码非 0 或超时则跳过本次运行，不建会话；缺省表示不校验 */
  precheckCommand?: string;
  /** 是否复用上一次运行的会话继续跑；第一次运行或上次会话不可用时新建会话；缺省为否 */
  reuseSession?: boolean;
  /** 是否每次新建会话时为项目新建一条 worktree 并在其中运行；缺省为否 */
  worktree?: boolean;
  /** 本地事件触发源；缺省只在日程与手动运行时触发 */
  event?: AutomationEventTrigger;
  /** 代理后端标识；缺省为内置 Pi */
  agentId?: string;
  /** 模型与思考档位；缺省走主机 `agentDefaults` */
  model?: ModelRef;
  thinkingLevel?: ThinkingLevel;
  /** 上次运行时刻（epoch ms），从未运行过则缺省 */
  lastRunAt?: number;
  createdAt: number;
  updatedAt: number;
}

/** 本地事件触发源。 */
type AutomationEventTrigger =
  /** 任务目录所在仓库 HEAD 变化（新提交或切换分支） */
  | { kind: "git-commit" }
  /** 相对 cwd 的路径（缺省 cwd 顶层目录项）变化；只看一层不递归 */
  | { kind: "file-change"; path?: string }
  /** 每轮事件轮询在 cwd 跑这条命令，由成功转为失败时触发一次 */
  | { kind: "command-failed"; command: string };

/** 一次运行。 */
interface AutomationRun {
  /** 运行标识 */
  id: string;
  /** 所属任务 */
  automationId: string;
  /** 触发来源：定时、手动或本地事件 */
  trigger: "scheduled" | "manual" | "event";
  /** 运行状态 */
  status:
    | "pending"
    | "running"
    | "completed"
    | "failed"
    | "cancelled"
    | "skipped_missed"
    | "skipped_precheck";
  /** 本次运行对应的定时时刻（手动运行为发起时刻） */
  scheduledFor: number;
  /** 实际开始时刻 */
  startedAt?: number;
  /** 结束时刻 */
  finishedAt?: number;
  /** 本次运行新建的会话文件；启动前缺省 */
  sessionFile?: string;
  /** 失败原话或取消原因 */
  error?: string;
  /** 结束时抓的末条助手文本快照（截断保留，见 §4） */
  output?: string;
  createdAt: number;
}
```

日程只存一份规范化表达：**`rrule` 字符串 + `dtstart`**。界面上的「每小时 / 每天 / 工作日 / 每周」preset 只是生成与展示的快捷方式，不另存一份。

**调度设置**（`AutomationSettings`）：`{ maxConcurrent: number }`，同时处于运行中的自动化条数上限，取值 1..16，缺省 4；存 `automation_meta` 表的 `max_concurrent` 键。

**导出 / 导入的交换格式**（`AutomationTransfer`，`packages/protocol/src/automation-transfer.ts` 纯函数）：

```ts
interface AutomationTransfer {
  /** 交换格式版本，当前为 1 */
  version: number;
  automations: AutomationTransferItem[];
}
```

单条只带可复用的定义字段：`name` / `prompt` / `rrule` / `enabled` / `cwd`，可选 `precheckCommand` / `reuseSession` / `worktree` / `model` / `thinkingLevel`；不带 `id`、日程起算时刻与运行时刻。导入按本机当前时刻重新起算日程；导出文件本身就是模板，改完再导入即可。整份先整体校验（JSON、版本、字段形状、日程子集、每条的 `cwd` 是否存在），任一条不合法整份拒绝，不做半截导入；每条按新建保存。

## 3. 调度语义

- **归属**：`apps/server` 内的 `AutomationService`，随 host daemon 启停。桌面退出即停，因此本机定时只在 Facet 运行期间触发（决策 2）。
- **时钟**：60s tick（`DEFAULT_TICK_MS = 60_000`）。到期判定为 `enabled && nextRunAt <= now`；全部按主机本机时区求下一次，不存时区字段，不处理「跨机同一时刻」的错峰。
- **触发落盘顺序**：到期时先在同一事务里写入一条 `pending` run 并推进 `nextRunAt` 到下一次，再启动会话——重启后不会重复认领同一时刻。
- **单飞**：同一个自动化任务同时只允许一条未终态的 run（`pending` / `running`）。已有在跑时本轮到期不再排队、不再记 run，等下一轮 tick 时若仍到期才触发。
- **错过**：启动时若某任务 `nextRunAt` 已经过去（Facet 关着的时候到点了），不补跑：记一条 `skipped_missed` run，并把 `nextRunAt` 直接推进到 `now` 之后的下一次（不逐次补记）。
- **全局并发**：同时最多 `AUTOMATION_MAX_CONCURRENT`（缺省 4）条自动化运行在跑，超出则等下一轮 tick；上限在设置页「通用 → 自动化」分组里调（1..16 的整数，失焦或回车保存，存 `automation_meta` 表，服务启动时读回，运行期立即生效）。
- **停用**：`enabled = false` 时 `nextRunAt` 仍维护但不触发；改回启用时从当前时刻重算。

### 本地事件触发

- **轮询**：`AUTOMATION_EVENT_POLL_MS`（15s）一轮，`AutomationEventProbe` 观察每个启用且配了 `event` 的任务；停用或未配事件的任务不观察。
- **基线**：每个任务的上一轮签名只存内存，进程启动后的第一轮只立基线不触发（重启不补报）。
- **三类源**：`git-commit` 看 `git rev-parse HEAD` 哈希变化；`file-change` 看目标路径（缺省 `cwd`，只看顶层目录项或单文件的 mtime+size）签名变化；`command-failed` 每轮用 `shell-exec` 在 `cwd` 跑命令，只有由 `ok` 转 `failed`（含超时）才触发，持续失败不重复，恢复后再失败再触发。
- **触发运行**：写一条 `trigger = "event"` 的 `pending` 运行（`scheduledFor = 触发时刻`），更新 `lastRunAt`，不动 `nextRunAt`；之后走同一条启动路径（前置校验、单飞、并发上限、超时、保留、复用/worktree 规则都一样）。
- **跳过**：全局并发槽满时保留旧签名，腾出槽位后再看这一轮；同一任务已有未终态运行 / 前置校验在跑时事件丢掉不排队（签名照常更新）。

## 4. 执行路径

0. **运行前校验**（可选）：配置了 `precheckCommand` 时，在 `cwd` 里用系统 shell 跑这条命令（唯一出口 `apps/server/src/shell-exec.ts`，超时 60s，只留输出尾部 1000 字）。退出码 0 才继续；非 0 记 `skipped_precheck`（`error` 写 `Precheck exited with code <N>: <输出尾部>`），超时同样记 `skipped_precheck`（`Precheck timed out`），进程起不来记 `failed`；校验期间可取消，落 `cancelled`。跳过不建会话、不发通知。
1. **目标目录**（决策 6）：保存时用主机的 `resolveProjectDirectory` 校验（与 `createSession` 同一条路径）；运行前再校验一次，目录已不存在则 run 记 `failed`（原因写事实）。
2. **建会话**：每次运行新建一个普通会话（`session-hub.createSession`），`cwd` 为任务目标目录；`agentId` 缺省为内置 Pi，也可选本机已配置的 ACP Agent（模型与思考档位只对 Pi 生效，ACP 不传）。`model` / `thinkingLevel` 仅在任务里显式配置时传入（否则主机默认）。会话名由任务名与触发时刻生成，方便在侧栏与任务详情里辨认。
   **复用上次会话**（`reuseSession = true`）：上一次运行留下过会话文件时，用 `session-hub.openSession(file, cwd, { automation: true, automationId })` 按同一套自动化规则打开旧会话并继续追加回合，沿用会话记录的模型、档位与会话名；旧会话已删除、已归档或正被交互方式打开时退回新建会话，本次运行不失败。
   **每 run 新建 worktree**（`worktree = true`）：新建会话前用 `git-worktree` 为主项目建一条游离 HEAD worktree（登记为 managed，会话项目归属挂到主项目并广播清单），会话 `cwd` 用它；建会话失败时丢弃刚建的 worktree。worktree 不自动清理，交给现有的 worktree 管理界面。只对新建会话生效：复用上次会话时沿用旧会话的工作目录；前置校验命令在任务配置的 `cwd`（主项目）里跑，不在 worktree 里跑。
3. **破坏性工具移除与内置 MCP 只读隔离**（决策 1）：自动化会话不注入 `tool-confirm` 内置扩展；内置 `facet` MCP 自动切换至只读端点 `/mcp/readonly`（仅暴露 `readOnlyHint: true` 的查询工具，拒绝所有写工具）；会话初始化后按 `pi.getAllTools()` 的注解把 `destructiveHint === true && readOnlyHint !== true` 的工具从激活清单中剔除（`setActiveTools`）。模型因此看不到也调不到这些工具；不需要确认流程，也不会挂起等应答。
4. **发提示词**：创建成功后发送任务提示词，状态转 `running` 并记 `sessionFile`。
5. **完成判定**：跟会话的轮次终局（`chat/turnFinished`）——正常收尾记 `completed`，报错记 `failed`，被取消记 `cancelled`。会话运行期间由调度器持有租约，不被空闲回收。
6. **结果快照**：结束时取末条助手文本，截断后写入 `output`（上限常量，例如 4000 字），供列表与通知摘要用；完整内容仍在会话里。
7. **取消**：取消一条 run 会中止该会话当前回合并结束 run（`cancelled`）；会话本身保留。
8. **归属**（决策 3）：run 记 `sessionFile`，会话归属写成会话行的 `automation_id` 列（`session.db`，非空即归该自动化任务）。任务建出或复用的会话由 `session-hub` 在创建/打开时写入归属（Pi 与 ACP 都写；还没有事件行的会话先建行）；`listSessions`、清单推送与状态推送统一只读这一列，归属中的会话不进侧栏清单——打开它时清单推送按「已移除」把它从端上清掉，只从自动化运行历史打开；删除自动化任务时一并删除该任务名下的会话（会话文件、会话记录与 ACP 索引条目，清单按「已移除」推送），不会回到普通会话清单。旧库启动时按现有 `automation_runs.session_file` 回填缺失归属，之后运行历史裁剪不影响归属。worktree 照常出现在项目的 worktree 管理里。

## 5. 日程解析

`packages/protocol` 里实现（零运行时依赖，纯函数）：

- preset：`hourly`（整点 `:mm`）、`daily`（`HH:mm`）、`weekdays`（周一到周五 `HH:mm`）、`weekly`（指定星期 `HH:mm`）；
- RRULE 子集：只认 `FREQ=HOURLY|DAILY|WEEKLY`、`BYDAY`（仅 WEEKLY）、`BYHOUR`（DAILY / WEEKLY）、`BYMINUTE`；`INTERVAL` / `COUNT` / `UNTIL` 等一律拒绝并给出拒绝原因；
- 完整 5 段 cron（vixie 方言）：`分钟 小时 日 月 星期`，每段支持 `*`、单值、列表、`a-b` 范围与 `/step` 步长（`N/step` 视作 `N-max/step`，步长不超过域的独立取值个数）；月支持 `JAN`–`DEC`，星期支持 `SU`/`SUN` 等名称，`0` 与 `7` 都归到周日；
- **日与星期同时受限时按 Orca 的 OR 语义**：月份必须命中；日与星期都按词法受限（没有任何以 `*` 起头的项，`*/2` 算不受限）时取「日命中 **或** 星期命中」，否则取「日命中 **且** 星期命中」；例如 `0 9 1 * 1` 在每月 1 号或每个周一都触发；
- **规范化**：能等价映射到 RRULE 子集的 cron（月不受限、分钟单值、日条件等价于每天或每周若干天）存成规范 RRULE（`0 9 * * 1-5`、`0 9 * * 1-7` 都映射成对应 RRULE）；表达不了的（按月限制、日与星期同时收窄、多分钟/步长等）原样存规范化的 cron 文本（字段大写、空白归一）；
- **多行复合日程**：支持用 `\n` 分隔多条子日程（每行为 RRULE 子集或完整 5 段 cron），取各子日程的触发并集，用于精确表达小时与分钟均不同的多个时间点（例如 `10 9 * * 1-5` 与 `30 13 * * 1-5`）。解析时逐行规范化、去重并用 `\n` 连接；`nextOccurrenceAfter` 对各子日程分别求值并取最早的下一次触发时刻；当全部子日程均为同频 `DAILY` 或同星期集合 `WEEKLY` 时，日程形状（`AutomationScheduleShape`）归并为带 `times: ScheduleTime[]` 的多时间点结构供界面直接编辑与展示，其余组合归入 `custom`；
- 解析结果必须能求出一份**将来一定会出现**的时刻，否则视为非法日程（保存时拒绝；搜索窗口覆盖 8 年以容纳 2 月 29 日）；
- 夏令时按本地日历求下一次（跳到不存在的本地时刻时取之后最近的有效时刻）。

## 6. 存储与协议

**存储**：主机数据目录下的 `automations.db`（`node:sqlite`，与 `session.db` 同一套做法：`user_version` 迁移、坏库改名留档）。连接开启 `PRAGMA foreign_keys = ON` 与 `journal_mode = WAL`。表：`automations`（定义，v2 起带 `precheck_command`，v3 起带 `reuse_session`，v4 起带 `worktree`，v6 起带 `event_json`，v7 起带 `agent_id`）、`automation_runs`（运行历史，`automation_id` 外键 `ON DELETE CASCADE`）、`automation_meta`（v5 起，键值对存调度设置如 `max_concurrent`）。运行历史不设保留上限，全部运行记录长期保留。

**状态机**：

```
pending ──► running ──► completed
   │            ├─────► failed      （启动失败、回合报错、超时）
   │            └─────► cancelled   （取消，或用户在界面中止回合）
   ├─► failed     （cwd 校验失败等，建会话之前）
   ├─► cancelled  （排队或前置校验阶段被取消）
   ├─► skipped_missed  （到点未跑，见 §3）
   └─► skipped_precheck（前置校验命令退出码非 0 / 超时，见 §4）
```

**保存与删除的边界**：

- `saveAutomation`：新建时 `dtstart = 保存时刻`，`nextRunAt = firstOccurrenceAtOrAfter(rrule, dtstart, now)`。编辑时只有 `rrule` / `dtstart` 变更，或 `enabled` 由 `false → true` 才重算 `nextRunAt`（从 `now` 求下一次）；只改名称、提示词、`cwd`、模型/档位不碰 `nextRunAt`，避免在本分钟到期前改个名字把触发跳掉。
- `removeAutomation`：先取消该任务全部未终态 run（中止回合、释放租约），再删库（外键级联删运行历史），最后删该任务名下的会话；之后的 `turnFinished` 回调查不到 run 直接忽略。

**请求**（`packages/protocol/src/schema/contracts.ts`，改完跑 `gen:checks` 与 `mock:check`）：

| 方法 | 档位 | 说明 |
| --- | --- | --- |
| `listAutomations` | public | 列出本机全部任务与各自的最近运行摘要 |
| `listAutomationRuns` | public | 按任务分页取运行历史 |
| `exportAutomations` | public | 导出全部任务为 `AutomationTransfer` 的 JSON 文本 |
| `importAutomations` | write | 整体校验后导入 JSON 文本，返回新建的任务定义 |
| `getAutomationSettings` | public | 读调度设置（并发上限） |
| `saveAutomationSettings` | write | 保存调度设置；上限取 1..16 的整数，立即生效并落库 |
| `saveAutomation` | write | 新建或更新任务；保存时校验日程与目标目录，并重算 `nextRunAt` |
| `removeAutomation` | write | 删除任务及其运行历史 |
| `runAutomationNow` | write | 手动运行（不受 `enabled` 与日程限制） |
| `cancelAutomationRun` | write | 取消一条未终态运行 |

**推送**：新增通道种类 `automations`（`automationsChannelFor(hostId)`，一主机一条），动作 `automation/changed`；端收到后重取对应任务与运行历史。复用现有 `EventLog` / `replayAndSubscribe` 与客户端的订阅机制。

**客户端绑定**：设置页「自动化」在应用组，订阅与请求都用**本机 host runtime 的 hostId**（不是设置页主机下拉的目标端点），主机下拉切换不影响自动化数据。

## 7. 分层落点

| 层 | 改动 |
| --- | --- |
| `packages/protocol` | `automation.ts`：定义/运行类型、日程解析与求值纯函数、拒绝原因；`channel.ts` 加 `automations` 通道种类；`action.ts` 加 `automation/changed`；`schema/contracts.ts` 加 6 个请求；重新生成 `generated/checks.ts` |
| `packages/agent` | 会话创建选项加「自动化」标记：跳过 `tool-confirm` 内置扩展、传交互工具黑名单、绑定立即取消的 `uiContext`、初始化后按注解剔除破坏性工具（`runtime.ts` / `pi-agent.ts` / `agent-contract.ts`） |
| `apps/server` | `automation-store.ts`（SQLite）、`automation-service.ts`（tick、到期、单飞、落盘顺序、取消）、`automation-launch.ts`（建会话、发提示词、等终局、抓快照）、`automations-channel.ts`、RPC 处理器与网关接线 |
| `packages/client-core` | 订阅 `automations` 通道；store 保存任务与运行历史快照并暴露刷新方法 |
| `packages/ui` | 设置页「应用 → 自动化」分节：列表、任务详情（运行历史与会话入口）、编辑器（名称、提示词、日程、目标目录、模型/档位、启用）、Run now / 取消 / 删除；日程展示文案等纯逻辑抽成 `.ts` 带单测 |
| `apps/desktop` | 自动化数据源（`useAutomationsData`）固定接本机 host runtime 并传给设置页；运行会话的通知复用既有会话通知链路 |
| `packages/i18n`、`docs/` | 新增文案键（中英）；`docs/roadmap.md` 自动化缺口指向本文 |

## 8. 界面

- 位置：侧栏「新建会话」下方的「自动化」按钮，点开占据整个主栏的整页视图（`AutomationsPage`，与对话并列切换，不在设置页里也不做弹窗覆盖）；点会话卡或新建会话回到对话（页头不再放关闭按钮，它和侧栏导航一样只是主栏视图）；主栏视图（对话 / 自动化）与设置弹窗是两条独立的轴，打开设置不卸载自动化页、关掉仍在原主栏，侧栏入口是幂等的打开命令；数据仍走本机 host daemon 的 `automations` 通道与请求（决策 5：只管理本机）。
- 列表：名称、日程、下次运行、启用开关、上次运行结果；空态给新建入口。
- 任务详情：提示词、目标目录、模型/档位、运行历史；每次运行显示状态、时刻、错误/输出摘要与「打开会话」入口（决策 3）。
- 编辑器：左右两栏，左栏放名称与提示词，右栏放设置；右栏含日程（按 Orca 的排布：日程档位下拉；每周时选「天」；时间框为 12 小时制的时:分与可点的 AM/PM，每天/工作日/每周支持增删多个时间点并合成为多行复合日程，每小时档位只填分钟；自定义 cron 面板带五段拆解与状态行，切入时按当前档位生成 `0 9 * * *` 这类初值）、目标目录（项目/路径选择器：触发器显示当前项目名或路径，弹出菜单可搜索本机已登记项目并在底部「添加项目」弹原生目录选择并登记；菜单旁「选择路径」按钮只挑目录不改项目清单；无选择器数据源时退化为手填绝对路径）、代理后端（内置 Pi 与本机可用 ACP Agent，不可用的禁选）、模型与思考档位（仅 Pi 显示；模型只列已配置凭证的提供方，未配置的过滤掉；默认项写「默认模型」/「默认」）、前置命令、复用上次会话 / 每 run 新建 worktree 开关、事件触发（不启用 / 新提交 / 文件变更 + 可选路径 / 命令失败 + 命令）、启用开关；保存失败就地给事实与重试。
- 操作：Run now、取消在跑的运行、删除任务（二次确认走 `ConfirmDialog`）；组标题旁有「导入 / 导出」按钮（导入选 `.json` 文件，整份校验；导出走主进程保存文本，导出文件可当模板）。
- 通知：运行新建的会话照常进入会话清单，轮次收尾沿用既有系统通知（完成 / 失败，走 `main/notify.ts` 与 `localNotifications` 过滤），点击通知打开该会话；没有会话的运行（启动前失败、`skipped_missed`）只记在运行历史里，不发通知。

## 9. 测试与自检

测试按本仓库实现写，不复制 Orca 的用例结构：

- **协议纯函数**：preset 生成与解析、cron/RRULE 子集校验与拒绝原因、`nextOccurrence`（跨天、跨周、DST、非法表达式）、结果确定性。
- **守卫对齐**：新增请求的 `gen:checks` 产物提交入库，`parity` 用例与 `mock:check` 通过。
- **服务端**：`automation-store` 迁移；`automation-service` 用假时钟与假启动器覆盖到期触发、容差窗口（超过 120s 记 `skipped_missed` 且只记一条）、单飞、并发上限 4、取消（pending / running）、保存时日程与非日程字段分流、删除时取消在跑运行、启动清理残留 `pending` / `running`、超时；`automation-launch` 用假 session-hub 覆盖建会话参数、工具隔离（`excludeTools`、跳过内置扩展、剔除注解破坏性工具）、完成 / 失败 / 取消（aborted）三种收尾与快照截断。
- **客户端**：`client-core` 归约/重取；`packages/ui` 组件测试覆盖列表、编辑器校验、运行历史与会话入口。
- **自检**：改 `packages/protocol` 跑 `mock:check` + `typecheck` + `test`；改界面跑 `typecheck` + `lint` + `test`。

## 10. 分期

- **A1**：协议（类型 + 日程纯函数 + 通道/动作/请求）、服务端存储与服务、破坏性工具剔除、Run now 与取消、运行历史与快照、设置页分节界面、通知、i18n、文档与测试。
- **A2**：已完成 precheck 命令（`shell-exec.ts` 单出口、`skipped_precheck`、存储 v2 迁移、编辑器字段）、同一任务复用上次会话（`reuseSession`、`openSession(..., { automation: true })`、存储 v3 迁移）、每 run 新建 worktree（`worktree`、`automation-worktree.ts`、存储 v4 迁移）、并发上限配置化（`getAutomationSettings` / `saveAutomationSettings`、`automation_meta`、存储 v5 迁移）、导入导出（`automation-transfer.ts`、`exportAutomations` / `importAutomations`，导出文件即模板）、本地事件触发（`automation-events.ts` 轮询、`git-commit` / `file-change` / `command-failed`、`trigger: "event"`、存储 v6 迁移）、多行复合日程（`\n` 并集求值与多时间点编辑）以及内置 `facet` MCP 自动化管理工具（交互会话完整读写、自动化会话自动接 `/mcp/readonly` 只读端点）。
