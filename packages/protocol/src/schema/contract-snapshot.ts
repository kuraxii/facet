/**
 * 从当前源码（`contracts.ts` 与 TypeScript 静态类型定义）提取规范化的 v3 契约快照。
 *
 * 仅在构建期脚本与测试中运行，不被 `src/index.ts` 导出，运行时代码永不引入本模块或
 * `typescript` / `typebox`。
 */

import type { TSchema } from "typebox";
import ts from "typescript";
import { PROTOCOL_VERSION } from "../wire.ts";
import {
	type NormalizedProperty,
	type NormalizedType,
	normalizeObject,
	normalizeUnion,
	OPEN_UNION_NAMES,
	type ProtocolContractSnapshot,
	type SnapshotDispatchEntry,
	type SnapshotRequestEntry,
} from "./contract-compat.ts";
import {
	DISPATCH_SCHEMAS,
	type DispatchSchemaEntry,
	REQUEST_SCHEMAS,
	type RequestSchemaEntry,
	SERVER_FRAME_SCHEMAS,
} from "./contracts.ts";

/** 把一条 TypeBox Schema 转为规范化类型树。 */
export function normalizeTypeBoxSchema(schema: TSchema): NormalizedType {
	const raw = schema as Record<string, unknown>;
	if ("const" in raw && raw.const !== undefined) {
		const value = raw.const;
		if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
			return { kind: "literal", value };
		}
	}

	if (Array.isArray(raw.anyOf)) {
		return normalizeUnion(raw.anyOf.map((branch) => normalizeTypeBoxSchema(branch as TSchema)));
	}

	switch (raw.type) {
		case "string":
			return {
				kind: "string",
				...(typeof raw.pattern === "string" ? { pattern: raw.pattern } : {}),
			};
		case "integer":
		case "number":
			return {
				kind: "number",
				...(raw.type === "integer" ? { integer: true } : {}),
				...(typeof raw.minimum === "number" ? { minimum: raw.minimum } : {}),
				...(typeof raw.maximum === "number" ? { maximum: raw.maximum } : {}),
			};
		case "boolean":
			return { kind: "boolean" };
		case "null":
			return { kind: "null" };
		case "array":
			return {
				kind: "array",
				element: normalizeTypeBoxSchema((raw.items ?? {}) as TSchema),
				...(typeof raw.minItems === "number" ? { minItems: raw.minItems } : {}),
				...(typeof raw.maxItems === "number" ? { maxItems: raw.maxItems } : {}),
			};
		case "object": {
			const requiredSet = new Set(Array.isArray(raw.required) ? (raw.required as string[]) : []);
			const propsRecord =
				typeof raw.properties === "object" && raw.properties !== null
					? (raw.properties as Record<string, TSchema>)
					: {};
			const entries: [string, NormalizedProperty][] = Object.entries(propsRecord).map(([key, propSchema]) => [
				key,
				{
					type: normalizeTypeBoxSchema(propSchema),
					optional: !requiredSet.has(key),
				},
			]);
			const additional =
				typeof raw.additionalProperties === "object" && raw.additionalProperties !== null
					? normalizeTypeBoxSchema(raw.additionalProperties as TSchema)
					: undefined;
			return normalizeObject(entries, additional !== undefined ? { stringIndex: additional } : undefined);
		}
		default:
			// `Type.Unknown()` / `Type.Any()` / 无具体约束的 `Unsafe<T>` 序列化为 `{}`
			return { kind: "unknown" };
	}
}

/** 定位 `@facet/protocol` 包根目录（兼容从仓库根或包目录运行）。 */
function resolveProtocolRoot(explicitRoot?: string): string {
	if (explicitRoot !== undefined) {
		return explicitRoot;
	}
	const cwd = ts.sys.getCurrentDirectory();
	const directWire = `${cwd}/src/wire.ts`;
	if (ts.sys.fileExists(directWire)) {
		return cwd;
	}
	const workspaceRoot = `${cwd}/packages/protocol`;
	if (ts.sys.fileExists(`${workspaceRoot}/src/wire.ts`)) {
		return workspaceRoot;
	}
	throw new Error(`找不到 @facet/protocol 包根目录（当前工作目录：${cwd}）`);
}

function resolveSymbolName(type: ts.Type, checker: ts.TypeChecker): string {
	if (type.aliasSymbol !== undefined) {
		return String(type.aliasSymbol.escapedName);
	}
	if (type.symbol !== undefined) {
		return String(type.symbol.escapedName);
	}
	return checker.typeToString(type);
}

/** 从可选属性的声明 AST 中取未拼入 `undefined` 前的原始开放联合别名类型（例如 `ErrorCode`）。 */
function extractDeclaredOpenUnion(symbol: ts.Symbol, checker: ts.TypeChecker): ts.Type | undefined {
	const declarations = symbol.getDeclarations();
	if (declarations === undefined) return undefined;
	for (const decl of declarations) {
		if ((ts.isPropertySignature(decl) || ts.isPropertyDeclaration(decl)) && decl.type !== undefined) {
			const declared = checker.getTypeFromTypeNode(decl.type);
			const aliasName = declared.aliasSymbol?.escapedName;
			if (aliasName !== undefined && OPEN_UNION_NAMES.has(String(aliasName))) {
				return declared;
			}
		}
	}
	return undefined;
}

/**
 * 使用 TypeScript TypeChecker 递归规范化静态类型。
 *
 * - 仅对真正处于当前活跃展开栈内的类型止环返回 `{ kind: "ref", name }`；
 * - 所有非循环类型别名一律按结构完整展开，不折叠非循环复用；
 * - 合并 `false | true` 为 `boolean`、规范化属性可选性、对对象键与联合分支确定性排序。
 */
function normalizeTsType(
	type: ts.Type,
	checker: ts.TypeChecker,
	location: ts.Node,
	activeStack: Set<ts.Type>,
): NormalizedType {
	if (activeStack.size > 64) {
		throw new Error(`类型展开深度超过上限，疑似未收敛的泛型递归：${checker.typeToString(type)}`);
	}

	const flags = type.getFlags();
	if (flags & ts.TypeFlags.Any) return { kind: "any" };
	if (flags & ts.TypeFlags.Unknown) return { kind: "unknown" };
	if (flags & ts.TypeFlags.Never) return { kind: "never" };
	if (flags & ts.TypeFlags.Void) return { kind: "void" };
	if (flags & ts.TypeFlags.Undefined) return { kind: "undefined" };
	if (flags & ts.TypeFlags.Null) return { kind: "null" };
	if (flags & ts.TypeFlags.Boolean) return { kind: "boolean" };
	if (flags & ts.TypeFlags.String) return { kind: "string" };
	if (flags & ts.TypeFlags.Number) return { kind: "number" };

	if (type.isStringLiteral()) return { kind: "literal", value: type.value };
	if (type.isNumberLiteral()) return { kind: "literal", value: type.value };
	if (flags & ts.TypeFlags.BooleanLiteral) {
		// `intrinsicName` 是 TS 内部标志位，区分 `true` 与 `false` 字面量最可靠
		const intrinsicName = (type as { intrinsicName?: string }).intrinsicName;
		return { kind: "literal", value: intrinsicName === "true" };
	}

	if (flags & ts.TypeFlags.TemplateLiteral) {
		const template = type as ts.TemplateLiteralType;
		let pattern = template.texts[0] ?? "";
		for (let i = 0; i < template.types.length; i++) {
			const slotType = template.types[i];
			const slotRendered =
				slotType !== undefined
					? formatTemplateSlot(normalizeTsType(slotType, checker, location, activeStack))
					: "unknown";
			pattern += `\${${slotRendered}}${template.texts[i + 1] ?? ""}`;
		}
		return { kind: "template", pattern };
	}

	if (activeStack.has(type)) {
		return { kind: "ref", name: resolveSymbolName(type, checker) };
	}

	activeStack.add(type);
	try {
		if (type.isUnion()) {
			const aliasName =
				type.aliasSymbol?.escapedName !== undefined ? String(type.aliasSymbol.escapedName) : undefined;
			const openName = aliasName !== undefined && OPEN_UNION_NAMES.has(aliasName) ? aliasName : undefined;
			const variants = type.types.map((member) => normalizeTsType(member, checker, location, activeStack));
			return normalizeUnion(variants, openName);
		}

		if (checker.isTupleType(type)) {
			const args = checker.getTypeArguments(type as ts.TypeReference);
			return {
				kind: "tuple",
				elements: args.map((arg) => normalizeTsType(arg, checker, location, activeStack)),
			};
		}

		if (checker.isArrayType(type)) {
			const args = checker.getTypeArguments(type as ts.TypeReference);
			const element = args[0];
			return {
				kind: "array",
				element:
					element !== undefined
						? normalizeTsType(element, checker, location, activeStack)
						: { kind: "unknown" },
			};
		}

		if (type.isIntersection() || (flags & ts.TypeFlags.Object) !== 0) {
			const props = checker.getPropertiesOfType(type);
			const strIndex = checker.getIndexInfoOfType(type, ts.IndexKind.String);
			const numIndex = checker.getIndexInfoOfType(type, ts.IndexKind.Number);
			if (props.length > 0 || strIndex !== undefined || numIndex !== undefined) {
				const entries: [string, NormalizedProperty][] = [];
				for (const prop of props) {
					const name = String(prop.escapedName);
					const isOptional = (prop.flags & ts.SymbolFlags.Optional) !== 0;
					const declaredOpen = isOptional ? extractDeclaredOpenUnion(prop, checker) : undefined;
					if (declaredOpen !== undefined) {
						entries.push([
							name,
							{
								optional: true,
								type: normalizeTsType(declaredOpen, checker, location, activeStack),
							},
						]);
						continue;
					}
					const rawPropType = checker.getTypeOfSymbolAtLocation(prop, location);
					const normalizedProp = splitOptionalProperty(
						rawPropType,
						isOptional,
						checker,
						location,
						activeStack,
					);
					entries.push([name, normalizedProp]);
				}
				return normalizeObject(entries, {
					...(strIndex !== undefined
						? { stringIndex: normalizeTsType(strIndex.type, checker, location, activeStack) }
						: {}),
					...(numIndex !== undefined
						? { numberIndex: normalizeTsType(numIndex.type, checker, location, activeStack) }
						: {}),
				});
			}
			// 纯空对象字面量（如 `{}`）
			return normalizeObject([]);
		}

		return { kind: "unknown" };
	} finally {
		activeStack.delete(type);
	}
}

function splitOptionalProperty(
	rawType: ts.Type,
	symbolOptional: boolean,
	checker: ts.TypeChecker,
	location: ts.Node,
	activeStack: Set<ts.Type>,
): NormalizedProperty {
	if (rawType.isUnion()) {
		const nonUndefined = rawType.types.filter((member) => (member.getFlags() & ts.TypeFlags.Undefined) === 0);
		const hasUndefined = nonUndefined.length < rawType.types.length;
		if (hasUndefined && nonUndefined.length > 0) {
			const aliasName =
				rawType.aliasSymbol?.escapedName !== undefined ? String(rawType.aliasSymbol.escapedName) : undefined;
			const openName = aliasName !== undefined && OPEN_UNION_NAMES.has(aliasName) ? aliasName : undefined;
			const inner =
				nonUndefined.length === 1 && nonUndefined[0] !== undefined
					? normalizeTsType(nonUndefined[0], checker, location, activeStack)
					: normalizeUnion(
							nonUndefined.map((member) => normalizeTsType(member, checker, location, activeStack)),
							openName,
						);
			return { optional: true, type: inner };
		}
	}
	return {
		optional: symbolOptional,
		type: normalizeTsType(rawType, checker, location, activeStack),
	};
}

function formatTemplateSlot(type: NormalizedType): string {
	if (type.kind === "string") return "string";
	if (type.kind === "number") return "number";
	if (type.kind === "literal") return JSON.stringify(type.value);
	if (type.kind === "union") {
		return type.variants.map(formatTemplateSlot).join("|");
	}
	return type.kind;
}

function findExportedSymbolType(
	sourceFile: ts.SourceFile,
	exportName: string,
	checker: ts.TypeChecker,
): { type: ts.Type; node: ts.Node } {
	const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
	if (moduleSymbol === undefined) {
		throw new Error(`找不到模块符号：${sourceFile.fileName}`);
	}
	const exports = checker.getExportsOfModule(moduleSymbol);
	const symbol = exports.find((item) => item.escapedName === exportName);
	if (symbol === undefined) {
		throw new Error(`${sourceFile.fileName} 中找不到导出类型 ${exportName}`);
	}
	const decl = symbol.declarations?.[0] ?? sourceFile;
	return { type: checker.getDeclaredTypeOfSymbol(symbol), node: decl };
}

function extractMappedRecord(
	type: ts.Type,
	checker: ts.TypeChecker,
	location: ts.Node,
): Record<string, NormalizedType> {
	const out: Record<string, NormalizedType> = {};
	const props = [...checker.getPropertiesOfType(type)].sort((a, b) =>
		String(a.escapedName).localeCompare(String(b.escapedName)),
	);
	for (const prop of props) {
		const key = String(prop.escapedName);
		const propType = checker.getTypeOfSymbolAtLocation(prop, location);
		out[key] = normalizeTsType(propType, checker, location, new Set());
	}
	return out;
}

/** 采集当前 `@facet/protocol` 源码的完整契约快照。 */
export function buildProtocolSnapshot(packageRoot?: string): ProtocolContractSnapshot {
	const root = resolveProtocolRoot(packageRoot);
	const tsconfigPath = `${root}/tsconfig.json`;
	const configRead = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
	if (configRead.error !== undefined) {
		throw new Error(`读取 ${tsconfigPath} 失败`);
	}
	const parsedConfig = ts.parseJsonConfigFileContent(configRead.config, ts.sys, root);
	const program = ts.createProgram(parsedConfig.fileNames, parsedConfig.options);
	const checker = program.getTypeChecker();

	const wireFile = program.getSourceFile(`${root}/src/wire.ts`);
	const actionFile = program.getSourceFile(`${root}/src/action.ts`);
	if (wireFile === undefined || actionFile === undefined) {
		throw new Error(`Program 缺少 wire.ts 或 action.ts（root=${root}）`);
	}

	const requestParamsSym = findExportedSymbolType(wireFile, "RequestParams", checker);
	const requestResultsSym = findExportedSymbolType(wireFile, "RequestResults", checker);
	const dispatchMapSym = findExportedSymbolType(wireFile, "DispatchActionMap", checker);
	const outboundFrameSym = findExportedSymbolType(wireFile, "OutboundFrame", checker);
	const actionSym = findExportedSymbolType(actionFile, "Action", checker);

	const requests: Record<string, SnapshotRequestEntry> = {};
	for (const method of Object.keys(REQUEST_SCHEMAS).sort()) {
		const entry = REQUEST_SCHEMAS[method as keyof typeof REQUEST_SCHEMAS] as RequestSchemaEntry;
		requests[method] = {
			auth: entry.auth,
			params: normalizeTypeBoxSchema(entry.params),
			...(entry.nonEmpty !== undefined && entry.nonEmpty.length > 0
				? { nonEmpty: [...entry.nonEmpty].sort() }
				: {}),
		};
	}

	const dispatches: Record<string, SnapshotDispatchEntry> = {};
	for (const actionType of Object.keys(DISPATCH_SCHEMAS).sort()) {
		const entry = DISPATCH_SCHEMAS[actionType as keyof typeof DISPATCH_SCHEMAS] as DispatchSchemaEntry;
		dispatches[actionType] = {
			auth: entry.auth,
			action: normalizeTypeBoxSchema(entry.action),
			...(entry.nonEmpty !== undefined && entry.nonEmpty.length > 0
				? { nonEmpty: [...entry.nonEmpty].sort() }
				: {}),
			...(entry.extraGuard !== undefined ? { extraGuard: entry.extraGuard } : {}),
		};
	}

	const serverFrames: Record<string, NormalizedType> = {};
	for (const frameName of Object.keys(SERVER_FRAME_SCHEMAS).sort()) {
		const schema = SERVER_FRAME_SCHEMAS[frameName as keyof typeof SERVER_FRAME_SCHEMAS];
		serverFrames[frameName] = normalizeTypeBoxSchema(schema);
	}

	return {
		protocolVersion: PROTOCOL_VERSION,
		requests,
		dispatches,
		serverFrames,
		types: {
			requestParams: extractMappedRecord(requestParamsSym.type, checker, requestParamsSym.node),
			requestResults: extractMappedRecord(requestResultsSym.type, checker, requestResultsSym.node),
			dispatchActions: extractMappedRecord(dispatchMapSym.type, checker, dispatchMapSym.node),
			outboundFrame: normalizeTsType(outboundFrameSym.type, checker, outboundFrameSym.node, new Set()),
			action: normalizeTsType(actionSym.type, checker, actionSym.node, new Set()),
		},
	};
}
