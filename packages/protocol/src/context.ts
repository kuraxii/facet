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

/** 标注框，四个数字依次是 x、y、width、height，单位是 CSS 像素。 */
export type AnnotationRegion = readonly [x: number, y: number, width: number, height: number];

/** 引文的来源类别。 */
export type QuoteSource = "message" | "terminal" | "file" | "browser";

/**
 * 文件引用：只给位置，不内联正文。
 *
 * 模型自己有读文件的能力，把内容塞进消息里等于花两份 token，还容易和磁盘上的现状对不上。
 */
export interface FileRef {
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
export interface FileCommentRef {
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
export interface ElementRef {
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
export interface BrowserCommentRef {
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
export interface QuoteRef {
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
export interface NoteRef {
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
	images?: ReadonlyArray<{ id?: unknown }>;
	refs?: readonly ContextRef[];
}): boolean {
	if (value.images !== undefined) {
		for (const image of value.images) {
			if (typeof image.id === "string" && image.id.length === 0) {
				return false;
			}
		}
	}
	if (value.refs === undefined) {
		return true;
	}
	for (const ref of value.refs) {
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
	return true;
}
