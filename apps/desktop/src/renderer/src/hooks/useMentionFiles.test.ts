/**
 * `@` 补全的文件清单。
 *
 * 纯逻辑只有两件事：目录要不要往下走、按预算走出来的清单长什么样。取目录这一步用假的
 * 主机函数顶掉，不碰网络。
 */
// @vitest-environment jsdom
import { mkdtemp, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FileEntry } from "@facet/protocol";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import {
	collectMentionFiles,
	MENTION_FILE_LIMIT,
	shouldWalkMentionDir,
	type UseMentionFilesResult,
	useMentionFiles,
} from "./useMentionFiles.ts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** 一层目录的内容：路径 → 条目，目录按名字顺序给。 */
function fakeTree(tree: Record<string, FileEntry[]>) {
	const calls: string[] = [];
	return {
		calls,
		client: {
			listDirectory: async (_cwd: string, path: string): Promise<FileEntry[]> => {
				calls.push(path);
				const entries = tree[path];
				if (entries === undefined) {
					throw new Error(`没有这一层：${path}`);
				}
				return entries;
			},
		},
	};
}

/** 一条文件条目。 */
function file(path: string): FileEntry {
	return { name: path.slice(path.lastIndexOf("/") + 1), path, kind: "file" };
}

/** 一条目录条目。 */
function dir(path: string): FileEntry {
	return { name: path.slice(path.lastIndexOf("/") + 1), path, kind: "directory" };
}

describe("目录要不要往下走", () => {
	it("依赖与构建目录不进", () => {
		expect(shouldWalkMentionDir("node_modules", 1)).toBe(false);
		expect(shouldWalkMentionDir("src/dist", 1)).toBe(false);
		expect(shouldWalkMentionDir(".git", 1)).toBe(false);
	});

	it("普通目录在深度预算内才走", () => {
		expect(shouldWalkMentionDir("src", 1)).toBe(true);
		expect(shouldWalkMentionDir("src/chat/editor", 3)).toBe(false);
	});
});

describe("收集文件清单", () => {
	it("广度优先列出文件,跳过依赖目录", async () => {
		const tree = fakeTree({
			"": [dir("src"), dir("node_modules"), file("README.md")],
			src: [file("src/a.ts"), dir("src/chat")],
			"src/chat": [file("src/chat/Composer.tsx")],
		});
		const files = await collectMentionFiles(tree.client, "/repo");

		expect(files).toEqual(["README.md", "src/a.ts", "src/chat/Composer.tsx"]);
		// 依赖目录一次都没取
		expect(tree.calls).not.toContain("node_modules");
	});

	it("某一层取不到时跳过,其余照常", async () => {
		const tree = fakeTree({
			"": [dir("broken"), file("a.ts")],
		});
		const files = await collectMentionFiles(tree.client, "/repo");
		expect(files).toEqual(["a.ts"]);
	});

	it("收满预算就停", async () => {
		const many = Array.from({ length: MENTION_FILE_LIMIT + 20 }, (_, index) => file(`f${index}.ts`));
		const tree = fakeTree({ "": many });
		const files = await collectMentionFiles(tree.client, "/repo");
		expect(files).toHaveLength(MENTION_FILE_LIMIT);
	});

	it("主机连接尚未就绪时不卡在空清单,就绪及重连后会重新拉取", async () => {
		let online = false;
		let current: UseMentionFilesResult = { files: [], refresh: () => {} };
		const client = {
			listDirectory: async (_cwd: string, path: string): Promise<FileEntry[]> => {
				if (!online) {
					throw new Error("not connected");
				}
				return path === "" ? [file("src/main.ts"), file("README.md")] : [];
			},
		};
		const host = document.createElement("div");
		const root = createRoot(host);
		const renderProbe = async (enabled: boolean, epoch: number) => {
			await act(async () => {
				root.render(
					createElement(MentionProbe, {
						client,
						cwd: "/repo",
						enabled,
						epoch,
						onUpdate: (next) => {
							current = next;
						},
					}),
				);
			});
		};
		await renderProbe(false, 0);
		expect(current.files).toEqual([]);

		online = true;
		await renderProbe(true, 1);
		await settle();
		expect(current.files).toEqual(["src/main.ts", "README.md"]);

		await act(async () => {
			root.unmount();
		});
	});

	it("磁盘上改名后 refresh 拿到新名字", async () => {
		const root = await mkdtemp(join(tmpdir(), "facet-mention-"));
		try {
			await writeFile(join(root, "旧名字.md"), "x");
			let current: UseMentionFilesResult = { files: [], refresh: () => {} };
			const mounted = await mountProbe(diskClient(root), root, (next) => {
				current = next;
			});
			await settle();
			expect(current.files).toEqual(["旧名字.md"]);

			await rename(join(root, "旧名字.md"), join(root, "新名字.md"));
			await act(async () => {
				current.refresh();
			});
			await settle();
			expect(current.files).toEqual(["新名字.md"]);

			await mounted.unmount();
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});

	it("后发的 refresh 先回来时,晚到的旧结果不覆盖新清单", async () => {
		let nextDelay = 0;
		let name = "旧名字.md";
		const client = {
			listDirectory: async (): Promise<FileEntry[]> => {
				const delay = nextDelay;
				nextDelay = 0;
				const snapshot = name;
				await new Promise((resolve) => setTimeout(resolve, delay));
				return [file(snapshot)];
			},
		};
		let current: UseMentionFilesResult = { files: [], refresh: () => {} };
		const mounted = await mountProbe(client, "/repo", (next) => {
			current = next;
		});
		await settle();
		expect(current.files).toEqual(["旧名字.md"]);

		// 第一次 refresh 慢回来，内容是改名前的快照
		nextDelay = 60;
		name = "中间名字.md";
		await act(async () => {
			current.refresh();
		});
		// 第二次 refresh 立刻回来，内容是改名后的快照
		name = "新名字.md";
		await act(async () => {
			current.refresh();
		});
		await settle();
		expect(current.files).toEqual(["新名字.md"]);

		// 早先那次请求晚到时同样不写回
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 100));
		});
		expect(current.files).toEqual(["新名字.md"]);

		await mounted.unmount();
	});
});

/** 等一轮宏任务与微任务跑完：真实目录读取与结果写回都在这之后。 */
async function settle(): Promise<void> {
	for (let round = 0; round < 3; round += 1) {
		await act(async () => {
			await new Promise((resolve) => setTimeout(resolve, 0));
		});
	}
}

/** 按磁盘上的真实目录回答 `listDirectory`，路径用 `/` 分隔的项目相对路径。 */
function diskClient(root: string) {
	return {
		listDirectory: async (_cwd: string, path: string): Promise<FileEntry[]> => {
			const absolute = path === "" ? root : join(root, path);
			const entries = await readdir(absolute, { withFileTypes: true });
			return entries.map((entry) => ({
				name: entry.name,
				path: path === "" ? entry.name : `${path}/${entry.name}`,
				kind: entry.isDirectory() ? "directory" : "file",
			}));
		},
	};
}

/** 挂一个受控宿主，把钩子的最新返回值汇报出来。 */
async function mountProbe(
	client: Parameters<typeof useMentionFiles>[0],
	cwd: string | undefined,
	onUpdate: (result: UseMentionFilesResult) => void,
): Promise<{ unmount: () => Promise<void> }> {
	const host = document.createElement("div");
	const root = createRoot(host);
	await act(async () => {
		root.render(createElement(MentionProbe, { client, cwd, enabled: true, epoch: 0, onUpdate }));
	});
	return {
		unmount: async () => {
			await act(async () => {
				root.unmount();
			});
		},
	};
}

function MentionProbe({
	client,
	cwd,
	enabled,
	epoch,
	onUpdate,
}: {
	client: Parameters<typeof useMentionFiles>[0];
	cwd: string | undefined;
	enabled: boolean;
	epoch: number;
	onUpdate: (result: UseMentionFilesResult) => void;
}): null {
	onUpdate(useMentionFiles(client, cwd, { enabled, epoch }));
	return null;
}
