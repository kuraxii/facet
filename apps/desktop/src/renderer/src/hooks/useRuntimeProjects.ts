/**
 * 读取指定主机运行时里已登记的项目清单。
 *
 * 首次挂载时若运行时还没拉过清单会主动请求一次，之后跟随 store 更新；项目路径未变时
 * 直接沿用旧引用，避免 store 每次通知都让宿主重渲染。
 */
import type { ProjectRecord } from "@facet/protocol";
import { useEffect, useState } from "react";
import type { HostRuntime } from "../host-runtime.ts";

function sameProjects(a: readonly ProjectRecord[], b: readonly ProjectRecord[]): boolean {
	if (a === b) {
		return true;
	}
	if (a.length !== b.length) {
		return false;
	}
	for (let index = 0; index < a.length; index += 1) {
		if (a[index]?.path !== b[index]?.path || a[index]?.name !== b[index]?.name) {
			return false;
		}
	}
	return true;
}

/** 订阅主机运行时的项目清单；未加载时触发一次刷新。 */
export function useRuntimeProjects(runtime: HostRuntime): readonly ProjectRecord[] {
	const client = runtime.client;
	const [projects, setProjects] = useState<readonly ProjectRecord[]>(() => client.store.projectList());

	useEffect(() => {
		const sync = (): void => {
			const next = client.store.projectList();
			setProjects((current) => (sameProjects(current, next) ? current : next));
		};
		sync();
		const unsubscribe = client.store.subscribe(sync);
		if (!client.store.hasLoadedProjects()) {
			void client.refreshProjects().catch(() => undefined);
		}
		return unsubscribe;
	}, [client]);

	return projects;
}
