#!/usr/bin/env node
/**
 * Monorepo 依赖边界与引入方向检查脚本。
 *
 * 按 `AGENTS.md` 与 `docs/architecture.md` 第 3 节的依赖禁令，核对两类事实：
 * 1. 各工作区 `package.json` 中的依赖声明（如 `protocol` 零运行时依赖、禁止反向依赖）；
 * 2. 生产源码（不含测试与生成脚本）的静态 `import` / `export` / 动态 `import()` / `require()`，
 *    区分纯类型引入（`import type` / `export type`）与运行时值引入。
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

const NODE_BUILTINS = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));
const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs"]);

/** 判断是不是 Node 内置模块引用。 */
function isNodeBuiltin(specifier) {
	return specifier.startsWith("node:") || NODE_BUILTINS.has(specifier);
}

/** 取包名（保留 scope，例如 `@facet/ui`、`@earendil-works/pi-coding-agent`）。 */
function packageNameOf(specifier) {
	if (specifier.startsWith(".") || specifier.startsWith("/") || specifier.startsWith("node:")) {
		return undefined;
	}
	const parts = specifier.split("/");
	if (specifier.startsWith("@")) {
		return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : specifier;
	}
	return parts[0];
}

function isTestOrScriptFile(relPath) {
	const normalized = relPath.replaceAll("\\", "/");
	return (
		normalized.includes(".test.") ||
		normalized.includes(".test-support.") ||
		normalized.includes("/scripts/") ||
		normalized.endsWith("/vitest.setup.ts") ||
		normalized.endsWith("/vitest.config.ts")
	);
}

function walkSourceFiles(dir, files = []) {
	if (!existsSync(dir)) {
		return files;
	}
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (entry.name === "node_modules" || entry.name === "dist" || entry.name === "out") {
			continue;
		}
		const fullPath = join(dir, entry.name);
		if (entry.isDirectory()) {
			walkSourceFiles(fullPath, files);
			continue;
		}
		const extStart = entry.name.lastIndexOf(".");
		const ext = extStart === -1 ? "" : entry.name.slice(extStart);
		if (CODE_EXTENSIONS.has(ext)) {
			files.push(fullPath);
		}
	}
	return files;
}

/**
 * 用 TypeScript 解析单个文件的所有模块引用。
 * 返回每条引用的 `{ specifier, line, typeOnly }`，精准区分 `import type` 与值引用。
 */
function collectImports(filePath) {
	const text = readFileSync(filePath, "utf8");
	const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
	const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true, kind);
	const imports = [];

	function add(specifierNode, typeOnly) {
		if (!ts.isStringLiteralLike(specifierNode)) {
			return;
		}
		const pos = sourceFile.getLineAndCharacterOfPosition(specifierNode.getStart(sourceFile));
		imports.push({
			specifier: specifierNode.text,
			line: pos.line + 1,
			typeOnly,
		});
	}

	function visit(node) {
		if (ts.isImportDeclaration(node)) {
			const clause = node.importClause;
			let typeOnly = false;
			if (clause !== undefined) {
				if (clause.isTypeOnly) {
					typeOnly = true;
				} else if (
					clause.name === undefined &&
					clause.namedBindings !== undefined &&
					ts.isNamedImports(clause.namedBindings) &&
					clause.namedBindings.elements.length > 0 &&
					clause.namedBindings.elements.every((el) => el.isTypeOnly)
				) {
					typeOnly = true;
				}
			}
			add(node.moduleSpecifier, typeOnly);
		} else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
			const clause = node.exportClause;
			const typeOnly =
				node.isTypeOnly ||
				(clause !== undefined &&
					ts.isNamedExports(clause) &&
					clause.elements.length > 0 &&
					clause.elements.every((el) => el.isTypeOnly));
			add(node.moduleSpecifier, typeOnly);
		} else if (ts.isCallExpression(node) && node.arguments.length >= 1) {
			if (
				node.expression.kind === ts.SyntaxKind.ImportKeyword ||
				(ts.isIdentifier(node.expression) && node.expression.text === "require")
			) {
				add(node.arguments[0], false);
			}
		}
		ts.forEachChild(node, visit);
	}

	visit(sourceFile);
	return imports;
}

/** 工作区模块与其目录、规则映射。 */
const WORKSPACE_RULES = [
	{
		dir: "packages/protocol",
		manifestRule(manifest, violations) {
			const runtimeDeps = Object.keys(manifest.dependencies ?? {});
			if (runtimeDeps.length > 0) {
				violations.push(
					`packages/protocol/package.json: protocol 必须保持零运行时依赖，发现 dependencies: ${runtimeDeps.join(", ")}`,
				);
			}
		},
		importRule({ specifier, typeOnly, relPath }) {
			if (relPath.startsWith("packages/protocol/src/schema/")) {
				// schema 与生成脚本允许引入 typebox / typescript；其余运行态目录禁止任何外部运行时依赖
				return undefined;
			}
			if (!specifier.startsWith(".")) {
				if (!typeOnly) {
					return `packages/protocol 禁止运行时外部依赖 "${specifier}"`;
				}
				const pkg = packageNameOf(specifier);
				if (pkg !== "typebox") {
					return `packages/protocol 禁止引入外部类型 "${specifier}"`;
				}
			}
			return undefined;
		},
	},
	{
		dir: "packages/transport",
		allowedWorkspaceDeps: ["@facet/protocol"],
		forbiddenPackages: ["react", "react-dom"],
		importRule({ specifier, relPath }) {
			const pkg = packageNameOf(specifier);
			if (
				pkg === "electron" &&
				!relPath.endsWith("/electron-main.ts") &&
				!relPath.endsWith("/electron-renderer.ts")
			) {
				return `packages/transport 仅允许在 electron 适配文件使用 "electron"`;
			}
			if (pkg === "react" || pkg === "react-dom") {
				return `packages/transport 禁止引入 React (${specifier})`;
			}
			if (pkg?.startsWith("@facet/") && pkg !== "@facet/protocol") {
				return `packages/transport 只允许依赖 @facet/protocol，禁止引入 ${specifier}`;
			}
			return undefined;
		},
	},
	{
		dir: "packages/agent",
		allowedWorkspaceDeps: ["@facet/protocol", "@facet/plugin-ask-user-question"],
		importRule({ specifier }) {
			const pkg = packageNameOf(specifier);
			if (
				pkg === "electron" ||
				pkg === "react" ||
				pkg === "react-dom" ||
				pkg === "@facet/client-core" ||
				pkg === "@facet/transport" ||
				pkg === "@facet/ui" ||
				pkg === "@facet/ui-primitives" ||
				pkg === "@facet/ui-editor" ||
				pkg === "@facet/ui-terminal" ||
				pkg === "@facet/server" ||
				pkg === "@facet/desktop"
			) {
				return `packages/agent 禁止反向依赖 ${specifier}`;
			}
			return undefined;
		},
	},
	{
		dir: "packages/client-core",
		allowedWorkspaceDeps: ["@facet/protocol"],
		forbiddenPackages: ["react", "react-dom", "electron"],
		importRule({ specifier }) {
			if (isNodeBuiltin(specifier)) {
				return `packages/client-core 禁止引入 Node 内置模块 "${specifier}"`;
			}
			const pkg = packageNameOf(specifier);
			if (pkg === "react" || pkg === "react-dom" || pkg === "electron") {
				return `packages/client-core 禁止引入 "${specifier}"`;
			}
			if (pkg?.startsWith("@facet/") && pkg !== "@facet/protocol") {
				return `packages/client-core 只允许依赖 @facet/protocol，禁止引入 ${specifier}`;
			}
			return undefined;
		},
	},
	{
		dir: "packages/services",
		forbiddenPackages: [
			"react",
			"react-dom",
			"electron",
			"@facet/ui",
			"@facet/ui-primitives",
			"@facet/ui-editor",
			"@facet/ui-terminal",
		],
		importRule({ specifier }) {
			const pkg = packageNameOf(specifier);
			if (
				pkg === "react" ||
				pkg === "react-dom" ||
				pkg === "electron" ||
				pkg === "@facet/ui" ||
				pkg === "@facet/ui-primitives" ||
				pkg === "@facet/ui-editor" ||
				pkg === "@facet/ui-terminal" ||
				pkg === "@facet/server" ||
				pkg === "@facet/desktop"
			) {
				return `packages/services 禁止引入 "${specifier}"`;
			}
			return undefined;
		},
	},
	{
		dir: "packages/ui-primitives",
		allowedWorkspaceDeps: [],
		forbiddenPackages: ["electron"],
		importRule({ specifier }) {
			if (isNodeBuiltin(specifier)) {
				return `packages/ui-primitives 禁止引入 Node 内置模块 "${specifier}"`;
			}
			const pkg = packageNameOf(specifier);
			if (pkg === "electron" || pkg?.startsWith("@facet/")) {
				return `packages/ui-primitives 禁止引入 "${specifier}"`;
			}
			return undefined;
		},
	},
	{
		dir: "packages/ui",
		allowedWorkspaceDeps: ["@facet/protocol", "@facet/client-core", "@facet/i18n", "@facet/ui-primitives"],
		importRule({ specifier, typeOnly }) {
			if (isNodeBuiltin(specifier)) {
				return `packages/ui 禁止引入 Node 内置模块 "${specifier}"`;
			}
			const pkg = packageNameOf(specifier);
			if (pkg === "@facet/client-core" && !typeOnly) {
				return `packages/ui 对 @facet/client-core 仅允许 import type，禁止运行时值引入`;
			}
			if (
				pkg === "electron" ||
				pkg === "@facet/transport" ||
				pkg === "@facet/agent" ||
				pkg === "@facet/server" ||
				pkg === "@facet/desktop"
			) {
				return `packages/ui 禁止引入 "${specifier}"`;
			}
			return undefined;
		},
	},
	{
		dir: "packages/ui-editor",
		allowedWorkspaceDeps: ["@facet/protocol", "@facet/ui", "@facet/ui-primitives"],
		importRule({ specifier }) {
			if (isNodeBuiltin(specifier)) {
				return `packages/ui-editor 禁止引入 Node 内置模块 "${specifier}"`;
			}
			const pkg = packageNameOf(specifier);
			if (
				pkg === "electron" ||
				pkg === "@facet/transport" ||
				pkg === "@facet/client-core" ||
				pkg === "@facet/agent" ||
				pkg === "@facet/server" ||
				pkg === "@facet/desktop"
			) {
				return `packages/ui-editor 禁止引入 "${specifier}"`;
			}
			return undefined;
		},
	},
	{
		dir: "packages/ui-terminal",
		allowedWorkspaceDeps: ["@facet/protocol", "@facet/client-core", "@facet/ui", "@facet/ui-primitives"],
		importRule({ specifier, typeOnly }) {
			if (isNodeBuiltin(specifier)) {
				return `packages/ui-terminal 禁止引入 Node 内置模块 "${specifier}"`;
			}
			const pkg = packageNameOf(specifier);
			if (pkg === "@facet/client-core" && !typeOnly) {
				return `packages/ui-terminal 对 @facet/client-core 仅允许 import type，禁止运行时值引入`;
			}
			if (
				pkg === "electron" ||
				pkg === "@facet/transport" ||
				pkg === "@facet/agent" ||
				pkg === "@facet/server" ||
				pkg === "@facet/desktop"
			) {
				return `packages/ui-terminal 禁止引入 "${specifier}"`;
			}
			return undefined;
		},
	},
	{
		dir: "apps/server",
		allowedWorkspaceDeps: ["@facet/protocol", "@facet/transport", "@facet/agent"],
		forbiddenPackages: ["electron", "@earendil-works/pi-coding-agent", "react", "react-dom"],
		importRule({ specifier }) {
			const pkg = packageNameOf(specifier);
			if (
				pkg === "electron" ||
				pkg === "@earendil-works/pi-coding-agent" ||
				pkg === "react" ||
				pkg === "react-dom" ||
				pkg === "@facet/ui" ||
				pkg === "@facet/ui-primitives" ||
				pkg === "@facet/ui-editor" ||
				pkg === "@facet/ui-terminal" ||
				pkg === "@facet/client-core" ||
				pkg === "@facet/desktop"
			) {
				return `apps/server 禁止引入 "${specifier}"`;
			}
			return undefined;
		},
	},
	{
		dir: "apps/desktop",
		importRule({ specifier, typeOnly, relPath }) {
			const pkg = packageNameOf(specifier);
			if (pkg === "@facet/server" && !typeOnly) {
				return `apps/desktop 对 @facet/server 仅允许 import type，禁止运行时直接引用服务端源码`;
			}
			if (relPath.startsWith("apps/desktop/src/renderer/")) {
				if (isNodeBuiltin(specifier)) {
					return `渲染层禁止引入 Node 内置模块 "${specifier}"`;
				}
				if (pkg === "electron" || pkg === "@facet/agent" || pkg === "@facet/server") {
					return `渲染层禁止引入 "${specifier}"`;
				}
			}
			return undefined;
		},
	},
];

function checkWorkspaceManifest(rule, violations) {
	const manifestPath = join(root, rule.dir, "package.json");
	if (!existsSync(manifestPath)) {
		return;
	}
	const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
	rule.manifestRule?.(manifest, violations);

	const allDeclared = [
		...Object.keys(manifest.dependencies ?? {}),
		...Object.keys(manifest.peerDependencies ?? {}),
	];
	if (rule.allowedWorkspaceDeps !== undefined) {
		const allowed = new Set(rule.allowedWorkspaceDeps);
		for (const dep of allDeclared) {
			if (dep.startsWith("@facet/") && !allowed.has(dep)) {
				violations.push(`${rule.dir}/package.json: 不允许声明工作区依赖 ${dep}`);
			}
		}
	}
	if (rule.forbiddenPackages !== undefined) {
		const forbidden = new Set(rule.forbiddenPackages);
		for (const dep of [...allDeclared, ...Object.keys(manifest.devDependencies ?? {})]) {
			if (forbidden.has(dep)) {
				violations.push(`${rule.dir}/package.json: 禁止声明依赖 ${dep}`);
			}
		}
	}
}

function checkPlugins(violations) {
	const pluginsDir = join(root, "plugins", "extensions");
	if (!existsSync(pluginsDir)) {
		return;
	}
	for (const entry of readdirSync(pluginsDir, { withFileTypes: true })) {
		if (!entry.isDirectory()) {
			continue;
		}
		const pluginDir = join(pluginsDir, entry.name);
		const manifestPath = join(pluginDir, "package.json");
		if (existsSync(manifestPath)) {
			const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
			for (const section of ["dependencies", "peerDependencies", "devDependencies"]) {
				for (const dep of Object.keys(manifest[section] ?? {})) {
					if (dep.startsWith("@facet/")) {
						violations.push(`plugins/extensions/${entry.name}/package.json: 插件禁止依赖 ${dep}`);
					}
				}
			}
		}
		for (const file of walkSourceFiles(pluginDir)) {
			const relPath = relative(root, file).replaceAll("\\", "/");
			for (const imp of collectImports(file)) {
				const pkg = packageNameOf(imp.specifier);
				if (pkg?.startsWith("@facet/")) {
					violations.push(`${relPath}:${imp.line}: 插件禁止引入 ${imp.specifier}`);
				}
			}
		}
	}
}

function main() {
	const violations = [];
	let checkedFiles = 0;

	for (const rule of WORKSPACE_RULES) {
		checkWorkspaceManifest(rule, violations);
		const srcDir = join(root, rule.dir, "src");
		for (const file of walkSourceFiles(srcDir)) {
			const relPath = relative(root, file).replaceAll("\\", "/");
			if (isTestOrScriptFile(relPath)) {
				continue;
			}
			checkedFiles += 1;
			for (const imp of collectImports(file)) {
				const message = rule.importRule({ ...imp, relPath });
				if (message !== undefined) {
					violations.push(`${relPath}:${imp.line}: ${message}`);
				}
			}
		}
	}

	checkPlugins(violations);

	if (violations.length > 0) {
		console.error("依赖边界检查失败：\n");
		for (const item of violations) {
			console.error(`- ${item}`);
		}
		process.exit(1);
	}
	console.log(`ok dependency boundaries (${checkedFiles} source files checked)`);
}

main();
