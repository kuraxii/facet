import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { hashDeviceToken, RemoteAccessStore } from "./remote-access.ts";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("RemoteAccessStore", () => {
	it("issues single-use expiring pairing codes, stores hashed device tokens, and revokes devices", async () => {
		const dir = await mkdtemp(join(tmpdir(), "facet-remote-access-"));
		tempDirs.push(dir);
		const file = join(dir, "remote-access.json");
		let clock = 1_700_000_000_000;
		const store = new RemoteAccessStore({ file, now: () => clock, pairingTtlMs: 60_000 });
		await store.load();
		expect(store.enabled).toBe(false);
		expect(store.port).toBe(6767);

		await store.setConfig(true, 7878);
		expect(store.enabled).toBe(true);
		expect(store.port).toBe(7878);

		const issued = store.createPairingCode(7878);
		expect(issued.port).toBe(7878);
		expect(issued.expiresAt).toBe(clock + 60_000);

		const redeemed = await store.redeemPairingCode(issued.code, "My MacBook");
		expect(redeemed).toBeDefined();
		if (redeemed === undefined) return;

		// 单次消费：同一个配对码不能再用第二次
		expect(await store.redeemPairingCode(issued.code, "Second")).toBeUndefined();

		// 磁盘文件不存明文 Token，只存 SHA-256 哈希
		const disk = await readFile(file, "utf8");
		expect(disk).not.toContain(redeemed.deviceToken);
		expect(disk).toContain(hashDeviceToken(redeemed.deviceToken));

		// 验证设备 Token 并刷新 lastSeenAt
		clock += 5_000;
		expect(store.verifyDeviceToken(redeemed.deviceToken)).toBe(redeemed.deviceId);
		expect(store.verifyDeviceToken("wrong-token")).toBeUndefined();

		// 过期的配对码不可用
		const expiring = store.createPairingCode(7878);
		clock += 61_000;
		expect(await store.redeemPairingCode(expiring.code, "Late")).toBeUndefined();

		// 重新从磁盘加载，配置与设备持久保留
		const reloaded = new RemoteAccessStore({ file, now: () => clock });
		await reloaded.load();
		expect(reloaded.enabled).toBe(true);
		expect(reloaded.port).toBe(7878);
		expect(reloaded.verifyDeviceToken(redeemed.deviceToken)).toBe(redeemed.deviceId);
		expect(reloaded.listDevices(new Set([redeemed.deviceId]))).toMatchObject([
			{ id: redeemed.deviceId, name: "My MacBook", online: true },
		]);

		// 吊销后 Token 立即失效
		expect(await reloaded.revokeDevice(redeemed.deviceId)).toBe(true);
		expect(reloaded.verifyDeviceToken(redeemed.deviceToken)).toBeUndefined();
		expect(reloaded.listDevices(new Set())).toEqual([]);
	});
});
