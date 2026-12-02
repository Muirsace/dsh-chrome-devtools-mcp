Type these in the session composer; they never reach the model and never enter the tool list. Each command has its own block, ready to copy.

Show the effective version, where it comes from, the previous version, and the connection state:

```text
/chrome-devtools status
```

Ask npm whether a newer stable release exists (query only, no install):

```text
/chrome-devtools check
```

Update to the newest stable release; only this MCP server restarts, the package and the profile stay as they are:

```text
/chrome-devtools update
```

Go back to the previous version:

```text
/chrome-devtools rollback
```

What an update does: reads the release, downloads the tarball, verifies npm's published sha512, unpacks it into
`~/.dsh/chrome-devtools-mcp/versions/<version>`, runs `--version` with the bundled Node, writes `state.json`
atomically, restarts only this MCP server with `mcpManager.restart('chrome-devtools')`, and reports the tool count.
**A switch whose server cannot connect rolls back** to the previous version and restarts again.
