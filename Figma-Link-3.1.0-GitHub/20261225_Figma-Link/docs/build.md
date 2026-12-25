# 构建、部署与测试

[项目首页](../README.md) · [架构](architecture.md) · [使用指南](user-guide.md) · [设备与数据保护](../SECURITY.md)

默认构建不需要 Apple 账号、Figma 登录、个人安装包或任何设备资料。所有命令从仓库根目录执行。建议使用 Linux x86_64 作为完整构建和集成测试环境。

## 1. 选择验证范围

| 目标 | 需要的软件和条件 | 命令 |
| --- | --- | --- |
| 只验证插件导入 | Node.js 20+ | `node tests/engine31.cjs` |
| 重新生成插件和 Mac 界面 | Python 3.9+、Node.js 20+ | `python3 scripts/build.py --plugin-only` |
| 检查模板与源码是否一致 | 同上，仅检查 | `python3 scripts/build.py --check` |
| 构建客户端和服务 | 另需 Go 1.22+。Go 模块仅依赖标准库 | `python3 scripts/build.py` |
| 跑基础测试 | 另需 Bash | `bash scripts/test.sh` |
| 跑浏览器测试 | 另需 Chrome、Playwright Core 和支持 Go 竞态检测的 C 编译器 | `bash scripts/test.sh --browser` |
| 跑全部集成测试 | 另需 Linux x86_64、OpenSSL、可用的内网 IPv4 及空闲的本机 17453 端口 | `bash scripts/test.sh --full` |

默认已带图标。若修改了 `app/appicon.svg`，可在装有 `gdk-pixbuf-thumbnailer` 的 Linux 主机执行 `node scripts/icon.cjs`，检查 `build/` 里的 `icon-64.png` 和 `FigmaLink.icns` 后将两者更新到 `app/` 并重新构建。

## 2. 从源码构建

```sh
python3 scripts/build.py
python3 -B tests/native-bundle.py
```

本项目在 [scripts/build.py](../scripts/build.py) 中合并管理窗口和插件，检查 JS 语法，使用 Go 交叉编译 Linux 与两个 Darwin 架构，再组装通用 Mac 可执行文件。脚本不下载 Go 工具链或模块。根目录的 `build/` 只存放生成内容。

| 产物 | 用途 |
| --- | --- |
| `plugin/manifest.json`、`plugin/code.js`、`plugin/ui.html` | 开发插件清单与模板。保留稳定插件标识和本机连接占位符。 |
| `bridge/personal/index.html` | 用 Go 嵌入的 Mac 界面。修改 `bridge/personal/ui/` 下的文件后需重新生成。 |
| `build/personal/linux-amd64` | 开发机可执行文件，提供 CLI、MCP 和服务。 |
| `build/personal/darwin-amd64`、`build/personal/darwin-arm64` | 两个单架构可执行文件，用于组合和校验。 |
| `build/personal/Figma Link 3.app` | **无设备配置的校验构建**。直接打开会提示缺少个人版设备配置。 |

`tests/native-bundle.py` 对比通用二进制与两个单架构文件、检查应用版本、图标、插件模板与可执行权限。测试在临时目录内用合成指纹验证 ZIP 路径，退出后清理。校验构建不会因测试而获得可用登记。

## 3. 为原已登记设备构建个人包

仅适用于能取得**原本属于该台 Mac 的配置**、且仍保留该设备身份和开发机登记的维护人员。若原有配置已丢失，请向负责登记的人核实。空模板或旧版 CLI 配对码不能恢复设备身份。

[字段模板](../config/profile.example.json) 仅展示结构。构建时使用仓库外的 JSON 文件，仅包含以下三个字段。

| 字段 | 来源与要求 |
| --- | --- |
| `Addr` | 已登记开发机可达的内网 IPv4 和原端口。端口范围为 1024 至 65535。 |
| `Pin` | 已登记的服务器证书指纹。 |
| `Device` | 已登记的本机证书指纹。 |

两个指纹均为证书 DER 数据的 SHA-256 摘要，采用无填充的 URL 安全 Base64 编码，各 43 个字符。配置中不应加入私钥、OAuth 资料或令牌。脚本只校验结构，实际身份由运行时核对。请把下面两个路径改为本人仓库外的输入与全新输出路径。

```sh
python3 scripts/build.py \
  --profile "$HOME/Private/FigmaLink/profile.json" \
  --output "$HOME/Private/FigmaLink/Figma-Link-Mac-3.1.0.zip"
```

脚本只把登记配置写入指定个人 ZIP，保留工作目录中的校验构建无配置。输出目录须已存在，输出文件不能已存在。不要将个人 ZIP 上传到仓库或作为公开 Release。

在原 Mac 解压该 ZIP，按[使用指南](user-guide.md)更新。应用最低要求 macOS 12。本项目没有 Apple Developer ID 签名或公证流程，如系统限制运行，请按所在环境的软件审核和签名流程处理。助手启动时会检查原账号下的设备身份、安装本机插件并连接服务。

## 4. 在已登记的开发机使用

开发机以原登记用户身份运行。服务使用该用户原有的 `~/.figma-link/` 数据和监听设置。先确认已有服务及工具配置。不要在正在处理任务的环境中直接覆盖可执行文件，切换版本前先保留旧程序和数据备份。

- **已有 MCP 配置**。在原维护流程中将稳定路径上的服务升级到同一版本。单独替换磁盘文件不会使旧进程自动切换版本。按原服务管理方式重启，核对 Mac 连接状态，再重新打开 Codex 会话。
- **已登记但尚未配置 MCP**。将 `build/personal/linux-amd64` 复制到仅本人可写的稳定目录并命名为 `figma-link`，确认该位置在 PATH 中。在该目录对应的程序上执行 `figma-link install`。该命令会将启动路径追加到 `CODEX_HOME/config.toml` 或默认的 `~/.codex/config.toml`。若已有同名不同配置，程序会停止并要求核对。不要将会被清理的构建路径作为常驻路径。
- **启动与检查**。Codex 使用 `figma-link mcp` 通过标准输入输出通信。已有登记时会按需启动后台服务，也可以在没有其他服务实例运行的情况下用 `figma-link serve` 前台运行。服务启动后执行 `figma-link status`，再通过 `figma_status` 确认 Mac 与文件状态。CLI 的 `status` 返回外层 `data`，MCP 工具的文本结果直接包含状态对象。
- **提交示例**。在仓库根目录运行 `figma-link design examples/minimal.json`，或用 `figma-link design - < examples/two-frames.json` 从标准输入提交。默认等待人工确认。见[通信说明](protocol.md)。

个人版沿用原登记关系。不要为排查问题执行旧的 `pair` 或 `revoke` 流程，后者会移除登记相关状态。可选云端读取通过 Mac 助手配置，回调为 `http://127.0.0.1:17454/figma/callback`，申请的范围为 `file_content:read`。本地插件关联无需开启此授权。

## 5. 复现自动化测试

基础测试不需要 npm 依赖，执行模板一致性检查、合成画布回归、Go 静态检查与单元测试。

```sh
bash scripts/test.sh
```

完整测试需额外安装仓库锁定的 Playwright Core，并指定系统已有 Chrome 的路径。请在隔离的 Linux 测试账号或容器中运行。浏览器仅加载本项目测试内容，测试启动参数包含 `--no-sandbox`。

```sh
npm ci --ignore-scripts
export CHROME_BIN=/usr/bin/google-chrome
bash scripts/test.sh --full
```

`--browser` 已包含基础测试、双架构编译、应用结构校验、Go 竞态检查、嵌入窗口消息以及管理界面和插件交互测试。`--full` 再运行 [tests/personal.py](../tests/personal.py)，创建两个临时用户目录和短期模拟身份，在测试机内网地址的随机端口启动临时 TLS 服务，并在本机 17453 端口模拟插件通信。多网卡环境可预先将 `FIGMA_LINK_BIND` 设为本测试机的内网 IPv4。不要将生产凭证、用户目录或真实设计包传给测试。

测试覆盖按文件读取、编辑冲突副本、审批取消与确认、排队签收、手动导入、立即模式、截图回传、断开与重启。模拟画布截图只验证传输。UI 测试用的是浏览器中的窗口替身，无法验证原生 Mac 窗口、真实字体或在线 Figma 权限。

## 6. 真机验收建议

1. 在原登记账号下核对应用版本、菜单、偏好设置和分支记录。确认没有第二个进程占用 17453。
2. 用有编辑权限的测试文件重新关联插件。先读取一个明确节点，核对文件、节点名和截图。
3. 提交双画板示例。先确认待导入期间没有新增节点，再选择空位导入，核对两张画板、可编辑文字、原型连线、画板实图与原稿。
4. 重复提交完全相同的示例。检查任务去重，关闭后重新运行插件，确认需要再次关联。
5. 验收后如需回退，先停止写入并核对待签收任务，保留数据和插件备份，按原维护流程恢复匹配版本。旧版对新任务的兼容性需单独确认。
