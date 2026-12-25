<p align="center"><img src="app/icon-64.png" width="64" alt="Figma Link"></p>

# Figma Link

让远程开发机上的 Codex 读取 Figma 文件、检查画板，并把设计稿交给你在 Mac 上预览和导入。一个插件就能处理多份设计稿。每个文件或分支独立关联，导入时可以指定页面、分区和位置。

**个人版 3.1.0（310）** · Figma 插件 3.1.0 · macOS 12+ · Apple 芯片与 Intel · Linux 开发机

[使用指南](docs/user-guide.md) · [构建与测试](docs/build.md) · [设计包格式](docs/design-format.md) · [架构](docs/architecture.md) · [MCP 与通信](docs/protocol.md) · [更新记录](CHANGELOG.md)

> **使用前请先确认设备登记。** 本仓库保留个人版的设备校验。任何人都能编译源码、运行模拟导入。连接实际开发机需要已登记的 Mac、原系统账号和匹配的设备配置。仓库只提供[空白模板](config/profile.example.json)，不提供个人安装包，也没有新增首次配对流程。

![任务中心中预览待导入的双画板设计](docs/images/tasks.png)

*任务中心界面使用模拟数据。这里显示的是设计包预览，写入后的画板实图由 Figma 返回。*

## 从哪里开始

| 你想做什么 | 操作 |
| --- | --- |
| 已有登记设备，更新应用或关联文件 | 按[使用指南](docs/user-guide.md)更新助手，在「连接管理 → 连接插件 → 定位插件」找到本机清单。 |
| 还没有登记设备，先验证导入逻辑 | 在项目根目录运行下方离线测试，查看[最小画板](examples/minimal.json)与[双画板跳转](examples/two-frames.json)。 |
| 维护客户端或服务端 | 按[构建说明](docs/build.md)生成插件、双架构 Mac 应用与 Linux 可执行文件。 |
| 用已有工具生成可编辑设计稿 | 阅读[设计包规范](docs/design-format.md)，将 JSON 传给 `figma_design` 或开发机的 `design` 命令。 |

### 只用 Node.js 验证一次导入

使用 Node.js 20 或更高版本，在仓库根目录执行。无需安装 npm 依赖、启动 Figma 或提供设备资料。

```sh
node tests/engine31.cjs
```

测试在内存中执行仓库附带的 [3.1 插件代码](plugin/code.js)。它会导入两个示例，核对画板间跳转，并检查重复提交、部分结果丢失、位置冲突、原稿保护与中断回滚。测试不会接触你的 Figma 文件。

### 在已登记的环境导入第一份设计稿

1. 打开 Mac 上的 Figma Link 3，在「偏好设置」确认应用和插件版本。
2. 在目标文件中运行开发插件并确认关联。首次导入插件时，在 Figma 桌面版选择 **Plugins → Development → Import plugin from manifest…**，选择助手生成的 `~/Library/Application Support/Figma Link/Plugin3/manifest.json`。仓库中的 [plugin/](plugin/) 保留连接占位符，仅供构建和测试。
3. 在已接入的 Codex 会话中说明「生成两张可编辑画板，放到 Figma Link 待导入」。也可以在已有登记和服务的 Linux 开发机从仓库根目录提交示例。

```sh
# 使用本仓库构建的 Linux amd64 程序
./build/personal/linux-amd64 status
./build/personal/linux-amd64 design examples/two-frames.json
```

4. 在「任务中心 → 待导入」选择文件、分支、页面和放置位置，点「确认导入」。示例包含两张画板和一条原型连线，未附预览图。完成后用「定位画板」检查结果。
5. 相同内容重复提交时沿用 `requestId`，需要创建新版本时更换编号。排队后仍需检查任务结果。若只有截图失败，使用「重新取图」。

## 3.1 能做什么

- **管理文件和分支**。粘贴文件或画板链接，维护分组、别名与收藏。可选的 Figma 云端读取授权支持发现分支，写入由目标文件中已关联的插件执行。
- **读取和修改已有内容**。按明确的文件和节点读取布局、组件、字体或截图。编辑时校验读取版本，覆盖和删除需要在 Mac 确认。
- **导入可编辑设计稿**。支持原生图层、自动布局、组件与实例、图片、SVG 和原型连线。默认先进入待导入。立即导入需要指定目标且会话在线，条件失效会转为待确认。
- **处理异常和历史版本**。任务中断先核对画布，确认已完成的结果可以复用。收藏的设计稿与未完成任务受清理保护。

## 项目目录

| 路径 | 内容 |
| --- | --- |
| [bridge/](bridge/) | Go 服务、MCP 工具、设备同步、Mac 原生窗口、任务队列和存储 |
| [bridge/personal/ui/](bridge/personal/ui/) | Mac 管理界面的脚本与样式 |
| [bridge/personal/plugin/](bridge/personal/plugin/) | 插件通信、窗口交互、导入和编辑逻辑 |
| [plugin/](plugin/) | 共享引擎、3.1 清单、已生成的插件模板及使用说明 |
| [app/](app/) · [config/](config/) | 图标和空白设备配置 |
| [scripts/](scripts/) · [tests/](tests/) | 构建、离线模拟、浏览器与集成测试 |
| [examples/](examples/) · [docs/](docs/) | 可运行设计包、图文指南与开发文档 |

发布前请阅读[设备与数据保护说明](SECURITY.md)。请勿把本机插件目录、设备配置、证书、个人安装包或真实设计文件提交到仓库。
