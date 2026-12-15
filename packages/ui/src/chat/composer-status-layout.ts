/**
 * 输入区底栏右侧状态文字（`tok/s` 与上下文 `%`）的自适应收起判定。
 *
 * 只有当左侧模型名与思考深度都能完整展开、且仍留足固定安全预算时才显示状态文字；
 * 同时通过滞回缓冲与固定文字宽度预算，防止流式数字变化或临界宽度引起反复跳变。
 */

/** 为 `"999.9 tok/s"`、`"100%"` 与芯片内间距预留的固定安全宽度（px）。 */
export const STATUS_LABELS_BUDGET_PX = 112;

/** 由收起恢复到展开所需的额外富余宽度（px），防止临界宽度反复震荡。 */
export const STATUS_LABELS_HYSTERESIS_PX = 20;

/** 判定是否应隐藏状态文字的输入参数。 */
export interface CompactStatusInput {
	/** `.composer-row` 可用内宽（px） */
	readonly rowWidth: number;
	/** 左侧模型/思考深度/附件按钮在完全不截断下的自然总宽（px） */
	readonly leftNaturalWidth: number;
	/** 右侧 `.composer-send` 去掉状态文字后的基础图标总宽（px） */
	readonly baseSendWidth: number;
	/** 直接子元素之间的 gap 总和（px） */
	readonly gapsWidth: number;
	/** 当前是否处于收起（仅图标）态 */
	readonly currentlyCompact: boolean;
}

/**
 * 计算下一刻是否应收起状态芯片文字。
 *
 * `rowWidth <= 0`（未布局或测试无几何环境）时保持当前态不变。
 */
export function resolveCompactStatusChips(input: CompactStatusInput): boolean {
	if (input.rowWidth <= 0) {
		return input.currentlyCompact;
	}
	const requiredWidth =
		input.leftNaturalWidth + input.baseSendWidth + STATUS_LABELS_BUDGET_PX + input.gapsWidth;
	const surplus = input.rowWidth - requiredWidth;
	if (input.currentlyCompact) {
		return surplus < STATUS_LABELS_HYSTERESIS_PX;
	}
	return surplus < 0;
}

/** 从已渲染的 `.composer-row` 读取几何并判定是否应收起状态文字。 */
export function measureComposerStatusCompact(row: HTMLElement, currentlyCompact: boolean): boolean {
	const rowWidth = row.clientWidth;
	if (rowWidth <= 0) {
		return currentlyCompact;
	}
	const children = [...row.children].filter((node): node is HTMLElement => node instanceof HTMLElement);
	if (children.length === 0) {
		return currentlyCompact;
	}

	let leftNaturalWidth = 0;
	let baseSendWidth = 0;

	for (const child of children) {
		const rectWidth = child.getBoundingClientRect().width;
		if (child.classList.contains("composer-send")) {
			let visibleLabelsWidth = 0;
			for (const label of child.querySelectorAll<HTMLElement>(".composer-status-label")) {
				const labelWidth = label.getBoundingClientRect().width;
				if (labelWidth > 0) {
					visibleLabelsWidth += labelWidth;
				}
			}
			baseSendWidth += Math.max(0, rectWidth - visibleLabelsWidth);
			continue;
		}
		let overflowWidth = 0;
		const modelLabel = child.querySelector<HTMLElement>(".composer-model-label");
		if (modelLabel !== null) {
			overflowWidth = Math.max(0, modelLabel.scrollWidth - modelLabel.clientWidth);
		}
		leftNaturalWidth += rectWidth + overflowWidth;
	}

	const rawGap = Number.parseFloat(
		window.getComputedStyle(row).columnGap || window.getComputedStyle(row).gap,
	);
	const gap = Number.isFinite(rawGap) ? rawGap : 0;
	const gapsWidth = Math.max(0, children.length - 1) * gap;

	return resolveCompactStatusChips({
		rowWidth,
		leftNaturalWidth,
		baseSendWidth,
		gapsWidth,
		currentlyCompact,
	});
}
