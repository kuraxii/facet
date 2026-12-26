/**
 * 声明式原生插件页的内容区块渲染组件。
 *
 * 将 `PluginViewBlock` 的六类节点（`empty`、`card`、`qr`、`form`、`list`、`markdown`）映射到
 * Facet 既有原语（`.set-card`、`.plugin-empty`、`StatusDot`、`Badge`、`Switch`、`Markdown`）。
 */
import type {
	ModelInfo,
	PluginViewAction,
	PluginViewBlock,
	PluginViewListItem,
	PluginViewRpcCall,
} from "@facet/protocol";
import type { ReactNode } from "react";
import { Badge } from "../common/Badge.tsx";
import { StatusDot } from "../common/StatusDot.tsx";
import { Switch } from "../common/Switch.tsx";
import { Markdown } from "../markdown/Markdown.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import { PluginDeclarativeFormBody } from "./plugin-declarative-modal.tsx";
import { toSafeSvgImageSrc } from "./plugin-declarative-model.ts";
import { PluginDeclarativeRow, PluginViewActionButton } from "./plugin-declarative-rows.tsx";
import { PluginIcon } from "./plugin-icon.tsx";
import { StatusNote } from "./settings-layout.tsx";

function renderListItems(
	items: readonly PluginViewListItem[],
	emptyText: string | undefined,
	busy: boolean,
	onAction: (action: PluginViewAction) => void,
): ReactNode {
	if (items.length === 0) {
		return emptyText ? <div className="plugin-decl-sub-empty">{emptyText}</div> : null;
	}
	return (
		<div className="plugin-decl-list">
			{items.map((item) => (
				<div key={item.id} className="plugin-decl-list-item">
					<div className="plugin-decl-list-main">
						{item.statusTone === undefined ? null : <StatusDot tone={item.statusTone} />}
						<div className="plugin-decl-list-copy">
							<span className={item.mono ? "plugin-decl-list-title mono ell" : "plugin-decl-list-title ell"}>
								{item.title}
							</span>
							{item.subtitle ? <span className="plugin-meta ell">{item.subtitle}</span> : null}
						</div>
						{item.badge ? <Badge>{item.badge}</Badge> : null}
					</div>
					{item.actions && item.actions.length > 0 ? (
						<div className="plugin-decl-list-actions">
							{item.actions.map((action) => (
								<PluginViewActionButton key={action.id} action={action} busy={busy} onAction={onAction} />
							))}
						</div>
					) : null}
				</div>
			))}
		</div>
	);
}

/** 渲染单个声明式内容区块。 */
export function PluginDeclarativeBlockView({
	block,
	models,
	busy,
	pickFolder,
	onRpc,
	onAction,
}: {
	block: PluginViewBlock;
	models: readonly ModelInfo[];
	busy: boolean;
	pickFolder?: () => Promise<string | undefined>;
	onRpc: (call: PluginViewRpcCall, patch?: Record<string, unknown>) => Promise<boolean>;
	onAction: (action: PluginViewAction) => void;
}): ReactNode {
	switch (block.type) {
		case "empty":
			return (
				<div className="plugin-empty">
					<div className="plugin-empty-icon">
						<PluginIcon name={block.icon} size={ICON_SIZE.lg} />
					</div>
					<p className="plugin-hint">{block.message}</p>
					{block.action === undefined ? null : (
						<PluginViewActionButton
							action={{
								...block.action,
								variant: block.action.variant ?? "primary",
								size: block.action.size ?? "md",
							}}
							busy={busy}
							onAction={onAction}
						/>
					)}
				</div>
			);

		case "card":
			return (
				<section className="set-card plugin-decl-card">
					{block.header === undefined ? null : (
						<div className="plugin-decl-card-head">
							<div className="plugin-decl-card-id">
								{block.header.statusTone === undefined ? null : <StatusDot tone={block.header.statusTone} />}
								{block.header.icon === undefined ? null : (
									<div className="plugin-icon-box">
										<PluginIcon name={block.header.icon} size={ICON_SIZE.md} />
									</div>
								)}
								<div className="plugin-decl-card-titles">
									<div className="plugin-card-name ell">{block.header.title}</div>
									{block.header.subtitle ? (
										<div className="plugin-meta mono ell">{block.header.subtitle}</div>
									) : null}
								</div>
							</div>
							<div className="plugin-decl-card-head-actions">
								{block.header.actions?.map((action) => (
									<PluginViewActionButton key={action.id} action={action} busy={busy} onAction={onAction} />
								))}
								{block.header.toggle === undefined ? null : (
									<Switch
										checked={block.header.toggle.checked}
										disabled={busy || block.header.toggle.disabled === true}
										aria-label={block.header.title}
										onCheckedChange={(checked) => {
											const toggle = block.header?.toggle;
											if (toggle !== undefined) {
												void onRpc(toggle.rpc, { [toggle.valueField ?? "enabled"]: checked });
											}
										}}
									/>
								)}
							</div>
						</div>
					)}

					{block.error ? (
						<div className="plugin-decl-card-error">
							<StatusNote message={block.error} />
						</div>
					) : null}

					{block.rows && block.rows.length > 0 ? (
						<div className="plugin-decl-rows">
							{block.rows.map((row) => (
								<PluginDeclarativeRow
									key={row.id}
									row={row}
									models={models}
									busy={busy}
									pickFolder={pickFolder}
									onRpc={(call, patch) => {
										void onRpc(call, patch);
									}}
									onAction={onAction}
								/>
							))}
						</div>
					) : null}

					{block.footer === undefined ? null : (
						<div className="plugin-decl-card-foot">
							<div className="plugin-decl-foot-group">
								{block.footer.leading?.map((action) => (
									<PluginViewActionButton key={action.id} action={action} busy={busy} onAction={onAction} />
								))}
							</div>
							<div className="plugin-decl-foot-group">
								{block.footer.trailing?.map((action) => (
									<PluginViewActionButton key={action.id} action={action} busy={busy} onAction={onAction} />
								))}
							</div>
						</div>
					)}

					{block.subList === undefined ? null : (
						<div className="plugin-decl-sublist">
							{renderListItems(block.subList.items, block.subList.emptyText, busy, onAction)}
						</div>
					)}
				</section>
			);

		case "qr": {
			const safeSrc = toSafeSvgImageSrc(block.qrSvg);
			return (
				<section className="set-card plugin-decl-qr">
					{safeSrc === undefined ? null : (
						<div className="plugin-decl-qr-box">
							<img className="plugin-decl-qr-img" src={safeSrc} alt={block.hint} />
						</div>
					)}
					<p className="plugin-hint">{block.hint}</p>
					{block.actions && block.actions.length > 0 ? (
						<div className="plugin-decl-foot-group">
							{block.actions.map((action) => (
								<PluginViewActionButton key={action.id} action={action} busy={busy} onAction={onAction} />
							))}
						</div>
					) : null}
				</section>
			);
		}

		case "form":
			return (
				<section className="set-card plugin-decl-form-card">
					<PluginDeclarativeFormBody
						title={block.title}
						fields={block.fields}
						submitLabel={block.submitLabel}
						models={models}
						busy={busy}
						pickFolder={pickFolder}
						cancelAction={block.cancelAction}
						onCancel={
							block.cancelAction === undefined
								? undefined
								: () => block.cancelAction && onAction(block.cancelAction)
						}
						onSubmit={async (values) => {
							await onRpc(block.rpc, values);
						}}
					/>
				</section>
			);

		case "list":
			return (
				<section className="set-card plugin-decl-list-card">
					{block.title ? <h3 className="plugin-decl-list-head">{block.title}</h3> : null}
					{renderListItems(block.items, block.emptyText, busy, onAction)}
				</section>
			);

		case "markdown":
			return (
				<div className="plugin-readme">
					<Markdown text={block.content} isStreaming={false} />
				</div>
			);
	}
}
