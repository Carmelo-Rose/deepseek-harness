# 检查商品内容

[English](product-compliance.md) | 中文

在对话工具栏打开**商品违禁检测**。当前版本只检查淘宝、天猫商品链接中的内容是否符合检查清单，并把证据保存在结果中。检测不会修改或下架商品。

## 导入批次

弹窗先显示服务机共用的淘宝浏览器是否已登录。未登录时点**扫码登录**，在弹窗里的淘宝登录页扫码，登录成功后点**我已登录**。商品链接每行粘贴一条，账号就绪后再开始检测。素材上传和公司共享盘的界面仍保留在包内，当前不提供入口。

## 查看结果

报告卡片用一句话说明结果：几处要改、几处需确认，或没检测成功的原因。右侧结果页按公司巡查表展示：每个商品先给结论和已检查的部位；“要改”的问题带原图缩略图并框出位置、引用原文和改法；随后每行规则显示要改、需确认、没问题、需对照内部记录或没检查。价格和上架审批需要对照内部记录，无法只凭页面判定。店招和售后评价本版不查。

下载 Excel 可取得商品汇总、问题明细和未检测项；规则编号和图片坐标保留在 Excel 与审计记录中。**追问这个商品**会准备对话问题，不覆盖已有草稿；追问读取保存的结果，不重复检测。商品没检测成功时显示原因和**重试**。

淘宝在检测中途要求验证时，打开结果页点**扫码登录**；已完成的商品不受影响，登录后自动继续。该 Host 上的租户共用同一个淘宝账号和浏览器，除非确有需要，不要退出账号。

## 启用插件

可选 [Web 覆盖层](../../../apps/cli/config/examples/product-compliance.cordis.yml)同时挂载服务、工具和界面。通过应用的正常凭据服务设置检测模型凭据；`PRODUCT_COMPLIANCE_VISION_BASE_URL`、`PRODUCT_COMPLIANCE_VISION_MODEL` 和 `PRODUCT_COMPLIANCE_VISION_KEY_ENV` 可指定其他已配置的模型。凭据引用必须与所选模型地址匹配；复用商品角度的模型地址不会自动选择它的凭据。示例在 DeepSeek 端点上关闭模型思考，避免答复预算在返回内容前耗尽。

`PRODUCT_COMPLIANCE_P_ROOT` 和 `PRODUCT_COMPLIANCE_Z_ROOT` 可覆盖公司来源目录。将 `PRODUCT_COMPLIANCE_BROWSER_CDP_URL` 指向各租户共用、以远程调试启动的已登录 Chrome 的 DevTools 地址。未配置时，覆盖层默认在 `DSH_HOME` 下使用私有浏览器目录，`PRODUCT_COMPLIANCE_BROWSER_DIR` 可指定发布目录之外、该租户专用的其他绝对目录。仅当 Host 的 TUN 代理为允许的淘宝域名返回 fake-ip 地址时，才设置 `PRODUCT_COMPLIANCE_ALLOW_FAKE_IP=1`；也可通过逗号分隔的 `PRODUCT_COMPLIANCE_DNS_SERVERS` 指定 DNS 服务器 IP，公网地址校验仍然生效。Host 需要安装 Chrome 或配置的 Chromium 通道。真实淘宝及共享盘需要在目标公司部署验收。
