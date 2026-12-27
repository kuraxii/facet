/**
 * 宿主插件声明式原生页面（`mode: "declarative"`）的跨边界视图契约与运行时校验器。
 *
 * 插件后端通过 RPC 返回纯 JSON 描述的 `PluginViewDocument`，由宿主使用原生 React 原语渲染，
 * 避免镜像组件库与iframe 样式漂移。本文件保持零运行时依赖。
 */

/** 状态点语义色调，对齐宿主 `StatusDot`。 */
export type PluginViewStatusTone = "ok" | "run" | "accent" | "warn" | "err" | "muted" | "off";

/** 声明式控件触发的插件后端 RPC 调用描述符。 */
export interface PluginViewRpcCall {
	/** 插件注册的 RPC 方法名 */
	method: string;
	/** 附加参数对象 */
	params?: Record<string, unknown>;
}

/** 动作执行前的宿主原生二次确认弹窗配置。 */
export interface PluginViewConfirm {
	/** 确认弹窗标题 */
	title: string;
	/** 确认弹窗事实说明 */
	description: string;
	/** 确认按钮文案 */
	confirmLabel?: string;
	/** 危险等级色调 */
	tone?: "default" | "caution" | "danger";
}

/** 下拉选择器选项。 */
export interface PluginViewOption {
	/** 提交值 */
	value: string;
	/** 展示文本 */
	label: string;
	/** 是否禁用 */
	disabled?: boolean;
}

/** 表单字段模型值引用。 */
export interface PluginViewModelRef {
	/** 提供方标识 */
	provider: string;
	/** 模型标识 */
	id: string;
}

/** 声明式表单或弹窗里的单个输入字段。 */
export interface PluginViewFormField {
	/** 字段类型 */
	kind: "text" | "password" | "textarea" | "select" | "model" | "thinking" | "directory" | "switch";
	/** 提交参数键名 */
	name: string;
	/** 字段标签 */
	label: string;
	/** 占位提示 */
	placeholder?: string;
	/** 是否必填 */
	required?: boolean;
	/** 初始值（文本/密码/下拉/目录为字符串，开关为布尔，模型为引用对象或 null） */
	defaultValue?: string | boolean | PluginViewModelRef | null;
	/** 模型或思考档位空值选项文案 */
	defaultLabel?: string;
	/** 下拉候选项（`kind === "select"` 时使用） */
	options?: PluginViewOption[];
	/** 网格跨列（1 或 2，缺省占满一行） */
	columns?: 1 | 2;
}

/** 点击按钮后弹出的宿主原生表单弹窗定义。 */
export interface PluginViewModalSpec {
	/** 弹窗标题 */
	title: string;
	/** 表单字段列表 */
	fields: PluginViewFormField[];
	/** 提交按钮文案 */
	submitLabel: string;
	/** 提交时调用的插件 RPC */
	rpc: PluginViewRpcCall;
}

/** 声明式外链 URL 长度上限（16 KiB）。 */
const MAX_EXTERNAL_URL_LENGTH = 16_384;

/** 校验声明式插件动作或反馈里的外部链接是否安全（仅允许无空白的 `http:` / `https:`）。 */
export function isSafeExternalUrl(raw: string): boolean {
	const trimmed = raw.trim();
	if (trimmed.length === 0 || trimmed.length > MAX_EXTERNAL_URL_LENGTH || /\s/.test(trimmed)) {
		return false;
	}
	try {
		const parsed = new URL(trimmed);
		return parsed.protocol === "https:" || parsed.protocol === "http:";
	} catch {
		return false;
	}
}

/** 页面操作按钮描述符。 */
export interface PluginViewAction {
	/** 动作唯一标识 */
	id: string;
	/** 按钮文案 */
	label: string;
	/** 按钮样式变体 */
	variant?: "primary" | "secondary" | "ghost" | "danger";
	/** 按钮尺寸档位 */
	size?: "sm" | "md";
	/** 可选线性图标名 */
	icon?: string;
	/** 是否禁用 */
	disabled?: boolean;
	/** 直接调用插件 RPC */
	rpc?: PluginViewRpcCall;
	/** 打开宿主原生表单弹窗 */
	openModal?: PluginViewModalSpec;
	/** 打开指定会话文件并切回主栏对话 */
	openSessionFile?: string;
	/** 点击用浏览器打开外部 HTTP(S) 链接 */
	openUrl?: string;
	/** 点击复制文本到剪贴板 */
	copyText?: string;
	/** 执行 `rpc` 前先拉起宿主原生确认框 */
	confirm?: PluginViewConfirm;
}

/** 双栏布局的左侧导航条目。 */
export interface PluginViewNavItem {
	/** 导航标识 */
	id: string;
	/** 导航标题 */
	label: string;
	/** 可选线性图标名 */
	icon?: string;
	/** 可选计数徽标 */
	count?: number;
	/** 可选状态圆点 */
	statusTone?: PluginViewStatusTone;
}

/** 卡片内的单条设置行（公共字段）。 */
interface PluginViewRowBase {
	/** 行唯一标识 */
	id: string;
	/** 左侧标签 */
	label: string;
	/** 可选辅助说明 */
	description?: string;
	/** 是否禁用 */
	disabled?: boolean;
}

/** 卡片内的单条设置行联合类型（对齐 Facet `.set-item`）。 */
export type PluginViewRow =
	| (PluginViewRowBase & {
			kind: "text";
			value: string;
			placeholder?: string;
			valueField?: string;
			rpc: PluginViewRpcCall;
	  })
	| (PluginViewRowBase & {
			kind: "select";
			value: string;
			options: PluginViewOption[];
			valueField?: string;
			rpc: PluginViewRpcCall;
	  })
	| (PluginViewRowBase & {
			kind: "model";
			value?: PluginViewModelRef | null;
			defaultLabel?: string;
			valueField?: string;
			rpc: PluginViewRpcCall;
	  })
	| (PluginViewRowBase & {
			kind: "thinking";
			value?: string | null;
			defaultLabel?: string;
			valueField?: string;
			rpc: PluginViewRpcCall;
	  })
	| (PluginViewRowBase & {
			kind: "directory";
			value?: string;
			placeholder?: string;
			buttonLabel?: string;
			valueField?: string;
			rpc: PluginViewRpcCall;
	  })
	| (PluginViewRowBase & {
			kind: "switch";
			checked: boolean;
			valueField?: string;
			rpc: PluginViewRpcCall;
	  })
	| (PluginViewRowBase & {
			kind: "readonly";
			value: string;
			mono?: boolean;
			actions?: PluginViewAction[];
	  });

/** 列表或卡片子列表中的单行条目。 */
export interface PluginViewListItem {
	/** 条目标识 */
	id: string;
	/** 主标题 */
	title: string;
	/** 副标题 */
	subtitle?: string;
	/** 主标题是否使用等宽字体 */
	mono?: boolean;
	/** 行首状态圆点 */
	statusTone?: PluginViewStatusTone;
	/** 右侧徽标 */
	badge?: string;
	/** 行尾动作按钮 */
	actions?: PluginViewAction[];
}

/** 卡片头部开关描述符。 */
export interface PluginViewCardToggle {
	/** 当前开关状态 */
	checked: boolean;
	/** 是否禁用 */
	disabled?: boolean;
	/** 提交给 RPC 的布尔字段名，缺省 `enabled` */
	valueField?: string;
	/** 切换时调用的 RPC */
	rpc: PluginViewRpcCall;
}

/** 声明式页面的内容区块联合类型。 */
export type PluginViewBlock =
	| {
			type: "empty";
			id: string;
			icon?: string;
			message: string;
			action?: PluginViewAction;
	  }
	| {
			type: "card";
			id: string;
			header?: {
				title: string;
				subtitle?: string;
				statusTone?: PluginViewStatusTone;
				icon?: string;
				toggle?: PluginViewCardToggle;
				actions?: PluginViewAction[];
			};
			error?: string;
			rows?: PluginViewRow[];
			footer?: {
				leading?: PluginViewAction[];
				trailing?: PluginViewAction[];
			};
			subList?: {
				emptyText?: string;
				items: PluginViewListItem[];
			};
	  }
	| {
			type: "qr";
			id: string;
			qrSvg: string;
			hint: string;
			actions?: PluginViewAction[];
	  }
	| {
			type: "form";
			id: string;
			title?: string;
			fields: PluginViewFormField[];
			submitLabel: string;
			cancelAction?: PluginViewAction;
			rpc: PluginViewRpcCall;
	  }
	| {
			type: "list";
			id: string;
			title?: string;
			emptyText?: string;
			items: PluginViewListItem[];
	  }
	| {
			type: "markdown";
			id: string;
			content: string;
	  };

/** 声明式原生插件页的完整视图文档。 */
export interface PluginViewDocument {
	/** 页面主标题 */
	title: string;
	/** 可选副标题或版本标识 */
	subtitle?: string;
	/** 可选左侧导航项（非空时启用左导航 + 右内容双栏布局） */
	nav?: PluginViewNavItem[];
	/** 当前选中的左侧导航标识 */
	activeNavId?: string;
	/** 页头右侧动作按钮 */
	headerActions?: PluginViewAction[];
	/** 页头下方提示条 */
	notice?: {
		tone: "info" | "warn" | "err";
		message: string;
	};
	/** 主内容区块列表 */
	blocks: PluginViewBlock[];
	/** 自动轮询间隔（ms，宿主钳制最小 1000ms） */
	pollIntervalMs?: number;
	/** 轮询时优先调用的 RPC，成功后自动刷新视图 */
	pollRpc?: PluginViewRpcCall;
}

const VALID_TONES = new Set<string>(["ok", "run", "accent", "warn", "err", "muted", "off"]);
const VALID_VARIANTS = new Set<string>(["primary", "secondary", "ghost", "danger"]);
const VALID_SIZES = new Set<string>(["sm", "md"]);
const VALID_CONFIRM_TONES = new Set<string>(["default", "caution", "danger"]);
const VALID_NOTICE_TONES = new Set<string>(["info", "warn", "err"]);
const VALID_FIELD_KINDS = new Set<string>([
	"text",
	"password",
	"textarea",
	"select",
	"model",
	"thinking",
	"directory",
	"switch",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
	return typeof value === "string" ? value : undefined;
}

function asNonEmptyString(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function parseTone(value: unknown): PluginViewStatusTone | undefined {
	return typeof value === "string" && VALID_TONES.has(value) ? (value as PluginViewStatusTone) : undefined;
}

function parseRpcCall(raw: unknown): PluginViewRpcCall | undefined {
	if (!isRecord(raw)) return undefined;
	const method = asNonEmptyString(raw.method);
	if (method === undefined) return undefined;
	const params = isRecord(raw.params) ? raw.params : undefined;
	return { method, ...(params === undefined ? {} : { params }) };
}

function parseConfirm(raw: unknown): PluginViewConfirm | undefined {
	if (!isRecord(raw)) return undefined;
	const title = asString(raw.title);
	const description = asString(raw.description);
	if (title === undefined || description === undefined) return undefined;
	const confirmLabel = asNonEmptyString(raw.confirmLabel);
	const tone =
		typeof raw.tone === "string" && VALID_CONFIRM_TONES.has(raw.tone)
			? (raw.tone as "default" | "caution" | "danger")
			: undefined;
	return {
		title,
		description,
		...(confirmLabel === undefined ? {} : { confirmLabel }),
		...(tone === undefined ? {} : { tone }),
	};
}

function parseModelRef(raw: unknown): PluginViewModelRef | null | undefined {
	if (raw === null) return null;
	if (!isRecord(raw)) return undefined;
	const provider = asNonEmptyString(raw.provider);
	const id = asNonEmptyString(raw.id);
	if (provider === undefined || id === undefined) return undefined;
	return { provider, id };
}

function parseOptions(raw: unknown): PluginViewOption[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out: PluginViewOption[] = [];
	for (const item of raw) {
		if (!isRecord(item)) return undefined;
		const value = asString(item.value);
		const label = asString(item.label);
		if (value === undefined || label === undefined) return undefined;
		out.push({
			value,
			label,
			...(item.disabled === true ? { disabled: true } : {}),
		});
	}
	return out;
}

function parseFormField(raw: unknown): PluginViewFormField | undefined {
	if (!isRecord(raw)) return undefined;
	const kind = asString(raw.kind);
	const name = asNonEmptyString(raw.name);
	const label = asString(raw.label);
	if (kind === undefined || !VALID_FIELD_KINDS.has(kind) || name === undefined || label === undefined) {
		return undefined;
	}
	const placeholder = asString(raw.placeholder);
	const defaultLabel = asString(raw.defaultLabel);
	const columns = raw.columns === 1 || raw.columns === 2 ? raw.columns : undefined;
	const options = raw.options === undefined ? undefined : parseOptions(raw.options);
	if (kind === "select" && options === undefined) {
		return undefined;
	}
	let defaultValue: PluginViewFormField["defaultValue"];
	if (
		typeof raw.defaultValue === "string" ||
		typeof raw.defaultValue === "boolean" ||
		raw.defaultValue === null
	) {
		defaultValue = raw.defaultValue;
	} else {
		const modelRef = parseModelRef(raw.defaultValue);
		if (modelRef !== undefined) defaultValue = modelRef;
	}
	return {
		kind: kind as PluginViewFormField["kind"],
		name,
		label,
		...(placeholder === undefined ? {} : { placeholder }),
		...(raw.required === true ? { required: true } : {}),
		...(defaultValue === undefined ? {} : { defaultValue }),
		...(defaultLabel === undefined ? {} : { defaultLabel }),
		...(options === undefined ? {} : { options }),
		...(columns === undefined ? {} : { columns }),
	};
}

function parseModalSpec(raw: unknown): PluginViewModalSpec | undefined {
	if (!isRecord(raw)) return undefined;
	const title = asNonEmptyString(raw.title);
	const submitLabel = asNonEmptyString(raw.submitLabel);
	const rpc = parseRpcCall(raw.rpc);
	if (title === undefined || submitLabel === undefined || rpc === undefined || !Array.isArray(raw.fields)) {
		return undefined;
	}
	const fields: PluginViewFormField[] = [];
	for (const rawField of raw.fields) {
		const field = parseFormField(rawField);
		if (field === undefined) return undefined;
		fields.push(field);
	}
	return { title, fields, submitLabel, rpc };
}

function parseAction(raw: unknown): PluginViewAction | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asNonEmptyString(raw.id);
	const label = asNonEmptyString(raw.label);
	if (id === undefined || label === undefined) return undefined;
	const variant =
		typeof raw.variant === "string" && VALID_VARIANTS.has(raw.variant)
			? (raw.variant as PluginViewAction["variant"])
			: undefined;
	const size =
		typeof raw.size === "string" && VALID_SIZES.has(raw.size)
			? (raw.size as PluginViewAction["size"])
			: undefined;
	const icon = asNonEmptyString(raw.icon);
	const rpc = raw.rpc === undefined ? undefined : parseRpcCall(raw.rpc);
	if (raw.rpc !== undefined && rpc === undefined) return undefined;
	const openModal = raw.openModal === undefined ? undefined : parseModalSpec(raw.openModal);
	if (raw.openModal !== undefined && openModal === undefined) return undefined;
	const openSessionFile = asNonEmptyString(raw.openSessionFile);
	if (raw.openUrl !== undefined && (typeof raw.openUrl !== "string" || !isSafeExternalUrl(raw.openUrl))) {
		return undefined;
	}
	const openUrl = typeof raw.openUrl === "string" ? raw.openUrl.trim() : undefined;
	const copyText = raw.copyText === undefined ? undefined : asNonEmptyString(raw.copyText);
	if (raw.copyText !== undefined && copyText === undefined) return undefined;
	const confirm = raw.confirm === undefined ? undefined : parseConfirm(raw.confirm);
	if (raw.confirm !== undefined && confirm === undefined) return undefined;
	return {
		id,
		label,
		...(variant === undefined ? {} : { variant }),
		...(size === undefined ? {} : { size }),
		...(icon === undefined ? {} : { icon }),
		...(raw.disabled === true ? { disabled: true } : {}),
		...(rpc === undefined ? {} : { rpc }),
		...(openModal === undefined ? {} : { openModal }),
		...(openSessionFile === undefined ? {} : { openSessionFile }),
		...(openUrl === undefined ? {} : { openUrl }),
		...(copyText === undefined ? {} : { copyText }),
		...(confirm === undefined ? {} : { confirm }),
	};
}

function parseActions(raw: unknown): PluginViewAction[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out: PluginViewAction[] = [];
	for (const item of raw) {
		const action = parseAction(item);
		if (action === undefined) return undefined;
		out.push(action);
	}
	return out;
}

function parseNavItem(raw: unknown): PluginViewNavItem | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asNonEmptyString(raw.id);
	const label = asNonEmptyString(raw.label);
	if (id === undefined || label === undefined) return undefined;
	const icon = asNonEmptyString(raw.icon);
	const count = typeof raw.count === "number" && Number.isFinite(raw.count) ? raw.count : undefined;
	const statusTone = parseTone(raw.statusTone);
	return {
		id,
		label,
		...(icon === undefined ? {} : { icon }),
		...(count === undefined ? {} : { count }),
		...(statusTone === undefined ? {} : { statusTone }),
	};
}

function parseRow(raw: unknown): PluginViewRow | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asNonEmptyString(raw.id);
	const label = asString(raw.label);
	const kind = asString(raw.kind);
	if (id === undefined || label === undefined || kind === undefined) return undefined;
	const description = asString(raw.description);
	const base: PluginViewRowBase = {
		id,
		label,
		...(description === undefined ? {} : { description }),
		...(raw.disabled === true ? { disabled: true } : {}),
	};
	const valueField = asNonEmptyString(raw.valueField);

	switch (kind) {
		case "text": {
			const value = asString(raw.value);
			const rpc = parseRpcCall(raw.rpc);
			if (value === undefined || rpc === undefined) return undefined;
			const placeholder = asString(raw.placeholder);
			return {
				...base,
				kind,
				value,
				...(placeholder === undefined ? {} : { placeholder }),
				...(valueField === undefined ? {} : { valueField }),
				rpc,
			};
		}
		case "select": {
			const value = asString(raw.value);
			const options = parseOptions(raw.options);
			const rpc = parseRpcCall(raw.rpc);
			if (value === undefined || options === undefined || rpc === undefined) return undefined;
			return {
				...base,
				kind,
				value,
				options,
				...(valueField === undefined ? {} : { valueField }),
				rpc,
			};
		}
		case "model": {
			const value = parseModelRef(raw.value);
			const rpc = parseRpcCall(raw.rpc);
			if (rpc === undefined) return undefined;
			const defaultLabel = asString(raw.defaultLabel);
			return {
				...base,
				kind,
				...(value === undefined ? {} : { value }),
				...(defaultLabel === undefined ? {} : { defaultLabel }),
				...(valueField === undefined ? {} : { valueField }),
				rpc,
			};
		}
		case "thinking": {
			const value = raw.value === null ? null : asString(raw.value);
			const rpc = parseRpcCall(raw.rpc);
			if (rpc === undefined) return undefined;
			const defaultLabel = asString(raw.defaultLabel);
			return {
				...base,
				kind,
				...(value === undefined ? {} : { value }),
				...(defaultLabel === undefined ? {} : { defaultLabel }),
				...(valueField === undefined ? {} : { valueField }),
				rpc,
			};
		}
		case "directory": {
			const rpc = parseRpcCall(raw.rpc);
			if (rpc === undefined) return undefined;
			const value = asString(raw.value);
			const placeholder = asString(raw.placeholder);
			const buttonLabel = asNonEmptyString(raw.buttonLabel);
			return {
				...base,
				kind,
				...(value === undefined ? {} : { value }),
				...(placeholder === undefined ? {} : { placeholder }),
				...(buttonLabel === undefined ? {} : { buttonLabel }),
				...(valueField === undefined ? {} : { valueField }),
				rpc,
			};
		}
		case "switch": {
			const rpc = parseRpcCall(raw.rpc);
			if (typeof raw.checked !== "boolean" || rpc === undefined) return undefined;
			return {
				...base,
				kind,
				checked: raw.checked,
				...(valueField === undefined ? {} : { valueField }),
				rpc,
			};
		}
		case "readonly": {
			const value = asString(raw.value);
			if (value === undefined) return undefined;
			const actions = raw.actions === undefined ? undefined : parseActions(raw.actions);
			if (raw.actions !== undefined && actions === undefined) return undefined;
			return {
				...base,
				kind,
				value,
				...(raw.mono === true ? { mono: true } : {}),
				...(actions === undefined ? {} : { actions }),
			};
		}
		default:
			return undefined;
	}
}

function parseListItem(raw: unknown): PluginViewListItem | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asNonEmptyString(raw.id);
	const title = asString(raw.title);
	if (id === undefined || title === undefined) return undefined;
	const subtitle = asString(raw.subtitle);
	const statusTone = parseTone(raw.statusTone);
	const badge = asString(raw.badge);
	const actions = raw.actions === undefined ? undefined : parseActions(raw.actions);
	if (raw.actions !== undefined && actions === undefined) return undefined;
	return {
		id,
		title,
		...(subtitle === undefined ? {} : { subtitle }),
		...(raw.mono === true ? { mono: true } : {}),
		...(statusTone === undefined ? {} : { statusTone }),
		...(badge === undefined ? {} : { badge }),
		...(actions === undefined ? {} : { actions }),
	};
}

function parseListItems(raw: unknown): PluginViewListItem[] | undefined {
	if (!Array.isArray(raw)) return undefined;
	const out: PluginViewListItem[] = [];
	for (const item of raw) {
		const parsed = parseListItem(item);
		if (parsed === undefined) return undefined;
		out.push(parsed);
	}
	return out;
}

function parseBlock(raw: unknown): PluginViewBlock | undefined {
	if (!isRecord(raw)) return undefined;
	const id = asNonEmptyString(raw.id);
	const type = asString(raw.type);
	if (id === undefined || type === undefined) return undefined;

	switch (type) {
		case "empty": {
			const message = asString(raw.message);
			if (message === undefined) return undefined;
			const icon = asNonEmptyString(raw.icon);
			const action = raw.action === undefined ? undefined : parseAction(raw.action);
			if (raw.action !== undefined && action === undefined) return undefined;
			return {
				type,
				id,
				...(icon === undefined ? {} : { icon }),
				message,
				...(action === undefined ? {} : { action }),
			};
		}
		case "card": {
			let header: Extract<PluginViewBlock, { type: "card" }>["header"];
			if (raw.header !== undefined) {
				if (!isRecord(raw.header)) return undefined;
				const title = asNonEmptyString(raw.header.title);
				if (title === undefined) return undefined;
				const subtitle = asString(raw.header.subtitle);
				const statusTone = parseTone(raw.header.statusTone);
				const icon = asNonEmptyString(raw.header.icon);
				let toggle: PluginViewCardToggle | undefined;
				if (raw.header.toggle !== undefined) {
					if (!isRecord(raw.header.toggle) || typeof raw.header.toggle.checked !== "boolean") {
						return undefined;
					}
					const toggleRpc = parseRpcCall(raw.header.toggle.rpc);
					if (toggleRpc === undefined) return undefined;
					const valueField = asNonEmptyString(raw.header.toggle.valueField);
					toggle = {
						checked: raw.header.toggle.checked,
						...(raw.header.toggle.disabled === true ? { disabled: true } : {}),
						...(valueField === undefined ? {} : { valueField }),
						rpc: toggleRpc,
					};
				}
				const actions = raw.header.actions === undefined ? undefined : parseActions(raw.header.actions);
				if (raw.header.actions !== undefined && actions === undefined) return undefined;
				header = {
					title,
					...(subtitle === undefined ? {} : { subtitle }),
					...(statusTone === undefined ? {} : { statusTone }),
					...(icon === undefined ? {} : { icon }),
					...(toggle === undefined ? {} : { toggle }),
					...(actions === undefined ? {} : { actions }),
				};
			}
			const error = asString(raw.error);
			let rows: PluginViewRow[] | undefined;
			if (raw.rows !== undefined) {
				if (!Array.isArray(raw.rows)) return undefined;
				rows = [];
				for (const rawRow of raw.rows) {
					const row = parseRow(rawRow);
					if (row === undefined) return undefined;
					rows.push(row);
				}
			}
			let footer: Extract<PluginViewBlock, { type: "card" }>["footer"];
			if (raw.footer !== undefined) {
				if (!isRecord(raw.footer)) return undefined;
				const leading = raw.footer.leading === undefined ? undefined : parseActions(raw.footer.leading);
				const trailing = raw.footer.trailing === undefined ? undefined : parseActions(raw.footer.trailing);
				if (
					(raw.footer.leading !== undefined && leading === undefined) ||
					(raw.footer.trailing !== undefined && trailing === undefined)
				) {
					return undefined;
				}
				footer = {
					...(leading === undefined ? {} : { leading }),
					...(trailing === undefined ? {} : { trailing }),
				};
			}
			let subList: Extract<PluginViewBlock, { type: "card" }>["subList"];
			if (raw.subList !== undefined) {
				if (!isRecord(raw.subList)) return undefined;
				const items = parseListItems(raw.subList.items);
				if (items === undefined) return undefined;
				const emptyText = asString(raw.subList.emptyText);
				subList = { ...(emptyText === undefined ? {} : { emptyText }), items };
			}
			return {
				type,
				id,
				...(header === undefined ? {} : { header }),
				...(error === undefined ? {} : { error }),
				...(rows === undefined ? {} : { rows }),
				...(footer === undefined ? {} : { footer }),
				...(subList === undefined ? {} : { subList }),
			};
		}
		case "qr": {
			const qrSvg = asNonEmptyString(raw.qrSvg);
			const hint = asString(raw.hint);
			if (qrSvg === undefined || hint === undefined) return undefined;
			const actions = raw.actions === undefined ? undefined : parseActions(raw.actions);
			if (raw.actions !== undefined && actions === undefined) return undefined;
			return { type, id, qrSvg, hint, ...(actions === undefined ? {} : { actions }) };
		}
		case "form": {
			const submitLabel = asNonEmptyString(raw.submitLabel);
			const rpc = parseRpcCall(raw.rpc);
			if (submitLabel === undefined || rpc === undefined || !Array.isArray(raw.fields)) {
				return undefined;
			}
			const fields: PluginViewFormField[] = [];
			for (const rawField of raw.fields) {
				const field = parseFormField(rawField);
				if (field === undefined) return undefined;
				fields.push(field);
			}
			const title = asString(raw.title);
			const cancelAction = raw.cancelAction === undefined ? undefined : parseAction(raw.cancelAction);
			if (raw.cancelAction !== undefined && cancelAction === undefined) return undefined;
			return {
				type,
				id,
				...(title === undefined ? {} : { title }),
				fields,
				submitLabel,
				...(cancelAction === undefined ? {} : { cancelAction }),
				rpc,
			};
		}
		case "list": {
			const items = parseListItems(raw.items);
			if (items === undefined) return undefined;
			const title = asString(raw.title);
			const emptyText = asString(raw.emptyText);
			return {
				type,
				id,
				...(title === undefined ? {} : { title }),
				...(emptyText === undefined ? {} : { emptyText }),
				items,
			};
		}
		case "markdown": {
			const content = asString(raw.content);
			if (content === undefined) return undefined;
			return { type, id, content };
		}
		default:
			return undefined;
	}
}

/**
 * 严格校验并清洗插件后端返回的声明式视图文档；任意结构畸形时返回 `undefined`。
 */
export function parsePluginViewDocument(raw: unknown): PluginViewDocument | undefined {
	if (!isRecord(raw)) return undefined;
	const title = asNonEmptyString(raw.title);
	if (title === undefined || !Array.isArray(raw.blocks)) return undefined;
	const subtitle = asString(raw.subtitle);
	const activeNavId = asNonEmptyString(raw.activeNavId);

	let nav: PluginViewNavItem[] | undefined;
	if (raw.nav !== undefined) {
		if (!Array.isArray(raw.nav)) return undefined;
		nav = [];
		for (const rawNav of raw.nav) {
			const item = parseNavItem(rawNav);
			if (item === undefined) return undefined;
			nav.push(item);
		}
	}

	const headerActions = raw.headerActions === undefined ? undefined : parseActions(raw.headerActions);
	if (raw.headerActions !== undefined && headerActions === undefined) return undefined;

	let notice: PluginViewDocument["notice"];
	if (raw.notice !== undefined) {
		if (!isRecord(raw.notice)) return undefined;
		const tone = asString(raw.notice.tone);
		const message = asString(raw.notice.message);
		if (tone === undefined || !VALID_NOTICE_TONES.has(tone) || message === undefined) return undefined;
		notice = { tone: tone as "info" | "warn" | "err", message };
	}

	const blocks: PluginViewBlock[] = [];
	for (const rawBlock of raw.blocks) {
		const block = parseBlock(rawBlock);
		if (block === undefined) return undefined;
		blocks.push(block);
	}

	const pollIntervalMs =
		typeof raw.pollIntervalMs === "number" && Number.isFinite(raw.pollIntervalMs)
			? raw.pollIntervalMs
			: undefined;
	const pollRpc = raw.pollRpc === undefined ? undefined : parseRpcCall(raw.pollRpc);
	if (raw.pollRpc !== undefined && pollRpc === undefined) return undefined;

	return {
		title,
		...(subtitle === undefined ? {} : { subtitle }),
		...(nav === undefined ? {} : { nav }),
		...(activeNavId === undefined ? {} : { activeNavId }),
		...(headerActions === undefined ? {} : { headerActions }),
		...(notice === undefined ? {} : { notice }),
		blocks,
		...(pollIntervalMs === undefined ? {} : { pollIntervalMs }),
		...(pollRpc === undefined ? {} : { pollRpc }),
	};
}
