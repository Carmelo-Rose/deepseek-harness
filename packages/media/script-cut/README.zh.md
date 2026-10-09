---
description: "从一条视频和文案制作本地参考剪辑。已发布剪辑和导入素材在重启后保留。Python 负责计时、剪接和自检，模型通过带时间码的画面选择动作。"
kind: "package-reference"
---
# @deepseek-ai/dsh-script-cut

[English](README.md) | 中文

## 概述

从一条视频和文案制作本地参考剪辑，也可保留原声并剪掉长停顿和重拍。已发布剪辑和导入素材在重启后保留。Python 负责计时、剪接和自检，模型通过带时间码的画面复核。

## 目录

- [使用](#use-this-package)
- [实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与后续工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用

通过 `dsh web --patch` 加载[本地覆盖配置](../../../apps/cli/config/examples/script-cut/cordis.patch.yml)。将 `SCRIPT_CUT_SOURCE_ROOT` 设置为素材目录，安装 Python [依赖](skill/requirements.txt)、FFmpeg 和 FFprobe。`rootDir` 保存任务，`sourceRoots` 限定导入文件。`python`、`scriptsDir`、`timeoutMs`、`graceMs`、`outputBytes`、`maxSourceBytes`、`recentLimit` 和 `motionOnly` 控制执行。每个任务同时只运行一轮计算。渲染、自检或发布失败时保留已发布版本。恢复只切换当前指针，版本编号继续递增。按文案模式发布要求逐句自检图；多句剪辑还要求切点图。按文案剪辑渲染前，`render_cut.py` 会自动对齐和配音差超过 0.4 秒的关键词：在不切动作核心、不超出原片、不多占其他句素材的前提下调整 `src`、相邻 `extend` 和由此产生的倍速，改写候选 `edl.json`，并把改动记为 `selfcheck.json` 的 `align`。对不齐的偏差在其 `sync` 条目里附上卡住的边界和拆句、换备选段选项。`selfcheck.json` 标为 `must` 的关键词偏差（画面和配音差超过 0.7 秒）会阻止发布，直到该句重新渲染，或复核结论里有该句的 `#N 不修：<原因>` 行。

新任务默认 `mode: 'pick'`，必须有文案，并启动建档和计时。`mode: 'trim'` 可不传文案导入素材，也不会启动预处理任务；`probe` 返回说话区间及 `pick`、`trim` 或 `ask` 建议。`trim` 会创建不可变候选，同一版本中的各变体保留原声并记录保留与剪掉的区间。[工具包](../tool-script-cut/README.zh.md) 定义模型调用和画面复核流程。

-----

<a id="understand-the-implementation"></a>
## 实现

<details>
<summary>实现说明</summary>

任务数据由 Host 保存；工具结果保存可重开的任务标识。模型选择与画面复核沿用打包的 skill，计算沿用 Python 脚本。审片界面从持久结果读取媒体和逐句数据。

</details>

-----

<a id="further-exploration"></a>
## 延伸阅读

- [Media](../README.zh.md)
- [Tools](../../../docs/cookbook/adding-a-tool.zh.md)
- [Testing](../../../docs/testing.zh.md)

-----

<a id="model-experience"></a>
## 模型体验

间接通过 `dsh-tool-skill`、`script_cut` 和 `job_output`，展示阶段、选段、自检、缺口和已发布版本。

#### KV Cache 影响

任务状态本身不替换请求前缀；工具结果按正常会话记录追加。

## 已知限制与后续工作

<a id="known-limitations-and-deferred-work"></a>

- 运行时要求本机进程、本地文件、FFmpeg 和 FFprobe。按文案模式使用 Edge TTS，需要联网。粗转写使用 Windows System.Speech；检测到人声但没有转写时，`probe` 建议先询问用户。最近素材可跨本机用户的会话复用，审片和修改仍限定所属会话，中断的计算需要重试。机器检查通过不能替代画面复核。

-----

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护说明</summary>

无。

</details>
