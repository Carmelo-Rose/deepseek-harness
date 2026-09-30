# Agent Note: Product-pipeline browse folders and flat output layout

Status: implemented

[English](2026-09-29-product-pipeline-browse-folders-and-flat-output.md) | 中文

## Problem

[候选列举](2026-08-26-product-pipeline-agent-tool.zh.md)会遍历 `sourceRoot` 下的所有文件夹，并把每个货号发布到 `detailRoot/<源相对路径>`。部署用的源根目录下平铺着所有品牌与业务文件夹（`型麦-得物-品牌/【原图】-待制作`、`IT-GZO-品牌/【IT-帽子】`、`马克华菲-品牌/【原片-待制作】`），因此选择器打开的是一份混着当次并不处理的其他品牌的平铺列表。

输出侧与审核同事的目录也不匹配。他们的导出根目录是一个共享文件夹，其子项就是货号文件夹（见[部署示例](../../../../examples/web-cordis/product-pipeline.env.example)的 `PRODUCT_DETAIL_ROOT`），所以 `detailRoot/<品牌>/<业务>/<货号>` 会嵌套出一棵没人打开的目录树，到达成品要多展开三层。

货号在不同品牌间会重复，一个货号还带版本（`XM2606011/普通版`、`PD62607026/PD62607026-1`）。因此每个货号需要一个既唯一、又能看清版本的平铺输出名。

## Decision

[内核](2026-08-22-product-pipeline-kernel.zh.md)用两个 Config 字段承载这次改动。`browseFolders`（默认 `[]`）按顺序列出 `sourceRoot` 下的两层「品牌/业务」路径；`outputFolderLayout` 取 `relative`（默认）或 `flat`。`resolveBrowseFolders` 会拒绝不是恰好两段非空、含 `.`、`..`、`\`、`:`，或与已有条目重复的路径，`resolveConfig` 会拒绝在未配置 `browseFolders` 时使用 `flat`；两者都在插件 load 阶段就停止，而不是等到首次 run。

`listCandidates` 在返回候选的同时返回已配置文件夹，并由 `ProductPipelineListCandidatesValue.browseFolders` 传给客户端。配置了文件夹后，请求改为点名其中一个：省略 `browseFolder` 只返回 `browseFolders` 和空候选列表，且不读文件系统；选择未配置的文件夹以 `invalid-request` 拒绝。被选中的文件夹解析到 `sourceRoot` 之内、要求它是目录（缺失或非目录会让这次列举失败）、以相同深度上限遍历，并给每个结果加上文件夹前缀，使 `ProductPipelineCandidate.relativePath` 仍然以 `sourceRoot` 为根；未配置文件夹时，空请求保持原来的整根遍历。

`outputFolderLayout: 'flat'` 会把货号直接发布到 `detailRoot` 下，目录名取自 `flatProductOutputName`：先取该货号在业务文件夹之下路径的第一段，之后每段都以 `-` 追加，除非该段本身已以累积名开头；因此 `XM2606011/普通版` 得到 `XM2606011-普通版`，`PD62607026/PD62607026-1` 保留 `PD62607026-1`。`relative` 继续发布在 `品牌/业务/<源相对路径>`；对已配置的文件夹而言，它就是源相对路径本身。两种布局都用同一套映射计算「已有输出」标记，`flat` 直接读取输出根目录，因此能标注目录已存在的货号。

`run` 与 `startJob` 都经 `resolveRunFolders` 解析文件夹。配置了文件夹时，落在所有已配置文件夹之外的请求，或分段中含 `.`、`..`、`\`、`:` 的请求，都会以 `invalid-request` 拒绝。在 `flat` 下，`run` 还会遍历所有已配置文件夹，找出映射到同一输出名的候选；若另一个源已占用该名字，就在生成前带占用路径拒绝，同时拒绝没有 `原图/` 目录的选择。

面板改为显示这棵树而不是平铺列表：先品牌，再某个品牌的业务文件夹，再该文件夹下的货号。返回键回到上一级，焦点移动到新进入层的第一行，搜索只筛选当前可见层，没有可用货号的业务文件夹显示空状态。chip 与页脚展示的货号会去掉品牌/业务前缀，草稿仍保留 Host 需要的完整源相对路径。浏览器按业务文件夹缓存货号、在本页生命周期内缓存模板目录，面板的刷新按钮重新读取当前目录或模板，操作员离开某个业务文件夹之后才返回的扫描结果会被丢弃。

## Alternatives considered

**只在浏览器里分组，列举仍遍历整个根目录。** 否决：请求仍可以指定 `sourceRoot` 下任意文件夹，而 `flat` 需要每个选择都位于已知业务文件夹之下，才能算出输出名并找出与它竞争的源。

**用路径最后一段作为平铺输出名。** 否决：不同品牌可能持有同一货号，版本标注也必须保留；只用最后一段要么冲突，要么丢掉货号。

**把映射到同一平铺输出目录的两个源合并。** 否决：两者会写进同一棵已发布目录并静默混页，所以 `run` 在生成前就拒绝第二个源。

**改为按品牌拆分导出根目录，各处继续使用相对路径布局。** 否决：审核同事的根目录跨品牌共享、子项就是货号文件夹；要迁就相对目录树，就得为每个品牌配一个输出根并让运营自己维护映射。

**允许 `browseFolders` 任意层数。** 否决：面板的两层由「两段」形式推得——第一段是品牌，第二段是业务文件夹；更深的条目需要面板并未建模的第三层。

## Consequences

`browseFolders` 同时是选择器目录树和可执行的运行范围：加入选择器的文件夹立刻可运行，而它之外的源在所有入口都不可运行。

同一个平铺输出目录可能被多个源选中，因此 `run` 在生成前会遍历所有已配置文件夹来发现冲突。`startJob` 只校验请求，所以经任务启动的名字冲突会表现为失败的 `productPipeline/job-end`，而不是 `invalid-request`。

使用 `flat` 发布要求输出盘挂在 Host 的 Windows 登录会话中。盘不可用时，被选中目录的扫描失败，但品牌与业务导航仍可打开；客户端缓存目录不能替代输出根目录。

`relative` 仍是默认值，因此部署在 overlay 设为 `flat` 之前保持原有已发布目录树。`ProductPipelineListCandidatesValue` 增加了 `browseFolders`，所有 Remote 消费方改为读取目录对象而非裸候选数组。

## Testing

`packages/media/product-pipeline/tests/candidates.spec.ts` 钉住 `flatProductOutputName`，包含已带自身货号前缀的版本。`packages/media/product-pipeline/tests/product-pipeline-remote.spec.ts` 列举已配置文件夹、在两个盘都不可用时仍返回导航目录、只扫描选中的业务文件夹、拒绝未配置的 `browseFolder`、把嵌套版本发布进一个平铺目录、观察其已有输出标记变为 true、拒绝第二个占用同一输出名的源，并把输出盘不可用报告为 `invalid-request`。`packages/media/product-pipeline/tests/product-pipeline.spec.ts` 在 load 阶段拒绝不安全的 `browseFolders` 条目和无文件夹的 `flat`。`packages/media/ui-product-pipeline/tests/product-pipeline.client.spec.tsx` 驱动品牌→业务文件夹→货号、焦点移动、返回控件、逐文件夹空状态、按文件夹与模板缓存及其强制刷新，以及离开目录后才返回的扫描结果；`packages/media/ui-product-pipeline/tests/loader-composition.client.spec.tsx` 经真实 Loader 组合覆盖同一流程。