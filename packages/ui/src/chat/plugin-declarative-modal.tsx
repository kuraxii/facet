/**
 * 声明式原生插件页的表单主体与弹窗组件。
 *
 * 复用 `Modal` + `useModalPresence`（避免首次挂载闪现），支持 `form` 区块与按钮 `openModal`
 * 共用同一套字段渲染逻辑。
 */
import type { ModelInfo, PluginViewAction, PluginViewFormField, PluginViewModalSpec } from "@facet/protocol";
import { FolderOpen } from "@facet/ui-primitives/icons";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Button } from "../common/Button.tsx";
import { Input } from "../common/Input.tsx";
import { Switch } from "../common/Switch.tsx";
import { Select } from "../common/select.tsx";
import { Textarea } from "../common/Textarea.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { Modal, useModalPresence } from "../modal.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import {
	buildDeclarativeModelOptions,
	modelKeyFromRef,
	modelRefFromKey,
} from "./plugin-declarative-model.ts";
import { THINKING_LEVELS } from "./provider-thinking-levels.ts";
import { StatusNote } from "./settings-layout.tsx";

type FormValues = Record<string, unknown>;

function buildInitialValues(fields: readonly PluginViewFormField[]): FormValues {
	const out: FormValues = {};
	for (const field of fields) {
		if (field.kind === "switch") {
			out[field.name] = field.defaultValue === true;
		} else if (field.kind === "model") {
			const val = field.defaultValue;
			out[field.name] = val !== null && typeof val === "object" ? val : null;
		} else {
			out[field.name] = typeof field.defaultValue === "string" ? field.defaultValue : "";
		}
	}
	return out;
}

/** 可复用的声明式表单主体（同时服务于内联 `form` 块与弹窗）。 */
export function PluginDeclarativeFormBody({
	title,
	fields,
	submitLabel,
	models,
	busy,
	error,
	pickFolder,
	cancelAction,
	onCancel,
	onSubmit,
}: {
	title?: string;
	fields: readonly PluginViewFormField[];
	submitLabel: string;
	models: readonly ModelInfo[];
	busy: boolean;
	error?: string;
	pickFolder?: () => Promise<string | undefined>;
	cancelAction?: PluginViewAction;
	onCancel?: () => void;
	onSubmit: (values: FormValues) => Promise<void>;
}): ReactNode {
	const { t } = useI18n();
	const [values, setValues] = useState<FormValues>(() => buildInitialValues(fields));

	useEffect(() => {
		setValues(buildInitialValues(fields));
	}, [fields]);

	const setField = (name: string, value: unknown): void => {
		setValues((prev) => ({ ...prev, [name]: value }));
	};

	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		void onSubmit(values);
	};

	return (
		<form className="plugin-decl-form" onSubmit={handleSubmit}>
			{title === undefined ? null : <h2 className="plugin-dialog-title">{title}</h2>}
			<div className="plugin-decl-form-grid">
				{fields.map((field) => {
					const spanClass = field.columns === 2 ? "plugin-decl-field" : "plugin-decl-field is-full";
					const val = values[field.name];
					if (field.kind === "switch") {
						return (
							<label key={field.name} className={`set-item ${spanClass}`}>
								<span className="set-item-title">{field.label}</span>
								<Switch
									checked={val === true}
									disabled={busy}
									aria-label={field.label}
									onCheckedChange={(checked) => setField(field.name, checked)}
								/>
							</label>
						);
					}
					return (
						<div key={field.name} className={spanClass}>
							<span className="plugin-meta-label">{field.label}</span>
							{field.kind === "textarea" ? (
								<Textarea
									value={typeof val === "string" ? val : ""}
									disabled={busy}
									placeholder={field.placeholder}
									required={field.required}
									onChange={(event) => setField(field.name, event.target.value)}
								/>
							) : field.kind === "select" ? (
								<Select
									value={typeof val === "string" ? val : ""}
									options={field.options ?? []}
									disabled={busy}
									ariaLabel={field.label}
									onChange={(next) => setField(field.name, next)}
								/>
							) : field.kind === "model" ? (
								<Select
									value={modelKeyFromRef(
										val !== null && typeof val === "object"
											? (val as { provider: string; id: string })
											: null,
									)}
									options={buildDeclarativeModelOptions(
										models,
										val !== null && typeof val === "object"
											? (val as { provider: string; id: string })
											: null,
										field.defaultLabel ?? "—",
									)}
									disabled={busy}
									ariaLabel={field.label}
									onChange={(next) => setField(field.name, modelRefFromKey(next))}
								/>
							) : field.kind === "thinking" ? (
								<Select
									value={typeof val === "string" ? val : ""}
									options={[
										{ value: "", label: field.defaultLabel ?? "—" },
										...THINKING_LEVELS.map((level) => ({ value: level, label: level })),
									]}
									disabled={busy}
									ariaLabel={field.label}
									onChange={(next) => setField(field.name, next || null)}
								/>
							) : field.kind === "directory" ? (
								<div className="plugin-source-row">
									<Input
										size="md"
										value={typeof val === "string" ? val : ""}
										disabled={busy}
										placeholder={field.placeholder}
										required={field.required}
										onChange={(event) => setField(field.name, event.target.value)}
									/>
									{pickFolder === undefined ? null : (
										<Button
											type="button"
											variant="secondary"
											size="md"
											disabled={busy}
											onClick={() => {
												void pickFolder().then((picked) => {
													if (picked !== undefined) setField(field.name, picked);
												});
											}}
										>
											<FolderOpen size={ICON_SIZE.md} />
											<span>{t("plugins.pickFolder")}</span>
										</Button>
									)}
								</div>
							) : (
								<Input
									size="md"
									type={field.kind === "password" ? "password" : "text"}
									value={typeof val === "string" ? val : ""}
									disabled={busy}
									placeholder={field.placeholder}
									required={field.required}
									onChange={(event) => setField(field.name, event.target.value)}
								/>
							)}
						</div>
					);
				})}
			</div>
			{error === undefined ? null : <StatusNote message={error} />}
			<div className="plugin-dialog-actions">
				{onCancel === undefined && cancelAction === undefined ? null : (
					<Button type="button" variant="secondary" size="md" disabled={busy} onClick={onCancel}>
						{cancelAction?.label ?? t("common.cancel")}
					</Button>
				)}
				<Button type="submit" variant="primary" size="md" disabled={busy}>
					{submitLabel}
				</Button>
			</div>
		</form>
	);
}

/** 宿主原生声明式表单弹窗（由 `useModalPresence` 门控避免首帧闪现）。 */
export function PluginDeclarativeModal({
	spec,
	models,
	busy,
	error,
	pickFolder,
	onClose,
	onSubmit,
}: {
	spec: PluginViewModalSpec | undefined;
	models: readonly ModelInfo[];
	busy: boolean;
	error?: string;
	pickFolder?: () => Promise<string | undefined>;
	onClose: () => void;
	onSubmit: (values: FormValues) => Promise<void>;
}): ReactNode {
	const open = spec !== undefined;
	const mounted = useModalPresence(open);
	if (!mounted || spec === undefined) return null;
	return (
		<Modal open={open} onClose={onClose} label={spec.title}>
			<div className="plugin-decl-modal-body">
				<PluginDeclarativeFormBody
					title={spec.title}
					fields={spec.fields}
					submitLabel={spec.submitLabel}
					models={models}
					busy={busy}
					error={error}
					pickFolder={pickFolder}
					onCancel={onClose}
					onSubmit={onSubmit}
				/>
			</div>
		</Modal>
	);
}
