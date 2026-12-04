#!/usr/bin/env node
/**
 * Stable entry point for the Chrome DevTools MCP server.
 *
 * The bundle ships Google's server under `vendor/chrome-devtools-mcp`, and the
 * profile's patch starts it through this file instead of naming a version. At
 * start-up the launcher picks the server to run:
 *
 *   state.json names a version, and that version's directory still holds a
 *   runnable entry point  ->  `<package>/.data/versions/<version>/`
 *   otherwise             ->  the copy shipped in this package
 *
 * So a server update rewrites one JSON file, and a deleted, corrupt, or
 * half-written state never keeps the server down. Everything after argv[0] is
 * forwarded untouched: the profile passes `--no-usage-statistics --autoConnect`
 * and this file only replaces argv[1] with the real entry point.
 *
 * The entry point is read from the package's own `bin` field rather than
 * hard-coded, because upstream moved it once already (`build/src/bin` before
 * 1.13, `out/Default/gen/src/bin` after). A package whose `bin` no longer names
 * a present file is treated as unusable, so the launcher falls back instead of
 * importing a path that does not exist.
 *
 * The launcher runs the chosen server in this same process, so the process tree
 * keeps one node process per server and cancellation reaches the server itself.
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

/** The layout every published build so far has used, as a last resort. */
const FALLBACK_ENTRY = path.join('out', 'Default', 'gen', 'src', 'bin', 'chrome-devtools-mcp.js')
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/

function dataHome() {
  return path.join(__dirname, '..', '.data')
}

/** The runnable entry point of one extracted package, or undefined. */
function serverEntry(root) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
    const bin = manifest && manifest.bin
    const relative = typeof bin === 'string' ? bin : bin && bin['chrome-devtools-mcp']
    if (typeof relative === 'string') {
      const normalized = path.normalize(relative)
      const escapes = path.isAbsolute(normalized) || normalized.split(/[\\/]/).includes('..')
      if (!escapes) {
        const candidate = path.join(root, normalized)
        if (fs.existsSync(candidate)) return candidate
      }
    }
  } catch {
    // A missing or unreadable manifest falls through to the known layout.
  }
  const fallback = path.join(root, FALLBACK_ENTRY)
  return fs.existsSync(fallback) ? fallback : undefined
}

function bundledEntry() {
  const root = path.join(__dirname, 'chrome-devtools-mcp')
  return serverEntry(root) ?? path.join(root, FALLBACK_ENTRY)
}

function selectedEntry() {
  let state
  try {
    state = JSON.parse(fs.readFileSync(path.join(dataHome(), 'state.json'), 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') {
      process.stderr.write(`launch: ignoring the unreadable state file (${error.message})\n`)
    }
    return bundledEntry()
  }

  const version = state && typeof state.currentVersion === 'string' ? state.currentVersion : ''
  if (!VERSION.test(version)) return bundledEntry()

  const root = path.join(dataHome(), 'versions', version)
  const entry = serverEntry(root)
  if (entry !== undefined) return entry

  process.stderr.write(`launch: ${version} is selected but ${root} has no runnable entry; starting the bundled server\n`)
  return bundledEntry()
}

// The server checks npm for a newer release at start-up and caches the answer
// under ~/.cache unless this is set. The /chrome-devtools update command owns
// that check, and the package keeps all of its own state beside itself.
process.env.CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS = '1'

const entry = selectedEntry()
process.argv[1] = entry
import(pathToFileURL(entry).href).catch((error) => {
  process.stderr.write(`launch: cannot start ${entry}\n${(error && error.stack) || error}\n`)
  process.exitCode = 1
})
