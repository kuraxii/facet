/**
 * 右栏的旁路问答。
 *
 * 挂载时从当前会话派生一个不落盘的内存会话（继承主栏此刻的活动分支），卸载时释放。
 * 切到别的工具标签只是藏起来（`TabView` 的保活），会话、历史与草稿都还在；关掉标签、
 * 或切走这个主会话，才会真的销毁（设计见 `docs/side-question.md`）。
 *
 * 只展示本次问答：继承段由 `SideSessionClient.chatView()` 裁掉，这里拿不到主栏的历史。
 */
import { chatActivity, createTranscriptCache, SideSessionClient, toTranscript } from "@facet/client-core";
import { ChatTranscript, Composer, type ComposerAttachment, useStickToBottom } from "@facet/ui";
import type { ReactNode } from "react";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import { useHostClient, useHostRuntime } from "../../host-context.tsx";

export function SideQuestionTab(): ReactNode {
	const { transport } = useHostRuntime();
	const client = useHostClient();
	/** 派生会话的来源：打开这个标签时的当前会话 */
	const fromSessionId = client.current?.snapshot.id;
	const [side, setSide] = useState<SideSessionClient | undefined>(undefined);
	const [draft, setDraft] = useState("");
	const transcriptCache = useMemo(() => createTranscriptCache(), []);
	/** 卸载与异步创建之间可能会有竞态，用它判断还要不要收下这份会话 */
	const aliveRef = useRef(true);

	useEffect(() => {
		aliveRef.current = true;
		if (fromSessionId === undefined) {
			return;
		}
		const created = new SideSessionClient({ transport });
		void (async () => {
			try {
				const snapshot = await transport.request("createSideSession", { fromSessionId });
				await created.open(snapshot);
			} catch {
				// 建不出来就停在这里：输入区保持不可用，不另写一句话解释
				await created.dispose();
				return;
			}
			if (!aliveRef.current) {
				await created.dispose();
				return;
			}
			setSide(created);
		})();
		return () => {
			aliveRef.current = false;
			void created.dispose();
		};
	}, [transport, fromSessionId]);

	// 视图在归约时就地换新，这里只要在变化后重绘一次；订阅跟着会话实例换
	const [, forceRender] = useReducer((count: number) => count + 1, 0);
	useEffect(() => (side === undefined ? undefined : side.store.subscribe(() => forceRender())), [side]);

	// 主机确认之后才收起草稿：被拒时文本还在，用户可以改完重发
	useEffect(() => {
		if (side === undefined) {
			return;
		}
		const stopSent = side.onSent(() => setDraft(""));
		const stopRejected = side.onRejected((text) => setDraft(text));
		return () => {
			stopSent();
			stopRejected();
		};
	}, [side]);

	const chat = side?.chatView();
	const sessionView = side?.sessionView();
	const items = useMemo(
		() => (chat === undefined ? [] : toTranscript(chat, transcriptCache)),
		[chat, transcriptCache],
	);
	const stick = useStickToBottom(items.length, side);
	const activity = chatActivity(sessionView);
	const state = sessionView?.state;
	const attachments: readonly ComposerAttachment[] = [];

	return (
		<div className="side-question">
			<div
				className="chat-viewport"
				data-outline-active="false"
				data-can-scroll-top={stick.edges.top ? "true" : "false"}
				data-can-scroll-bottom={stick.edges.bottom ? "true" : "false"}
			>
				<section className="scroll scroll-y-hidden" ref={stick.scrollRef}>
					<div className="column chat-grid" data-quote-source>
						<ChatTranscript
							items={items}
							canFork={false}
							onFork={() => undefined}
							canRevert={false}
							onRevert={() => undefined}
							isRunning={activity !== "idle"}
							maintenance={state?.maintenance}
							scrollElement={stick.element}
						/>
					</div>
				</section>
			</div>
			<div className="footer" data-outline-active="false">
				<div className="footer-column chat-grid">
					<Composer
						value={draft}
						onChange={setDraft}
						onSend={() => {
							if (draft.trim().length === 0) {
								return;
							}
							side?.send(draft);
						}}
						onStop={() => side?.cancel()}
						attachments={attachments}
						activity={activity}
						model={state?.model}
						thinkingLevel={state?.thinkingLevel}
						thinkingLevels={state?.availableThinkingLevels}
						onModelChange={(next) => side?.setModel({ provider: next.provider, id: next.id })}
						onThinkingLevelChange={(level) => side?.setThinkingLevel(level)}
						capabilities={state?.capabilities}
						isBlocked={side === undefined}
						isSending={side?.hasPendingSend() ?? false}
						canStop
						contextUsage={state?.contextUsage}
						sessionStats={state?.stats}
						canCompact={activity === "idle" && state?.capabilities.canCompact === true}
						onCompact={() => side?.compact()}
						showStatusChips={false}
					/>
				</div>
			</div>
		</div>
	);
}
