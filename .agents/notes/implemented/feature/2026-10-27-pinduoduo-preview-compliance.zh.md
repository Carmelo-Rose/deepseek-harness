# Agent Note: 拼多多商品详情预览进入商品违禁检测

Status: implemented

[English](2026-10-27-pinduoduo-preview-compliance.md) | 中文

## Problem

商品违禁检测已经检查淘宝和天猫链接。商家也会粘贴拼多多商家后台网址。商品详情页右侧的手机预览是一长串图片，「产品参数」标题是买家可见图片的结束位置。左侧表单是商家编辑区，不是买家看到的页面。预览经常打开成登录页。读取表单，或另做一个工具，会检查错误的文字，并把检查表拆开。

## Decision

`product_compliance_check` 仍然负责整批检测。`mms.pinduoduo.com` 链接在打开页面前改写成 `https://mms.pinduoduo.com/goods/goods_detail?goods_id=…`。不会打开编辑商品路径。采集只读取 `decoration_preview` 或 `yangkeduo` iframe，缓慢向下滚动，看到「产品参数」就停止。该标题以上的图片保存后，走现有的视觉识别。参数卡片、标题以下的内容，以及左侧表单，都不是检测输入。这条路径不提交、不编辑、不发布。`requiresLogin` 保持为 false。预览登录页通过点击「预览」旁边的「刷新」恢复。没有预览的商家登录页会使该商品失败。共享 CONNECT 隧道同时允许 `pinduoduo.com`、`yangkeduo.com` 和 `pddpic.com`。淘宝页面路由仍然只用 `taobaoNetworkUrl`。预览图片在单独的页面上下载，该页面使用拼多多准入函数，和淘宝图片下载使用同一道守卫。

## Alternatives considered

**单独做一个「拼多多违禁检测」工具。** 检查表和报告仍在同一个工具上。第二个工具会把判断做两遍。已放弃。

**读取左侧商家表单。** 那些字段不是买家看到的详情，预览正文是图片栈。已放弃。

**另接一套 OCR。** 检测服务已经把图片交给视觉模型。再加一个识别器会把检查表拆开。已放弃。

**放宽 `taobaoNetworkUrl`。** 淘宝页面路由就会接受拼多多域名。隧道使用 `inspectionTunnelUrl`，拼多多页面传入自己的准入函数。已放弃。

**复用淘宝扫码登录窗口。** 拼多多登录用的是商家版 App，这条路径不输入凭据。「刷新」仍无法离开的登录页会使该商品失败。已放弃。

## Consequences

- 这条路径只读取预览，不会写入拼多多。
- 真实登录、滚动，以及三个已允许域名以外的图片地址，仍需在服务机验收。单元测试驱动假预览。
- [共用浏览器](../architecture/2026-10-23-product-compliance-shared-taobao-browser.zh.md) 仍串行导航。`browserAllowFakeIp` 适用于隧道允许的每个域名。
- `yangkeduo.com` 上的买家链接和手机商家后台会被拒绝。
