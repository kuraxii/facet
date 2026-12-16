/**
 * 候选列表滚动揭示辅助函数：只调整列表容器自身的 `scrollTop`，不连带滚动外层页面。
 */

/** 让高亮那一行落进可视范围，返回容器应有的 `scrollTop`。 */
export function scrollTopToReveal(
	row: { readonly top: number; readonly bottom: number },
	viewport: { readonly height: number; readonly scrollTop: number },
): number {
	if (row.top < 0) {
		return Math.max(0, viewport.scrollTop + row.top);
	}
	if (row.bottom > viewport.height) {
		return Math.max(0, viewport.scrollTop + row.bottom - viewport.height);
	}
	return viewport.scrollTop;
}

/** 把容器内指定子元素滚动进可视区，不触发页面级 `scrollIntoView`。 */
export function scrollChildIntoView(box: HTMLElement | null, childIndex: number): void {
	if (box === null || childIndex < 0) {
		return;
	}
	const row = box.children[childIndex];
	if (!(row instanceof HTMLElement)) {
		return;
	}
	const boxRect = box.getBoundingClientRect();
	const rowRect = row.getBoundingClientRect();
	const top = rowRect.top - boxRect.top - box.clientTop;
	const next = scrollTopToReveal(
		{ top, bottom: top + rowRect.height },
		{ height: box.clientHeight, scrollTop: box.scrollTop },
	);
	if (next !== box.scrollTop) {
		box.scrollTop = next;
	}
}
