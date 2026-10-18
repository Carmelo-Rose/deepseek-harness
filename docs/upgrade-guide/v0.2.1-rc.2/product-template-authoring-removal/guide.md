---
kind: upgrade-guide
description: "Product-set self-service template creation and its configuration and authoring APIs are removed."
---
# Product sets use installed templates

English | [中文](guide.zh.md)

## Change

The **Create template** page, `templateDrafts`, `createTemplateDraft`, `updateTemplateDraft`, `submitTemplateDraft`, `previewTemplatePage` and `resumeTemplateDraft` Remote methods, and `/api/product-pipeline/template-asset` HTTP route are removed. Deployments and clients using self-service draft, asset, preview, review, publication or rollback operations must stop calling them. The `./template-authoring` package export and `capabilities().templateAuthoring` field are also removed. The **Product set** picker, five-field product parameters and normal rendering remain available. Installed managed templates and their acceptance records remain readable; existing draft files are retained without deletion.

## Migration

1. Remove `templateDraftsDir`, `templatePreviewPaidLimit`, `templateAssetMaxBytes` and `templateReviewerTokenEnv` from product-pipeline configuration in `cordis.yml` and overlays. Keep `templatesDir` when it points to the installed catalog.
2. Remove custom clients' template-authoring calls, draft-asset requests, `@deepseek-ai/dsh-product-pipeline/template-authoring` imports and reads of `capabilities().templateAuthoring`. Select an installed template through **Product set** or pass its `workflowId` in the normal product request. New templates follow the [repository bundle workflow](../../../../.agents/skills/dsh-add-product-set-template/SKILL.md).
3. Retain existing draft directories separately if their source images or review records are needed. Keep installed managed bundle directories, manifests, acceptance records and `.managed-active.json` together.
4. Restart the Host and confirm that **Product set** lists the intended installed templates, accepts the five product parameters and generates through the selected template. Confirm that the removed creation entry is absent; do not use a direct image-generation sample as runtime acceptance.
