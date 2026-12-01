/**
 * 会话登记层的错误。
 *
 * 错误码由 RPC 层按类型映射成 `session_archived` 之类的结构化返回，界面据此决定提示方式。
 * 单独成文件的原因只有一个：它们是纯数据，不该和登记表的状态机混在一起。
 */

/** 会话已归档：读得到历史，写一律拒绝，要先解档。 */
export class SessionArchivedError extends Error {
	readonly file: string;

	constructor(file: string) {
		super(`Session is archived: ${file}`);
		this.file = file;
	}
}

/** 会话不存在或已释放。端点收到后应停止对该会话的操作。 */
export class SessionNotFoundError extends Error {
	readonly sessionId: string;

	constructor(sessionId: string) {
		super(`Session does not exist: ${sessionId}`);
		this.sessionId = sessionId;
	}
}

/** 通道 URI 无法解析或该通道尚未实现。 */
export class ChannelNotFoundError extends Error {
	readonly channel: string;

	constructor(channel: string) {
		super(`unsupported channel: ${channel}`);
		this.channel = channel;
	}
}

/** 分叉时给定的消息找不到对应的会话条目。 */
export class SessionEntryNotFoundError extends Error {
	readonly messageId: string;

	constructor(messageId: string) {
		super(`Cannot find the session entry for message: ${messageId}`);
		this.messageId = messageId;
	}
}

/** 提升实时消息时给的边界条目不在活动分支上。 */
export class SessionBoundaryNotFoundError extends Error {
	readonly entryId: string;

	constructor(entryId: string) {
		super(`Entry is not on the active branch: ${entryId}`);
		this.entryId = entryId;
	}
}

/** 会话正在运行,此时不允许分叉或回退。 */
export class SessionBusyError extends Error {
	readonly sessionId: string;

	constructor(sessionId: string) {
		super(`Session is running; this operation is unavailable: ${sessionId}`);
		this.sessionId = sessionId;
	}
}

/** 会话文件不在盘上,常见于还没写过任何消息的空会话。 */
export class SessionFileMissingError extends Error {
	readonly file: string;

	constructor(file: string) {
		super(`Session file does not exist: ${file}`);
		this.file = file;
	}
}

/** 同一会话 id 出现在两个文件上,通常是复制了会话文件。 */
export class SessionConflictError extends Error {
	readonly requested: string;
	readonly opened: string;

	constructor(requested: string, opened: string) {
		super(`Session file has the same session id as an open session but a different path: ${requested}`);
		this.requested = requested;
		this.opened = opened;
	}
}
