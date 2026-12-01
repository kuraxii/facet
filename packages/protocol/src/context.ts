/**
 * 结构化上下文引用。
 *
 * 界面里用户「指向的东西」在这里只是数据：指的是哪一处、用户对那一处说了什么。渲染成模型
 * 能读的文本由主机侧编译，本包不带投影结果，也不带进程内的句柄（浏览器元素句柄、DOM 节点
 * 这类东西没法跨进程，也没有落盘的意义）。
 *
 * 按 `kind` 单字段判别，不做「kind + target」双判别：每种来源的字段差别大，扁平的联合让
 * 守卫、投影与单测各自一段，比多一层分支好写也好读。
 *
 * 新增种类是加法：编译侧遇到不认识的 `kind` 跳过那一条，不整体失败。
 */

/** 引用在输入区的挂载方式：顶部独立芯片（默认）或仅由正文偏移锚定。 */
export type ContextRefPlacement = "chip" | "inline";

/** 所有结构化引用共享的身份与挂载元信息。 */
export interface ContextRefIdentity {
	/** 本次输入内的稳定标识，供正文 `mentions` 偏移与模型信封对号入座 */
	id?: string;
	/**
	 * 引用位置归属，缺省按 `"chip"`。
	 *
	 * - `"chip"`：显示在输入区顶部 `ContextRefChips`（不命名 `origin` 以避免与 `NoteRef.origin` 冲突）
	 * - `"inline"`：仅绑定正文内的 `mentions` 胶囊，不在顶部占一行；发送前若已无 mention 指向则自动清理
	 */
	placement?: ContextRefPlacement;
}

/** 标注框，四个数字依次是 x、y、width、height，单位是 CSS 像素。 */
export type AnnotationRegion = readonly [x: number, y: number, width: number, height: number];

/** 引文的来源类别。 */
export type QuoteSource = "message" | "terminal" | "file" | "browser";

/**
 * 正文字符串里的结构化引用区间（UTF-16 码元偏移，左闭右开 `[start, end)`）。
 *
 * 与 `refs` 中对应 `id` 的条目配合使用：底层 `text` 保留干净可读纯文本，编辑区、用户气泡与
 * 模型上下文编译器严格按 `[start, end)` 与 `refId` 切片映射，不做正则或显示名反查。
 */
export interface TextMention {
	/** 起始字符偏移（含，UTF-16 码元下标） */
	start: number;
	/** 结束字符偏移（不含，UTF-16 码元下标） */
	end: number;
	/** 关联到同一消息 `refs` 中对应条目的 `id` */
	refId: string;
}

/**
 * 文件引用：只给位置，不内联正文。
 *
 * 模型自己有读文件的能力，把内容塞进消息里等于花两份 token，还容易和磁盘上的现状对不上。
 */
export interface FileRef extends ContextRefIdentity {
	kind: "file";
	/** 相对会话工作目录的路径，或绝对路径 */
	path: string;
	/** 起始行号，1 起 */
	start?: number;
	/** 结束行号，闭区间 */
	end?: number;
	/** 符号名，例如函数或类型名；给了就不再依赖行号 */
	symbol?: string;
}

/** 针对文件某一段的评论。 */
export interface FileCommentRef extends ContextRefIdentity {
	kind: "file-comment";
	/** 与 FileRef.path 同一口径 */
	path: string;
	/** 起始行号，1 起；缺省表示针对整个文件 */
	start?: number;
	/** 结束行号，闭区间 */
	end?: number;
	/** 用户写的评论正文 */
	body: string;
}

/**
 * 浏览器元素拾取，用户没有写评论。
 *
 * 与 `BrowserCommentRef` 的分界：写了评论走 comment，只指出元素走这里。同一个拾取动作只产生
 * 其中一种，不做两种表示并存。
 */
export interface ElementRef extends ContextRefIdentity {
	kind: "element";
	/** 元素所在页面的地址 */
	pageUrl: string;
	/** 页面标题 */
	pageTitle?: string;
	/** CSS 选择器，进入 shadow root 时用 " >>> " 连接 */
	selector: string;
	/** 无障碍角色，例如 button */
	role?: string;
	/** 无障碍名称 */
	name?: string;
	/** 框架源码位置，例如 app/settings.tsx:88；拿不到时缺省 */
	source?: string;
	/** 元素的外层 HTML，长度预算由编译侧控制 */
	html?: string;
}

/**
 * 针对浏览器元素的评论。
 *
 * 整页评论也给这一个形状：`selector` 缺省即表示整页，这样界面侧的入口只有一条路径。
 */
export interface BrowserCommentRef extends ContextRefIdentity {
	kind: "browser-comment";
	/** 元素所在页面的地址 */
	pageUrl: string;
	/** 页面标题 */
	pageTitle?: string;
	/** CSS 选择器；缺省表示针对整页 */
	selector?: string;
	/** 无障碍角色，例如 button */
	role?: string;
	/** 无障碍名称 */
	name?: string;
	/** 框架源码位置 */
	source?: string;
	/** 元素的外层 HTML，长度预算由编译侧控制 */
	html?: string;
	/**
	 * 关联同一批输入里的一张图：按图片块的 `id` 指过去。
	 *
	 * 一张图可以被多条评论引用（一图多标注），所以这里不把截图数据内联进引用。
	 */
	imageId?: string;
	/** 标注框，坐标系相对 `imageId` 指向的那张图；没有图时相对视口 */
	region?: AnnotationRegion;
	/** 用户写的评论正文 */
	body: string;
}

/**
 * 引文：从历史消息、终端输出或文件里摘出的一段。
 *
 * 引文自带 `body` 而不是另立一条 comment 引用：两者是同一个动作的两半，拆开只会让引用之间
 * 需要交叉引用，守卫与投影都要跟着复杂。
 */
export interface QuoteRef extends ContextRefIdentity {
	kind: "quote";
	/** 本次输入内的稳定标识，供别处引用这条引文 */
	id: string;
	/** 引自哪里 */
	source: QuoteSource;
	/** 来源里的定位，例如条目 id、终端名或文件路径 */
	ref?: string;
	/** 展示用的来源名称，例如会话标题或文件名 */
	label?: string;
	/** 摘出来的原文 */
	text: string;
	/** 用户对这段引文写的评论，可以没有 */
	body?: string;
}

/**
 * 没有专门结构的来源。
 *
 * 主机、会话、以后的面板这类「只是指一下」的来源先走这里；等某一类需要被模型精确处理时，
 * 再为它单立一个 `kind`。
 */
export interface NoteRef extends ContextRefIdentity {
	kind: "note";
	/** 来源标识，例如 host 或 panel */
	origin: string;
	/** 展示用名称 */
	label: string;
	/** 一句话说明指的是什么，用自然语言写 */
	subject: string;
	/** 可以打开的地址或标识 */
	href?: string;
	/** 用户写的正文，可以没有 */
	body?: string;
}

/** 一条结构化上下文引用。 */
export type ContextRef = FileRef | FileCommentRef | ElementRef | BrowserCommentRef | QuoteRef | NoteRef;

/**
 * 校验结构化上下文与图片标识的非空字符串约束。
 *
 * TypeBox 的自包含代码生成器不支持直接内联 `minLength`，因此由生成守卫先完成结构与类型
 * 检查后，再调用本函数拦截空 `id` / `path` / `imageId`。
 */
export function hasValidContextIdentities(value: {
	text?: unknown;
	images?: ReadonlyArray<{ id?: unknown }>;
	refs?: readonly ContextRef[];
	mentions?: readonly TextMention[];
}): boolean {
	if (value.images !== undefined) {
		for (const image of value.images) {
			if (typeof image.id === "string" && image.id.length === 0) {
				return false;
			}
		}
	}
	if (value.refs !== undefined) {
		for (const ref of value.refs) {
			if (ref.id !== undefined && ref.id.length === 0) {
				return false;
			}
			switch (ref.kind) {
				case "file":
				case "file-comment":
					if (ref.path.length === 0) return false;
					break;
				case "browser-comment":
					if (ref.imageId !== undefined && ref.imageId.length === 0) return false;
					break;
				case "quote":
					if (ref.id.length === 0) return false;
					break;
			}
		}
	}
	if (value.mentions !== undefined) {
		const textLength = typeof value.text === "string" ? value.text.length : undefined;
		let prevEnd = 0;
		for (const mention of value.mentions) {
			if (
				!Number.isInteger(mention.start) ||
				!Number.isInteger(mention.end) ||
				mention.start < 0 ||
				mention.end <= mention.start ||
				mention.start < prevEnd ||
				mention.refId.length === 0 ||
				(textLength !== undefined && mention.end > textLength)
			) {
				return false;
			}
			prevEnd = mention.end;
		}
	}
	return true;
}

/**
 * 去掉正文首尾空白并同步修正 `mentions` 偏移，确保首部被裁掉的字符不会让后续区间错位。
 */
export function trimTextWithMentions(
	text: string,
	mentions?: readonly TextMention[],
): { text: string; mentions: TextMention[] } {
	if (text.length === 0) {
		return { text: "", mentions: [] };
	}
	const trimmedStart = text.trimStart();
	const leadRemoved = text.length - trimmedStart.length;
	const trimmed = trimmedStart.trimEnd();
	if (trimmed.length === 0) {
		return { text: "", mentions: [] };
	}
	if (mentions === undefined || mentions.length === 0) {
		return { text: trimmed, mentions: [] };
	}
	const adjusted: TextMention[] = [];
	const sorted = [...mentions].sort((a, b) => a.start - b.start || a.end - b.end);
	let cursor = 0;
	for (const item of sorted) {
		const nextStart = item.start - leadRemoved;
		const nextEnd = item.end - leadRemoved;
		if (item.refId.length === 0 || nextStart < cursor || nextEnd <= nextStart || nextEnd > trimmed.length) {
			continue;
		}
		adjusted.push({ start: nextStart, end: nextEnd, refId: item.refId });
		cursor = nextEnd;
	}
	return { text: trimmed, mentions: adjusted };
}

/**
 * 发送前清理孤儿引用：所有 `placement === "inline"` 且已不被任何 `mentions` 引用的条目一并剔除；
 * `placement !== "inline"`（顶部 `"chip"` 芯片或未标注的兼容旧条目）原样保留。
 */
export function pruneOrphanInlineRefs(
	refs: readonly ContextRef[],
	mentions: readonly TextMention[],
): ContextRef[] {
	if (refs.length === 0) {
		return [];
	}
	const referencedIds = new Set<string>();
	for (const mention of mentions) {
		if (mention.refId.length > 0) {
			referencedIds.add(mention.refId);
		}
	}
	return refs.filter((ref) => {
		if (ref.placement !== "inline") {
			return true;
		}
		return ref.id !== undefined && referencedIds.has(ref.id);
	});
}

/**
 * 从顶部芯片条移除一条引用时的双向同步：
 * 若正文中仍有 `mentions` 指向该条目的 `id`，则把该 `ref` 转为 `placement: "inline"` 继续留在 `refs` 中，
 * 避免出现悬空 `refId`；若正文未引用它，则彻底移除该条目。
 */
export function removeChipRefPreservingInlines(
	refs: readonly ContextRef[],
	chipIndex: number,
	mentions: readonly TextMention[],
): ContextRef[] {
	const referencedIds = new Set(mentions.map((item) => item.refId));
	let currentChip = 0;
	const next: ContextRef[] = [];
	for (const ref of refs) {
		if (ref.placement === "inline") {
			next.push(ref);
			continue;
		}
		if (currentChip === chipIndex) {
			currentChip += 1;
			if (ref.id !== undefined && referencedIds.has(ref.id)) {
				next.push({ ...ref, placement: "inline" });
			}
			continue;
		}
		currentChip += 1;
		next.push(ref);
	}
	return next;
}
