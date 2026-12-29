/**
 * 声明式原生插件页的按钮与卡片设置行组件。
 *
 * 所有控件均直接复用 Facet 原语（`Button` / `Input` / `Select` / `Switch`）与 `.set-item` 排版，
 * 不自创控件高度或手写镜像样式。
 */
import type { ModelInfo, PluginViewAction, PluginViewRow, PluginViewRpcCall } from "@facet/protocol";
import { FolderOpen } from "@facet/ui-primitives/icons";
import { type KeyboardEvent, type ReactNode, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Input } from "../common/Input.tsx";
import { Switch } from "../common/Switch.tsx";
import { Select } from "../common/select.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import {
	buildDeclarativeModelOptions,
	modelKeyFromRef,
	modelRefFromKey,
} from "./plugin-declarative-model.ts";
import { PluginIcon } from "./plugin-icon.tsx";
import { THINKING_LEVELS } from "./provider-thinking-levels.ts";

/** 渲染声明式动作按钮。 */
export function PluginViewActionButton({
	action,
	busy,
	onAction,
}: {
	action: PluginViewAction;
	busy: boolean;
	onAction: (action: PluginViewAction) => void;
}): ReactNode {
	return (
		<Button
			variant={action.variant ?? "secondary"}
			size={action.size ?? "sm"}
			disabled={busy || action.disabled === true}
			onClick={() => onAction(action)}
		>
			{action.icon === undefined ? null : <PluginIcon name={action.icon} size={ICON_SIZE.sm} />}
			<span>{action.label}</span>
		</Button>
	);
}

/** 渲染卡片内的单条设置行（严格对齐 `.set-item`）。 */
export function PluginDeclarativeRow({
	row,
	models,
	busy,
	pickFolder,
	onRpc,
	onAction,
}: {
	row: PluginViewRow;
	models: readonly ModelInfo[];
	busy: boolean;
	pickFolder?: () => Promise<string | undefined>;
	onRpc: (call: PluginViewRpcCall, patch?: Record<string, unknown>) => void;
	onAction: (action: PluginViewAction) => void;
}): ReactNode {
	const disabled = busy || row.disabled === true;
	const [draft, setDraft] = useState(row.kind === "text" ? row.value : "");

	useEffect(() => {
		if (row.kind === "text") {
			setDraft(row.value);
		}
	}, [row]);

	const commitText = (): void => {
		if (row.kind !== "text") return;
		const trimmed = draft.trim();
		if (trimmed === row.value) return;
		onRpc(row.rpc, { [row.valueField ?? "value"]: trimmed });
	};

	const onTextKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
		if (event.key === "Enter") {
			event.currentTarget.blur();
		}
	};

	const renderControl = (): ReactNode => {
		switch (row.kind) {
			case "text":
				return (
					<Input
						size="md"
						className="plugin-decl-input"
						value={draft}
						disabled={disabled}
						placeholder={row.placeholder}
						aria-label={row.label}
						onChange={(event) => setDraft(event.target.value)}
						onBlur={commitText}
						onKeyDown={onTextKeyDown}
					/>
				);
			case "select":
				return (
					<Select
						value={row.value}
						options={row.options}
						disabled={disabled}
						ariaLabel={row.label}
						onChange={(value) => onRpc(row.rpc, { [row.valueField ?? "value"]: value })}
					/>
				);
			case "model": {
				const modelOptions = buildDeclarativeModelOptions(models, row.value, row.defaultLabel ?? "—");
				return (
					<Select
						value={modelKeyFromRef(row.value)}
						options={modelOptions}
						disabled={disabled}
						ariaLabel={row.label}
						onChange={(value) => onRpc(row.rpc, { [row.valueField ?? "model"]: modelRefFromKey(value) })}
					/>
				);
			}
			case "thinking": {
				const thinkingOptions = [
					{ value: "", label: row.defaultLabel ?? "—" },
					...THINKING_LEVELS.map((level) => ({ value: level, label: level })),
				];
				return (
					<Select
						value={row.value ?? ""}
						options={thinkingOptions}
						disabled={disabled}
						ariaLabel={row.label}
						onChange={(value) => onRpc(row.rpc, { [row.valueField ?? "thinkingLevel"]: value || null })}
					/>
				);
			}
			case "directory": {
				const displayValue = row.value && row.value.length > 0 ? row.value : (row.placeholder ?? "—");
				return (
					<div className="plugin-decl-dir">
						<span className="plugin-decl-dir-path mono ell" title={displayValue}>
							{displayValue}
						</span>
						{pickFolder === undefined ? null : (
							<Button
								variant="secondary"
								size="sm"
								disabled={disabled}
								onClick={() => {
									void pickFolder().then((picked) => {
										if (picked !== undefined) {
											onRpc(row.rpc, { [row.valueField ?? "cwd"]: picked });
										}
									});
								}}
							>
								<FolderOpen size={ICON_SIZE.sm} />
								<span>{row.buttonLabel ?? "…"}</span>
							</Button>
						)}
					</div>
				);
			}
			case "switch":
				return (
					<Switch
						checked={row.checked}
						disabled={disabled}
						aria-label={row.label}
						onCheckedChange={(checked) => onRpc(row.rpc, { [row.valueField ?? "checked"]: checked })}
					/>
				);
			case "readonly":
				return (
					<div className="plugin-decl-readonly">
						<span
							className={row.mono ? "plugin-decl-readonly-val mono ell" : "plugin-decl-readonly-val ell"}
							title={row.value}
						>
							{row.value}
						</span>
						{row.actions?.map((action) => (
							<PluginViewActionButton key={action.id} action={action} busy={busy} onAction={onAction} />
						))}
					</div>
				);
		}
	};

	return (
		<div className="set-item plugin-decl-row">
			<div className="set-item-text">
				<span className="set-item-title">{row.label}</span>
				{row.description ? <span className="set-item-description">{row.description}</span> : null}
			</div>
			<div className="set-item-control plugin-decl-row-control">{renderControl()}</div>
		</div>
	);
}
