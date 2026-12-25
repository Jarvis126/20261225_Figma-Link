# Figma Link 3.1.0 统一导入插件

连接助手与导入设计稿共用同一个插件。每份新设计稿都是一份 JSON 设计包，无需再次导入开发插件。

## 在 Figma 桌面版使用

1. 在已登记的 Mac 打开 Figma Link 3，进入「连接管理 → 连接插件 → 定位插件」。
2. 在 Figma 选择 **Plugins → Development → Import plugin from manifest…**，选中助手刚刚定位的文件。

```text
~/Library/Application Support/Figma Link/Plugin3/manifest.json
```

3. 打开目标文件运行插件，核对文件名或链接，确认关联。需要操作另一个文件或分支时，在那个文件里也运行一次。

仓库中的 `ui.html` 保留一个 `__LOCAL_LINK_SECRET__` 占位符。助手安装插件时才会将它替换为本机值。**直接导入仓库里的清单无法通过本机连接校验。** 请勿提交安装后的 `Plugin3` 目录。

## 维护插件

- [manifest.json](manifest.json) 指定入口、动态页面访问及开发环境本机地址 `http://localhost:17453`。
- [engine.js](engine.js) 提供共享的读取、绘制和检查逻辑。个人版构建会移除旧版自动使用选区的逻辑。
- [导入引擎](../bridge/personal/plugin/import.js)、[浮窗](../bridge/personal/plugin/window.js)、[任务处理](../bridge/personal/plugin/main.js) 与共享引擎一起生成 [code.js](code.js)。
- [面板源文件](../bridge/personal/plugin/ui.html) 生成本目录的 [ui.html](ui.html)。

从仓库根目录执行以下命令。修改源文件后需要一并更新仓库中的生成文件。

```sh
python3 scripts/build.py --plugin-only
python3 scripts/build.py --check
node tests/engine31.cjs
```

更多内容见[使用指南](../docs/user-guide.md)、[示例](../examples/)与[设计包格式](../docs/design-format.md)。
