# Agent Note: Baoluo browser branding

Status: implemented

[English](2026-08-22-baoluo-browser-branding.md) | 中文

## Problem

Web 客户端的通用和官方品牌 slot、浏览器图标及安装清单仍显示原鱼形标记。当前分支已有独立的侧边栏与会话页 slot，而较早的 `trae` 实现并不包含这套结构。

## Decision

`apps/web/public/baoluo-logo.png` 是浏览器可见标识的共享资源。Web 入口文档和清单将它用作浏览器图标及安装图标；默认浏览器标题为 `Baoluo Harness`，配置构建仍可通过 `DSH_CLIENT_TITLE` 覆盖该默认值。

`BrandWordmark`、通用侧边栏回退内容和通用空会话页回退内容都会渲染 Baoluo 标识与名称。官方品牌插件使用同一 PNG 标识及 Baoluo Harness 字标填充现有 slot。首页 Hero 会在设备支持悬停且用户未请求减少动态效果时，为 Baoluo 标识应用原有的悬停摆动动效。已有 slot 名称、请求的标识尺寸和 `BrandWordmark` 的 `includeMark` 选项仍可供部署专用品牌实现使用。

## Alternatives considered

- **直接原样拣选 `trae` 的品牌提交：** 不采用，因为它会与当前分支基于 slot 的品牌组合机制冲突，并覆盖较新的运行时行为。
- **只替换浏览器图标和清单图标：** 不采用，因为侧边栏和空会话页仍会显示原标识。
- **移除品牌 slot 并硬编码新标识：** 不采用，因为部署包使用这些 slot 提供各自的品牌展示。

## Consequences

浏览器外壳、通用回退 UI 和官方构建都会展示相同的 Baoluo 资源。首页 Hero 标识保留简短的悬停反馈，减少动态效果用户不会看到该动效。所有提供客户端的构建都必须在公共根路径保留 `/baoluo-logo.png`。既有部署仍可设置 `DSH_CLIENT_TITLE` 或注册品牌 slot 占位者，无须修改共享默认资源。
