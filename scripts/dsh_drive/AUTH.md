# DSH Google Drive 工具授权

该工具使用桌面 OAuth 和 Drive v3；`authorize(config)` 只在用户显式运行授权命令时打开浏览器。它只请求 `https://www.googleapis.com/auth/drive.file`，不使用服务账号访问个人 Drive，也不请求个人全盘读写权限。Drive 官方把 `drive.file` 定义为应用创建、用户通过 Picker 打开或明确分享给应用的单个文件权限；它不能枚举任意已有 Drive 文件。[Drive scope 说明](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

## 创建 OAuth 客户端

在 Google Cloud 项目中启用 Google Drive API，创建 OAuth 客户端 ID，应用类型选择 **Desktop app**，并下载客户端 JSON 文件。配置外部 OAuth 同意屏幕时，把实际运行工具的 Google 账号加入测试用户。Google OAuth 的外部应用处于 **Testing** 状态时，除基本身份 scope 外签发的刷新令牌通常 7 天后失效；本工具请求 Drive scope，因此可能需要重新运行授权命令。[Google OAuth 刷新令牌规则](https://developers.google.com/identity/protocols/oauth2#expiration)

## 配置

```json
{
  "mode": "backup",
  "drive": {
    "client_secrets_file": "C:/secure/dsh-drive-client.json",
    "token_file": "C:/secure/dsh-drive-token.enc",
    "token_key_env": "DSH_DRIVE_TOKEN_KEY",
    "chunk_size": 8388608,
    "max_retries": 5,
    "timeout": 60
  },
  "archive": { "root_id": "ARCHIVE_FOLDER_ID" }
}
```

顶层 `mode` 默认是 `backup`。此模式只使用归档根目录；首次初始化时可暂时不填 `archive.root_id`，显式调用 `ensure_folder("root", "DSH Archive")`，把返回 ID 写入配置，再创建新的 `Drive(config)` 实例。初始化后和每次归档操作前调用 `validate_roots()`；它只验证归档根目录是 My Drive 根目录下的有效文件夹。若 `drive.file` 下读取特殊 `root` 别名返回 404，客户端用归档文件夹的精确名称查询 My Drive 根，且必须匹配唯一同 ID、同父目录的文件夹；缺名、重复或不匹配都会拒绝。若配置含 `public.root_id`，它不能与归档 ID 相同；归档目录遍历遇到该公共 ID 时会停止。backup 对未知文件 ID 只读取元数据确认其父链属于归档根；公共内容不会被列举、下载、上传或删除。

只有显式设置 `mode` 为 `sync` 才启用公共目录双向同步；此模式要求同时配置 `public.root_id` 和 `archive.root_id`，并在运行同步前调用 `validate_roots()` 确认两个根互不嵌套。

从 `scripts/dsh_drive` 目录运行工具时，可以按此方式显式授权并初始化归档根目录：

```python
import json
from pathlib import Path

from drive import Drive, authorize

config = json.loads(Path("dsh-drive.json").read_text(encoding="utf-8"))
authorize(config)  # 显式打开桌面 OAuth；不会在模块导入时运行
drive = Drive(config)
archive_root_id = drive.ensure_folder("root", "DSH Archive")
```

用 `cryptography` 生成 Fernet 密钥，并把它放进环境变量；不要写进 JSON 配置、源代码或仓库：

```powershell
$driveKey = python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
$env:DSH_DRIVE_TOKEN_KEY = $driveKey
```

把生成值保存到受保护的本机密钥管理位置。授权后，访问令牌和刷新令牌以 Fernet 加密写入 `token_file`；POSIX 系统将文件权限设为仅当前用户可读写。Windows 上也应把凭证目录 ACL 限制给运行账号。两台设备各自执行 OAuth 并使用各自本地密钥；不要复制明文令牌或复用密钥。遗失密钥后，重新授权并用新密钥写入新令牌文件。

授权令牌被撤销、过期、管理员策略改变或 OAuth 客户端失效时，客户端会停止并提示重新授权；它不会自动扩大 scope。`drive.file` 只允许服务看到此 OAuth 应用已知的文件。通过 Drive 网页手工放进目录的文件不会因此自动授权给应用。本工具没有内置 Picker：同一 Google 用户在两台设备上使用同一 OAuth 客户端时，可共享应用创建的归档目录和文件；不同 Google 用户需要通过支持 Google Picker 的应用界面把共享目录授权给该 OAuth 应用，再用 `get_file(folder_id)` 检查可见性，或由开发机代理使用已有授权身份上传。缺少列表项或 `get_file` 返回 404 都不能当作已删除。

## 文件操作范围

- `list_children` 会分页读取所有直接子项，包含回收站项目；分页失败或 Drive 报告 `incompleteSearch` 时抛错，不返回部分清单。[Drive 文件分页](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list)
- 新文件用预生成 ID、上传键和可恢复的分块上传；重复请求可通过同一 ID 或应用属性识别，不会静默覆盖同名对象。成功后会移除本地预生成 ID 状态；重新发布已移入回收站的同名同内容文件会分配新 ID。分块大小必须是 256 KiB 的倍数。[可恢复上传与预生成 ID](https://developers.google.com/workspace/drive/api/guides/manage-uploads)
- `backup` 模式只允许在归档树创建新文件、读取和下载归档文件；它拒绝公共内容操作、trash 和任何带 `file_id` 的上传覆盖。已回收的归档二进制文件可显式下载到新的隔离路径以恢复，不会在 Drive 中解除 trash。`sync` 模式才允许公共目录双向更新；`trash(file_id)` 仍只对公共树中的显式 ID 生效。
- `download` 只处理二进制文件，要求 Drive 提供字节数和 MD5；Google Docs/Sheets 等原生文档需要明确的导出格式，当前接口不会猜测格式。
- Drive API 目前列出的最大单文件上传大小为 5 TB；Google Workspace 用户另受 My Drive 和共享云端硬盘合计每日 750 GB 上传上限约束，账号容量和 Workspace 版本限制也可能更严格。[Drive API 上传与存储限制](https://developers.google.com/workspace/drive/api/guides/quotas)
- OAuth scope 不决定分享权限。此客户端不创建公开链接、不更改权限；在线分发应由单独的明确分享流程控制。Drive API 配额按 Google Cloud 项目和账号实施，超额或限流会返回错误并按配置重试。[Drive API 错误与配额](https://developers.google.com/workspace/drive/api/guides/handle-errors)
