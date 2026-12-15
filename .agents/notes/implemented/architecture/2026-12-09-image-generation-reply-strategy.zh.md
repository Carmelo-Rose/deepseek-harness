# Agent Note: 按图片生成请求选择异步收取

Status: implemented

[English](2026-12-09-image-generation-reply-strategy.md) | 中文

## Problem

Grsai 渲染 4K 图片时，生成连接可能达到代理读取超时。批量生图会增加可能超时的连接数。调用方保存已接单任务的 ID 后，可以在重启后收取原任务的结果。

## Decision

[图片生成内核](../../../../packages/media/image-generation/README.zh.md) 按生效尺寸和批次选择回复模式。内核在将尺寸转换成厂商所需的像素值之前读取尺寸。Image2 比较出图为每个参考模型发起独立请求，因此会标明各请求属于同一批次。单次请求和部署的显式设置优先。

## Alternatives considered

**始终同步。** 厂商返回任务 ID 前，代理可能关闭连接，导致调用方无法收取原任务的结果。

**始终异步。** 即使能在代理时限内直接取得图片，普通单张也需要单独查询一次。

## Consequences

每个已接单的异步槽位独立轮询，并受收取时限约束。内容审核拒绝会结束收取，并在商品流水线记录终态。接单响应丢失时，调用方无法取得 ID，可能需要人工核查后再提交。
