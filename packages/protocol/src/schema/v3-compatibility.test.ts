/**
 * v3 协议契约快照门禁。
 *
 * 将当前源码编译期/运行期契约与固化的 `snapshots/v3.json` 做方向性兼容性比对：
 * - 任何破坏性变更（删方法/字段、改类型、收窄范围、可选变必填、出站新增必填、封闭联合扩成员等）直接阻断；
 * - 兼容的增量加法允许通过兼容断言，但同时要求运行 `npm run gen:snapshot -w @facet/protocol` 更新基线，保证单调演进。
 */

import { describe, expect, it } from "vitest";
import {
	checkV3Compatibility,
	type NormalizedType,
	normalizeUnion,
	type ProtocolContractSnapshot,
} from "./contract-compat.ts";
import { buildProtocolSnapshot } from "./contract-snapshot.ts";
import v3Baseline from "./snapshots/v3.json" with { type: "json" };

const baseline = v3Baseline as ProtocolContractSnapshot;

function cloneSnapshot(src: ProtocolContractSnapshot): ProtocolContractSnapshot {
	return JSON.parse(JSON.stringify(src)) as ProtocolContractSnapshot;
}

describe("v3 协议契约快照门禁", () => {
	const current = buildProtocolSnapshot();

	it("快照完整覆盖 111 个请求、13 个派发动作与 7 类服务端信封", () => {
		expect(Object.keys(current.requests)).toHaveLength(111);
		expect(Object.keys(current.dispatches)).toHaveLength(13);
		expect(Object.keys(current.serverFrames)).toHaveLength(7);
		expect(Object.keys(current.types.requestParams)).toHaveLength(111);
		expect(Object.keys(current.types.requestResults)).toHaveLength(111);
		expect(Object.keys(current.types.dispatchActions)).toHaveLength(13);
	});

	it("当前源码对已固化的 v3 基线无破坏性变更", () => {
		const report = checkV3Compatibility(baseline, current);
		expect(report.breaking).toEqual([]);
	});

	it("兼容的增量变更需通过 gen:snapshot 固化到 v3.json（保持基线单调演进）", () => {
		const report = checkV3Compatibility(baseline, current);
		const summary = report.additions.map((item) => `- ${item.path}: ${item.message}`).join("\n");
		expect(
			report.additions,
			`检测到兼容的增量契约变更，请运行 npm run gen:snapshot -w @facet/protocol 固化到 v3.json:\n${summary}`,
		).toEqual([]);
	});
});

describe("兼容性判定引擎对破坏性与增量变更的分类准确", () => {
	it("拦截入站删方法/删动作、权限收紧、新增必填、范围收窄与可选变必填", () => {
		const mutated = cloneSnapshot(baseline);
		delete mutated.requests.revealPath;
		delete mutated.dispatches["chat/turnCancelled"];

		const busySessions = mutated.requests.busySessions;
		const renameSession = mutated.requests.renameSession;
		const listSessions = mutated.requests.listSessions;
		const listCommands = mutated.requests.listCommands;
		const createTerminal = mutated.requests.createTerminal;
		if (!busySessions || !renameSession || !listSessions || !listCommands || !createTerminal) {
			throw new Error("missing baseline fixture entry");
		}

		// 权限档收紧：public -> write
		busySessions.auth = "write";
		// 新增 nonEmpty
		renameSession.nonEmpty = ["title"];
		// 入站可选变必填（listSessions.cwd 原为可选）+ 新增必填
		if (listSessions.params.kind === "object" && listSessions.params.properties.cwd) {
			listSessions.params.properties.cwd.optional = false;
		}
		if (listCommands.params.kind === "object") {
			listCommands.params.properties.newRequired = {
				type: { kind: "string" },
				optional: false,
			};
		}
		// 入站数值范围收窄：minimum 1 -> 2
		if (
			createTerminal.params.kind === "object" &&
			createTerminal.params.properties.cols?.type.kind === "number"
		) {
			createTerminal.params.properties.cols.type.minimum = 2;
		}

		const report = checkV3Compatibility(baseline, mutated);
		const paths = report.breaking.map((item) => item.path);
		expect(paths).toContain("requests.revealPath");
		expect(paths).toContain('dispatches["chat/turnCancelled"]');
		expect(paths).toContain("requests.busySessions.auth");
		expect(paths).toContain("requests.renameSession.nonEmpty.title");
		expect(paths).toContain("requests.listSessions.params.cwd");
		expect(paths).toContain("requests.listCommands.params.newRequired");
		expect(paths).toContain("requests.createTerminal.params.cols");
	});

	it("拦截出站删字段、必填变可选、新增必填字段以及封闭联合新增成员", () => {
		const mutated = cloneSnapshot(baseline);
		const testModel = mutated.types.requestResults.testModel;
		if (testModel?.kind === "object" && testModel.properties.latencyMs) {
			delete testModel.properties.ok;
			testModel.properties.latencyMs.optional = true;
			testModel.properties.extraRequired = { type: { kind: "string" }, optional: false };
		}

		// 封闭联合新增成员：OutboundFrame 中的 AuthRejectedFrame.code 加一个未定义值，HelloFrame.role 加 guest
		if (mutated.types.outboundFrame.kind === "union") {
			for (const variant of mutated.types.outboundFrame.variants) {
				if (variant.kind !== "object") continue;
				if (
					variant.properties.type?.type.kind === "literal" &&
					variant.properties.type.type.value === "auth_rejected"
				) {
					const codeProp = variant.properties.code;
					if (codeProp?.type.kind === "union") {
						codeProp.type = normalizeUnion([
							...codeProp.type.variants,
							{ kind: "literal", value: "rate_limited" },
						]);
					}
				}
				if (
					variant.properties.type?.type.kind === "literal" &&
					variant.properties.type.type.value === "hello"
				) {
					const roleProp = variant.properties.role;
					if (roleProp?.type.kind === "union") {
						roleProp.type = normalizeUnion([...roleProp.type.variants, { kind: "literal", value: "guest" }]);
					}
				}
			}
		}

		const report = checkV3Compatibility(baseline, mutated);
		const paths = report.breaking.map((item) => item.path);
		expect(paths).toContain("types.requestResults.testModel.ok");
		expect(paths).toContain("types.requestResults.testModel.latencyMs");
		expect(paths).toContain("types.requestResults.testModel.extraRequired");
		expect(report.breaking.some((item) => item.message.includes("封闭联合新增成员"))).toBe(true);
	});

	it("拦截现有 Action 分支内部字段破坏，同时放行开放联合新增成员与可选新增", () => {
		const mutated = cloneSnapshot(baseline);

		// 1. 兼容加法：入站加可选字段、出站加可选字段、开放联合 Action / Capability / ErrorCode 新增成员
		const listSessions = mutated.requests.listSessions;
		if (listSessions?.params.kind === "object") {
			listSessions.params.properties.includeHidden = {
				type: { kind: "boolean" },
				optional: true,
			};
		}
		if (mutated.types.requestResults.testModel?.kind === "object") {
			mutated.types.requestResults.testModel.properties.hint = {
				type: { kind: "string" },
				optional: true,
			};
		}

		const newAction: NormalizedType = {
			kind: "object",
			properties: {
				info: { type: { kind: "string" }, optional: false },
				type: { type: { kind: "literal", value: "session/futureEvent" }, optional: false },
			},
		};
		if (mutated.types.action.kind === "union") {
			mutated.types.action = normalizeUnion([...mutated.types.action.variants, newAction], "Action");
		}
		if (mutated.types.outboundFrame.kind === "union") {
			for (const variant of mutated.types.outboundFrame.variants) {
				if (variant.kind !== "object") continue;
				if (
					variant.properties.type?.type.kind === "literal" &&
					variant.properties.type.type.value === "hello"
				) {
					const caps = variant.properties.capabilities;
					if (caps?.type.kind === "array" && caps.type.element.kind === "union") {
						caps.type.element = normalizeUnion(
							[...caps.type.element.variants, { kind: "literal", value: "futureCap" }],
							"Capability",
						);
					}
				}
				if (
					variant.properties.type?.type.kind === "literal" &&
					variant.properties.type.type.value === "response"
				) {
					const errObj = variant.properties.error?.type;
					if (errObj?.kind === "object" && errObj.properties.code?.type.kind === "union") {
						errObj.properties.code.type = normalizeUnion(
							[...errObj.properties.code.type.variants, { kind: "literal", value: "rate_limited" }],
							"ErrorCode",
						);
					}
				}
			}
		}

		const additiveReport = checkV3Compatibility(baseline, mutated);
		expect(additiveReport.breaking).toEqual([]);
		expect(additiveReport.additions.length).toBeGreaterThanOrEqual(5);

		// 2. 破坏既有 Action 分支结构仍必须拦截
		if (mutated.types.action.kind === "union") {
			const turnStarted = mutated.types.action.variants.find(
				(v) =>
					v.kind === "object" &&
					v.properties.type?.type.kind === "literal" &&
					v.properties.type.type.value === "chat/turnStarted",
			);
			if (turnStarted?.kind === "object") {
				turnStarted.properties.extraRequired = { type: { kind: "string" }, optional: false };
			}
		}
		const brokenReport = checkV3Compatibility(baseline, mutated);
		expect(brokenReport.breaking.some((item) => item.message.includes("新增必填字段"))).toBe(true);
	});
});
