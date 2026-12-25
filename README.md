# CeciliaPlugins

为 Cecilia QQ 桌面客户端编写的外部插件合集，使用 Plugin API v1。每个插件都在独立的子目录中维护源码、构建配置、测试和可链接的 `dist/` 目录。

| 插件 | 功能 | 安装包 | 开发目录 |
| --- | --- | --- | --- |
| [墨笺 Inkfold](inkfold/) | 私聊和群聊文字隐写，支持共享口令与复制净化 | [下载 v1.0.0](https://github.com/Feukkor/CeciliaPlugins/releases/download/inkfold-v1.0.0/inkfold-1.0.0.zip) | [inkfold/dist](inkfold/dist/) |

## 安装

下载表格里的插件 ZIP，在 Cecilia 的 **设置 → 插件 → 安装插件** 中选择该文件。GitHub 自动生成的 Source code 压缩包包含整个仓库，不能直接用来安装单个插件。

## 开发与热重载

克隆或解压仓库后，可直接链接各插件的 `dist` 目录。以墨笺为例，在 **设置 → 通用** 打开开发者模式，然后在 **设置 → 插件 → 安装插件 → 链接开发目录** 选择 `inkfold/dist`。同 ID 的开发链接会替换已安装版本。

如果要修改源码，准备 Node.js 24，在仓库根目录运行以下命令。

```sh
cd inkfold
npm ci
npm run dev
```

保持终端运行，保存源码后 Cecilia 会重载已启用的插件。Windows PowerShell 如限制执行 npm 脚本，可用 `npm.cmd`。参阅[墨笺开发说明](inkfold/README.md#开发和验证)了解测试和打包流程。
