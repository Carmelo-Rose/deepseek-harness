---
kind: tutorial
description: "为 DSH Web 选择演示、预览候选公告、按具体成片记录审核结论并导出本地素材。"
---

# 审核版本演示

[English](README.md) | 中文

在仓库根目录使用 Node.js 24.9 以上、pnpm 和已有的 Web 构建。审核使用当前检出的插件和本地构建产物。制作机依赖见[录制说明](../../apps/web/scripts/release-demo/README.zh.md)。也可直接让 [DSH 演示审核技能](../../.agents/skills/dsh-demo-review/SKILL.md) 代为操作。

## 选择演示

```sh
pnpm demo:review plan 2026-12-14
pnpm demo:review recommend PROJECT
pnpm demo:review select PROJECT product-set
pnpm demo:review layout PROJECT dialog
```

把 `PROJECT` 替换为首条命令返回的绝对路径。日期之后可以依次传入线上提交、候选提交，默认使用发布记录首条提交和 HEAD。工具不连接线上服务。`evidence.json` 记录提交差异、台账来源、排除项及候选缺失的历史公告。核对目标用户和开放条件后，在 `topics.json` 补充 `access` 证据并完善推荐。只有存在证据且提交属于候选的项目会进入 `recommendations.json`。待写条目可能已经上线。

商品套图操作示例使用如下选题。把提交号替换为对应的完整 SHA，并填写具体可用范围。其他功能使用独立 ID 和 `manual`，按确认的步骤制作后导入。需要真实模型调用时选择 `live` 并标明 `paid: true`，复用选 `reuse`。

```json
{"id":"product-set","commit":"REPLACE_WITH_40_HEX_SHA","title":"Product sets","access":"Web workspaces with product sets enabled","reason":"Prepare three image types together","steps":["Select a product","Preview a template","Fill the composer"],"mode":"draft","paid":false,"entry":"Open product sets","recipe":"product-set","estimate":"14 seconds"}
```

用户确认后在 `select PROJECT` 后按顺序列出全部选中 ID。只改变顺序会保留已有审核。使用 `--none` 全部跳过。布局默认 `card`，可改为 `dialog`。

## 制作并预览

```sh
pnpm demo:review produce PROJECT product-set
pnpm demo:review attach PROJECT product-set TAKE
pnpm demo:review preview PROJECT
```

前两条二选一。自动制作只处理指定的已选商品套图。实录追加 `--input PHOTOS --allow-paid`，复用追加 `--input PHOTOS --reuse PRIOR_RUN`。返工可追加 `--recut PRIOR_RUN --speed 1.25`，不重新生成。路径使用绝对路径。

导入时 `TAKE` 指向一个审核目录。其 `announcement.json` 包含 `date`、`mode` 和一项 `pages`，日期和功能 ID 必须对应当前选择。媒体位于 `release-media/日期/功能ID/`。只读取该页引用的视频、封面和可选示例图。请审核素材来源、播放效果、文案和体验动作。文件头与哈希无法证明内容正确或用户已获授权。

预览命令持续运行，打开终端中的私密登录链接。卡片、弹窗和历史使用同一份冻结样片。审核页的小屏布局可水平滑动。快照内的 `review.json` 按顺序记录 ID 和摘要。在另一个终端记录结论，结束预览按 Ctrl+C。替换文件后重新启动预览。

## 审核与恢复

```sh
pnpm demo:review status PROJECT
pnpm demo:review decide PROJECT product-set approve DIGEST
pnpm demo:review decide PROJECT product-set rework DIGEST "Hold the template longer"
pnpm demo:review decide PROJECT product-set skip DIGEST
pnpm demo:review export PROJECT
```

三条审核命令按用户反馈选一条，`DIGEST` 取自用户实际看到的快照。尚无成片时跳过可用 `none`。每个项目在 `project.json` 保存版本、文件摘要、文案、入口、时间和结论。修改素材或重新导入后需重新预览和审核。状态为 `recording` 时先核对原任务。如果已经完成，用 `attach` 接回成片。确认中断已处理后用 `resume PROJECT ID --resolved "处理说明"` 解锁，不会自动重试。

每次导出都创建新目录，只包含本次获准的媒体和 `release-demos.json`。没有可用项时清单为空数组，沿用文字公告。旧导出是历史快照，后续交付前重新导出。项目、预览目录、原片及机器凭据只保存在本机。工具不上传、不部署，也不修改正式公告。
