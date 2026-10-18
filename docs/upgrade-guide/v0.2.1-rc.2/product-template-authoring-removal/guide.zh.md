---
kind: upgrade-guide
description: "移除商品套图自助创建模板及其配置和专用创建接口。"
---
# 商品套图使用已安装模板

[English](guide.md) | 中文

## 变更

移除「创建模板」页面、`templateDrafts`、`createTemplateDraft`、`updateTemplateDraft`、`submitTemplateDraft`、`previewTemplatePage` 和 `resumeTemplateDraft` Remote 方法及 `/api/product-pipeline/template-asset` HTTP 路由。使用自助草稿、素材、样张、审核、上架或回退操作的部署和客户端需要停止调用。同时移除 `./template-authoring` 包导出与 `capabilities().templateAuthoring` 字段。「商品套图」选择器、五项商品参数和正常渲染继续提供。已安装的托管模板及其验收记录仍可读取；现有草稿文件保留，不会删除。

## 迁移

1. 从 `cordis.yml` 和 overlay 的 product-pipeline 配置中移除 `templateDraftsDir`、`templatePreviewPaidLimit`、`templateAssetMaxBytes` 和 `templateReviewerTokenEnv`。如果 `templatesDir` 指向已安装目录，请保留。
2. 移除自定义客户端的模板创建调用、草稿素材请求、`@deepseek-ai/dsh-product-pipeline/template-authoring` 导入及对 `capabilities().templateAuthoring` 的读取。通过「商品套图」选择已安装模板，或在正常商品请求中传入其 `workflowId`。新增模板遵循[仓库模板包流程](../../../../.agents/skills/dsh-add-product-set-template/SKILL.md)。
3. 如需继续使用草稿中的原图或审核记录，请单独保留现有草稿目录。已安装的托管模板目录、manifest、验收记录及 `.managed-active.json` 需一起保留。
4. 重启 Host，确认「商品套图」列出预期的已安装模板、接受五项商品参数，并通过选中模板生成。确认已无被移除的创建入口；不要把直接生图样张当作运行流程验收。
