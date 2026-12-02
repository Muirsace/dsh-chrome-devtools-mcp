# Chrome DevTools for DeepSeek Harness

把谷歌官方的 [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) 1.14.0
接进 DSH：**默认 33 个工具全开**，需要省上下文时再用 `chrome_toolset` 收窄到某一类，下一步就能切换。

## 特点

- **原生 MCP**：`vendor/chrome-devtools-mcp` 是 npm 上 `chrome-devtools-mcp@1.14.0` 的逐字节副本，运行时零联网。
- **默认全开**：DeepSeek 的缓存命中价是未命中的 1/50，静态携带 33 个工具定义每轮只多花约 $0.00002，
  而切换一次工具集会让整段前缀缓存失效（前缀 20k 时约 $0.003，相当于 160 多轮的差价）。所以默认全开、
  把开关留作"省上下文"的手段，而不是"省钱"的手段。
- **热切换**：服务器带 `--config state/tools.json --watchConfig` 启动；改这个文件，服务器原地重载并发出
  `tools/list_changed`，DSH 的 MCP 客户端随即重新同步工具列表，不重启进程；切换从下一步生效。
- **自带运行时**：用 DSH 安装目录里的 Node 24（`resources/runtime/primary-runtime`），不依赖本机另装的 Node。
- **路径自解析**：`cordis.patch.yml` 里的路径在加载时由 DSH 环境推导，没有写死的用户名或盘符。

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

预设：`browse` = navigation+input，`inspect` = debugging+network，`perf` = performance+memory，`all` = 全部 33 个（默认）。

## 使用

模型侧：默认 33 个工具都在，一般什么都不用做。只在上下文吃紧时才收窄：`chrome_toolset({ preset: "browse" })`
或 `chrome_toolset({ disable: ["memory", "emulation"] })`，不带参数返回当前状态。
**改完的下一步才生效**：同一步里既改工具集又调 Chrome 工具，会按旧列表执行并报 `unknown tool`，工具描述里已写明这条。
人类侧：不需要操作；状态存在 `%LOCALAPPDATA%\dsh-chrome-devtools-mcp\tools.json`，删掉它即回到出厂默认（全开）。
从 2.3.0 升级时，如果配置文件仍是旧的"只开 navigation+input"默认值，会**一次性**迁移成全开；之后你自己改的选择不会被覆盖。

## 改浏览器连接方式

默认 `--autoConnect`：接管你已登录的 Chrome，需要 Chrome 144+ 且首次在 `chrome://inspect/#remote-debugging` 打开远程调试。
想改成“另开一个带独立 profile 的可见 Chrome”，把 `cordis.patch.yml` 里 args 的 `--autoConnect` 换成：

- `--browserUrl` + `http://127.0.0.1:9222`（先用 `--remote-debugging-port=9222` 启动 Chrome）；
- 或什么都不加（服务器自己启动可见 Chrome，profile 在 `%USERPROFILE%\.cache\chrome-devtools-mcp\chrome-profile`）。

## 安装

```powershell
# 终端一条命令（推荐）：CLI 直接把参数转发给 pnpm，不经过安装服务的 GitHub 预检查
dsh plugin --profile desktop add github:Muirsace/dsh-chrome-devtools-mcp

# 本地目录（改代码即时生效）
dsh plugin --profile desktop add D:\dsh-plugins\dsh-chrome-devtools-mcp
```

装完在 **Plugins** 页确认该 bundle 已勾选。终端安装不会通知已打开的插件页，按一下页面右上角的 **刷新** 才会出现。

> 在 Web/Desktop 的插件页或 `plugin_manager` 工具里装 `github:` 规格会被 5 秒上限的
> `git ls-remote` 预检查挡住（本机到 github.com 约 7 秒），改用归档 URL 即可：
> `https://github.com/Muirsace/dsh-chrome-devtools-mcp/archive/refs/heads/main.tar.gz`。
>
> 另外：如果之前用**目录**安装过（`link:`），卸载后 `node_modules` 里会留下一个 junction；
> 换成 tarball/归档/git 安装前先删掉它，否则 pnpm 替换该条目时可能顺着 junction 清空源目录。

## 限制

- 同一时刻只有一个浏览器连接，所有会话共享；工具集状态也是全局的，改了会影响其他会话。
- 页面内容、控制台、网络数据会作为工具结果发给模型，属于你主动允许的调试数据。
- 已关 Google 使用统计（`--no-usage-statistics`）；性能工具的 CrUX 外发默认开着。
- 这是本地包，不自动更新；升级 `chrome-devtools-mcp` 需要替换 `vendor/` 并重新安装。

## 停用

在 **Plugins** 页关掉或移除本插件，`mcp__chrome-devtools__*` 工具立刻消失，浏览器连接释放，
`%LOCALAPPDATA%\dsh-chrome-devtools-mcp` 也会被清理。

## 许可

本包 MIT。`vendor/chrome-devtools-mcp` 是 Google 的 Apache-2.0 作品，见 `vendor/chrome-devtools-mcp/LICENSE`。

