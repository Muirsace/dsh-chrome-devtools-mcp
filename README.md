# Chrome DevTools for DeepSeek Harness

把谷歌官方的 [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) 1.14.0
原样接进 DSH：**没有开关、没有配置文件**，装上就得到服务器默认的 33 个浏览器工具；还多一条命令，
可以把内置的服务器**热更新**到新版本，而不用重装插件。

## 特点

- **服务器随包，可原地更新**：`vendor/chrome-devtools-mcp` 是 npm 上 `chrome-devtools-mcp@1.14.0`
  的逐字节副本。`/chrome-devtools update` 从 npm 取新版本、校验 sha512、装到
  `~/.dsh/chrome-devtools-mcp/versions/`，然后只重启 MCP 服务器 —— 插件包、版本号、profile 都不变。
- **原生 MCP**：`vendor/chrome-devtools-mcp` 是 npm 上 `chrome-devtools-mcp@1.14.0` 的逐字节副本；
  服务器本身运行时不联网，只有你主动执行 `check` / `update` 时才访问 npm。
- **默认即全量**：不传任何 `--category*` 参数，服务器开启它默认的 7 个类别；Chrome 默认关闭的 6 个类别
  （PWA、扩展、网络 mock、WebMCP、第三方、WebAuthn）本来就不在 33 个里，这里也不引入。
- **自带运行时**：用 DSH 安装目录里的 Node 24（`resources/runtime/primary-runtime`），不依赖本机另装的 Node。
- **路径自解析**：服务器命令与启动器路径由插件按自身位置算出来，没有写死的用户名、盘符或 profile 名。
- **由 MCP 管理器托管**：插件把自己注册给 `ctx.mcpManager`，因此服务器可以被单独重建，而不必重载 profile。
- **组件页有自己的身份**：这一行是包内的 `updater` 子路径插件，所以在插件页的「包含的组件」里显示为
  「Chrome DevTools 更新器」，带自己的说明与图标，而不是重复插件本身的标题和文案。

## 命令

在会话输入框里直接输入；命令不会发给模型，也不进入工具列表。下面每行一条，可以直接复制：

```text
/chrome-devtools status
/chrome-devtools check
/chrome-devtools update
/chrome-devtools update 1.13.0
/chrome-devtools rollback
```

| 命令 | 作用 |
|---|---|
| `/chrome-devtools status` | 当前生效版本、来源（随包/已更新）、上一版本、MCP 连接状态与工具数 |
| `/chrome-devtools check` | 查 npm 的 `latest` 是否比当前新，只查询、不安装 |
| `/chrome-devtools update` | 安装 npm 的 `latest` 稳定版并热重启服务器 |
| `/chrome-devtools update 1.13.0` | 安装指定版本（可用来回退或临时尝鲜） |
| `/chrome-devtools rollback` | 退回上一个版本 |

一次更新做的事：查版本 → 下载 tarball → 校验 npm 公布的 sha512 → 解压到
`~/.dsh/chrome-devtools-mcp/versions/<版本>` → 用随包的 Node 跑一次 `--version` 确认能启动 →
原子写 `state.json` → `mcpManager.restart('chrome-devtools')` 只重启这一个服务器 → 确认连上并报告工具数。
**切换后连不上会自动回滚**到上一个版本并再次重启。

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
`cordis.patch.yml` 里本插件那一行的 `config.args` 改掉：

- `--browserUrl` + `http://127.0.0.1:9222`（先用 `--remote-debugging-port=9222` 启动 Chrome）；
- 或什么都不加（服务器自己启动可见 Chrome，profile 在 `%USERPROFILE%\.cache\chrome-devtools-mcp\chrome-profile`）。

## 更新细节

- 启动入口是 `vendor/launch.cjs`：它读 `state.json` 决定跑哪份服务器，没有状态、状态损坏、目录缺失时
  都回落到随包版本，所以服务器不会因为更新失败而彻底起不来。
- 只保留当前 + 上一版（各约 11 MB），更旧的自动删除；删掉整个 `~/.dsh/chrome-devtools-mcp/`
  就等于回到随包版本。
- 每次 `update` 开头会清掉上次中断（强杀、断电）留下的临时文件：根目录的 `server-*.tgz` 和
  `versions/*.staging-*`。只清超过 10 分钟的，避免误删另一个正在进行的更新。
- 不执行上游的任何脚本，只解压文件并运行服务器本体；解压时拒绝符号链接和特殊文件。
- 更新需要系统 `tar`（Windows 10+ 自带）和网络；不需要 npm 账号，也不需要重新安装插件。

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
- 更新期间服务器会重启，通常 1–3 秒内接上；Windows 上 Chrome 可能要求重新确认一次远程调试。
- 上游若增删或改名工具，工具 schema 前缀会变一次（KV 缓存失效），旧会话里引用旧工具名的权限规则也会失效。
- 上游若改掉 `--autoConnect` / `--no-usage-statistics` 这类参数，试运行（只跑 `--version`）拦不住：新版能启动、但握手失败，
  切换后的连通性检查会发现并**自动回滚**，所以仍然不会把你留在坏版本上。
- `check` / `update` 只认 npm 的 `latest` 标签（稳定版）；要装预发布版本只能显式写版本号。

## 停用

在 **Plugins** 页关掉或移除本插件，`mcp__chrome-devtools__*` 工具立刻消失，浏览器连接释放。

## 许可

本包 MIT。`vendor/chrome-devtools-mcp` 是 Google 的 Apache-2.0 作品，见 `vendor/chrome-devtools-mcp/LICENSE`。
