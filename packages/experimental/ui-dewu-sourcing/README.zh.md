---
description: "Web composer entry for preparing Dewu sourcing requests from mixed 1688 catalog and direct-product URLs."
kind: "package-reference"
---

# @deepseek-ai/dsh-experimental-ui-dewu-sourcing

[English](README.md) | 中文

## 摘要

这个实验性 Web 插件在会话输入框中增加一个**得物筛款** chip。它识别可编辑草稿里的 1688 目录和商品详情链接、概括批次，并在链接前写入本地化筛款指令。请求仍由普通会话路径发送；`@deepseek-ai/dsh-experimental-tool-dewu-sourcing` 负责品类发现、后台 Jobs 与报告。

本包不发布 runtime invariant companion；它只拥有一个可释放的浏览器 slot 注册，不拥有 Host 事件或可变数据关系。只有具备得物筛款工具及其局域网桥接依赖的部署才应组合本包。

## 使用本包

在 Web 客户端中把本包与 `@deepseek-ai/dsh-experimental-tool-dewu-sourcing` 一起挂载。[`examples/web-cordis/product-pipeline.cordis.yml`](../../../examples/web-cordis/product-pipeline.cordis.yml) 示例同时包含两者。

聚焦后的 chip 接受任意多行可编辑文本。host 为 `1688.com` 或其子域的 URL 会被视为目录来源；路径以 `/offer/<数字 id>.html` 结尾的 URL 例外，它会按商品 id 规范化和去重。其他 HTTP URL 保留在草稿中，并在来源菜单里显示为不支持。

目录数量初始为**服务端默认值**，因此 Host 工具的 `defaultLimit` 配置仍是权威值。选择 3、5、10 或 20 只会改写本地化指令行，不会提交消息。

## 模型体验

本包只通过普通用户消息间接影响模型。草稿出现可识别来源后，chip 会前置一条本地化指令，要求模型使用得物筛款流程、应用所选的逐目录数量，并筛选所有商品详情链接。

#### KV Cache 影响

用户发送草稿前没有影响。发送后，指令和 URL 作为普通用户消息进入请求历史。

## 已知限制与延期工作

- chip 只校验和概括 URL，不在浏览器里解析品类。目录含多个品类时，模型调用 `alibaba_catalog` 后统一询问一次。
- 商品详情直链的执行依赖 `ali-bridge` 提供 Host 工具消费的批量详情 URL 命令。
