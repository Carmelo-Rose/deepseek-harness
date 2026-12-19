---
description: "已确认的更新说明：最新版本首次打开时的弹窗，以及通用设置里的更新日志。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-release-notes

[English](README.md) | 中文

## 概述

`dsh-client-ui-release-notes` 展示随客户端打包的已确认更新说明。某个浏览器和网关账号首次打开新的已确认版本时，显示文字弹窗或 Web 演示。关闭后会把版本 id 记在 localStorage。通用设置的「版本与更新」中，点击「更新日志」整行可查看所有已确认版本。即使未显示当前版本，这一行也可独立使用。版本 id 是说明文件里写下的日期。不发布运行时不变量配套包。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

Web 包挂载这个插件。之后的发布在说明文件里增加一条已确认记录，id 使用该文件写下的日期，然后发布包含该文件的客户端构建。

### 何时选用

用于 Web 工作台，以及继承该包的组合。

### 最小配置

```yaml
- name: '@deepseek-ai/dsh-client-ui-release-notes'
```

要在 Web 展示演示，请把 Web 组合包中 `web-runtime` 的 `releaseMediaDir` 设为构建目录以外的绝对路径。将审核通过的素材放到该目录的 `<日期>/<功能>/` 下。构建客户端之前，在 [release-demos.ts](src/notes/release-demos.ts) 的数组中加入对应日期。以下示例假设该日期已有确认发布的文字公告。

```ts ignore-check
releaseDemos([{
  date: '2026-12-14', mode: 'card',
  pages: [{
    id: 'product-set', video: 'demo.mp4', poster: 'cover.webp',
    title: { zh: '商品套图', en: 'Product images' },
    summary: { zh: '选择模板并预览效果', en: 'Choose a template and preview the result.' },
    action: { kind: 'open' },
  }],
}])
```

居中弹窗使用 `dialog`。页面按配置顺序展示。演示支持 MP4、WebM 和循环 GIF，封面支持 PNG、JPEG 和 WebP。暂停 GIF 时显示封面。未就绪的演示不加入数组。没有对应演示时沿用文字弹窗，桌面端保持文字界面。关闭演示后整版记为已读，从通用设置回看不改变已读记录。

省略 `action` 会隐藏按钮。商品套图支持 `open`、带 `templateId` 的 `template`，以及带 `templateId`、同目录图片文件名 `imageUrl` 和字符串键值对 `parameters` 的 `example`。示例会创建独立草稿，不自动发送。模板要求见[商品套图入口](../../media/ui-product-pipeline/README.zh.md)。

向所有账号展示的演示页面 id 在 `src/client/audience.ts` 中登记。其他演示按对应功能权限展示。没有映射或商品体验入口的生成页面保持隐藏。演示需要权限时，插件使用浏览器会话向同源的 `__gw/release-features` 请求功能权限。权限缺失或无法读取时隐藏对应卡片。该设置只控制展示，静态媒体地址仍可直接访问。停用插件可停止请求。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节 — 点击展开</summary>

说明文件是 `src/notes/release-notes.json`。每个版本有 `YYYY-MM-DD` 形式的 `id`、`confirmed`、可选的 `headline`（`zh` 和可选 `en`），以及带 `zh` 和可选 `en` 的 `features`、`improvements`、`fixes` 条目。只有 `confirmed: true` 的记录会显示，id 新的在前。最新已确认记录的日期晚于有效的已读日期时，启动弹窗才显示。通过确认按钮、关闭按钮、Escape 或遮罩关闭时，没有网关账号的页面把该 id 写在 `dsh.release-notes.seen.v1` 下，有账号时写在该键加上编码后的 `GET /__gw/whoami` 登录名；较旧日期不会覆盖较新的已读日期。网关账号查询失败时不自动弹窗，也不写浏览器范围的记录；通用设置里顺序为 101 的行仍可打开完整列表。该列表展开最新的已确认版本，文件里有标题时显示标题，并为每条说明标上新功能、改进或修复。更早的版本默认收起，只显示非空分组的条数，点开后才列出当天条目。列表的确认按钮、关闭按钮、Escape 和遮罩会关掉它，且不写入已读 id；只有列表正文滚动。缺英文句子时显示中文。

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [ui-settings-general](../ui-settings-general/README.zh.md) — 通用设置区块，把这一行排在当前版本之后。
- [ui-primitives](../ui-primitives/README.zh.md) — 弹窗使用的模态框。

-----

<a id="model-experience"></a>
## 模型体验

无。更新说明留在浏览器中，不注册面向模型的内容。

#### KV Cache effect

无。这个插件不产生模型请求、工具、提示词或 Session 事件。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

- **浏览器存储** — 已读 id 是一个浏览器和一个网关登录名的 localStorage。另一个浏览器、另一个账号或清空存储后，会再次显示最新的已确认版本。没有网关账号时，共用一个浏览器键。
- **只显示打包的记录** — 客户端显示说明文件里的已确认记录。它不读取部署目录日期，也不从拉取请求生成说明。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

在发布拉取请求里加入下一条已确认记录。它的 id 是说明文件写下的日期。发布包含该文件的客户端构建。条目一旦随客户端构建发布，就不要再修改：新改动新增一条日期更晚的记录。

</details>
