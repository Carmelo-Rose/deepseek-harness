---
description: "从隔离的 DSH Web 实例录制商品套图操作，剪辑本地审核样片并核对生成结果。"
kind: tutorial
---

# 录制版本公告演示

[English](README.md) | 中文

在仓库根目录运行以下命令。使用已有的 Web 构建、Node.js 24.9 以上、pnpm、Playwright Chromium、中文字体，以及含 libx264、zoompan 和 overlay 的 FFmpeg。录制工具只在制作机运行。首次安装浏览器可运行 `pnpm --dir apps/web exec playwright install chromium`。

## 制作操作样片

```sh
pnpm --dir apps/web run demo:release --date 2026-12-14 --layout dialog
```

每次运行都在 `.local/release-demos/` 下创建独立目录，启动只监听本机随机端口的 `dsh web`，隔离工作区、配置和浏览器会话。默认使用棒球帽模板预览图作为操作示例，选中货号和整套，预览模板，再填入输入框。此模式不发送消息。将日期替换为公告日期，展示方式可选 `card`（默认）或 `dialog`。

## 录制或复用真实结果

实录会向模型和图像服务提交数据并可能产生费用。只在已授权时运行第一条命令。配置可用的商品套图模型和图像服务，向进程提供 `DEEPSEEK_API_KEY`、`COMFYUI_URL`、`TOOLBOX_GATEWAY_URL` 和 `TOOLBOX_TOKEN`。参见[商品套图配置](../../../../examples/web-cordis/product-pipeline.env.example)。原图目录只放获准演示的蓝色棒球帽 JPG、JPEG 或 PNG 文件。使用绝对路径，以下路径为占位符。

```sh
pnpm --dir apps/web run demo:release --date 2026-12-14 --input "/photos/cap" --live --allow-paid
pnpm --dir apps/web run demo:release --date 2026-12-14 --input "/photos/cap" --reuse "/takes/product-set-XXXXXX"
```

实录等待最多 45 分钟，按结果卡任务号读取隔离实例的 JSON 存储。仅接受全部完成且包含三个分支的任务。复用时指定此前实录的制作目录。工具对照原图文件名和 SHA-256、模板文件、货号、生成范围、参数、输入框文本和每份交付文件。缺失、不符或部分成功都会停止，复用路径不会发送请求生成图片。片尾从每类成品各取一张并排展示，复用时标注「预先生成的示例结果」。

## 重剪与审核

```sh
pnpm --dir apps/web run demo:release --recut "/takes/product-set-XXXXXX" --date 2026-12-14 --speed 1.25
```

把 `--recut` 放在首位。重剪从已完成录制的帧和时间线生成另一版，不启动 DSH。速度可选 1、1.25、1.5 或 2，片尾停留保持原速。加速和跳过等待均在画面中注明。

- 制作目录保留 `raw.mp4`、`frames/`、`timeline.json`、`request.json`，有真实结果时还保留 `result.json` 和 `output/`。原片、会话、主机凭据和本地路径只供内部核对，禁止整体上传制作目录。
- 完整成片位于 `review-*/release-media/<日期>/product-set/`，包含静音 MP4 和 JPEG 封面。同级审核目录内的 `announcement.json` 是第一阶段清单的一条草稿，`review.json` 记录时长、模式和校验值。录制中断或剪辑失败的临时文件不能用于发布。付费提交后若中断，先核实原任务再决定是否重录。
- 审核前只在隔离预览中使用。检查字幕、素材来源、敏感信息、循环首尾和小卡片可读性。命令不会修改正式公告、上传文件或批准发布。
