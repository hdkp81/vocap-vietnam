import path from 'node:path'

const FLAG = '--user-data-dir'
const FLAG_EQ = '--user-data-dir='

/**
 * Clean a raw `--user-data-dir` value from CLI argv or Chromium switch value.
 * Strips surrounding quotes as well as stray `"` characters (e.g. when a Windows shortcut
 * ends a quoted path with `\"`, causing CommandLineToArgvW to leave a trailing `"`).
 */
export function sanitizeUserDataValue(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  let s = raw.trim()
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim()
  }
  s = s.replace(/"/g, '').trim()
  return s
}

/**
 * Extract `--user-data-dir` value from a single CLI argument token (`--user-data-dir=...`),
 * returning `null` if the token is not a `--user-data-dir=` argument or has an empty value.
 */
export function extractUserDataFromToken(token: unknown): string | null {
  if (typeof token !== 'string') return null
  const trimmed = token.trim()
  if (!trimmed.startsWith(FLAG_EQ)) return null
  const val = sanitizeUserDataValue(trimmed.slice(FLAG_EQ.length))
  return val || null
}

/**
 * Parse custom `--user-data-dir` from `process.argv` (supporting both `--user-data-dir=PATH`
 * and space-separated `--user-data-dir PATH`), with optional fallback to Chromium's
 * `app.commandLine.getSwitchValue('user-data-dir')`. Last valid occurrence wins.
 */
export function extractCustomUserDataArg(
  argv: readonly string[],
  switchFallback = ''
): string | null {
  let found: string | null = null
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i]
    if (typeof arg !== 'string') continue
    if (arg === '--') break
    if (arg.startsWith(FLAG_EQ)) {
      const val = sanitizeUserDataValue(arg.slice(FLAG_EQ.length))
      found = val || null
      continue
    }
    if (arg === FLAG) {
      const next = argv[i + 1]
      if (typeof next === 'string' && next !== '--' && !next.startsWith('-')) {
        const val = sanitizeUserDataValue(next)
        found = val || null
        i += 1
      } else {
        found = null
      }
    }
  }
  if (found) return found
  const fb = sanitizeUserDataValue(switchFallback)
  return fb || null
}

/**
 * Resolve custom `--user-data-dir` to an absolute path so relative paths (e.g. `.\data`)
 * remain valid even when launched at OS login where working directory is `C:\Windows\System32`.
 */
export function resolveCustomUserDataDir(
  argv: readonly string[],
  opts?: {
    cwd?: string
    platform?: NodeJS.Platform
    switchFallback?: string
  }
): string | null {
  const raw = extractCustomUserDataArg(argv, opts?.switchFallback ?? '')
  if (!raw) return null
  const platform = opts?.platform ?? process.platform
  const pathImpl = platform === 'win32' ? path.win32 : path.posix
  const baseCwd = opts?.cwd ?? process.cwd()
  return pathImpl.resolve(baseCwd, raw)
}

/**
 * Format `--user-data-dir="..."` for Electron's Windows `app.setLoginItemSettings({ args })`.
 * Electron joins `args` directly into the `HKCU\...\Run` command string without quoting, so:
 * - Wrap the path in double quotes to preserve paths containing spaces.
 * - Strip trailing slashes on non-root directories so `\"` never escapes the closing quote.
 * - Double a trailing backslash on bare drive roots (`D:\` -> `--user-data-dir="D:\\"`) per
 *   Windows `CommandLineToArgvW` rules.
 */
export function formatWinUserDataLoginArg(dirPath: string): string {
  const clean = sanitizeUserDataValue(dirPath)
  if (!clean) return ''
  const root = path.win32.parse(clean).root
  const normalized =
    root && clean.length > root.length ? clean.replace(/[\\/]+$/, '') : clean.replace(/\/+$/, '')
  if (!normalized) return ''
  const escaped = normalized.endsWith('\\') ? `${normalized}\\` : normalized
  return `--user-data-dir="${escaped}"`
}

export function buildWinLoginItemArgs(customUserDataDir: string | null | undefined): string[] {
  if (!customUserDataDir) return []
  const formatted = formatWinUserDataLoginArg(customUserDataDir)
  return formatted ? [formatted] : []
}
