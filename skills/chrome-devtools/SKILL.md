---
name: chrome-devtools
description: Drive the user's own signed-in Chrome through Google's Chrome DevTools MCP server in DSH — inspect pages, click and fill real forms, run scripts, read console and network traffic, take screenshots, traces and heap snapshots, and emulate devices. Use when a task needs a live browser page instead of an HTTP fetch.
whenToUse: The task involves a real page in Chrome — reproducing a UI bug, clicking or filling a form, reading console errors or network requests, capturing a screenshot, profiling performance, or checking a layout at another viewport size.
---

# Chrome DevTools

The Chrome tools are named `mcp__chrome-devtools__*`. Only the enabled tool
categories are in your tool list, and `chrome_toolset` decides which ones you
have. Call `chrome_toolset` before the first Chrome tool.

## Choose the tool set first

| Call | Tool set |
| --- | --- |
| `preset: "browse"` (default) | navigation 6 + input 9 |
| `preset: "inspect"` | debugging 10 + network 2 |
| `preset: "perf"` | performance 3 + memory 1 |
| `preset: "all"` | all 33 |
| `enable: ["network"]` / `disable: ["input"]` | one category: `navigation`, `input`, `debugging`, `network`, `performance`, `memory`, `emulation` |

Pick the smallest set that covers the task. Disabled categories cost no context,
so go back to `browse` when the browser work is done. `chrome_toolset` with no
arguments reports the current set.

**A changed tool set is callable from your next step, never the same step.**
Do not call a Chrome tool in the same step as `chrome_toolset`: that step still
sees the previous list and fails with `unknown tool`.

## Requirements before the first call

- Chrome is already running and the user once enabled the remote debugging
  toggle at `chrome://inspect/#remote-debugging`. This drives the user's real
  profile, with their tabs, cookies and logins.
- Never launch Chrome yourself with `--remote-debugging-port`: Chrome 136+
  rejects that flag on the default profile, and the debugging endpoint then does
  not appear at all. Ask the user to start Chrome normally instead.
- If a Chrome tool reports that it cannot find the browser, Chrome is closed.
  Report that; do not try to start it.

## Working habits

- `list_pages`, then `select_page` for an existing tab, or `new_page` for a new
  one. Open a new tab instead of navigating away from a page the user may be
  using.
- `take_snapshot` returns the page as text with element `uid`s; `click`, `fill`,
  `fill_form`, `hover` and `drag` take those `uid`s. Prefer it over
  `take_screenshot` when you need to reason about structure — it is far cheaper.
- `wait_for` with the text you expect is the reliable way to wait for a load,
  a route change, or an asynchronous result.
- `evaluate_script` reads data out of the page (DOM values, globals, fetch
  results) faster than a snapshot; use it for extraction, not for navigation.
- A dialog (`alert`, `confirm`, `prompt`, `beforeunload`) blocks the page until
  `handle_dialog` runs. Enable `input` and handle it before the blocking action.
- `get_console_message` expands one console entry; `list_console_messages` lists
  them. `set_logpoints` works on a later snapshot of the same page.
- `get_css_styles` answers "what computed style does this element have". For a
  layout question at another size, `emulate` or `resize_page` then re-read.
- Traces: `performance_start_trace`, reproduce the behavior, then
  `performance_stop_trace`, and `performance_analyze_insight` on the result.

## Write artifacts to the temp directory

`take_screenshot`, `take_heapsnapshot`, the trace file of
`performance_stop_trace`, and the recording of `screencast_stop` write files;
`upload_file` reads one. Only the OS temp directory is writable — the system temp
path, for example `%TEMP%` on Windows or `$TMPDIR` on macOS and Linux. A
workspace path is rejected with `Access denied`.

## Privacy

Page content, console output, network requests and their bodies, and screenshots
all leave the machine and reach the model. Inspect only what the task needs, and
do not read pages or traffic unrelated to it.
