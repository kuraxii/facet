/**
 * 输入区右侧状态条：会话速率统计芯片与上下文用量环形弹窗。
 *
 * 把上下文明细懒加载状态与浮层开关收在此处，让 `Composer` 专注于输入、发送与附件编排。
 */
import type { ChatActivity } from "@facet/client-core";
import type { ContextBreakdown, ContextUsage, Message, SessionStats } from "@facet/protocol";
import { type ReactNode, useEffect, useState } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import type { TipHandlers } from "../tip.tsx";
import { ContextPopover } from "./ContextPopover.tsx";
import { ContextRing, usageLabel, usagePercentShort } from "./ContextRing.tsx";
import { SessionStatsChip } from "./SessionStatsPopover.tsx";
import { useDismiss } from "./useDismiss.ts";

export interface ComposerStatusBarProps {
	readonly openMenu: string | undefined;
	readonly onToggleMenu: (menu: string | undefined) => void;
	readonly draftKey: string | undefined;
	readonly activity: ChatActivity;
	readonly sessionMessages: readonly Message[];
	readonly streamingChars: number;
	readonly sessionStats: SessionStats | undefined;
	readonly showContextBreakdown: boolean;
	readonly contextUsage: ContextUsage | undefined;
	readonly onLoadContextDetails: (() => Promise<ContextBreakdown>) | undefined;
	readonly isCompacting: boolean;
	readonly canCompact: boolean;
	readonly onCompact: (() => void) | undefined;
	readonly tip: { handlers: (text: string | undefined) => TipHandlers };
}

export function ComposerStatusBar({
	openMenu,
	onToggleMenu,
	draftKey,
	activity,
	sessionMessages,
	streamingChars,
	sessionStats,
	showContextBreakdown,
	contextUsage,
	onLoadContextDetails,
	isCompacting,
	canCompact,
	onCompact,
	tip,
}: ComposerStatusBarProps): ReactNode {
	const { t } = useI18n();
	const [contextBreakdownState, setContextBreakdownState] = useState<{
		key: string | undefined;
		data: ContextBreakdown | undefined;
	}>({ key: draftKey, data: undefined });
	const [loadingContextDetails, setLoadingContextDetails] = useState(false);
	const contextBreakdown = contextBreakdownState.key === draftKey ? contextBreakdownState.data : undefined;
	const contextRef = useDismiss(openMenu === "context", () => onToggleMenu(undefined));
	const statsRef = useDismiss(openMenu === "stats", () => onToggleMenu(undefined));
	const contextRefreshKey = `${draftKey ?? ""}:${contextUsage?.tokens ?? ""}:${contextUsage?.contextWindow ?? 0}:${isCompacting ? "1" : "0"}`;

	useEffect(() => {
		if (openMenu !== "context" || onLoadContextDetails === undefined || isCompacting) {
			return;
		}
		void contextRefreshKey;
		let cancelled = false;
		setLoadingContextDetails(true);
		void onLoadContextDetails()
			.then((details) => {
				if (!cancelled) {
					setContextBreakdownState({ key: draftKey, data: details });
				}
			})
			.catch(() => {
				if (!cancelled) {
					setContextBreakdownState({ key: draftKey, data: undefined });
				}
			})
			.finally(() => {
				if (!cancelled) {
					setLoadingContextDetails(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [openMenu, onLoadContextDetails, draftKey, isCompacting, contextRefreshKey]);

	const shortPercent = usagePercentShort(contextUsage);

	return (
		<>
			<span className="chip-wrap" ref={statsRef}>
				<SessionStatsChip
					messages={sessionMessages}
					streamingChars={streamingChars}
					isStreaming={activity === "running"}
					sessionStats={sessionStats}
					isOpen={openMenu === "stats"}
					onToggle={() => onToggleMenu(openMenu === "stats" ? undefined : "stats")}
				/>
			</span>
			{showContextBreakdown ? (
				<span className="chip-wrap" ref={contextRef}>
					<button
						type="button"
						className="composer-status-chip"
						data-chip="context"
						onClick={() => onToggleMenu(openMenu === "context" ? undefined : "context")}
						aria-expanded={openMenu === "context"}
						aria-label={usageLabel(contextUsage, t)}
						{...tip.handlers(usageLabel(contextUsage, t))}
					>
						<ContextRing usage={contextUsage} />
						{shortPercent === null ? null : <span>{shortPercent}</span>}
					</button>
					{openMenu === "context" ? (
						<ContextPopover
							contextUsage={contextUsage}
							breakdown={contextBreakdown}
							loading={loadingContextDetails}
							isCompacting={isCompacting}
							canCompact={canCompact}
							onCompact={
								onCompact === undefined
									? undefined
									: () => {
											onCompact();
											onToggleMenu(undefined);
										}
							}
						/>
					) : null}
				</span>
			) : null}
		</>
	);
}
