# Agent Note: 移除托管提需求

Status: implemented

[English](2026-12-10-remove-hosted-feature-requests.md) | 中文

## 问题

托管 Web 的侧栏可以打开表单，用服务端持有的凭据创建 GitHub Issue。这条路径不再属于产品。

## 决策

`@deepseek-ai/dsh-client-ui-feature-request` 不存在。Web 组合包不挂载 `ui-feature-request`。Connection 不再注册 `/api/feature-requests/availability` 或 `/api/feature-requests/submit`。客户端槽位目录没有提需求占用者。发布冒烟在仍能看见「提需求」按钮时失败。2026-10-14 更新日志中的那一句保留为当天公告的记录。部署按[升级说明](../../../../docs/upgrade-guide/v0.2.2-rc.2/remove-hosted-feature-requests/guide.zh.md)删除旧插件 id。

## 考虑过的替代方案

**留下插件并默认关闭。** 包、路由、凭据引用和显式启用配置都会留下来，以后还能再打开。本次要求的是删掉这条路径。

**保留侧栏入口，但不再创建 Issue。** 用户仍会看到一个不能提交的入口。入口和写入路由一起离开。

## 后果

用户在本应用之外提交想法。仍写着 `ui-feature-request` 的 patch 在删除该段之前无法加载该条目。若要恢复应用内提交，需要新的包和新的决定。`packages/bundle/web-app/tests/feature-request-absent.spec.ts` 与 `packages/extensions/cordis-client-runner/tests/feature-request-catalog.client.spec.ts` 会在出货组合或槽位目录重新长出该入口时失败。
