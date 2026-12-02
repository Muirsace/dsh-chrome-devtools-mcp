/**
 * Browser half of dsh-chrome-devtools-mcp.
 *
 * Contributes this bundle's row to the Plugins page's `plugins.row.config`
 * slot, keyed `<package>#<row id>`. The page then offers a configure control on
 * the bundle's row; opening it renders the connection-mode form below.
 *
 * Writes go through the `form` the page supplies — `form.state` carries the
 * resolved config, its revision, and whether it is writable, and
 * `form.mutate([{ op: 'set', path, value }], revision)` persists an edit
 * atomically. The Host validates the whole config and reloads the row, which
 * remounts the MCP server with the new connection arguments.
 *
 * Nothing here holds state of its own beyond the draft input and a notice; the
 * Host document stays the only source of truth.
 */
window.__ModuleLoader__.load({
  id: 'dsh-chrome-devtools-mcp',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const DEFAULT_URL = 'http://127.0.0.1:9222'
    const MODES = [
      { id: 'attach', label: '接管已登录的 Chrome', hint: '服务器通过 --autoConnect 连到你正在用的 Chrome；需要先在 chrome://inspect/#remote-debugging 打开远程调试。' },
      { id: 'endpoint', label: '连接指定调试端口', hint: '服务器通过 --browserUrl 连到下面这个地址；那个 Chrome 必须已用 --remote-debugging-port 启动。' },
      { id: 'own', label: '服务器自己启动 Chrome', hint: '不传连接参数：服务器会自己启动一个独立 profile 的 Chrome，与你现在用的浏览器互不影响。' },
    ]

    const style = {
      wrap: { display: 'flex', flexDirection: 'column', gap: '10px', fontSize: '13px', lineHeight: '1.6' },
      rows: { display: 'flex', flexDirection: 'column', gap: '6px' },
      option: (active) => ({
        display: 'flex',
        alignItems: 'flex-start',
        gap: '8px',
        padding: '8px 10px',
        borderRadius: '8px',
        textAlign: 'left',
        font: 'inherit',
        color: 'inherit',
        cursor: 'pointer',
        background: active ? 'rgba(76, 141, 255, 0.12)' : 'transparent',
        border: active ? '1px solid #4C8DFF' : '1px solid rgba(128, 128, 128, 0.35)',
      }),
      dot: (active) => ({
        flex: '0 0 auto',
        width: '12px',
        height: '12px',
        marginTop: '4px',
        borderRadius: '50%',
        border: active ? '4px solid #4C8DFF' : '1px solid rgba(128, 128, 128, 0.7)',
        boxSizing: 'border-box',
      }),
      label: { fontWeight: 600 },
      hint: { opacity: 0.72, fontSize: '12px' },
      urlRow: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' },
      input: {
        flex: '1 1 220px',
        minWidth: '180px',
        padding: '5px 8px',
        borderRadius: '6px',
        border: '1px solid rgba(128, 128, 128, 0.45)',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
      },
      button: (disabled) => ({
        padding: '5px 12px',
        borderRadius: '6px',
        border: '1px solid rgba(128, 128, 128, 0.45)',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.5 : 1,
      }),
      notice: (bad) => ({ fontSize: '12px', color: bad ? '#e5534b' : 'inherit', opacity: bad ? 1 : 0.75 }),
    }

    function configOf(form) {
      const value = form && form.state ? form.state.value : undefined
      return value && typeof value === 'object' ? value : {}
    }

    function modeOf(config) {
      return MODES.some((mode) => mode.id === config.mode) ? config.mode : 'attach'
    }

    function labelOf(id) {
      const found = MODES.find((mode) => mode.id === id)
      return found === undefined ? id : found.label
    }

    function RowConfig({ view, form }) {
      const config = configOf(form)
      const mode = modeOf(config)
      const writable = Boolean(form && form.state && form.state.writable)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)
      const savedUrl = typeof config.browserUrl === 'string' ? config.browserUrl : DEFAULT_URL
      const [url, setUrl] = React.useState(savedUrl)

      React.useEffect(() => {
        setUrl(savedUrl)
      }, [savedUrl])

      const write = async (operations) => {
        if (!writable || busy || !form) return
        setBusy(true)
        setNotice(null)
        try {
          const accepted = await form.mutate(operations, form.state.revision)
          if (accepted === false) setNotice('保存被拒绝：配置可能刚被其他页面改过，请重试。')
        } catch (error) {
          setNotice(`保存失败：${(error && error.message) || error}`)
        } finally {
          setBusy(false)
        }
      }

      if (view === 'summary') return h('span', null, `连接方式：${labelOf(mode)}`)

      if (!form) {
        return h('div', { style: style.wrap },
          h('div', null, `当前连接方式：${labelOf(mode)}`),
          h('div', { style: style.notice(false) }, '这一行的配置在当前环境中不可编辑，请在 cordis.patch.yml 里改这一行的 config。'),
        )
      }

      const choose = (id) => {
        if (id === mode) return
        write([{ op: 'set', path: ['mode'], value: id }])
      }

      return h('div', { style: style.wrap },
        h('div', { style: style.rows }, MODES.map((option) =>
          h('button', {
            key: option.id,
            type: 'button',
            style: style.option(option.id === mode),
            disabled: busy || !writable,
            'aria-pressed': option.id === mode,
            onClick: () => choose(option.id),
          },
            h('span', { style: style.dot(option.id === mode) }),
            h('span', null,
              h('span', { style: style.label }, option.label),
              h('span', { style: { ...style.hint, display: 'block' } }, option.hint),
            ),
          ),
        )),
        h('div', { style: style.urlRow },
          h('span', { style: style.hint }, '调试地址'),
          h('input', {
            style: style.input,
            value: url,
            disabled: busy || !writable,
            spellCheck: false,
            placeholder: DEFAULT_URL,
            onChange: (event) => setUrl(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') write([{ op: 'set', path: ['browserUrl'], value: url.trim() || DEFAULT_URL }])
            },
          }),
          h('button', {
            type: 'button',
            style: style.button(busy || !writable || url.trim() === savedUrl),
            disabled: busy || !writable || url.trim() === savedUrl,
            onClick: () => write([{ op: 'set', path: ['browserUrl'], value: url.trim() || DEFAULT_URL }]),
          }, '保存地址'),
        ),
        h('div', { style: style.hint }, '保存后这一行会重新加载，MCP 服务器随之按新方式连接（工具会短暂消失再回来）。'),
        notice === null ? null : h('div', { style: style.notice(true) }, notice),
        writable ? null : h('div', { style: style.notice(false) }, '当前配置由更高层提供，这一行不能在这里修改。'),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
          name: 'plugins.row.config',
          key: 'dsh-chrome-devtools-mcp#chrome-devtools',
        }, RowConfig))
      },
    }
  },
})
