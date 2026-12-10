/**
 * The closed list of executables a secret may be handed to.
 *
 * This is the line between injection and exfiltration: with a free argv and a
 * free environment, any binary that speaks the network turns a vault value into
 * a one-line upload. An entry names the absolute path the binary must resolve
 * to, how the secret is delivered, and nothing else.
 *
 * @module @kara/dsh-vault-secrets/allowlist
 */

import { existsSync, realpathSync, statSync } from 'node:fs'
import { basename } from 'node:path'

/** How a tool hands the secret to its program. */
export const DELIVERY = Object.freeze({
  /** The secret is set as an environment variable the caller names. */
  env: 'env',
  /** The parent creates a 0600 temp file and substitutes its path into argv. */
  file: 'file',
  /** The secret is written to stdin. */
  stdin: 'stdin',
})

/**
 * Where a vault value can come from.
 *
 * `field` names the plugin's `bitwarden_reveal` field: password, notes,
 * username, totp (only through `env`), and sshKey/card/identity with `subfield`.
 */
export const SOURCE_KINDS = Object.freeze(['password', 'notes', 'username', 'totp', 'field'])

/**
 * A working allowlist for this container. `args` is the argv template a command
 * starts from; `{{secret}}` is the single placeholder the tool substitutes, and
 * it is only legal for `file` and `stdin` delivery.
 */
export const DEFAULT_ALLOWLIST = Object.freeze([
  Object.freeze({
    name: 'gh',
    path: '/root/.local/bin/gh',
    delivery: DELIVERY.env,
    envVar: 'GH_TOKEN',
    args: Object.freeze([]),
    docs: 'The GitHub CLI reads GH_TOKEN from the environment on every command.',
  }),
  Object.freeze({
    name: 'git',
    path: '/usr/bin/git',
    delivery: DELIVERY.env,
    envVar: 'GIT_ASKPASS',
    args: Object.freeze([]),
    docs: 'git asks GIT_ASKPASS for the password; the skill documents the helper recipe.',
  }),
  Object.freeze({
    name: 'ssh',
    path: '/usr/bin/ssh',
    delivery: DELIVERY.file,
    args: Object.freeze(['-i', '{{secret}}', '-o', 'IdentitiesOnly=yes']),
    docs: 'The private key goes to a 0600 temp file that disappears after the call.',
  }),
  Object.freeze({
    name: 'psql',
    path: '/usr/bin/psql',
    delivery: DELIVERY.env,
    envVar: 'PGPASSWORD',
    args: Object.freeze([]),
    docs: 'psql reads PGPASSWORD from the environment.',
  }),
  Object.freeze({
    name: 'node',
    path: '/usr/local/bin/node',
    delivery: DELIVERY.env,
    envVar: 'SECRET_VALUE',
    args: Object.freeze([]),
    docs: 'Only for tests and for scripts the caller writes; never for remote fetch.',
  }),
])

/** Environment variables a child inherits regardless of the call. */
const BASE_ENV_KEYS = Object.freeze(['HOME', 'PATH', 'LANG', 'LC_ALL', 'TZ'])

/** A path under a shell, a trampoline or a package manager is never a binary. */
const FORBIDDEN_BASENAMES = new Set([
  'sh',
  'bash',
  'dash',
  'zsh',
  'env',
  'xargs',
  'find',
  'awk',
  'sed',
  'perl',
  'python',
  'python3',
  'busybox',
  'nc',
  'ncat',
  'socat',
  'curl',
  'wget',
  'rclone',
  'npm',
  'npx',
  'pnpm',
])

/**
 * Whether a configured path is a real, non-shell executable.
 *
 * @param {string} path
 * @returns {{ok: true, real: string} | {ok: false, reason: string}}
 */
export function inspectBinary(path) {
  const text = String(path ?? '').trim()
  if (text.length === 0) return { ok: false, reason: 'empty path' }
  if (!text.startsWith('/')) return { ok: false, reason: 'the path must be absolute' }
  if (!existsSync(text)) return { ok: false, reason: 'not installed in this container' }
  let real
  try {
    real = realpathSync(text)
  } catch (error) {
    return { ok: false, reason: `cannot resolve: ${error?.message ?? error}` }
  }
  const name = basename(real)
  if (FORBIDDEN_BASENAMES.has(name)) return { ok: false, reason: `"${name}" is a shell or a trampoline, never an allowlisted binary` }
  let mode
  try {
    mode = statSync(real)
  } catch (error) {
    return { ok: false, reason: `cannot stat: ${error?.message ?? error}` }
  }
  if (!mode.isFile()) return { ok: false, reason: 'not a regular file' }
  if ((mode.mode & 0o111) === 0) return { ok: false, reason: 'not executable' }
  return { ok: true, real }
}

/**
 * Normalize one configured entry, refusing a shape the tool cannot enforce.
 *
 * @param {any} entry
 * @param {number} index
 * @returns {object}
 */
export function normalizeEntry(entry, index) {
  const where = `allowlist[${index}]`
  if (entry === null || typeof entry !== 'object') throw new Error(`${where} must be an object`)
  const name = String(entry.name ?? '').trim()
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new Error(`${where}.name is missing or not a plain program name`)
  if (typeof entry.path !== 'string' || !entry.path.startsWith('/')) {
    throw new Error(`${where}.path must be absolute (got ${JSON.stringify(entry.path)})`)
  }
  const delivery = entry.delivery ?? DELIVERY.env
  if (!Object.values(DELIVERY).includes(delivery)) throw new Error(`${where}.delivery is not one of ${Object.values(DELIVERY).join(', ')}`)
  const envVar = entry.envVar === undefined ? undefined : String(entry.envVar)
  if (delivery === DELIVERY.env && !/^[A-Z_][A-Z0-9_]*$/.test(envVar ?? '')) {
    throw new Error(`${where}.envVar is required for env delivery and must look like GH_TOKEN`)
  }
  const args = entry.args === undefined ? [] : entry.args
  if (!Array.isArray(args) || args.some((item) => typeof item !== 'string')) {
    throw new Error(`${where}.args must be a list of strings, never a command string`)
  }
  const placeholders = args.filter((item) => item.includes('{{secret}}')).length
  if (placeholders > 1) throw new Error(`${where}.args may use {{secret}} at most once`)
  if (placeholders === 1 && delivery === DELIVERY.env) {
    throw new Error(`${where}.args uses {{secret}} but env delivery never puts a secret in argv`)
  }
  return {
    name,
    path: entry.path,
    delivery,
    ...(envVar === undefined ? {} : { envVar }),
    args: [...args],
    docs: entry.docs === undefined ? '' : String(entry.docs),
    enabled: entry.enabled !== false,
  }
}

/**
 * The resolved allowlist: normalized entries plus the verdict on each binary
 * as it exists right now, so a missing `ssh` reads as missing instead of as a
 * mysterious spawn failure.
 *
 * @param {any[] | undefined} configured
 */
export function buildAllowlist(configured) {
  const source = Array.isArray(configured) && configured.length > 0 ? configured : DEFAULT_ALLOWLIST
  const entries = source.map((entry, index) => normalizeEntry(entry, index))
  const report = entries.map((entry) => {
    const verdict = inspectBinary(entry.path)
    return {
      name: entry.name,
      path: entry.path,
      delivery: entry.delivery,
      envVar: entry.envVar,
      enabled: entry.enabled,
      installed: verdict.ok === true,
      reason: verdict.ok === true ? undefined : verdict.reason,
    }
  })
  return { entries, report }
}

/**
 * Resolve one program request to an allowlisted, installed entry.
 *
 * @param {{entries: object[]}} list
 * @param {string} program a name from the list, or its absolute path
 * @returns {{ok: true, entry: object, real: string} | {ok: false, reason: string}}
 */
export function resolveProgram(list, program) {
  const requested = String(program ?? '').trim()
  if (requested.length === 0) return { ok: false, reason: 'program is required' }
  const entry = list.entries.find(
    (candidate) => candidate.name === requested || candidate.name === basename(requested),
  )
  if (entry === undefined) {
    const names = list.entries.filter((item) => item.enabled).map((item) => item.name).join(', ')
    return {
      ok: false,
      reason: `"${requested}" is not in the allowlist (allowed: ${names}). Add it on the Plugins page, vault-secrets configuration → exec.allowlist, with an absolute path and a name.`,
    }
  }
  if (!entry.enabled) return { ok: false, reason: `"${entry.name}" is installed but disabled in the allowlist` }
  const verdict = inspectBinary(entry.path)
  if (verdict.ok !== true) return { ok: false, reason: `"${entry.name}" is not usable: ${verdict.reason}` }
  if (verdict.real !== entry.path) {
    // A symlink whose real target is not the configured path is a different
    // binary than the one an operator approved.
    return { ok: false, reason: `"${entry.name}" resolves to ${verdict.real}, not to the configured ${entry.path}` }
  }
  return { ok: true, entry, real: verdict.real }
}

/**
 * The environment a child receives: only what the call asks for plus the
 * minimal inherited set. The DSH process environment is never forwarded whole,
 * because it holds provider keys, the vault master password and the GitHub
 * token.
 *
 * @param {object} entry
 * @param {string} secret
 * @param {Record<string, string>} requested extra variables the caller named
 * @param {Record<string, string | undefined>} inherited source environment
 */
export function childEnv(entry, secret, requested, inherited) {
  const env = {}
  for (const key of BASE_ENV_KEYS) {
    const value = inherited?.[key]
    if (typeof value === 'string' && value.length > 0) env[key] = value
  }
  for (const [key, value] of Object.entries(requested ?? {})) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new Error(`env key ${JSON.stringify(key)} must look like GH_TOKEN`)
    if (typeof value !== 'string') throw new Error(`env value for ${key} must be a string`)
    env[key] = value
  }
  if (entry.delivery === DELIVERY.env) env[entry.envVar] = secret
  return env
}
