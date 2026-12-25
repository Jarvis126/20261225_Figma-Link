# Figma Link 3.1 个人版通信说明

## 提交与签收

开发机的 MCP 工具 `figma_design` 和本地命令 `figma-link design 文件.json` 使用同一份[设计包](design-format.md)。只接受本机控制通道提交，最大 9 MiB。每台已登记 Mac 使用独立的暂存目录。重复提交相同请求号与内容时，返回已排队或已签收。更改内容须换请求号。

Mac 通过现有设备认证连接调用 `/v3/sync`。3.1 客户端上报会话代号、当前可写插件会话摘要和近期任务结果。开发机每次最多交付一个设计包。签收前，Mac 校验摘要并将源文件、预览和任务记录保存到个人目录，随后回传请求编号与内容摘要。开发机核对签收信息后清除设计包，仅保留去重用的摘要。连接中断后继续投递。签收仅代表 Mac 已保存，实际写入以任务结果为准。

`pending` 需要在用户界面确认。立即模式要求明确指定文件与节点，仅在提交时 Mac 和该文件的 3.1 插件均在线的情况下才有机会立即执行。执行许可只存在内存，有效期 5 秒。离线、重启、会话变化、投递延迟或正在处理其他任务时，转为待导入。Mac 本地手动导入可在开发机离线时执行。

`figma_status` 中 `designReady` 表示 Mac 支持设计队列，`designWaiting` 为未签收数量，`designs` 为近期任务摘要。3.0 客户端可以继续处理原有工具。旧 Codex 会话在重新加载工具前可以使用开发机命令行。

## 本地调用

Mac 管理窗口使用 WebKit 消息通道。Linux 集成测试提供同名 HTTP 路由。插件单独使用本机 17453 端口，每次请求均需通过本机校验。开发机不能通过同步通道代替用户批准覆盖或删除。

| 路由 | 输入和返回 |
| --- | --- |
| /state | 包括 files、groups、tasks、designs、storage、version、build，任务列表不带大图 |
| /design | id、action，按需带 target、node、section、placement、x、y、confirmed |
| /targets | key 与可选 page，返回 pages 和 current。初次返回当前页内容，指定 page 获取对应分区和画板 |
| /media | id、kind（preview 或 shot）、index，返回 src 和 hotspots |
| /storage | policy 设置 days 三个天数，0 表示永久保留。clean 可选 source、preview、logs，需 confirmed |
| /visit | key、node，play 为 true 时打开原型 |
| /branches、/adopt、/alias、/connect | 刷新分支、加入管理、修改本地别名、发起连接 |

主窗口的 /design 支持 star、delete、stop、start、copy、replace、check、shots、expand、fallback。插件仅能对当前会话下的已指定任务或未指定文件的任务发起 start，不能代替 Mac 批准高风险操作。

设计状态有 pending、running、done 和 error。未知结果必须先通过 verify 读回。若只查到部分画板，保留现场，禁止盲目重试。截图失败仍标为 done，fault 为 shot。补截图从首个缺失的结果继续，不重复写入。覆盖原稿需重新确认，且必须与之前生成的画板标识、父节点、内容版本和任务编号一致。原画板发生变化时优先保留原稿。

## MCP 工具与数据

开发机执行 `figma-link mcp` 时通过标准输入输出传递逐行 JSON-RPC。可用 `tools/list` 查询各工具的输入定义。下表列出 3.1 个人版常用字段，完整定义见 [bridge/mcp.go](../bridge/mcp.go)，服务端个人版校验见 [bridge/personal_jobs.go](../bridge/personal_jobs.go)。

| 工具 | 关键入参 | 主要结果 |
| --- | --- | --- |
| `figma_status` | 空对象 | `personalMac`、`sessions`、`mcpOnline`、`designReady`、`designWaiting`、`designs` |
| `figma_read` | `session`，可选 `id`、`depth`、`limit` | 节点及布局。本地读取画板时取得编辑所需的 `revision` |
| `figma_search` | `session`、`query`，可选 `limit` | 匹配图层和组件 |
| `figma_spec` | `session`，可选 `id`、`queries` | 颜色、字号、间距、组件等取样 |
| `figma_screenshot` | `session`、目标节点，可选 `scale` | PNG 类型的 MCP 图片内容 |
| `figma_audit` | `session`、目标节点，可选 `referenceSession`、`referenceId` | 画板与布局检查结果 |
| `figma_apply` | `session`、目标节点、`requestId`、`frames`，可选连线和明确参考 | 直接新增画板及布局检查结果。在目标页面运行插件后使用 |
| `figma_edit` | `session`、目标节点、`revision`、`requestId`、`mode`，按需带 `layer` 和 `changes` | 编辑、副本、替换或删除结果。涉及高风险动作时需在 Mac 确认 |
| `figma_design` | `requestId`、`frames`，其余见[设计包](design-format.md) | 队列回执，通过任务中心或状态工具复核最终结果 |

`session` 使用指定文件的完整 Figma 链接，或从状态中选取对应的 `file:文件标识`。节点可以在链接的 `node-id` 或单独的 `id` 中指定，同时提供时须一致。插件不凭当前选区推断目标。指定参考文件时需另外提供 `referenceSession`。云端读取或缓存只用于分析，修改前要在原文件中重新读取。

### 提交一个待导入任务

以下为一条 MCP 调用的格式化示例。通过标准输入发送时将 JSON 压成一行。使用 CLI 的 `design` 命令时，仅提交 `arguments` 对象。

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "figma_design",
    "arguments": {
      "requestId": "sample-import-001",
      "mode": "pending",
      "frames": [{"type": "FRAME", "name": "示例", "width": 320, "height": 180}]
    }
  }
}
```

首次受理时，CLI 输出以下对象。MCP 调用会把它序列化到 `result.content[0].text`。若 `result.isError` 为真，应先读错误消息。

```json
{
  "id": "sample-import-001",
  "queued": true,
  "directEligible": false,
  "message": "已排队，请通过任务中心或 figma_status 核对实际导入结果。"
}
```

| 后续信号 | 含义与处理 |
| --- | --- |
| `queued: true` 且 `duplicate: true` | 相同内容已经排队，等待原任务签收。 |
| `delivered: true` 且 `duplicate: true` | 相同内容已签收。继续按原编号查询，避免重复建稿。 |
| 相同编号但内容不同 | 拒绝提交。若确为新版本，需要新编号。 |
| 已达 100 个待签收任务 | 恢复 Mac 连接，待签收后再提交。 |
| `directEligible: true` | 提交时满足立即尝试条件。发出时和接收时还会再次核对会话。 |

### 检查是否已经导入

`figma_status` 的 `designs` 返回近期摘要，开发机最多保留 30 条。以下为合成字段节选。该示例中 Mac 已签收任务，用户尚未选择目标文件。

```json
{
  "personalMac": true,
  "designReady": true,
  "designWaiting": 0,
  "designs": [
    {"id": "sample-import-001", "state": "pending", "target": "", "fault": "", "results": [], "shots": 0}
  ]
}
```

按 `id` 匹配任务。完成时核对 `state`、`results` 中各画板的 `id`、`name`、`url` 及 `shots` 数量。Mac 离线时近期摘要可能为空，历史任务以 Mac 本地记录为准。异常处理见[使用指南](user-guide.md)。
