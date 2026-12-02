/**
 * 模型表里的一行草稿与合并逻辑。
 *
 * `key` 只用于渲染，跟着行走，不用下标当键：删掉中间一行时输入框不会串行。
 */
import type { CustomModelInfo } from "@facet/protocol";

/** 表单里的一行模型。 */
export interface ModelRow {
	/** 渲染用的稳定键 */
	key: string;
	/** 这一行的模型内容 */
	model: CustomModelInfo;
}

let rowCounter = 0;

/** 造一行模型，`key` 每次都不一样。 */
export function modelRow(model: CustomModelInfo = { id: "" }): ModelRow {
	rowCounter += 1;
	return { key: `row-${rowCounter}`, model };
}

/**
 * 判断一行是否仍处于完全未填写的空白占位态。
 *
 * 新建提供方会先给一行 `{ id: "" }` 让用户直接手填；一旦从上游拉回模型，这类空白占位行
 * 应被清理，避免阻塞保存校验；若用户填过任意字段（展示名、窗口、输出、图片或思考档位），
 * 则视为半成品草稿予以保留。
 */
export function isBlankModelRow(row: ModelRow): boolean {
	const { model } = row;
	if (model.id.trim().length > 0 || (model.name ?? "").trim().length > 0) {
		return false;
	}
	if (model.contextWindow !== undefined || model.maxTokens !== undefined) {
		return false;
	}
	if ((model.thinkingLevels ?? []).length > 0) {
		return false;
	}
	return model.input?.includes("image") !== true;
}

/**
 * 从上游拉回同一标识的模型之后，这一行该变成什么样。
 *
 * 以拉回来的那份为准整行重写：展示名、上下文窗口、最大输出、思考档位与输入模态都换成目录给的；
 * 唯一的例外是展示名——信息库里没有名字、上游也没给名字时保留原来的，因为空展示名写不进
 * `models.json`（pi 要求至少一个字符），整行清空会让人没法保存。
 */
export function rewriteModelRow(row: ModelRow, fetched: CustomModelInfo): ModelRow {
	const id = fetched.id.trim();
	const name = fetched.name ?? row.model.name;
	return {
		key: row.key,
		model: {
			id,
			...(name === undefined ? {} : { name }),
			...(fetched.thinkingLevels === undefined ? {} : { thinkingLevels: fetched.thinkingLevels }),
			...(fetched.input === undefined ? {} : { input: fetched.input }),
			...(fetched.contextWindow === undefined ? {} : { contextWindow: fetched.contextWindow }),
			...(fetched.maxTokens === undefined ? {} : { maxTokens: fetched.maxTokens }),
		},
	};
}

/**
 * 将上游拉回的模型清单合并到当前表单行中。
 *
 * - 上游清单为空时保持现状；
 * - 同标识的既有行保留原位与 `key` 并整行重写；
 * - 尚未填写任何内容的空白占位行在拉取有结果时移除；
 * - 表里还没有的新模型按上游顺序追加到末尾。
 */
export function mergeFetchedModels(
	current: readonly ModelRow[],
	fetched: readonly CustomModelInfo[],
): ModelRow[] {
	if (fetched.length === 0) {
		return [...current];
	}
	const byId = new Map(fetched.map((model) => [model.id.trim(), model]));
	const next: ModelRow[] = [];
	for (const item of current) {
		const hit = byId.get(item.model.id.trim());
		if (hit !== undefined) {
			byId.delete(hit.id.trim());
			next.push(rewriteModelRow(item, hit));
			continue;
		}
		if (!isBlankModelRow(item)) {
			next.push(item);
		}
	}
	const added = [...byId.values()].map((model) => modelRow({ ...model }));
	return [...next, ...added];
}
