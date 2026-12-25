# Figma Link 3.1.0（310）架构

Figma Link 把开发机上的 Codex、已登记的 Mac 和 Figma 桌面插件连接起来。开发机接收调用，Mac 保存个人任务并协调授权，插件在具体文件内访问 Figma 节点。排查一次导入时，可以按 **提交 → 签收 → 确认 → 写入 → 取图** 逐步定位。

[项目首页](../README.md) · [构建与测试](build.md) · [通信协议](protocol.md) · [设计包格式](design-format.md) · [使用指南](user-guide.md)

## 进程和通信

```mermaid
flowchart LR
  subgraph Dev[开发机]
    C[Codex] -->|MCP stdio| M[工具入口]
    M -->|本机控制通道| H[会话与任务调度]
    CLI[命令行提交] --> H
    H <--> Q[按设备隔离的待签收队列]
  end
  subgraph Mac[已登记的 Mac]
    W[原生窗口与 WebKit] <-->|窗口消息| A[个人版助手]
    A <--> S[文件记录与设计任务]
  end
  subgraph Desktop[Figma 桌面版]
    U[插件面板] <-->|插件消息| P[插件主程序]
    P <--> D[当前文件的画布]
  end
  A <-->|Mac 主动同步与回传| H
  U <-->|本机轮询与结果回传| A
  A -->|可选的只读访问| F[Figma 云端]
```

开发机和 Mac 都使用 Go 桥接程序。开发机运行工具入口和常驻服务，Mac 运行桌面助手。图中的双向箭头表示数据流向，跨设备请求由 Mac 发起。Figma 插件面板负责本机通信，实际节点操作在插件主程序中执行。

## 源码入口

以下路径均相对于仓库根目录。

| 关注点 | 从这里开始 |
| --- | --- |
| 启动和会话 | `bridge/main.go` 的 `main` 分派运行方式，`gateway.ServeHTTP` 处理网络请求。`bridge/hub.go` 的 `execute`、`callUntil` 处理调度、等待与中止。 |
| 工具和开发机队列 | `bridge/mcp.go` 提供 MCP 工具。`bridge/personal_relay.go` 转发个人版操作。`bridge/design_relay.go` 的 `enqueueDesign` 和 `deliverLocked` 处理设计包入队、投递和签收。 |
| Mac 启动和安装 | `bridge/personal_app.go` 的 `startPersonal` 恢复本地记录、安装插件并启动同步。`bridge/desktop.go` 负责安装和设备校验。`bridge/personal_update.go` 处理备份和旧版迁移。`bridge/personal_instance.go` 管理单实例。 |
| 窗口和交互 | `bridge/personal_desktop_darwin.go`、`bridge/internal/cocoa/` 承载原生窗口和菜单。`bridge/personal_messages.go` 校验和分发窗口消息。修改界面时从 `bridge/personal/ui/` 的 `ui.js`、`files.js`、`tasks.js` 入手，按构建说明重新生成嵌入的 `bridge/personal/index.html`。 |
| 文件和普通操作 | `bridge/personal.go` 管理文件关联、插件会话和同步循环。`bridge/personal_branches.go` 处理分支与别名。`bridge/personal_cloud.go` 提供可选云端读取。`bridge/personal_jobs.go` 处理实时调用及操作确认。 |
| 设计任务 | `bridge/personal_design.go` 校验和签收设计包，恢复未完成状态。`bridge/personal_design_actions.go` 处理用户动作、插件调用和结果核对。`bridge/personal_storage.go` 管理保留周期与清理。 |
| Figma 插件 | `plugin/engine.js` 提供通用节点能力。`bridge/personal/plugin/` 中，`ui.html` 管理连接和领取任务，`window.js` 管理面板，`main.js` 分派操作，`import.js` 的 `flDesign` 负责导入与核对。 |

## 两条任务路径

### 读取与编辑已有内容

先用 `figma_status` 核对可用文件和会话，再用明确的文件链接或会话、节点标识发起操作。主文件与分支各有独立标识。别名仅影响显示。开发机通过 `personalRoute` 路由请求，Mac 在 `/v3/sync` 获取操作，通过 `/v3/result` 回传结果。Mac 和本地插件之间使用 `/poll`、`/result` 和 `/leave`。

Mac 优先访问在线插件。插件离线时，已授权的云端读取可以处理 `read` 和 `spec`。在调用允许使用缓存且符合回退条件时，可返回 30 分钟内的内存读数，结果带有 `cacheOnly` 和读取时间。缓存仅供分析。执行写入需要实时插件，指定参考文件时还要重新读取参考内容。

### 投递并导入设计包

1. **提交**。MCP 工具 `figma_design` 和命令行 `figma-link design` 共用本机入口。开发机校验设计包，按设备保存待签收内容。同一 `requestId` 和相同内容可重复提交，内容变更需换编号。每台设备最多暂存 100 个待签收任务。
2. **签收**。Mac 在同步时报告可用插件会话及近期任务摘要。开发机每轮最多投递一包。Mac 的 `acceptDelivery` 核对内容摘要，保存设计源、预览和任务记录后回传签收信息。开发机核对编号和摘要，写入去重记录，再删除暂存包。此时任务已在 Mac 上，画板可能尚未创建。
3. **确认**。默认 `pending` 等待用户选定目标。显式 `direct` 需要文件、节点和在线的目标插件。开发机只在内存中保存 5 秒的执行许可。Mac 接收时再次核对会话和忙闲状态。超时、重启、换会话或无法立即启动时，保留待导入任务。
4. **执行**。`startDesignLocked` 检查任务状态、目标和本次确认。普通操作与设计导入互斥。任务保存为 `running` 后，`executeDesign` 向当前插件会话发送 `apply`。插件核对依赖、位置、字体和组件，创建原生节点并返回画板标识、版本和检查结果。
5. **取图**。Mac 核对请求编号、完成标记及数量，先记录画板结果，再逐张请求 `screenshot`。方案预览来自设计包，画板实图来自 Figma。完整字段和示例见[设计包格式](design-format.md)。

## 权限边界

| 边界 | 允许范围和限制 |
| --- | --- |
| 开发机与 Mac | 沿用个人设备登记。Mac 校验登记信息和服务端身份，开发机校验设备身份。公开源码不包含个人登记资料。开发机提交的设计包不能预先批准覆盖、扩充分区或使用候选字体。 |
| Mac 主窗口 | macOS 使用 WebKit 消息，每次载入重新建立窗口校验信息。窗口可处理任务确认、覆盖、删除及存储管理。非 macOS 测试宿主的 HTTP 路由仅用于模拟管理窗口。 |
| 本机插件 | 助手在本机安装插件，检查请求来源、当前文件和关联会话。插件可读取当前目标、预览并启动适用任务，不能替用户确认覆盖、扩充分区或切换到另一个文件。 |
| Figma 文件 | 主文件和分支分别关联。云端授权仅提供读取能力。实际写入受当前插件会话、文件编辑权限、目标节点和组件访问范围约束。 |

管理窗口通过 `/state` 读取摘要，通过 `/targets`、`/media` 按需读取目标和图片，通过 `/design` 处理任务动作。插件和窗口中同名的操作由不同入口校验。详细请求和响应见[通信协议](protocol.md)。

## 状态恢复和画布保护

| 状态或故障 | 恢复行为 |
| --- | --- |
| `pending` | 任务保存在 Mac。开发机离线时仍可通过已关联的本机插件手动导入。已绑定的目标不能直接改写，换目标需要副本。 |
| `running` | 开始前保存状态。停止或断开后已发出的写入可能生效。重启时若已有完整画板结果则进入补图流程，否则需要核对画布。 |
| `error` 与 `unknown`、`partial` | 先发 `verify` 读回原页面。完整匹配时复用结果。部分匹配时保留现场。普通导入查无结果时回到待导入，仍需检查画板是否移动。 |
| `error` 与 `space`、`fallback` | 需要 Mac 确认本次扩充分区或使用候选字体。普通重试重新检查授权。原组件字体缺失时须恢复字体。 |
| `done` 与 `shot` | 画板已经写入。补图从第一张缺失的实图开始，跳过写入操作。 |
| `done` | 可按结果链接定位画板。覆盖需再次确认并校验上次请求、画板标识、父节点和内容版本。无法安全替换时优先保留原稿。 |

设计源、预览、截图及操作记录分开管理。存储清理跳过未完成和收藏的设计稿，不调用 Figma 删除节点。清理与导入相关的验证方式见[构建与测试](build.md)。
