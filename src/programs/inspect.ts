/**
 * Path inspection and candidate resolution for one allowlist entry.
 *
 * An entry resolves to the first candidate in `[path, ...fallbacks]` that
 * exists, is a regular executable and whose `realpath` equals the candidate
 * itself. A symlink always resolves elsewhere, so it is skipped and the next
 * candidate is tried; when nothing qualifies, every candidate and its reason
 * is reported so the reader can fix the path.
 *
 * @module @kara/dsh-vault-secrets/programs/inspect
 */

import { existsSync, realpathSync, statSync } from 'node:fs'
import type { Stats } from 'node:fs'
import { basename } from 'node:path'
import { tunables } from '../config-loader.js'
import { describeError } from '../errors.js'
import type { ProgramEntry } from '../types.js'
import type { BinaryVerdict, ResolvedBinary } from './types.js'

/** What the forbidden list protects against, appended to every denial. */
export const FORBIDDEN_HINT =
  'shells, trampolines, network transfer tools and package managers are never allowed'

/** Build the forbidden basename set, defaulting to the immutable tunables. */
export function forbiddenSet(forbidden?: readonly string[]): ReadonlySet<string> {
  return new Set(forbidden ?? tunables.forbiddenBasenames)
}

/** One refusal sentence for a basename that stays forbidden whatever layer names it. */
export function forbiddenRefusal(name: string): string {
  return `"${name}" stays forbidden even if it is listed in the overlay: ${FORBIDDEN_HINT}`
}

/** Whether a requested program name or path basename is on the forbidden list. */
export function isForbiddenName(name: string, forbidden: ReadonlySet<string>): boolean {
  const text = name.trim()
  if (text.length === 0) return false
  return forbidden.has(text) || forbidden.has(basename(text))
}

/** Inspect one candidate path and say why it cannot be used when it cannot. */
function inspectCandidate(candidate: string, forbidden: ReadonlySet<string>): BinaryVerdict {
  const text = candidate.trim()
  if (text.length === 0) return { ok: false, reason: 'empty path' }
  if (!text.startsWith('/') || text.includes('\0')) {
    return { ok: false, reason: `the path must be absolute without NUL bytes (got ${JSON.stringify(candidate)})` }
  }
  // The basename check comes before the filesystem so a shell or trampoline is
  // named as forbidden even on a host where it is absent.
  const candidateName = basename(text)
  if (forbidden.has(candidateName)) return { ok: false, reason: forbiddenRefusal(candidateName), forbidden: true }
  if (!existsSync(text)) return { ok: false, reason: 'not installed in this container' }
  let real: string
  try {
    real = realpathSync(text)
  } catch (error) {
    return { ok: false, reason: `cannot resolve: ${describeError(error)}` }
  }
  const realName = basename(real)
  if (forbidden.has(realName)) {
    return { ok: false, reason: `${forbiddenRefusal(realName)} (${text} resolves to ${real})`, forbidden: true }
  }
  if (real !== text) {
    // A symlink points at a different binary than the one an operator approved.
    return { ok: false, reason: `resolves to ${real}, not to the configured ${text}; use the real path` }
  }
  let mode: Stats
  try {
    mode = statSync(real)
  } catch (error) {
    return { ok: false, reason: `cannot stat: ${describeError(error)}` }
  }
  if (!mode.isFile()) return { ok: false, reason: 'not a regular file' }
  if ((mode.mode & 0o111) === 0) return { ok: false, reason: 'not executable' }
  return { ok: true, real }
}

/**
 * Whether a configured path is a real, non-forbidden executable.
 *
 * @param path - candidate path to inspect
 * @param forbidden - forbidden basenames; defaults to `tunables.forbiddenBasenames`
 * @returns `{ ok: true, real }` for a usable candidate, or a refusal reason
 */
export function inspectBinary(path: unknown, forbidden?: readonly string[]): BinaryVerdict {
  return inspectCandidate(String(path ?? ''), forbiddenSet(forbidden))
}

/**
 * Resolve an entry against its candidate list `[path, ...fallbacks]`.
 *
 * @param entry - normalized entry with its configured path and fallbacks
 * @param forbidden - forbidden basenames; defaults to `tunables.forbiddenBasenames`
 * @returns the first usable candidate, or a reason naming every candidate tried
 */
export function resolveBinary(entry: ProgramEntry, forbidden?: readonly string[]): ResolvedBinary {
  const set = forbiddenSet(forbidden)
  const failures: string[] = []
  // Hand-built lists in tests may omit the optional-looking arrays; keep the
  // resolver tolerant without weakening the normalized type.
  const fallbacks = Array.isArray(entry.fallbacks) ? entry.fallbacks : []
  for (const candidate of [entry.path, ...fallbacks]) {
    const verdict = inspectCandidate(candidate, set)
    if (verdict.ok) return { ok: true, real: verdict.real, candidate }
    failures.push(`${candidate}: ${verdict.reason}`)
  }
  return { ok: false, reason: failures.length > 0 ? failures.join('; ') : 'no candidate path configured' }
}
