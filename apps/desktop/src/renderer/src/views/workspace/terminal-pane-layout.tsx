/**
 * 终端分屏布局的渲染外壳。
 *
 * 每个根节点是一组终端；当前激活终端所在的根节点可见，其余根节点保持挂载但隐藏，
 * 切换标签时 xterm 实例不卸载。分裂节点按方向排成左右或上下两块。
 */
import type { ReactNode } from "react";
import {
	type TerminalLayout,
	type TerminalLayoutNode,
	terminalNodeKey,
	terminalRootContaining,
} from "../../terminal-layout.ts";

/** 终端分屏布局参数。 */
export interface TerminalPaneLayoutProps {
	/** 布局根节点列表 */
	readonly layout: TerminalLayout;
	/** 当前激活终端键 */
	readonly activeKey: string | undefined;
	/** 按终端键渲染对应的终端视图 */
	readonly renderPane: (key: string) => ReactNode;
}

function renderNode(node: TerminalLayoutNode, renderPane: (key: string) => ReactNode): ReactNode {
	if (node.kind === "leaf") {
		return (
			<div key={node.key} className="workspace-term" data-terminal-key={node.key}>
				{renderPane(node.key)}
			</div>
		);
	}
	return (
		<div
			key={`split:${terminalNodeKey(node)}`}
			className={node.direction === "horizontal" ? "term-split is-horizontal" : "term-split is-vertical"}
		>
			{renderNode(node.first, renderPane)}
			{renderNode(node.second, renderPane)}
		</div>
	);
}

/** 渲染终端分屏布局。 */
export function TerminalPaneLayout({ layout, activeKey, renderPane }: TerminalPaneLayoutProps): ReactNode {
	const activeRoot = terminalRootContaining(layout, activeKey);
	return (
		<>
			{layout.map((root) => (
				<div
					key={`root:${terminalNodeKey(root)}`}
					className={root === activeRoot ? "workspace-term-root" : "workspace-term-root is-inactive"}
				>
					{renderNode(root, renderPane)}
				</div>
			))}
		</>
	);
}
