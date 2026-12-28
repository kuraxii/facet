/**
 * 会话悬停详情浮窗的时间格式化纯函数。
 *
 * 与侧栏相对时间分开：浮窗展示具体日期与 24 小时制时刻（同年省略年份，跨年补年份），
 * 方便核对长时间未动的会话最近一次更新时间。
 */

/** 格式化会话最近更新时间；非法时间戳返回空串。 */
export function formatSessionUpdatedAt(timestamp: number, locale: string, now: number = Date.now()): string {
	if (!Number.isFinite(timestamp) || timestamp <= 0) {
		return "";
	}
	const date = new Date(timestamp);
	const current = new Date(now);
	const sameYear = date.getFullYear() === current.getFullYear();
	const options: Intl.DateTimeFormatOptions = sameYear
		? { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }
		: { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false };
	return new Intl.DateTimeFormat(locale, options).format(date);
}
