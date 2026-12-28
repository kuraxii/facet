/**
 * 设置页「技能」分节：按主机启停用户与内置技能，默认全部启用。
 */
import type { FacetSettings, SkillInfo } from "@facet/protocol";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LoadingBar } from "../common/LoadingBar.tsx";
import { Switch } from "../common/Switch.tsx";
import { useI18n } from "../i18n/I18nProvider.tsx";
import { SettingsPackagesGroup } from "./SettingsPackagesGroup.tsx";
import type { SettingsDataSource } from "./settings-data-source.ts";
import { SettingsGroup, SettingsRow, StatusNote } from "./settings-layout.tsx";
import { partitionSkills, toggleDisabledSkill } from "./settings-skills-logic.ts";

/** 主机侧技能开关列表参数。 */
export interface SkillsSectionProps {
	/** 正在编辑的那份主机设置 */
	draft: FacetSettings;
	/** 修改草稿并触发自动保存 */
	patch: (change: (current: FacetSettings) => FacetSettings) => void;
	/** 目标主机数据源 */
	data: SettingsDataSource;
}

/** 技能列表与开关控制面板。 */
export function SkillsSection({ draft, patch, data }: SkillsSectionProps): React.JSX.Element {
	const { t } = useI18n();
	const [skills, setSkills] = useState<readonly SkillInfo[] | undefined>(undefined);
	const [error, setError] = useState<string | undefined>(undefined);
	const requestIdRef = useRef(0);

	// 每次拉取递增序号，忽略切换主机或连续重试时过期请求的返回
	const reload = useCallback((): void => {
		const id = ++requestIdRef.current;
		setSkills(undefined);
		setError(undefined);
		data.loadSkills().then(
			(loaded) => {
				if (requestIdRef.current === id) {
					setSkills(loaded);
				}
			},
			(cause: unknown) => {
				if (requestIdRef.current === id) {
					setError(cause instanceof Error ? cause.message : String(cause));
				}
			},
		);
	}, [data]);

	useEffect(() => {
		reload();
		return () => {
			requestIdRef.current += 1;
		};
	}, [reload]);

	const disabledSet = useMemo(() => new Set(draft.skills?.disabled ?? []), [draft.skills?.disabled]);
	const groups = useMemo(() => partitionSkills(skills ?? []), [skills]);

	const handleToggle = (name: string, enabled: boolean): void => {
		patch((current) => ({
			...current,
			skills: {
				disabled: toggleDisabledSkill(current.skills?.disabled ?? [], name, enabled),
			},
		}));
	};

	const renderGroup = (label: string, items: readonly SkillInfo[]): React.JSX.Element => (
		<SettingsGroup label={label}>
			{items.map((skill) => {
				const enabled = !disabledSet.has(skill.name);
				return (
					<SettingsRow key={skill.name} title={skill.name} description={skill.description}>
						<Switch
							checked={enabled}
							onCheckedChange={(checked) => handleToggle(skill.name, checked)}
							aria-label={skill.name}
						/>
					</SettingsRow>
				);
			})}
		</SettingsGroup>
	);

	const skillsContent =
		error !== undefined ? (
			<StatusNote message={t("settings.skillsPage.readFailed", { error })} onRetry={reload} />
		) : skills === undefined ? null : skills.length === 0 ? (
			<SettingsGroup label={t("settings.skillsPage.builtin")}>
				<p className="set-hint">{t("settings.skillsPage.empty")}</p>
			</SettingsGroup>
		) : (
			<>
				{groups.user.length > 0 ? renderGroup(t("settings.skillsPage.user"), groups.user) : null}
				{groups.builtin.length > 0 ? renderGroup(t("settings.skillsPage.builtin"), groups.builtin) : null}
			</>
		);

	return (
		<>
			<LoadingBar active={skills === undefined && error === undefined} />
			<SettingsPackagesGroup data={data} onPackagesMutated={reload} />
			{skillsContent}
		</>
	);
}
