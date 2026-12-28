/**
 * 胶囊拨钮开关。
 *
 * 统一全仓所有二态开关（设置页、弹窗与卡片行），自带 `role="switch"`、`aria-checked` 与
 * 统一几何/动效；业务层不再裸写 `<input type="checkbox" role="switch" />`。
 */
import type { ChangeEvent, InputHTMLAttributes, ReactNode, Ref } from "react";

/** 拨钮开关的参数。 */
export interface SwitchProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role"> {
	/** 当前开关状态 */
	checked: boolean;
	/** 开关切换回调（直接给出新布尔值） */
	onCheckedChange?: (checked: boolean) => void;
	/** 额外的业务类名 */
	className?: string;
	ref?: Ref<HTMLInputElement>;
}

/** 胶囊拨钮开关。 */
export function Switch({ checked, onCheckedChange, onChange, className, ...rest }: SwitchProps): ReactNode {
	const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
		onChange?.(event);
		onCheckedChange?.(event.target.checked);
	};
	return (
		<input
			type="checkbox"
			role="switch"
			aria-checked={checked}
			checked={checked}
			className={className === undefined ? "ui-switch" : `ui-switch ${className}`}
			onChange={handleChange}
			{...rest}
		/>
	);
}
