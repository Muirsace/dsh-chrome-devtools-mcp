# Chrome DevTools for DeepSeek Harness

把谷歌官方的 [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) 1.14.0
原样接进 DSH：**没有开关、没有配置文件、没有插件代码**，装上就得到服务器默认的 33 个浏览器工具。

## 特点

- **纯配置包**：整包只有一条 patch 和 vendored 服务器。`index.js`、状态目录、切换工具全部没有。
- **原生 MCP**：`vendor/chrome-devtools-mcp` 是 npm 上 `chrome-devtools-mcp@1.14.0` 的逐字节副本，运行时零联网。
- **默认即全量**：不传任何 `--category*` 参数，服务器开启它默认的 7 个类别；Chrome 默认关闭的 6 个类别
  （PWA、扩展、网络 mock、WebMCP、第三方、WebAuthn）本来就不在 33 个里，这里也不引入。
- **自带运行时**：用 DSH 安装目录里的 Node 24（`resources/runtime/primary-runtime`），不依赖本机另装的 Node。
- **路径自解析**：服务器入口由 patch 在加载时按自身位置解析（`baseUrl`），没有写死的用户名、盘符或 profile 名。

## 工具类别

| 类别 | 工具数 | 内容 |
|---|---|---|
| navigation | 6 | list_pages / navigate_page / new_page / select_page / close_page / wait_for |
| input | 9 | click / fill / fill_form / hover / drag / press_key / type_text / upload_file / handle_dialog |
| debugging | 10 | take_snapshot / take_screenshot / console / evaluate_script / css / logpoints / screencast / lighthouse |
| network | 2 | list_network_requests / get_network_request |
| performance | 3 | performance_start_trace / performance_stop_trace / performance_analyze_insight |
| memory | 1 | take_heapsnapshot |
| emulation | 2 | emulate / resize_page |

合计 33 个，全部常驻。工具定义约 33 KB（≈9.5k token）。

## 使用

模型侧：直接调用 `mcp__chrome-devtools__*`，没有前置步骤。
人类侧：不需要配置。有两点值得知道：

- **产物只能写临时目录**：截图、堆快照、trace、录屏的落盘路径，以及 `upload_file` 读取的路径，只允许操作系统
  临时目录（Windows 上是 `%TEMP%`）；写工作区会以 `Access denied` 失败。
- **不要自己用 `--remote-debugging-port` 启动 Chrome**：Chrome 136+ 在默认 profile 上会拒绝该参数，调试端点
  反而不出现。要恢复连接，正常重启 Chrome，并在 `chrome://inspect/#remote-debugging` 打开开关。

## 改浏览器连接方式

默认 `--autoConnect`：接管你已登录的 Chrome。想改成"另开一个带独立 profile 的可见 Chrome"，把
`cordis.patch.yml` 里 args 的 `--autoConnect` 换成：

- `--browserUrl` + `http://127.0.0.1:9222`（先用 `--remote-debugging-port=9222` 启动 Chrome）；
- 或什么都不加（服务器自己启动可见 Chrome，profile 在 `%USERPROFILE%\.cache\chrome-devtools-mcp\chrome-profile`）。

## 安装

```powershell
# 终端一条命令（推荐）：CLI 直接把参数转发给 pnpm，不经过安装服务的 GitHub 预检查
dsh plugin --profile desktop add github:Muirsace/dsh-chrome-devtools-mcp
```

装完在 **Plugins** 页确认该 bundle 已勾选。终端安装不会通知已打开的插件页，按一下页面右上角的 **刷新** 才会出现。

> 在 Web/Desktop 的插件页或 `plugin_manager` 工具里装 `github:` 规格会被 5 秒上限的
> `git ls-remote` 预检查挡住（本机到 github.com 约 7 秒），改用归档 URL 即可：
> `https://github.com/Muirsace/dsh-chrome-devtools-mcp/archive/refs/heads/main.tar.gz`。
>
> 另外：如果之前用**目录**安装过（`link:`），卸载后 `node_modules` 里会留下一个 junction；
> 换成 tarball/归档/git 安装前先删掉它，否则 pnpm 替换该条目时可能顺着 junction 清空源目录。

## 限制

- 同一时刻只有一个浏览器连接，所有会话共享。
- 页面内容、控制台、网络数据会作为工具结果发给模型，属于你主动允许的调试数据。
- 已关 Google 使用统计（`--no-usage-statistics`）；性能工具的 CrUX 外发默认开着。
- 未启用 `--memoryDebugging`：memory 类别只有 `take_heapsnapshot`，官方的堆快照比对/支配树工具不存在。
- 这是本地包，不自动更新；升级 `chrome-devtools-mcp` 需要替换 `vendor/` 并重新安装。

## 停用

在 **Plugins** 页关掉或移除本插件，`mcp__chrome-devtools__*` 工具立刻消失，浏览器连接释放。

## 许可

本包 MIT。`vendor/chrome-devtools-mcp` 是 Google 的 Apache-2.0 作品，见 `vendor/chrome-devtools-mcp/LICENSE`。
