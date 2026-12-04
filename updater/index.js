/**
 * Host half of dsh-chrome-devtools-mcp.
 *
 * The bundle ships Google's `chrome-devtools-mcp` build under
 * `vendor/chrome-devtools-mcp` and starts it through `vendor/launch.cjs`. This
 * plugin adds the one operation a configuration cannot express: replacing that
 * server with a newer npm release while the bundle itself stays untouched.
 *
 *   /chrome-devtools status              what runs now, and where it came from
 *   /chrome-devtools check               is npm's `latest` newer than the running server
 *   /chrome-devtools update [version]    install it, then restart the MCP server
 *   /chrome-devtools rollback            go back to the previous version
 *
 * Every working command answers before its operation settles and reports the
 * outcome as a second command row in the same Session. A command result renders
 * only once its handler settles, so a 20–60 s update — or any slow round trip —
 * would otherwise look like nothing happened. Both rows are ordinary
 * `command/run` … `command/done` pairs; the model sees neither.
 *
 * State lives inside the package, so removing the bundle removes it too:
 *
 *   <package>/.data
 *     state.json               { currentVersion, previousVersion, updatedAt }
 *     versions/<version>/      one full npm package per installed version
 *
 * `launch.cjs` reads `currentVersion`; nothing else in the package changes, and
 * deleting `.data` falls back to the server shipped in the package. A reinstall
 * or upgrade replaces the package directory and therefore discards it as well.
 */

import { spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const PACKAGE = 'chrome-devtools-mcp'
const SERVER_NAME = 'chrome-devtools'
const COMMAND_NAME = 'chrome-devtools'
const REGISTRY = 'https://registry.npmjs.org'
/** The layout every published build so far has used, as a last resort. */
const FALLBACK_ENTRY = path.join('out', 'Default', 'gen', 'src', 'bin', 'chrome-devtools-mcp.js')
const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/
// This file is the `dsh-chrome-devtools-mcp/updater` subpath plugin, so the
// package root — where vendor/ lives — is one directory up.
const PACKAGE_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const RESTART_TIMEOUT_MS = 60_000
const DEFAULT_ARGS = ['--no-usage-statistics', '--autoConnect']
/** Debris of an interrupted update; anything younger is left to its own run. */
const LEFTOVER_AGE_MS = 10 * 60 * 1000
const TARBALL_LEFTOVER = /^server-\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?-\d+-\d+\.tgz$/
const STAGING_LEFTOVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?\.staging-\d+-\d+$/
const HELP = [
  '/chrome-devtools status — 当前生效的服务器版本与连接状态',
  '/chrome-devtools check — 查询 npm 上是否有更新的服务器版本',
  '/chrome-devtools update [版本] — 下载、校验并热重启到该版本（默认最新稳定版）',
  '/chrome-devtools rollback — 退回到上一个版本',
].join('\n')

export const inject = ['commands', 'mcpManager']

export function apply(ctx, config) {
  const args = Array.isArray(config?.args) ? config.args.map((arg) => String(arg)) : [...DEFAULT_ARGS]

  // The manager owns this server, not a statically composed dsh-mcp-client row:
  // only a server it owns can be rebuilt at runtime, which is what makes the
  // update effective without reloading the profile.
  ctx.effect(() => ctx.mcpManager.register(SERVER_NAME, registration(args)))

  ctx.effect(() =>
    ctx.commands.register({
      name: COMMAND_NAME,
      description: '热更新本插件内置的 Chrome DevTools MCP 服务器，不更新插件本身',
      input: { hint: 'status | check | update [version] | rollback' },
      handler: (invocation) => run(ctx, invocation),
    }),
  )
}

/** The server the manager mounts; `launch.cjs` decides which version it runs. */
function registration(args) {
  const runtime = nodeRuntime()
  const entry = {
    transport: 'stdio',
    command: runtime.file,
    args: [path.join(PACKAGE_ROOT, 'vendor', 'launch.cjs'), ...args],
    startupTimeoutMs: RESTART_TIMEOUT_MS,
    // The server checks npm for a newer release at start-up and caches the
    // answer under ~/.cache; the update command owns that check instead.
    env: { ...runtime.env, CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' },
  }
  return entry
}

let busy = false
/** The outcome waiting for its own command row. Filled and consumed one at a time. */
let pendingReceipt = null
/** Serializes report rows so two Sessions cannot swap their receipts. */
let reportQueue = Promise.resolve()

/** What the user sees the instant a command is accepted, before any work starts. */
const ACK = {
  status: () => '已开始查询服务器状态，结果随后出现。',
  check: () => '已开始查询 npm 上的最新稳定版，结果随后出现。',
  update: (rest) =>
    `已开始更新${rest.length > 0 ? `到 ${rest}` : '到 npm 上的最新稳定版'}：查版本、下载、校验、解压、重启服务器，通常 20–60 秒。完成后这里会出现一条结果，期间可以继续做别的事。`,
  rollback: () => '已开始回滚到上一版本：切换指针并重启服务器，通常几秒。完成后这里会出现一条结果。',
}

async function run(ctx, invocation) {
  const { subcommand, rest } = parseInput(invocation.rawInput)

  // The outcome of an acknowledged operation arrives as its own command line.
  // `done` / `failed` take no argument: the text comes from the receipt slot, so
  // the echoed command line does not repeat the whole result.
  if (subcommand === 'done' || subcommand === 'failed') {
    const receipt = pendingReceipt
    pendingReceipt = null
    if (receipt === null) return failure('没有待报告的结果')
    return subcommand === 'done' ? success(receipt.text) : failure(receipt.text)
  }

  if (subcommand === 'help') return success(HELP)
  if (!Object.hasOwn(ACK, subcommand)) {
    return failure(`未知的子命令 "${subcommand}"。\n${HELP}`)
  }

  const exclusive = subcommand === 'update' || subcommand === 'rollback'
  if (exclusive) {
    if (busy) return failure('已有一个更新操作在进行，等它结束后再试。')
    busy = true
  }

  void finish(ctx, invocation.agent, subcommand, rest)
  return success(ACK[subcommand](rest))
}

/** Split `rawInput` into its subcommand token and the verbatim remainder. */
function parseInput(rawInput) {
  const text = rawInput.replace(/^\s+/, '')
  const match = /^(\S+)(?:\s+([\s\S]*))?$/.exec(text)
  if (match === null) return { subcommand: 'status', rest: '' }
  return { subcommand: match[1], rest: (match[2] ?? '').replace(/\s+$/, '') }
}

/**
 * Run the acknowledged command to completion, detached from the dispatching UI
 * request: a closed page or a browser timeout must not abort a download or leave
 * the pointer half-switched. The result is reported afterwards.
 */
async function finish(ctx, agent, subcommand, rest) {
  let text
  let failed = false
  try {
    switch (subcommand) {
      case 'status':
        text = await status(ctx)
        break
      case 'check':
        text = await check(undefined)
        break
      case 'update':
        text = await update(ctx, undefined, rest.length > 0 ? rest : undefined)
        break
      case 'rollback':
        text = await rollback(ctx, undefined)
        break
    }
  } catch (error) {
    text = `Chrome DevTools 操作失败：${messageOf(error)}`
    failed = true
  } finally {
    if (subcommand === 'update' || subcommand === 'rollback') busy = false
  }
  await report(ctx, agent, text, failed)
}

const REPORT_TIMEOUT_MS = 10_000

/**
 * Append the outcome as its own command row in the Session that started the
 * operation. `execute` writes an ordinary `command/run` … `command/done` pair,
 * so the result renders like any other command and survives reloads. A closed
 * Session or a disposed agent drops its receipt; the operation itself already
 * finished, so there is nothing to retry.
 */
function report(ctx, agent, text, failed) {
  reportQueue = reportQueue
    .then(async () => {
      pendingReceipt = { text, failed }
      try {
        await ctx.commands.execute(
          agent,
          `/chrome-devtools ${failed ? 'failed' : 'done'}`,
          [],
          AbortSignal.timeout(REPORT_TIMEOUT_MS),
        )
      } finally {
        pendingReceipt = null
      }
    })
    .catch(() => {})
  return reportQueue
}
const success = (text) => ({ kind: 'success', text })
const failure = (text) => ({ kind: 'error', text })

// ---------------------------------------------------------------- file layout

const dataHome = () => path.join(PACKAGE_ROOT, '.data')
const statePath = () => path.join(dataHome(), 'state.json')
const versionsDir = () => path.join(dataHome(), 'versions')
const versionDir = (version) => path.join(versionsDir(), version)
const bundledRoot = () => path.join(PACKAGE_ROOT, 'vendor', PACKAGE)
/**
 * The runnable entry point of one extracted package, resolved from the same
 * `bin` field the launcher reads, or undefined when the package has none.
 */
async function entryOf(root) {
  const manifest = await readJson(path.join(root, 'package.json'))
  const bin = manifest?.bin
  const relative = typeof bin === 'string' ? bin : bin?.['chrome-devtools-mcp']
  if (typeof relative === 'string') {
    const normalized = path.normalize(relative)
    const escapes = path.isAbsolute(normalized) || normalized.split(/[\\/]/).includes('..')
    if (!escapes) {
      const candidate = path.join(root, normalized)
      if (fs.existsSync(candidate)) return candidate
    }
  }
  const fallback = path.join(root, FALLBACK_ENTRY)
  return fs.existsSync(fallback) ? fallback : undefined
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'))
  } catch {
    return undefined
  }
}

function versionOf(value) {
  return typeof value === 'string' && VERSION_PATTERN.test(value) ? value : null
}

async function readState() {
  const raw = await readJson(statePath())
  if (raw === undefined || raw === null || typeof raw !== 'object') return {}
  return {
    currentVersion: versionOf(raw.currentVersion),
    previousVersion: versionOf(raw.previousVersion),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  }
}

async function writeState(state) {
  await fsp.mkdir(dataHome(), { recursive: true })
  const file = statePath()
  const temporary = `${file}.${process.pid}.tmp`
  const body = { currentVersion: state.currentVersion ?? null, previousVersion: state.previousVersion ?? null }
  if (state.updatedAt !== undefined) body.updatedAt = state.updatedAt
  await fsp.writeFile(temporary, `${JSON.stringify(body, null, 2)}\n`, 'utf8')
  await fsp.rename(temporary, file)
}

async function packagedVersion() {
  const manifest = await readJson(path.join(bundledRoot(), 'package.json'))
  return versionOf(manifest?.version) ?? 'unknown'
}

/** The server a fresh start would run right now. */
async function currentServer() {
  const state = await readState()
  const packaged = await packagedVersion()
  const selected = state.currentVersion
  if (selected && (await entryOf(versionDir(selected))) !== undefined) {
    return { version: selected, source: 'downloaded', root: versionDir(selected), state, packaged }
  }
  return { version: packaged, source: 'packaged', root: bundledRoot(), state, packaged }
}

// ------------------------------------------------------------------- processes

function exec(file, args, { timeoutMs = 120_000, signal, env } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(file, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: env ? { ...process.env, ...env } : process.env,
      })
    } catch (error) {
      resolve({ code: null, stdout: '', stderr: '', error })
      return
    }
    let stdout = ''
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolve(result)
    }
    const abort = () => {
      child.kill('SIGKILL')
      finish({ code: null, stdout, stderr, aborted: true })
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish({ code: null, stdout, stderr, timedOut: true })
    }, timeoutMs)
    signal?.addEventListener('abort', abort, { once: true })
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', (error) => finish({ code: null, stdout, stderr, error }))
    child.on('close', (code) => finish({ code, stdout, stderr }))
  })
}

/** The Node 24 that ships with DeepSeek Harness, or this process as Node. */
function nodeRuntime() {
  if (process.resourcesPath) {
    const shipped = path.join(
      process.resourcesPath,
      'runtime',
      'primary-runtime',
      'dependencies',
      'node',
      'bin',
      process.platform === 'win32' ? 'node.exe' : 'node',
    )
    if (fs.existsSync(shipped)) return { file: shipped, env: undefined }
  }
  return { file: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }
}

async function entryVersion(root, signal) {
  const entry = await entryOf(root)
  if (entry === undefined) throw new Error('这个包里没有可用的入口文件：package.json 的 bin 没有指向存在的文件')
  const runtime = nodeRuntime()
  const result = await exec(runtime.file, [entry, '--version'], {
    timeoutMs: 30_000,
    signal,
    // The entry runs its own start-up update check before parsing `--version`,
    // which would write a cache file outside the package.
    env: { ...runtime.env, CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: '1' },
  })
  if (result.timedOut) throw new Error(`新版本在 30 秒内没有响应 --version：${outputSummary(result)}`)
  if (result.aborted) throw new Error('已取消')
  if (result.error) throw new Error(`新版本无法启动：${result.error.message}`)
  if (result.code !== 0) throw new Error(`新版本启动失败（退出码 ${result.code}）：${outputSummary(result)}`)
  return result.stdout.trim().split(/\r?\n/)[0].trim()
}

const outputSummary = (result) => (result.stderr.trim() || result.stdout.trim() || '没有输出').slice(0, 800)

// -------------------------------------------------------------------- registry

function timeoutSignal(signal, ms) {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

async function release(version, signal) {
  const url = `${REGISTRY}/${PACKAGE}/${version ?? 'latest'}`
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: timeoutSignal(signal, 30_000),
  })
  if (!response.ok) throw new Error(`npm registry 返回 ${response.status}：${url}`)
  const body = await response.json()
  const resolved = versionOf(body?.version)
  const tarball = body?.dist?.tarball
  if (!resolved) throw new Error(`npm registry 没有给出可用的版本号：${JSON.stringify(body?.version)}`)
  if (typeof tarball !== 'string' || !tarball.startsWith('https://')) {
    throw new Error('npm registry 没有给出 https 下载地址')
  }
  return {
    version: resolved,
    tarball,
    integrity: typeof body?.dist?.integrity === 'string' ? body.dist.integrity : undefined,
    unpackedSize: typeof body?.dist?.unpackedSize === 'number' ? body.dist.unpackedSize : undefined,
    engines: typeof body?.engines?.node === 'string' ? body.engines.node : undefined,
  }
}

async function download(meta, signal) {
  const response = await fetch(meta.tarball, { signal: timeoutSignal(signal, 180_000) })
  if (!response.ok) throw new Error(`下载失败：${response.status} ${meta.tarball}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (meta.integrity) {
    const [algorithm, expected] = String(meta.integrity).split('-', 2)
    if (!algorithm || !expected) throw new Error(`无法识别的 integrity：${meta.integrity}`)
    const actual = crypto.createHash(algorithm).update(bytes).digest('base64')
    if (actual !== expected) {
      throw new Error(`校验失败：tarball 的 ${algorithm} 与 npm registry 公布的不一致；已丢弃这份下载`)
    }
  }
  return bytes
}

// ------------------------------------------------------------------ extraction

async function assertPlainTree(root) {
  const stack = [root]
  while (stack.length > 0) {
    const directory = stack.pop()
    let entries
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true })
    } catch (error) {
      throw new Error(`解压结果无法读取：${error.message}`)
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name)
      if (entry.isSymbolicLink()) throw new Error(`拒绝符号链接：${full}`)
      if (entry.isDirectory()) stack.push(full)
      else if (!entry.isFile()) throw new Error(`拒绝特殊文件：${full}`)
    }
  }
}

async function materialize(meta, bytes, signal) {
  const target = versionDir(meta.version)
  if ((await entryOf(target)) !== undefined) return target

  const staging = `${target}.staging-${process.pid}-${Date.now()}`
  const tarball = path.join(dataHome(), `server-${meta.version}-${process.pid}-${Date.now()}.tgz`)
  await fsp.mkdir(staging, { recursive: true })
  try {
    await fsp.writeFile(tarball, bytes)
    const extracted = await exec('tar', ['-xzf', tarball, '-C', staging, '--strip-components=1'], {
      timeoutMs: 180_000,
      signal,
    })
    if (extracted.error) throw new Error(`无法运行 tar：${extracted.error.message}`)
    if (extracted.code !== 0) {
      throw new Error(`解压失败（退出码 ${extracted.code}）：${outputSummary(extracted)}`)
    }
    await assertPlainTree(staging)
    const manifest = await readJson(path.join(staging, 'package.json'))
    if (manifest?.name !== PACKAGE) throw new Error(`解压结果不是 ${PACKAGE}：${JSON.stringify(manifest?.name)}`)
    if (manifest?.version !== meta.version) {
      throw new Error(`解压出的版本是 ${manifest?.version}，与请求的 ${meta.version} 不一致`)
    }
    if ((await entryOf(staging)) === undefined) {
      throw new Error('解压结果里找不到入口文件：package.json 的 bin 没有指向存在的文件')
    }
    await fsp.rm(target, { recursive: true, force: true })
    await fsp.rename(staging, target)
    return target
  } catch (error) {
    await fsp.rm(staging, { recursive: true, force: true })
    throw error
  } finally {
    await fsp.rm(tarball, { force: true })
  }
}

async function pruneVersions(keep) {
  let names
  try {
    names = await fsp.readdir(versionsDir())
  } catch {
    return []
  }
  const removed = []
  for (const name of names) {
    if (keep.has(name)) continue
    await fsp.rm(path.join(versionsDir(), name), { recursive: true, force: true })
    removed.push(name)
  }
  return removed
}

/**
 * Remove the debris a killed update leaves behind: the downloaded tarball and an
 * extraction staging directory whose rename never happened. A host process that
 * dies between writing and cleaning never runs its `finally`, and neither name is
 * ever referenced by `state.json`, so sweeping them is safe. Only entries older
 * than LEFTOVER_AGE_MS are touched, so an update that is genuinely in flight in
 * another process keeps its files.
 */
async function sweepLeftovers() {
  const removed = []
  const cutoff = Date.now() - LEFTOVER_AGE_MS
  const sweep = async (directory, pattern, directoriesOnly) => {
    let entries
    try {
      entries = await fsp.readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!pattern.test(entry.name)) continue
      if (entry.isDirectory() !== directoriesOnly) continue
      const full = path.join(directory, entry.name)
      try {
        const info = await fsp.stat(full)
        if (info.mtimeMs > cutoff) continue
        await fsp.rm(full, { recursive: directoriesOnly, force: true })
        removed.push(entry.name)
      } catch {
        // Another run may have taken it first; leaving it is harmless.
      }
    }
  }
  await sweep(dataHome(), TARBALL_LEFTOVER, false)
  await sweep(versionsDir(), STAGING_LEFTOVER, true)
  return removed
}

const sweepNote = (removed) =>
  removed.length === 0 ? null : `已清理上次中断留下的临时文件：${removed.join('、')}`

// --------------------------------------------------------------------- restart

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function restartServer(ctx, signal) {
  const manager = ctx.get('mcpManager')
  if (!manager) return { ok: false, reason: '当前 profile 没有 mcpManager，无法热重启服务器' }
  const started = Date.now()
  try {
    await manager.restart(SERVER_NAME)
  } catch (error) {
    return { ok: false, reason: messageOf(error) }
  }
  const deadline = Date.now() + RESTART_TIMEOUT_MS
  let view
  while (Date.now() < deadline) {
    if (signal?.aborted) return { ok: false, reason: '已取消' }
    view = manager.list().find((server) => server.name === SERVER_NAME)
    const state = view?.status?.state
    if (state === 'connected') {
      return { ok: true, toolCount: view.status.toolCount, elapsedMs: Date.now() - started }
    }
    if (state === 'failed') {
      const detail = view.status.lastError ?? view.status.reason ?? ''
      return { ok: false, reason: `服务器没有连上（${state} ${detail}）`.trim() }
    }
    await sleep(400)
  }
  return { ok: false, reason: `等待服务器连上超过 ${RESTART_TIMEOUT_MS / 1000} 秒` }
}

// ------------------------------------------------------------------ subcommands

async function status(ctx) {
  const server = await currentServer()
  const manager = ctx.get('mcpManager')
  const view = manager?.list().find((entry) => entry.name === SERVER_NAME)
  const lines = [
    `随包版本：${server.packaged}`,
    `生效版本：${server.version}（${server.source === 'downloaded' ? '已更新' : '随包'}）`,
    `上一版本：${server.state.previousVersion ?? '无'}`,
    `服务器：${describeStatus(view?.status)}`,
    `数据目录：${dataHome()}`,
  ]
  if (server.state.currentVersion && server.source === 'packaged') {
    lines.push(`注意：state.json 指定了 ${server.state.currentVersion}，但该目录缺失，已回落随包版本`)
  }
  return lines.join('\n')
}

function describeStatus(status) {
  if (!status) return '未注册（检查 mcpManager 是否可用）'
  switch (status.state) {
    case 'connected':
      return `已连接，${status.toolCount} 个工具`
    case 'connecting':
      return `正在连接（第 ${status.attempt} 次）`
    case 'reconnecting':
      return `正在重连（第 ${status.attempt}/${status.maxAttempts} 次）：${status.lastError}`
    case 'failed':
      return `失败：${status.reason ?? ''} ${status.lastError ?? ''}`.trim()
    case 'waiting-credentials':
      return `等待凭据：${status.lastError}`
    case 'disabled':
      return '已禁用'
    case 'closed':
      return '已关闭'
    default:
      return String(status.state)
  }
}

async function check(signal) {
  const server = await currentServer()
  const latest = await release(undefined, signal)
  const lines = [`生效版本：${server.version}（${server.source === 'downloaded' ? '已更新' : '随包'}）`, `npm 最新稳定版：${latest.version}`]
  if (latest.version === server.version) {
    lines.push('已是最新。')
  } else if (compareVersions(latest.version, server.version) > 0) {
    lines.push(`有新版本可用，运行 /chrome-devtools update 安装 ${latest.version}。`)
  } else {
    lines.push('当前版本比 npm 的 latest 更新（手动指定过版本），运行 /chrome-devtools update 可改回最新稳定版。')
  }
  return lines.join('\n')
}

async function update(ctx, signal, requested) {
  if (requested !== undefined && !VERSION_PATTERN.test(requested)) {
    throw new Error(`"${requested}" 不是合法的版本号，例如 1.13.0`)
  }
  const swept = sweepNote(await sweepLeftovers())
  const server = await currentServer()
  const meta = await release(requested, signal)
  if (meta.version === server.version) {
    return [
      `生效版本已经是 ${meta.version}（${server.source === 'downloaded' ? '已更新' : '随包'}），无需更新。`,
      '如需换版本，运行 /chrome-devtools update <版本>；退回上一版用 /chrome-devtools rollback。',
      swept,
    ]
      .filter(Boolean)
      .join('\n')
  }

  if (meta.version === server.packaged) {
    const restarted = await switchTo(ctx, signal, {
      pointer: null,
      previous: server.version,
      label: server.packaged,
      fromLabel: server.version,
      restorePointer: pointerFor(server.version, server.packaged),
    })
    return [
      `已切回随包的 ${meta.version}，不需要下载。`,
      `重启耗时 ${restarted.elapsedMs} ms，当前 ${restarted.toolCount} 个工具。`,
      `上一版本现在是 ${server.version}。`,
      swept,
    ]
      .filter(Boolean)
      .join('\n')
  }

  const bytes = await download(meta, signal)
  const root = await materialize(meta, bytes, signal)
  const reported = await entryVersion(root, signal)
  if (reported !== meta.version) {
    await removeVersion(meta.version)
    throw new Error(`新版本自报版本号 ${reported}，与 npm 公布的 ${meta.version} 不一致；已删除`)
  }

  const restarted = await switchTo(ctx, signal, {
    pointer: meta.version,
    previous: server.version,
    label: meta.version,
    fromLabel: server.version,
    restorePointer: pointerFor(server.version, server.packaged),
  })
  const keep = new Set([meta.version, server.version, server.packaged])
  const removed = await pruneVersions(keep)
  const lines = [
    `服务器已从 ${server.version} 更新到 ${meta.version}。`,
    `重启耗时 ${restarted.elapsedMs} ms，当前 ${restarted.toolCount} 个工具。`,
    '插件包没有改动：版本号、文件、patch 都保持原样。',
    `数据目录保留 ${[...keep].join('、')}，更旧的会自动清理。`,
  ]
  if (removed.length > 0) lines.push(`已清理旧版本：${removed.join('、')}`)
  if (swept !== null) lines.push(swept)
  return lines.join('\n')
}

/** The launcher pointer for a version: the copy shipped in the package is `null`. */
function pointerFor(version, packaged) {
  return version === packaged ? null : version
}

async function switchTo(ctx, signal, { pointer, previous, label, fromLabel, restorePointer }) {
  if (pointer !== null && (await entryOf(versionDir(pointer))) === undefined) {
    throw new Error(`数据目录里没有可用的 ${pointer}（可能已被清理），没有切换`)
  }
  await writeState({ currentVersion: pointer, previousVersion: previous, updatedAt: new Date().toISOString() })
  const restarted = await restartServer(ctx, signal)
  if (restarted.ok) return restarted
  await writeState({ currentVersion: restorePointer, previousVersion: label, updatedAt: new Date().toISOString() })
  const recovered = await restartServer(ctx, signal)
  throw new Error(
    `${label} 没有连上：${restarted.reason}。` +
      (recovered.ok ? `已退回 ${fromLabel}，服务器恢复。` : `退回 ${fromLabel} 后仍然连不上，请重启 DSH。`),
  )
}

async function rollback(ctx, signal) {
  const server = await currentServer()
  if (server.state.previousVersion === null && server.source === 'packaged') {
    return '没有可回滚的版本：当前就是随包版本。'
  }
  const target = server.state.previousVersion ?? server.packaged
  const pointer = pointerFor(target, server.packaged)
  const restorePointer = pointerFor(server.version, server.packaged)
  if (pointer === restorePointer) {
    return `上一版本与当前版本相同（${target}），不需要回滚。`
  }
  const restarted = await switchTo(ctx, signal, {
    pointer,
    previous: server.version,
    label: target,
    fromLabel: server.version,
    restorePointer,
  })
  return [
    `已回滚到 ${target}。`,
    `重启耗时 ${restarted.elapsedMs} ms，当前 ${restarted.toolCount} 个工具。`,
    `上一版本现在是 ${server.version}。`,
  ].join('\n')
}

async function removeVersion(version) {
  await fsp.rm(versionDir(version), { recursive: true, force: true })
}

// ----------------------------------------------------------------------- utils

function compareVersions(left, right) {
  const parse = (value) => String(value).split('-')[0].split('.').map((part) => Number.parseInt(part, 10) || 0)
  const a = parse(left)
  const b = parse(right)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const x = a[index] ?? 0
    const y = b[index] ?? 0
    if (x !== y) return x < y ? -1 : 1
  }
  return 0
}

function messageOf(error) {
  if (error instanceof Error) {
    if (error.name === 'TimeoutError') return '请求超时'
    if (error.name === 'AbortError') return '已取消'
    return error.message
  }
  return String(error)
}
