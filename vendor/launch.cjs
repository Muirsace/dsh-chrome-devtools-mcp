#!/usr/bin/env node
/**
 * Stable entry point for the Chrome DevTools MCP server.
 *
 * The bundle ships Google's server under `vendor/chrome-devtools-mcp`, and the
 * profile's patch starts it through this file instead of naming a version. At
 * start-up the launcher picks the server to run:
 *
 *   state.json names a version, and that version's directory still holds the
 *   entry point  ->  `${DSH_CHROME_DEVTOOLS_HOME:-~/.dsh/chrome-devtools-mcp}`
 *                    `/versions/<version>/out/...`
 *   otherwise    ->  the copy shipped in this package
 *
 * So a server update rewrites one JSON file, and a deleted, corrupt, or
 * half-written state never keeps the server down. Everything after argv[0] is
 * forwarded untouched: the profile passes `--no-usage-statistics --autoConnect`
 * and this file only replaces argv[1] with the real entry point.
 *
 * The launcher runs the chosen server in this same process, so the process tree
 * keeps one node process per server and cancellation reaches the server itself.
 */
'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const ENTRY = path.join('out', 'Default', 'gen', 'src', 'bin', 'chrome-devtools-mcp.js')
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/

function dataHome() {
  const configured = process.env.DSH_CHROME_DEVTOOLS_HOME
  if (typeof configured === 'string' && configured.trim() !== '') return configured.trim()
  return path.join(os.homedir(), '.dsh', 'chrome-devtools-mcp')
}

function bundledEntry() {
  return path.join(__dirname, 'chrome-devtools-mcp', ENTRY)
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

  const entry = path.join(dataHome(), 'versions', version, ENTRY)
  if (fs.existsSync(entry)) return entry

  process.stderr.write(`launch: ${version} is selected but ${entry} is missing; starting the bundled server\n`)
  return bundledEntry()
}

const entry = selectedEntry()
process.argv[1] = entry
import(pathToFileURL(entry).href).catch((error) => {
  process.stderr.write(`launch: cannot start ${entry}\n${(error && error.stack) || error}\n`)
  process.exitCode = 1
})
