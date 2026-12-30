/* eslint-disable @typescript-eslint/explicit-function-return-type */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import electron from 'electron'
import {
  buildWinLoginItemArgs,
  extractCustomUserDataArg,
  extractUserDataFromToken,
  formatWinUserDataLoginArg,
  resolveCustomUserDataDir
} from '../main/userDataArgs.ts'

// 1. Unit tests for CLI parsing & Windows Registry argument formatting
assert.equal(
  extractCustomUserDataArg([
    'D:\\Scoop\\apps\\vocap\\current\\Vocap.exe',
    '--user-data-dir=D:\\Scoop\\persist\\vocap\\data'
  ]),
  'D:\\Scoop\\persist\\vocap\\data'
)

assert.equal(
  extractCustomUserDataArg(['D:\\Vocap\\Vocap.exe', '--user-data-dir="D:\\My Apps\\Vocap Data\\"']),
  'D:\\My Apps\\Vocap Data\\'
)

// Space-separated `--user-data-dir <path>`
assert.equal(
  extractCustomUserDataArg(['D:\\Vocap\\Vocap.exe', '--user-data-dir', 'D:\\Portable\\VocapData']),
  'D:\\Portable\\VocapData'
)

// Recovers when Windows shortcut `\"` left a trailing literal quote
assert.equal(
  extractCustomUserDataArg(['Vocap.exe', '--user-data-dir=D:\\Scoop\\persist\\vocap\\data"']),
  'D:\\Scoop\\persist\\vocap\\data'
)

// Empty or missing value falls back to null instead of breaking default userData
assert.equal(extractCustomUserDataArg(['Vocap.exe', '--user-data-dir=']), null)
assert.equal(extractCustomUserDataArg(['Vocap.exe', '--user-data-dir', '--other-flag']), null)
assert.equal(
  extractCustomUserDataArg(['Vocap.exe', '--', '--user-data-dir=D:\\IgnoredAfterDashDash']),
  null
)

// Last occurrence wins (Chromium switch precedence)
assert.equal(
  extractCustomUserDataArg([
    'Vocap.exe',
    '--user-data-dir=D:\\First',
    '--user-data-dir',
    'D:\\Second'
  ]),
  'D:\\Second'
)

// Relative paths resolve against startup cwd so Windows boot (`C:\Windows\System32`) stays valid
assert.equal(
  resolveCustomUserDataDir(['Vocap.exe', '--user-data-dir=.\\data'], {
    platform: 'win32',
    cwd: 'D:\\Portable\\Vocap'
  }),
  'D:\\Portable\\Vocap\\data'
)

// Exact Windows Registry arg formatting (Issue #17 Scoop & spaces & trailing backslash cases)
assert.deepEqual(buildWinLoginItemArgs('D:\\Scoop\\persist\\vocap\\data'), [
  '--user-data-dir="D:\\Scoop\\persist\\vocap\\data"'
])
assert.deepEqual(buildWinLoginItemArgs('D:\\My Folder\\vocap\\data\\'), [
  '--user-data-dir="D:\\My Folder\\vocap\\data"'
])
assert.equal(formatWinUserDataLoginArg('D:\\'), '--user-data-dir="D:\\\\"')
assert.deepEqual(buildWinLoginItemArgs(null), [])
assert.equal(
  extractUserDataFromToken('--user-data-dir=D:\\My Folder\\vocap\\data'),
  'D:\\My Folder\\vocap\\data'
)

// 2. End-to-end Electron smoke tests for both space-separated `--user-data-dir <dir>` and relative `--user-data-dir=<rel>`
async function verifyProfileLoaded() {
  for (let i = 0; i < 100; i++) {
    const st = await window.api.getState()
    if (st?.settings) {
      await window.api.saveSettings({ cardOpacity: 0.81 })
      return {
        cardOpacity: (await window.api.getState()).settings.cardOpacity
      }
    }
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('Timed out waiting for app state')
}

function runElectronWithArgs(profileDir, cliArgs) {
  writeFileSync(
    join(profileDir, 'settings.json'),
    JSON.stringify({ settingsVersion: 15, cardOpacity: 0.66, autoStart: true, checkUpdates: false })
  )
  const env = {
    ...process.env,
    SNAP: join(profileDir, 'window.png'),
    SNAP_EXIT: '1',
    SNAP_DELAY: '250',
    SNAP_JS: `(${verifyProfileLoaded})()`
  }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.ELECTRON_RENDERER_URL
  delete env.EXPAND

  const res = spawnSync(electron, ['.', ...cliArgs], {
    env,
    encoding: 'utf8',
    timeout: 20000,
    windowsHide: true
  })
  if (res.error) throw res.error
  assert.equal(res.status, 0, res.stderr || res.stdout)
  const report = res.stdout.match(/\[snapjs\] (.*)/)?.[1]
  assert.ok(report, res.stdout + res.stderr)
  assert.deepEqual(JSON.parse(report), { cardOpacity: 0.81 })
  assert.ok(existsSync(join(profileDir, 'settings.json')))
  const saved = JSON.parse(readFileSync(join(profileDir, 'settings.json'), 'utf8'))
  assert.equal(saved.cardOpacity, 0.81)
}

const spaceProfile = mkdtempSync(join(tmpdir(), 'vocap-udd-space-'))
const relProfile = mkdtempSync(join(tmpdir(), 'vocap-udd-rel-'))
try {
  runElectronWithArgs(spaceProfile, ['--user-data-dir', spaceProfile])
  const relArg = relative(process.cwd(), relProfile)
  runElectronWithArgs(relProfile, [`--user-data-dir=${relArg}`])
  console.log(
    'user-data-dir CLI parsing, Windows login args, space-separated & relative E2E passed.'
  )
} finally {
  rmSync(spaceProfile, { recursive: true, force: true, maxRetries: 3 })
  rmSync(relProfile, { recursive: true, force: true, maxRetries: 3 })
}
