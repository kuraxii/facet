/**
 * 补丁选区与行号区间提取（纯函数，不依赖 DOM）。
 */
import type { PatchLine } from "../transcript/diff-lines.ts";

/** 从补丁选区提取出的 1 起闭区间行号与原始代码文本。 */
export interface PatchLineSelection {
	/** 起始行号（1 起），仅选中 hunk 头等元信息行时为空 */
	readonly start?: number;
	/** 结束行号（闭区间），与 `start` 成对给出 */
	readonly end?: number;
	/** 选区覆盖行去掉前导记号后的文本 */
	readonly text: string;
}

/**
 * 将补丁内任意两行下标 `[startIndex, endIndex]` 规整为有序行号范围与文本。
 */
export function resolvePatchLineRange(
	lines: readonly PatchLine[],
	startIndex: number,
	endIndex: number,
): PatchLineSelection {
	if (lines.length === 0) {
		return { text: "" };
	}
	const lo = Math.max(0, Math.min(startIndex, endIndex));
	const hi = Math.min(lines.length - 1, Math.max(startIndex, endIndex));
	if (hi < lo) {
		return { text: "" };
	}

	let minLine: number | undefined;
	let maxLine: number | undefined;
	const codeTexts: string[] = [];
	const fallbackTexts: string[] = [];

	for (let index = lo; index <= hi; index += 1) {
		const entry = lines[index];
		if (entry === undefined) {
			continue;
		}
		fallbackTexts.push(entry.line);
		if (entry.number.length === 0) {
			continue;
		}
		const lineNumber = Number.parseInt(entry.number, 10);
		if (!Number.isInteger(lineNumber) || lineNumber <= 0) {
			continue;
		}
		minLine = minLine === undefined ? lineNumber : Math.min(minLine, lineNumber);
		maxLine = maxLine === undefined ? lineNumber : Math.max(maxLine, lineNumber);
		codeTexts.push(entry.text);
	}

	if (minLine !== undefined && maxLine !== undefined) {
		return {
			start: minLine,
			end: maxLine,
			text: codeTexts.join("\n"),
		};
	}
	return { text: fallbackTexts.join("\n") };
}
