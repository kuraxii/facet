/**
 * 全局终端标签页。
 *
 * 顶部是一条跨主机的终端标签栏（右侧 `+` 在多主机时可选本地或远程主机新建），下方为每个
 * 存活终端保留各自的 `TerminalView` 并仅切换显隐，切走标签、切换工作区工具或切换会话都不
 * 卸载实例、不丢 PTY 与回滚。只有点内层终端标签的 `×` 才真正终止对应终端进程。
 */
import { type QuoteSelectionInput, TerminalTabBar, type TerminalTabItem, useI18n } from "@facet/ui";
import { StateNote } from "@facet/ui/primitives";
import { TerminalView, type TerminalViewHandle } from "@facet/ui-terminal";
import { type ReactNode, useEffect, useMemo, useRef } from "react";
import type { GlobalTerminals } from "../../hooks/useGlobalTerminals.ts";
import { LOCAL_TARGET } from "../../host-connection.ts";
import { useHostRegistry } from "../../host-context.tsx";
import { reconcileTerminalLayout, terminalNodeKey, terminalRootContaining } from "../../terminal-layout.ts";
import { terminalShortName } from "../../terminal-tabs.ts";
import { TerminalPaneLayout } from "./terminal-pane-layout.tsx";

/** 终端标签页的参数。 */
export interface TerminalTabProps {
	/** 全局终端域 */
	readonly terminals: GlobalTerminals;
	/** 点 `+` 在指定主机新建终端（由外层补足当前主机的上下文目录） */
	readonly onCreateTerminal: (endpoint: string) => void;
	/** 工作区当前是否停留在终端标签页 */
	readonly isActive: boolean;
	/** 复制终端选中内容 */
	readonly copyText?: ((text: string) => void) | undefined;
	/** 把终端选区转为结构化引文 */
	readonly onQuoteSelection?: ((quote: QuoteSelectionInput) => void) | undefined;
	/** 可选顶栏左侧标题（仅主栏底部终端传入） */
	readonly title?: string | undefined;
	/** 可选顶栏右侧收起按钮回调（仅主栏底部终端传入） */
	readonly onDismiss?: (() => void) | undefined;
	/** 底部终端当前是否最大化占满主栏 */
	readonly isMaximized?: boolean | undefined;
	/** 可选最大化/还原切换回调（仅主栏底部终端传入） */
	readonly onToggleMaximize?: (() => void) | undefined;
}

/** 全局多主机终端视图。 */
export function TerminalTab({
	terminals,
	onCreateTerminal,
	isActive,
	copyText,
	onQuoteSelection,
	title,
	onDismiss,
	isMaximized,
	onToggleMaximize,
}: TerminalTabProps): ReactNode {
	const { t } = useI18n();
	const hosts = useHostRegistry();
	const viewRefs = useRef(new Map<string, TerminalViewHandle>());

	const layout = reconcileTerminalLayout(
		terminals.layout,
		terminals.entries.map((entry) => entry.key),
	);
	const activeGroupKey = terminalRootContaining(layout, terminals.activeKey);
	const activeGroupTabKey = activeGroupKey === undefined ? undefined : terminalNodeKey(activeGroupKey);

	const tabs: TerminalTabItem[] = useMemo(
		() =>
			layout.flatMap((root) => {
				const entry = terminals.entries.find((item) => item.key === terminalNodeKey(root));
				if (entry === undefined) {
					return [];
				}
				return [
					{
						key: terminalNodeKey(root),
						label: terminalShortName(entry.info),
						hostLabel: entry.hostLabel,
						...(entry.info.exit === null ? {} : { exitCode: entry.info.exit.exitCode }),
					},
				];
			}),
		[layout, terminals.entries],
	);

	// 切回终端视图或切换选中的终端标签时，把键盘焦点交回当前可见的 xterm 实例
	useEffect(() => {
		if (!isActive || terminals.activeKey === undefined) {
			return;
		}
		viewRefs.current.get(terminals.activeKey)?.focus();
	}, [isActive, terminals.activeKey]);

	return (
		<div className="workspace-term-panel">
			<TerminalTabBar
				tabs={tabs}
				activeKey={activeGroupTabKey}
				hosts={terminals.hostChoices}
				onSelect={terminals.selectTerminalGroup}
				onClose={(key) => void terminals.closeTerminalGroup(key)}
				onCreate={onCreateTerminal}
				title={title}
				onDismiss={onDismiss}
				isMaximized={isMaximized}
				onToggleMaximize={onToggleMaximize}
			/>
			<div className="workspace-term-stage">
				{terminals.entries.length === 0 ? (
					<StateNote align="center">{t("terminal.empty")}</StateNote>
				) : (
					<TerminalPaneLayout
						layout={layout}
						activeKey={terminals.activeKey}
						renderPane={(key) => {
							const entry = terminals.entries.find((item) => item.key === key);
							if (entry === undefined) {
								return null;
							}
							const runtime =
								entry.endpoint === LOCAL_TARGET ? hosts.localRuntime : hosts.registry.get(entry.endpoint);
							if (runtime === undefined) {
								return null;
							}
							return (
								<TerminalView
									ref={(handle) => {
										if (handle === null) {
											viewRefs.current.delete(entry.key);
										} else {
											viewRefs.current.set(entry.key, handle);
										}
									}}
									terminalId={entry.info.id}
									client={runtime.terminalClient}
									appearance={terminals.appearance}
									onExit={(code) => terminals.markExited(entry.key, code)}
									onClosed={() => terminals.handleClosed(entry.key)}
									onCopy={copyText}
									onQuote={onQuoteSelection}
									onSplit={(direction) => {
										void terminals.splitTerminal(entry.key, direction);
									}}
									onCloseTerminal={() => {
										void terminals.closeTerminal(entry.key);
									}}
									onActivate={() => terminals.selectTerminal(entry.key)}
								/>
							);
						}}
					/>
				)}
			</div>
		</div>
	);
}
