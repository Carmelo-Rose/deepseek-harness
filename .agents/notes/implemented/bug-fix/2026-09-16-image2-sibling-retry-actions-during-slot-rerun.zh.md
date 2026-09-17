# Agent Note: Image2 原位重试期间保留兄弟槽位操作

Status: implemented

[English](2026-09-16-image2-sibling-retry-actions-during-slot-rerun.md) | 中文

## 问题

多槽 Image2 任务已结束后，若至少有一张失败，点某一格的**重试**会在整段原位 `retrySlot` 期间藏掉所有兄弟格的重试/重新生成控件；要等那一格跑完按钮才回来。想接着处理下一张失败的人只能干等，界面也像其它槽位丢了操作。

## 决策

**在 `image2-job` Conversation Node 上折叠粘性 `settledOnce`。** 第一次 `image2/job-end` 后置为 true，之后即便原位重试再发 `image2/job-progress`、把 `ended` 打回 false，该标志仍保持 true。

**按槽画廊操作改由 `settledOnce` 门控，不再用 `status === 'completed'`。** 整批标题栏动作（整批重掷、存模板）仍要求当前 status 已结束，所以首跑进行中与整卡等待时不提供。单槽重试、重新生成与降级在任务至少结束过一次后保持可用，包括某一兄弟槽正在原位重跑时。

## 替代方案

**只禁用正在重跑的那一格，兄弟格仍靠 `status === 'completed'`。** 否决：`retrySlot` 对整 job 发 progress，所有格的 `status` 都会离开 `completed`；没有第二道闩，兄弟格无法继续挂在该标志上。

**每次单槽重试另开一张任务卡。** 降级与重掷讨论里已否决（[错误分类](../feature/2026-09-11-image2-error-classification-and-downgrade.zh.md)、[重掷](../feature/2026-09-14-image2-reroll-saved-templates-and-history.zh.md)）：网格里的洞应由原位补齐。

## 后果

- 某一格原位重跑时，兄弟失败格（及已提交格）仍保留重跑控件。
- 首跑仍等到第一次 `job-end` 才放开单槽操作，避免与厂商自带重试抢跑。
- 原位单槽重试期间，整批标题栏动作仍隐藏。

## 测试

`packages/client/ui-image2/tests/composer.client.spec.tsx` 钉死 progress-after-end 时 `settledOnce` 粘性、首跑不给单槽重试，以及 `status` 为 `running` 且 `settledOnce: true` 时兄弟重试仍可用。
