/**
 * 项目目录资源信任提示的状态编排。
 *
 * 会话所在目录带有 `.pi/` 项目资源且还没有信任决定时给出待确认目录；信任后重载会话让
 * 项目扩展与 MCP 配置立即生效，拒绝则只记下决定、不再提示。
 */
import type { SessionClient } from "@facet/client-core";
import { isScratchCwd } from "@facet/ui";
import { useCallback, useEffect, useRef, useState } from "react";

/** 项目信任提示的当前状态与决策入口。 */
export interface ProjectTrustPrompt {
	/** 等待决策的项目目录；没有待确认目录时为 undefined */
	cwd: string | undefined;
	/** 是否正在提交决策 */
	busy: boolean;
	/** 授予信任并按需重载会话 */
	accept: () => Promise<void>;
	/** 拒绝加载该目录的项目资源 */
	decline: () => Promise<void>;
}

export interface ProjectTrustPromptOptions {
	/** 会话客户端 */
	client: SessionClient;
	/** 会话所在目录 */
	cwd: string | undefined;
	/** 是否允许查询与提交信任（离线或只读角色时为 false） */
	enabled: boolean;
	/** 会话是否支持重载（信任后刷新扩展与 MCP 配置） */
	canReload: boolean;
}

export function useProjectTrustPrompt(options: ProjectTrustPromptOptions): ProjectTrustPrompt {
	const { client, cwd, enabled, canReload } = options;
	const [pending, setPending] = useState<string | undefined>(undefined);
	const [busy, setBusy] = useState(false);
	const seq = useRef(0);

	useEffect(() => {
		seq.current += 1;
		const current = seq.current;
		if (!enabled || cwd === undefined || cwd.length === 0 || isScratchCwd(cwd)) {
			setPending(undefined);
			return;
		}
		void client
			.getProjectTrust(cwd)
			.then((status) => {
				if (seq.current !== current) {
					return;
				}
				setPending(status.requiresTrust && status.decision === null ? cwd : undefined);
			})
			.catch(() => {
				if (seq.current === current) {
					setPending(undefined);
				}
			});
	}, [client, cwd, enabled]);

	const decide = useCallback(
		async (trusted: boolean): Promise<void> => {
			const target = pending;
			if (target === undefined || busy) {
				return;
			}
			setBusy(true);
			try {
				await client.setProjectTrust(target, trusted);
				setPending(undefined);
				if (trusted && canReload && client.reloadSession !== undefined) {
					await client.reloadSession().catch(() => undefined);
				}
			} catch {
				// 提交失败时保留提示，用户可以重试
			} finally {
				setBusy(false);
			}
		},
		[busy, canReload, client, pending],
	);

	const accept = useCallback(async (): Promise<void> => {
		await decide(true);
	}, [decide]);
	const decline = useCallback(async (): Promise<void> => {
		await decide(false);
	}, [decide]);

	return { cwd: pending, busy, accept, decline };
}
