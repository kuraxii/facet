/**
 * 文件树与系统文件往输入区拖放、选文件插入引用的纯逻辑约定。
 *
 * - 内部文件树拖放使用自定义 MIME `FACET_FILE_DRAG_MIME`，传的是项目根相对路径（本地与远程通用）。
 * - 外部文件拖放只把受支持的图片送去图片编码通道；非图片文件在本地会话按真实路径插入引用，
 *   远程会话直接忽略。
 */

/** 文件行拖到输入区时带的 MIME：数据是项目根下的相对路径。 */
export const FACET_FILE_DRAG_MIME = "application/x-facet-file-path";

const SUPPORTED_IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const SUPPORTED_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];

/** 判断一个文件对象是否属于输入区可直接预览并编码的图片格式。 */
export function isSupportedImageFile(file: { readonly type: string; readonly name: string }): boolean {
	const mime = file.type.trim().toLowerCase();
	if (mime.length > 0) {
		return SUPPORTED_IMAGE_MIMES.has(mime);
	}
	const lowerName = file.name.toLowerCase();
	return SUPPORTED_IMAGE_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
}

/** 将一次拖放或粘贴拿到的一批文件拆成「图片」与「普通文件」。 */
export function partitionDroppedFiles<T extends { readonly type: string; readonly name: string }>(
	files: readonly T[],
): { images: T[]; otherFiles: T[] } {
	const images: T[] = [];
	const otherFiles: T[] = [];
	for (const file of files) {
		if (isSupportedImageFile(file)) {
			images.push(file);
		} else {
			otherFiles.push(file);
		}
	}
	return { images, otherFiles };
}

function normalizeSlashes(input: string): string {
	return input.replace(/\\/g, "/");
}

function stripTrailingSlashes(input: string): string {
	if (input === "/" || /^[A-Za-z]:\/$/.test(input)) {
		return input;
	}
	return input.replace(/\/+$/, "");
}

/**
 * 把选定或拖入的本地路径整理成适合输入区引用的形式：
 * 落在当前工作区目录内转为相对路径（便于与 `@文件` 一致并支持右侧文件树打开），否则保留规范化原路径。
 */
export function resolveComposerFilePath(filePath: string, cwd: string | undefined): string {
	const normalizedPath = normalizeSlashes(filePath.trim());
	if (normalizedPath.length === 0 || cwd === undefined || cwd.trim().length === 0) {
		return normalizedPath;
	}
	const normalizedCwd = stripTrailingSlashes(normalizeSlashes(cwd.trim()));
	if (normalizedCwd.length === 0) {
		return normalizedPath;
	}
	const prefix = normalizedCwd.endsWith("/") ? normalizedCwd : `${normalizedCwd}/`;
	// Windows 盘符路径大小写不敏感；POSIX 严格按原样比较
	const isWindows = /^[A-Za-z]:\//.test(normalizedCwd) || /^[A-Za-z]:\//.test(normalizedPath);
	const matches = isWindows
		? normalizedPath.toLowerCase().startsWith(prefix.toLowerCase())
		: normalizedPath.startsWith(prefix);
	if (!matches) {
		return normalizedPath;
	}
	const relative = normalizedPath.slice(prefix.length);
	return relative.length > 0 ? relative : normalizedPath;
}
