# 会话生命周期

会话按「活跃 / 已收起 / 已归档」分三级，层级由**事实派生**，事实与用户的显式意图落一份
会话记录。侧栏只呈现前两级——归档不在侧栏，收口到「设置 / 归档」。
本文件是这个模型的设计真值：术语拆分、会话记录与扫描的分工、判定公式与护栏、
显式命令的副作用、侧栏信息架构，以及改动边界。

## 1. 范围与四条原则

问题：主机长期使用后会话总量会进入百条到千条量级，侧栏平铺即无上限（当前 `buildInbox` 只分
active 与 settled 两桶，且 active 无截断）。本设计把**侧栏组织**、**层级判定**与**历史索引**统一
收口，遵循四条原则：

1. **会话文件是内容真值**。JSONL 与 `.pix-tree` 伴生目录始终留在 `{agentDir}/sessions/` 原路径，
   归档不触发物理搬迁：`parentSession` 是绝对路径，搬迁会断链，也会让外部 CLI 与会话目录结构对不上。
2. **事实与意图分开落盘，层级不落成列**。事件产生的事实（名字、首条消息、最后活动时刻）与用户产生的
   意图（归档、置顶、收起、已读水位）各字段独立，同存一份会话记录（见 §4）；层级由意图现算，只有三种
   取值，没有「状态列」需要维护（§5）。判断一条字段该不该落盘的标准是**能否被便宜且正确地重建**，
   而不是「是不是用户操作」——`name` 属于不能（§4.2）。
3. **档位只在意图变化时变，时间只进扫描**。没有任何「按时间自动降级」：收起只能由用户手动触发，
   超期只做一件事——把**已收起**会话写进归档（§5.1）。因此端侧不做时间推导，协议不带到期时刻，
   端也不需要有定时器；唯一的时间驱动在主机侧，一天一次的幂等扫描。
4. **目录即归属**。Facet 跑在独立 `FACET_AGENT_DIR` 下（`runtime.ts` 的 `sessionsDir` 可注入），
   只管理自有 sessions 根目录内的会话，与外部 CLI 的会话天然隔离：归档不会被命令行 resume 推翻。

### 1.1 关于一个会话的数据分五类

后面通篇在用的「事实」「意图」「层级」都是这五类里的具体几类，先把边界定下来：

| 类别 | 例子 | 真值在哪 | 谁产生 | 失去后 |
| --- | --- | --- | --- | --- |
| **内容事实** | 消息、条目树（`id` / `parentId`）、`session_info`、compaction、工具结果 | `{agentDir}/sessions/` 的 JSONL | 会话内容本身 | 会话即消失；这是唯一不可替代的一份 |
| **会话元数据**（事实） | `name`、`first_message`、`last_activity_at`、`created`、`cwd`、`path`、`parent_session_path` | `session.db` 事件组（§4.1） | 事件：新建、`session_info_changed`、首条 user 条目落盘、条目提交、每轮收尾 | 可重建，但代价是一次全盘扫描且启发式读法会错（§4.2），所以选择写入期记下 |
| **用户意图** | `pinned_at`、`settled_override`、`settled_at`、`archived_at`、`seen_at` | `session.db` 用户组（§4.1） | 人：置顶、收起、展开、归档、解档、看过一眼 | 永久丢失，世界其他地方没有任何副本 |
| **层级** | `active` / `settled` / `archived` | **不落盘**，主机推送时算（§5.4） | 公式：`deriveTier(意图, 事实, holds, now)` | 无影响，随时重算：它本来就没有自己的真值 |
| **运行态** | `activity`（推理中/跑工具）、`pending_input`、`turn_outcome`、队列 | `session-hub` 进程内存 | 当前进程 | 无需保留：进程退出后那个会话本来也没在跑 |

判别一条字段属于哪一类，只问两句：

1. **它是算出来的吗？** 是 → 不入库（层级、未读计数、项目分组）。
2. **不是算出来的，那是谁产生的？** 事件→会话元数据；人→用户意图；只是「此刻如此」→运行态。

两条红线由此而来：**层级不进 `SessionSummary`**（否则主机要为时间窗负责推送）、**运行态不进 `session.db`**
（否则每次重启都会拄着一堆「运行中」的幽灵会话）。

## 2. 术语拆分

`settle` 一词现在有三个互不相干的含义，是落地任何生命周期状态机之前必须先拆的债：

| 现名 | 真实语义 | 新名 | 位置 |
| --- | --- | --- | --- |
| `SessionStatus.settle` | **一轮**的收尾（`at` / `outcome` / `message`），新一轮开始即清空 | `turnOutcome` | `packages/protocol/src/session.ts` |
| `chat/settled` 动作 | 会话**不会再自动继续**，是本轮终局的唯一信号 | `chat/turnFinished` | `packages/protocol/src/action.ts` |
| 桌面端 `facet.inbox.settled` | 用户手动收起，与「归档」混用 | 拆成 `settled` 与 `archived` | `apps/desktop/src/renderer/src/inbox-store.ts` |

三处必须同一次改完：`chat/settled` 有 11 个引用点（含 `client-core` 归约、`action-projector` 与
`tools/mock-server`），只改其中一处会让「settle」继续同时指两种东西。

## 3. 三级语义

不引入 `Snoozed` 级别：facet 没有「后台继续跑但先藏起来」的独立诉求。只有两种写入会把会话移出
活跃区，都是显式的——收起由用户手动触发，归档由用户手动触发或由扫描在「已收起且超期」时写入。

| 级别 | 语义 | 侧栏呈现 | 默认搜索可见 | 接收新消息 | 内存驻留 |
| --- | --- | --- | --- | --- | --- |
| **Active** | 默认状态：用户没表过态的会话都在这里，无论放了多久 | 虚拟化卡片，默认展开 | 可见 | 允许 | 按需装载（既有 LRU 驱逐） |
| **Settled** | 用户手动收起的：阶段性放进折叠区 | 紧凑单行折叠区，分页 | 可见 | 允许，发消息即自动复活回 Active | 空闲可驱逐 |
| **Archived** | 手动归档，或已收起超过保留期被扫描归档 | 不在侧栏，收口到「设置 / 归档」 | 不可见 | **拒绝**，须显式解档 | 归档时立即驱逐 |

`Settled` 与 `Archived` 的差别不只是藏得深一点：前者仍可搜索、新消息即复活；后者是主机侧只读冻结，
写入一律被拒。两者行为不同，不能合并成一个「隐藏」标志。

**ACP 会话一样有三档**：事件组（名字、目录、时刻、首条消息）已经由 `acp-sessions.json` 持有，
记录表只为它存用户意图，行是懒建的（`SessionStore.ensureLocator`，`id` 与 `path` 都是定位符）。
对账会跳过 ACP 行（定位符不对应磁盘文件），删除会话时连意图行一起删。

## 4. 落盘：一个会话一行记录

内容真值留在 JSONL，不等于展示字段也要从文件里读。判断一条字段该不该落盘只有一条标准：
**它能否被便宜且正确地重建**。

`name` 属于不能。pi 把名字写成**追加的 `session_info` 条目**（`session-manager.ts` 的
`appendSessionInfo`），位置由改名时机决定：首轮结束自动命名时可能落在第 600 KB，也可能落在第
17 MB。facet 为了不整份读会话，只能读头 256 KB + 尾 64 KB —— 便宜的读法会错，正确的读法贵 9 倍
（§4.2 实测）。而名字产生的瞬间就在主机手里（`session_info_changed` 事件或 `renameSession` RPC），
把它落盘不是「缓存一份派生量」，是不要把已知事实丢掉再去反推。自动命名本身也在主机侧
（`apps/server/src/session-auto-name.ts`）：普通新会话首轮结束后用首条用户消息生成名字并走
`renameSession` 写回，配置沿用 `<agentDir>/session-names.json`；分叉会话不自动命名，直接命名为
`<父会话名>-fork`。

于是落盘的是**会话记录**：一个会话一行，事件产生的元数据与用户产生的意图在同一行，每个字段标明
产生者。层级仍然不落成列：它由「有没有归档时刻」「有没有收起标记」现算，两种意图本身就是事实，
不必再存一个会与它们不一致的结论（§5）。

### 4.1 `{agentDir}/session.db`（不可丢弃，SQLite）

一个会话一行，键用 `session_id`：

```sql
CREATE TABLE session (
  id                  TEXT PRIMARY KEY,         -- session_id；改名只改文件内容，id 与文件名不变
  path                TEXT NOT NULL,            -- 会话文件绝对路径
  cwd                 TEXT NOT NULL,            -- 工作目录，项目归属与 scratch 判定的依据
  created             INTEGER NOT NULL,         -- 创建时刻，Unix 毫秒
  name                TEXT,                     -- 展示名；NULL 表示无自定义名
  first_message       TEXT NOT NULL DEFAULT '', -- 首条 user 消息的展示文本
  last_activity_at    INTEGER,                  -- 最后一条内容的时间戳，不是文件 mtime
  parent_session_path TEXT,                     -- fork 来源，根会话为 NULL
  size                INTEGER,                  -- 校正令牌：上次由本机确认过的文件字节数
  mtime_ms            INTEGER,                  -- 校正令牌：同上，文件写入时间
  pinned_at           INTEGER,
  settled_override    TEXT,                     -- 'settled' | 'active' | NULL
  settled_at          INTEGER,
  archived_at         INTEGER,
  seen_at             INTEGER NOT NULL DEFAULT 0,
  project_path        TEXT,                     -- 所属主项目路径（新建会话或关联 worktree 时写入，永不被事件或迁移覆盖）
  automation_id       TEXT                      -- 拥有它的自动化任务标识；非空即不进侧栏清单与推送
);
CREATE INDEX session_activity ON session(last_activity_at DESC);
CREATE INDEX session_archived ON session(archived_at) WHERE archived_at IS NOT NULL;

CREATE TABLE project (
  path         TEXT PRIMARY KEY,              -- 目录绝对路径（经服务端 realpath 归一化）
  name         TEXT,                          -- 自定义展示名；NULL 时界面取末段目录名
  created_at   INTEGER NOT NULL,              -- 首次登记时刻，Unix 毫秒
  last_used_at INTEGER NOT NULL               -- 最近使用时刻，倒序决定列表排序
);
CREATE INDEX project_last_used ON project(last_used_at DESC);

CREATE TABLE worktree (
  id             TEXT PRIMARY KEY,            -- UUID；与 path 脱耦，同名重建不覆盖历史软删记录
  project_path   TEXT NOT NULL,               -- 所属主仓库根路径（realpath 归一化）
  path           TEXT NOT NULL,               -- worktree 目录绝对路径
  base_ref       TEXT NOT NULL,               -- 切出时的基准分支或提交引用
  base_commit    TEXT NOT NULL,               -- 切出那一刻的 HEAD SHA
  created_branch TEXT,                        -- 托管创建时若建过分支则记之；游离 HEAD 创建时为 NULL
  managed        INTEGER NOT NULL DEFAULT 1,  -- 1 = {FACET_HOME}/worktrees 托管目录，0 = 外置已有 worktree
  created_at     INTEGER NOT NULL,            -- 创建时刻，Unix 毫秒
  last_used_at   INTEGER NOT NULL,            -- 最近新建会话或复用时刻，Unix 毫秒
  removed_at     INTEGER                      -- 软删除时间戳；非空表示目录已清理
);
CREATE UNIQUE INDEX worktree_active_path ON worktree(path) WHERE removed_at IS NULL;
CREATE INDEX worktree_project ON worktree(project_path, last_used_at DESC);
PRAGMA user_version = 4;
```

v3 升级到 v4 时在 `session` 表上新增 `automation_id` 列：自动化任务建出或复用的会话由 `session-hub` 在创建/打开时把归属写进会话行（尚无事件行的 ACP/新建会话先建行），`listSessions`、清单推送与状态推送都只读这一列；删除自动化任务时按 `automation_id` 清空归属（置 NULL）并把会话重新推回普通清单，旧库启动时按 `automation_runs.session_file` 回填缺失归属（只补无归属的行，已有归属不被覆盖，运行历史裁剪不影响归属）。

`project` 表与 `session` 表并存、互相解耦：v1 升级到 v2 时从现有非归档、非 `scratch` 会话目录一次性回填；之后仅由显式添加、改名、移除与 `createSession` 维护，某项目下会话全部归档或删除不会移除该项目，显式移除的项目也不会被历史扫描复活。

v2 升级到 v3 时新增 `worktree` 表与 `session.project_path` 列，并支持 Git worktree 全生命周期：

- **两级扁平托管目录**：新建 worktree 默认落在 `{FACET_HOME}/worktrees/<repo-slug>-<hash8>/<sanitized-ref>`（可通过环境变量 `FACET_WORKTREE_DIR` 覆盖），所有斜杠与不安全字符统一转义为 `-`，避免嵌套目录破坏扫描与清理。
- **游离 HEAD 与延迟创建**：引导页选中 `Work in a New Worktree` 时不立刻建目录，只在发送首条消息触发 `createSession` 时以 `git worktree add --detach` 切出工作区，零自动临时分支残留；建区失败时保留全部草稿文本、引用与图片。
- **主项目关联与软删引用计数**：在托管或外置 worktree 建会话时，会话自身仍记录真实工作目录 `cwd`，但 `project_path` 固定写所属主项目根路径，使侧栏分组与别名跨分支统一且不重复登记顶级项目；清理 worktree 时硬拦截运行中会话、对未提交改动返回 `worktree_dirty` 并走软删除（保留基线 `base_ref` / `base_commit`）。
- **目录缺失只读降级**：worktree 或项目目录在磁盘上被删除后，`SessionSnapshot.cwdExists = false` 与 `workspace/missing` 通知面板和监听停探测，历史对话仍可完整阅读。

**容器合并，语义分开**。两组字段的产生者不同，实现规则也不同：

| 字段组 | 产生者 | 何时写 | 丢了怎样 |
| --- | --- | --- | --- |
| `path` `cwd` `created` `name` `first_message` `last_activity_at` `parent_session_path` `size` `mtime_ms` | **事件**：新建、`session_info_changed`、首条 user 条目落盘、条目提交、每轮收尾、flush 前 `stat` | 事件发生即写 | 一次迁移扫可重建（§4.4） |
| `pinned_at` `settled_override` `settled_at` `archived_at` `seen_at` `project_path` | **用户操作**：置顶、收起、展开、归档、解档、切换会话、建会话绑定主项目 | 命令完成即写（`EVENT_COLUMNS` 不覆盖） | 就是数据丢失 |
| `automation_id` | **自动化任务归属**：任务创建/复用会话时登记，删除任务时置空 | 创建/打开会话即写，命令完成即写 | 可由 `automation_runs.session_file` 回填 |

沿用几条不变的约定：`settled_override` 只有 `NULL` 与 `'settled'` 两种取值（没有「永不自动收起」
的那种取值——既然没有自动收起，它就没有对手）；`seen_at` 必须落盘（只活在 `session-hub` 行内的话
重启即丢，未读角标会恰好在最该生效时失效）；**键用 `session_id`**（用绝对路径做键会在 `FACET_AGENT_DIR` 变化或
目录迁移时整表失效）。SQL 列名用 snake_case，协议与 RPC 上的同名字段用 camelCase
（`last_activity_at` ↔ `lastActivityAt`），两层映射只写在一处。

`name` 与 `first_message` 互不清空：没有名字时标题用 `first_message`，显式清空名字
（`setSessionName("")`）后要能退回它，两个字段各自独立存。

### 4.2 为什么名字不能靠扫（实测）

本机四个会话目录（`~/.pi/agent`、`~/.pi/agent-dev`、`~/.facet/pi`、`~/.facet-dev/pi`），
673 个会话文件 / 1907 MB：

| 操作 | 耗时 |
| :--- | ---: |
| `stat` 全部文件 | 2 ms |
| 窗口读摘要（头 256 KB + 尾 64 KB + 首条消息） | 421 ms |
| 整份扫一遍名字 | **3990 ms** |

窗口读是现有实现的做法，它读不到落在两段窗口之间的名字。按当前代码统计同一批文件：

| 分类 | 数量 | 侧栏结果 |
| --- | ---: | --- |
| 名字确定（文件 ≤ 320 KB 整份读，或尾部窗口命中） | 376 | 正确 |
| 头命中但可能不是最后一条（`name_complete = false`） | 36 | 可能显示旧名字，需整份复核 |
| 名字在死区（偏移 > 256 KB 且距末尾 > 64 KB） | **47** | 显示首条消息，下一次推送又可能变回名字 |
| 没有任何 `session_info` | 214 | 显示首条消息（本就没名字，符合预期） |

四类合计 673，与文件总数一致。

`~/.facet/pi/sessions`（facet 自己的目录）里 10 条会话有 7 条当前显示成首条消息，其中 5 条的
文件里其实有名字。结论：**便宜的读法错、正确的读法慢 9 倍**（421 ms vs 3990 ms），中间没有第三种
读法——名字是追加写的产物，位置不可预测。

### 4.3 为什么是 SQLite 而不是 JSON

字段多不构成理由。三条实际判据把它推向 SQLite：

1. **多实例写同一份状态**：桌面端没有单实例锁（`apps/` 内无 `requestSingleInstanceLock`），两个
   facet 窗口可以共用同一个 `FACET_AGENT_DIR`。JSON 的整份重写会互相覆盖，被覆盖的正是 `seen_at`
   与 `pinned_at` 这类**用户意图**。SQLite 用 WAL + `busy_timeout` 天然串行化。
2. **跨行事务**：批量标记已读、归档（写 `archived_at` + 清 `pinned_at` + 驱逐 hub 行）、迁移补行后的
   整表校验，都是同一事务里的多行变更；JSON 只能靠「重写全文」假装。
3. **归档页要分页**：`scope: "archived"` 直接落到 SQL 分页与索引，不必把整表搬进内存再过滤。

代价可控：`node:sqlite` 是 Node 内置（本机 Node 26 自带 SQLite 3.54.1），零依赖、无原生编译，
esbuild 打包无感；迁移用 `PRAGMA user_version`。**数据目录契约随之变化**：`session.db` 与
`session.db-wal`、`session.db-shm` 必须成套备份，README 的数据目录一节要写明，打包与 `.gitignore`
清单同步。

`acp-sessions.json` 保持 JSON：它只存启用过的 ACP 会话这类低频条目，不值得为它换存储。

### 4.4 写入、矫正与回收

- **写入**：事件组随事件写、用户组随命令写。事件组经 200 ms 合并写（与 `SessionIndex` 的
  300 ms 时间片同思路），避免流式输出期间每帧一次事务；用户组命令完成即落盘。落盘串行排队，关闭时
  等最后一排写完再关句柄。
- **矫正方向不对称**：`(size, mtime_ms)` 与记录不符（外部 CLI 打开过同一目录，或 `rsync`、脚本动过
  文件）→ 只重算事件组字段，**永不写用户组字段**。行缺失（升级后首次见到该会话）→ 迁移扫补事件组，
  用户组按「无意图」初始化。
- **回收**：`readdir` 对账一次会话目录，两个作用域一起看。未归档的行文件已不在时——用户组全空则
  `DELETE`，否则保留并清 `path` / `size` / `mtime_ms`（文件可能只是暂时不在，意图留着才能接回去）。
  **归档的行一律 `DELETE`**：文件已经不在，既没有可解档的对象也没有可删的字节，留着只会在归档页
  里留一条点了就失败的条目。
- **损坏**：打开失败时把库文件改名留档（`session.db.broken-<ts>`），以空表启动、扫描重建事件组，
  用户组如实丢失并记一条日志。

### 4.5 扫描只剩迁移与校正

侧栏常态路径上不再有会话文件扫描：读一次记录表（几百行）、`readdir` 一次会话目录就是全部 I/O。
`session-scan.ts` 降级为**迁移工具**，只在两处被调用：升级后补行、事件组被外部写者改坏时校正。
`name_complete`、`NAME_HEAD_BYTES`、`NAME_TAIL_BYTES` 这套窗口启发式随之删除。

外部 ACP 会话不进这张表，继续读 `{agentDir}/acp-sessions.json`
（`packages/agent/src/acp/acp-session-index.ts`，`path` 是 `acp://<agentId>/<externalSessionId>`
locator，没有 JSONL 文件）。侧栏需要的是「两类来源合成一份列表」，不是「两类来源合成一张表」。

## 5. 判定

### 5.1 保留期：已收起多少天后归档

`FacetSettings.session.retentionDays`，默认 **7 天**，范围 **1 至 90 天**（读写两侧都按
`SESSION_RETENTION_DAYS` 夹紧）。它的口径是**已收起的会话放多少天后自动归档**，与活跃区无关：
活跃的会话放多久都还是活跃，不会被时间动一下。不耦合任何磁盘清理动作（磁盘清理是另一个数，
见 §12 Q2）。

超期归档的口径：

- 起算点是 `settled_at`（缺失时退回 `last_activity_at`，再退回 `created`）——「放了你一边之后
  多久没动」，不是「最后一次对话有多久」；
- 只扫 `settled_override = 'settled'` 且未归档、未置顶的行；
- 写下去的东西与手动归档完全一样（`archived_at = now`，同时清掉置顶与收起标记），见 §7.1。

### 5.2 判定顺序

三条，顺序固定：

1. `archivedAt != null` → **Archived**（压过一切，包括残留的收起标记）
2. `settledOverride === "settled"` → **Settled**
3. 其余 → **Active**

没有第 4 条时间分支，也没有护栏。原先那套「运行中 / 待答 / 未读 / 当前聚焦不许沉下去」的规则
（H1–H6）随自动收起一起退场：既然只有用户能把会话移出活跃区，就不存在「机器把它挪走、再用事实
把它拽回来」这种冲突。收起命令本身仍然拒绝运行中的会话（§7.1）——那不是护栏，是命令的前置条件。

### 5.3 公式（唯一实现：`apps/server/src/session-tier.ts`）

```ts
function deriveTier(facts: {
  archivedAt: number | undefined;
  settledOverride: "settled" | undefined;
  settledAt: number | undefined;
  lastActivityAt: number | undefined;
}): { tier: "archived" | "settled" | "active"; since: number | null } {
  if (facts.archivedAt !== undefined) return { tier: "archived", since: facts.archivedAt };
  if (facts.settledOverride === "settled") {
    return { tier: "settled", since: facts.settledAt ?? facts.lastActivityAt ?? null };
  }
  return { tier: "active", since: null };
}
```

`since` 是进入当前这一档的时刻：收起区按它排序并显示相对时间，归档页按它排序；活跃区给空。

### 5.4 端侧不算，只渲染

**决定**：层级由主机算，协议带 `SessionTierInfo { tier, since }`，端直接按 `tier` 分桶。

原因：档位的唯一变化来源是意图写入，而意图写入本来就伴随一次推送（命令完成 → `touchSession`），
端侧没有任何「等到某个时刻自己变」的义务。于是 `expiresAt`、端侧翻档与聚焦并入一起消失：

- 协议不再带到期时刻，少一个需要两端保持一致的语义；
- 端侧没有按时间推导的代码，也没有定时器；
- 关闭窗口若干天再打开时，重连会重拉一次清单，主机按当时的意图算，结果天然正确。

### 5.5 与时间和扫描的关系

时间只影响一件事：扫描是否把某条已收起的会话写进归档。因此**改保留天数不需要重排现有档位**——
它只改变「下一次扫描会命中谁」，而保存设置后主机立刻跑一次扫描，所以用户改完即见效（§6）。

改大保留期不会把已经归档的会话拉回来：归档是显式意图，只有解档能撤销它。

### 5.6 排序

- **Active**：置顶优先（置顶组内按最近活动倒序），其余按最后活动时刻倒序。置顶的卡片带一枚钉图标。
- **Settled**：按 `since` 倒序（即收起时刻倒序），最近收起的在上。
- **Archived**：按 `archived_at DESC`。

## 6. 触发点

只有一处时间驱动，其余全是事件：

| 触发点 | 形态 | 覆盖什么 |
| --- | --- | --- |
| 会话文件变化 | `SessionIndex.note()`，250ms 监听 + 300ms 时间片 | 消息写入、收尾；顺带写事件组字段；档位为归档时推 `sessions/removed` |
| 会话清单订阅 | 端连上、切主机，带 `since` 续订 | 断线期间的变化按回放补齐，缺口用 `resync` 重拉 |
| ACP 索引变化 | ACP 会话自己的索引写入 | 名字、目录、首条消息仍以索引为准；档位仍看记录表里的意图 |
| `listSessions` / `scope` 查询 | 端主动拉取 | 侧栏刷新；归档页切到该分区时才拉 `archived` |
| 显式生命周期命令完成 | `touchSession` → 推一份清单 | 收起、展开、归档、解档 |
| 主机启动加载记录表 | 读一次全表（几百行） | 冷启动不扫会话文件 |
| 迁移补行扫描 | 升级后跑一次，可续跑 | 给缺失行补事件组，之后不进常态路径 |
| **超期归档扫描** | 启动 + 每 24 小时 + 改保留天数后立刻 | 把「已收起且超期」的会话写进归档 |

超期归档是唯一的后台定时器，与「不引入后台 sweep」不冲突的地方在于**它写什么**：它写的是一条
用户可见的意图（`archived_at`），不是可以随时重建的显示结论。漏跑一次只是晚一天归档，不会算错，
所以扫描是幂等的、不需要补齐逻辑（`apps/server/src/session-sweep.ts`）。

层级**不进** `SessionSummary`（它是文件事实），而是清单条目的第三个字段 `tier`：`listSessions`、
`sessions/changed` 与 `sessions/status` 三条路都带它。

## 7. 显式命令与副作用

### 7.1 命令

| 命令 | 覆盖项变更 | 前置条件与副作用 |
| --- | --- | --- |
| `pinSession(id, pinned)` | 写/清 `pinnedAt` | 置顶的收起会话不会被扫描归档；对已归档会话置顶返回 `session_archived`。菜单项按当前状态显示「置顶」或「取消置顶」 |
| `settleSession(id)` | `settledOverride = "settled"`、`settledAt = now`（**不动置顶**） | 运行中（`holdsOf`）拒绝，先停下再收起；已归档拒绝。置顶与收起不冲突——置顶是「我还要用它」，收起是「先挪到折叠区」，收起时清掉置顶会让扫描的置顶豁免静默失效 |
| `unsettleSession(id)` | 清 `settledOverride` 与 `settledAt` | 回到活跃区；已归档拒绝（先解档）。两列一起清，只清一列会让对账仍把这行当「用户表过态」
| `archiveSession(id)` | `archivedAt = now`、清 `pinnedAt` 与收起标记 | 运行中拒绝；立即从 `session-hub` 驱逐 |
| `unarchiveSession(id)` | 清 `archivedAt` | 回到活跃区（归档时已经把收起标记清掉了） |
| `SessionSweep.run()`（非 RPC） | 与 `archiveSession` 同一份副作用 | 见 §5.1；`apps/server/src/session-archive.ts` 是两者共用的唯一实现 |

「永不自动收起」这条命令不需要了：没有自动收起，它就是默认状态。

### 7.2 新消息自动复活

用户向收起区的会话发消息，不需要先调命令：主机在首条 user 消息落盘时同步清掉该会话的
`settledOverride`（ACP 会话按其定位符那一行改），界面无缝回到活跃区。所以输入框上方不需要放
「展开」按钮——发出去就回来了。归档的不在此列——归档写入被拒（§7.3），要先解档。

### 7.3 归档写入拦截

归档不是纯 UI 隐藏，是主机侧只读冻结。写入路径必须**收口在一个入口**，否则漏一条就绕过护栏：

| 路径 | 落点 |
| --- | --- |
| 发送消息、排队、插话、撤回、压缩、改配置 | 网关派发 → `chatHandlers` → `SessionHub.withSession()`（所有串行写入的执行壳） |
| 扩展发起的提示、子代理回填、定时任务 | 主机内部同样经过 `withSession()` |
| 分支回退 | `SessionHub.revertTo()` |
| 打开与分叉（`openSession` / `forkSession`） | 会话装载入口；归档之后装载也没有意义，一并拒绝 |

命中后返回结构化错误码 `session_archived`，不拉起底层 Agent 进程，也不向 JSONL 追加任何内容。

实现只有一处：`SessionHub.assertWritable()`，挂在 `openSession`（装载之后唯一的去处就是往里写）、
`forkSession`（要复制源会话历史）、`withSession`（所有串行写入的执行壳）与 `revertTo`（挪分支指针）
四个入口上。归档的会话因此连装载都拿不到——它只该被读，而读走的是记录表与归档页，不经过会话。

改档位与改排序的命令（收起、展开、置顶）在 `requireRecord` 之后统一过 `requireNotArchived()`：它们
改的是显示结论或排序，冻结的会话不该被这类命令改写。解档、删除与改名不受这条限制——前两个是出口，
改名只描述会话自身。

## 8. 侧栏信息架构

侧栏只有两级：活跃卡片区与收起区。第三级（归档）是主机侧的冻结状态，不进侧栏，见本节最后一条。

- **Active**：沿用现有虚拟化卡片，默认展开。
- **Settled**：紧凑单行、默认折叠；首屏露 **10 条**，底部计数入口每次追加 **25 条**。每行两个动作：
  **归档**（冻结并移出侧栏）与**展开**（回到活跃区）。折叠态与已展开页数只存端本地，不落主机
  （它是视口偏好，不是会话事实）。
- **Archived**：不进侧栏，收口到「设置 / 归档」（`SettingsSection` 的 `archived` 分区）：一行一条，
  提供**恢复**（`unarchiveSession`）与显式物理删除（`deleteSession`，真正删 JSONL 与 `.pix-tree`）；
  归档入口在会话右键菜单。保留天数（§5.1）也放在这一页顶部：它决定已收起的会话多久落到这里。
- **ACP 会话按意图分档**：`workspace` 里排除已归档的，`archived` 里只列已归档的；摘要来自
  `acp-sessions.json`，意图来自记录表，两处合起来才是一条完整条目。
- **归档按需拿，不推**：`listSessions` 的 `scope: "workspace" | "archived"` 默认
  `workspace`（过滤 `archivedAt IS NULL`）。侧栏与默认搜索只吃 `workspace`；归档页在切到该分区时
  单独拉 `archived`（按 `archived_at DESC`）。**推送也不带归档**：清单通道上归档的那一条按
  `sessions/removed` 发——从侧栏的视角它就是不在了；解档时再推一条 `sessions/changed` 让它回来。搜索本身是端侧的纯函数
  （`packages/ui/src/chat/inbox-search.ts`），数据里没有归档条目就自然不会搜到。
- **视觉规范**：层级差异由容器形态（卡片 / 单行 / 设置页列表）与状态点传达，条目不输出「执行中」
  「已完成」「失败」之类状态文字（`docs/visual-system.md`）。

## 9. 迁移

1. **桌面端既有归档记录**（已下线）：`facet.inbox.settled` 曾是 `endpoint::file → settledAt` 的
   本地映射。收起改由主机记录后这张表不再读写，桌面端也不再导入它——旧的手动收起会表现为「那些
   会话回到活跃区」，这是可接受的降级，比留一份会失真的第二真值好。
2. **既有会话的事件组**：升级后跑一次迁移扫给每个会话文件补一行。按 §4.2 的口径，673 个文件 /
   1907 MB 整份扫一遍约 4 秒，因此按批节流（一次若干个文件）、后台推进，不阻塞侧栏首次渲染。
   尚未补到行的会话暂由现行窗口读兜底——这是迁移期唯一保留该代码路径的理由，补行全部完成后
   随 §4.5 一并删除；补到一行就推一行，用户看到的是标题由首条消息逐步变成名字，而不是来回切换。
   `last_activity_at` 取不到时退化 mtime。不写回会话文件，也不改它的 mtime。
3. **旧 `~/.pi/agent` 目录不参与**：归属原则见 §1 原则 4，无需迁移。

## 10. 改动边界

依赖方向保持 `protocol ← agent / client-core / transport ← ui ← apps` 单向。

| 模块 | 改动 | 清理项 |
| --- | --- | --- |
| `packages/protocol` | 三处术语拆分（§2）；`SessionTier` / `SessionTierInfo`（`tier` + `since`）进清单条目与两条清单动作；6 条生命周期 RPC 与 `session_archived` 错误码；`FacetSettings` 增 `session.retentionDays` 与 `SESSION_RETENTION_DAYS` 范围 | 旧 `settle` 字段、旧 `chat/settled` 动作名 |
| `packages/agent` | `session-scan` 降级为迁移工具（整份扫补事件组），删掉 `name_complete` 与窗口常量；`SessionCatalog` 只剩单文件摘要 | 窗口读取的启发式、`nameComplete` 标志、`listSessions` / `fillSessionNames` |
| `apps/server` | 新增 `session-store.ts`（`session.db` 建表 + `user_version` 迁移 + 仓储读写）、`session-tier.ts`（`deriveTier` + `SessionTiers`）、`session-sweep.ts`（超期归档扫描）与 `session-archive.ts`（归档的唯一副作用）；写入期记录事件组；清单与两条推送都带层级；RPC 处理器与 `session-hub.send()` 挂归档护栏；归档驱逐、新消息复活、`markSessionsSeen` 落盘；迁移补行任务 | 档位不落列、端侧不推导；扫描只写 `archived_at`；会话状态只此一张表，不再有第二份索引 |
| `packages/client-core` | 补协议字段与 `scope` 参数，归约活跃 / 收起两区 | — |
| `packages/ui` | `inbox-model.ts` 按职责拆成模型 / 徽标 / 搜索三份；活跃卡片区 + 收起单行分页区（10 / +25）+ 归档分区 | 退役时间分组模型、项目过滤器与端侧翻档；`sidebar-model.ts` 只留 `baseName` / `isScratchCwd` / `shortTime` / `sessionTitle` 这些共用 helper |
| `apps/desktop` | 消费主机侧状态，下线本地归档表 | `inbox-store.ts` 的 `facet.inbox.settled` 读写（离线快照保留） |
| `tools/mock-server` | 补 6 条 RPC 与 `scope` 参数 | — |
| 文档与文案 | `docs/architecture.md` 增「会话生命周期」小节；`docs/protocol-rpc.md` 补方法与错误码；`docs/testing.md` 补判定与命令的自检口径；README 数据目录补 `session.db`（含 `-wal` / `-shm` 的成套备份纪律）；设置页与归档页的文案走 `packages/i18n`（先 `en` 后 `zh-CN`） | — |

**只有一张表**：会话记录（事实 + 意图）落在 `session.db`，ACP 会话留在 `acp-sessions.json`，两处都是
各自来源的元数据真值，侧栏只是把它们合成一份列表。不再引入第三份索引，也不在常态路径上扫描
会话文件（依据见 §4.2、§4.4）。

## 11. 分步计划

| 步 | 内容 | 可验证结果 |
| --- | --- | --- |
| M0 | 术语拆分（§2）+ `session.db`（建表、`user_version`、仓储）+ `markSessionsSeen` 落盘 + 迁移补行骨架 | 协议生成与 parity 通过；重启后未读水位不丢；补行任务可续跑 |
| M1 | 写入期记录事件组（`name` / `first_message` / `last_activity_at`），合成文件会话与 ACP 会话的列表 | 冷启动只读记录表（≤ 20 ms）；死区会话标题始终正确、不再在名字与首条消息之间切换；ACP 会话仍在列表里 |
| M2 | `deriveTier` + 清单带 `tier` / `since` + 侧栏两级渲染（活跃卡片 / 收起 10+25） | 收起与展开即时反映在侧栏；归档的不进侧栏 |
| M3 | 置顶 + 归档写入拦截（收起 / 展开 / 归档 / 解档、归档页与超期扫描已完成） | 归档后发消息被拒；解档后落在活跃区 |

## 12. 待决问题

1. ~~`deriveTier` 落在哪个包~~（已定，见 §5.4）：层级由主机算，随清单推 `tier` 与 `since`；
   `deriveTier` 只存在于 `apps/server/src/session-tier.ts`，端侧不做任何推导。
2. **磁盘清理是否要单独一档**：t3code 把「UI 收起」与「worktree 清理」拆成两个保留期。facet 现在没有
   worktree 概念，但会话文件本身迟早需要一个物理清理策略，是否需要独立设置待定。
3. ~~多端一致性~~（随 §5.4 消失）：层级不再由端推导，两台端看到的档位来自同一份主机结论，不存在
   时钟边界导致的分区不一致。
4. **分叉链**：父会话归档、子会话活跃是否要联动（t3code 有 lineage 规则）。facet 的 `parentSessionPath`
   目前只用于展示，暂不做联动。

## 13. 待验证与已量过的口径

1. **ACP 会话能否直接进列表**：拿一个 opencode / claude-code 会话跑 `listSessions`，确认 `path` 形态与
   `acp-sessions.json` 现有字段够不够渲染侧栏。这决定 §4.5 的合成是否要补字段。
2. **写入路径是否唯一**：在 `session-hub.send()` 记一行调试日志，依次跑「发消息 / 排队 / 插话 / 撤回 /
   压缩 / 扩展提问」，确认全部经过它。这决定 §7.3 的护栏要挂几处。
3. **扫描与整份读的差距（已量过）**：673 个会话 / 1907 MB 下 `stat` 全部文件 2 ms、窗口读摘要
   421 ms、整份扫名字 3990 ms。窗口读便宜但会漏（§4.2），整份读正确但比窗口读慢 9 倍——这正是
   名字必须落盘的量化依据。
