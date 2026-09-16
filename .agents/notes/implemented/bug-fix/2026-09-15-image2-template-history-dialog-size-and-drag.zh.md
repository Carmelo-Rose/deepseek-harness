# Agent Note: Image2 灵感模板与生图历史弹窗：卡片宽度、删除与 Windows 拖拽

Status: implemented

[English](2026-09-15-image2-template-history-dialog-size-and-drag.md) | 中文

## 问题

灵感模板管理弹窗和生图历史弹窗读起来是一条窄栏。每行操作——包括退役已存模板的垃圾桶——落在卡片右缘之外并被裁掉。拖动卡片重排轨道在 macOS Chrome 上可用，在 Windows Chrome 上失败，而服务机部署用的正是后者。

这是[已存模板与历史弹窗](../feature/2026-09-14-image2-reroll-saved-templates-and-history.zh.md)的呈现问题；不改 Host 存储。

## 决定

**定宽的是 Modal 卡片本身。** `Modal` 的对话框是 `min(380px, 100%)`，且 `overflow: hidden`。给内层区域设更宽的 `contentClassName` 撑不开这张卡片，因此管理弹窗和历史弹窗把 `className` 加在卡片上（`720px` / `880px`，受视口限制）并在内部滚动。已存模板行保留两步删除；内置模板仍是代码，没有删除控件。

**拖动中的 id 放在 ref 里，轨道卡片不是 `<button>`。** `onDragOver` 必须 `preventDefault`，否则浏览器拒绝 drop。原生 `dragover` 可能在 React 提交 `onDragStart` 的 state 更新之前就触发，因此进行中的 id 放在 ref。Windows 上的 Chromium 给 `<button>` 设 `-webkit-user-drag: none`，所以轨道卡片是带 `-webkit-user-drag: element` 的 `role="button"` div。行内操作（`使用`、重命名、删除）取消 `dragstart`，以保留自己的点击。缩略图 `draggable={false}`，避免图片先开始一次 URL 拖拽而不是卡片拖拽。某些浏览器在拖拽结束后仍会打出的 click 被忽略一个回合，因此重排一张卡片不会顺便应用它。

聚焦卡片上的 `Alt` 加方向键仍是非指针的排序方式。

## 备选方案

**继续只给 `contentClassName` 设宽度，并拿掉 `Modal` 的 `overflow: hidden`。** 其他 Modal 就会画到卡片外面。380px 默认是原语的常规尺寸；Image2 是例外，必须自己给卡片命名宽度。

**用指针事件重排，而不是 HTML5 拖拽。** 它能彻底避开 Windows 上 `<button>` 和 `dragover` 的坑，若仍有引擎拒绝 HTML5 拖拽，下一步就是它。在现有拖拽载荷、键盘孪生和测试能靠「不要用 button 当拖拽源」跑通的前提下，它输了。

**进行中的 id 只放在 `dataTransfer` 里。** Chromium 在 `dragover` 期间让 `getData` 为空，因此 `preventDefault` 不能靠载荷来判断。ref 才是 `dragover` 实际读得到的东西。

**给内置模板也做删除控件。** 隐藏一张随构建发布的卡片需要一份 Host 今天并不存储的 durable 隐藏 id 列表。把它从 `setTemplateOrder` 里拿掉，`image2TemplateCards` 会把它送回队尾。那是域的改动，不是按钮被裁掉的缺陷。

## 影响

- Windows Chrome 可以像 macOS Chrome 已经能做到的那样重排轨道和管理列表。
- 已存模板的删除控件在管理弹窗里可见，因为它不再被 380px 卡片裁掉。
- 内置模板仍然不能退役；只有自己存的可以。
- 从 `使用` / 重命名 / 删除开始的拖拽不会写入新的排序。

## 测试

`packages/client/ui-image2/tests/templates-dialog.client.spec.tsx` 覆盖应用、Enter/Space、拖拽残留 click 抑制、从行内操作开始的 dragstart，以及管理列表排序。
