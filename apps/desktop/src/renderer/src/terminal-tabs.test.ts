/**
 * 全局多主机终端池纯逻辑单元测试。
 */
import type { TerminalInfo } from "@facet/protocol";
import { describe, expect, it } from "vitest";
import {
	liveTerminalsOf,
	markTerminalExited,
	nextActiveKeyOnRemove,
	removeHostTerminals,
	resolveActiveTerminalKey,
	shouldAutoOpenGlobalTerminal,
	syncHostTerminals,
	terminalEntryKey,
	terminalShortName,
	upsertHostTerminal,
} from "./terminal-tabs.ts";

function fakeTerminal(overrides: Partial<TerminalInfo> = {}): TerminalInfo {
	return {
		id: "term-1",
		cwd: "/workspace/facet",
		shell: "/bin/zsh",
		title: "zsh",
		cols: 100,
		rows: 24,
		pid: 1234,
		createdAt: 1,
		lastUsedAt: 1,
		exit: null,
		restored: false,
		...overrides,
	};
}

const LOCAL = { endpoint: "local", label: "本机", isLocal: true };
const REMOTE = { endpoint: "ssh://dev", label: "开发机", isLocal: false };

describe("全局多主机终端同步", () => {
	it("过滤 restored 空壳并保留多台主机各自的存活终端", () => {
		const stale = fakeTerminal({ id: "stale", restored: true });
		const t1 = fakeTerminal({ id: "t1", cwd: "/a/app" });
		const t2 = fakeTerminal({ id: "t2", cwd: "/b/api" });

		expect(liveTerminalsOf([stale, t1]).map((item) => item.id)).toEqual(["t1"]);

		let list = syncHostTerminals([], LOCAL, [stale, t1]);
		list = syncHostTerminals(list, REMOTE, [t2]);
		expect(list.map((item) => item.key)).toEqual([
			terminalEntryKey("local", "t1"),
			terminalEntryKey("ssh://dev", "t2"),
		]);

		// 只同步本机时不影响远程主机的终端，且更新本机已有终端信息
		const t1Exited = fakeTerminal({ id: "t1", cwd: "/a/app", exit: { exitCode: 0 } });
		const t3 = fakeTerminal({ id: "t3", cwd: "/a/web" });
		list = syncHostTerminals(list, LOCAL, [t1Exited, t3]);
		expect(list.map((item) => item.key)).toEqual([
			terminalEntryKey("local", "t1"),
			terminalEntryKey("ssh://dev", "t2"),
			terminalEntryKey("local", "t3"),
		]);
		expect(list[0]?.info.exit?.exitCode).toBe(0);

		// 断开远程主机只移除远程项
		list = removeHostTerminals(list, REMOTE.endpoint);
		expect(list.map((item) => item.key)).toEqual([
			terminalEntryKey("local", "t1"),
			terminalEntryKey("local", "t3"),
		]);
	});

	it("upsertHostTerminal 支持新增与退出码原地更新", () => {
		const t1 = fakeTerminal({ id: "t1" });
		let list = upsertHostTerminal([], LOCAL, t1);
		expect(list).toHaveLength(1);

		list = markTerminalExited(list, terminalEntryKey("local", "t1"), 130);
		expect(list[0]?.info.exit).toEqual({ exitCode: 130 });

		// 相同 key 再 upsert 时覆盖刷新
		list = upsertHostTerminal(list, { ...LOCAL, label: "新名字" }, fakeTerminal({ id: "t1", exit: null }));
		expect(list).toHaveLength(1);
		expect(list[0]?.hostLabel).toBe("新名字");
		expect(list[0]?.info.exit).toBeNull();
	});
});

describe("标签切换、关闭与短名提取", () => {
	it("关闭当前标签优先切向右侧相邻标签，关最后一项时向左回退", () => {
		let list = upsertHostTerminal([], LOCAL, fakeTerminal({ id: "t1" }));
		list = upsertHostTerminal(list, LOCAL, fakeTerminal({ id: "t2" }));
		list = upsertHostTerminal(list, REMOTE, fakeTerminal({ id: "t3" }));
		const k1 = terminalEntryKey("local", "t1");
		const k2 = terminalEntryKey("local", "t2");
		const k3 = terminalEntryKey("ssh://dev", "t3");

		expect(nextActiveKeyOnRemove(list, k2, k2)).toBe(k3);
		expect(nextActiveKeyOnRemove(list, k3, k3)).toBe(k2);
		expect(nextActiveKeyOnRemove(list, k1, k3)).toBe(k3);
		expect(resolveActiveTerminalKey(list, "missing")).toBe(k3);
		expect(resolveActiveTerminalKey(list, k1)).toBe(k1);
	});

	it("目录为空或根目录时回退到 shell 名称", () => {
		expect(terminalShortName({ cwd: "/home/user/facet", shell: "/bin/zsh" })).toBe("facet");
		expect(terminalShortName({ cwd: "C:\\repo\\api", shell: "pwsh.exe" })).toBe("api");
		expect(terminalShortName({ cwd: "/", shell: "/bin/bash" })).toBe("bash");
	});
});

describe("进入空终端页自动拉起判定", () => {
	const base = {
		isTerminalTabActive: true,
		entryCount: 0,
		targetCanUseTerminal: true,
		targetSynced: true,
		suppressed: false,
	};

	it("首次切入空终端页且目标主机就绪时允许自动拉起", () => {
		expect(shouldAutoOpenGlobalTerminal(base)).toBe(true);
	});

	it("已有终端、未同步、不可用或刚被用户手动关空时不重复拉起", () => {
		expect(shouldAutoOpenGlobalTerminal({ ...base, entryCount: 1 })).toBe(false);
		expect(shouldAutoOpenGlobalTerminal({ ...base, isTerminalTabActive: false })).toBe(false);
		expect(shouldAutoOpenGlobalTerminal({ ...base, targetSynced: false })).toBe(false);
		expect(shouldAutoOpenGlobalTerminal({ ...base, targetCanUseTerminal: false })).toBe(false);
		expect(shouldAutoOpenGlobalTerminal({ ...base, suppressed: true })).toBe(false);
	});
});
