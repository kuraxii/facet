/**
 * 任务卡上的项目徽标。
 *
 * 项目名只是目录末段，这里给它一个稳定的配色分档与 2 字符缩写：同名的项目在哪台主机上都
 * 长得一样，不同项目靠色相区分。
 */

/** 项目徽标可用的配色分档数量。 */
export const PROJECT_BADGE_TONE_COUNT = 5;

/** 由项目名映射稳定的项目徽标配色分档（`0` 到 `PROJECT_BADGE_TONE_COUNT - 1`）。 */
export function projectBadgeTone(projectName: string): number {
	let hash = 2166136261;
	for (let i = 0; i < projectName.length; i += 1) {
		hash ^= projectName.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	return (hash >>> 0) % PROJECT_BADGE_TONE_COUNT;
}

/** 从目录名或项目名提炼 2 字符缩写徽标（纯大写 ASCII 或首字符）。 */
export function projectMonogram(projectName: string): string {
	const cleaned = projectName.trim();
	if (cleaned.length === 0) {
		return "--";
	}
	const parts = cleaned.split(/[-_.s]+/).filter((p) => p.length > 0);
	if (parts.length >= 2) {
		const first = parts[0]?.[0] ?? "";
		const second = parts[1]?.[0] ?? "";
		return `${first}${second}`.toUpperCase();
	}
	return cleaned.slice(0, 2).toUpperCase();
}
