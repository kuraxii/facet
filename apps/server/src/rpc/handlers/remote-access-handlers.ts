/**
 * 远程接入（Token 配对直连）的 RPC 请求处理器。
 *
 * 仅允许管理档（admin）调用：查询本机远程监听状态、热启停端口、生成一次性配对码与吊销设备。
 */
import type { RequestResults } from "@facet/protocol";
import { RequestError } from "../context.ts";
import type { RequestHandlerMap } from "../gateway.ts";

/** 远程接入域负责的方法。 */
type RemoteAccessMethod = "getRemoteAccess" | "setRemoteAccess" | "createPairingCode" | "revokePairedDevice";

function requireRemoteAccess(context: Parameters<RequestHandlerMap["getRemoteAccess"]>[1]) {
	if (context.remoteAccess === undefined) {
		throw new RequestError("rejected", "Remote access management is unavailable on this host");
	}
	return context.remoteAccess;
}

export const remoteAccessHandlers: Pick<RequestHandlerMap, RemoteAccessMethod> = {
	getRemoteAccess: (_params, context): RequestResults["getRemoteAccess"] =>
		requireRemoteAccess(context).getStatus(),

	setRemoteAccess: async (params, context): Promise<RequestResults["setRemoteAccess"]> =>
		await requireRemoteAccess(context).setConfig(params.enabled, params.port),

	createPairingCode: (_params, context): RequestResults["createPairingCode"] =>
		requireRemoteAccess(context).createPairingCode(),

	revokePairedDevice: async (params, context): Promise<RequestResults["revokePairedDevice"]> =>
		await requireRemoteAccess(context).revokeDevice(params.deviceId),
};
