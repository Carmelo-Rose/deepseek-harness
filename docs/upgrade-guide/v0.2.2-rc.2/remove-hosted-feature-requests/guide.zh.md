---
kind: upgrade-guide
description: "托管 Web 不再接受应用内提需求。下次启动前删除该插件条目。"
---

# 移除托管提需求

[English](guide.md) | 中文

## 变更

托管 Web 不再显示侧栏「提需求」，也不再提供 `GET /api/feature-requests/availability` 和 `POST /api/feature-requests/submit`。包 `@deepseek-ai/dsh-client-ui-feature-request` 与插件 id `ui-feature-request` 已删除，其中包括 `enabled`、`repository`、`issueLabel`、`credentialRef`、`titleLimit`、`descriptionLimit`、`timeoutMs`、`rateWindowMs`、`maxSubmissions`、`dedupeMs` 和 `maxRecords`。部署配置若仍写着该插件，加载该条目会失败。

## 迁移

1. 从 `cordis.yml`、patch 和 overlay 中删除每一段 `id: ui-feature-request`，包括正式环境的 `tenant.cordis.patch.yml`。
2. 若没有其他读取方，从进程环境中删除 `GITHUB_FEATURE_REQUEST_TOKEN`。
3. 启动 Web，确认侧栏没有「提需求」按钮。对 `/api/feature-requests/availability` 的请求不再由该插件路由。
