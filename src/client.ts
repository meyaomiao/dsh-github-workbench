/**
 * 浏览器端入口:三形态挂载(官方原生栏优先 → better-sidebar 页签 → 独立右侧面板)。
 *
 * 说明:模块级 inject 仅声明 slots(web 平台核心服务,恒存在),用于官方原生
 * 右侧栏座位注册授权。禁止把 betterSidebar 放进模块级 inject——在未安装
 * dsh-better-sidebar 的 DSH 0.1.5+ / 0.2.x 原生宿主上,未提供的模块级依赖
 * 会让 Cordis fiber 永久停在 pending,导致整个插件(含原生栏挂载)无法激活。
 * 原生 sidebarRightTabs/sidebarRight 通过运行时 ctx.inject 等待;旧宿主
 * betterSidebar 通过 try/catch 守护探测;卸载/HMR 经 ctx.effect 级联清理。
 */

import type { ClientCtx } from './types.ts';
import { mountWorkbench } from './mount.ts';

/** Cordis 插件名,loader 诊断使用。 */
const name = 'github-workbench';

/**
 * 模块级仅注入 slots:
 * - slots ⇒ 官方原生右侧栏座位(sidebar.right.pane.tab / .title)注册授权。
 * - betterSidebar 不得写入此处,否则纯原生宿主(无 better-sidebar)永远 pending;
 *   mountWorkbench / absorbHostToken 对其做 try/catch 守护访问(见插件开发门禁 §2.3 策略 3)。
 */
const inject = ['slots'];

/** 客户端插件体。 */
export function apply(ctx: ClientCtx): void {
  ctx.effect(() => mountWorkbench(ctx), 'github-workbench: dual-mode mount');
}

export { inject, name };
