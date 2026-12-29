# 输入框的结构化引用

用户在界面里指向的东西——某段文件、右栏浏览器里的某个元素、截图上的标注、一段引文——要
以结构化形式到达模型，而不是先被界面压成一句自然语言。本文件是这个功能的**范围、数据模型、
编译规则与分步落地计划**；协议的那一份在 `docs/protocol-rpc.md`，代码在
`packages/protocol/src/context.ts`。

当前在 `poc/composer-context` 分支上做 POC，实现稳定后再合回 `main`。

## 1. 要解决的两件事

1. **模型分不清哪张图是哪张**。现在图片只走 `images: ImageBlock[]`，块里只有 `data` 与
   `mimeType`，文件名在渲染层就被丢掉了；一次发两张截图，模型只能按顺序猜。
2. **界面的指向没有结构**。终端/消息/文件片段引文、浏览器元素、标注框目前要么写成正文文字，
   要么根本到不了消息里；模型拿不到选择器、行号、标注框这些它真正需要的东西。

（补充界定：输入框里现有的 `@文件` 自动补全与工作区文件树拖拽继续保持内联 `@path` 胶囊；
本机「添加文件」或系统拖入的非图片文件直接生成 `FileRef` 引用芯片，保证输入区与消息行均有
独立芯片 UI；远程会话或 Web 端禁用添加文件按钮并静默忽略拖入的非图片文件。）

顺带确定一条必须彻底守住的边界：**投影成模型读的文本不进协议、不写进用户消息正文**。同一批引用
在有视觉/无视觉、预算多少、图片送没送到的情况下要投成不同结果，而且不能污染侧栏标题、对话气泡、
复制与斜杠/Skill 命令判定，所以协议与消息只留结构化 `refs` 本身，编译发生在每一次真正送给模型前。

## 2. 范围

| 做 | 不做（触发条件见 §8） |
| :--- | :--- |
| `ContextRef` 四种引用与入站守卫 | 内容寻址 blob 存储（跨端取图时才需要） |
| 图片块带 `id`/`name` 作为引用锚 | 给模型新的取图工具（按 id 读附件） |
| 原始正文与 `refs` 分离存储/传输，发模型前动态编译 `<facet_context>` | 文件级 `rev`/两侧 diff 索引（facet 只有 unified patch） |
| 文件与通用引用芯片 + 编辑区 `@` 偏移引擎 | 网页元素引用、Review 评论、终端引文、tool_call/skill 引用 |
| 运行中排队、中止退回与 `NewSessionView` 新建会话全程保留引用不丢 | 多端协同编辑同一条草稿 |

## 3. 数据模型

`packages/protocol/src/context.ts`，按 `kind` 单字段判别：

| kind | 字段 | 生产者 |
| :--- | :--- | :--- |
| `file` | `path`/`start?`/`end?`/`symbol?` | 文件芯片、工作区 `@` 与拖拽、带行段或符号的文件引用 |
| `file-comment` | `path`/`start?`/`end?`/`body` | 文件或 diff 上的评论 |
| `quote` | `id`/`source`/`ref?`/`label?`/`text`/`body?` | 消息、终端、文件、页面的摘录 |
| `note` | `origin`/`label`/`subject`/`href?`/`body?` | 主机、会话、以后的面板 |

两条不变量：

1. **单判别**：不做 `kind` + `target` 双判别。每种来源的字段差别大，扁平联合让守卫、投影与
   单测各自一段；代价是种类会多一点，而这个集合是加法增长的。
2. **不带进程内句柄**：没有 `live` 之类的字段，只保留可序列化、可跨进程与可重放的数据。

图片身份字段仍保留在 `ImageBlock` 上的可选 `id`/`name`：

```ts
export interface ImageBlock {
	type: "image";
	data: string;
	mimeType: string;
	/** 本次输入内的稳定标识，供输入框队列与回退还原配对 */
	id?: string;
	/** 文件名，只用于用户输入侧 */
	name?: string;
}
```

这两个字段**必须在发给模型 / 写入会话消息块之前剥掉**：pi 的 `ImageContent`（含队列与落盘的
`UserMessage`）与 ACP 的内容块都只认 `data` 与 `mimeType`，多带会被静默丢弃或被严格的提供方拒绝。

M0/M2 守卫约束：
- 入站 `quote.id`、`file.path`、`file-comment.path` 与 `ImageBlock.id`（若提供）拒绝空串；
- 校验 `mentions` 偏移为合法非负整数、升序不重叠且不越过 `text.length`。

## 4. 全链路共用同一形状（派遣、排队、回放、新会话）

原始正文与 `refs` 在以下路径上保持分离、同形流转：

| 位置 | 用途 |
| :--- | :--- |
| `action.ts` 的 `chat/turnStarted` | 正常发送（含 `NewSessionView` 首条消息 via `createSession` + `client.send`） |
| `action.ts` 的 `chat/queueReclaimed` | 中止时把未消费的排队内容（含原始 `text`、保留 `id`/`name` 的 `images` 与 `refs`）退回输入框 |
| `PromptOptions` / `QueuedMessageItem` / `session-hub.reclaimQueue` | 运行中 `followUp` 队列与 `steering` 镜像保留未编译原文与 `refs` |
| `UserMessage`（回放/实时展示可选元数据） | 让气泡展示结构化引用芯片、`revertTo`/`retryTurn` 原样恢复，而不混进 `content` 文本 |

**关键约束：编译不能发生在 `followUp` / `steer` 入队之前**。否则一旦中止回收或 `editFollowUp`，
拿回来的就只剩 `<facet_context>` XML 与失去 `id` 的图片；多条 `followUp` 合并时也会把多段信封
插进正文中间。排队队列必须全程保留原始 `{ text, images, refs }`，只在**真正把消息发给模型前**
编译一次，并在此时统一剥离发给提供方的 `ImageBlock.id`/`name`。

## 5. 运行时编译与真正分离的注入边界

### 5.1 边界与纯函数

纯函数原在 `apps/server/src/turn-context.ts`，为让 `PiAgent` 与 `AcpAgent` 在真正送模型那一刻
按当下能力动态编译而不反向依赖 `apps/server`，M2 将该纯函数与单测下沉到 `packages/agent/src/turn-context.ts`
（仅依赖 `@facet/protocol`，符合 `protocol ← agent ← server` 依赖方向）：

```ts
export interface TurnContextBudget {
	/** 整段信封的字符上限，超了按引用组整组丢弃 */
	maxChars: number;
	/** 一条引文的上限 */
	quoteChars: number;
	/** 一条评论的上限 */
	commentChars: number;
}

export interface CompileTurnInput {
	text: string;
	refs?: readonly ContextRef[];
	mentions?: readonly TextMention[];
	fileStats?: ReadonlyMap<string, FileLineMeta>;
	budget?: TurnContextBudget;
}

export interface CompiledTurn {
	/** 仅包含 <facet_context>...</facet_context> 与/或拼好后的模型文本 */
	text: string;
	/** 没能投影出去的条目数：不认识的种类与被预算丢弃的都算 */
	omitted: number;
}

export function compileTurnContext(input: CompileTurnInput): CompiledTurn;
```

### 5.2 分离注入：Pi 与 ACP 各自怎么把信封送给模型

用户写的 `text` 必须原样留在用户输入层，`<facet_context>` 只在发往 LLM 的边界动态合成：

1. **Pi 后端（`PiAgent` + 内置 `context` 钩子）**：
   - `session.prompt(rawText, { images: stripImageIdentity(images) })` 只收干净的用户正文与剥离
     标识的图片，因此 `/help`、`/skill:...`、prompt 模板与扩展拦截都按用户原文正常触发，
     `.jsonl` 的 `user` 消息正文与侧栏 `firstMessage` 始终干净，对话气泡不出现 XML；
   - 随该轮伴生的 `{ refs, imageIdentities }`（不含图片字节，仅 `{ id, name }` 对照表）挂入
     会话分支的 `custom` 条目（`appendCustomEntry("facet:context", { targetEntryId, refs, images })`）
     以及当轮未落盘前的内存映射；
   - 通过内置扩展的 `pi.on("context", ...)` 在**每次模型调用前**读取分支上关联的 `facet:context`，
     按当前模型能力与预算即时运行 `compileTurnContext`：只对送往模型的消息副本把 `<facet_context>`
     拼在对应 `user` 消息正文之前（正文为空时模型侧也能收到非空 `<facet_context>`），不改动会话文件；
   - `toMessage` / `toEntry` 在读取 `user` 条目时顺带把关联 `refs`（及还原图片 `id`/`name` 所需顺序表）
     投影到对外 `UserMessage` 元数据，支撑 UI 芯片展示与 `revertTo` / `retryTurn`。
2. **ACP 后端（`AcpAgent` + `acp-events`）**：
   - 外部 ACP 进程只认标准 `session/prompt` `ContentBlock[]`，没有 `context` 钩子，因此发给
     `connection.agent.request("session/prompt", ...)` 时通过 `compileTurnContext` 编入信封并调用
     `stripImageIdentity`；
   - 但 `AcpEventBuilder.recordUserTurn` 只记录原始 `rawText` 与 `refs` 到本地展示条目；当
     `session/load` 重放收到带 `<facet_context>...</facet_context>` 前缀的 `user_message_chunk` 时，
     在 `acp-events.ts` 解析剥除信封只保留正文，保证历史回放与侧栏摘要同样干净。

### 5.3 顺序：在模型输入里，信封在前、用户正文压轴

在模型最终收到的单条消息（或 `context` 副本）里，信封始终排在用户正文之前，四条理由：

1. **指令遵循**：Transformer 是单向因果注意力，后面能回看前面。材料放前、问题放后，模型在
   吐第一个生成 token 前紧贴着的是"要做什么"；长上下文下这条差别很明显（近因效应）。
2. **指代消解**：正文写"按上面的 review 和 img_1 改"时，信封在前意味着读到这句话时相关条目
   已经编码进 KV cache；反过来就是一堆悬空的后向指代。
3. **注入面**：信封里装的是页面 HTML、终端输出这类不可信数据，让它远离生成边界，由受信任的
   用户正文收尾。
4. **与截断无关**：预算在拼接之前按引用条目裁（先砍引文、HTML、旧图），用户正文不在预算内、
   永远保留，所以不需要靠物理位置去保它。

### 5.4 输出格式

下面是一次真实编译拼装后的模型输入示例：

```xml
<facet_context>
<file path="src/routes/login.tsx" start="40" end="58" lines="120" />
<file-comment path="src/routes/login.tsx" start="42" end="45">点击处理里缺少报错提示</file-comment>
<quote id="q_1" source="terminal" label="build">error TS2322: Type 'string' is not assignable to type 'number'</quote>
<quote-comment quote="q_1">这条是刚才构建留下的</quote-comment>
</facet_context>

这个提交按钮点了没反应，帮我看看为什么
```

主条目包括：`file`、`file-comment`、`quote`、`note`，
外加派生条目 `quote-comment`（引文的用户评论）。
引文与它的评论拆成两个条目，是因为引文原文不是用户写的：混进同一个文本节点后，模型分不开
哪句是谁说的。

四条硬规则补充（句内锚点与偏移绑定升级）：

1. **顺序固定**：信封在前、正文压轴（理由见 5.3）。
2. **结构化偏移与句内 `<facet-ref>`**：每条引用带有稳定 `id` 与 `placement?: "chip" | "inline"`；
   正文中插入的引用通过 `mentions?: TextMention[]`（UTF-16 码元偏移 `[start, end)` + `refId`）
   绑定，底层 `text` 存可读纯文本（不含 `@` 前缀）。送往模型时按偏移投出自闭合的
   `<facet-ref kind="..." id="..." path="..." />` 或 `<facet-ref kind="..." id="..." label="..." />`；
   信封标签仅在被正文 `<facet-ref>` 或派生 `quote-comment` 引用时输出 `id`；
   同路径的内联全文件与显式区间引用重叠时合并为单一区间条目并重绑锚点。
3. **内外区分转义**：信封属性折行并转义引号与尖括号（保留 URL 中的 `&`）；
   信封文本节点转义 `& < >`；
   信封外部的用户正文不做全量转义（保留 `a < b && c > d` 与 `Vec<u8>` 等代码），仅对字面协议前缀
   `<facet_context`、`</facet_context` 与 `<facet-ref` 的前导 `<` 做最小化中和。
4. **体积与二进制熔断**：`<file>` / `<file-comment>` 在发送边界异步探测行数，
   超过 `2 MiB` 或检测到二进制字节时跳过全扫并降级输出 `size="..."` / `binary="true"`。

### 5.5 不变量

- 不认识的 `kind` 跳过并计入 `omitted`，不整体失败（新种类是加法）；这个数字也进信封尾部当
  `<omitted entries="N" />`，模型因此知道有东西被丢（来源是协议扩展或预算）。
- 只有用户自己写的文字（`body`）与引文原文进文本节点；来源标识、文件路径、标签等一律进属性并被引号包住。
- **整组原子裁剪**：预算先按类别截断（`quoteChars`/`commentChars`），总长
  再不够时以**单条 `ContextRef` 为单元**（含派生行 `quote-comment`）从尾部
  整组丢弃，绝不把 `quote` 留下却把用户的 `quote-comment` 单独丢掉，也不在条目中间切断。
  截断的尾巴带 `…[truncated]`。

## 6. 输入区、文件引用与新会话

- **文件引用入口**：`@` 自动补全与工作区文件树拖拽生成绑定 `mentions` 的内联 `FileRef` 胶囊；
  桌面本地会话还支持加号菜单「添加文件」与 OS 拖拽/粘贴非图片文件生成顶部 `FileRef` 芯片
  （远程会话与 Web 端禁用添加文件并静默忽略拖入的非图片文件）。
- **无视觉模型与空白文本兜底**：`Composer` 的 `canAddImages`（`draftModel?.input.includes("image")`）
  置灰图片入口。
- **空正文发送**：只要有可见顶部引用芯片，哪怕用户未输入正文也没有附图，`Composer.canSend`、
  `useComposer.send` 与 `NewSessionView` 都允许发送（模型侧收到 `<facet_context>`，聊天行只展示引用芯片）。
- **新会话（`NewSessionView`）接通**：`NewSessionView` 不再维护孤立的 `draft` 本地状态或强校验 `trimmed.length > 0`，
  改用 `useComposer` 的 `__new__` 草稿通道（带 `images` 与 `refs`）经 `createSession` + `client.send` 送出首轮。
- **退回输入框**：`encodeImage` 与 `restoreImages` 保留图片原本的 `id`/`name`，`chat/queueReclaimed`
  与 `revertTo` / `retryTurn` 拿回来的 `{ text, images, refs }` 原样放回草稿，引用仍然对得上。
- **编辑区 `@` 偏移引擎与撤销闭环**：CM6 通过 `mentionsField` 随 `mapPos(start, 1)` /
  `mapPos(end, -1)` 维护紧贴左右输入不串位，`transactionFilter` 在非 undo/redo 修改碰及胶囊时
  向外扩张整块清除，`invertedEffects` + `isolateHistory` 保证删改可单步撤销并完整复活元数据；
  `inline` 引用保留至发送前由 `pruneOrphanInlineRefs` 统一回收，删顶部 `chip` 时若正文仍在引用
  自动降级为 `inline`。

## 7. 分步计划

| 里程碑 | 内容 | 落点 | 状态 |
| :--- | :--- | :--- | :--- |
| M0 | 协议：结构化引用、`ImageBlock.id/name`、三条路径同形状、入站守卫与用例 | `packages/protocol` | 完成 |
| M1 | 编译层纯函数 + 用例（转义、截断、未知 kind、预算） | `apps/server/src/turn-context.ts` | 完成 |
| M2 | 守卫收口与编译下沉；排队与 `reclaimQueue` 透传 `refs`；Pi(`context` 钩子) / ACP 分离注入并剥离 `ImageBlock.id/name` | `packages/protocol`、`packages/agent`、`apps/server`、`packages/client-core` | 完成 |
| M3 | 拆分超长输入区模块；图片 `id/name` 保真、引用芯片、`NewSessionView` 首轮带 `refs`、中止/回退还原（已移除右栏浏览器拾取及 `element`/`browser-comment`），补齐对话/终端/预览的结构化 `quote`、代码/Diff 选区引用 `file`（仅带路径与 `#L` 行段）与行内 `file-comment` 入口 | `apps/desktop`、`packages/ui`、`packages/ui-editor`、`packages/ui-terminal` | 完成 |
| M4 | 真机验证与定型：真模型跑一轮（含斜杠命令、多轮、排队中止与 ACP）；确认 `ImageContent` 与正文未落入标识/XML；补文档再合 `main` | 全仓 | 未开始 |

M2 的几处必改明细：
- **守卫与编译修补**：`contracts.ts` 拒绝空 `id`/`path`；将 `turn-context.ts` 迁入 `@facet/agent`（从 `apps/server` 移除或薄转发）并把预算丢弃改成按引用原子组裁剪；
- **排队透传**：`PromptOptions`、`QueuedMessageItem`、`ManagedAgent`、`PiAgent`（`followUpQueue` / `steeringQueue`）、`chat-handlers.ts` 与 `session-hub.reclaimQueue` 全程携带 `{ text, images, refs }`，只在送入模型时编译；
- **显式剥离 `stripImageIdentity(images)`**：覆盖 Pi 的 `prompt` / `steer` / `followUp` 以及 `AcpAgent` 的 `toAcpPromptBlocks` / `recordUserTurn`（注意 SDK `_queueSteer` 会直接写入 `images`，不能靠巧合丢弃）。

## 8. 不做什么，以及什么条件下再做

| 暂不做 | 触发条件 |
| :--- | :--- |
| 内容寻址 blob（sha256 + 探活 + 落盘） | 出现跨端取图（移动端/web 拉历史图片）或动作帧被图片撑爆 |
| 给模型 `read_attachment` 一类的取图工具 | 模型需要按 id 回看某张图（例如多轮之后重提） |
| tool_call / skill 引用 | 对应界面入口存在之后，按 `kind` 逐个加，守卫与投影各加一段 |
| 文件级 `rev` 与两侧 diff 索引 | facet 的 diff 从 unified patch 变成结构化 diff 时 |

## 9. 测试

| 测什么 | 在哪 |
| :--- | :--- |
| 四种引用的入站守卫、未知 kind、缺字段、空串、超条数 | `packages/protocol/src/context.test.ts` |
| 编译层：转义、截断、未知 kind 跳过、原子组预算裁剪、信封在前正文压轴 | `packages/agent/src/turn-context.test.ts` |
| 派发与分离注入：Pi `context` 钩子、`UserMessage` 正文干净、斜杠命令兼容、`followUp`/`steer` 中止回收保 `refs`、ACP 重放剥离、`id`/`name` 没进模型载荷与图片块 | `packages/agent`、`apps/server/src/session-hub.test.ts`、`packages/client-core` |
| 输入区草稿/`NewSessionView` 发送、回填与胶囊编辑 | `apps/desktop`、`packages/ui` 纯函数与组件用例 |

改这个功能时按 `docs/testing.md` 跑：`packages/protocol` 改动跑 `mock:check` + `typecheck`；
`apps/server` 与 `packages/agent` 改动加 `test`；动界面再按界面那一条。

## 10. 待决问题

1. 草稿持久化：`useComposer` 明确图片字节不进 localStorage，纯文本 `refs` 按会话键写入 `facet.draftRefs`，`mentions` 偏移写入 `facet.draftMentions`。
