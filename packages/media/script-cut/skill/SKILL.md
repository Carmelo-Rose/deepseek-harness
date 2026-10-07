---
name: script-cut
description: 按文案从一条长原素材里逐句挑出对应动作，裁剪拼接成参考视频（不加字幕/配音/推近等任何画面处理），给后续 AI 生成视频用。当用户给了原素材视频和带货文案，要求按文案挑动作、剪参考视频、文案拼动作、script cut，或要给新素材建场记时使用。也用于修改已有剪辑任务里某几句的选段。
---

# script-cut：按文案挑动作 → 裁剪 → 拼接

一条真人原素材拍了多个动作，文案每一句配一个能演出这句话的动作。原素材建档一次，每条文案量时长、选段、裁剪拼接、自检，再交给用户审片。

脚本负责计时、剪接、自检和审片数据。模型负责写场记、选择动作、确定动作核心和关键词到位时刻，说明画面能证明到哪一步。只做选段、裁剪和拼接，不推近、不调色。临时字幕和配音只用于审片，不进入最终参考剪辑。

## 交付物

| 文件 | 用途 |
|---|---|
| `<任务>/out/参考剪辑_无字幕.mp4` | 交付：原画裁剪拼接，交给下游 AI 生成 |
| `<任务>/out/cut_report.json` | 交付：逐句成片和原素材范围、核心、倍速、支撑度、缺口、动作、理由 |
| `<任务>/edl.json` | 交付：可复现和修改的剪辑表 |
| `<任务>/out/review.html` | 审片：双播放器、逐句回看、候选和自检 |
| `<任务>/out/样片_配音字幕.mp4` | 审片：临时配音、文案字幕和素材时间码 |
| `<任务>/out/selfcheck.md`、`selfcheck.json`、`自检_逐句.jpg`、`自检_切点.jpg` | 自检报告和视觉核对图 |

## 准备

`$SKILL` 指本文件所在目录。独立脚本用 `python $SKILL/scripts/<脚本> ...` 调用。依赖 Python 3.10+、PATH 中的 FFmpeg/FFprobe，以及 `requirements.txt`。torch/torchvision 可选，没有时建档降级为画面运动量切分。Edge TTS 需要联网。

看图用宿主工具（Claude Code 用 Read，DSH 用 read_image）。模型不支持图片输入时停止并明确说明，不能猜动作或把示例答案当作独立判断。Windows 中文输出乱码时设 `PYTHONIOENCODING=utf-8`。

## 选段原则

1. 先明确这句要观众看到什么：痛点、卖点或状态变化，写入 `reason`。
2. 看动作结束画面。例如“帽身加深”对应帽檐落到眉毛，不能选择往上掀帽露出额头的动作。
3. 关键到位贴着关键词。在 `keys` 写关键词和原素材到位秒数；自检计算它与关键词开口的时间差。
4. 动作核心不能截。核心包含起势到到位；优先延长范围、借相邻句时间（`extend`）或拆句，再考虑变速。变速限 0.8–1.25 倍。
5. `action`/`desc` 只写可见的起始姿态、动作和结束姿态。“显脸小”“不勒”等效果不是画面事实；证明不了的写入 `gap`，`support` 如实标为“示意”或“弱”。
6. 只参考商品图里看得到的部位。商品图未展示的内里、背面容易让下游生成模型编错，宁可换段。
7. 带货开场先清楚展示主推商品，再讲痛点对照，最后回到主推。
8. 相邻镜头道具状态接得上。换话题允许跳切，但须写 `jump` 理由；尽量保持手、头朝向和帽檐位置连续。
9. 素材没有动作时不硬凑：选最接近的段，`support` 标“弱”，`gap` 写明缺少的动作。

## DSH 原生工具流程

DSH 挂载 `script_cut` 时使用本流程，优先于独立脚本流程中的人工确认点。聊天和“按文案剪辑”入口使用同一流程，不需要 Shell，不运行任意文件权限修复。

1. `create` 传一条视频的 `sourcePath` 或 `recentTask`、完整 `script`、已确认角色 `statesJson` 和补充要求。只有商品角色等关键信息不明确时补问；正常流程自动完成初稿。
2. 保存返回的 `taskId`、`jobId` 和 `directory`。等待后台完成通知，再读一次 `job_output`。调用 `inspect(taskId=...)` 获取 EDL、句子计时、场记和精确 `catalog` 图像路径；用 read_image 看图。用 `shotlog(taskId=..., shotlog="带时间码的场记")` 保存模型观察。需要细看候选时用 `timeline(taskId=..., start=..., end=...)`，再 read_image 查看返回的 `image`。
3. 按全部选段规则相邻短分句描述同一连贯动作时合并，例如“颧骨高，咬肌大，真的不好看。”合为一句。填写逐句选段，首版 `render(taskId=..., baseVersion=0, beatsJson=逐句数组JSON)`。商品角色可在看图后补齐：首版 render 的 statesJson 可增加已观察的状态名称和说明，不能改已有角色说明。工具为每轮创建独立目录，不改已发布目录。
4. 等待渲染完成，`inspect(taskId=..., version=candidateVersion)` 获取候选文档、`selfcheckJson` 和 `checkImages`。机器通过后必须 read_image 看逐句图和切点图。机器失败或画面不匹配时重新选段、render，最多 3 轮。复核完成后 `publish(taskId=..., version=candidateVersion, review="具体画面复核结果及剩余缺口")`。没有看图不能声称复核完成或发布。
5. 成功后在原生审片面板交付，明确报告素材缺口和未解决问题。只交付无字幕参考剪辑、cut_report.json 和 EDL；下游生成另行发起。
6. 修改消息携带 taskId、baseVersion、beatId。先 view 核对当前版本，inspect(version=baseVersion) 获取 EDL，只修改指定句的选段字段，保留其他句与计时。只传完整 beats 数组（beatsJson），不重抄顶层路径、文案和语音字段。render 时携带三个标识；成功后重新看图复核并 publish。版本冲突时读取最新结果，不套用旧请求。恢复旧版用 restore，停止用 stop；停止后等后台结算再重试。

## 独立脚本流程

### 原素材建档

场记放在 `<素材所在目录>/<文件名>.index/场记.md`。已有场记时复用，但选段仍要看候选大图。运行 `index_source.py <原素材>`，读取 `units.json` 和 `动作目录_N.jpg`。用带时间码的开头、中间、结束三帧，将相邻动作单元合成有意义的短段，按 [场记格式](references/shotlog.md) 写状态、动作、适配文案及素材空缺。一段一般不超过约 4 秒，不同手势分段记录。选到某段后补写核心范围。

独立脚本宿主将场记交给用户，确认道具角色并抽查准确性。DSH 工具流程只在关键信息不清楚时补问。

### 建任务与计时

```bash
python $SKILL/scripts/init_job.py <任务目录> --source <原素材> --script "<文案>" --state 主推帽="米白加大版棒球帽" --state 对照帽="红色普通棒球帽"
python $SKILL/scripts/make_vo.py <任务目录>
```

`--state` 定义道具角色。自动按标点分句；一个连贯动作可以合并短分句，多个独立动作可以拆句并写 `pause_after: 0`。id 从 1 连续编号。改分句、文案或停顿后重跑 make_vo.py。TTS 只用于量时长，给出每句素材截取范围与每字开口时刻。

### 逐句选动作

查场记找候选，状态跟着文案走：“一般帽子”使用对照帽，“再看这顶”完成换帽，后面的卖点句使用主推帽。独立脚本使用胶片条确认候选：

```bash
python $SKILL/scripts/timeline_view.py <原素材> <起秒> <止秒> -n 12 -o <任务目录>/out/看_<句号>.jpg
```

动作速度曲线抬起表示起势，回落表示完成。确定 src 必须完整包住 core，长度落在计时给出的 0.8–1.25 倍区间；配音较长时优先多保留自然停顿。一个镜头配一个完整动作，同一段素材不重复使用。

按 [EDL 字段说明](references/edl.md) 填 src、core、state/state_after、action、support、gap、keys、reason 和 alt。变化写 `A→B`，state_after 为 B。不是“清楚”必须写 gap；卖点句建议写 keys。extend 最多 ±0.8 秒，最后一句不能借时间。reason 不超过 40 字；alt 记录候选或否决理由。只修改 EDL，不手工改产物。

### 剪接、自检与复核

```bash
python $SKILL/scripts/render_cut.py <任务目录>
python $SKILL/scripts/selfcheck.py <任务目录>
python $SKILL/scripts/review.py <任务目录>
```

机器检查字段、文案、素材范围、重复选段、支撑度和缺口、核心完整性、状态连续、关键词对齐、可见动作描述、倍速、逐句接续、时长、黑帧、定格和字幕对齐。有 FAIL 时退出码为 1，最多返工 3 轮。

机器通过后仍须看逐句图和切点图：结束画面能否支撑文案，手和帽檐是否不合理跳变。定格告警可能是真人自然静止，需看图判断。3 轮后仍解决不了的带报告交给用户决定。可选的独立复核只读 EDL、自检报告、两张图和场记，提出问题，不改文件。

### 审片与修改

独立脚本交付 review.html；需本地媒体服务时用 `review.py <任务> --serve`。不能打开页面时交付审片样片。同时说明素材缺口、告警、未解决问题和值得考虑的候选。用户改单句时只改这句再剪接、自检、看图；改文案、分句或停顿时重新计时。

## 参考

- [EDL 字段](references/edl.md)
- [场记格式](references/shotlog.md)
- 自检、reason 和按需看图借鉴 [browser-use/video-use](https://github.com/browser-use/video-use)（MIT）
