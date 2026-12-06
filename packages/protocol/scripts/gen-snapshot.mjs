#!/usr/bin/env node
/**
 * 固化当前 `@facet/protocol` 的 v3 契约基线快照。
 *
 * 用法：node scripts/gen-snapshot.mjs（或 npm run gen:snapshot -w @facet/protocol）
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildProtocolSnapshot } from "../src/schema/contract-snapshot.ts";

const here = dirname(fileURLToPath(import.meta.url));
const packageRoot = dirname(here);
const outFile = join(packageRoot, "src/schema/snapshots/v3.json");

const snapshot = buildProtocolSnapshot(packageRoot);
await mkdir(dirname(outFile), { recursive: true });
await writeFile(outFile, `${JSON.stringify(snapshot, null, "\t")}\n`, "utf8");

process.stdout.write(
	`generated ${outFile}: ${Object.keys(snapshot.requests).length} 个方法，${Object.keys(snapshot.dispatches).length} 个派发动作，${Object.keys(snapshot.serverFrames).length} 个信封\n`,
);
