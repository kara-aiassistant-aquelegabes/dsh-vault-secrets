/**
 * Argument handling for secret_exec: coercion, limits and the entry args template.
 *
 * The entry `args` template is prepended to every call, so the program runs as
 * `[real, ...entry.args, ...callerArgv]`. `{{secret}}` is the temp file path of
 * file delivery and is legal only there; `env` and `stdin` entries never put it
 * in argv. The occurrence rule and limit checks run before the vault is read, so
 * a bad call costs no reveal.
 *
 * @module @kara/dsh-vault-secrets/tools/secret-exec-args
 */

import { tunables } from '../config-loader.js'
import type { ProgramEntry } from '../types.js'

/** Outcome of normalizing the `argv` argument. */
export type CoerceArgvResult =
  | { readonly ok: true; readonly values: string[] }
  | { readonly ok: false; readonly reason: string }

/** Outcome of normalizing the `createCwd` argument. */
export type CoerceBooleanResult =
  | { readonly ok: true; readonly value: boolean }
  | { readonly ok: false; readonly reason: string }

/** Outcome of normalizing the `env` argument. */
export type CoerceEnvResult =
  | { readonly ok: true; readonly env: Record<string, string> }
  | { readonly ok: false; readonly reason: string }

/** Outcome of a validation that either passes or names its refusal. */
export type ArgCheckResult = { readonly ok: true } | { readonly ok: false; readonly reason: string }

/** Environment variable name shape shared with the allowlist `envVar` rule. */
const ENV_NAME = /^[A-Z_][A-Z0-9_]*$/

/** The single placeholder file delivery substitutes with the temp key path. */
const SECRET_PLACEHOLDER = '{{secret}}'

/**
 * Normalize the `argv` argument into a list of strings.
 *
 * The declared shape is an array, and through the registry that is what
 * arrives. A session can also deliver the same value serialized as a JSON
 * string (observed in session-46fea80e: `"argv":"[\"user\"]"`), and silently
 * running the program with no arguments would look like success. Both shapes
 * are accepted; anything else is refused instead of guessed.
 *
 * @param value - raw `argv` argument
 * @returns the string list, or why the value was refused
 */
export function coerceArgv(value: unknown): CoerceArgvResult {
  if (value === undefined || value === null) return { ok: true, values: [] }
  if (Array.isArray(value)) {
    if (value.some((item: unknown) => typeof item !== 'string' && typeof item !== 'number')) {
      return { ok: false, reason: 'argv must contain only strings' }
    }
    return { ok: true, values: (value as readonly unknown[]).map((item) => String(item)) }
  }
  if (typeof value === 'string') {
    const text = value.trim()
    if (text.length === 0) return { ok: true, values: [] }
    try {
      const parsed: unknown = JSON.parse(text)
      if (!Array.isArray(parsed)) return { ok: false, reason: 'argv arrived as text that does not hold a JSON array' }
      return coerceArgv(parsed)
    } catch {
      return { ok: false, reason: 'argv arrived as text that is not valid JSON; send an array like ["api","user"]' }
    }
  }
  return { ok: false, reason: `argv must be an array of strings, received ${typeof value}` }
}

/**
 * Normalize `createCwd` into a boolean, refusing a shape it cannot read.
 *
 * The declared type is boolean, and a session can deliver the same value as text
 * (as `argv` already can), so both spellings are accepted. Anything else is
 * refused instead of guessed, because a directory created by accident is a write
 * the caller did not ask for.
 *
 * @param value - raw `createCwd` argument
 * @returns the boolean value, or why it was refused
 */
export function coerceBoolean(value: unknown): CoerceBooleanResult {
  if (value === undefined || value === null) return { ok: true, value: false }
  if (typeof value === 'boolean') return { ok: true, value }
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true') return { ok: true, value: true }
    if (text === '' || text === 'false') return { ok: true, value: false }
  }
  return { ok: false, reason: `createCwd must be true or false, received ${JSON.stringify(value)}` }
}

/**
 * The shape of a value, for a refusal that says what arrived.
 *
 * @param value - value whose shape is described
 * @returns `null`, `a list`, or the `typeof` name
 */
function shapeOf(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'a list'
  return typeof value
}

/**
 * Normalize the extra `env` argument into a closed map of variable names.
 *
 * Keys are validated here, before the vault is read, so a malformed variable
 * name is refused as `env` instead of surfacing as a spawn failure.
 *
 * @param value - raw `env` argument
 * @returns the string map, or why the value was refused
 */
export function coerceEnv(value: unknown): CoerceEnvResult {
  if (value === undefined || value === null) return { ok: true, env: {} }
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, reason: `env must be a map of variable name to value, received ${shapeOf(value)}` }
  }
  // The plain-object guard above makes the record view safe; each key and value
  // is narrowed below.
  const record = value as Record<string, unknown>
  const env: Record<string, string> = {}
  for (const [key, item] of Object.entries(record)) {
    if (!ENV_NAME.test(key)) {
      return { ok: false, reason: `env key ${JSON.stringify(key)} must look like GH_TOKEN` }
    }
    if (typeof item !== 'string' && typeof item !== 'number') {
      return { ok: false, reason: `env value for ${key} must be a string` }
    }
    env[key] = String(item)
  }
  return { ok: true, env }
}

/**
 * Refuse an argv element over the character or byte ceiling before the vault is read.
 *
 * @param argv - caller argv elements
 * @returns ok, or the first element that breaks a limit and which one
 */
export function checkArgvLimits(argv: readonly string[]): ArgCheckResult {
  const maxChars = tunables.limits.argvElementChars
  const maxBytes = tunables.limits.argvElementBytes
  for (const item of argv) {
    if (item.length > maxChars) {
      return { ok: false, reason: `one argv element is longer than ${maxChars} characters` }
    }
    const bytes = Buffer.byteLength(item, 'utf8')
    if (bytes > maxBytes) {
      return { ok: false, reason: `one argv element is ${bytes} bytes, over the ${maxBytes} byte ceiling of a single argument` }
    }
  }
  return { ok: true }
}

/**
 * Count every `{{secret}}` occurrence in one list of argv elements.
 *
 * @param tokens - argv elements to scan
 * @returns total occurrences across all elements
 */
function countSecretPlaceholders(tokens: readonly string[]): number {
  let total = 0
  for (const token of tokens) total += token.split(SECRET_PLACEHOLDER).length - 1
  return total
}

/**
 * Check `{{secret}}` placement across the entry args template and the caller argv.
 *
 * `file` delivery substitutes the temp file path across both lists; `env` and
 * `stdin` entries never substitute it anywhere. At most one occurrence is
 * allowed overall, so a second placeholder cannot point at a path the caller
 * did not get.
 *
 * @param entry - resolved allowlist entry, with its args template
 * @param callerArgv - caller argv elements before file substitution
 * @returns ok, or why the placeholder placement was refused
 */
export function validateSecretPlaceholders(entry: ProgramEntry, callerArgv: readonly string[]): ArgCheckResult {
  const inTemplate = countSecretPlaceholders(entry.args)
  const inCaller = countSecretPlaceholders(callerArgv)
  if (entry.delivery !== 'file') {
    if (inCaller > 0) {
      return {
        ok: false,
        reason: `{{secret}} in argv is only legal for file delivery; entry "${entry.name}" uses ${entry.delivery}`,
      }
    }
    if (inTemplate > 0) {
      return {
        ok: false,
        reason: `the entry "${entry.name}" uses ${entry.delivery} delivery, which never substitutes {{secret}} in its args template`,
      }
    }
    return { ok: true }
  }
  if (inTemplate + inCaller > 1) {
    return { ok: false, reason: `the entry "${entry.name}" args template and argv may use {{secret}} at most once` }
  }
  return { ok: true }
}

/**
 * The argument list after the program name: the entry args template, then the caller's.
 *
 * This is what the classifier sees, so a template flag cannot hide a write from
 * the sandbox gate.
 *
 * @param entry - resolved allowlist entry, with its args template
 * @param callerArgv - caller argv elements, after file substitution when files were declared
 * @returns the combined argument list
 */
export function combinedArgs(entry: ProgramEntry, callerArgv: readonly string[]): string[] {
  return [...entry.args, ...callerArgv]
}

/**
 * Assemble the full argv passed to `spawn`: real binary first, then template, then caller.
 *
 * @param entry - resolved allowlist entry, with its args template
 * @param real - absolute path of the resolved binary
 * @param callerArgv - caller argv elements, after file substitution when files were declared
 * @returns `[real, ...entry.args, ...callerArgv]`
 */
export function buildArgv(entry: ProgramEntry, real: string, callerArgv: readonly string[]): string[] {
  return [real, ...combinedArgs(entry, callerArgv)]
}

/**
 * Clamp the caller timeout into the configured range so a turn cannot hang.
 *
 * @param value - raw `timeoutMs` argument
 * @returns a whole number of milliseconds within the configured bounds
 */
export function clampTimeout(value: unknown): number {
  const number = Number(value)
  if (!Number.isFinite(number)) return tunables.timeouts.defaultMs
  return Math.min(tunables.timeouts.maxMs, Math.max(tunables.timeouts.minMs, Math.floor(number)))
}
