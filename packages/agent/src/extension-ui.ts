/** pi 的交互 API 与可序列化会话状态之间的适配。 */
import { randomUUID } from "node:crypto";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionUIContext, ExtensionUIDialogOptions } from "@earendil-works/pi-coding-agent";
import type {
	ExtensionUiState,
	ExtensionUiWidget,
	NoticeLevel,
	UiFormAnswer,
	UiFormQuestion,
	UiNotice,
	UiPrompt,
	UiResponse,
} from "@facet/protocol";

type PromptInput =
	| { kind: "select"; title: string; options: string[] }
	| { kind: "confirm"; title: string; message: string }
	| { kind: "input"; title: string; placeholder?: string }
	| { kind: "editor"; title: string; prefill?: string }
	| { kind: "form"; title: string; questions: UiFormQuestion[] };

/** 在 pi 的交互 API 上补一个结构化请求入口，供扩展一次提交多道题。 */
export type FacetUiContext = ExtensionUIContext & {
	/** 提交整组题目并等待逐题应答；取消时返回 undefined。 */
	askForm(questions: UiFormQuestion[], opts?: ExtensionUIDialogOptions): Promise<UiFormAnswer[] | undefined>;
};

type PendingPrompt = {
	/** 对外发布的请求。 */
	prompt: UiPrompt;
	/** 消费请求，同时清理 timer 和 AbortSignal listener。 */
	finish(response: UiResponse): void;
};

/** Promise、超时与中止的单一所有者；断线不改变待答请求。 */
export class ExtensionUi {
	/** 交给 bindExtensions 的 RPC 模式实现，另含 askForm。 */
	readonly context: FacetUiContext;
	private readonly pending = new Map<string, PendingPrompt>();
	private editor: ExtensionUiState["editor"];
	private readonly notices: UiNotice[] = [];
	private readonly statuses = new Map<string, string>();
	private readonly widgets = new Map<string, ExtensionUiWidget>();
	private readonly listeners = new Set<(state: ExtensionUiState) => void>();
	private readonly recentNotices = new Map<string, number>();
	private lifecycle: "active" | "cancelled" | "disposed" = "active";
	/** 自动化会话用：交互询问一律立即取消，不挂起等应答。 */
	private readonly denyPrompts: boolean;

	constructor(base: ExtensionUIContext, options: { denyPrompts?: boolean } = {}) {
		this.denyPrompts = options.denyPrompts === true;
		this.context = {
			...base,
			select: async (title, options, opts) => {
				const result = await this.ask({ kind: "select", title, options: [...options] }, opts);
				return result.kind === "select" ? result.value : undefined;
			},
			confirm: async (title, message, opts) => {
				const result = await this.ask({ kind: "confirm", title, message }, opts);
				return result.kind === "confirm" && result.confirmed;
			},
			input: async (title, placeholder, opts) => {
				const result = await this.ask(
					{
						kind: "input",
						title,
						...(placeholder === undefined ? {} : { placeholder: stripVTControlCharacters(placeholder) }),
					},
					opts,
				);
				return result.kind === "input" ? result.value : undefined;
			},
			editor: async (title, prefill) => {
				const result = await this.ask({
					kind: "editor",
					title,
					...(prefill === undefined ? {} : { prefill }),
				});
				return result.kind === "editor" ? result.value : undefined;
			},
			askForm: async (questions, opts) => {
				const result = await this.ask(
					{
						kind: "form",
						title: questions[0]?.title ?? "",
						questions: questions.map((question) => ({
							id: question.id,
							title: stripVTControlCharacters(question.title),
							...(question.header === undefined ? {} : { header: stripVTControlCharacters(question.header) }),
							...(question.body === undefined ? {} : { body: stripVTControlCharacters(question.body) }),
							...(question.multiple === true ? { multiple: true } : {}),
							...(question.allowCustom === true ? { allowCustom: true } : {}),
							choices: question.choices.map((choice) => ({
								label: stripVTControlCharacters(choice.label),
								...(choice.description === undefined
									? {}
									: { description: stripVTControlCharacters(choice.description) }),
								...(choice.preview === undefined
									? {}
									: { preview: stripVTControlCharacters(choice.preview) }),
							})),
						})),
					},
					opts,
				);
				return result.kind === "form" ? result.answers : undefined;
			},
			notify: (message, level = "info") => this.notify(level, stripVTControlCharacters(message)),
			setStatus: (key, text) => this.setStatus(key, text),
			setWidget: (key, content, options) => this.setWidget(key, content, options),
			setEditorText: (text) => this.setEditor(text),
			pasteToEditor: (text) => this.setEditor(text),
		};
	}

	/** 当前操作是否已被停止；新操作 resume 后恢复。 */
	get isCancelled(): boolean {
		return this.lifecycle !== "active";
	}

	/** 快照保留发起顺序与完整预填内容。 */
	snapshot(): ExtensionUiState {
		return {
			prompts: [...this.pending.values()].map((item) => item.prompt),
			...(this.editor === undefined ? {} : { editor: this.editor }),
			notices: [...this.notices],
			...(this.statuses.size === 0 ? {} : { statuses: Object.fromEntries(this.statuses) }),
			...(this.widgets.size === 0
				? {}
				: {
						widgets: [...this.widgets.values()].map((widget) => ({
							...widget,
							lines: [...widget.lines],
						})),
					}),
		};
	}

	/** 监听状态变化，返回退订函数。 */
	subscribe(listener: (state: ExtensionUiState) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	/** 第一份有效应答生效；超时、重复与已取消的请求返回 false。 */
	respond(requestId: string, response: UiResponse): boolean {
		const pending = this.pending.get(requestId);
		if (pending === undefined) return false;
		if (pending.prompt.expiresAt !== undefined && Date.now() >= pending.prompt.expiresAt) {
			pending.finish({ kind: "cancel" });
			return false;
		}
		if (response.kind !== "cancel" && response.kind !== pending.prompt.kind) {
			throw new Error("Response type does not match request type");
		}
		if (
			pending.prompt.kind === "select" &&
			response.kind === "select" &&
			!pending.prompt.options.includes(response.value)
		) {
			throw new Error("Option is not in the request");
		}
		if (pending.prompt.kind === "form" && response.kind === "form") {
			if (response.answers.length !== pending.prompt.questions.length) {
				throw new Error("Answer count does not match request");
			}
			pending.prompt.questions.forEach((question, index) => {
				const answer = response.answers[index];
				if (answer === undefined || answer.id !== question.id) {
					throw new Error("Answers are not in request order");
				}
				if (!question.multiple && answer.selections.length > 1) {
					throw new Error("Single-choice question accepts one option");
				}
				if (answer.custom !== undefined && answer.custom.length > 0) {
					if (question.allowCustom !== true) throw new Error("Request does not allow a custom answer");
					if (!question.multiple && answer.selections.length > 0) {
						throw new Error("Single-choice question cannot submit both an option and a custom answer");
					}
				}
				const labels = question.choices.map((choice) => choice.label);
				if (answer.selections.some((value) => !labels.includes(value))) {
					throw new Error("Option is not in the request");
				}
			});
		}
		pending.finish(response);
		return true;
	}

	/** 取消全部请求；同一操作随后发起的询问也立即返回取消。 */
	cancel(): void {
		if (this.lifecycle === "disposed") return;
		this.lifecycle = "cancelled";
		for (const item of [...this.pending.values()]) item.finish({ kind: "cancel" });
	}

	/** 新操作开始时重新接受交互。 */
	resume(): void {
		if (this.lifecycle !== "disposed") this.lifecycle = "active";
	}

	/** 释放全部等待者与运行内状态，可重复调用。 */
	dispose(): void {
		this.cancel();
		this.lifecycle = "disposed";
		this.editor = undefined;
		this.listeners.clear();
		this.notices.length = 0;
		this.recentNotices.clear();
		this.statuses.clear();
		this.widgets.clear();
	}

	private ask(input: PromptInput, opts?: ExtensionUIDialogOptions): Promise<UiResponse> {
		if (this.denyPrompts) return Promise.resolve({ kind: "cancel" });
		if (this.lifecycle !== "active" || opts?.signal?.aborted) return Promise.resolve({ kind: "cancel" });
		if (this.pending.size >= 64) return Promise.resolve({ kind: "cancel" });
		const timeout = opts?.timeout;
		if (timeout !== undefined && (!Number.isFinite(timeout) || timeout <= 0))
			return Promise.resolve({ kind: "cancel" });
		const requestId = randomUUID();
		const expiresAt = timeout === undefined ? undefined : Date.now() + timeout;
		const prompt: UiPrompt = {
			...input,
			title: stripVTControlCharacters(input.title),
			...(input.kind === "confirm" ? { message: stripVTControlCharacters(input.message) } : {}),
			requestId,
			...(expiresAt === undefined ? {} : { expiresAt }),
		};
		return new Promise((resolve) => {
			let timer: ReturnType<typeof setTimeout> | undefined;
			const onAbort = () => finish({ kind: "cancel" });
			const finish = (response: UiResponse) => {
				if (!this.pending.delete(requestId)) return;
				if (timer !== undefined) clearTimeout(timer);
				opts?.signal?.removeEventListener("abort", onAbort);
				resolve(response);
				this.publish();
			};
			// Node 的 timer 有单次时长上限，较长的超时按同一个截止时刻分段等待。
			const armTimer = () => {
				if (expiresAt === undefined) return;
				const remaining = expiresAt - Date.now();
				if (remaining <= 0) {
					onAbort();
					return;
				}
				timer = setTimeout(armTimer, Math.min(remaining, 2_147_483_647));
			};
			this.pending.set(requestId, { prompt, finish });
			opts?.signal?.addEventListener("abort", onAbort, { once: true });
			armTimer();
			this.publish();
		});
	}

	private setEditor(text: string): void {
		if (this.lifecycle !== "active") return;
		this.editor = { id: randomUUID(), text };
		this.publish();
	}

	private publish(): void {
		const state = this.snapshot();
		for (const listener of this.listeners) listener(state);
	}

	private notify(level: NoticeLevel, message: string): void {
		if (this.lifecycle === "disposed") return;
		const now = Date.now();
		for (const [key, time] of this.recentNotices) {
			if (now - time >= 5000) this.recentNotices.delete(key);
		}
		const key = `${level}:${message}`;
		if (this.recentNotices.has(key) || this.recentNotices.size >= 20) return;
		this.recentNotices.set(key, now);
		const existing = this.notices.findIndex((notice) => notice.level === level && notice.message === message);
		if (existing >= 0) this.notices.splice(existing, 1);
		this.notices.push({ id: randomUUID(), level, message });
		if (this.notices.length > 20) this.notices.shift();
		this.publish();
	}

	private setStatus(key: string, text: string | undefined): void {
		if (this.lifecycle === "disposed") return;
		const normalizedKey = stripVTControlCharacters(key).trim();
		if (normalizedKey.length === 0) return;
		if (text === undefined) {
			if (this.statuses.delete(normalizedKey)) this.publish();
			return;
		}
		const cleanText = stripVTControlCharacters(text).trim();
		if (cleanText.length === 0) {
			if (this.statuses.delete(normalizedKey)) this.publish();
			return;
		}
		if (!this.statuses.has(normalizedKey) && this.statuses.size >= 32) return;
		if (this.statuses.get(normalizedKey) === cleanText) return;
		this.statuses.set(normalizedKey, cleanText);
		this.publish();
	}

	private setWidget(
		key: string,
		content: unknown,
		options?: { placement?: "aboveEditor" | "belowEditor" },
	): void {
		if (this.lifecycle === "disposed") return;
		const normalizedKey = stripVTControlCharacters(key).trim();
		if (normalizedKey.length === 0) return;
		// RPC 模式不承载终端组件，函数工厂小部件忽略并清理同名旧条目
		if (!Array.isArray(content)) {
			if (this.widgets.delete(normalizedKey)) this.publish();
			return;
		}
		const lines = content
			.slice(0, 64)
			.filter((line): line is string => typeof line === "string")
			.map((line) => stripVTControlCharacters(line));
		if (lines.length === 0) {
			if (this.widgets.delete(normalizedKey)) this.publish();
			return;
		}
		if (!this.widgets.has(normalizedKey) && this.widgets.size >= 32) return;
		const placement =
			options?.placement === "belowEditor" || options?.placement === "aboveEditor"
				? options.placement
				: undefined;
		const previous = this.widgets.get(normalizedKey);
		if (
			previous !== undefined &&
			previous.placement === placement &&
			previous.lines.length === lines.length &&
			previous.lines.every((line, index) => line === lines[index])
		) {
			return;
		}
		this.widgets.set(normalizedKey, {
			key: normalizedKey,
			lines,
			...(placement === undefined ? {} : { placement }),
		});
		this.publish();
	}
}
