# Figma Link 3.1 设计包

## 创建任务

一份设计包是一个 UTF-8 JSON 对象，最大 9 MiB。使用 `figma_design` 工具，或在开发机执行 `figma-link design 文件.json`。默认进入待导入列表。用户在 Mac 任务中心或目标文件的 Figma Link 插件中检查预览、指定位置并导入。插件仅解释下文列出的数据，不会执行包内脚本、旧插件或网页。已有设计也可以先从开发机生成同一格式，再使用同一个 Figma Link 插件写入。

以下示例在未指定文件的情况下创建两张可编辑画板。导入时选择页面或分区即可。第一张画板的按钮通过原型连线跳转到第二张。

```json
{
  "name": "个人中心",
  "series": "profile",
  "version": "V1",
  "requestId": "profile-v1-001",
  "mode": "pending",
  "frames": [
    {
      "type": "FRAME",
      "name": "个人中心首页",
      "width": 375,
      "height": 812,
      "fill": "#FFFFFF",
      "layout": "VERTICAL",
      "padding": [40, 24, 24, 24],
      "children": [
        {
          "type": "FRAME",
          "name": "编辑按钮",
          "ref": "edit",
          "width": 327,
          "height": 44,
          "radius": 12,
          "fill": "#235EEB",
          "layout": "HORIZONTAL",
          "align": "CENTER",
          "cross": "CENTER",
          "children": [
            {
              "type": "TEXT",
              "name": "按钮文字",
              "text": "编辑资料",
              "fontFamily": "PingFang SC",
              "fontStyle": "Medium",
              "size": 16,
              "color": "#FFFFFF",
              "fallbackFonts": [{"family": "Noto Sans CJK SC", "style": "Medium"}]
            }
          ]
        }
      ]
    },
    {"type": "FRAME", "name": "编辑资料", "ref": "form", "width": 375, "height": 812, "fill": "#FFFFFF"}
  ],
  "links": [{"from": "edit", "to": "form"}]
}
```

### 任务字段

| 字段 | 写法及行为 |
| --- | --- |
| `requestId` | 必填，6 至 80 个英文字母、数字、点、下划线或短线。相同内容重试沿用原编号。修改内容或创建版本时换新编号。 |
| `name`、`series`、`version`、`note` | 任务名称、版本分组标识、版本名及说明。建议同一方案的后续版本沿用 `series`。 |
| `session`、`id` | 指定 Figma 文件完整链接及页面、分区或画板 ID。链接含节点时可省略 `id`，同时填写须一致。未指定文件时两项一起省略。主文件和分支分别关联。 |
| `mode` | 默认 `pending`。仅在用户明确要求立即导入且已确认文件和节点时使用 `direct`。在线且空闲时才尝试直接执行，未满足时保留在待导入列表。 |
| `page`、`requirePage` | 前者为显示名，后者要求目标页面名称完全匹配。实际寻址使用节点 ID。 |
| `section` | 新分区名，仅在页面下新建。向已有分区追加时用其 ID，省略本字段。 |
| `placement`、`x`、`y` | `auto` 或 `right` 优先使用右侧空位。指定 `point` 时必须给出坐标，页面使用画布坐标，分区使用分区内部坐标。冲突会停止。新建分区时坐标指向分区左上角。 |
| `margin` | 可选，为整批画板四周保留的空隙，0 至 256。 |
| `requireNodes` | 至多 300 个依赖节点对象。每个对象给出 `id`，可附 `type`、`parentId`、`name`、`width`、`height`。写入前和结束前都会检查。 |
| `frames` | 必填，1 至 32 个有名称的顶层画板或副本，共至多 3000 个声明节点、32 层嵌套。 |
| `links` | 至多 300 个 `{from,to}`。两项都引用本包的 `ref`，每个起点只绑定一个点击事件，目标必须是顶层画板。 |
| `previews`、`hotspots` | 可选的 PNG 或 JPEG 内嵌预览图数组及对应热区数组。图片数量不超过画板数。每张图的热区数组可含至多 150 个 `{x,y,width,height,to}`，位置和尺寸为 0 至 1 的比例，目标为从 0 开始的预览图下标。画板内的原型连线由 `links` 单独定义。 |

队列回执表示已受理。实际写入应核对任务结果的画板链接和截图。不要把 `approved`、`expand`、`fallback` 或旧画板的覆盖授权塞进包内，这些操作由 Mac 端独立确认。

## 图层和组件

顶层画板的 `x`、`y` 相对于本批次的左上角，省略时横向排列，默认间隔 72。子层坐标相对于父容器。页面默认在内容右侧添加，分区优先找内部空位，指定画板时只在同级追加。空间不足时由 Mac 确认扩大分区。禁止挪动已有画板来腾出位置。

通用字段有 `type`、`name`、`ref`、`width`、`height`、`x`、`y`、`opacity`、`fill`、`stroke`、`strokeWeight`、`radius`。包内 `ref` 唯一。纯色支持 `#RRGGBB`、`#RRGGBBAA`，无填充用 `none`。

| 图层类型 | 字段及限制 |
| --- | --- |
| `FRAME` | 使用 `children` 声明子层。`layout` 可取 `NONE`、`HORIZONTAL`、`VERTICAL`。用 `gap`、`padding` 控制间距，四项内边距依次为上右下左。`align` 和 `cross` 可用 `MIN`、`CENTER`、`MAX`，主轴另支持 `SPACE_BETWEEN`。自动布局子项可用 `fillWidth`、`fillHeight` 或 `absolute`，自适应容器可用 `hugWidth`、`hugHeight`。顶层须保持声明尺寸。设置 `scroll` 为 `HORIZONTAL`、`VERTICAL` 或 `BOTH` 会开启裁剪，单独裁剪用 `clip`。 |
| `TEXT` | `text` 最长 10000 字。支持 `fontFamily`、`fontStyle`、`size`、`lineHeight`、`color`、`alignText`、`verticalAlign`。新文字可声明 `fallbackFonts` 候选列表，每项含 `family` 和 `style`，启用候选须经确认。原组件字体不可用时先修复字体。 |
| `RECT`、`ELLIPSE` | 原生矩形和椭圆。 |
| `IMAGE` | `data` 使用 `data:image/png;base64,` 或 `data:image/jpeg;base64,` 加真实图像数据。可设置 `scaleMode` 为 `FIT`、`FILL`、`TILE`。生成独立可替换图片填充。 |
| `SVG` | `svg` 为内嵌的安全 SVG 图形片段。支持路径、常见几何图形、分组、渐变、蒙版和剪裁，不接受脚本、外链、外部实体、嵌套图片及可执行事件。文字单独建 `TEXT`。 |
| `COMPONENT`、`COMPONENT_SET` | 在画板内声明本地主组件。组件集需要至少两个不同的 `COMPONENT` 变体，名称使用 `属性=取值`，推荐给每个变体独立的 `ref`，先声明后引用。 |
| `INSTANCE` | 使用本文件的 `componentId`、已发布库的 `componentKey` 或本包先声明的 `componentRef`。支持 `properties` 及 `overrides`。后者按唯一的子文字层名覆盖当前实例的文案，重名或缺失时停止，不修改主组件。 |
| `CLONE` | 通过本文件 `sourceId` 复制现有画板或实例。`changes` 最多 80 项，按原子层 `id` 指定对副本的 `text`、`fill` 或 `name` 修改。 |

以下片段可放入画板的 `children`。两个状态共用同名文字层，实例通过变体标识只引用其中一个。

```json
[
  {
    "type": "COMPONENT_SET", "name": "标签", "width": 216, "height": 40,
    "children": [
      {"type": "COMPONENT", "ref": "normal", "name": "状态=默认", "x": 0, "width": 100, "height": 40,
       "children": [{"type": "TEXT", "name": "标题", "text": "Normal"}]},
      {"type": "COMPONENT", "ref": "active", "name": "状态=选中", "x": 116, "width": 100, "height": 40,
       "children": [{"type": "TEXT", "name": "标题", "text": "Active"}]}
    ]
  },
  {"type": "INSTANCE", "componentRef": "active", "name": "选中项", "y": 64, "overrides": {"标题": "Selected"}}
]
```

## 异常处理

- 断线或回执丢失后先检查原任务。插件在目标页面核对请求编号、原节点、父容器、批次内容和完成标识。确认完整时返回现有画板。部分命中时保留现场，不自动重做。未查到结果时仍要检查画板是否已移到其他页面。
- 失败时仅撤销本次创建的节点。现有分区若已获准扩大且尺寸未被他人改动，回滚时恢复其原尺寸。无法安全清理时提示人工核对。
- 覆盖只接受已确认且版本匹配的本任务结果。原稿已变化、组件属性无法完整读取、包含主组件或无法安全一次性替换时，保留原稿并尝试生成副本。成功覆盖将产生新画板 ID，请使用新结果链接并复核外部引用。
- 导入与截图分开处理。截图失败可单独补截图，避免重复写入。

## 离线核对示例

- [最小画板](../examples/minimal.json) 只用一个画板和一个矩形，无需指定字体。
- [双画板跳转](../examples/two-frames.json) 使用本文首个例子。两者均不绑定文件，没有预设写入权限或真实数据。

在仓库根目录执行 `node tests/engine31.cjs`，模拟插件会为示例指定测试页面，检查新增结果和原有画板。执行 `(cd bridge && go test -run TestPublicExamples)`，可单独检查开发机是否接受示例结构。两项均不会向真实任务队列提交内容。

更多内容见[提交与签收](protocol.md)和[使用指南](user-guide.md)。
