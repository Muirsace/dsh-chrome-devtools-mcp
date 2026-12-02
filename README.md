# Chrome DevTools for DeepSeek Harness

把谷歌官方的 [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) 1.14.0
接进 DSH，并且**按需提供工具**：默认只开 navigation + input 共 15 个，其余类别由模型在需要时用
`chrome_toolset` 打开，下一步就能调用。

## 特点

- **原生 MCP**：`vendor/chrome-devtools-mcp` 是 npm 上 `chrome-devtools-mcp@1.14.0` 的逐字节副本（含上游 8 个 agent skills），运行时零联网。
- **按需开启**：服务器带 `--config state/tools.json --watchConfig` 启动；改这个文件，服务器原地重载并发出
  `tools/list_changed`，DSH 的 MCP 客户端随即重新同步工具列表，不重启进程。
- **自带运行时**：用 DSH 安装目录里的 Node 24（`resources/runtime/primary-runtime`），不依赖本机另装的 Node。
- **路径自解析**：`cordis.patch.yml` 里的路径在加载时由 DSH 环境推导，没有写死的用户名或盘符。
- **官方技能原生加载**：8 个技能由 DSH 自己的 filesystem skill provider 发现，不写注册代码。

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

预设：`browse` = navigation+input，`inspect` = debugging+network，`perf` = performance+memory，`all` = 全部 33 个。

## 使用

模型侧：`chrome_toolset({ preset: "inspect" })` 或 `chrome_toolset({ enable: ["network"] })`，不带参数返回当前状态。
**改完的下一步才生效**：同一步里既改工具集又调 Chrome 工具，会按旧列表执行并报 `unknown tool`，工具描述里已写明这条。
人类侧：不需要操作；状态存在 `%LOCALAPPDATA%\dsh-chrome-devtools-mcp\tools.json`，删掉它即回到出厂默认。

## 官方技能（原样带入）

谷歌在这个 npm 包里同时发布了一组 agent skills，`vendor/chrome-devtools-mcp/skills/` 是上游
`chrome-devtools-mcp-v1.14.0`（commit `8dd516e`）那 8 个目录的**原样副本**，一个字节没改：

| 技能 | 用途 |
|---|---|
| `chrome-devtools` | 通用调试、排障与浏览器自动化总纲 |
| `a11y-debugging` | 可访问性审计：语义 HTML、ARIA、焦点、键盘、对比度 |
| `cookie-debugging` | Cookie / 会话 / 401、403 / SameSite / 同意横幅 |
| `debug-optimize-lcp` | LCP 与 Core Web Vitals 优化 |
| `memory-leak-debugging` | 内存泄漏与堆快照比对 |
| `inspect-in-devtools` | 连接 DevTools UI 做交互式检查与评论 |
| `chrome-devtools-cli` | 用 shell 脚本 / CLI 自动化浏览器 |
| `troubleshooting` | 连接与 target 初始化失败 |

**加载方式是 DSH 原生的**：`cordis.patch.yml` 的第三行把 `@deepseek-ai/dsh-skill-filesystem`
指向暂存目录 `%LOCALAPPDATA%\dsh-chrome-devtools-mcp\server\skills`，并用 `providerName: chrome-devtools`
+ `includeDefaultRoots: false` 把这个 provider 隔离成只扫这一个根。于是 DSH 的 `skill` 工具、
插件页技能列表、按目录解析资源（`references/*.md`）全部按官方机制工作，插件本身**不注册任何技能**（`index.js` 里没有一行技能代码）。

上游 8 个技能都没有 `--slim` 模式的假设，但**它们默认 33 个工具都在**；本插件默认只开 15 个，
所以技能里提到的 `performance_*`、`take_screenshot`、`get_css_styles` 等要先 `chrome_toolset` 打开对应类别，下一步再调。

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
dsh plugin --profile desktop add D:\study\workspace\dsh-chrome-devtools-mcp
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
- 未启用 `--memoryDebugging`：memory 类别只有 `take_heapsnapshot`，官方的堆快照比对/支配树等二进制分析工具不存在（`memory-leak-debugging` 技能会先检查、再报不可用）。
- 官方 8 个技能按「33 个工具都在」写；本插件默认 15 个，`chrome_toolset` 的描述里已提示「按技能用到什么先开什么」。
- 这是本地包，不自动更新；升级 `chrome-devtools-mcp` 需要替换 `vendor/` 并重新安装。

## 停用

在 **Plugins** 页关掉或移除本插件，`mcp__chrome-devtools__*` 工具立刻消失，浏览器连接释放，
`%LOCALAPPDATA%\dsh-chrome-devtools-mcp` 也会被清理。

## 许可

本包 MIT。`vendor/chrome-devtools-mcp` 是 Google 的 Apache-2.0 作品，见 `vendor/chrome-devtools-mcp/LICENSE`。

