import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SETTINGS } from "@facet/protocol";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseSettings, SettingsStore } from "./settings-store.ts";

let root: string;
let file: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "facet-settings-"));
	file = join(root, "settings.json");
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

describe("设置读取", () => {
	it("文件不存在时用缺省值", async () => {
		const store = await SettingsStore.open({ file });
		expect(store.get()).toEqual(DEFAULT_SETTINGS);
	});

	it("保存后重新打开读得到", async () => {
		const store = await SettingsStore.open({ file });
		const saved = await store.save({
			...store.get(),
			appearance: { ...store.get().appearance, theme: "light" },
		});
		expect(saved.appearance.theme).toBe("light");

		const reopened = await SettingsStore.open({ file });
		expect(reopened.get().appearance.theme).toBe("light");
	});

	it("内容读不懂时留档并回到缺省值", async () => {
		await writeFile(file, "这不是 JSON", "utf8");
		const store = await SettingsStore.open({ file });
		expect(store.get()).toEqual(DEFAULT_SETTINGS);
		const names = await readdir(root);
		expect(names.some((name) => name.startsWith("settings.json.broken-"))).toBe(true);
	});

	it("不合法的字段回落缺省值,其余保留", async () => {
		await writeFile(
			file,
			JSON.stringify({
				version: 1,
				defaultModel: { provider: "p" },
				hiddenModels: ["遗留字段"],
				appearance: {
					theme: "紫色",
					reducedMotion: true,
					reduceMotion: "yes",
					liveMotion: "pulse",
					outlineScale: 1000,
				},
				input: { sendKey: "??? " },
				layout: { sidebarWidth: 10 },
			}),
			"utf8",
		);
		const settings = (await SettingsStore.open({ file })).get();
		expect(settings).not.toHaveProperty("defaultModel");
		// 模型可见性与旧运行动效字段已去掉，旧文件里留下的这些字段直接忽略
		expect(settings).not.toHaveProperty("hiddenModels");
		expect(settings.appearance).not.toHaveProperty("outlineScale");
		expect(settings.appearance).not.toHaveProperty("reducedMotion");
		expect(settings.appearance).not.toHaveProperty("liveMotion");
		expect(settings.appearance.theme).toBe(DEFAULT_SETTINGS.appearance.theme);
		expect(settings.input.sendKey).toBe(DEFAULT_SETTINGS.input.sendKey);
		expect(settings.layout.sidebarWidth).toBe(200);
		expect(settings.appearance.darkTheme).toBe(DEFAULT_SETTINGS.appearance.darkTheme);
		expect(settings.appearance.darkEditorTheme).toBe(DEFAULT_SETTINGS.appearance.darkEditorTheme);
		expect(settings.appearance.reduceMotion).toBe(false);
	});

	it("终端 shell 的标识原样留着，没有时是自动", async () => {
		await writeFile(file, JSON.stringify({ version: 1, terminal: { profile: "git-bash" } }), "utf8");
		expect((await SettingsStore.open({ file })).get().terminal.profile).toBe("git-bash");

		// 缺这一项、或者写了个别的类型，都按「自动」处理
		await writeFile(file, JSON.stringify({ version: 1 }), "utf8");
		expect((await SettingsStore.open({ file })).get().terminal.profile).toBe(
			DEFAULT_SETTINGS.terminal.profile,
		);
		await writeFile(file, JSON.stringify({ version: 1, terminal: { profile: 7 } }), "utf8");
		expect((await SettingsStore.open({ file })).get().terminal.profile).toBe("");
	});

	it("编辑器与终端字号保留 0.5 步长", async () => {
		await writeFile(
			file,
			JSON.stringify({ version: 1, appearance: { editorFontSize: 13.5, terminalFontSize: 12.5 } }),
			"utf8",
		);
		const settings = (await SettingsStore.open({ file })).get();
		expect(settings.appearance.editorFontSize).toBe(13.5);
		expect(settings.appearance.terminalFontSize).toBe(12.5);
	});

	it("旧版本的界面字体与字号字段被忽略", async () => {
		await writeFile(
			file,
			JSON.stringify({ version: 1, appearance: { bodyFont: "Noto Sans", fontSize: 15 } }),
			"utf8",
		);
		const settings = (await SettingsStore.open({ file })).get();
		expect(settings.appearance).not.toHaveProperty("uiFont");
		expect(settings.appearance).not.toHaveProperty("uiFontSize");
	});

	it("清单外的主题取值回落到缺省配色", async () => {
		await writeFile(file, JSON.stringify({ version: 1, appearance: { theme: "midnight" } }), "utf8");
		expect((await SettingsStore.open({ file })).get().appearance.theme).toBe(
			DEFAULT_SETTINGS.appearance.theme,
		);
	});

	it("主题槽位与编辑器主题只接受清单里的取值", async () => {
		await writeFile(
			file,
			JSON.stringify({
				version: 1,
				appearance: {
					theme: "dark",
					darkTheme: "orca-github-dark-default",
					lightTheme: "orca-github-dark-default",
					darkEditorTheme: "orca-vs-code-dark",
					lightEditorTheme: "nope",
				},
			}),
			"utf8",
		);
		const settings = (await SettingsStore.open({ file })).get();
		expect(settings.appearance.theme).toBe("dark");
		expect(settings.appearance.darkTheme).toBe("orca-github-dark-default");
		expect(settings.appearance.lightTheme).toBe("builtin-light");
		expect(settings.appearance.darkEditorTheme).toBe("orca-vs-code-dark");
		expect(settings.appearance.lightEditorTheme).toBe("same");
	});

	it("版本不认识时回到缺省值", () => {
		expect(parseSettings({ version: 99 })).toEqual(DEFAULT_SETTINGS);
		expect(parseSettings(undefined)).toEqual(DEFAULT_SETTINGS);
	});

	it("写盘失败时内存保持原样,也不留临时文件", async () => {
		const directory = join(root, "dir");
		await mkdir(directory);
		const nested = join(directory, "settings.json");
		const store = await SettingsStore.open({ file: nested });
		const before = store.get();
		// 把设置路径换成目录,改名到它上面必然失败
		await mkdir(nested, { recursive: true });

		await expect(
			store.save({ ...before, appearance: { ...before.appearance, theme: "light" } }),
		).rejects.toThrow();
		expect(store.get()).toEqual(before);
		const names = await readdir(directory);
		expect(names.filter((name) => name.endsWith(".tmp"))).toEqual([]);
	});

	it("写出的文件带版本号", async () => {
		const store = await SettingsStore.open({ file: join(root, "nested", "settings.json") });
		await store.save({ ...store.get(), appearance: { ...store.get().appearance, theme: "light" } });
		const written = JSON.parse(await readFile(join(root, "nested", "settings.json"), "utf8")) as {
			version: number;
		};
		expect(written.version).toBe(1);
	});

	it("默认思考档位归 pi，旧文件里留着也丢掉", async () => {
		const store = await SettingsStore.open({ file: join(root, "legacy", "settings.json") });
		await store.save(store.get());
		const written = JSON.parse(await readFile(join(root, "legacy", "settings.json"), "utf8")) as {
			defaultThinkingLevel?: string;
		};
		expect(written.defaultThinkingLevel).toBeUndefined();
		expect(parseSettings({ version: 1, defaultThinkingLevel: "high" })).not.toHaveProperty(
			"defaultThinkingLevel",
		);
	});

	it("技能禁用清单会去空白、去重并在缺失或非法时回落为空数组", async () => {
		expect(parseSettings({ version: 1 }).skills).toEqual({ disabled: [] });
		expect(parseSettings({ version: 1, skills: { disabled: "bad" } }).skills).toEqual({ disabled: [] });
		const parsed = parseSettings({
			version: 1,
			skills: { disabled: [" alpha ", "", 42, "beta", "alpha", "  "] },
		});
		expect(parsed.skills).toEqual({ disabled: ["alpha", "beta"] });

		const store = await SettingsStore.open({ file });
		await store.save({ ...store.get(), skills: { disabled: ["alpha", "beta"] } });
		const reopened = await SettingsStore.open({ file });
		expect(reopened.get().skills).toEqual({ disabled: ["alpha", "beta"] });
	});

	it("onChange 只在写盘成功后触发并传入前后快照", async () => {
		const store = await SettingsStore.open({ file });
		const calls: Array<{ next: string[]; prev: string[] }> = [];
		const off = store.onChange((next, prev) => {
			calls.push({ next: next.skills?.disabled ?? [], prev: prev.skills?.disabled ?? [] });
		});
		try {
			await store.save({ ...store.get(), skills: { disabled: ["a"] } });
			await store.save({ ...store.get(), skills: { disabled: ["a", "b"] } });
			expect(calls).toEqual([
				{ prev: [], next: ["a"] },
				{ prev: ["a"], next: ["a", "b"] },
			]);

			// 制造写盘失败，监听器不应被再次触发
			await mkdir(join(root, "fail-target"), { recursive: true });
			const failFile = join(root, "fail-target", "settings.json");
			const failStore = await SettingsStore.open({ file: failFile });
			let failNotified = 0;
			failStore.onChange(() => {
				failNotified += 1;
			});
			await mkdir(failFile, { recursive: true });
			await expect(failStore.save(failStore.get())).rejects.toThrow();
			expect(failNotified).toBe(0);
		} finally {
			off();
		}
	});
});
