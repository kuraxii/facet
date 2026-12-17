/**
 * 输入区本地 Slash 命令分派：仅保留 `/compact`，其余命令交回通用发送路径。
 */
import type { ChatSessionHandle } from "@facet/client-core";
import { describe, expect, it, vi } from "vitest";
import { executeFacetCommand } from "./composer-commands.ts";

function makeClient() {
	const client = {
		compact: vi.fn(() => 1),
		setModel: vi.fn(() => 1),
		setThinkingLevel: vi.fn(() => 1),
		renameSession: vi.fn(async () => undefined),
	} as unknown as ChatSessionHandle;
	return client;
}

describe("输入区本地命令分派", () => {
	it("compact 就地执行", () => {
		const client = makeClient();
		expect(executeFacetCommand({ name: "compact", client })).toBe(true);
		expect(client.compact).toHaveBeenCalledTimes(1);
	});

	it("model / thinking / name 不再作为本地命令处理", () => {
		const client = makeClient();
		for (const name of ["model", "thinking", "name"]) {
			expect(executeFacetCommand({ name, client })).toBe(false);
		}
		expect(client.setModel).not.toHaveBeenCalled();
		expect(client.setThinkingLevel).not.toHaveBeenCalled();
		expect(client.renameSession).not.toHaveBeenCalled();
	});
});
