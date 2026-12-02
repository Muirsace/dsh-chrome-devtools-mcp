/**
 * On-demand tool set for Google's Chrome DevTools MCP server.
 *
 * Google's server can start with only some tool categories enabled and applies
 * category changes live when a config file changes (--config ... --watchConfig),
 * answering with `notifications/tools/list_changed`. DSH's MCP client re-syncs
 * its tool registration on that notification, so tools can appear and disappear
 * between two model steps of the same turn.
 *
 * This Host half stages the server and its config under a stable per-user
 * directory (config.stateDir), then exposes one switch tool, `chrome_toolset`.
 * It is the only Chrome tool present while every category is off, which keeps
 * the 33 DevTools tool schemas out of the prompt until a task asks for them.
 *
 * Staging happens in `apply`, and the patch inserts this row before the MCP
 * client row, so the staged server and config exist before the client spawns.
 *
 * It also registers the bundled `chrome-devtools` skill on `ctx.skills` when that
 * registry is present: the switch is a one-line tool, while the operating rules
 * (choose the smallest set, change it one step before use, write artifacts to the
 * temp directory) are long enough to load on demand instead of in every prompt.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE_VERSION = JSON.parse(readFileSync(path.join(HERE, 'package.json'), 'utf8')).version
const VENDOR = path.join(HERE, 'vendor', 'chrome-devtools-mcp')
const SHIPPED_STATE = path.join(HERE, 'state', 'tools.json')
const SKILL_DIR = path.join(HERE, 'skills', 'chrome-devtools')
const SKILL_FILE = path.join(SKILL_DIR, 'SKILL.md')

/** Marks the staging directory as ours, so cleanup can never remove anything else. */
const SENTINEL = '.dsh-chrome-devtools-mcp'

/** Category name → config-file flag, size, and what the category covers. */
const CATEGORIES = [
  { name: 'navigation', flag: 'categoryNavigation', count: 6, use: 'open, list, select, close and wait for pages' },
  { name: 'input', flag: 'categoryInput', count: 9, use: 'click, fill, type, hover, drag, press keys, upload files, dialogs' },
  { name: 'debugging', flag: 'categoryDebugging', count: 10, use: 'snapshot, screenshot, console, evaluate_script, css, logpoints, screencast, lighthouse' },
  { name: 'network', flag: 'categoryNetwork', count: 2, use: 'list network requests, inspect one request' },
  { name: 'performance', flag: 'categoryPerformance', count: 3, use: 'performance traces and insights' },
  { name: 'memory', flag: 'categoryMemory', count: 1, use: 'heap snapshot' },
  { name: 'emulation', flag: 'categoryEmulation', count: 2, use: 'device and viewport emulation' },
]

const PRESETS = {
  browse: ['navigation', 'input'],
  inspect: ['debugging', 'network'],
  perf: ['performance', 'memory'],
  all: CATEGORIES.map((category) => category.name),
}

/** One tool per category, used to observe when the MCP client has re-synced. */
const PROBE = {
  navigation: 'mcp__chrome-devtools__navigate_page',
  input: 'mcp__chrome-devtools__click',
  debugging: 'mcp__chrome-devtools__take_snapshot',
  network: 'mcp__chrome-devtools__list_network_requests',
  performance: 'mcp__chrome-devtools__performance_start_trace',
  memory: 'mcp__chrome-devtools__take_heapsnapshot',
  emulation: 'mcp__chrome-devtools__emulate',
}

const NAMES = CATEGORIES.map((category) => category.name)
const COUNTS = Object.fromEntries(CATEGORIES.map((category) => [category.name, category.count]))
const TOTAL = CATEGORIES.reduce((sum, category) => sum + category.count, 0)

/** Set by apply(); the staged config file the MCP server watches. */
let statePath

/** Counts apply() calls so a disposed generation can tell reload from removal. */
let mounts = 0

const description = [
  'Turn Chrome DevTools tool categories on or off. Only enabled categories are sent to you, so enable what the task needs and disable it when done.',
  `Categories: ${CATEGORIES.map((c) => `${c.name} ${c.count} (${c.use})`).join('; ')}.`,
  'Presets: browse = navigation+input; inspect = debugging+network; perf = performance+memory; all = everything.',
  `Default: ${PRESETS.browse.join('+')} (${PRESETS.browse.reduce((n, name) => n + COUNTS[name], 0)} of ${TOTAL}).`,
  'Call with no arguments for the current state. Changes apply immediately, to the next step of this turn.',
].join('\n')

const parameters = {
  type: 'object',
  properties: {
    enable: {
      type: 'array',
      items: { type: 'string', enum: NAMES },
      description: 'Categories to turn on.',
    },
    disable: {
      type: 'array',
      items: { type: 'string', enum: NAMES },
      description: 'Categories to turn off.',
    },
    preset: {
      type: 'string',
      enum: Object.keys(PRESETS),
      description: 'Set the whole tool set to one preset, turning off every other category.',
    },
  },
  additionalProperties: false,
}

const output = {
  schema: {
    type: 'object',
    properties: {
      enabled: { type: 'array', items: { type: 'string' } },
      toolCount: { type: 'number' },
      live: { type: 'boolean' },
      summary: { type: 'string' },
    },
    required: ['enabled', 'toolCount', 'live', 'summary'],
    additionalProperties: false,
  },
  render(args, value) {
    return [{ type: 'text', text: value.summary }]
  },
}

/**
 * Copies the vendored server and seeds the config file under `stateDir`.
 * Returns the config path the server watches.
 */
function stage(stateDir) {
  const serverDir = path.join(stateDir, 'server')
  const stampPath = path.join(serverDir, '.staged-version')
  let staged = ''
  try {
    staged = readFileSync(stampPath, 'utf8').trim()
  } catch {
    staged = ''
  }
  if (staged !== PACKAGE_VERSION || !existsSync(path.join(serverDir, 'out'))) {
    rmSync(serverDir, { recursive: true, force: true })
    mkdirSync(stateDir, { recursive: true })
    cpSync(VENDOR, serverDir, { recursive: true })
    writeFileSync(stampPath, `${PACKAGE_VERSION}\n`, 'utf8')
  }

  writeFileSync(path.join(stateDir, SENTINEL), 'owned by dsh-chrome-devtools-mcp\n', 'utf8')
  const configPath = path.join(stateDir, 'tools.json')
  if (!existsSync(configPath)) writeFileSync(configPath, readFileSync(SHIPPED_STATE, 'utf8'), 'utf8')
  return configPath
}

/** @returns {Record<string, boolean>} category name → enabled */
function readState() {
  let raw = {}
  try {
    raw = JSON.parse(readFileSync(statePath, 'utf8'))
  } catch {
    raw = {}
  }
  return Object.fromEntries(CATEGORIES.map((category) => [category.name, raw[category.flag] === true]))
}

/** Writes the config the MCP server watches. */
function writeState(state) {
  const payload = {}
  for (const category of CATEGORIES) payload[category.flag] = state[category.name] === true
  const temporary = `${statePath}.tmp`
  writeFileSync(temporary, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  renameSync(temporary, statePath)
}

function summarize(state) {
  const enabled = NAMES.filter((name) => state[name])
  const toolCount = enabled.reduce((sum, name) => sum + COUNTS[name], 0)
  const lines = [
    `Chrome DevTools tool set: ${enabled.length ? enabled.map((name) => `${name}(${COUNTS[name]})`).join(', ') : 'no categories'} — ${toolCount}/${TOTAL} tools.`,
  ]
  const off = NAMES.filter((name) => !state[name])
  if (off.length) lines.push(`Off: ${off.map((name) => `${name}(${COUNTS[name]})`).join(', ')}.`)
  lines.push(`Presets: ${Object.keys(PRESETS).join(' / ')}. Turn categories off when the task is done to reclaim context.`)
  return { enabled, toolCount, lines }
}

/** Polls the live tool registry so the result reports whether the switch took effect. */
async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (predicate()) return true
    if (Date.now() >= deadline) return false
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

function knownTools(ctx) {
  try {
    return new Set(ctx.tools.definitions().map((definition) => definition.name))
  } catch {
    return new Set()
  }
}

/** Removes only a directory this plugin created, never the package itself. */
function dropStaged(stateDir) {
  try {
    if (path.resolve(stateDir) === path.resolve(HERE)) return
    if (!existsSync(path.join(stateDir, SENTINEL))) return
    rmSync(stateDir, { recursive: true, force: true })
  } catch {
    // A still-running server process can hold the files; the second pass retries.
  }
}

/**
 * Reads the bundled skill, whose file is also a valid on-disk skill an official
 * filesystem provider would discover. A damaged file must not take the plugin
 * down, so it returns undefined and the caller logs instead of throwing.
 */
function loadSkill() {
  try {
    const raw = readFileSync(SKILL_FILE, 'utf8')
    const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
    if (!front) return undefined
    const fields = {}
    for (const line of front[1].split(/\r?\n/)) {
      const colon = line.indexOf(':')
      if (colon <= 0) continue
      const key = line.slice(0, colon).trim()
      const value = line.slice(colon + 1).trim().replace(/^(['"])([\s\S]*)\1$/, '$2')
      if (key && value) fields[key] = value
    }
    const content = raw.slice(front[0].length).trim()
    if (!fields.name || !fields.description || !content) return undefined
    return {
      name: fields.name,
      description: fields.description,
      whenToUse: fields.whenToUse,
      content,
      path: SKILL_FILE,
      source: 'bundled',
      resourceBase: { kind: 'directory', path: SKILL_DIR },
    }
  } catch {
    return undefined
  }
}

export const inject = ['tools']

export function apply(ctx, config) {
  const fallback = process.env.LOCALAPPDATA || process.env.USERPROFILE || process.cwd()
  const stateDir = typeof config?.stateDir === 'string' && config.stateDir ? config.stateDir : path.join(fallback, 'dsh-chrome-devtools-mcp')

  try {
    statePath = stage(stateDir)
  } catch (error) {
    statePath = path.join(stateDir, 'tools.json')
    ctx.logger?.error?.(`chrome-devtools: could not stage the server under ${stateDir}: ${error}`)
  }

  // The skill registry is host-wide, but the tool set must survive a profile
  // without it, so this is a soft lookup instead of an `inject` dependency.
  const skills = typeof ctx.get === 'function' ? ctx.get('skills') : undefined
  if (skills?.register) {
    const skill = loadSkill()
    if (skill) ctx.effect(() => skills.register(skill))
    else ctx.logger?.warn?.('chrome-devtools: skills/chrome-devtools/SKILL.md is missing or malformed; the bundled skill was not registered.')
  }

  // A reload mounts a new generation, so a disposed generation that is never
  // replaced means the bundle was disabled or uninstalled: drop the staged copy
  // then, and an uninstall leaves nothing behind outside the profile either.
  const generation = ++mounts
  ctx.effect(() => () => {
    const drop = () => {
      if (mounts !== generation) return
      dropStaged(stateDir)
    }
    for (const delay of [3000, 8000]) {
      const timer = setTimeout(drop, delay)
      timer.unref?.()
    }
  })

  const initial = readState()
  const initialSummary = summarize(initial)
  ctx.logger?.info?.(
    `chrome-devtools: ${initialSummary.toolCount}/${TOTAL} tools enabled (${initialSummary.enabled.join(', ') || 'none'})`,
  )

  ctx.effect(() =>
    ctx.tools.register(
      {
        name: 'chrome_toolset',
        description,
        parameters,
        output,
        async execute(args) {
          if (!statePath) throw new Error('chrome-devtools: the server is not staged; check the plugin log.')
          const wanted = args && typeof args === 'object' ? args : {}
          const invalid = Object.keys(wanted).filter((key) => !['enable', 'disable', 'preset'].includes(key))
          if (invalid.length) throw new Error(`Unknown argument(s): ${invalid.join(', ')}. Use enable, disable or preset.`)

          const asList = (value, field) => {
            if (value === undefined) return []
            if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
              throw new Error(`${field} must be an array of category names.`)
            }
            const unknown = value.filter((item) => !NAMES.includes(item))
            if (unknown.length) throw new Error(`Unknown categor${unknown.length > 1 ? 'ies' : 'y'}: ${unknown.join(', ')}. Known: ${NAMES.join(', ')}.`)
            return value
          }

          const enable = asList(wanted.enable, 'enable')
          const disable = asList(wanted.disable, 'disable')
          const preset = wanted.preset
          if (preset !== undefined && (enable.length || disable.length)) {
            throw new Error('Use preset alone, or enable/disable; they cannot be combined.')
          }
          if (preset !== undefined && !(preset in PRESETS)) {
            throw new Error(`Unknown preset: ${preset}. Known: ${Object.keys(PRESETS).join(', ')}.`)
          }

          const before = readState()
          const next = preset === undefined ? { ...before } : Object.fromEntries(NAMES.map((name) => [name, PRESETS[preset].includes(name)]))
          for (const name of enable) next[name] = true
          for (const name of disable) next[name] = false

          const changed = NAMES.some((name) => before[name] !== next[name])
          if (changed) writeState(next)

          const after = changed ? next : before
          const { enabled, toolCount, lines } = summarize(after)

          let live = true
          if (changed) {
            const expected = NAMES.filter((name) => after[name])
            const absent = NAMES.filter((name) => !after[name])
            live = await waitFor(() => {
              const tools = knownTools(ctx)
              return expected.every((name) => tools.has(PROBE[name])) && absent.every((name) => !tools.has(PROBE[name]))
            })
            lines.push(
              live
                ? 'Applied: the new tool set is callable from the next step.'
                : 'The server has not refreshed within 5s. The new tool set applies from the next model step, or after the session reconnects.',
            )
          }

          return { enabled, toolCount, live, summary: lines.join('\n') }
        },
      },
      {},
    ),
  )
}
