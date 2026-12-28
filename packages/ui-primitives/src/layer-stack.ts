/**
 * 页面层级栈的纯状态与判定逻辑。
 *
 * 模态弹层与弹层内部的悬浮菜单统一按打开顺序入栈：
 * - 栈顶唯一的原则：`Escape` 与外点关闭只作用于栈顶那一层，避免一次操作连带关掉下层弹窗或抽屉。
 * - 纯 TypeScript、不碰 React 与 DOM，供 `Modal` 与弹层菜单共同订阅和协调。
 */

/** 层级类型：模态弹层带遮罩与 `inert` 隔离；弹层内浮窗位于其上，可被外点收起。 */
export type LayerKind = "modal" | "popup";

/** 注册到页面层级栈的一条记录。 */
export interface LayerEntry {
	/** 唯一标识，每次挂载/打开生成 */
	readonly id: symbol;
	/** 层级类型 */
	readonly kind: LayerKind;
	/** 嵌套深度（外层 0、内层依次 +1），用于保证子效果先于父效果挂载时栈序依然正确 */
	readonly depth?: number;
	/** 请求关闭该层 */
	readonly onClose: () => void;
}

/** 页面层级栈接口。 */
export interface LayerStack {
	/** 推入一层到栈顶；返回移除函数 */
	push(entry: LayerEntry): () => void;
	/** 按标识移除一层 */
	remove(id: symbol): void;
	/** 当前栈顶层；栈空时为 `undefined` */
	top(): LayerEntry | undefined;
	/** 当前最顶层的模态弹层；没有模态弹层时为 `undefined` */
	topModal(): LayerEntry | undefined;
	/** 指定标识是否正好位于栈顶 */
	isTop(id: symbol): boolean;
	/** 栈内是否至少有一个打开的模态弹层 */
	hasModal(): boolean;
	/** 按从底到顶顺序返回当前全部层级快照 */
	list(): readonly LayerEntry[];
	/** 订阅栈结构变化；返回取消订阅函数 */
	subscribe(listener: () => void): () => void;
	/** 清空全部层级（测试清理用） */
	clear(): void;
}

/** 创建一个独立的页面层级栈实例。 */
export function createLayerStack(): LayerStack {
	let entries: LayerEntry[] = [];
	const listeners = new Set<() => void>();

	const notify = (): void => {
		for (const listener of listeners) {
			listener();
		}
	};

	const remove = (id: symbol): void => {
		const next = entries.filter((item) => item.id !== id);
		if (next.length === entries.length) {
			return;
		}
		entries = next;
		notify();
	};

	const push = (entry: LayerEntry): (() => void) => {
		const filtered = entries.filter((item) => item.id !== entry.id);
		const entryDepth = entry.depth ?? 0;
		const entryWeight = entry.kind === "popup" ? 1 : 0;
		// 按嵌套深度（同深度时浮窗在模态之上、同级按入栈先后）插入，避免子组件先 mount 导致栈序倒挂
		let insertAt = filtered.length;
		for (let index = 0; index < filtered.length; index += 1) {
			const current = filtered[index];
			if (current === undefined) {
				continue;
			}
			const currentDepth = current.depth ?? 0;
			const currentWeight = current.kind === "popup" ? 1 : 0;
			if (entryDepth < currentDepth || (entryDepth === currentDepth && entryWeight < currentWeight)) {
				insertAt = index;
				break;
			}
		}
		entries = [...filtered.slice(0, insertAt), entry, ...filtered.slice(insertAt)];
		notify();
		return () => remove(entry.id);
	};

	const top = (): LayerEntry | undefined => entries[entries.length - 1];

	const topModal = (): LayerEntry | undefined => {
		for (let index = entries.length - 1; index >= 0; index -= 1) {
			const item = entries[index];
			if (item?.kind === "modal") {
				return item;
			}
		}
		return undefined;
	};

	return {
		push,
		remove,
		top,
		topModal,
		isTop: (id) => top()?.id === id,
		hasModal: () => topModal() !== undefined,
		list: () => entries,
		subscribe: (listener) => {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		clear: () => {
			if (entries.length === 0) {
				return;
			}
			entries = [];
			notify();
		},
	};
}

/** 全局共享的页面层级栈。 */
export const pageLayerStack = createLayerStack();

/**
 * 判定某个模态弹层的遮罩点击是否应当关闭该弹层。
 *
 * 只有该模态弹层本身就是栈顶时才允许点遮罩关闭；若它上方还开着悬浮菜单等子层，
 * 第一次点外部应只收起上方子层，保住表单草稿不被误关。
 */
export function canCloseOnScrim(stack: LayerStack, modalId: symbol): boolean {
	return stack.isTop(modalId);
}

/** 判定某一层在当前键盘事件下是否应当响应 `Escape`。 */
export function shouldHandleLayerEscape(stack: LayerStack, id: symbol, defaultPrevented: boolean): boolean {
	return !defaultPrevented && stack.isTop(id);
}
