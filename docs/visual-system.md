# 视觉系统

本文件是视觉刻度的真值说明：字号、行高、间距、控件高度、圆角、图标与动效各有哪些档，
为什么是这些档，以及新样式怎么落进来。**布局**（列宽、档位、抽屉、层级）的真值在
`docs/layout.md`；界面语言与交互在 `docs/ui_design_specification.md`；本文件只管"一个数该
从哪儿取"。口径冲突时以本文为准，并在同一分支把设计稿对齐。

代码里的两份真值：

| 导出 | 位置 | 装什么 |
| :--- | :--- | :--- |
| `VISUAL_SCALE` | `packages/ui-primitives/src/visual-contract.ts` | 刻度：字号、行高、间距、控件高度、圆角、图标、动效 |
| `VISUAL_PX` | 同上 | 具名长度：正文列宽、对话导航竖轨、浮层落点、编辑器标题行间距 |
| `tokens.css` | `packages/ui-primitives/src/styles/tokens.css` | 通用刻度变量（`--text-*`、`--space-*`、`--control-*`、`--radius-*`、`--icon-*`、`--dur-*`、`--ease-*`、`--z-*`） |
| `primitives.css` | `packages/ui-primitives/src/styles/primitives.css` | 通用控件原语样式（零裸颜色、零裸尺寸） |
| `icons/` | `packages/ui-primitives/src/icons/` | 121 枚 `20×20` 实心路径（`fill="currentColor"`）自绘图标库，零 `lucide-react` 依赖 |
| `theme.css` | `packages/ui/src/styles/theme.css` | 颜色：由 `scripts/gen-themes.mjs` 生成的三层语义 Token（基底块与 7 套主题输入色）、阴影、遮罩与选区 |

样式表那头的对应物是 `packages/ui-primitives/src/styles/tokens.css` 的 `:root`（`--text-*` /
`--leading-*` / `--space-*` / `--control-*` / `--radius-*` / `--icon-*` / `--dur-*` /
`--ease-standard` / `--z-*`），以及 `packages/ui/src/styles/base.css` 中的宿主具名长度与随包字体。两边由 `packages/ui/src/styles/visual-contract.test.ts` 读源码逐条比对，
改一处不改另一处就红——与 `layout/layout-contract.ts` 同一套做法。

## 1. 刻度

### 1.1 字号（6 档）

| 变量 | 值 | 用途 |
| :--- | ---: | :--- |
| `--text-xs` | `12px` | 辅助信息、元数据、徽标、代码 |
| `--text-ui` | `13px` | 界面外壳：按钮、侧栏行、标签、表头、表单 |
| `--text-body` | `14px` | 内容正文：对话消息、描述、输入区 |
| `--text-title-sm` | `16px` | 小标题、弹窗标题 |
| `--text-title-md` | `20px` | 设置页与区块标题 |
| `--text-title-lg` | `26px` | 主展示标题（空态等） |

取代原先的 9.5 / 10.5 / 11 / 11.5 / 12 / 12.5 / 13 / 13.5 / 14 / 15 / 16 / 17 / 20px 一串半档。

正文只有一个入口：`--text-size` 指向 `--text-body`，对话正文、用户气泡与 Markdown 都读它，
整体大小仍由窗口缩放控制。

### 1.2 行高（4 档）

| 变量 | 值 | 用途 |
| :--- | ---: | :--- |
| `--leading-tight` | `16px` | 紧凑计数、脚注 |
| `--leading-ui` | `20px` | 控件、菜单、侧栏、普通正文 |
| `--leading-prose` | `24px` | Markdown 长文阅读区 |
| `--leading-display` | `32px` | 主标题 |

行高给 px 而不是倍数：13px 的字与 14px 的字落在同一条 20px 基线上，同一行里的控件才等高。

**代码区是唯一例外**：`--leading-code-block`（`1.6667`）与 `--text-code-inline`（`0.9285em`）
是比例值。等宽字体在小字号下需要比正文松一点，又必须跟着用户改的编辑器字号一起缩放——写死
像素会让大字号下的代码挤成一片。围栏代码块、Mermaid 源码、Diff 代码区与输入区代码块共用它们，
缩进宽度统一 `tab-size: 4`。

### 1.3 间距（10 档，4px 网格）

`--space-1` `2` · `--space-2` `4` · `--space-3` `6` · `--space-4` `8` · `--space-5` `10` ·
`--space-6` `12` · `--space-8` `16` · `--space-10` `20` · `--space-12` `24` · `--space-16` `32`（px）。

2 / 6 / 10 是半步：2px 只用于紧邻列表项与页签间隙；6px 与 10px 只用于控件内边距，用来凑出
28px 与 32px 的整数高度。

### 1.4 控件高度（4 档）

| 变量 | 值 | 用途 |
| :--- | ---: | :--- |
| `--control-xs` | `24px` | 迷你图标按钮、极紧凑文件树行 |
| `--control-sm` | `28px` | IDE 主力：工具条按钮、图标按钮、侧栏与菜单行 |
| `--control-md` | `32px` | 表单主按钮、输入框、对话框按钮 |
| `--control-lg` | `40px` | 大号按钮、区块标题行 |

高度由 20px 行高加两倍纵向内边距与两倍边框推出来，所以纵向内边距只有 2 / 4 / 6px 三种取法；
高度写死、内边距另编一套会把行内元素顶歪。

### 1.5 圆角（5 档）

| 变量 | 值 | 用途 |
| :--- | ---: | :--- |
| `--radius-sm` | `4px` | 菜单项、小标签、行内高亮 |
| `--radius-md` | `6px` | 输入框、代码块、侧栏行、`xs` 文本按钮 |
| `--radius-lg` | `8px` | 按钮（`sm/md/lg`）、图标按钮、卡片、内联表单、工具提示（与 12px 外容器形成同心圆角） |
| `--radius-xl` | `12px` | 菜单容器、输入区、搜索层、对话框 |
| `--radius-pill` | `999px` | 胶囊徽标、圆点 |

### 1.6 图标（4 档，20×20 实心路径）

全部界面图标由 `packages/ui-primitives/src/icons/` 自绘（`viewBox="0 0 20 20"`、`fill="currentColor"`、零 `stroke`，自带语义 `data-icon` 属性），已彻底移除 `lucide-react` 依赖：

`--icon-sm` `14px`（徽标、行内状态点、紧凑关闭按钮）· `--icon-md` `16px`（侧栏入口、列表行、密集工具条、窗口控件）·
`--icon-lg` `18px`（标准 `28px` 图标按钮，占比约 `64%`）· `--icon-xl` `20px`（`32px` 主图标按钮与大号入口）。

### 1.7 动效

时长按"变了什么"分四档，曲线按方向分五条：

| 变量 | 值 | 用途 |
| :--- | :--- | :--- |
| `--dur-fast` | `120ms` | 颜色、透明度这类极快反馈 |
| `--dur-slow` | `180ms` | 展开、折叠、位移 |
| `--dur-enter` | `220ms` | 弹层、对话框的进出场 |
| `--dur-structural` | `200ms` | 折叠区、面板展开收起这类结构性变化 |
| `--ease-standard` | `cubic-bezier(0.2, 0.6, 0.3, 1)` | 通用：两头都收，位移或位移叠透明度 |
| `--ease-out` | `cubic-bezier(0, 0, 0.2, 1)` | 出现：纯减速，起手快、落点稳 |
| `--ease-in` | `cubic-bezier(0.4, 0, 1, 1)` | 退场：纯加速，离开要干脆 |
| `--ease-enter` | `cubic-bezier(0.16, 1, 0.3, 1)` | 弹层进场：前段极快、后段长尾 |
| `--ease-panel` | `cubic-bezier(0.2, 0, 0, 1)` | 面板展开收起：起手快、平滑落位 |

时长只认这四个变量、曲线只认这五条，别处不写裸值——`transition` 的写死值由门禁盯着。

**减少动效**：系统 `prefers-reduced-motion: reduce` 把四档时长清零，
曲线不动（曲线只决定形状，不产生时长）。

**拖拽冻结**：拖窗口边缘或拖分栏期间，根节点上挂 `data-window-resizing`，四档时长同样清零。
窗口那侧由外壳的 `useWindowResizeFreeze` 管（最后一次 `resize` 之后 150ms 摘掉），分栏那侧
由 `PaneResizer` 在 `pointerdown` / `pointerup` 之间挂上。冻结走的是同一套变量，不需要一条
`!important`，也不用遍历 DOM 打补丁。

**弹层进场只动 `transform`**：顶层元素（原生 `<dialog>` 走 Top Layer）在无合成器的环境里动画
时间线不推进，起始帧会原地冻住；若起始帧里带 `opacity: 0`，弹层就一直是透明的。所以进场用
一次性 `animation`（不带 `fill-mode`，播完回自然值）且只动缩放位移，最坏情况是位置差 6px。

## 2. 颜色与主题

颜色只有一份真值：`theme.css` 由 `packages/ui/src/theme/manifest.json`、内置主题定义与 Orca 的 4 份主题 JSON 生成。根节点用 `data-theme` 选中 7 套主题之一（内置浅色、内置深色、Claude，以及从 Orca 的 MIT 许可主题包引入的 GitHub 2 套、VS Code 2 套），用 `data-theme-base="light" | "dark"` 选中明暗基底的公共状态色、阴影与派生值。组件读同一组语义键，不读具体色值；换主题只换取值。

变量按角色分组，不按颜色分组——这就是"语义化主题层"的全部意思：

| 组 | 变量 | 用法 |
| :--- | :--- | :--- |
| 表面海拔 | `--ui-surface-0` `--ui-surface-1` `--ui-surface-2` `--ui-surface-3` | 侧栏/顶栏（`0`）、主画布（`1`）、卡片（`2`）、浮层（`3`，必须不透明） |
| 透明叠加（Alpha） | `--ui-alpha-1` `--ui-alpha-2` `--ui-alpha-3` `--ui-alpha-4` | 基于 `--ui-ink-primary` 派生（浅色 `5% / 9% / 14% / 22%` 黑，暗色 `7% / 11% / 16% / 26%` 白） |
| 交互与柔和填充 | `--ui-fill-hover` `--ui-fill-active` `--ui-fill-soft` `--ui-fill-soft-hover` `--ui-fill-soft-active` | 全仓统一交互叠加底色与无框 `soft` 按钮三态 |
| 分段底色 | `--ui-seg-track` `--ui-seg-active` `--ui-seg-selected` | 分段选择器轨槽与激活块 |
| 前景墨色 | `--ui-ink-primary` `--ui-ink-secondary` `--ui-ink-tertiary` `--ui-ink-disabled` | 主文字与可用图标（`primary`）、次要说明（`secondary`）、弱元数据（`tertiary`）、禁用态（`disabled`，35% 透明） |
| 边框 | `--ui-border-subtle` `--ui-border-default` | 结构分割线（`--ui-alpha-2`）与控件边框（`--ui-alpha-3`），低对比度无硬框感 |
| 语义 | `--accent-*` `--status-*` `--diff-*` `--editor-*` `--code-*` | 强调、状态、差异、编辑器与代码区 |
| 终端 | `--term-*` | 前景、光标、选区底色与 16 个 ANSI 槽位；只有明暗基底一套（Orca 的 Ghostty Dark / Tango Light），主题不再带终端色板；终端画布底色跟随 `--ui-surface-1` |
| 阴影与遮罩 | `--shadow-control` `--shadow-popover` `--shadow-modal` `--scrim-bg` `--selection-bg` | 明暗分治，组件不写 alpha |

几条硬规矩：

- **主按钮只有一个底色**：`--accent-fill` 配 `--accent-on-fill`。悬停与按下走
  `--accent-fill-hover` / `--accent-fill-active`（按各主题自身色相混出），不写 `filter`、
  不用 `opacity` 临时提亮，也不拿 `--ui-ink-primary` 反色当主按钮。
- **选中态只有一个底色**：`--ui-fill-active`。侧栏选中行、设置导航、工具条 `is-on`、标签页当前项
  都是同一个值，不再各调一档。
- **可用图标统一主墨色**：顶栏、侧栏入口、筛选按钮与工具栏图标默认跟随 `--ui-ink-primary`，禁用态降到 `--ui-ink-disabled`（35% 透明）。
- **阴影只有三档**：内容卡片 `--shadow-control`、浮层 `--shadow-popover`、模态 `--shadow-modal`。
  组件里不写 `box-shadow` 的字面量。
- **浮层的轮廓只有一圈**：带 `--shadow-popover` / `--shadow-modal` 的浮层由阴影里那条
  `0 0 0 1px` 环提供 1px 轮廓，规则里不再额外写 `border`——两者都画会叠成 2px，深色主题下
  还是同色双圈。需要单边状态条（`.toast` 的 3px 左条）时只写那一边。
- **不画焦点环**：`:focus-visible` 统一 `outline: none`，只用来压掉浏览器默认的
  `outline: auto`。状态一律靠已有的 `--ui-fill-hover` / `--ui-fill-active` 与文字色表达，不给聚焦、
  选中、拖入另画一圈强调色描边。

- 每个主题块与对应基底块合起来的键集与 `:root` 完全一致（`theme.test.ts`）。
- `theme.css` 里每个变量在全仓至少有一处引用，没人读的色彩变量等于一份要一直维护的死配置（`theme.test.ts`）。
- `theme.css` 与泳道色（`git-graph.css`）之外不许出现裸颜色字面量：`#hex` / `rgb()` / `hsl()`
  （`visual-contract.test.ts`）。豁免逐条写在测试里——遮罩只取 alpha、贴在图片上的移除按钮必须一直是深色。
- 主题定义只改 `manifest.json` 与 `packages/ui/src/theme/orca/`，随后运行 `npm run gen:themes` 重新生成 CSS 与 protocol 元数据。

## 3. 控件原语与标准组件

通用原语、视觉刻度、图标库与基础样式已独立拆到 `packages/ui-primitives`（`@facet/ui-primitives`，零 `@facet/*` 依赖），导出 `./styles/tokens.css`、`./styles/primitives.css` 与 `./icons`；`packages/ui/src/styles/index.css` 按顺序引入 `tokens.css` → `theme.css` → `base.css` → `primitives.css`，`packages/ui/src/common/` 与 `styles/visual-contract.ts` 等保留薄门面转发，`@facet/ui/primitives` 与 `@facet/ui-primitives` 对外导出保持一致。

原语只决定"哪一种、多大"，用 `data-*` 属性表达；业务层要的外边距、定位、领域配色用同优先级的
类盖上去即可——`primitives.css` 排在最前，后面的规则天然赢，不需要 `!important`。

| 原语 | 维度 | 取值 |
| :--- | :--- | :--- |
| `Button` | `variant` | `primary`（`--accent-fill` 三态 + `--accent-on-fill`）、`secondary`（描边 + `--ui-fill-hover`）、`soft`（无边框柔和叠加 `--ui-fill-soft` 三态，字重 `400`）、`ghost`（无边框，`--ui-ink-primary`）、`danger`（`--status-err-fg`）；`armed` 表示两步确认的第一步 |
| | `size` | `xs` 24（`--radius-md`）/ `sm` 28 / `md` 32 / `lg` 40（`--control-*`，`sm/md/lg` 统一 `--radius-lg` `8px`） |
| `IconButton` | `variant` | `ghost` / `outline` / `primary`；常态跟随 `--ui-ink-primary`，`active` 走 `--ui-fill-active` |
| | `size` | `xs` 24 / `sm` 28 / `md` 32（统一 `--radius-lg` `8px`）；图标建议配比：`xs` 配 `14px`（`ICON_SIZE.sm`）或 `16px`（`ICON_SIZE.md`）、`sm` 配 `18px`（`ICON_SIZE.lg`）、`md` 配 `20px`（`ICON_SIZE.xl`），图标占热区约 `60%–64%`；`radius="lg"` 放宽圆角，`radius="pill"` 为正圆（输入区的发送 / 停止按钮） |
| `Input` | `variant` | `default`（`--ui-surface-3` + `--ui-border-default`）/ `ghost`（无边框，嵌在带框容器里） |
| | `size` | `sm` 28 / `md` 32 / `lg` 40；`invalid` 转错误色并带 `aria-invalid` |
| `Textarea` | `variant` | `default`（`--ui-surface-3` + `--ui-border-default`）/ `ghost`（无边框，嵌在带框容器里）；固定 `resize: none` 并自带 `scroll-y` 自定义细滚动条 |
| | `autoSize` | 缺省 `true`（`field-sizing: content` 自适应高度）；需由外层容器撑满时传 `false`；`invalid` 转错误色并带 `aria-invalid` |
| `Switch` | `checked` | 胶囊拨钮开关（`role="switch"`、`aria-checked`），业务层不再裸写 `<input type="checkbox" role="switch">` |
| `Checkbox` | `checked` | 标准复选框（`accent-color: var(--accent-fill)`），业务层不再裸写 `<input type="checkbox">` |
| `StatusDot` | `tone` | `ok` / `run` / `accent` / `warn` / `err` / `muted` / `off`；`pulse` 控制脉动呼吸动效 |
| `ActionMenu` | `items` | 锚点定位的 `⋯` 弹出菜单，内置 Portal、`mountPageLayer`、`useOverlayPresence`、`Escape` 拦截与危险项分隔线 |
| `MenuItem` | `tone` / `selected` | 弹出菜单单行动作项（`default` / `danger`），默认 `type="button"` 与 `role="menuitem"` |
| `Disclosure` | `open` / `size` | 折叠区触发头（`sm` / `md`），自带 `aria-expanded` 与旋转箭头指示器（可经 `indicator={false}` 关闭） |
| `Segmented` | `variant` / `size` | `radiogroup` / `radio` 分段互斥选择器（`bar` 带轨槽 / `pill` 胶囊；`sm` / `md`），支持方向键 roving focus |
| `SplitButton` | `variant` / `size` / `radius` | 拆分按钮容器（`outline` / `ghost` / `primary`、`xs` / `sm` / `md`、`md` / `pill`），外层统一裁切圆角并复位子按钮边框与内侧圆角，消除双层圆角拼缝 |
| `ChipButton` | `active` | 胶囊与自定义下拉触发器按钮（保留 `.chip` 独立语义，缺省 `type="button"`） |
| `TabButton` | `selected` | 标签页按钮（`role="tab"`、`aria-selected`、`data-selected`） |
| `PressButton` | — | 画布内嵌点击区无样式底座（图片缩略图、行内 mention、Commit 哈希等），只统一 `type="button"` 与属性透传 |
| `ListRow` | `as` | `div`（展示）/ `button`（可点，自动 `type="button"`）/ `li` |
| | `size` | `xs` 24 / `sm` 28 / `md` 32 |
| | `variant` | `list`（`--radius-md`）/ `menu`（`--radius-sm`）；`selected` / `active` 走 `--bg-active`，`interactive={false}` 不给悬停 |
| `Badge` | `variant` | `neutral` / `accent` / `ok` / `warn` / `err` |
| | `shape` | `pill`（`--radius-pill`）/ `tag`（`--radius-sm` + 描边）；字号固定 `--text-xs` |

几条边界：

- **不纳入原语**：多行富文本输入区 `.composer`（Lexical 有自己的编辑语义与滚动规则）、快捷键
  `.kbd`、输入区胶囊 `.chip`、Git 图谱的引用 `.ref`——它们各自是一件事，塞进通用件反而要开
  一堆口子。
- **不在原语里写死间距**：外边距一律留在业务样式表。原语只管自身的内边距、行高与圆角。
- **禁用态**：底色 `--ui-fill-active`、文字/图标 `--ui-ink-disabled`（35% 透明）、不再有任何悬停反馈；幽灵按钮与图标按钮保持透明。
- **可访问名**：`IconButton` 要求 `aria-label` / `aria-labelledby` / `title` 至少一个，漏写在
  编译期就红；`Button` 与 `ListRow`（`as="button"`）缺省 `type="button"`，不会误提交表单。

即将来加一个控件，先问三句：它是按钮、输入、行还是徽标？几何上能不能只用 `--control-*` 与
`--radius-*` 表达？业务差异是不是只有外边距与颜色？三句都"是"就用原语，否则先在原语里加一个
维度，而不是在业务样式表里重写一遍几何。

### 3.1 标准复合组件与交互基础设施

涉及以下常见交互模式时，先直接复用现成组件或 Hook，不要自己另起炉灶；在 `packages/ui/src/common/` 新增或调整公共组件时，同步维护本表：

| 场景 | 标准组件 / Hook | 位置 | 使用约定与边界 |
| :--- | :--- | :--- | :--- |
| 二次确认弹窗 | `ConfirmDialog` | `packages/ui/src/common/ConfirmDialog.tsx` | 紧凑确认框（无头部 `×`）；三档统一左取消（`ghost`）、右确认（`md` 尺寸），`caution`（默认，右 `secondary`，聚焦取消）、`danger`（右 `danger`，聚焦取消）、`default`（右 `primary`，聚焦确认），内置退场内容锁定与 `busy` 拦截 |
| 单行输入弹窗 | `PromptDialog` | `packages/ui/src/common/PromptDialog.tsx` | 与 `ConfirmDialog` 同外壳的紧凑单行输入框（如重命名对话）；左取消（`ghost`）、右确认（`primary`），打开自动聚焦并全选输入、支持回车提交与可选字数计数 |
| 模态弹层 | `Modal` / `useModalPresence` / `useModalDepth` | `packages/ui/src/modal.tsx` | 必须配 `useModalPresence(open)` 控制挂载与退场动画，禁止使用原生 `dialog.showModal()` |
| 浮层 / 菜单层级 | `mountPageLayer` / `pageLayerStack` / `shouldHandleLayerEscape` | `packages/ui/src/layer-dom.ts`、`packages/ui/src/layer-stack.ts` | 弹出菜单与 Popover 必须接入全局层级栈，禁止裸绑 `window` 的 `Escape` 监听抢关外层弹层 |
| 菜单动画与进出场 | `useOverlayPresence` + `.menu-pop` | `packages/ui/src/overlay-presence.ts`、`packages/ui/src/styles/motion.css` | 菜单挂载时播放入场动画，关闭时保留到 `--dur-fast` 退场结束再卸载；原生 `<select>` 的 `::picker` 用 `@starting-style` 与 `transition-behavior: allow-discrete` |
| 悬浮提示 | `useHoverTip` | `packages/ui/src/tip.tsx` | Portal 到 `body`（`--z-tip`），带延时、防裁剪与视口翻转；不另写固定定位提示条 |
| 轻提示与撤销条 | `ToastHost` / `pushToast`（桌面端经 `useToast()`） | `packages/ui/src/toast-host.tsx`、`packages/ui/src/toast.ts` | 操作结果与错误反馈走轻提示队列，不手写页面级报错横幅 |
| 通用滚动容器 | `ScrollArea` / `ScrollRow` | `packages/ui/src/common/scroll-area.tsx` | 支持 `axis="y" \| "x" \| "both"` 与 `scrollbar="thin" \| "hidden"`；整栏滚动列表将横向留白交给 `ScrollRow`（`--scroll-inset`），纵向与双向缺省预留沟槽防止内容跳动 |
| 虚拟化滚动列表 | `VirtualScrollArea` | `packages/ui/src/common/virtual-scroll-area.tsx` | 在 `ScrollArea` 上封装 `@tanstack/react-virtual`（定高纯算术 / `dynamicHeight` 动态测量、可选 `ol`/`li` 语义、`beforeCanvas`/`afterCanvas` 与 `handleRef`），收口自有滚动容器的虚拟列表样板 |
| 原生语义下拉框 | `Select` | `packages/ui/src/common/select.tsx` | 带选中态单行省略号与统一高度，不裸写 `<select>` |
| 字体选择框 | `FontAutocomplete` | `packages/ui/src/common/FontAutocomplete.tsx` | 读取系统可用字体并自带字体预览、只读选择、首项显示默认且无清除按钮；下拉层挂载 `document.body` 并接入 `mountPageLayer` |
| 主题选择框 | `ThemeSelect` | `packages/ui/src/common/ThemeSelect.tsx` | 分组主题下拉，支持色片、输入过滤、键盘操作与无匹配提示；下拉层挂载 `document.body` 并接入 `mountPageLayer` |
| 文件与目录图标 | `FileSymbolIcon` / `FolderSymbolIcon` | `packages/ui/src/common/FileSymbolIcon.tsx` | 文件树与变更列表按扩展名/文件名自动解析图标 |
| 键盘跟随候选列表 | `OptionList` / `scrollTopToReveal` | `packages/ui/src/chat/OptionList.tsx` | `listbox` 候选上下键切换时只滚列表容器自身，不调 `scrollIntoView` |
| 折叠与状态指示 | `ChevronIcon` / `TreeChevron`、`SessionStatusMark`、`ChangeMark` | `transcript/chevron.tsx`、`chat/session-status-mark.tsx`、`git/git-status-mark.tsx` | 折叠箭头、会话运行态与 Git 文件状态统一复用，不用文字代替状态 |
| 悬浮动作菜单 | `FloatingActionMenu` | `packages/ui/src/common/FloatingActionMenu.tsx` | 贴光标右键动作菜单，Portal 到 `body` 并接入 `mountPageLayer`；复用 `.text-menu` 与 `ListRow`（`variant="menu"`） |
| 通用锚点弹层 | `Popover` | `packages/ui/src/common/Popover.tsx` | 统一封装 Portal 到 `body`、`useOverlayPresence` 退场动画、`mountPageLayer` 层级栈、外点关闭（排除触发器）与 CSS Anchor `positionAnchor` |
| 状态提示段落 | `StateNote` | `packages/ui/src/common/StateNote.tsx` | 统一面板与列表里的空态、读取与错误提示（`tone="muted" \| "error"`、`align="start" \| "center"`、可选行内 `action`） |
| 通用文案上下文 | `UiLabelsProvider` / `useUiLabels` | `packages/ui/src/common/ui-labels.tsx` | 为 `ConfirmDialog` 等通用原语注入最小文案（无 Provider 时缺省回退英文，`I18nProvider` 内自动桥接当前语言） |
| 延迟加载条 | `LoadingBar` / `useDelayedBusy` | `packages/ui/src/common/LoadingBar.tsx` | 内置 `160ms`（`DEFAULT_BUSY_DELAY_MS`）防瞬闪门限，纯动效贴齐容器顶缘，不渲染状态文字、不占布局高度；慢请求超过阈值才平滑展示 |
| 选区动作条 | `SelectionActionPill` | `packages/ui/src/common/SelectionActionPill.tsx` | 编辑器/Diff 选区附近动作入口，保留底层选区不因点击失焦 |
| 文件行内评论浮层 | `FileCommentPopover` | `packages/ui/src/common/FileCommentPopover.tsx` | 提交结构化 `FileCommentRef`（路径、行号与评论正文），接入 `mountPageLayer` |

## 4. 配套基准

- **克制字距微调**：常规文本与正文不写 `letter-spacing`，层级主要靠字号与字重（`400 / 500 / 600`）拉开；仅侧栏应用标题与日期分组小标题等少数外壳锚点做微幅字距调整。
- **单向下边距**：正文与 Markdown 区块只用 `margin-bottom`，首尾由
  `> :first-child { margin-top: 0 }` 与 `> :last-child { margin-bottom: 0 }` 归零。
- **一个数一处定义**：脚本要读的长度进 `VISUAL_PX`，样式要用的进 `:root`，两边同名同值；
  不许在组件里再抄一份字面量。

## 5. 门禁

`visual-contract.test.ts` 跑六类断言：

1. **刻度对齐**：`base.css` 的 `:root` 与 `VISUAL_SCALE` / `VISUAL_PX` 逐条相等。
2. **纪律**：全仓样式表 `0` 处 `!important`、`0` 处裸 `z-index`、`0` 处 `prefers-*` 之外的
   `@media`。
3. **颜色只从主题来**：`theme.css` 与泳道色之外不许有裸颜色字面量，豁免逐条写在测试里。
4. **零债**：全仓每个样式文件的 `font-size` / `border-radius` / `gap` / `padding` /
   `box-shadow` / `transition` 都断言为 `0`——没有基线表，也没有豁免表，新加的文件从第一天
   起就按同一把尺子量。另有一条防呆：用一段已知的坏样式喂给计数器，它必须先数出 4，证明这个
   "全仓为 0" 不是计量器失灵换来的。
5. **单入口**：旧名 `--ease` 不再出现，`--text-size` 只指向 `--text-body`。
6. **图标**：全局 `svg` 规则里没有描边宽度，宽度只在 `.lucide` / `.ui-icon` 上按
   `--icon-stroke-width` 落地；TSX 里不再写 `strokeWidth=`，`size` 只从 `ICON_SIZE` 的三档取，
   也没有绕开样式表的内联 `fontSize`。

计数口径（一条声明算不算写死）：

- 声明里有 `var()`，就不算：`var(--text-xs)` 与 `calc(var(--a) - 1px)` 都算走变量。边框折叠
  的 `-1px`、图标基线的 `-2px` 这类结构性微调本来就是 `calc(...)`，不会被误伤。
- 全零复位（`padding: 0`）不算：它没引入数值。
- 只写相对单位的字号（`1.6em` 标题、`0.8em` 行内代码）不算：它跟着父级缩放，换成固定档位
  反而丢掉这层关系。
- `transition` 另算——抹掉 `var(...)` 之后还剩时间字面量或缓动关键字才算。

## 6. 滚动与折叠

**滚动容器**：`.scroll-y` / `.scroll-x` / `.scroll-both` 三件套管行为，`--scrollbar-width` 由
滚动条统一给。`.scroll` 另行显式声明 `scroll-behavior: auto`（交给原生惯性）与
`overflow-anchor: none`（吸底由脚本按 `scrollTop` 管，不要让浏览器自己锚定）；`html, body`
用 `overscroll-behavior-y: none` 关掉整窗回弹。

**聊天轨道**：消息列与输入区共用 `.chat-grid` 的三列非对称网格——`minmax(--chat-gutter-min, 1fr)`
+ `minmax(0, --chat-column-max)` + `minmax(--outline-slot, 1fr)`。右轨锁住导航轨的占位宽
（`--outline-slot` 由已缩放的轨宽拼出来），左轨退到 `--chat-gutter-min`，中间那列上界是阅读
上限（`840px`）、下限是 `0`；宽屏时左右等宽、正文居中，窄屏时正文自己收，**与导航轨在数学上
不可能重叠**。内容一律 `grid-column: 2` 且 `min-width: 0`：宽代码块、长 URL、Mermaid 图与
表格只在各自容器里横滚，不会顶进右轨。没有导航内容时（`data-outline-active="false"`）右轨
退回最小留白，左右对称。

**无滚动条**：聊天主滚动区用 `.scroll-y-hidden`（`scrollbar-width: none` + `::-webkit-scrollbar
{ display: none }`），横向留白交给网格而不是滚动条沟槽。`.scroll-y` 对其余区域的行为一字未改。

正文（与输入框）到**窗口左缘与右缘的间距恒等**，导航轨落在右侧那段留白里：

| 主区宽 | 左留白 | 正文 | 右留白 | 导航轨 |
| ---: | ---: | ---: | ---: | :--- |
| `1270` | `215` | `840` | `215` | 右留白远端（`1226–1262`） |
| `1000` | `80` | `840` | `80` | 右留白远端（`956–992`） |
| `880` | `52` | `776` | `52` | 右留白远端（`836–872`） |
| `520` | `52` | `416` | `52` | 右留白远端（`476–512`） |

**聊天视口**：`.chat-viewport` 包住滚动区，上下各一层 40px 的渐隐（`--z-content`、不接指针），
按 `data-can-scroll-top` / `data-can-scroll-bottom` 淡入——滚到头就收掉，静止时不凭空压暗一条。
输入区上方另有一条六阶渐变（`.footer::before`，全部由 `color-mix` 从 `--bg-canvas` 派生），
消息滚到输入区边缘不再是一条硬切线。

**消息行**：`content-visibility: auto` 配 `contain-intrinsic-size: auto 64px`，屏外的行跳过布局
与绘制，`auto` 记住实测高度，滚动条长度不跳。用户消息行（导航竖轨按位置跳转）、流式行与末尾
两行不参与裁剪。代价是拖选跨过视口边界时要现渲染，这是已知取舍。

**滚动监听**一律显式声明 `passive`：不要 `preventDefault()` 的写 `true`，真要拦的（Mermaid 图
的 Ctrl+滚轮缩放）写 `false`，漏写由 `visual-contract.test.ts` 拦下。

**折叠体**：思考、工具输出与过程组收起时留在 DOM 里以保留嵌套条目的展开状态，由外层 `.fold` /
`.fold.is-open` 走 CSS Grid `0fr ↔ 1fr` 与透明度过渡（过程组走 `--dur-structural`，单条输出与
思考块走 `--dur-slow`），收起稳态由 `visibility: hidden`（配 `allow-discrete`）阻断焦点与指针命中。
展开箭头是一枚 chevron 经 `@starting-style` 从 0° 转到 90°（`--dur-slow` + `--ease-out`）。

## 7. 滚动条

滚动条是全仓唯一一处"同一个外观要落到一堆动不了的容器上"的地方：`.scroll-y` / `.scroll-x` /
`.scroll-both` 是我们自己的容器，CodeMirror 的 `.cm-scroller`、xterm 的 `.xterm-viewport`、
markstream 里画表格与代码块的节点是第三方的，DOM 不在手里，只能按类名字符串挑出来。

于是容器清单只写一遍，六条伪元素（`::-webkit-scrollbar`、`-button`、`-track`、`-corner`、
`-thumb`、`-thumb:hover`）连同"没有伪元素的引擎"那条 `@supports not` 兜底，一起嵌套在同一个
`:where(...)` 里。改清单就是改一处；拆成六段重复的选择器链既难对齐，漏一处也没有任何提示。

`--scrollbar-width` 参与三处计算：伪元素的宽高、拇指的内缩边框（`(width - thumb) / 2`），
以及 `.scroll-row` 的右内边距——所以它必须等于实际画出来的宽度，这也是这里不用标准
`scrollbar-width`（只有三档、画不出圆角拇指）而用伪元素的原因。

## 8. 迁移状态

四轮迁移已全部落地，全仓几何零存量：

| 轮次 | 范围 | 结果 |
| :--- | :--- | :--- |
| 1 | 刻度契约与纪律门禁 | 六档字号、四档行高、十档间距、四档控件高度、五档圆角、三档图标进 `:root`，与 `visual-contract.ts` 互为真值 |
| 2 | 颜色语义化 | `theme.css` 重写为 38 个角色键 × 6 套配色；阴影收成三档；焦点环画在盒子内侧；13 个死 token 删除 |
| 3 | 控件原语与图标真值 | 五个原语接管按钮、图标按钮、输入框、列表行与徽标；图标尺寸收到 `12 / 14 / 16`，描边宽度只剩一处 |
| 4 | 全仓几何清零 | 12 个样式表里最后 457 条写死数值迁到刻度；滚动条清单去重；门禁从"棘轮"升级为"全仓零债" |
| 5 | 动效、滚动与 Diff | 动效补到四档时长 + 五条曲线、拖拽冻结、代码比例行高、聊天边缘渐隐、屏外跳绘、`hidden="until-found"` 折叠、Diff 四列网格与 3px 增删条 |

增量的做法：真要调外观（不是迁移），另开一次提交，别混在结构收紧里——迁移只换取值来源，
屏幕上应当看不出差别；调外观要能被一句提交说明讲清楚。
