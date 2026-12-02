import { describe, expect, it } from "vitest";
import {
	buildSshHostAddInput,
	formatHostSubtitle,
	isHostSwitchOn,
	parseSshHostDraft,
} from "./host-entry-meta.ts";

describe("主机卡片与 SSH 表单辅助函数", () => {
	it("格式化端点副标题", () => {
		expect(formatHostSubtitle("ssh://zjzhu@laptop")).toBe("SSH zjzhu@laptop");
		expect(formatHostSubtitle("ssh://zjzhu@laptop:2222")).toBe("SSH zjzhu@laptop:2222");
	});

	it("连接开关状态在就绪、连接与认证态为开，空闲与失败为关", () => {
		expect(isHostSwitchOn(undefined)).toBe(false);
		expect(isHostSwitchOn({ phase: "idle", isOnline: false, isReconnecting: false })).toBe(false);
		expect(isHostSwitchOn({ phase: "failed", isOnline: false, isReconnecting: false })).toBe(false);
		expect(isHostSwitchOn({ phase: "connecting", isOnline: false, isReconnecting: false })).toBe(true);
		expect(isHostSwitchOn({ phase: "auth", isOnline: false, isReconnecting: false })).toBe(true);
		expect(isHostSwitchOn({ phase: "ready", isOnline: true, isReconnecting: false })).toBe(true);
	});

	it("把 SSH 表单拼成标准 ssh:// 目标并自动推导显示名", () => {
		expect(
			buildSshHostAddInput({
				sshHost: "laptop",
				sshUser: "zjzhu",
				sshPort: "22",
				displayName: "",
			}),
		).toEqual({
			name: "zjzhu@laptop:22",
			address: "ssh://zjzhu@laptop:22",
		});

		expect(
			buildSshHostAddInput({
				sshHost: "devbox",
				sshUser: "",
				sshPort: "",
				displayName: "开发机",
			}),
		).toEqual({
			name: "开发机",
			address: "ssh://devbox",
		});
	});

	it("反解已保存 SSH 主机为可编辑草稿（含用户、端口与 IPv6）", () => {
		expect(parseSshHostDraft({ id: "h1", name: "laptop", endpoint: "ssh://zjzhu@laptop:2222" })).toEqual({
			sshHost: "laptop",
			sshUser: "zjzhu",
			sshPort: "2222",
			displayName: "laptop",
		});
		expect(parseSshHostDraft({ id: "h2", name: "dev", endpoint: "ssh://dev" })).toEqual({
			sshHost: "dev",
			sshUser: "",
			sshPort: "",
			displayName: "dev",
		});
		expect(parseSshHostDraft({ id: "h3", name: "v6", endpoint: "ssh://root@[::1]:2200" })).toEqual({
			sshHost: "::1",
			sshUser: "root",
			sshPort: "2200",
			displayName: "v6",
		});
	});
});
