/**
 * The agent-editable overlay: `$DSH_HOME/vault-secrets/allowlist.json`.
 *
 * The file is read on every call, so an edit is the next call's allowlist and
 * no restart is involved. It is optional: an absent file is simply no overlay,
 * while a file that cannot be read, is too large, is not JSON or does not have
 * the `{ "programs": [ ... ] }` shape becomes an overlay problem that does not
 * stop the catalog and the profile allowlist from working.
 *
 * @module @kara/dsh-vault-secrets/programs/overlay
 */

import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { tunables } from '../config-loader.js'
import { describeError } from '../errors.js'
import type { AllowlistProblem } from '../types.js'
import type { OverlayRead } from './types.js'

/** Folder under `$DSH_HOME` that holds the overlay file. */
export const OVERLAY_DIR = 'vault-secrets'

/** File name of the default overlay. */
export const OVERLAY_FILE = 'allowlist.json'

/** Build one overlay problem record. */
function overlayProblem(message: string): AllowlistProblem {
  return { layer: 'overlay', message }
}

/** An empty overlay read, optionally carrying the one problem that stopped it. */
function emptyOverlay(problem?: AllowlistProblem): OverlayRead {
  return { entries: [], problems: problem === undefined ? [] : [problem] }
}

/** Whether a filesystem error means the overlay simply does not exist. */
function isMissingFile(error: unknown): boolean {
  if (error === null || typeof error !== 'object') return false
  return Reflect.get(error, 'code') === 'ENOENT'
}

/**
 * Resolve the active overlay path.
 *
 * An explicit `allowlistFile` wins, even when it is relative: the caller wants
 * that path reported as an overlay problem instead of silently using another
 * location. Empty falls back to `$DSH_HOME/vault-secrets/allowlist.json`, with
 * `$HOME/.dsh` standing in when `DSH_HOME` is unset.
 *
 * @param allowlistFile - the `allowlistFile` setting, possibly empty
 * @param env - environment carrying `DSH_HOME`; defaults to `process.env`
 * @param homeDir - fallback home directory when `DSH_HOME` is unset
 * @returns the path the overlay reader is asked to read
 */
export function resolveOverlayPath(
  allowlistFile: unknown,
  env: Readonly<Record<string, string | undefined>> = process.env,
  homeDir?: string,
): string {
  const configured = typeof allowlistFile === 'string' ? allowlistFile.trim() : ''
  if (configured.length > 0) return configured
  const dshHome = typeof env.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  const home = dshHome.length > 0 ? dshHome : join(homeDir ?? homedir(), '.dsh')
  return join(home, OVERLAY_DIR, OVERLAY_FILE)
}

/** Validate the decoded overlay root and return its program list. */
function parseOverlayShape(parsed: unknown, path: string): OverlayRead {
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return emptyOverlay(overlayProblem(`overlay ${path} must be an object with a "programs" list`))
  }
  const record = parsed as Record<string, unknown>
  const unknownKeys = Object.keys(record).filter((key) => key !== 'programs')
  if (unknownKeys.length > 0) {
    const listed = unknownKeys.map((key) => JSON.stringify(key)).join(', ')
    return emptyOverlay(overlayProblem(`overlay ${path} has unknown key ${listed}; accepted keys are programs`))
  }
  const programs = record.programs
  if (programs === undefined) {
    return emptyOverlay(overlayProblem(`overlay ${path} must be an object with a "programs" list`))
  }
  if (!Array.isArray(programs)) {
    return emptyOverlay(overlayProblem(`overlay ${path} "programs" must be a list`))
  }
  return { entries: programs, problems: [] }
}

/**
 * Read the overlay file once, refusing every shape the builder cannot merge.
 *
 * @param path - absolute overlay path from {@link resolveOverlayPath}
 * @param options - `overlayBytes` ceiling override, mostly for tests
 * @returns decoded entries when the overlay is valid, or the problem that stopped it
 */
export function readOverlay(path: string, options: { readonly overlayBytes?: number } = {}): OverlayRead {
  const limit = options.overlayBytes ?? tunables.limits.overlayBytes
  if (!isAbsolute(path) || path.includes('\0')) {
    return emptyOverlay(
      overlayProblem(`overlay path ${JSON.stringify(path)} must be absolute (allowlistFile is relative); the overlay was not read`),
    )
  }
  let stats
  try {
    stats = statSync(path)
  } catch (error) {
    if (isMissingFile(error)) return emptyOverlay()
    return emptyOverlay(overlayProblem(`overlay ${path} could not be inspected: ${describeError(error)}`))
  }
  if (!stats.isFile()) return emptyOverlay(overlayProblem(`overlay ${path} is not a regular file`))
  if (stats.size > limit) {
    return emptyOverlay(overlayProblem(`overlay ${path} is ${stats.size} bytes, larger than the ${limit}-byte overlayBytes limit; the overlay was not read`))
  }
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch (error) {
    return emptyOverlay(overlayProblem(`overlay ${path} could not be read: ${describeError(error)}`))
  }
  if (Buffer.byteLength(text, 'utf8') > limit) {
    return emptyOverlay(
      overlayProblem(`overlay ${path} is larger than the ${limit}-byte overlayBytes limit; the overlay was not read`),
    )
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return emptyOverlay(overlayProblem(`overlay ${path} is not valid JSON: ${describeError(error)}`))
  }
  return parseOverlayShape(parsed, path)
}
