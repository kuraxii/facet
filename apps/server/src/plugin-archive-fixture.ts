/**
 * 测试辅助：在内存中构造 POSIX ustar `tar.gz` 缓冲。
 */
import { gzipSync } from "node:zlib";

/** 构造测试用 ustar tar.gz 缓冲。 */
export function buildTestTarGz(
	entries: Array<{ name: string; content: string | Buffer; typeflag?: string }>,
): Buffer {
	const blocks: Buffer[] = [];
	const writeOctal = (buf: Buffer, offset: number, len: number, value: number): void => {
		buf.write(value.toString(8).padStart(len - 1, "0"), offset, len - 1, "ascii");
		buf[offset + len - 1] = 0;
	};
	for (const entry of entries) {
		const data = Buffer.isBuffer(entry.content) ? entry.content : Buffer.from(entry.content, "utf8");
		const header = Buffer.alloc(512);
		header.write(entry.name.slice(0, 100), 0, "utf8");
		writeOctal(header, 100, 8, 0o644);
		writeOctal(header, 108, 8, 0);
		writeOctal(header, 116, 8, 0);
		writeOctal(header, 124, 12, data.length);
		writeOctal(header, 136, 12, 0);
		header.fill(0x20, 148, 156);
		header.write(entry.typeflag ?? "0", 156, 1, "ascii");
		header.write("ustar\0", 257, 6, "ascii");
		header.write("00", 263, 2, "ascii");
		let sum = 0;
		for (let i = 0; i < 512; i += 1) sum += header[i] ?? 0;
		header.write(sum.toString(8).padStart(6, "0"), 148, 6, "ascii");
		header[154] = 0;
		header[155] = 0x20;
		blocks.push(header);
		if (data.length > 0) {
			blocks.push(data);
			const pad = (512 - (data.length % 512)) % 512;
			if (pad > 0) blocks.push(Buffer.alloc(pad));
		}
	}
	blocks.push(Buffer.alloc(1024));
	return gzipSync(Buffer.concat(blocks));
}
