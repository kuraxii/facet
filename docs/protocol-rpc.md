# 协议校验与 RPC 分发

请求与动作的形状只声明一次，运行时的校验由构建期生成。链路是：

```
packages/protocol/src/schema/contracts.ts   参数与动作的 Schema（构建期，引 typebox）
        │  npm run gen:checks -w @facet/protocol
        ▼
packages/protocol/src/generated/checks.ts   自包含判断函数 + 权限档表（提交入库，不引 typebox）
        │
        ▼
apps/server/src/rpc/gateway.ts              查契约、判权限档、映射错误
        │
        ▼
apps/server/src/rpc/handlers/*.ts           各领域的具体实现
```

## 契约

`src/schema/contracts.ts` 里有三张表：

- `REQUEST_SCHEMAS`：75 个请求方法的参数 Schema 与权限档（含项目表、`gitBranches`、`gitCheckout`、worktree 管理与旁路问答的 `createSideSession` / `releaseSession`）。`RequestParams` 由它推导，
  `src/schema/parity.test.ts` 冻结了契约形状与生成产物的一致性。
- `DISPATCH_SCHEMAS`：13 个客户端可派发动作。`DispatchActionMap` / `DispatchAction` 由它直接推导，`parity.test.ts` 断言它与 `Action` 的派发子集完全等价；表里没有的 `type` 一律按主机内部事件回发 `RejectedActionFrame`。
- `SERVER_FRAME_SCHEMAS`：覆盖 `hello`、`response`、`dispatchAck`、`actionFrame`、`rejected`、`authRejected`、`pong` 七类下行信封，传输层 `TransportCore` 入口据此校验，不再写 `as` 硬转。
- `snapshots/v3.json`：`src/schema/v3-compatibility.test.ts` 将当前 `REQUEST_SCHEMAS`、`DISPATCH_SCHEMAS`、`SERVER_FRAME_SCHEMAS` 与 TypeChecker 推导的 `RequestParams` / `RequestResults` / `DispatchActionMap` / `OutboundFrame` / `Action` 与固化的 v3 基线逐项比对，拦截删方法/字段、改类型、收窄范围、可选变必填、出站新增必填以及封闭联合扩成员（开放联合白名单：`Action` / `Capability` / `ErrorCode`）等破坏性变更；兼容增量加法须运行 `npm run gen:snapshot -w @facet/protocol` 同步固化到快照。

## 握手协商、超时保活与断连语义

- `AuthFrame` 可选携带 `minProtocolVersion` / `maxProtocolVersion`（缺省兼容版本 `3`）；主机取与 `[MIN_PROTOCOL_VERSION, MAX_PROTOCOL_VERSION]`（当前 `[3, 3]`）的交集上限写入 `HelloFrame.protocolVersion`。
- 服务端 `makeConnection` 为未认证连接起 `10s` `authTimer`（`.unref()` 并在认证通过或清理时撤回），超时回发 `AuthRejectedFrame(auth_required)` 并关闭连接；对 WebSocket 连接另起 `20s` 原生 `ws.ping()` 定时探测（`.unref()` 并在 `cleanup` 与 `endpoint.close()` 清理），未回 `pong` 的僵尸连接由 `ws.terminate()` 清理。
- 主机 `HelloFrame.capabilities` 声明 `"heartbeat"` 能力时，客户端 `TransportCore` 在 `ready` 状态启动两阶段空闲心跳：任意合法入站帧只更新 `lastInboundAt`，`20s` 定时器到期时若近期有入站则惰性延后，否则发出 `{ type: "ping", ts }` 并起 `10s` watchdog；超时未收到 `pong` 或其他合法入站帧时主动断开底层连接交由 `ConnectionLink` 重连。主机未声明 `"heartbeat"` 能力时不发 `ping`。
- 客户端 `TransportCore.acceptHello` 对 `hello.protocolVersion` 同样做区间校验；版本不兼容或鉴权失败时主机先回 `AuthRejectedFrame` 再关闭连接（WebSocket 用 `4002` / `1008`）。
- `incompatible_protocol` 错误从 `StreamTransport` / `WsTransport` / `web-bridge.ts` 原样透传到 `ConnectionLink`，直接停止指数退避重连，避免触发重连风暴。

权限档只有三档：`public` 谁都能调，`write` 只读连接不能调，`admin` 只有能改主机配置的
连接能调（桌面入口，浏览器入口一律不放行）。

## 生成的限制

TypeBox 的 `Code()` 会带三条 `typebox/*` 的 import，还会把 `pattern`、`format`、`minLength`
编译成外部变量。这些都会破坏「运行时不依赖 typebox」，所以 Schema 里：

- 不写 `pattern` 与 `format`：通道格式这类约束交给 `rpc/helpers.ts` 的 `requireChannel`。
- 不写 `minLength`：需要非空的字段在条目上写 `nonEmpty`，生成器把判断拼在外面。
- 不关 `additionalProperties`：端点历来忽略多余字段。

生成脚本落盘前会自检：判断体里没有 `typebox` / `Hashing` / `Format` / `Guard` / `External`
这些外部名字，随后用本包的 `tsconfig.json` 跑一遍 `tsc --noEmit`。生成文件在 biome 里关闭
格式与 lint（`biome.json` 的 overrides），因为它不是手写代码。

## 分发

`rpc/gateway.ts` 两条路：

- `handleRequest`：查 `REQUEST_CONTRACTS`（查不到就是 `unknown_method`）→ 判权限档（被拒的
  记审计）→ 校验参数（`bad_params`）→ 查 `REQUEST_HANDLERS` 调处理器。处理器表按
  `RequestMethod` 映射，漏实现一个方法就编译不过。
- `handleDispatch`：校验外层 `DispatchFrame` 信封（仅信封本身损坏才按 `1003` 关连接）；通道非法、只读权限不足、未知/主机内部动作、参数校验失败或执行报错，一律回发带 `rejectionCode?: ErrorCode` 与 `rejectionReason` 的 `RejectedActionFrame`，不再以 `1008` 踢断连接。受理并执行成功后，统一按原 `channel` 向发起端回发顶层 `DispatchAckFrame`（`type: "dispatch_ack"`，不占通道 `serverSeq`；仅消费输入的动作附带 `handled: true`）。

终端流控 `ackTerminal` 的 `seq` 参数传递的是通道帧序号，未确认字符数与高低水位完全由主机侧 `TerminalService` 单侧核算，客户端不参与字节/字符口径计算，不存在跨端计数口径分歧。

提供方登录不是一次请求能说完的：`providerLoginStart` 起一条登录，`providerLoginRespond` 回
当前这一步，`providerLoginCancel` 中止，三者都是 `admin` 档（写入凭证）。进展走主机级的
`models:/<hostId>` 通道（`models/loginEvent`），要浏览器回调与多步问答的流程因此同样能被
远端界面驱动。

处理器按领域放在 `rpc/handlers/`：`session-handlers.ts`（含 `session-worktree.ts` 承接 worktree 创建与清理校验）、`chat-handlers.ts`、
`terminal-handlers.ts`、`system-handlers.ts`（含 `gitBranches` 与 `gitCheckout`）。每个处理器只拿已经校验过的参数，不再做形状
检查；语义约束（目录必须存在、通道必须可订阅、终端必须登记过、worktree 存在未提交改动时返回 `worktree_dirty` 拒绝并由端侧二次确认强制删除）留在处理器与 `rpc/helpers.ts`。
工作区目录不存在时，`watchWorkspace` 与 `ProjectWatch` 发出 `workspace/missing` 通知并停止重试；`SessionSnapshot` 附带 `cwdExists` 标记，`chat/turnStarted` 直接拒绝已缺失目录上的新回合。

`endpoint.ts` 只负责承载：切帧、认证、监听，以及 Web 入口的 HTTP 升级。Web 静态资源在
`http/static.ts`。

## 分页与会话大纲

- `entries`：支持可选 `direction: "older" | "newer"`（缺省 `"older"`），向更早或更新方向续载一页历史。
- `entriesWindow`：按 `anchorEntryId` 与可选 `before` / `after` 拉取双向历史窗口，返回 `{ entries, olderCursor, newerCursor }`；客户端据此支持 Outline 任意早期轮次的跳段加载。
- `sessionOutline`：返回 `{ turns: SessionOutlineTurn[], total }`，仅包含每轮 `entryId`、序号、提问摘要、首条助手文本回复摘要与时间戳，供左侧对话导航首屏展示全量轮次。

## 结构化上下文引用

用户在界面里指向的东西（文件片段、浏览器元素、标注、引文）以 `refs` 随消息发送，形状见
`src/context.ts`，判定见 `DISPATCH_SCHEMAS["chat/turnStarted"]`。

- 引用只用 `kind` 单字段判别，不做二级 `target`：每种来源的字段差别大，扁平联合让守卫、
  投影与单测各自一段。范围、信封格式与分步计划见 `docs/composer-context.md`。
- `refs` 是入站数据，每种 `kind` 的字段都由生成守卫逐项校验；跨引用（`imageId` 指向哪张图、
  `quote` 指向哪条引文）守卫查不了，留在处理器。
- 图片仍走 `images`，`ImageBlock` 多出可选的 `id` 与 `name`，供引用按 id 指过去；发给模型之前
  必须剥掉这两个字段，pi 与 ACP 的图片块只认 `data` 与 `mimeType`。
- 协议只留引用本身，渲染成模型读的文本由主机侧编译：同一批引用在不同能力（有没有视觉、
  预算多少）下要投成不同结果，投影结果因此不进协议，也不落盘。
