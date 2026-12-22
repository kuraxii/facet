import type { UiPrompt, UiResponse } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ExtensionPromptCard } from "./ExtensionPromptCard.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function render(prompt: UiPrompt, canRespond = true): string {
	return renderToStaticMarkup(
		createElement(ExtensionPromptCard, { prompt, canRespond, onRespond: async () => {} }),
	);
}

describe("扩展交互卡片", () => {
	it("选择是单选列表，未选中时提交不可用", () => {
		const html = render({
			kind: "select",
			requestId: "u1",
			title: "接下来怎么处理？\n\n已核实的内容。",
			options: ["写入报告", "暂不修改"],
		});
		expect(html).toContain('role="radiogroup"');
		expect(html.match(/type="radio"/g)).toHaveLength(2);
		expect(html).toContain("接下来怎么处理？");
		expect(html).toContain("已核实的内容。");
		expect(html).not.toContain('type="search"');
		expect(html).toMatch(/data-extension-submit[^>]*disabled/);
	});

	it("关闭与提交按钮都在卡片底部，确认请求给正文", () => {
		const html = render({ kind: "confirm", requestId: "u2", title: "确认操作", message: "写入文件。" });
		expect(html).toContain("data-extension-actions");
		expect(html).toContain("关闭");
		expect(html).toContain("提交");
		expect(html).toContain("写入文件。");
		expect(html).not.toContain("<dialog");
	});

	it("重复选项只展示一项，扩展给的控制字符显示为文本", () => {
		const html = render({ kind: "select", requestId: "u3", title: "<b>标题</b>", options: ["A", "A"] });
		expect(html.match(/type="radio"/g)).toHaveLength(1);
		expect(html).toContain("&lt;b&gt;标题&lt;/b&gt;");
	});

	it("多行编辑保留完整预填内容", () => {
		const html = render({ kind: "editor", requestId: "u4", title: "编辑", prefill: "  第一行\n\n第三行  " });
		expect(html).toContain("  第一行\n\n第三行  ");
	});

	it("结构化请求按题显示标签页、单选或多选与备注", () => {
		const html = render({
			kind: "form",
			requestId: "u6",
			title: "选择项目",
			questions: [
				{
					id: "p1",
					title: "选择项目",
					body: "两个候选",
					choices: [{ label: "A", description: "写入报告" }, { label: "B" }],
				},
				{ id: "p2", title: "补充", multiple: true, choices: [{ label: "X" }, { label: "Y" }] },
			],
		});
		expect(html.match(/role="tab"/g)).toHaveLength(2);
		expect(html.match(/data-extension-tab-dot/g)).toHaveLength(2);
		expect(html).toContain('type="radio"');
		expect(html).not.toContain('type="checkbox"');
		expect(html).toContain("写入报告");
		expect(html).toContain('placeholder="备注"');
		expect(html).not.toContain("<kbd>");
	});

	it("结构化题目显示标签、预览与自定义答案入口", () => {
		const html = render({
			kind: "form",
			requestId: "u8",
			title: "选择模板",
			questions: [
				{
					id: "p1",
					header: "模板",
					title: "选择模板",
					allowCustom: true,
					choices: [
						{ label: "空白", description: "只建目录", preview: "目录树" },
						{ label: "示例", description: "带示例代码" },
					],
				},
			],
		});
		expect(html).toContain("模板");
		expect(html).toContain("data-extension-preview");
		expect(html).toContain("目录树");
		expect(html).toContain("Type something.");
		expect(html).not.toContain("data-extension-custom-input");
	});

	it("多选题目使用复选框", () => {
		const html = render({
			kind: "form",
			requestId: "u7",
			title: "补充",
			questions: [{ id: "p1", title: "补充", multiple: true, choices: [{ label: "X" }] }],
		});
		expect(html).toContain('type="checkbox"');
		expect(html).not.toContain('type="radio"');
	});

	it("只读端显示预览，没有提交入口", () => {
		const html = render({ kind: "select", requestId: "u5", title: "选择", options: ["A", "B"] }, false);
		expect(html).toContain("data-extension-preview-card");
		expect(html).not.toContain("<button");
		expect(html).toContain("A");
	});

	it("多题表单未到最后一题时显示下一题，到达最后一题后显示提交", () => {
		const html = render({
			kind: "form",
			requestId: "u9",
			title: "步骤",
			questions: [
				{ id: "q1", header: "第一题", title: "第一题", choices: [{ label: "A" }] },
				{ id: "q2", header: "第二题", title: "第二题", choices: [{ label: "B" }] },
			],
		});
		expect(html).toContain("下一题");
		expect(html).not.toContain(">提交<");
	});

	it("尾部只有纯备注标签时，最后一道选择题直接显示提交", () => {
		const html = render({
			kind: "form",
			requestId: "u10",
			title: "单题加备注",
			questions: [
				{ id: "q1", header: "方向", title: "方向", choices: [{ label: "A" }] },
				{ id: "note", header: "备注", title: "补充备注", choices: [] },
			],
		});
		expect(html).toContain("提交");
		expect(html).not.toContain("下一题");
	});

	it("点击下一题切换到最后一题并变为提交，再点击触发 form 提交", async () => {
		const onRespond = vi.fn<(response: UiResponse) => Promise<void>>().mockResolvedValue(undefined);
		const host = document.createElement("div");
		document.body.append(host);
		const root = createRoot(host);
		try {
			act(() => {
				root.render(
					createElement(ExtensionPromptCard, {
						prompt: {
							kind: "form",
							requestId: "u11",
							title: "两题",
							questions: [
								{ id: "q1", header: "第一题", title: "第一题", choices: [{ label: "A" }] },
								{ id: "q2", header: "第二题", title: "第二题", choices: [{ label: "B" }] },
							],
						},
						canRespond: true,
						onRespond,
					}),
				);
			});
			const button = host.querySelector<HTMLButtonElement>("[data-extension-submit]");
			expect(button?.textContent).toBe("下一题");

			act(() => {
				button?.click();
			});
			expect(onRespond).not.toHaveBeenCalled();
			expect(button?.textContent).toBe("提交");

			await act(async () => {
				button?.click();
				await Promise.resolve();
			});
			expect(onRespond).toHaveBeenCalledTimes(1);
			expect(onRespond.mock.calls[0]?.[0].kind).toBe("form");
		} finally {
			act(() => root.unmount());
			host.remove();
		}
	});
});
