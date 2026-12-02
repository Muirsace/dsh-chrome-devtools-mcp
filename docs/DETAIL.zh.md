在会话输入框里直接输入；命令不会发给模型，也不进入工具列表。每条命令单独一段，可直接复制。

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

回退到上一个版本：

```text
/chrome-devtools rollback
```

一次更新做的事：查版本 → 下载 tarball → 校验 npm 公布的 sha512 → 解压到
`~/.dsh/chrome-devtools-mcp/versions/<版本>` → 用随包的 Node 跑一次 `--version` 确认能启动 →
原子写 `state.json` → `mcpManager.restart('chrome-devtools')` 只重启这一个服务器 → 确认连上并报告工具数。
**切换后连不上会自动回滚**到上一个版本并再次重启。
