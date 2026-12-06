/**
 * v3 协议契约快照的数据结构与方向性兼容性比对。
 *
 * 本模块是纯函数模块，仅操作 JSON 友好的规范化类型树，不依赖 Node API、TypeBox 或
 * TypeScript 编译器。快照生成见 `contract-snapshot.ts`，CI 门禁见 `v3-compatibility.test.ts`。
 */

import type { AuthTier } from "../contract.ts";

/** 允许在不递增协议主版本的前提下追加新成员的开放联合名白名单。 */
export const OPEN_UNION_NAMES: ReadonlySet<string> = new Set(["Action", "Capability", "ErrorCode"]);

/** 规范化后的类型树节点（字段键与联合分支均已确定性排序）。 */
export type NormalizedType =
	| { kind: "string"; pattern?: string }
	| { kind: "number"; minimum?: number; maximum?: number; integer?: boolean }
	| { kind: "boolean" }
	| { kind: "null" }
	| { kind: "undefined" }
	| { kind: "void" }
	| { kind: "never" }
	| { kind: "any" }
	| { kind: "unknown" }
	| { kind: "template"; pattern: string }
	| { kind: "literal"; value: string | number | boolean }
	| { kind: "array"; element: NormalizedType; minItems?: number; maxItems?: number }
	| { kind: "tuple"; elements: NormalizedType[] }
	| {
			kind: "object";
			properties: Record<string, NormalizedProperty>;
			stringIndex?: NormalizedType;
			numberIndex?: NormalizedType;
	  }
	| {
			kind: "union";
			variants: NormalizedType[];
			/** 命中开放联合白名单时记录别名（例如 `Action`、`Capability`、`ErrorCode`） */
			openName?: string;
	  }
	| { kind: "ref"; name: string };

/** 对象属性描述。 */
export interface NormalizedProperty {
	/** 去掉 `?` 带来的 `undefined` 后的值类型 */
	type: NormalizedType;
	/** 是否允许省略或取 `undefined` */
	optional: boolean;
}

/** 一条入站请求方法的快照条目。 */
export interface SnapshotRequestEntry {
	/** 权限档 */
	auth: AuthTier;
	/** TypeBox 入站校验描述 */
	params: NormalizedType;
	/** 要求非空的顶层字符串字段名（已排序） */
	nonEmpty?: string[];
}

/** 一条入站派发动作的快照条目。 */
export interface SnapshotDispatchEntry {
	/** 权限档 */
	auth: AuthTier;
	/** TypeBox 入站动作校验描述 */
	action: NormalizedType;
	/** 要求非空的顶层字符串字段名（已排序） */
	nonEmpty?: string[];
	/** 额外具名守卫函数名 */
	extraGuard?: string;
}

/** 整份协议契约快照。 */
export interface ProtocolContractSnapshot {
	/** 协议主版本 */
	protocolVersion: number;
	/** 所有请求方法（`REQUEST_SCHEMAS`） */
	requests: Record<string, SnapshotRequestEntry>;
	/** 所有可派发动作（`DISPATCH_SCHEMAS`） */
	dispatches: Record<string, SnapshotDispatchEntry>;
	/** 客户端运行时校验的主机帧信封（`SERVER_FRAME_SCHEMAS`） */
	serverFrames: Record<string, NormalizedType>;
	/** TypeChecker 推导的静态类型契约 */
	types: {
		/** `RequestParams`（入站方向） */
		requestParams: Record<string, NormalizedType>;
		/** `RequestResults`（出站方向） */
		requestResults: Record<string, NormalizedType>;
		/** `DispatchActionMap`（入站方向） */
		dispatchActions: Record<string, NormalizedType>;
		/** `OutboundFrame`（出站方向） */
		outboundFrame: NormalizedType;
		/** `Action`（出站方向，开放联合） */
		action: NormalizedType;
	};
}

/** 单条兼容性差异。 */
export interface CompatibilityIssue {
	/** 差异路径，例如 `requests.createTerminal.params.cols` */
	path: string;
	/** 人类可读的原因说明 */
	message: string;
}

/** 快照比对结果：区分阻断 CI 的破坏性变更与需要固化快照的兼容增量变更。 */
export interface CompatibilityReport {
	/** 破坏性变更（新老端互通将失败或契约语义被破坏） */
	breaking: CompatibilityIssue[];
	/** 非破坏性的兼容增量变更（提示运行 `gen:snapshot` 保持基线单调演进） */
	additions: CompatibilityIssue[];
}

const AUTH_RANK: Readonly<Record<AuthTier, number>> = {
	public: 0,
	write: 1,
	admin: 2,
};

/** 确定性序列化类型树，用于联合分支排序与去重。 */
export function canonicalTypeKey(type: NormalizedType): string {
	switch (type.kind) {
		case "string":
			return `string:${type.pattern ?? ""}`;
		case "number":
			return `number:${type.integer ? "int" : "num"}:${type.minimum ?? ""}:${type.maximum ?? ""}`;
		case "boolean":
		case "null":
		case "undefined":
		case "void":
		case "never":
		case "any":
		case "unknown":
			return type.kind;
		case "template":
			return `template:${type.pattern}`;
		case "literal":
			return `literal:${typeof type.value}:${String(type.value)}`;
		case "ref":
			return `ref:${type.name}`;
		case "array":
			return `array:${type.minItems ?? ""}:${type.maxItems ?? ""}[${canonicalTypeKey(type.element)}]`;
		case "tuple":
			return `tuple:[${type.elements.map(canonicalTypeKey).join(",")}]`;
		case "object": {
			const props = Object.keys(type.properties)
				.sort()
				.map((key) => {
					const prop = type.properties[key];
					if (prop === undefined) return "";
					return `${key}${prop.optional ? "?" : ""}:${canonicalTypeKey(prop.type)}`;
				})
				.join(";");
			const strIdx = type.stringIndex ? `|[string]:${canonicalTypeKey(type.stringIndex)}` : "";
			const numIdx = type.numberIndex ? `|[number]:${canonicalTypeKey(type.numberIndex)}` : "";
			return `object:{${props}${strIdx}${numIdx}}`;
		}
		case "union": {
			const items = type.variants.map(canonicalTypeKey).sort();
			return `union(${type.openName ?? ""}):(${items.join("|")})`;
		}
	}
}

/** 规范化并合并 union 节点：展开嵌套 union、合并 `false | true` 为 `boolean`、排序并去重。 */
export function normalizeUnion(variants: NormalizedType[], openName?: string): NormalizedType {
	const flattened: NormalizedType[] = [];
	for (const item of variants) {
		if (item.kind === "never") continue;
		if (item.kind === "union" && item.openName === undefined && openName === undefined) {
			flattened.push(...item.variants);
		} else {
			flattened.push(item);
		}
	}

	let hasFalse = false;
	let hasTrue = false;
	for (const item of flattened) {
		if (item.kind === "literal" && item.value === false) hasFalse = true;
		if (item.kind === "literal" && item.value === true) hasTrue = true;
	}

	const merged: NormalizedType[] = [];
	let addedBoolean = false;
	for (const item of flattened) {
		if (hasFalse && hasTrue && item.kind === "literal" && typeof item.value === "boolean") {
			if (!addedBoolean) {
				merged.push({ kind: "boolean" });
				addedBoolean = true;
			}
			continue;
		}
		merged.push(item);
	}

	const byKey = new Map<string, NormalizedType>();
	for (const item of merged) {
		byKey.set(canonicalTypeKey(item), item);
	}
	const sorted = [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, value]) => value);

	if (sorted.length === 0) {
		return { kind: "never" };
	}
	if (sorted.length === 1 && openName === undefined) {
		const only = sorted[0];
		if (only !== undefined) return only;
	}
	return {
		kind: "union",
		variants: sorted,
		...(openName !== undefined ? { openName } : {}),
	};
}

/** 对已排序属性表构造规范化 object 节点。 */
export function normalizeObject(
	entries: Iterable<[string, NormalizedProperty]>,
	indexes?: { stringIndex?: NormalizedType; numberIndex?: NormalizedType },
): NormalizedType {
	const sortedEntries = [...entries].sort(([a], [b]) => a.localeCompare(b));
	const properties: Record<string, NormalizedProperty> = {};
	for (const [key, prop] of sortedEntries) {
		properties[key] = prop;
	}
	return {
		kind: "object",
		properties,
		...(indexes?.stringIndex !== undefined ? { stringIndex: indexes.stringIndex } : {}),
		...(indexes?.numberIndex !== undefined ? { numberIndex: indexes.numberIndex } : {}),
	};
}

/** 方向：`inbound`（端 -> 主机）与 `outbound`（主机 -> 端）。 */
type Direction = "inbound" | "outbound";

function isOpenUnion(type: NormalizedType): boolean {
	return type.kind === "union" && type.openName !== undefined && OPEN_UNION_NAMES.has(type.openName);
}

/** 从带 `type: "response"` / `type: "action"` 等嵌套对象的 `OutboundFrame` 分支里区分同名 `type`。 */
function variantMatchKey(variant: NormalizedType, discKey: string | undefined): string {
	if (discKey !== undefined) {
		const value = discriminatorValue(variant, discKey);
		if (value !== undefined && variant.kind === "object" && discKey === "type") {
			if (value === "string:response" && variant.properties.ok?.type.kind === "literal") {
				return `string:response:${String(variant.properties.ok.type.value)}`;
			}
			// `ActionFrame` 与 `RejectedActionFrame` 共用 `type: "action"`，按 rejectionReason 是否必填区分
			if (value === "string:action" && variant.properties.rejectionReason !== undefined) {
				return `string:action:${variant.properties.rejectionReason.optional ? "normal" : "rejected"}`;
			}
		}
		if (value !== undefined) {
			return value;
		}
	}
	return canonicalTypeKey(variant);
}

/** 若联合里的成员都是带标识字面量属性的对象，提取判别键便于按分支精确对齐。 */
function findDiscriminatorKey(variants: NormalizedType[]): string | undefined {
	for (const candidateKey of ["type", "kind", "role"]) {
		const seen = new Set<string>();
		let allObjectsWithLiteral = variants.length > 0;
		for (const variant of variants) {
			if (variant.kind !== "object") {
				allObjectsWithLiteral = false;
				break;
			}
			const prop = variant.properties[candidateKey];
			if (prop === undefined || prop.optional || prop.type.kind !== "literal") {
				allObjectsWithLiteral = false;
				break;
			}
			const key = variantMatchKey(variant, candidateKey);
			if (seen.has(key)) {
				allObjectsWithLiteral = false;
				break;
			}
			seen.add(key);
		}
		if (allObjectsWithLiteral) {
			return candidateKey;
		}
	}
	return undefined;
}

function discriminatorValue(variant: NormalizedType, key: string): string | undefined {
	if (variant.kind !== "object") return undefined;
	const prop = variant.properties[key];
	if (prop?.type.kind === "literal") {
		return `${typeof prop.type.value}:${String(prop.type.value)}`;
	}
	return undefined;
}

function describeVariant(variant: NormalizedType): string {
	if (variant.kind === "literal") {
		return JSON.stringify(variant.value);
	}
	if (variant.kind === "object") {
		for (const key of ["type", "kind"]) {
			const prop = variant.properties[key];
			if (prop?.type.kind === "literal") {
				return `{ ${key}: ${JSON.stringify(prop.type.value)}, ... }`;
			}
		}
	}
	return canonicalTypeKey(variant);
}

/** 比对两组 `nonEmpty` 约束与 `extraGuard`。 */
function compareGuards(
	path: string,
	base: { auth: AuthTier; nonEmpty?: string[]; extraGuard?: string },
	cur: { auth: AuthTier; nonEmpty?: string[]; extraGuard?: string },
	report: CompatibilityReport,
): void {
	if (AUTH_RANK[cur.auth] > AUTH_RANK[base.auth]) {
		report.breaking.push({
			path: `${path}.auth`,
			message: `权限档收紧：${base.auth} -> ${cur.auth}`,
		});
	} else if (AUTH_RANK[cur.auth] < AUTH_RANK[base.auth]) {
		report.additions.push({
			path: `${path}.auth`,
			message: `权限档放宽：${base.auth} -> ${cur.auth}`,
		});
	}

	const baseNonEmpty = new Set(base.nonEmpty ?? []);
	const curNonEmpty = new Set(cur.nonEmpty ?? []);
	for (const field of curNonEmpty) {
		if (!baseNonEmpty.has(field)) {
			report.breaking.push({
				path: `${path}.nonEmpty.${field}`,
				message: `入站字段 ${field} 新增非空约束`,
			});
		}
	}
	for (const field of baseNonEmpty) {
		if (!curNonEmpty.has(field)) {
			report.additions.push({
				path: `${path}.nonEmpty.${field}`,
				message: `入站字段 ${field} 放宽非空约束`,
			});
		}
	}

	if (cur.extraGuard !== undefined && cur.extraGuard !== base.extraGuard) {
		report.breaking.push({
			path: `${path}.extraGuard`,
			message: `入站额外守卫收紧或变更：${base.extraGuard ?? "无"} -> ${cur.extraGuard}`,
		});
	} else if (base.extraGuard !== undefined && cur.extraGuard === undefined) {
		report.additions.push({
			path: `${path}.extraGuard`,
			message: `移除入站额外守卫：${base.extraGuard}`,
		});
	}
}

function compareType(
	path: string,
	direction: Direction,
	base: NormalizedType,
	cur: NormalizedType,
	report: CompatibilityReport,
): void {
	if (canonicalTypeKey(base) === canonicalTypeKey(cur)) {
		return;
	}

	// 入站放宽到 unknown / any 兼容；反之缩窄必断
	if (direction === "inbound" && (cur.kind === "unknown" || cur.kind === "any")) {
		report.additions.push({ path, message: `入站类型放宽为 ${cur.kind}` });
		return;
	}
	if (direction === "outbound" && (base.kind === "unknown" || base.kind === "any")) {
		// 出站 `ResponseFrame.data: unknown` 之类保持 unknown 不变，改具体类型会收紧或改变契约
		report.breaking.push({ path, message: `出站类型由 ${base.kind} 变为 ${cur.kind}` });
		return;
	}
	if (base.kind === "unknown" || base.kind === "any" || cur.kind === "unknown" || cur.kind === "any") {
		report.breaking.push({ path, message: `类型变化：${base.kind} -> ${cur.kind}` });
		return;
	}

	// 一侧不是 union 时（例如 `"a"` 扩展为 `"a" | "b"`），包一层单元素 union 统一判定封闭/开放联合与扩宽
	if (base.kind === "union" || cur.kind === "union") {
		compareUnion(path, direction, base, cur, report);
		return;
	}

	if (base.kind !== cur.kind) {
		report.breaking.push({ path, message: `类型改变：${base.kind} -> ${cur.kind}` });
		return;
	}

	switch (base.kind) {
		case "string": {
			const target = cur as Extract<NormalizedType, { kind: "string" }>;
			if (target.pattern !== undefined && target.pattern !== base.pattern) {
				report.breaking.push({
					path,
					message: `字符串模式收紧：${base.pattern ?? "无"} -> ${target.pattern}`,
				});
			} else if (base.pattern !== undefined && target.pattern === undefined) {
				report.additions.push({ path, message: `移除字符串模式约束：${base.pattern}` });
			}
			return;
		}
		case "number": {
			const target = cur as Extract<NormalizedType, { kind: "number" }>;
			if (Boolean(base.integer) !== Boolean(target.integer)) {
				if (direction === "inbound" && base.integer && !target.integer) {
					report.additions.push({ path, message: "数值类型由 integer 放宽为 number" });
				} else {
					report.breaking.push({
						path,
						message: `数值精度变化：${base.integer ? "integer" : "number"} -> ${target.integer ? "integer" : "number"}`,
					});
				}
			}
			if (target.minimum !== undefined && (base.minimum === undefined || target.minimum > base.minimum)) {
				if (direction === "inbound") {
					report.breaking.push({
						path,
						message: `数值下界收窄：${base.minimum ?? "-∞"} -> ${target.minimum}`,
					});
				} else {
					report.additions.push({
						path,
						message: `出站数值下界收紧：${base.minimum ?? "-∞"} -> ${target.minimum}`,
					});
				}
			} else if (
				target.minimum !== base.minimum &&
				(target.minimum === undefined || (base.minimum !== undefined && target.minimum < base.minimum))
			) {
				if (direction === "inbound") {
					report.additions.push({
						path,
						message: `数值下界放宽：${base.minimum} -> ${target.minimum ?? "-∞"}`,
					});
				} else {
					report.breaking.push({
						path,
						message: `出站数值下界放宽：${base.minimum} -> ${target.minimum ?? "-∞"}`,
					});
				}
			}
			if (target.maximum !== undefined && (base.maximum === undefined || target.maximum < base.maximum)) {
				if (direction === "inbound") {
					report.breaking.push({
						path,
						message: `数值上界收窄：${base.maximum ?? "+∞"} -> ${target.maximum}`,
					});
				} else {
					report.additions.push({
						path,
						message: `出站数值上界收紧：${base.maximum ?? "+∞"} -> ${target.maximum}`,
					});
				}
			} else if (
				target.maximum !== base.maximum &&
				(target.maximum === undefined || (base.maximum !== undefined && target.maximum > base.maximum))
			) {
				if (direction === "inbound") {
					report.additions.push({
						path,
						message: `数值上界放宽：${base.maximum} -> ${target.maximum ?? "+∞"}`,
					});
				} else {
					report.breaking.push({
						path,
						message: `出站数值上界放宽：${base.maximum} -> ${target.maximum ?? "+∞"}`,
					});
				}
			}
			return;
		}
		case "template": {
			const target = cur as Extract<NormalizedType, { kind: "template" }>;
			if (base.pattern !== target.pattern) {
				report.breaking.push({ path, message: `模板字面量改变：${base.pattern} -> ${target.pattern}` });
			}
			return;
		}
		case "literal": {
			const target = cur as Extract<NormalizedType, { kind: "literal" }>;
			if (base.value !== target.value) {
				report.breaking.push({
					path,
					message: `字面量改变：${JSON.stringify(base.value)} -> ${JSON.stringify(target.value)}`,
				});
			}
			return;
		}
		case "ref": {
			const target = cur as Extract<NormalizedType, { kind: "ref" }>;
			if (base.name !== target.name) {
				report.breaking.push({ path, message: `循环引用目标改变：${base.name} -> ${target.name}` });
			}
			return;
		}
		case "array": {
			const target = cur as Extract<NormalizedType, { kind: "array" }>;
			if (target.minItems !== undefined && (base.minItems === undefined || target.minItems > base.minItems)) {
				if (direction === "inbound") {
					report.breaking.push({
						path,
						message: `数组最小长度收窄：${base.minItems ?? 0} -> ${target.minItems}`,
					});
				} else {
					report.additions.push({
						path,
						message: `出站数组最小长度收紧：${base.minItems ?? 0} -> ${target.minItems}`,
					});
				}
			} else if (base.minItems !== target.minItems) {
				if (direction === "inbound") {
					report.additions.push({
						path,
						message: `数组最小长度放宽：${base.minItems} -> ${target.minItems ?? 0}`,
					});
				} else {
					report.breaking.push({
						path,
						message: `出站数组最小长度放宽：${base.minItems} -> ${target.minItems ?? 0}`,
					});
				}
			}
			if (target.maxItems !== undefined && (base.maxItems === undefined || target.maxItems < base.maxItems)) {
				if (direction === "inbound") {
					report.breaking.push({
						path,
						message: `数组最大长度收窄：${base.maxItems ?? "∞"} -> ${target.maxItems}`,
					});
				} else {
					report.additions.push({
						path,
						message: `出站数组最大长度收紧：${base.maxItems ?? "∞"} -> ${target.maxItems}`,
					});
				}
			} else if (base.maxItems !== target.maxItems) {
				if (direction === "inbound") {
					report.additions.push({
						path,
						message: `数组最大长度放宽：${base.maxItems} -> ${target.maxItems ?? "∞"}`,
					});
				} else {
					report.breaking.push({
						path,
						message: `出站数组最大长度放宽：${base.maxItems} -> ${target.maxItems ?? "∞"}`,
					});
				}
			}
			compareType(`${path}[]`, direction, base.element, target.element, report);
			return;
		}
		case "tuple": {
			const target = cur as Extract<NormalizedType, { kind: "tuple" }>;
			if (base.elements.length !== target.elements.length) {
				report.breaking.push({
					path,
					message: `元组长度变化：${base.elements.length} -> ${target.elements.length}`,
				});
				return;
			}
			for (let i = 0; i < base.elements.length; i++) {
				const baseEl = base.elements[i];
				const curEl = target.elements[i];
				if (baseEl !== undefined && curEl !== undefined) {
					compareType(`${path}[${i}]`, direction, baseEl, curEl, report);
				}
			}
			return;
		}
		case "object": {
			const target = cur as Extract<NormalizedType, { kind: "object" }>;
			compareObjects(path, direction, base, target, report);
			return;
		}
		case "boolean":
		case "null":
		case "undefined":
		case "void":
		case "never":
			return;
	}
}

function compareObjects(
	path: string,
	direction: Direction,
	base: Extract<NormalizedType, { kind: "object" }>,
	cur: Extract<NormalizedType, { kind: "object" }>,
	report: CompatibilityReport,
): void {
	const baseKeys = Object.keys(base.properties).sort();
	const curKeys = Object.keys(cur.properties).sort();

	for (const key of baseKeys) {
		const baseProp = base.properties[key];
		const curProp = cur.properties[key];
		if (baseProp === undefined) continue;
		const propPath = `${path}.${key}`;
		if (curProp === undefined) {
			report.breaking.push({ path: propPath, message: "删除既有字段" });
			continue;
		}
		if (baseProp.optional && !curProp.optional) {
			if (direction === "inbound") {
				report.breaking.push({ path: propPath, message: "入站字段由可选变为必填" });
			} else {
				report.additions.push({ path: propPath, message: "出站字段由可选收紧为必填" });
			}
		} else if (!baseProp.optional && curProp.optional) {
			if (direction === "outbound") {
				report.breaking.push({ path: propPath, message: "出站字段由必填变为可选" });
			} else {
				report.additions.push({ path: propPath, message: "入站字段由必填放宽为可选" });
			}
		}
		compareType(propPath, direction, baseProp.type, curProp.type, report);
	}

	for (const key of curKeys) {
		if (key in base.properties) continue;
		const curProp = cur.properties[key];
		if (curProp === undefined) continue;
		const propPath = `${path}.${key}`;
		if (!curProp.optional) {
			report.breaking.push({
				path: propPath,
				message: direction === "outbound" ? "出站对象新增必填字段" : "入站对象新增必填字段",
			});
		} else {
			report.additions.push({
				path: propPath,
				message: direction === "outbound" ? "出站对象新增可选字段" : "入站对象新增可选字段",
			});
		}
	}

	// 索引签名（例如 Record<string, T>）
	if (base.stringIndex !== undefined && cur.stringIndex !== undefined) {
		compareType(`${path}[string]`, direction, base.stringIndex, cur.stringIndex, report);
	} else if (base.stringIndex !== cur.stringIndex) {
		report.breaking.push({ path: `${path}[string]`, message: "字符串索引签名增删变化" });
	}
	if (base.numberIndex !== undefined && cur.numberIndex !== undefined) {
		compareType(`${path}[number]`, direction, base.numberIndex, cur.numberIndex, report);
	} else if (base.numberIndex !== cur.numberIndex) {
		report.breaking.push({ path: `${path}[number]`, message: "数值索引签名增删变化" });
	}
}

function compareUnion(
	path: string,
	direction: Direction,
	base: NormalizedType,
	cur: NormalizedType,
	report: CompatibilityReport,
): void {
	const baseVariants = base.kind === "union" ? base.variants : [base];
	const curVariants = cur.kind === "union" ? cur.variants : [cur];
	const openUnion = isOpenUnion(base) || isOpenUnion(cur);
	// 对联合整体，尝试按判别字面量对齐同构分支，避免微调字段时误报成整条分支删除+新增
	const discKey = findDiscriminatorKey(baseVariants) ?? findDiscriminatorKey(curVariants);

	const baseMap = new Map<string, NormalizedType>();
	for (const variant of baseVariants) {
		baseMap.set(variantMatchKey(variant, discKey), variant);
	}
	const curMap = new Map<string, NormalizedType>();
	for (const variant of curVariants) {
		curMap.set(variantMatchKey(variant, discKey), variant);
	}

	for (const [key, baseVariant] of baseMap) {
		const curVariant = curMap.get(key);
		if (curVariant === undefined) {
			report.breaking.push({
				path,
				message: `联合类型移除成员：${describeVariant(baseVariant)}`,
			});
			continue;
		}
		const branchLabel = discKey !== undefined ? `[${describeVariant(baseVariant)}]` : "";
		compareType(`${path}${branchLabel}`, direction, baseVariant, curVariant, report);
	}

	for (const [key, curVariant] of curMap) {
		if (baseMap.has(key)) continue;
		const desc = describeVariant(curVariant);
		// 出站开放联合白名单（Action / Capability / ErrorCode）与入站联合加宽允许新增成员，其余封闭联合一律阻断
		if (openUnion || direction === "inbound") {
			report.additions.push({
				path,
				message: openUnion
					? `开放联合(${base.kind === "union" ? (base.openName ?? cur.kind) : cur.kind})新增成员：${desc}`
					: `入站联合新增成员：${desc}`,
			});
		} else {
			report.breaking.push({
				path,
				message: `封闭联合新增成员：${desc}`,
			});
		}
	}
}

/** 比对两份协议契约快照，输出破坏性变更与兼容增量变更列表。 */
export function checkV3Compatibility(
	baseline: ProtocolContractSnapshot,
	current: ProtocolContractSnapshot,
): CompatibilityReport {
	const report: CompatibilityReport = { breaking: [], additions: [] };

	// 1. 协议主版本号必须保持 3
	if (baseline.protocolVersion !== current.protocolVersion) {
		report.breaking.push({
			path: "protocolVersion",
			message: `协议主版本变化：${baseline.protocolVersion} -> ${current.protocolVersion}`,
		});
	}

	// 2. REQUEST_SCHEMAS（入站）
	for (const method of Object.keys(baseline.requests).sort()) {
		const baseReq = baseline.requests[method];
		const curReq = current.requests[method];
		if (baseReq === undefined) continue;
		const entryPath = `requests.${method}`;
		if (curReq === undefined) {
			report.breaking.push({ path: entryPath, message: "移除既有请求方法" });
			continue;
		}
		compareGuards(entryPath, baseReq, curReq, report);
		compareType(`${entryPath}.params`, "inbound", baseReq.params, curReq.params, report);
	}
	for (const method of Object.keys(current.requests).sort()) {
		if (!(method in baseline.requests)) {
			report.additions.push({ path: `requests.${method}`, message: "新增请求方法" });
		}
	}

	// 3. DISPATCH_SCHEMAS（入站）
	for (const actionType of Object.keys(baseline.dispatches).sort()) {
		const baseDisp = baseline.dispatches[actionType];
		const curDisp = current.dispatches[actionType];
		if (baseDisp === undefined) continue;
		const entryPath = `dispatches["${actionType}"]`;
		if (curDisp === undefined) {
			report.breaking.push({ path: entryPath, message: "移除既有可派发动作" });
			continue;
		}
		compareGuards(entryPath, baseDisp, curDisp, report);
		compareType(`${entryPath}.action`, "inbound", baseDisp.action, curDisp.action, report);
	}
	for (const actionType of Object.keys(current.dispatches).sort()) {
		if (!(actionType in baseline.dispatches)) {
			report.additions.push({ path: `dispatches["${actionType}"]`, message: "新增可派发动作" });
		}
	}

	// 4. SERVER_FRAME_SCHEMAS（端侧校验的主机信封：按出站契约比对，但新帧放行逻辑受 OutboundFrame 控制）
	for (const frameName of Object.keys(baseline.serverFrames).sort()) {
		const baseFrame = baseline.serverFrames[frameName];
		const curFrame = current.serverFrames[frameName];
		if (baseFrame === undefined) continue;
		const entryPath = `serverFrames.${frameName}`;
		if (curFrame === undefined) {
			report.breaking.push({ path: entryPath, message: "移除既有服务端帧信封校验" });
			continue;
		}
		compareType(entryPath, "outbound", baseFrame, curFrame, report);
	}
	for (const frameName of Object.keys(current.serverFrames).sort()) {
		if (!(frameName in baseline.serverFrames)) {
			report.breaking.push({
				path: `serverFrames.${frameName}`,
				message: "新增未在 v3 基线内的顶层服务端帧信封（封闭帧集合不允许静默新增）",
			});
		}
	}

	// 5. TypeChecker 推导的静态接口：RequestParams / DispatchActionMap（入站）与 RequestResults / OutboundFrame / Action（出站）
	for (const method of Object.keys(baseline.types.requestParams).sort()) {
		const baseType = baseline.types.requestParams[method];
		const curType = current.types.requestParams[method];
		if (baseType === undefined) continue;
		const entryPath = `types.requestParams.${method}`;
		if (curType === undefined) {
			report.breaking.push({ path: entryPath, message: "RequestParams 移除既有方法" });
			continue;
		}
		compareType(entryPath, "inbound", baseType, curType, report);
	}
	for (const method of Object.keys(current.types.requestParams).sort()) {
		if (!(method in baseline.types.requestParams)) {
			report.additions.push({ path: `types.requestParams.${method}`, message: "RequestParams 新增方法" });
		}
	}

	for (const actionType of Object.keys(baseline.types.dispatchActions).sort()) {
		const baseType = baseline.types.dispatchActions[actionType];
		const curType = current.types.dispatchActions[actionType];
		if (baseType === undefined) continue;
		const entryPath = `types.dispatchActions["${actionType}"]`;
		if (curType === undefined) {
			report.breaking.push({ path: entryPath, message: "DispatchActionMap 移除既有动作" });
			continue;
		}
		compareType(entryPath, "inbound", baseType, curType, report);
	}
	for (const actionType of Object.keys(current.types.dispatchActions).sort()) {
		if (!(actionType in baseline.types.dispatchActions)) {
			report.additions.push({
				path: `types.dispatchActions["${actionType}"]`,
				message: "DispatchActionMap 新增动作",
			});
		}
	}

	for (const method of Object.keys(baseline.types.requestResults).sort()) {
		const baseType = baseline.types.requestResults[method];
		const curType = current.types.requestResults[method];
		if (baseType === undefined) continue;
		const entryPath = `types.requestResults.${method}`;
		if (curType === undefined) {
			report.breaking.push({ path: entryPath, message: "RequestResults 移除既有方法" });
			continue;
		}
		compareType(entryPath, "outbound", baseType, curType, report);
	}
	for (const method of Object.keys(current.types.requestResults).sort()) {
		if (!(method in baseline.types.requestResults)) {
			report.additions.push({ path: `types.requestResults.${method}`, message: "RequestResults 新增方法" });
		}
	}

	compareType(
		"types.outboundFrame",
		"outbound",
		baseline.types.outboundFrame,
		current.types.outboundFrame,
		report,
	);
	compareType("types.action", "outbound", baseline.types.action, current.types.action, report);

	return report;
}
