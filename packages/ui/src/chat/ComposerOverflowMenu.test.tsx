/**
 * 输入区 `…` 溢出菜单：根菜单、子页切换与选择回写。
 */
import type { ModelInfo } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComposerOverflowMenu, type ComposerOverflowMenuProps } from "./ComposerOverflowMenu.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MODELS: ModelInfo[] = [
	{
		provider: "openai",
		id: "gpt-5",
		name: "GPT-5",
		api: "openai-responses",
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 100_000,
		maxTokens: 8_000,
		reasoning: true,
		input: ["text"],
		thinkingLevels: ["off", "high"],
	},
	{
		provider: "deepseek",
		id: "v4",
		name: "DeepSeek V4",
		api: "openai-responses",
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 100_000,
		maxTokens: 8_000,
		reasoning: true,
		input: ["text"],
		thinkingLevels: ["off", "high"],
	},
];

function props(patch: Partial<ComposerOverflowMenuProps> = {}): ComposerOverflowMenuProps {
	return {
		isOpen: true,
		onToggle: () => {},
		onClose: () => {},
		canAddImages: true,
		onPickImages: () => {},
		canAddFiles: true,
		onPickFiles: () => ["/work/a.ts"],
		onInsertFilePaths: () => {},
		isAcp: false,
		model: MODELS[0],
		models: MODELS,
		providerAuth: { openai: true, deepseek: true },
		onModelChange: () => {},
		thinkingLevel: "high",
		thinkingLevels: ["off", "high"],
		onThinkingLevelChange: () => {},
		...patch,
	};
}

let container: HTMLElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.append(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
});

async function render(patch: Partial<ComposerOverflowMenuProps> = {}): Promise<void> {
	await act(async () => {
		root.render(createElement(ComposerOverflowMenu, props(patch)));
	});
}

function buttonWithText(text: string): HTMLButtonElement {
	const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
		(item) => item.textContent?.trim() === text,
	);
	if (button === undefined) {
		throw new Error(`button not found: ${text}`);
	}
	return button;
}

describe("输入区溢出菜单", () => {
	it("根菜单提供附件动作，并可直接触发选图与选文件", async () => {
		const onPickImages = vi.fn();
		const onPickFiles = vi.fn(() => ["/work/a.ts"]);
		const onInsertFilePaths = vi.fn();
		await render({ onPickImages, onPickFiles, onInsertFilePaths });

		await act(async () => {
			buttonWithText("添加图片").click();
		});
		expect(onPickImages).toHaveBeenCalledTimes(1);

		await act(async () => {
			buttonWithText("添加文件").click();
		});
		await act(async () => {
			await Promise.resolve();
		});
		expect(onPickFiles).toHaveBeenCalledTimes(1);
		expect(onInsertFilePaths).toHaveBeenCalledWith(["/work/a.ts"]);
	});

	it("模型与思考档位在子页选择后回写并关闭菜单", async () => {
		const onModelChange = vi.fn();
		const onThinkingLevelChange = vi.fn();
		const onClose = vi.fn();
		await render({ onModelChange, onThinkingLevelChange, onClose });

		await act(async () => {
			buttonWithText("GPT-5").click();
		});
		expect(container.textContent).toContain("选择模型");
		await act(async () => {
			buttonWithText("DeepSeek V4").click();
		});
		expect(onModelChange).toHaveBeenCalledWith(MODELS[1]);
		expect(onClose).toHaveBeenCalledTimes(1);

		// 模拟菜单关闭后重开：关闭时子页回到根菜单
		await render({ isOpen: false, onModelChange, onThinkingLevelChange, onClose });
		await render({ onModelChange, onThinkingLevelChange, onClose });
		await act(async () => {
			buttonWithText("High").click();
		});
		expect(container.textContent).toContain("选择思考档位");
		await act(async () => {
			buttonWithText("Off").click();
		});
		expect(onThinkingLevelChange).toHaveBeenCalledWith("off");
	});

	it("ACP 会话列出模式与动态配置项并在子页选择", async () => {
		const onAcpModeChange = vi.fn();
		const onClose = vi.fn();
		await render({
			isAcp: true,
			onClose,
			onAcpModeChange,
			acpMode: {
				currentModeId: "code",
				availableModes: [
					{ id: "code", name: "Code" },
					{ id: "plan", name: "Plan" },
				],
			},
		});
		await act(async () => {
			buttonWithText("Code").click();
		});
		await act(async () => {
			buttonWithText("Plan").click();
		});
		expect(onAcpModeChange).toHaveBeenCalledWith("plan");
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
