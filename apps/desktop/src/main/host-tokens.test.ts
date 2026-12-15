import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostTokenStore } from "./host-tokens.ts";

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "facet-host-tokens-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("HostTokenStore", () => {
	it("persists tokens with 0600 permissions, reloads cleanly, and deletes by normalized endpoint", async () => {
		const file = join(dir, "host-tokens.json");
		const store = new HostTokenStore({ file });
		await store.load();
		expect(store.get("192.168.1.10:6767")).toBeUndefined();

		await store.set("  192.168.1.10:6767 ", { deviceId: "dev-1", token: "tok-secret" });
		expect(store.get("192.168.1.10:6767")).toEqual({ deviceId: "dev-1", token: "tok-secret" });

		if (process.platform !== "win32") {
			const info = await stat(file);
			expect(info.mode & 0o777).toBe(0o600);
		}

		const reloaded = new HostTokenStore({ file });
		await reloaded.load();
		expect(reloaded.get("192.168.1.10:6767")).toEqual({ deviceId: "dev-1", token: "tok-secret" });

		expect(await reloaded.delete("192.168.1.10:6767")).toBe(true);
		expect(await reloaded.delete("192.168.1.10:6767")).toBe(false);

		const afterDelete = new HostTokenStore({ file });
		await afterDelete.load();
		expect(afterDelete.get("192.168.1.10:6767")).toBeUndefined();
	});
});
