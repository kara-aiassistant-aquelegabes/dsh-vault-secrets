/**
 * Resolve one `program` request to an enabled, installed entry and build the
 * closed environment of its child process.
 *
 * Every refusal names what to do next: a disabled entry gives the overlay path
 * and the minimal JSON to enable it, an unknown program lists the allowed names
 * and the shape of a new entry, a forbidden binary says it stays forbidden even
 * in the overlay, and a broken overlay appends its problem to the refusal
 * without stopping the other programs.
 *
 * @module @kara/dsh-vault-secrets/programs/resolve
 */

import { basename } from 'node:path'
import { tunables } from '../config-loader.js'
import type { ProgramEntry } from '../types.js'
import { FORBIDDEN_HINT, forbiddenRefusal, forbiddenSet, resolveBinary } from './inspect.js'
import { resolveOverlayPath } from './overlay.js'
import type { AllowlistView, InvalidEntry } from './types.js'

/** Outcome of resolving a requested program. */
export type ResolveProgramResult =
  | { readonly ok: true; readonly entry: ProgramEntry; readonly real: string }
  | { readonly ok: false; readonly reason: string }

/** Layer state the refusal text needs. */
interface OverlayState {
  readonly enabled: boolean
  readonly path: string
  readonly catalogEnabled: boolean
}

/** Make sure a refusal sentence ends with a period. */
function sentence(text: string): string {
  const trimmed = text.trim()
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

/** Read the state of the overlay from a possibly hand-built allowlist view. */
function overlayStateOf(list: AllowlistView): OverlayState {
  const catalogEnabled = list.catalogEnabled !== false
  return {
    enabled: catalogEnabled && list.overlayEnabled !== false,
    path: list.overlayPath ?? resolveOverlayPath(''),
    catalogEnabled,
  }
}

/** Append the problems collected while building the allowlist to a refusal. */
function appendProblems(reason: string, list: AllowlistView, excludeMessage?: string): string {
  const problems = (list.problems ?? []).filter((problem) => problem.message !== excludeMessage)
  if (problems.length === 0) return sentence(reason)
  const details = problems.map((problem) => problem.message).join('; ')
  const ending = /[.!?]$/.test(details) ? '' : '.'
  return `${sentence(reason)} Problems reported while building the allowlist: ${details}${ending}`
}

/** Names a caller may currently write, enabled entries and their aliases first. */
function allowedNames(list: AllowlistView): string {
  const names: string[] = []
  for (const entry of list.entries) {
    if (entry.enabled === false) continue
    const aliases = Array.isArray(entry.aliases) ? entry.aliases : []
    for (const label of [entry.name, ...aliases]) {
      if (!names.includes(label)) names.push(label)
    }
  }
  return names.length > 0 ? names.join(', ') : 'none'
}

/** One sentence for a requested binary that is on the hard forbidden list. */
function forbiddenRequestRefusal(requested: string, base: string): string {
  const subject = requested === base ? `"${base}"` : `"${base}" (${requested})`
  return `${subject} stays forbidden even if it is listed in the overlay: ${FORBIDDEN_HINT}`
}

/** One sentence for an unknown program, naming the allowed set and the way in. */
function unknownRefusal(requested: string, list: AllowlistView, state: OverlayState): string {
  const plain = basename(requested)
  const suggested = /^[A-Za-z0-9._-]+$/.test(plain) ? plain : 'name'
  const shape = `{"name": "${suggested}", "path": "/absolute/path", "delivery": "env", "envVar": "SECRET_VALUE"}`
  let where: string
  if (!state.catalogEnabled) {
    where = `catalog is false (closed mode), so the built-in catalog and the overlay at ${state.path} are ignored; add it to the profile patch allowlist config.allowlist (exec.allowlist)`
  } else if (!state.enabled) {
    where = `the overlay at ${state.path} is disabled (allowlistOverlay: false); add it to the profile patch allowlist config.allowlist (exec.allowlist)`
  } else {
    where = `add it to the agent overlay at ${state.path} under "programs", or to the profile patch allowlist config.allowlist (exec.allowlist)`
  }
  return appendProblems(
    `"${requested}" is not in the allowlist (allowed: ${allowedNames(list)}). To add it, ${where} with a full entry such as ${shape}`,
    list,
  )
}

/** One sentence for a disabled entry, naming the layer that can turn it on. */
function disabledRefusal(entry: ProgramEntry, list: AllowlistView, state: OverlayState): string {
  const suggestion = `{"name": "${entry.name}", "enabled": true}`
  const source = list.disabledSources?.get(entry.name)
  let base: string
  if (source === 'configuration') {
    const tail = state.enabled ? ', which wins over the overlay' : ' (the overlay is not in use)'
    base = `"${entry.name}" is disabled by the profile configuration (config.allowlist / exec.allowlist)${tail}; enable it there with ${suggestion} or remove the override`
  } else if (state.enabled) {
    base = `"${entry.name}" is disabled in the allowlist; enable it in the overlay at ${state.path} by adding ${suggestion} to its "programs" list`
  } else if (!state.catalogEnabled) {
    base = `"${entry.name}" is not in the allowlist: catalog is false (closed mode), so only the profile allowlist (config.allowlist / exec.allowlist) applies; add ${suggestion} there`
  } else {
    base = `"${entry.name}" is disabled in the built-in catalog, and the overlay at ${state.path} is disabled (allowlistOverlay: false); enable it in the profile allowlist (config.allowlist / exec.allowlist) with ${suggestion}`
  }
  return appendProblems(base, list)
}

/** One sentence for an entry the builder refused, carrying its own problem. */
function invalidRefusal(requested: string, invalid: InvalidEntry, list: AllowlistView): string {
  return appendProblems(`"${requested}" is not usable: ${invalid.problem.message}`, list, invalid.problem.message)
}

/** Find the entry a request names, by name, alias or basename of a path. */
function findEntry(entries: readonly ProgramEntry[], requested: string, plain: string): ProgramEntry | undefined {
  return entries.find((entry) => {
    if (entry.name === requested || entry.name === plain) return true
    const aliases = Array.isArray(entry.aliases) ? entry.aliases : []
    return aliases.includes(requested) || aliases.includes(plain)
  })
}

/**
 * Resolve one program request to an enabled, installed entry.
 *
 * @param list - merged allowlist, or a minimal `{ entries }` view
 * @param program - requested program name, alias or path
 * @returns the entry and the resolved real binary, or a refusal naming the next step
 */
export function resolveProgram(list: AllowlistView, program: unknown): ResolveProgramResult {
  const requested = String(program ?? '').trim()
  if (requested.length === 0) return { ok: false, reason: 'program is required' }
  const plain = basename(requested)
  const forbidden = forbiddenSet()
  if (forbidden.has(requested) || forbidden.has(plain)) {
    const base = forbidden.has(plain) ? plain : requested
    return { ok: false, reason: appendProblems(forbiddenRequestRefusal(requested, base), list) }
  }
  const invalid = (list.invalidEntries ?? []).find(
    (item) => item.names.includes(requested) || item.names.includes(plain),
  )
  if (invalid !== undefined) return { ok: false, reason: invalidRefusal(requested, invalid, list) }
  const entry = findEntry(list.entries, requested, plain)
  if (entry === undefined) return { ok: false, reason: unknownRefusal(requested, list, overlayStateOf(list)) }
  if (entry.enabled === false) return { ok: false, reason: disabledRefusal(entry, list, overlayStateOf(list)) }
  const binary = resolveBinary(entry)
  if (!binary.ok) {
    return { ok: false, reason: appendProblems(`"${entry.name}" is not usable: ${binary.reason}`, list) }
  }
  return { ok: true, entry, real: binary.real }
}

/**
 * Build the closed environment a child process receives.
 *
 * Only the base keys the process needs plus what the call asks for are
 * forwarded; the DSH process environment is never forwarded whole, because it
 * holds provider keys, the vault master password and the GitHub token.
 *
 * @param entry - resolved program entry whose `envVar` receives the secret
 * @param secret - vault value to inject for `env` delivery
 * @param requested - extra variables the caller named
 * @param inherited - source environment the base keys are read from
 * @returns the complete environment for `spawn`
 */
export function childEnv(
  entry: ProgramEntry,
  secret: string,
  requested?: Readonly<Record<string, string>> | null,
  inherited?: Readonly<Record<string, string | undefined>> | null,
): Record<string, string> {
  const env: Record<string, string> = {}
  const source = inherited ?? {}
  for (const key of tunables.baseEnvKeys) {
    const value = source[key]
    if (typeof value === 'string' && value.length > 0) env[key] = value
  }
  for (const [key, value] of Object.entries(requested ?? {})) {
    if (!/^[A-Z_][A-Z0-9_]*$/.test(key)) throw new Error(`env key ${JSON.stringify(key)} must look like GH_TOKEN`)
    if (typeof value !== 'string') throw new Error(`env value for ${key} must be a string`)
    env[key] = value
  }
  if (entry.delivery === 'env') {
    const envVar = entry.envVar
    if (envVar === undefined || envVar.length === 0) {
      throw new Error(`allowlist entry "${entry.name}" uses env delivery without an envVar`)
    }
    env[envVar] = secret
  }
  return env
}

/** Re-exported for refusal tests and callers that phrase a forbidden binary. */
export { forbiddenRefusal }
