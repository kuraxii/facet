/**
 * 控件原语的结构与属性透传。
 *
 * 这几条要盯住的是"不会把交互弄坏"的部分：`type` 缺省不提交表单、变体与档位落在 `data-*`
 * 上、禁用与选中态真的到 DOM 上、其余原生属性（事件、`aria-*`、`data-*`）原样透传。
 * 外观由 `styles/primitives.css` 决定，这里不查几何。
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Badge } from "./Badge.tsx";
import { Button, type ButtonProps } from "./Button.tsx";
import { Checkbox } from "./Checkbox.tsx";
import { ChipButton } from "./ChipButton.tsx";
import { Disclosure } from "./Disclosure.tsx";
import { IconButton } from "./IconButton.tsx";
import { Input } from "./Input.tsx";
import { ListRow } from "./ListRow.tsx";
import { MenuItem } from "./MenuItem.tsx";
import { PressButton } from "./PressButton.tsx";
import { Segmented } from "./Segmented.tsx";
import { SplitButton } from "./SplitButton.tsx";
import { StateNote } from "./StateNote.tsx";
import { StatusDot } from "./StatusDot.tsx";
import { Switch } from "./Switch.tsx";
import { TabButton } from "./TabButton.tsx";
import { Textarea } from "./Textarea.tsx";

describe("Button", () => {
	it("缺省是次级按钮、md 档，并且 type=button 不提交表单", () => {
		const html = renderToStaticMarkup(createElement(Button, null, "保存"));
		expect(html).toContain('class="ui-btn"');
		expect(html).toContain('data-variant="secondary"');
		expect(html).toContain('data-size="md"');
		expect(html).toContain('type="button"');
		expect(html).toContain("保存");
	});

	it("变体、档位与 armed 落在属性上，业务类名接在后面", () => {
		const html = renderToStaticMarkup(
			createElement(
				Button,
				{ variant: "danger", size: "sm", armed: true, className: "prov-foot-danger" },
				"删除",
			),
		);
		expect(html).toContain('class="ui-btn prov-foot-danger"');
		expect(html).toContain('data-variant="danger"');
		expect(html).toContain('data-size="sm"');
		expect(html).toContain('data-armed="true"');
	});

	it("原生属性透传：aria、disabled 与自定义 data-*", () => {
		// `data-*` 不在组件的 props 类型里，但运行期靠 `...rest` 原样落到 DOM 上，
		// 这里就是要确认这条通道没被拦掉
		const props = {
			disabled: true,
			"aria-label": "确认删除",
			"data-testid": "ok",
			onClick: () => {},
		} as unknown as ButtonProps;
		const html = renderToStaticMarkup(createElement(Button, props));
		expect(html).toContain("disabled");
		expect(html).toContain('aria-label="确认删除"');
		expect(html).toContain('data-testid="ok"');
	});

	it("表单提交按钮可以显式要回 type=submit", () => {
		const html = renderToStaticMarkup(createElement(Button, { type: "submit" }, "提交"));
		expect(html).toContain('type="submit"');
	});

	it("支持 xs 紧凑档位", () => {
		const html = renderToStaticMarkup(createElement(Button, { size: "xs" }, "重试"));
		expect(html).toContain('data-size="xs"');
	});
});

describe("IconButton", () => {
	it("缺省 ghost / sm / type=button，带可访问名", () => {
		const html = renderToStaticMarkup(createElement(IconButton, { "aria-label": "关闭" }, "×"));
		expect(html).toContain('class="ui-icon-btn"');
		expect(html).toContain('data-variant="ghost"');
		expect(html).toContain('data-size="sm"');
		expect(html).toContain('type="button"');
		expect(html).toContain('aria-label="关闭"');
	});

	it("选中态与圆角档位走属性，不堆类名", () => {
		const html = renderToStaticMarkup(
			createElement(IconButton, {
				"aria-label": "发送",
				variant: "primary",
				size: "md",
				radius: "lg",
				active: true,
			}),
		);
		expect(html).toContain('data-variant="primary"');
		expect(html).toContain('data-size="md"');
		expect(html).toContain('data-radius="lg"');
		expect(html).toContain('data-active="true"');

		const pillHtml = renderToStaticMarkup(
			createElement(IconButton, {
				"aria-label": "发送",
				variant: "primary",
				size: "md",
				radius: "pill",
			}),
		);
		expect(pillHtml).toContain('data-radius="pill"');
	});
});

describe("Input", () => {
	it("缺省 default / md，接住原生输入属性", () => {
		const html = renderToStaticMarkup(
			createElement(Input, { value: "abc", onChange: () => {}, placeholder: "标识", "aria-label": "标识" }),
		);
		expect(html).toContain('class="ui-input"');
		expect(html).toContain('data-variant="default"');
		expect(html).toContain('data-size="md"');
		expect(html).toContain('placeholder="标识"');
		expect(html).toContain('value="abc"');
	});

	it("invalid 同时给边框状态与 aria-invalid", () => {
		const html = renderToStaticMarkup(createElement(Input, { invalid: true, "aria-label": "密钥" }));
		expect(html).toContain('data-invalid="true"');
		expect(html).toContain('aria-invalid="true"');
	});

	it("ghost 变体用于已经带框的容器", () => {
		const html = renderToStaticMarkup(
			createElement(Input, { variant: "ghost", size: "lg", "aria-label": "搜索" }),
		);
		expect(html).toContain('data-variant="ghost"');
		expect(html).toContain('data-size="lg"');
	});
});

describe("Textarea", () => {
	it("缺省 default / autoSize，自带 ui-textarea 与 scroll-y", () => {
		const html = renderToStaticMarkup(
			createElement(Textarea, { value: "多行内容", onChange: () => {}, "aria-label": "简介" }),
		);
		expect(html).toContain('class="ui-input ui-textarea scroll-y"');
		expect(html).toContain('data-variant="default"');
		expect(html).toContain('data-autosize="true"');
		expect(html).toContain("多行内容");
	});

	it("支持 ghost 变体、关闭 autoSize 与 invalid 标记", () => {
		const html = renderToStaticMarkup(
			createElement(Textarea, {
				variant: "ghost",
				autoSize: false,
				invalid: true,
				className: "custom",
				"aria-label": "提示词",
			}),
		);
		expect(html).toContain('class="ui-input ui-textarea scroll-y custom"');
		expect(html).toContain('data-variant="ghost"');
		expect(html).not.toContain('data-autosize="true"');
		expect(html).toContain('data-invalid="true"');
		expect(html).toContain('aria-invalid="true"');
	});
});

describe("Switch / Checkbox / StatusDot", () => {
	it("Switch 输出 role=switch、aria-checked 与 ui-switch", () => {
		const html = renderToStaticMarkup(createElement(Switch, { checked: true, "aria-label": "启用" }));
		expect(html).toContain('role="switch"');
		expect(html).toContain('aria-checked="true"');
		expect(html).toContain('class="ui-switch"');
	});

	it("Checkbox 输出 type=checkbox 与 ui-checkbox", () => {
		const html = renderToStaticMarkup(createElement(Checkbox, { checked: false, onChange: () => {} }));
		expect(html).toContain('type="checkbox"');
		expect(html).toContain('class="ui-checkbox"');
	});

	it("StatusDot 输出语义 tone 与可选 pulse", () => {
		const html = renderToStaticMarkup(createElement(StatusDot, { tone: "warn", pulse: true }));
		expect(html).toContain('class="ui-status-dot is-pulse"');
		expect(html).toContain('data-tone="warn"');
		expect(html).toContain('aria-hidden="true"');
	});
});

describe("ListRow", () => {
	it("缺省是 div 行，带档位与交互标记", () => {
		const html = renderToStaticMarkup(createElement(ListRow, null, "一行"));
		expect(html).toContain('class="ui-row"');
		expect(html).toContain('data-size="sm"');
		expect(html).toContain('data-variant="list"');
		expect(html).toContain('data-interactive="true"');
	});

	it("as=button 的行是 type=button，不会被当成提交按钮", () => {
		const html = renderToStaticMarkup(createElement(ListRow, { as: "button", onClick: () => {} }, "会话"));
		expect(html).toContain("<button");
		expect(html).toContain('type="button"');
	});

	it("选中与激活落在属性上，菜单项用另一档圆角", () => {
		const html = renderToStaticMarkup(
			createElement(ListRow, { variant: "menu", selected: true, active: true }),
		);
		expect(html).toContain('data-variant="menu"');
		expect(html).toContain('data-selected="true"');
		expect(html).toContain('data-active="true"');
	});

	it("as=li 给菜单列表用，interactive=false 时不挂悬停", () => {
		const html = renderToStaticMarkup(createElement(ListRow, { as: "li", interactive: false }));
		expect(html).toContain("<li");
		expect(html).toContain('data-interactive="false"');
	});
});

describe("Badge", () => {
	it("缺省中性胶囊", () => {
		const html = renderToStaticMarkup(createElement(Badge, null, "3"));
		expect(html).toContain('class="ui-badge"');
		expect(html).toContain('data-variant="neutral"');
		expect(html).toContain('data-shape="pill"');
	});

	it("语义变体与标签形走属性", () => {
		const html = renderToStaticMarkup(createElement(Badge, { variant: "accent", shape: "tag" }, "自定义"));
		expect(html).toContain('data-variant="accent"');
		expect(html).toContain('data-shape="tag"');
	});
});

describe("MenuItem", () => {
	it("缺省 menuitem / default / type=button", () => {
		const html = renderToStaticMarkup(createElement(MenuItem, null, "复制"));
		expect(html).toContain('class="ui-menu-item"');
		expect(html).toContain('type="button"');
		expect(html).toContain('role="menuitem"');
		expect(html).toContain('data-tone="default"');
	});

	it("支持 danger 语义色与 selected 态", () => {
		const html = renderToStaticMarkup(
			createElement(MenuItem, { tone: "danger", selected: true, className: "extra" }, "删除"),
		);
		expect(html).toContain('class="ui-menu-item extra"');
		expect(html).toContain('data-tone="danger"');
		expect(html).toContain('data-selected="true"');
	});
});

describe("Disclosure", () => {
	it("默认渲染旋转箭头并同步 aria-expanded 与 data-open", () => {
		const closedHtml = renderToStaticMarkup(createElement(Disclosure, { open: false }, "高级选项"));
		expect(closedHtml).toContain('class="ui-disclosure"');
		expect(closedHtml).toContain('aria-expanded="false"');
		expect(closedHtml).toContain('data-size="sm"');
		expect(closedHtml).toContain("ui-disclosure-chevron");
		expect(closedHtml).not.toContain('data-open="true"');

		const openHtml = renderToStaticMarkup(
			createElement(Disclosure, { open: true, size: "md", indicator: false }, "展开"),
		);
		expect(openHtml).toContain('aria-expanded="true"');
		expect(openHtml).toContain('data-open="true"');
		expect(openHtml).toContain('data-size="md"');
		expect(openHtml).not.toContain("ui-disclosure-chevron");
	});
});

describe("Segmented", () => {
	it("渲染 radiogroup 与各选项的选中状态", () => {
		const html = renderToStaticMarkup(
			createElement(Segmented<"day" | "week">, {
				ariaLabel: "周期",
				variant: "pill",
				size: "md",
				value: "week",
				onChange: () => {},
				options: [
					{ value: "day", label: "每天" },
					{ value: "week", label: "每周" },
				],
			}),
		);
		expect(html).toContain('role="radiogroup"');
		expect(html).toContain('aria-label="周期"');
		expect(html).toContain('data-variant="pill"');
		expect(html).toContain('data-size="md"');
		expect(html).toContain('aria-checked="true"');
		expect(html).toContain('data-selected="true"');
	});
});

describe("ChipButton / TabButton / PressButton", () => {
	it("ChipButton 缺省 class=chip、type=button，active 写入 data-active", () => {
		const html = renderToStaticMarkup(createElement(ChipButton, { active: true }, "main"));
		expect(html).toContain('type="button"');
		expect(html).toContain('class="chip"');
		expect(html).toContain('data-active="true"');
	});

	it("TabButton 输出 role=tab 与 aria-selected / data-selected", () => {
		const html = renderToStaticMarkup(
			createElement(TabButton, { selected: true, className: "workspace-tab" }, "文件"),
		);
		expect(html).toContain('type="button"');
		expect(html).toContain('role="tab"');
		expect(html).toContain('aria-selected="true"');
		expect(html).toContain('data-selected="true"');
	});

	it("PressButton 保持无样式底座并输出 type=button", () => {
		const html = renderToStaticMarkup(createElement(PressButton, { className: "md-image" }, "img"));
		expect(html).toContain('type="button"');
		expect(html).toContain('class="md-image"');
	});
});

describe("StateNote", () => {
	it("缺省为 muted 左对齐状态提示", () => {
		const html = renderToStaticMarkup(createElement(StateNote, null, "暂无数据"));
		expect(html).toContain('class="ui-state-note"');
		expect(html).toContain('data-tone="muted"');
		expect(html).toContain('data-align="start"');
		expect(html).toContain("暂无数据");
	});

	it("支持 error 语义、居中对齐与行内操作槽", () => {
		const html = renderToStaticMarkup(
			createElement(
				StateNote,
				{ tone: "error", align: "center", action: createElement(Button, { size: "xs" }, "重试") },
				"加载失败",
			),
		);
		expect(html).toContain('data-tone="error"');
		expect(html).toContain('data-align="center"');
		expect(html).toContain('class="ui-state-note-action"');
		expect(html).toContain("重试");
	});
});

describe("SplitButton", () => {
	it("缺省为 group 语义、outline 变体、sm 档与 md 圆角", () => {
		const html = renderToStaticMarkup(createElement(SplitButton, null, "actions"));
		expect(html).toContain('role="group"');
		expect(html).toContain('class="ui-split-btn"');
		expect(html).toContain('data-variant="outline"');
		expect(html).toContain('data-size="sm"');
		expect(html).toContain('data-radius="md"');
	});

	it("支持 primary 变体、pill 圆角与业务类名透传", () => {
		const html = renderToStaticMarkup(
			createElement(SplitButton, { variant: "primary", size: "md", radius: "pill", className: "git-split" }),
		);
		expect(html).toContain('class="ui-split-btn git-split"');
		expect(html).toContain('data-variant="primary"');
		expect(html).toContain('data-size="md"');
		expect(html).toContain('data-radius="pill"');
	});

	it("支持 ghost 变体、xs 档位与 open 展开态属性", () => {
		const html = renderToStaticMarkup(
			createElement(SplitButton, { variant: "ghost", size: "xs", open: true }),
		);
		expect(html).toContain('data-variant="ghost"');
		expect(html).toContain('data-size="xs"');
		expect(html).toContain('data-open="true"');
	});
});
