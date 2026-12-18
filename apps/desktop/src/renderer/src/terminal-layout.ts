/**
 * 终端分屏布局的纯状态逻辑。
 *
 * 每个根节点对应终端标签栏里的一组终端；未分屏时根节点是一片叶子，分屏后根节点变成带方向
 * 的分裂树。终端清单变化时按叶子键增删根节点，关闭一个终端后空出来的分裂层自动折叠。
 */
import type { TerminalSplitDirection } from "@facet/ui-terminal";

/** 布局树的叶子：一个终端。 */
export interface TerminalLayoutLeaf {
	readonly kind: "leaf";
	/** 终端全局键 */
	readonly key: string;
}

/** 布局树的分裂节点。 */
export interface TerminalLayoutSplit {
	readonly kind: "split";
	/** 分裂方向：horizontal 左右并排，vertical 上下排列 */
	readonly direction: TerminalSplitDirection;
	/** 第一块区域 */
	readonly first: TerminalLayoutNode;
	/** 第二块区域 */
	readonly second: TerminalLayoutNode;
}

/** 布局树节点。 */
export type TerminalLayoutNode = TerminalLayoutLeaf | TerminalLayoutSplit;

/** 终端页的全部根节点，按标签栏顺序排列。 */
export type TerminalLayout = readonly TerminalLayoutNode[];

function leaf(key: string): TerminalLayoutLeaf {
	return { kind: "leaf", key };
}

/** 取节点下最左侧叶子的键，用于渲染时保持稳定的节点 key。 */
export function terminalNodeKey(node: TerminalLayoutNode): string {
	if (node.kind === "leaf") {
		return node.key;
	}
	return terminalNodeKey(node.first);
}

/** 节点包含的终端键集合。 */
export function terminalNodeKeys(node: TerminalLayoutNode): string[] {
	if (node.kind === "leaf") {
		return [node.key];
	}
	return [...terminalNodeKeys(node.first), ...terminalNodeKeys(node.second)];
}

/** 节点是否包含指定终端键。 */
export function terminalNodeContains(node: TerminalLayoutNode, key: string): boolean {
	if (node.kind === "leaf") {
		return node.key === key;
	}
	return terminalNodeContains(node.first, key) || terminalNodeContains(node.second, key);
}

/** 找到包含指定终端的根节点。 */
export function terminalRootContaining(
	layout: TerminalLayout,
	key: string | undefined,
): TerminalLayoutNode | undefined {
	if (key === undefined) {
		return layout[0];
	}
	return layout.find((root) => terminalNodeContains(root, key)) ?? layout[0];
}

function pruneNode(node: TerminalLayoutNode, valid: ReadonlySet<string>): TerminalLayoutNode | undefined {
	if (node.kind === "leaf") {
		return valid.has(node.key) ? node : undefined;
	}
	const first = pruneNode(node.first, valid);
	const second = pruneNode(node.second, valid);
	if (first === undefined) {
		return second;
	}
	if (second === undefined) {
		return first;
	}
	if (first === node.first && second === node.second) {
		return node;
	}
	return { kind: "split", direction: node.direction, first, second };
}

/**
 * 让布局与终端清单一致：删除已消失的终端、折叠空掉的分裂节点，并把新终端作为独立根节点
 * 追加到末尾。没有变化时返回原引用，避免无谓重渲染。
 */
export function reconcileTerminalLayout(layout: TerminalLayout, keys: readonly string[]): TerminalLayout {
	const valid = new Set(keys);
	const next: TerminalLayoutNode[] = [];
	for (const root of layout) {
		const pruned = pruneNode(root, valid);
		if (pruned !== undefined) {
			next.push(pruned);
		}
	}
	const present = new Set(next.flatMap((root) => terminalNodeKeys(root)));
	for (const key of keys) {
		if (!present.has(key)) {
			next.push(leaf(key));
			present.add(key);
		}
	}
	if (next.length === layout.length && next.every((root, index) => root === layout[index])) {
		return layout;
	}
	return next;
}

function splitInNode(
	node: TerminalLayoutNode,
	targetKey: string,
	newKey: string,
	direction: TerminalSplitDirection,
): { node: TerminalLayoutNode; changed: boolean } {
	if (node.kind === "leaf") {
		if (node.key !== targetKey) {
			return { node, changed: false };
		}
		return {
			node: { kind: "split", direction, first: node, second: leaf(newKey) },
			changed: true,
		};
	}
	const first = splitInNode(node.first, targetKey, newKey, direction);
	if (first.changed) {
		return {
			node: { kind: "split", direction: node.direction, first: first.node, second: node.second },
			changed: true,
		};
	}
	const second = splitInNode(node.second, targetKey, newKey, direction);
	if (second.changed) {
		return {
			node: { kind: "split", direction: node.direction, first: node.first, second: second.node },
			changed: true,
		};
	}
	return { node, changed: false };
}

/**
 * 把新终端插到目标终端所在根节点的目标叶子上，形成二分屏。
 * 目标不在布局里或新终端已存在时返回原引用。
 */
export function splitTerminalPane(
	layout: TerminalLayout,
	targetKey: string,
	newKey: string,
	direction: TerminalSplitDirection,
): TerminalLayout {
	if (targetKey === newKey || layout.some((root) => terminalNodeContains(root, newKey))) {
		return layout;
	}
	const index = layout.findIndex((root) => terminalNodeContains(root, targetKey));
	if (index < 0) {
		return layout;
	}
	const root = layout[index];
	if (root === undefined) {
		return layout;
	}
	const result = splitInNode(root, targetKey, newKey, direction);
	if (!result.changed) {
		return layout;
	}
	return [...layout.slice(0, index), result.node, ...layout.slice(index + 1)];
}
