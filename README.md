# Chrome DevTools for DeepSeek Harness

把 Google 官方的 [chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp) **原生**接进 DSH：
不套壳、不转协议、不改上游一行代码，装好就得到服务器默认的 33 个浏览器工具，直接驱动你已经登录的 Chrome。

服务器自己还会**热更新**：一条命令从 npm 取最新的稳定版，换上、重启、验证，插件包和 profile 都不动。
而卸载时，插件目录连同下载过的版本一起被删掉，**不留任何文件**。

| 项目 | 值 |
|---|---|
| 服务器 | `chrome-devtools-mcp`，Google 官方 npm 包 |
| 接入方式 | 原生 MCP，由 `ctx.mcpManager` 托管，stdio 直连 |
| 工具 | 33 个，前缀 `mcp__chrome-devtools__*` |
| 运行时 | DSH 自带的 Node 24 |
| 更新 | `/chrome-devtools update`，跟随 npm `latest` |
| 卸载残留 | 无 |

## 它是怎么接进来的

```text
会话 / 模型
   │  工具调用 mcp__chrome-devtools__*
   ▼
DSH MCP 管理器  (ctx.mcpManager)
   │  托管一个标准 MCP 客户端，stdio 连接
   ▼
vendor/launch.cjs
   │  读 .data/state.json：有已下载版本就跑它，否则跑随包的 1.14.0
   ▼
chrome-devtools-mcp（Google 原版，未打补丁）
   │  Chrome DevTools Protocol
   ▼
你的 Chrome
```

插件本身只做三件事（入口 `updater/index.js`）：

1. **注册**：向 `ctx.mcpManager` 注册一个 `chrome-devtools` 服务器条目，DSH 的 mcp-client 把它挂载成工具。
   选用注册而不是静态配置行，是为了让更新后能单独重建这一个服务器，而不必重载整个 profile。
2. **选版本**：`vendor/launch.cjs` 是唯一入口，按 `state.json` 决定跑哪份服务器；状态缺失或损坏时回落到随包版本，
   所以更新失败不会让服务器彻底起不来。
3. **给命令**：注册 `/chrome-devtools`，走 DSH 的 slash command 通道——不发给模型，也不占工具列表。

启动命令行永远不变：

```text
<DSH 自带 node> vendor/launch.cjs --no-usage-statistics --autoConnect
```

## 安装

```powershell
dsh plugin --profile desktop add github:Muirsace/dsh-chrome-devtools-mcp
```

装完在 **Plugins** 页确认该 bundle 已勾选。终端安装不会通知已打开的插件页，按一下页面右上角的 **刷新** 才会出现。

> 在 Web/Desktop 的插件页或 `plugin_manager` 工具里装 `github:` 规格会被 5 秒上限的
> `git ls-remote` 预检查挡住（本机到 github.com 约 7 秒），改用归档 URL 即可：
> `https://github.com/Muirsace/dsh-chrome-devtools-mcp/archive/refs/heads/main.tar.gz`。
>
> 如果之前用**目录**安装过（`link:`），卸载后 `node_modules` 里会留下一个 junction；
> 换成 tarball/归档/git 安装前先删掉它，否则 pnpm 替换该条目时可能顺着 junction 清空源目录。

## 命令

在会话输入框里直接输入；每条命令单独一段，可直接复制。

查看当前生效版本、来源、上一版本与连接状态：

```text
/chrome-devtools status
```

查询 npm 上是否有更新的稳定版（只查询，不安装）：

```text
/chrome-devtools check
```

更新到最新的稳定版；只重启这一个 MCP 服务器，插件包与 profile 不变：

```text
/chrome-devtools update
```

需要钉住某个版本时在命令后写版本号（默认不写，跟 `latest`）：

```text
/chrome-devtools update 1.15.0
```

回退到上一个版本：

```text
/chrome-devtools rollback
```

命令是**两段式**的：先立刻回一行"已开始"，工作完成后在**同一个会话**里再落一行结果。
中间不会有输入框卡住的空档，你随时知道命令被接受了、以及它最终成没成。

## 更新

一次 `update` 做的事：

1. `fetch` 读 npm registry 的 `latest` 标签，比对当前版本；
2. `fetch` 下载 tarball，用 `node:crypto` 校验 npm 公布的 sha512；
3. 系统 `tar` 解压到 `.data/versions/<版本>`；
4. 用 DSH 自带的 Node 跑一次 `--version`，确认新版本能启动；
5. 原子写 `state.json`，把指针切到新版本；
6. `ctx.mcpManager.restart('chrome-devtools')` 只重启这一个服务器，等它 `connected` 并报告工具数。

**连不上就自动回滚**：切换后的连通性检查失败时，指针退回上一版本并再次重启，你不会被留在坏版本上。
只保留当前版 + 上一版（各约 11 MB），更旧的自动删除。

几个刻意的取舍：

- **只认 npm 的 `latest`（稳定版）**，不装预发布；要指定版本只能显式写版本号。
- **不调用 `npm` / `pnpm` 命令**，也不需要 npm 账号：取包、校验、解压全部在 Node 里完成。
  除 DSH 自带的 Node 外，整个更新路径唯一的外部程序是系统 `tar`（Windows 10+ 自带）。
- **不执行上游的任何脚本**，只解压文件并运行服务器本体；解压时拒绝符号链接和特殊文件。
- **随包版本始终可退**：删掉包内的 `.data/`，下一次启动就等于回到随包的 1.14.0。
- 结束时顺带清掉上次被强杀留下的临时文件（根目录的 `server-*.tgz`、`versions/*.staging-*`），
  只清超过 10 分钟的，避免误删另一个正在进行的更新。

## 工具

不传任何 `--category*` 参数，服务器开启它默认的 7 个类别；Chrome 默认关闭的 6 个类别
（PWA、扩展、网络 mock、WebMCP、第三方、WebAuthn）本来就不在 33 个里，这里也不引入。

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

## 卸载：零残留

插件自己的状态**全部**在包目录里，没有第二处：

```text
<profile>/node_modules/dsh-chrome-devtools-mcp/
├── vendor/                随包的服务器 1.14.0（安装时就在）
└── .data/                 运行期唯一会写的地方
    ├── state.json         当前 / 上一版本
    └── versions/<版本>/   从 npm 下载的服务器
```

因此移除插件就是 pnpm 删掉这个目录——`.data/` 随之消失，没有孤儿版本、没有配置、没有缓存。

它**不会**写：

- 用户主目录下的配置（没有 `~/.dsh/chrome-devtools-mcp` 这类目录）；
- `%APPDATA%`、`~/.cache`、系统注册表、环境变量；
- 全局 npm 目录或任何包外路径。

按你的要求保留的只有 DSH 自己的日志和已产生的会话记录——那是 DSH 的，不属于插件。

**停用**（在 Plugins 页取消勾选）只是不再加载插件，包内 `.data/` 原样保留，重新启用后接着用；
**移除**才连目录一起删。两者都不需要你手动清理。

## 开发与发版

本仓库自己的改动流程：

1. **改工作区**：在 `dsh-chrome-devtools-mcp/` 里改代码与文档，必要时升 `package.json` 的 `version`；
2. **上传**：提交并 `git push origin main`；
3. **重装**：`dsh plugin --profile desktop add github:Muirsace/dsh-chrome-devtools-mcp`；
4. **重启 DSH**（仅当改的是插件代码）：已加载的模块不会热替换，重装后必须重启才跑新代码；
   只改 README/文档则无需重启，也没有可感知的行为变化。

## 注意事项

- **产物只能写临时目录**：截图、堆快照、trace、录屏的落盘路径，以及 `upload_file` 读取的路径，只允许操作系统
  临时目录（Windows 上是 `%TEMP%`）；写工作区会以 `Access denied` 失败。
  上游服务器自己也会在系统临时目录建 `chrome-devtools-mcp-*` 工作目录，这是它的行为，插件不接管。
- **第一次连接要在 Chrome 里开开关**：默认 `--autoConnect` 接管你已登录的 Chrome，需要在
  `chrome://inspect/#remote-debugging` 打开远程调试并确认一次。
- **不要自己用 `--remote-debugging-port` 启动 Chrome**：Chrome 136+ 在默认 profile 上会拒绝该参数，调试端点
  反而不出现。要恢复连接，正常重启 Chrome，并重新打开上面的开关。
- 想改成"另开一个带独立 profile 的可见 Chrome"，改 `cordis.patch.yml` 里本插件那一行的 `config.args`：
  `--browserUrl` + `http://127.0.0.1:9222`（先用 `--remote-debugging-port=9222` 启动 Chrome），
  或什么都不加（服务器自己启动可见 Chrome，profile 在 `%USERPROFILE%\.cache\chrome-devtools-mcp\chrome-profile`）。
- **同一时刻只有一个浏览器连接**，所有会话共享。页面内容、控制台、网络数据会作为工具结果发给模型。
- 已关 Google 使用统计（`--no-usage-statistics`）；性能工具的 CrUX 外发默认开着。
- 未启用 `--memoryDebugging`：memory 类别只有 `take_heapsnapshot`，官方的堆快照比对/支配树工具不存在。
- 更新期间服务器会重启，通常 1–3 秒内接上；Windows 上 Chrome 可能要求重新确认一次远程调试。
- 重装/升级插件会连同 `.data/` 一起替换，已下载的服务器版本回到随包基线。更新是可选项，不做也能用。
- 上游若增删或改名工具，工具 schema 前缀会变一次（KV 缓存失效），旧会话里引用旧工具名的权限规则也会失效。
- 上游若改掉 `--autoConnect` / `--no-usage-statistics` 这类参数，试运行（只跑 `--version`）拦不住：
  新版能启动、但握手失败，切换后的连通性检查会发现并**自动回滚**。

## 许可

本包 MIT。`vendor/chrome-devtools-mcp` 是 Google 的 Apache-2.0 作品，见 `vendor/chrome-devtools-mcp/LICENSE`。
