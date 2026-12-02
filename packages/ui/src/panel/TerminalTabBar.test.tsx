/**
 * 全局终端标签栏组件测试。
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n/I18nProvider.tsx";
import { type TerminalHostChoice, TerminalTabBar, type TerminalTabItem } from "./TerminalTabBar.tsx";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
	document.body.innerHTML = "";
});

const TABS: readonly TerminalTabItem[] = [
	{ key: "local::t1", label: "facet", hostLabel: "本机", title: "本机 · /bin/zsh · /repo/facet" },
	{
		key: "ssh://dev::t2",
		label: "api",
		hostLabel: "开发机",
		title: "开发机 · /bin/bash · /srv/api",
		exitCode: 0,
	},
];

describe("TerminalTabBar", () => {
	it("只有本机一台主机时隐藏主机前缀，点 + 直接在该主机新建终端", () => {
		const onCreate = vi.fn();
		const hosts: readonly TerminalHostChoice[] = [{ endpoint: "local", label: "本机", isLocal: true }];
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<TerminalTabBar
						tabs={[TABS[0] as TerminalTabItem]}
						activeKey="local::t1"
						hosts={hosts}
						onSelect={() => {}}
						onClose={() => {}}
						onCreate={onCreate}
					/>
				</I18nProvider>,
			);
		});

		expect(container.querySelector(".term-tab-host")).toBeNull();
		const add = container.querySelector<HTMLButtonElement>(".term-bar-add");
		act(() => add?.click());
		expect(onCreate).toHaveBeenCalledWith("local");
		expect(document.querySelector(".term-host-menu")).toBeNull();
	});

	it("多主机时显示所属主机前缀，点 + 弹出选主机菜单并触发对应端点新建", () => {
		const onCreate = vi.fn();
		const onSelect = vi.fn();
		const onClose = vi.fn();
		const hosts: readonly TerminalHostChoice[] = [
			{ endpoint: "local", label: "本机", isLocal: true },
			{ endpoint: "ssh://dev", label: "开发机", isLocal: false },
		];
		act(() => {
			root.render(
				<I18nProvider language="zh-CN">
					<TerminalTabBar
						tabs={TABS}
						activeKey="local::t1"
						hosts={hosts}
						onSelect={onSelect}
						onClose={onClose}
						onCreate={onCreate}
					/>
				</I18nProvider>,
			);
		});

		const hostLabels = [...container.querySelectorAll(".term-tab-host")].map((node) => node.textContent);
		expect(hostLabels).toEqual(["本机", "开发机"]);
		expect(container.querySelector(".ui-badge")?.textContent).toBe("0");

		// 切换与关闭标签
		const tabButtons = [...container.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		act(() => tabButtons[1]?.click());
		expect(onSelect).toHaveBeenCalledWith("ssh://dev::t2");

		const closeButtons = [...container.querySelectorAll<HTMLButtonElement>(".workspace-tab-close")];
		act(() => closeButtons[0]?.click());
		expect(onClose).toHaveBeenCalledWith("local::t1");

		// 点 + 弹出选主机菜单，选中远程主机
		const add = container.querySelector<HTMLButtonElement>(".term-bar-add");
		act(() => add?.click());
		const menu = document.querySelector(".term-host-menu");
		expect(menu).not.toBeNull();

		const remoteOption = menu?.querySelector<HTMLButtonElement>('[data-endpoint="ssh://dev"]');
		act(() => remoteOption?.click());
		expect(onCreate).toHaveBeenCalledWith("ssh://dev");
		expect(document.querySelector(".term-host-menu")).toBeNull();
	});
});
