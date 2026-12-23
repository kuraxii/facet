/**
 * 设置页「技能」分节内的扩展与技能包管理分组。
 *
 * 复用 `SettingsGroup` / `SettingsRow`、`Input`、`Button`、`IconButton`、`Badge` 与 `ConfirmDialog`，
 * 支持查看已安装包及资源数量/诊断、安装（npm / git / 本地路径）、更新与卸载。
 */
import type { PackageInfo, PackageListResult } from "@facet/protocol";
import { RefreshCw, Trash2 } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "../common/Badge.tsx";
import { Button } from "../common/Button.tsx";
import { ConfirmDialog } from "../common/ConfirmDialog.tsx";
import { IconButton } from "../common/IconButton.tsx";
import { Input } from "../common/Input.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { ICON_SIZE } from "../styles/visual-contract.ts";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { SettingsGroup, SettingsRow, StatusNote } from "./settings-layout.tsx";

/** 扩展与技能包管理分组参数。 */
export interface SettingsPackagesGroupProps {
	/** 目标主机数据源 */
	data: SettingsDataSource;
	/** 包列表发生安装/更新/卸载后回调，供外层同步刷新技能列表 */
	onPackagesMutated?: () => void;
}

/** 扩展与技能包管理面板。 */
export function SettingsPackagesGroup({
	data,
	onPackagesMutated,
}: SettingsPackagesGroupProps): React.JSX.Element | null {
	const { t } = useI18n();
	const [result, setResult] = useState<PackageListResult | undefined>(undefined);
	const [loadError, setLoadError] = useState<string | undefined>(undefined);
	const [actionError, setActionError] = useState<string | undefined>(undefined);
	const [sourceInput, setSourceInput] = useState("");
	const [busyKey, setBusyKey] = useState<string | undefined>(undefined);
	const [pendingRemove, setPendingRemove] = useState<PackageInfo | undefined>(undefined);
	const requestIdRef = useRef(0);

	const loadPackages = data.loadPackages;

	const reload = useCallback((): void => {
		if (loadPackages === undefined) {
			return;
		}
		const id = ++requestIdRef.current;
		setLoadError(undefined);
		loadPackages().then(
			(loaded) => {
				if (requestIdRef.current === id) {
					setResult(loaded);
				}
			},
			(cause: unknown) => {
				if (requestIdRef.current === id) {
					setLoadError(cause instanceof Error ? cause.message : String(cause));
				}
			},
		);
	}, [loadPackages]);

	useEffect(() => {
		setResult(undefined);
		setActionError(undefined);
		reload();
		return () => {
			requestIdRef.current += 1;
		};
	}, [reload]);

	if (loadPackages === undefined) {
		return null;
	}

	const isBusy = busyKey !== undefined;
	const trimmedSource = sourceInput.trim();

	const handleInstall = async (event: FormEvent): Promise<void> => {
		event.preventDefault();
		if (data.installPackage === undefined || trimmedSource.length === 0 || isBusy) {
			return;
		}
		setBusyKey("install");
		setActionError(undefined);
		try {
			const next = await data.installPackage(trimmedSource);
			setResult(next);
			setSourceInput("");
			onPackagesMutated?.();
		} catch (cause: unknown) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(undefined);
		}
	};

	const handleUpdate = async (source?: string): Promise<void> => {
		if (data.updatePackages === undefined || isBusy) {
			return;
		}
		setBusyKey(source === undefined ? "update-all" : `update:${source}`);
		setActionError(undefined);
		try {
			const next = await data.updatePackages(source);
			setResult(next);
			onPackagesMutated?.();
		} catch (cause: unknown) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(undefined);
		}
	};

	const handleConfirmRemove = async (): Promise<void> => {
		if (data.removePackage === undefined || pendingRemove === undefined || isBusy) {
			return;
		}
		const target = pendingRemove.source;
		setBusyKey(`remove:${target}`);
		setActionError(undefined);
		try {
			const next = await data.removePackage(target);
			setResult(next);
			setPendingRemove(undefined);
			onPackagesMutated?.();
		} catch (cause: unknown) {
			setActionError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusyKey(undefined);
		}
	};

	const packages = result?.packages ?? [];
	const canUpdateAll = data.updatePackages !== undefined && packages.length > 0;

	return (
		<>
			<SettingsGroup
				label={t("settings.skillsPage.packages")}
				action={
					canUpdateAll ? (
						<Button size="sm" variant="ghost" disabled={isBusy} onClick={() => void handleUpdate(undefined)}>
							<RefreshCw size={ICON_SIZE.sm} />
							<span>{t("settings.skillsPage.updateAll")}</span>
						</Button>
					) : undefined
				}
			>
				{data.installPackage === undefined ? null : (
					<form className="set-pkg-install-row" onSubmit={(event) => void handleInstall(event)}>
						<Input
							size="md"
							className="mono"
							value={sourceInput}
							placeholder={t("settings.skillsPage.installPlaceholder")}
							aria-label={t("settings.skillsPage.installPlaceholder")}
							disabled={isBusy}
							onChange={(event) => setSourceInput(event.target.value)}
						/>
						<Button type="submit" size="md" variant="primary" disabled={isBusy || trimmedSource.length === 0}>
							{t("settings.skillsPage.install")}
						</Button>
					</form>
				)}

				{loadError !== undefined ? (
					<StatusNote message={loadError} onRetry={reload} />
				) : result === undefined ? (
					<p className="set-hint set-pkg-empty">{t("settings.loading")}</p>
				) : packages.length === 0 ? (
					<p className="set-hint set-pkg-empty">{t("settings.skillsPage.packagesEmpty")}</p>
				) : (
					packages.map((pkg) => (
						<SettingsRow
							key={pkg.source}
							title={pkg.source}
							description={
								<span className="set-pkg-meta">
									{pkg.extensionCount > 0 ? (
										<Badge shape="tag" variant="neutral">
											{t("settings.skillsPage.extensionCount", { count: pkg.extensionCount })}
										</Badge>
									) : null}
									{pkg.skillCount > 0 ? (
										<Badge shape="tag" variant="neutral">
											{t("settings.skillsPage.skillCount", { count: pkg.skillCount })}
										</Badge>
									) : null}
									{pkg.promptCount > 0 ? (
										<Badge shape="tag" variant="neutral">
											{t("settings.skillsPage.promptCount", { count: pkg.promptCount })}
										</Badge>
									) : null}
									{pkg.themeCount > 0 ? (
										<Badge shape="tag" variant="neutral">
											{t("settings.skillsPage.themeCount", { count: pkg.themeCount })}
										</Badge>
									) : null}
									{pkg.issue === undefined ? null : (
										<Badge shape="tag" variant="err">
											{pkg.issue}
										</Badge>
									)}
								</span>
							}
						>
							<div className="set-pkg-actions">
								{data.updatePackages === undefined ? null : (
									<IconButton
										size="sm"
										aria-label={t("settings.skillsPage.updatePackage", { source: pkg.source })}
										disabled={isBusy}
										onClick={() => void handleUpdate(pkg.source)}
									>
										<RefreshCw size={ICON_SIZE.sm} />
									</IconButton>
								)}
								{data.removePackage === undefined ? null : (
									<IconButton
										size="sm"
										aria-label={t("settings.skillsPage.removePackage", { source: pkg.source })}
										disabled={isBusy}
										onClick={() => {
											setActionError(undefined);
											setPendingRemove(pkg);
										}}
									>
										<Trash2 size={ICON_SIZE.sm} />
									</IconButton>
								)}
							</div>
						</SettingsRow>
					))
				)}
			</SettingsGroup>

			{actionError === undefined || pendingRemove !== undefined ? null : <StatusNote message={actionError} />}

			<ConfirmDialog
				open={pendingRemove !== undefined}
				tone="danger"
				title={t("settings.skillsPage.removeConfirmTitle")}
				description={t("settings.skillsPage.removeConfirmBody", {
					source: pendingRemove?.source ?? "",
				})}
				confirmLabel={t("settings.skillsPage.remove")}
				busy={busyKey?.startsWith("remove:") === true}
				error={actionError}
				onCancel={() => {
					setPendingRemove(undefined);
					setActionError(undefined);
				}}
				onConfirm={() => void handleConfirmRemove()}
			/>
		</>
	);
}
