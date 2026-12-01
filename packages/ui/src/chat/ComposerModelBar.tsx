/**
 * 输入区底部工具栏的模型与思考档位选择芯片。
 */
import type { ModelInfo, ThinkingLevel } from "@facet/protocol";
import { Brain } from "lucide-react";
import { type ReactNode, type RefObject, useMemo } from "react";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { HoverTip } from "../tip.tsx";
import { ChevronIcon } from "../transcript/chevron.tsx";

const LEVEL_LABELS: Record<ThinkingLevel, string> = {
	off: "Off",
	minimal: "Minimal",
	low: "Low",
	medium: "Medium",
	high: "High",
	xhigh: "XHigh",
	max: "Max",
};

function modelLabel(model: ModelInfo | undefined, noModel: string): string {
	if (!model) {
		return noModel;
	}
	return model.name.trim().length > 0 ? model.name : model.id;
}

function modelKey(model: { provider: string; id: string }): string {
	return `${model.provider}/${model.id}`;
}

export interface ComposerModelBarProps {
	model: ModelInfo | undefined;
	thinkingLevel: ThinkingLevel | undefined;
	thinkingLevels?: readonly ThinkingLevel[];
	models?: readonly ModelInfo[];
	providerAuth?: Readonly<Record<string, boolean>>;
	onModelChange?: (model: ModelInfo) => void;
	onThinkingLevelChange?: (level: ThinkingLevel) => void;
	openMenu: string | undefined;
	onToggleMenu: (menu: string | undefined) => void;
	modelRef: RefObject<HTMLDivElement | null>;
	levelRef: RefObject<HTMLDivElement | null>;
	tip: HoverTip;
}

export function ComposerModelBar({
	model,
	thinkingLevel,
	thinkingLevels,
	models,
	providerAuth,
	onModelChange,
	onThinkingLevelChange,
	openMenu,
	onToggleMenu,
	modelRef,
	levelRef,
	tip,
}: ComposerModelBarProps): ReactNode {
	const { t } = useI18n();
	const canPickModel = models !== undefined && onModelChange !== undefined;
	const levels =
		thinkingLevels === undefined || thinkingLevels.length === 0 ? (["off"] as const) : thinkingLevels;
	const canPickLevel = onThinkingLevelChange !== undefined;

	const grouped = useMemo(() => {
		const groups = new Map<string, ModelInfo[]>();
		for (const item of models ?? []) {
			const list = groups.get(item.provider);
			if (list === undefined) {
				groups.set(item.provider, [item]);
			} else {
				list.push(item);
			}
		}
		return [...groups.entries()];
	}, [models]);

	return (
		<>
			<div className="chip-wrap" ref={modelRef}>
				<button
					type="button"
					className="chip"
					onClick={() => onToggleMenu(openMenu === "model" ? undefined : "model")}
					disabled={!canPickModel}
					aria-expanded={openMenu === "model"}
					{...tip.handlers(canPickModel ? t("composer.switchModel") : t("composer.currentModel"))}
				>
					{modelLabel(model, t("composer.noModel"))}
					{canPickModel ? <ChevronIcon isOpen={openMenu === "model"} /> : null}
				</button>
				{openMenu === "model" ? (
					// biome-ignore lint/a11y/useSemanticElements: 浮层里是一组按钮，用不到 fieldset 的表单语义
					<div className="chip-pop" role="group" aria-label={t("composer.chooseModel")}>
						{grouped.map(([provider, items]) => (
							<div key={provider} className="chip-pop-group">
								<p className="chip-pop-head">
									<span>{provider}</span>
									{providerAuth?.[provider] === false ? (
										<span className="chip-pop-note">{t("composer.noCredentials")}</span>
									) : null}
								</p>
								{items.map((item) => {
									const usable = providerAuth?.[item.provider] !== false;
									const isCurrent = model !== undefined && modelKey(model) === modelKey(item);
									return (
										<button
											type="button"
											key={modelKey(item)}
											className={isCurrent ? "chip-pop-item is-on" : "chip-pop-item"}
											disabled={!usable}
											onClick={() => {
												onModelChange?.(item);
												onToggleMenu(undefined);
											}}
										>
											<span className="ell">{item.name}</span>
											<span className="chip-pop-meta mono">{item.id}</span>
										</button>
									);
								})}
							</div>
						))}
						{(models ?? []).length === 0 ? <p className="chip-pop-empty">{t("composer.noModels")}</p> : null}
					</div>
				) : null}
			</div>

			<div className="chip-wrap" ref={levelRef}>
				<button
					type="button"
					className="chip"
					onClick={() => onToggleMenu(openMenu === "level" ? undefined : "level")}
					disabled={!canPickLevel}
					aria-expanded={openMenu === "level"}
					{...tip.handlers(canPickLevel ? t("composer.switchThinking") : t("composer.currentThinking"))}
					aria-label={t("composer.thinkingLevel", {
						level: thinkingLevel === undefined ? t("composer.defaultLevel") : LEVEL_LABELS[thinkingLevel],
					})}
				>
					<Brain size={ICON_SIZE.md} />
					{thinkingLevel === undefined ? t("composer.defaultLevel") : LEVEL_LABELS[thinkingLevel]}
					{canPickLevel ? <ChevronIcon isOpen={openMenu === "level"} /> : null}
				</button>
				{openMenu === "level" ? (
					// biome-ignore lint/a11y/useSemanticElements: 浮层里是一组按钮，用不到 fieldset 的表单语义
					<div className="chip-pop" role="group" aria-label={t("composer.chooseThinking")}>
						{levels.map((level) => (
							<button
								type="button"
								key={level}
								className={level === thinkingLevel ? "chip-pop-item is-on" : "chip-pop-item"}
								onClick={() => {
									onThinkingLevelChange?.(level);
									onToggleMenu(undefined);
								}}
							>
								<span>{LEVEL_LABELS[level]}</span>
							</button>
						))}
					</div>
				) : null}
			</div>
		</>
	);
}
