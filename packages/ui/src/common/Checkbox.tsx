/**
 * 标准复选框。
 *
 * 统一表单、表格与弹层里的勾选框外观（强调色对齐主题 `--accent-fill`、禁用与聚焦态一致），
 * 业务层不再裸写 `<input type="checkbox" />`。
 */
import type { ChangeEvent, InputHTMLAttributes, ReactNode, Ref } from "react";

/** 复选框的参数。 */
export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
	/** 勾选状态变更回调（直接给出新布尔值） */
	onCheckedChange?: (checked: boolean) => void;
	/** 额外的业务类名 */
	className?: string;
	ref?: Ref<HTMLInputElement>;
}

/** 标准复选框。 */
export function Checkbox({ onCheckedChange, onChange, className, ...rest }: CheckboxProps): ReactNode {
	const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
		onChange?.(event);
		onCheckedChange?.(event.target.checked);
	};
	return (
		<input
			type="checkbox"
			className={className === undefined ? "ui-checkbox" : `ui-checkbox ${className}`}
			onChange={handleChange}
			{...rest}
		/>
	);
}
