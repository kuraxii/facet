# 待办

本文件是还没做完的能力与验证项的清单。已完成的能力见 `README.md`；**MCP 全链路闭环**与 **Workflow（特定场景工作流）** 的分阶段规划见 `docs/roadmap.md`。

已经接上的有:会话创建与分叉、`subscribe` 全量事件、`steer` / `followUp` 排队、`compact` 与按需压缩、模型与思考档位、提供方 API key 与 OAuth 登录、单会话工具开关与重载（`tools` / `reloadSession` / `extensionIssues`）、扩展命令与提示词模板与技能（`commands()`）、`navigateTree`（回退即挪分支指针）、`getContextUsage`、`setActiveToolsByName`、`bindExtensions({ uiContext, commandContextActions })` 的选择与确认与输入与多行编辑、通知与输入框写入、`setStatus` / 文本型 `setWidget`、`waitForIdle` / `reload` / `navigateTree` 命令上下文动作、图片与引用附件恢复去重、主窗口外链拦截与分支切换前脏工作区确认、MCP 配置管理（全局与项目作用域、探测、JSON 导入、OAuth 授权）、项目资源信任门禁、ACP 后端 MCP 透传，以及独立 server 产物中外部扩展的 `pi` SDK 导入。

## 一、与 pi SDK 的对接缺口

以下按 `@earendil-works/pi-coding-agent` **1.5.0** 核对；升级 SDK 之后这一节要重新过一遍。

### 1.1 只接了一部分或完全没接

| 项 | 说明 |
|---|---|
| 扩展的命令上下文 | 已接入 `waitForIdle` / `reload` / `navigateTree`（`newSession` / `fork` / `switchSession` 在多频道 hub 模式下固定返回 `{ cancelled: true }`）；若后续需要支持由扩展主动发起会话切换或退出钩子，再按需补 `shutdownHandler` 与路由回调 |
| 扩展界面 | 已接入 10 个高频能力：`select`、`confirm`、`input`、`editor`、`askForm`、`notify`、`setEditorText`、`pasteToEditor`、`setStatus` 与纯文本数组型 `setWidget`（`packages/agent/src/extension-ui.ts`）。其余是 pi 终端界面专用能力，不计划接入：`setWorkingMessage`、`setWorkingVisible`、`setWorkingIndicator`、`setHiddenThinkingLabel`、组件工厂型 `setWidget`、`setTitle`、`setHeader`、`setFooter`、`custom`、`onTerminalInput`、`addAutocompleteProvider`、`setEditorComponent`、`getAllThemes`。扩展若要读取当前输入框文本，再补 `getEditorText` 对齐 facet 草稿 |

### 1.2 留了入口、没有调用方

| 入口 | 位置 | 说明 |
|---|---|---|
| `summarizeForBugReport` | SDK | 未使用 |
| `getLastAssistantText` | SDK | 未使用 |
| `setScopedModels` | SDK | 未使用,模型选择器直接列全部 |
| `executeBash` / `recordBashResult` | SDK | 未使用,终端跑在 facet 自己的 pty 里 |
| `getCallableToolNames` / `getToolDefinition` | SDK | 未使用,工具清单本该走这对接口 |

### 1.3 pi 设置文件

facet 通过 pi 的 `SettingsManager` 读写 `<agentDir>/settings.json` 里的全局设置：默认模型、默认思考档位与自动压缩，facet 自己的设置文件不重复存这几项。其余 pi 侧开关的处理：

- `followUpMode` / `steeringMode`：`runtime.ts` 建会话时固定把两者设为 `all`，不读 pi 的设置值。
- `terminal.*`：pi 终端界面的渲染参数，facet 的终端有独立界面与设置。
- `defaultProjectTrust`：facet 用 `ProjectTrustStore` 的逐项目三态记录与会话信任横幅，不读 pi 的默认值。
- `images.blockImages`：暂未映射；facet 已按模型的图片输入能力限制能否附图片。

## 二、界面与服务侧还没做的能力

| 项 | 说明 |
|---|---|
| 任务工具与任务面板 | agent 可维护的任务清单与实时进度，会话任务状态随会话保存，压缩后恢复 |
| 多终端与分屏 | 终端分组、横向与纵向分屏，字体、光标与回滚设置随终端保存 |
| UI 插件 | 工具卡、子代理卡与任务面板的槽位与宿主 API；插件的构建、启用、配置保存、错误隔离与示例 |
| 频道协作 | 会话间的发布、订阅、唤醒与防循环，界面展示订阅的频道 |
| 扩展包管理与网页工具 | 扩展包的搜索、安装、卸载与资源诊断；网页抓取限制地址范围、响应大小与返回长度 |

## 三、验证与验收项

| 项 | 覆盖目标 | 现状 |
|---|---|---|
| 项目管理回归 | 多项目列表、保存失败、清单刷新失败，以及对话框关闭重开之后才回来的异步结果 | 无自动化用例 |
| 设置功能验证 | 凭证的保存与删除、OAuth 的取消与失败、自定义提供方、模型可见性、默认值生效、主题切换与快捷键冲突；保存失败可重试，诊断导出不含凭证 | 提供方登录与设置页已有组件用例，完整验收仍缺 |
| 会话操作集成 | 打开历史期间的实时事件、快速切换、新建与分叉失败、排队发送、撤回与删除 | 无自动化用例 |
| 连接与权限 | 断线重连、序号缺口、多端同时操作、只读档与路径越界 | 混沌用例已覆盖迟到回执、重复回执、被拒发送、缺口与乱序；只读档与路径越界仍缺 |
| 性能与界面验收 | 2000 条消息的切换耗时、高速流式输出、长时间运行的内存与冷启动；提交历史在大仓库里的展开与刷新耗时（取数体积、首屏行数、焦点重取）；深浅主题、中文输入法、键盘操作与不同窗口尺寸 | 无自动化用例 |

## 建议顺序

1. **Workflow W1（持久任务面）**：先做抗压缩的任务工具与任务面板；常用开发流 Skills 暂缓。
