/**
 * CodeMirror 6 结构化内联引用偏移引擎。
 *
 * 负责 `mentionsField` 偏移同步（`mapPos(start, 1)` / `mapPos(end, -1)` 边界不粘黏）、
 * `atomicRanges` + `transactionFilter` 触碰整块删除扩张，以及基于 `StateEffect` + `invertedEffects`
 * 的胶囊撤销/重做闭环。
 */
import { invertedEffects, isolateHistory } from "@codemirror/commands";
import {
	type Annotation,
	type ChangeSet,
	EditorSelection,
	EditorState,
	type Extension,
	StateEffect,
	StateField,
	Transaction,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { TextMention } from "@facet/protocol";

/** 插入一条内联胶囊引用。 */
export const addMentionEffect = StateEffect.define<TextMention>();

/** 删除一条内联胶囊引用（携带删除前 `tr.startState` 下的精确区间，供 `undo` 还原）。 */
export const removeMentionEffect = StateEffect.define<TextMention>();

/** 整份替换当前文档关联的 `mentions`（用于切草稿、回退还原、清空等外部同步）。 */
export const setMentionsEffect = StateEffect.define<readonly TextMention[]>();

interface EditOp {
	from: number;
	to: number;
	insert: string;
}

/** 归一化 `mentions`：过滤非法/越界区间，按起始偏移升序并保证不重叠。 */
export function normalizeMentions(mentions: readonly TextMention[], docLength: number): TextMention[] {
	if (mentions.length === 0) {
		return [];
	}
	const sorted = [...mentions]
		.filter(
			(item) =>
				Number.isInteger(item.start) &&
				Number.isInteger(item.end) &&
				item.start >= 0 &&
				item.end > item.start &&
				item.end <= docLength &&
				item.refId.length > 0,
		)
		.sort((left, right) => left.start - right.start || left.end - right.end);

	const result: TextMention[] = [];
	let cursor = 0;
	for (const item of sorted) {
		if (item.start < cursor) {
			continue;
		}
		result.push({ start: item.start, end: item.end, refId: item.refId });
		cursor = item.end;
	}
	return result;
}

function opTouchesMention(from: number, to: number, mention: TextMention): boolean {
	if (from === to) {
		// 严格区分“内部插字”和“紧贴左/右边界外输入”：只有光标插进 (start, end) 内部才算碰撞
		return mention.start < from && from < mention.end;
	}
	return from < mention.end && to > mention.start;
}

function changesTouchedMention(changes: ChangeSet, mention: TextMention): boolean {
	let hit = false;
	changes.iterChanges((fromA, toA) => {
		if (hit) {
			return;
		}
		if (opTouchesMention(fromA, toA, mention)) {
			hit = true;
		}
	});
	return hit;
}

function matchesMentionEffect(mention: TextMention, target: TextMention): boolean {
	return mention.refId === target.refId && mention.start === target.start && mention.end === target.end;
}

/** 维护文档内所有内联引用区的偏移表。 */
export const mentionsField = StateField.define<readonly TextMention[]>({
	create() {
		return [];
	},
	update(value, tr) {
		for (let i = tr.effects.length - 1; i >= 0; i -= 1) {
			const effect = tr.effects[i];
			if (effect?.is(setMentionsEffect)) {
				return normalizeMentions(effect.value, tr.newDoc.length);
			}
		}

		const removedEffects: TextMention[] = [];
		const addedEffects: TextMention[] = [];
		for (const effect of tr.effects) {
			if (effect.is(removeMentionEffect)) {
				removedEffects.push(effect.value);
			} else if (effect.is(addMentionEffect)) {
				addedEffects.push(effect.value);
			}
		}

		if (!tr.docChanged && removedEffects.length === 0 && addedEffects.length === 0) {
			return value;
		}

		const pendingRemovals = [...removedEffects];
		const next: TextMention[] = [];

		for (const item of value) {
			const exactIdx = pendingRemovals.findIndex((target) => matchesMentionEffect(item, target));
			if (exactIdx >= 0) {
				pendingRemovals.splice(exactIdx, 1);
				continue;
			}
			if (!tr.docChanged) {
				const byIdIdx = pendingRemovals.findIndex((target) => target.refId === item.refId);
				if (byIdIdx >= 0) {
					pendingRemovals.splice(byIdIdx, 1);
					continue;
				}
				next.push(item);
				continue;
			}
			if (changesTouchedMention(tr.changes, item)) {
				continue;
			}
			// 边界不粘黏：左侧插字时 start 右移（assoc=1），右侧插字时 end 留在原地（assoc=-1）
			const nextStart = tr.changes.mapPos(item.start, 1);
			const nextEnd = tr.changes.mapPos(item.end, -1);
			if (nextEnd - nextStart !== item.end - item.start) {
				continue;
			}
			next.push({ start: nextStart, end: nextEnd, refId: item.refId });
		}

		for (const added of addedEffects) {
			next.push(added);
		}

		return normalizeMentions(next, tr.newDoc.length);
	},
});

function mergeOverlappingOps(ops: readonly EditOp[]): EditOp[] {
	if (ops.length <= 1) {
		return [...ops];
	}
	const sorted = [...ops].sort((left, right) => left.from - right.from || left.to - right.to);
	const merged: EditOp[] = [];
	for (const op of sorted) {
		const prev = merged.at(-1);
		if (prev !== undefined && op.from <= prev.to) {
			prev.to = Math.max(prev.to, op.to);
			prev.insert += op.insert;
		} else {
			merged.push({ from: op.from, to: op.to, insert: op.insert });
		}
	}
	return merged;
}

/**
 * 触碰即整块删除过滤器：
 * 当非 undo/redo 事务修改落入任意胶囊区间内部或部分重叠时，向外扩张变更范围覆盖完整
 * `[start, end)`，显式附带 `removeMentionEffect` 并隔离该步历史以便单步撤回完整复活。
 */
const mentionTransactionFilter = EditorState.transactionFilter.of((tr) => {
	if (!tr.docChanged || tr.isUserEvent("undo") || tr.isUserEvent("redo")) {
		return tr;
	}
	if (tr.effects.some((effect) => effect.is(setMentionsEffect))) {
		return tr;
	}
	const mentions = tr.startState.field(mentionsField, false) ?? [];
	if (mentions.length === 0) {
		return tr;
	}

	const rawOps: EditOp[] = [];
	tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
		rawOps.push({ from: fromA, to: toA, insert: inserted.toString() });
	});
	if (rawOps.length === 0) {
		return tr;
	}

	let currentOps = rawOps.map((op) => ({ ...op }));
	const touchedIndices = new Set<number>();
	let changedBounds = false;

	// 固定点扩展：若向右/向左扩张合并后碰到了邻近胶囊，继续扩张直到囊括全部关联区间
	let grew = true;
	while (grew) {
		grew = false;
		for (const op of currentOps) {
			for (let index = 0; index < mentions.length; index += 1) {
				const mention = mentions[index];
				if (mention === undefined || !opTouchesMention(op.from, op.to, mention)) {
					continue;
				}
				touchedIndices.add(index);
				if (mention.start < op.from) {
					op.from = mention.start;
					changedBounds = true;
					grew = true;
				}
				if (mention.end > op.to) {
					op.to = mention.end;
					changedBounds = true;
					grew = true;
				}
			}
		}
		currentOps = mergeOverlappingOps(currentOps);
	}

	if (touchedIndices.size === 0) {
		return tr;
	}

	const removeEffects: StateEffect<unknown>[] = [];
	for (const index of [...touchedIndices].sort((a, b) => a - b)) {
		const mention = mentions[index];
		if (mention === undefined) {
			continue;
		}
		const alreadyDeclared = tr.effects.some(
			(effect) => effect.is(removeMentionEffect) && matchesMentionEffect(effect.value, mention),
		);
		if (!alreadyDeclared) {
			removeEffects.push(removeMentionEffect.of(mention));
		}
	}

	if (!changedBounds) {
		if (removeEffects.length === 0) {
			return tr;
		}
		return [
			tr,
			{
				effects: removeEffects,
				annotations: isolateHistory.of("full"),
			},
		];
	}

	const nextChanges = tr.startState.changes(
		currentOps.map((op) => ({ from: op.from, to: op.to, insert: op.insert })),
	);
	let offsetDelta = 0;
	let cursorAfterLastEdit = 0;
	for (const op of currentOps) {
		cursorAfterLastEdit = op.from + offsetDelta + op.insert.length;
		offsetDelta += op.insert.length - (op.to - op.from);
	}
	const userEvent = tr.annotation(Transaction.userEvent);
	const annotations: Annotation<unknown>[] = [isolateHistory.of("full")];
	if (userEvent !== undefined) {
		annotations.push(Transaction.userEvent.of(userEvent));
	}

	return {
		changes: nextChanges,
		selection: EditorSelection.single(cursorAfterLastEdit),
		effects: [...tr.effects, ...removeEffects],
		annotations,
	};
});

/** 撤销/重做闭环：互逆映射 `addMentionEffect` 与 `removeMentionEffect`。 */
const mentionInvertedEffects = invertedEffects.of((tr) => {
	const effects: StateEffect<unknown>[] = [];
	const prevMentions = tr.startState.field(mentionsField, false) ?? [];
	for (const effect of tr.effects) {
		if (effect.is(addMentionEffect)) {
			effects.push(removeMentionEffect.of(effect.value));
		} else if (effect.is(removeMentionEffect)) {
			const exact = prevMentions.find((item) => matchesMentionEffect(item, effect.value)) ?? effect.value;
			effects.push(addMentionEffect.of(exact));
		}
	}
	return effects;
});

/** 构造一套完整的胶囊偏移绑定、整块删除及撤销恢复 CM6 扩展集合。 */
export function composerMentionsExtension(initialMentions: readonly TextMention[] = []): Extension {
	return [
		mentionsField.init((state) => normalizeMentions(initialMentions, state.doc.length)),
		mentionTransactionFilter,
		mentionInvertedEffects,
	];
}

/**
 * 向 `EditorView` 派发一次插入内联引用胶囊的原子事务（写入可读文本、追加尾随空格并绑定偏移）。
 */
export function dispatchMentionInsertion(
	view: EditorView,
	options: {
		readonly from: number;
		readonly to: number;
		readonly insertText: string;
		readonly refId: string;
		readonly userEvent: "input" | "input.complete";
		readonly extraEffects?: readonly StateEffect<unknown>[];
	},
): void {
	const fullInsert = `${options.insertText} `;
	view.dispatch({
		changes: { from: options.from, to: options.to, insert: fullInsert },
		selection: { anchor: options.from + fullInsert.length },
		effects: [
			addMentionEffect.of({
				start: options.from,
				end: options.from + options.insertText.length,
				refId: options.refId,
			}),
			...(options.extraEffects ?? []),
		],
		annotations: isolateHistory.of("full"),
		userEvent: options.userEvent,
	});
}
