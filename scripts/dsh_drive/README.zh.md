---
kind: tutorial
description: "以服务机本地数据为准，配置 DSH Google Drive 加密备份、离线队列、状态告警和隔离恢复。"
---

# DSH Google Drive 备份

[English](README.md) | 中文

首期以服务机本地的租户数据和统一存储为准，Google Drive 只保存额外备份。CLI 默认 `mode: backup`，不读取、创建、绑定或同步公开素材根，不修改 media-library 来源，也不删除本地原件或云端历史版本。

## 目录

- [备份范围和本地媒体来源](#backup-scope-and-local-media-sources)
- [服务机配置](#service-machine-configuration)
- [开发机单向备份](#developer-machine-one-way-backup)
- [初始化与密钥](#initialization-and-keys)
- [运行、暂停和状态](#run-pause-and-status)
- [隔离恢复](#isolated-restore)
- [可选的公开素材同步](#optional-public-media-sync)
- [限制](#limitations)

<a id="backup-scope-and-local-media-sources"></a>

## 备份范围和本地媒体来源

服务机本地 `D:/DSH-Data/tenants` 与 `D:/DSH-Storage/data/production` 是指定归档来源。扫描器收录各租户目录中的普通文件和目录，包括根目录文件和历史业务目录；普通附件还原时保留原始文件格式，数据库和敏感清单在 Drive 中加密。首期没有自动清理功能：本地原件和 Drive 版本都会保留。详见[归档范围、加密和版本行为](ARCHIVE.md)。

备份 CLI 不改 DSH 的本地媒体来源。`media-library.sharedRoots` 仍是进程级本地只读来源；仅在获授权的租户进程中保留或配置它，不要把它指向 Drive 挂载目录。未授权租户进程不要配置该条目：

```yaml
- id: media-library
  config:
    sharedRoots:
      - id: public-media
        label: DSH public media
        path: D:/DSH/media-library/public
        defaultRole: general
```

现有统一存储授权继续由 `policy.json` 按账号控制；备份 CLI 不读取或修改这份策略。来源只声明可授权的本地媒体目录，租户条目再按账号授权：

```json
{
  "revision": 1,
  "sources": [
    {"id": "public-media", "kind": "media", "root": "D:/DSH/media-library/public"}
  ],
  "tenants": [
    {"id": "example-principal-a", "sources": ["public-media"], "privateRoots": []}
  ]
}
```

不要把 attachments、sessions 或其他租户私有数据目录列为共享媒体来源。旧部署依赖进程级配置和 ACL；不要仅凭租户名称推断其获准访问范围。

<a id="service-machine-configuration"></a>

## 服务机配置

将 [config.example.json](config.example.json) 复制到本机受保护的运维目录，填写 OAuth 客户端和绝对路径。默认配置没有 `public` 字段。`state_dir`、凭据目录和归档来源必须互相分离，且不能位于 P: 盘或符号链接、junction 下。

服务机归档根 `archive.root_id` 初始留空，由 `init` 在 My Drive 下创建单独的归档文件夹。每台机器使用各自的归档根和 `state_dir`，不要让开发机和服务机同时更新同一个加密清单。

<a id="developer-machine-one-way-backup"></a>

## 开发机单向备份

开发机要备份的私有目录必须逐项加入 `archive.developer_roots`，例如：

```json
"developer_roots": [
  {"name": "design-assets", "path": "C:/Users/example/Pictures/DSH-private-assets"}
]
```

它们只从本机单向备份到该机自己的 `archive.root_id`。私有目录不能放进服务机配置，也不能与租户源、统一存储源、状态目录或 OAuth 凭据目录重叠。不要把 P: 盘或演示目录加入来源。

<a id="initialization-and-keys"></a>

## 初始化与密钥

在服务机或开发机准备好现存的归档来源后，安装依赖并显式运行 `init`：

```powershell
python -m pip install -r scripts/dsh_drive/requirements.txt
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json init
```

`init` 运行桌面 OAuth，并且只创建、验证该机的 `archive.root_id`。它不会要求 `public` 配置，不会创建公开素材根，也不会写本地来源标记。OAuth 只使用 `drive.file`；不同 Google 用户使用共享文件夹时，需要由兼容 Google Picker 的应用先授予该 OAuth 应用访问权。详见[授权和 Drive 权限范围](AUTH.md)。

首次设置时生成一次 32 字节十六进制归档密钥，并将输出保存到受保护的本机密钥管理位置：

```powershell
python -c "import secrets; print(secrets.token_hex(32))"
```

每次运行时从本机密钥管理器将同一个值注入 `DSH_ARCHIVE_KEY`。不要重新生成密钥，也不要把它放进 JSON、命令行参数或仓库。令牌加密使用单独的 `DSH_DRIVE_TOKEN_KEY`；两种密钥均只保存在环境或本地密钥管理器中。

<a id="run-pause-and-status"></a>

## 运行、暂停和状态

`once` 运行一轮归档；`run` 持续扫描并上传队列。断网时本地扫描和队列状态仍会保存，下一轮继续重试。归档失败或 Drive 不可用会保留本地排队项并在状态和告警中显示。服务机本地文件始终是权威原件；CLI 不会对来源执行下架或回收操作。

```powershell
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json once
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json run
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json pause
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json resume
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json status
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json alerts
```

暂停标记持久化到 `state_dir`；服务重启后仍保持暂停，运行 `resume` 后继续。状态与告警只读取本机归档数据库，不联系 Drive。备份、恢复和显式同步共用 `state_dir/drive-ops.lock`，防止并行改写归档清单或文件。

<a id="isolated-restore"></a>

## 隔离恢复

只有显式运行 `restore` 才会从 Drive 下载归档内容。恢复要求新的空目录，必须与租户和统一存储来源、开发机来源、状态及 OAuth 凭据目录分离；它只写入隔离副本，不导入 DSH，也不覆盖服务机原件。

```powershell
New-Item -ItemType Directory -Force D:\DSH-Data\recovery\drive-restore
python -m scripts.dsh_drive.cli --config D:\DSH-Data\ops\drive-config.json restore --destination D:\DSH-Data\recovery\drive-restore
```

如果恢复中断，检查输出目录和 `ARCHIVE-RESTORE-INCOMPLETE.json`，之后使用新的空目录重新恢复。完整恢复语义见[归档说明](ARCHIVE.md#restore)。

<a id="optional-public-media-sync"></a>

## 可选的公开素材同步

公开素材双向同步仍是显式可选模式，必须将顶层 `mode` 改为 `sync` 并单独提供 `public` 配置。未设置 `mode` 时一律按备份模式处理；备份配置若仍包含 `public` 字段会被拒绝。服务机的默认备份样例不会将 Drive 内容同步到 media-library，也不会改变本地素材来源。

<a id="limitations"></a>

## 限制

CLI 依赖 Python 3.11 或更新版本。归档器拒绝 P: 盘、符号链接和 junction，来源与状态目录不能重叠。敏感对象和清单在 Google Drive 中加密，部分普通文件保留原格式；丢失归档密钥后无法完整还原。Drive 备份是本地数据的额外副本，不用于替代服务机本地数据或变更应用中的租户授权。
