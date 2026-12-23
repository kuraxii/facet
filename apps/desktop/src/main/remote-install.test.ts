import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
	assertSafeBuildId,
	buildRemoteInstallCommand,
	buildRemoteProbeScript,
	buildRemoteStartScript,
	normalizeRemotePlatform,
	parseRemoteProbe,
	readLocalServerManifest,
	resolveRemoteLayout,
} from "./remote-install.ts";

const tempDirs: string[] = [];

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("remote-install", () => {
	it("validates safe buildId values and rejects shell metacharacters", () => {
		expect(assertSafeBuildId("0.4.0-802b1ef")).toBe("0.4.0-802b1ef");
		expect(assertSafeBuildId("0.4.0-802b1ef-nightly")).toBe("0.4.0-802b1ef-nightly");
		expect(() => assertSafeBuildId("")).toThrow();
		expect(() => assertSafeBuildId("../evil")).toThrow();
		expect(() => assertSafeBuildId("0.4.0; rm -rf /")).toThrow();
		expect(() => assertSafeBuildId("0.4.0'$(id)")).toThrow();
	});

	it("separates release and dev remote layouts", () => {
		expect(resolveRemoteLayout(false)).toEqual({
			serverDirName: ".facet-server",
			runtimeDirName: "facet-server",
			socketFileName: "facet-server.sock",
			desktopDirName: ".facet",
			desktopRuntimeDirName: "facet",
			desktopSocketFileName: "facet.sock",
		});
		expect(resolveRemoteLayout(true)).toEqual({
			serverDirName: ".facet-server-dev",
			runtimeDirName: "facet-server",
			socketFileName: "facet-server-dev.sock",
			desktopDirName: ".facet-dev",
			desktopRuntimeDirName: "facet",
			desktopSocketFileName: "facet-dev.sock",
		});
	});

	it("normalizes uname OS and architecture names to Node conventions", () => {
		expect(normalizeRemotePlatform("Linux", "x86_64")).toEqual({ platform: "linux", arch: "x64" });
		expect(normalizeRemotePlatform("Linux", "aarch64")).toEqual({ platform: "linux", arch: "arm64" });
		expect(normalizeRemotePlatform("Darwin", "arm64")).toEqual({ platform: "darwin", arch: "arm64" });
	});

	it("parses remote probe key=value output", () => {
		const parsed = parseRemoteProbe(
			[
				"OS=Linux",
				"ARCH=x86_64",
				"DESKTOP_PID_ALIVE=0",
				"DESKTOP_SOCKET=/run/user/1000/facet/facet.sock",
				"SERVER_SOCKET=/run/user/1000/facet-server/facet-server.sock",
				"SERVER_SOCKET_EXISTS=1",
				"RUNNING_VERSION=0.4.0-802b1ef",
				"RUNNING_PID_ALIVE=1",
				"VERSION_INSTALLED=1",
			].join("\n"),
		);
		expect(parsed).toEqual({
			platform: "linux",
			arch: "x64",
			desktopPidAlive: false,
			desktopSocket: "/run/user/1000/facet/facet.sock",
			serverSocket: "/run/user/1000/facet-server/facet-server.sock",
			serverSocketExists: true,
			runningVersion: "0.4.0-802b1ef",
			runningPidAlive: true,
			versionInstalled: true,
		});
	});

	it("builds POSIX probe, atomic install, and isolated start scripts", () => {
		const layout = resolveRemoteLayout(false);
		const probe = buildRemoteProbeScript(layout, "0.4.0-abc1234");
		expect(probe).toContain(".facet/host/desktop.pid");
		expect(probe).toContain("facet-server/facet-server.sock");
		expect(probe).toContain(".facet-server/bin/0.4.0-abc1234");

		const install = buildRemoteInstallCommand(layout, "0.4.0-abc1234");
		expect(install).toContain("tar -xzf -");
		expect(install).toContain('mv "$tmp" "$target"');

		const start = buildRemoteStartScript(layout, "0.4.0-abc1234", 2);
		expect(start).toContain('export FACET_HOME="$data_dir"');
		expect(start).toContain('export PI_CODING_AGENT_DIR="$data_dir/pi"');
		expect(start).toContain('export FACET_SOCKET="$server_sock"');
		expect(start).toContain("kill -TERM");
		expect(start).toContain('if [ "$kept" -lt 2 ]');
	});

	it("reads manifest.json and falls back to package.json when manifest is absent", async () => {
		const dir = await mkdtemp(join(tmpdir(), "facet-manifest-"));
		tempDirs.push(dir);
		await mkdir(join(dir, "bin"), { recursive: true });
		await mkdir(join(dir, "lib"), { recursive: true });
		const nodePath = join(dir, "bin", process.platform === "win32" ? "node.exe" : "node");
		await writeFile(nodePath, "#!/bin/sh\n");
		await chmod(nodePath, 0o755).catch(() => undefined);
		await writeFile(join(dir, "lib", "server.mjs"), "// server\n");
		await writeFile(join(dir, "package.json"), JSON.stringify({ version: "0.4.0" }));

		// 没有 manifest.json 时退回 package.json
		expect(await readLocalServerManifest(dir)).toEqual({
			buildId: "0.4.0",
			platform: process.platform,
			arch: process.arch,
			targets: [`${process.platform}-${process.arch}`],
		});

		// 有 manifest.json 与 targets/ 目录时合并返回全部可用目标
		await mkdir(join(dir, "targets", "linux-arm64", "bin"), { recursive: true });
		await writeFile(join(dir, "targets", "linux-arm64", "bin", "node"), "#!/bin/sh\n");
		await writeFile(
			join(dir, "manifest.json"),
			JSON.stringify({
				version: "0.4.0",
				buildId: "0.4.0-802b1ef",
				platform: "linux",
				arch: "x64",
				targets: ["linux-x64", "linux-arm64"],
			}),
		);
		expect(await readLocalServerManifest(dir)).toEqual({
			buildId: "0.4.0-802b1ef",
			platform: "linux",
			arch: "x64",
			targets: ["linux-arm64", "linux-x64"],
		});
	});
});
