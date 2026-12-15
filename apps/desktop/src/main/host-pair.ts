/**
 * 远程直连（Token 配对）TCP 握手客户端。
 *
 * 与运行中的远端 Facet 桌面服务建立短 TCP 连接，发送一次性配对码（`pair` 帧），
 * 换取持久设备 Token（`pair_result` 帧）后即关闭连接。
 */
import { connect } from "node:net";
import { FrameDecoder, type PairFrame, type PairResultFrame } from "@facet/protocol";

/** TCP 端点解析结果。 */
export interface ParsedTcpEndpoint {
	/** 主机名或 IP（IPv6 不含方括号） */
	readonly host: string;
	/** 合法端口号（1..65535） */
	readonly port: number;
	/** 归一化后的 `host:port`（IPv6 带方括号） */
	readonly endpoint: string;
}

/** `pairTcpHost` 的调用选项。 */
export interface PairTcpHostOptions {
	/** 远端主机地址 */
	readonly host: string;
	/** 远端监听端口 */
	readonly port: number;
	/** 宿主机签发的一次性配对码 */
	readonly code: string;
	/** 上报给宿主机的本机设备名 */
	readonly deviceName: string;
	/** 握手超时（毫秒），默认 10000 */
	readonly timeoutMs?: number;
}

/** 一次配对握手的结果。 */
export type PairTcpOutcome =
	| {
			readonly ok: true;
			readonly deviceId: string;
			readonly deviceToken: string;
			readonly hostName: string;
	  }
	| {
			readonly ok: false;
			readonly message: string;
	  };

/** 默认配对握手超时（毫秒）。 */
const DEFAULT_PAIR_TIMEOUT_MS = 10_000;

/**
 * 解析 `host:port` 或 `[ipv6]:port` 形式的 TCP 端点。
 *
 * 格式非法或端口超出 `1..65535` 时返回 `undefined`。
 */
export function parseTcpEndpoint(text: string): ParsedTcpEndpoint | undefined {
	const trimmed = text.trim();
	if (trimmed.length === 0) {
		return undefined;
	}
	let host: string;
	let portText: string;
	if (trimmed.startsWith("[")) {
		const matched = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed);
		if (matched === null) {
			return undefined;
		}
		host = (matched[1] as string).trim();
		portText = matched[2] as string;
	} else {
		const matched = /^([^:\s]+):(\d+)$/.exec(trimmed);
		if (matched === null) {
			return undefined;
		}
		host = (matched[1] as string).trim();
		portText = matched[2] as string;
	}
	const port = Number(portText);
	if (host.length === 0 || !Number.isInteger(port) || port < 1 || port > 65_535) {
		return undefined;
	}
	const endpoint = host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
	return { host, port, endpoint };
}

/**
 * 通过 TCP 连接远端宿主机并消费一次性配对码换取设备 Token。
 *
 * 无论成功或失败都会关闭底层 TCP 连接，绝不抛未捕获异常。
 */
export function pairTcpHost(options: PairTcpHostOptions): Promise<PairTcpOutcome> {
	const timeoutMs = options.timeoutMs ?? DEFAULT_PAIR_TIMEOUT_MS;
	const code = options.code.trim();
	if (code.length === 0) {
		return Promise.resolve({ ok: false, message: "Pairing code is required" });
	}
	return new Promise<PairTcpOutcome>((resolve) => {
		let settled = false;
		const socket = connect({ host: options.host, port: options.port });
		const decoder = new FrameDecoder();

		const finish = (outcome: PairTcpOutcome): void => {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(timer);
			socket.destroy();
			resolve(outcome);
		};

		const timer = setTimeout(() => {
			finish({ ok: false, message: "Pairing timed out" });
		}, timeoutMs);
		timer.unref();

		socket.setEncoding("utf8");
		socket.once("connect", () => {
			const frame: PairFrame = {
				type: "pair",
				code,
				deviceName: options.deviceName.trim() || "Facet Desktop",
			};
			socket.write(`${JSON.stringify(frame)}\n`);
		});

		socket.on("data", (chunk: string) => {
			let lines: string[];
			try {
				lines = decoder.push(chunk);
			} catch {
				finish({ ok: false, message: "Invalid pairing response" });
				return;
			}
			for (const line of lines) {
				let parsed: unknown;
				try {
					parsed = JSON.parse(line);
				} catch {
					finish({ ok: false, message: "Invalid pairing response" });
					return;
				}
				if (typeof parsed !== "object" || parsed === null) {
					continue;
				}
				const frame = parsed as Partial<PairResultFrame>;
				if (frame.type !== "pair_result") {
					continue;
				}
				if (
					frame.ok === true &&
					typeof frame.deviceId === "string" &&
					typeof frame.deviceToken === "string" &&
					typeof frame.hostName === "string"
				) {
					finish({
						ok: true,
						deviceId: frame.deviceId,
						deviceToken: frame.deviceToken,
						hostName: frame.hostName,
					});
					return;
				}
				const message =
					typeof (frame as { message?: unknown }).message === "string"
						? (frame as { message: string }).message || "Pairing rejected"
						: "Pairing rejected";
				finish({ ok: false, message });
				return;
			}
		});

		socket.on("error", (error: Error) => {
			finish({ ok: false, message: error.message });
		});

		socket.on("close", () => {
			finish({ ok: false, message: "Connection closed before pairing completed" });
		});
	});
}
