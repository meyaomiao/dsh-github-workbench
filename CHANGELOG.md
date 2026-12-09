# Changelog

## 0.3.2

- 文档：在 `README.md` 新增 DeepClub 深云双主题宣传横幅（自动适配 GitHub 明暗主题，静态资源收录于 `docs/assets/`）。

## 0.3.1

- 兼容 DSH `0.2.2-rc.5` 与 `0.2.3-alpha.4`：补齐原生右侧栏 `guide[].id` 必填字段与 `injected.effect` 热重载清理；明确 `dsh.client.inject = ["slots"]` 与跨版本兼容守卫测试。
- 修复 Issues / PR 列表遇到 GitHub Search HTTP 422 时仅展示 `Validation Failed` 的问题：拼接 `errors[]` 明细，并在首屏 Search 422 时自动回退 REST `/issues` 与 `/pulls` 列表分页。Closes #11（#12）。

## 0.3.0

- DSH 0.1.5-rc.1 / 0.1.5-rc.2：页签优先注册官方原生右侧栏；better-sidebar 降为旧宿主回退。
- 官方已有的赞踩、交付文件卡不画。
- README：兼容表与点星引导前置。0.2.x 进入维护态（DSH ≤ 0.1.2-rc.1）。

## 0.2.6

- 收件箱:公开仓新建 Issue / PR + 当前仓与最近仓的新 Actions run;箱内三分栏;点行跳转、返回原仓页、未读角标。删除自动跟随。 Closes #9。

## 0.2.5

- ModuleLoader client id now comes from `package.json` `name`, so the Desktop 2.0.5 client-modules check passes. Closes the host-only 0.2.3 gap.
- Compatible with DeepSeek Harness `0.1.2-rc.1` (also `0.1.1-rc.2` / `0.1.2-alpha.4`). Use `dsh-better-sidebar@0.18.0` on that host.

## 0.2.4

- Compatible with DeepSeek Harness `0.1.2-alpha.4` (also `0.1.1-rc.2`).
- Drop `@deepseek-ai/dsh-client-runtime` from `dsh.client.inject` — that package was removed in DSH 0.1.2-alpha.1. Loader still waits on `dsh-better-sidebar`; Cordis `inject=['betterSidebar']` is unchanged.

## 0.2.3

- Issues/PR 全量列表与加载更多。
